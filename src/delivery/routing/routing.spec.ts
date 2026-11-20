import { LocalRoutingProvider } from './local-routing.provider';
import { MapboxRoutingProvider } from './mapbox-routing.provider';
import { RoutingService } from './routing.service';
import { haversineM, sweepClusters } from './geo.util';

const depot = { lat: -16.5, lng: -68.13 };

describe('LocalRoutingProvider (sin token de Mapbox)', () => {
  const p = new LocalRoutingProvider();

  it('ordena las paradas por cercanía y calcula tramos', async () => {
    const stops = [
      { id: 'far', lat: -16.56, lng: -68.13 },
      { id: 'near', lat: -16.51, lng: -68.13 },
      { id: 'mid', lat: -16.53, lng: -68.13 },
    ];
    const r = await p.optimize(depot, stops, { roundtrip: true });
    expect(r.order).toEqual(['near', 'mid', 'far']);
    expect(r.legs).toHaveLength(3);
    expect(r.returnLeg).not.toBeNull();
    expect(r.geometry?.coordinates[0]).toEqual([depot.lng, depot.lat]);
    expect(r.durationS).toBeGreaterThan(0);
  });

  it('ETA con velocidad promedio y factor de calle', async () => {
    const leg = await p.eta(depot, { lat: -16.51, lng: -68.13 });
    expect(leg.distanceM).toBeGreaterThan(haversineM(depot, { lat: -16.51, lng: -68.13 }));
    expect(leg.durationS).toBeGreaterThan(0);
  });
});

describe('sweepClusters', () => {
  it('respeta el máximo de paradas y de paquetes por ruta', () => {
    const stops = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, lat: -16.5 + Math.cos(i) / 100, lng: -68.13 + Math.sin(i) / 100, size: 2 }));
    const clusters = sweepClusters(depot, stops, 3, 5);
    expect(clusters.every((c) => c.length <= 3)).toBe(true);
    expect(clusters.every((c) => c.reduce((a, s) => a + s.size, 0) <= 5)).toBe(true);
    expect(clusters.flat()).toHaveLength(7);
  });
});

describe('MapboxRoutingProvider (listo para cuando se tenga el token)', () => {
  it('Optimization v1: arma la URL roundtrip desde el depósito y traduce el orden de visita', async () => {
    const http: any = {
      get: jest.fn().mockResolvedValue({
        data: {
          code: 'Ok',
          waypoints: [{ waypoint_index: 0 }, { waypoint_index: 2 }, { waypoint_index: 1 }],
          trips: [{ legs: [{ duration: 60, distance: 500 }, { duration: 120, distance: 900 }, { duration: 90, distance: 700 }], geometry: { type: 'LineString', coordinates: [] } }],
        },
      }),
    };
    const p = new MapboxRoutingProvider('sk.test', { v2: false, http });
    const r = await p.optimize(depot, [{ id: 'a', lat: -16.51, lng: -68.12 }, { id: 'b', lat: -16.52, lng: -68.11 }], { roundtrip: true });
    const [url, cfg] = http.get.mock.calls[0];
    expect(url).toBe('/optimized-trips/v1/mapbox/driving/-68.130000,-16.500000;-68.120000,-16.510000;-68.110000,-16.520000');
    expect(cfg.params).toEqual(expect.objectContaining({ access_token: 'sk.test', source: 'first', roundtrip: 'true', geometries: 'geojson' }));
    expect(r.order).toEqual(['b', 'a']); // b tiene waypoint_index 1
    expect(r.legs).toEqual([{ durationS: 60, distanceM: 500 }, { durationS: 120, distanceM: 900 }]);
    expect(r.returnLeg).toEqual({ durationS: 90, distanceM: 700 });
  });

  it('error de Mapbox se propaga (RoutingService responde con el proveedor local)', async () => {
    const http: any = { get: jest.fn().mockResolvedValue({ data: { code: 'NoRoute' } }) };
    const p = new MapboxRoutingProvider('sk.test', { v2: false, http });
    await expect(p.eta(depot, depot)).rejects.toThrow('NoRoute');

    const svc = new RoutingService();
    svc.setProvider(p);
    const leg = await svc.eta(depot, { lat: -16.51, lng: -68.13 });
    expect(leg.durationS).toBeGreaterThan(0);
  });

  it('más de 11 paradas no se mandan a v1', async () => {
    const p = new MapboxRoutingProvider('sk.test', { v2: false, http: { get: jest.fn() } as any });
    const stops = Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, lat: -16.5, lng: -68.1 }));
    await expect(p.optimize(depot, stops, { roundtrip: true })).rejects.toThrow('hasta 11 paradas');
  });

  it('v2 desactivado: planFleet devuelve null (se agrupa localmente)', async () => {
    const p = new MapboxRoutingProvider('sk.test', { v2: false, http: {} as any });
    await expect(p.planFleet(depot, [{ id: 'a', lat: 0, lng: 0, size: 1 }], [{ id: 'v1', capacity: 10 }], { returnToDepot: true })).resolves.toBeNull();
  });

  it('v2: envía el problema con capacidad y lee el orden de la solución', async () => {
    const http: any = {
      post: jest.fn().mockResolvedValue({ data: { id: 'job1', status: 'pending' } }),
      get: jest
        .fn()
        .mockResolvedValueOnce({ status: 200, data: { dropped: { shipments: ['c'] }, routes: [{ vehicle: 'v1', stops: [{ type: 'start' }, { type: 'pickup', pickups: ['b'] }, { type: 'pickup', pickups: ['a'] }, { type: 'end' }] }] } })
        .mockResolvedValue({ data: { code: 'Ok', routes: [{ legs: [{ duration: 10, distance: 100 }, { duration: 20, distance: 200 }, { duration: 30, distance: 300 }], geometry: { coordinates: [] } }] } }),
    };
    process.env.MAPBOX_V2_POLL_MS = '1';
    const p = new MapboxRoutingProvider('sk.test', { v2: true, http });
    const plan = await p.planFleet(
      depot,
      [{ id: 'a', lat: -16.51, lng: -68.12, size: 2 }, { id: 'b', lat: -16.52, lng: -68.11, size: 1 }, { id: 'c', lat: -16.6, lng: -68.2, size: 1 }],
      [{ id: 'v1', capacity: 3 }],
      { returnToDepot: true },
    );
    const problem = http.post.mock.calls[0][1];
    expect(problem.vehicles[0]).toEqual(expect.objectContaining({ start_location: 'depot', end_location: 'depot', capacities: { boxes: 3 } }));
    expect(problem.shipments[0]).toEqual(expect.objectContaining({ name: 'a', from: 'loc-a', to: 'depot', size: { boxes: 2 } }));
    expect(plan!.routes[0].route.order).toEqual(['b', 'a']);
    expect(plan!.dropped).toEqual(['c']);
    expect(plan!.ref).toBe('job1');
  });

  it('sin MAPBOX_SECRET_TOKEN se usa el proveedor local', () => {
    expect(RoutingService.fromEnv(new LocalRoutingProvider(), {} as any).name).toBe('LOCAL');
    expect(RoutingService.fromEnv(new LocalRoutingProvider(), { MAPBOX_SECRET_TOKEN: 'sk.x' } as any).name).toBe('MAPBOX');
  });
});
