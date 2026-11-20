import { Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import {
  FleetPlan,
  FleetStop,
  FleetVehicle,
  LatLng,
  LineString,
  OptimizedRoute,
  RouteLeg,
  RoutePoint,
  RoutingProvider,
} from './routing.types';

const BASE = 'https://api.mapbox.com';
/** Optimization v1: máximo 12 coordenadas (inicio + 11 paradas). */
export const MAPBOX_V1_MAX_STOPS = 11;
/** Directions: máximo 25 coordenadas. */
const DIRECTIONS_MAX = 25;

const coord = (p: LatLng) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;

/**
 * Mapbox (requiere MAPBOX_SECRET_TOKEN; queda listo para cuando se tenga el token):
 * - optimize → Optimization API v1 (roundtrip desde el depósito; hasta 11 paradas).
 * - route / eta → Directions API v5 (geometría GeoJSON y duración por tramo).
 * - planFleet → Optimization API v2 (beta, MAPBOX_OPTIMIZATION_V2=true): toda la
 *   flota del corte en un solo problema, con capacidad por vehículo.
 * Perfil: MAPBOX_PROFILE (por defecto mapbox/driving; mapbox/driving-traffic usa tráfico).
 */
export class MapboxRoutingProvider implements RoutingProvider {
  readonly name = 'MAPBOX' as const;
  private readonly logger = new Logger(MapboxRoutingProvider.name);
  private readonly http: AxiosInstance;
  private readonly profile: string;

  constructor(
    private readonly token: string,
    private readonly opts: { v2: boolean; profile?: string; http?: AxiosInstance } = { v2: false },
  ) {
    this.http = opts.http ?? axios.create({ baseURL: BASE, timeout: 15_000 });
    this.profile = opts.profile || 'mapbox/driving';
  }

  async optimize(start: LatLng, stops: RoutePoint[], opts: { roundtrip: boolean }): Promise<OptimizedRoute> {
    if (!stops.length) return { order: [], legs: [], returnLeg: null, geometry: null, distanceM: 0, durationS: 0 };
    if (stops.length > MAPBOX_V1_MAX_STOPS) throw new Error(`Mapbox v1 admite hasta ${MAPBOX_V1_MAX_STOPS} paradas por ruta`);
    // roundtrip=true + source=first es la combinación soportada sin fijar la última parada;
    // si no se pide volver, se descarta el tramo de vuelta.
    const coords = [start, ...stops].map(coord).join(';');
    const { data } = await this.http.get(`/optimized-trips/v1/${this.profile}/${coords}`, {
      params: { access_token: this.token, source: 'first', roundtrip: 'true', geometries: 'geojson', overview: 'full' },
    });
    if (data?.code !== 'Ok' || !data.trips?.length) throw new Error(`Mapbox Optimization: ${data?.code ?? 'sin respuesta'} ${data?.message ?? ''}`);
    const trip = data.trips[0];
    // waypoints vienen en el orden de entrada; waypoint_index = posición en el viaje
    const positions: { id: string; pos: number }[] = data.waypoints
      .slice(1)
      .map((w: any, i: number) => ({ id: stops[i].id, pos: w.waypoint_index as number }));
    positions.sort((a, b) => a.pos - b.pos);
    const legs: RouteLeg[] = (trip.legs as any[]).map((l) => ({ durationS: Math.round(l.duration), distanceM: Math.round(l.distance) }));
    const outLegs = legs.slice(0, stops.length);
    const returnLeg = opts.roundtrip ? legs[stops.length] ?? null : null;
    const geometry = (trip.geometry as LineString) ?? null;
    const all = [...outLegs, ...(returnLeg ? [returnLeg] : [])];
    return {
      order: positions.map((p) => p.id),
      legs: outLegs,
      returnLeg,
      geometry,
      distanceM: all.reduce((a, l) => a + l.distanceM, 0),
      durationS: all.reduce((a, l) => a + l.durationS, 0),
    };
  }

  async route(points: LatLng[]) {
    if (points.length < 2) return { legs: [], geometry: null, distanceM: 0, durationS: 0 };
    const legs: RouteLeg[] = [];
    const coordinates: [number, number][] = [];
    // Tramos de hasta 25 puntos (compartiendo el punto de unión)
    for (let i = 0; i < points.length - 1; i += DIRECTIONS_MAX - 1) {
      const chunk = points.slice(i, i + DIRECTIONS_MAX);
      const { data } = await this.http.get(`/directions/v5/${this.profile}/${chunk.map(coord).join(';')}`, {
        params: { access_token: this.token, geometries: 'geojson', overview: 'full' },
      });
      if (data?.code !== 'Ok' || !data.routes?.length) throw new Error(`Mapbox Directions: ${data?.code ?? 'sin respuesta'}`);
      const r = data.routes[0];
      for (const l of r.legs) legs.push({ durationS: Math.round(l.duration), distanceM: Math.round(l.distance) });
      coordinates.push(...((r.geometry?.coordinates ?? []) as [number, number][]));
    }
    return {
      legs,
      geometry: coordinates.length ? ({ type: 'LineString', coordinates } as LineString) : null,
      distanceM: legs.reduce((a, l) => a + l.distanceM, 0),
      durationS: legs.reduce((a, l) => a + l.durationS, 0),
    };
  }

  async eta(from: LatLng, to: LatLng): Promise<RouteLeg> {
    const { data } = await this.http.get(`/directions/v5/${this.profile}/${coord(from)};${coord(to)}`, {
      params: { access_token: this.token, overview: 'false' },
    });
    if (data?.code !== 'Ok' || !data.routes?.length) throw new Error(`Mapbox Directions: ${data?.code ?? 'sin respuesta'}`);
    return { durationS: Math.round(data.routes[0].duration), distanceM: Math.round(data.routes[0].distance) };
  }

  /**
   * Optimization v2 (beta). Cada parada es un "shipment" con tamaño en cajas:
   * entrega = del depósito a la parada; recojo = de la parada al depósito.
   * Devuelve null si v2 no está habilitado (se agrupa localmente con v1).
   */
  async planFleet(depot: LatLng, stops: FleetStop[], vehicles: FleetVehicle[], opts: { returnToDepot: boolean }): Promise<FleetPlan | null> {
    if (!this.opts.v2 || !stops.length) return null;
    const problem = {
      version: 1,
      locations: [{ name: 'depot', coordinates: [depot.lng, depot.lat] }, ...stops.map((s) => ({ name: `loc-${s.id}`, coordinates: [s.lng, s.lat] }))],
      vehicles: vehicles.map((v) => ({
        name: v.id,
        routing_profile: this.profile,
        start_location: 'depot',
        ...(opts.returnToDepot ? { end_location: 'depot' } : {}),
        capacities: { boxes: v.capacity },
      })),
      shipments: stops.map((s) =>
        opts.returnToDepot
          ? { name: s.id, from: `loc-${s.id}`, to: 'depot', size: { boxes: Math.max(1, s.size) }, pickup_duration: 300 }
          : { name: s.id, from: 'depot', to: `loc-${s.id}`, size: { boxes: Math.max(1, s.size) }, dropoff_duration: 300 },
      ),
      options: { objectives: ['min-total-travel-duration'] },
    };
    const submit = await this.http.post('/optimized-trips/v2', problem, { params: { access_token: this.token } });
    const id: string = submit.data?.id;
    if (!id) throw new Error('Mapbox Optimization v2 no devolvió id');

    const pollMs = Number(process.env.MAPBOX_V2_POLL_MS) || 1500;
    const maxPolls = Number(process.env.MAPBOX_V2_MAX_POLLS) || 40;
    for (let i = 0; i < maxPolls; i++) {
      await new Promise((r) => setTimeout(r, pollMs));
      const res = await this.http.get(`/optimized-trips/v2/${id}`, { params: { access_token: this.token }, validateStatus: (s) => s === 200 || s === 202 });
      if (res.status === 202) continue;
      const solution = res.data;
      const byId = new Map(stops.map((s) => [s.id, s]));
      const routes: FleetPlan['routes'] = [];
      for (const r of solution.routes ?? []) {
        const visit: string[] = [];
        for (const stop of r.stops ?? []) {
          const names: string[] = [...(stop.pickups ?? []), ...(stop.dropoffs ?? [])];
          for (const n of names) if (byId.has(n) && !visit.includes(n)) visit.push(n);
        }
        if (!visit.length) continue;
        const points = visit.map((v) => byId.get(v)!);
        const path = await this.route([depot, ...points, ...(opts.returnToDepot ? [depot] : [])]);
        routes.push({
          vehicleId: r.vehicle,
          route: {
            order: visit,
            legs: path.legs.slice(0, visit.length),
            returnLeg: opts.returnToDepot ? path.legs[visit.length] ?? null : null,
            geometry: path.geometry,
            distanceM: path.distanceM,
            durationS: path.durationS,
          },
        });
      }
      return { routes, dropped: [...(solution.dropped?.shipments ?? []), ...(solution.dropped?.services ?? [])], ref: id };
    }
    this.logger.warn(`Mapbox Optimization v2 ${id} no terminó a tiempo`);
    return null;
  }
}
