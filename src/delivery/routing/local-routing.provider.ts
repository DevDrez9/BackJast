import { haversineM } from './geo.util';
import { LatLng, LineString, OptimizedRoute, RouteLeg, RoutePoint, RoutingProvider } from './routing.types';

/** Factor de calle (la ruta real es más larga que la línea recta). */
const ROAD_FACTOR = Number(process.env.ROUTING_ROAD_FACTOR) || 1.35;
/** Velocidad promedio del repartidor en ciudad (km/h). */
const AVG_SPEED_KMH = Number(process.env.DELIVERY_AVG_SPEED_KMH) || 20;

/** Tramo estimado sin llamar a Mapbox (línea recta × factor de calle, velocidad promedio). */
export function estimateLeg(a: LatLng, b: LatLng): RouteLeg {
  const distanceM = Math.round(haversineM(a, b) * ROAD_FACTOR);
  return { distanceM, durationS: Math.round(distanceM / ((AVG_SPEED_KMH * 1000) / 3600)) };
}

function line(points: LatLng[]): LineString {
  return { type: 'LineString', coordinates: points.map((p) => [p.lng, p.lat]) };
}

function tourLength(start: LatLng, order: RoutePoint[], roundtrip: boolean): number {
  let total = 0;
  let prev = start;
  for (const p of order) {
    total += haversineM(prev, p);
    prev = p;
  }
  if (roundtrip) total += haversineM(prev, start);
  return total;
}

/**
 * Sin token de Mapbox: vecino más cercano + mejora 2-opt sobre la distancia en
 * línea recta, y ETA con velocidad promedio. Sirve para staging/desarrollo y
 * como respaldo si Mapbox falla.
 */
export class LocalRoutingProvider implements RoutingProvider {
  readonly name = 'LOCAL' as const;

  async optimize(start: LatLng, stops: RoutePoint[], opts: { roundtrip: boolean }): Promise<OptimizedRoute> {
    const remaining = [...stops];
    const order: RoutePoint[] = [];
    let current: LatLng = start;
    while (remaining.length) {
      let best = 0;
      for (let i = 1; i < remaining.length; i++) {
        if (haversineM(current, remaining[i]) < haversineM(current, remaining[best])) best = i;
      }
      const next = remaining.splice(best, 1)[0];
      order.push(next);
      current = next;
    }
    // 2-opt
    let improved = order.length > 3;
    let guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (let i = 0; i < order.length - 1; i++) {
        for (let k = i + 1; k < order.length; k++) {
          const candidate = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
          if (tourLength(start, candidate, opts.roundtrip) + 1 < tourLength(start, order, opts.roundtrip)) {
            order.splice(0, order.length, ...candidate);
            improved = true;
          }
        }
      }
    }
    const legs: RouteLeg[] = [];
    let prev = start;
    for (const p of order) {
      legs.push(estimateLeg(prev, p));
      prev = p;
    }
    const returnLeg = opts.roundtrip && order.length ? estimateLeg(prev, start) : null;
    const all = [...legs, ...(returnLeg ? [returnLeg] : [])];
    return {
      order: order.map((p) => p.id),
      legs,
      returnLeg,
      geometry: line([start, ...order, ...(opts.roundtrip ? [start] : [])]),
      distanceM: all.reduce((a, l) => a + l.distanceM, 0),
      durationS: all.reduce((a, l) => a + l.durationS, 0),
    };
  }

  async route(points: LatLng[]) {
    const legs: RouteLeg[] = [];
    for (let i = 1; i < points.length; i++) legs.push(estimateLeg(points[i - 1], points[i]));
    return {
      legs,
      geometry: points.length > 1 ? line(points) : null,
      distanceM: legs.reduce((a, l) => a + l.distanceM, 0),
      durationS: legs.reduce((a, l) => a + l.durationS, 0),
    };
  }

  async eta(from: LatLng, to: LatLng): Promise<RouteLeg> {
    return estimateLeg(from, to);
  }
}
