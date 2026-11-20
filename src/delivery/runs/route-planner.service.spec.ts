import { RoutePlannerService } from './route-planner.service';
import { RoutingService } from '../routing/routing.service';

/**
 * Ruteo por zonas (y por turno): recojo en la mañana, reparto en la tarde y entregas
 * ordenadas para llegar dentro del horario de recepción del comprador.
 * Proveedor de rutas LOCAL (sin Mapbox).
 */
describe('RoutePlannerService (zonas, mañana/tarde, horario de recepción)', () => {
  let prisma: any;
  let service: RoutePlannerService;
  let runs: any[];

  // Martes 13/10/2026 en hora de Bolivia (UTC-4)
  const boliviaAt = (hhmm: string) => new Date(`2026-10-13T${String(Number(hhmm.slice(0, 2)) + 4).padStart(2, '0')}:${hhmm.slice(3)}:00.000Z`);
  const warehouse = {
    id: 'w1', code: 'LPZ', name: 'Depósito LPZ', isActive: true, department: 'LA_PAZ', zone: 'LA_PAZ:la paz el alto',
    lat: -16.5096, lng: -68.1254,
    routeWindowStart: '08:00', routeCutoff: '13:00', deliveryWindowStart: '14:00', deliveryWindowEnd: '19:00',
    workDays: [1, 2, 3, 4, 5, 6], maxStopsPerRun: 10, maxPackagesPerRun: 30, lastAutoRoutedOn: null, lastAutoDeliveryRoutedOn: null,
  };
  const pickupOrder = (id: string, sellerId: string, zoneId: string | null, lat: number, lng: number) => ({
    id,
    product: { seller: { id: sellerId, storeName: `Tienda ${sellerId}`, pickupLat: lat, pickupLng: lng, pickupZoneId: zoneId } },
  });
  const shipment = (id: string, zoneId: string | null, lat: number, lng: number, receptionFrom: string | null = null, receptionTo: string | null = null) => ({
    id, dropoffLat: lat, dropoffLng: lng, dropoffZoneId: zoneId, receptionFrom, receptionTo, orders: [{ id: `o-${id}` }],
  });

  beforeEach(() => {
    runs = [];
    prisma = {
      warehouse: {
        findUnique: jest.fn().mockResolvedValue(warehouse),
        findMany: jest.fn().mockResolvedValue([warehouse]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderTicket: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      shipment: { findMany: jest.fn().mockResolvedValue([]) },
      deliveryProfile: { findMany: jest.fn().mockResolvedValue([]) },
      deliveryRun: {
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          runs.push(data);
          return { id: `run${runs.length}`, stops: data.stops.create.map((s: any, i: number) => ({ id: `st${i}`, sellerId: s.seller?.connect.id ?? null })) };
        }),
      },
      $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
    };
    const routing = new RoutingService(); // sin MAPBOX_SECRET_TOKEN → LOCAL
    service = new RoutePlannerService(prisma, routing, { createNotification: jest.fn() } as any, { acquire: jest.fn().mockResolvedValue(true), lock: jest.fn().mockResolvedValue('t'), unlock: jest.fn().mockResolvedValue(undefined) } as any);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  });

  afterEach(() => jest.useRealTimers());

  it('el recojo solo se rutea en la mañana y la entrega solo en la tarde', async () => {
    jest.setSystemTime(boliviaAt('15:00'));
    await expect(service.generate('w1', { types: ['PICKUP' as any] })).rejects.toThrow('Las rutas de recojo se generan en la mañana');
    jest.setSystemTime(boliviaAt('10:00'));
    await expect(service.generate('w1', { types: ['DELIVERY' as any] })).rejects.toThrow('Las rutas de entrega se generan en la tarde');
    jest.setSystemTime(boliviaAt('13:30'));
    await expect(service.generate('w1')).rejects.toThrow('Fuera de horario');
  });

  it('sin tipos, en la mañana genera solo recojo: una ruta por zona y la parada guarda su zona', async () => {
    jest.setSystemTime(boliviaAt('10:00'));
    prisma.orderTicket.findMany.mockResolvedValue([
      pickupOrder('o1', 's1', 'z-cen', -16.4957, -68.1336),
      pickupOrder('o2', 's2', 'z-sop', -16.5103, -68.1267),
      pickupOrder('o3', 's3', 'z-cen', -16.4990, -68.1350),
      pickupOrder('o4', 's1', 'z-cen', -16.4957, -68.1336), // misma tienda: una parada
    ]);
    const res = await service.generate('w1');
    expect(prisma.shipment.findMany).not.toHaveBeenCalled();
    expect(res.pickupRuns).toBe(2);
    expect(res.deliveryRuns).toBe(0);
    expect(res.zones).toEqual(expect.arrayContaining([{ zoneId: 'z-cen', runs: 1, stops: 2 }, { zoneId: 'z-sop', runs: 1, stops: 1 }]));
    const cen = runs.find((r) => r.zoneId === 'z-cen');
    expect(cen.type).toBe('PICKUP');
    expect(cen.stops.create.filter((s: any) => s.type === 'STORE_PICKUP').every((s: any) => s.zone.connect.id === 'z-cen')).toBe(true);
    // vuelve al depósito y guarda salida y fin estimado
    expect(cen.stops.create[cen.stops.create.length - 1].type).toBe('WAREHOUSE');
    expect(cen.plannedStartAt).toEqual(boliviaAt('10:00'));
    expect(cen.estimatedEndAt.getTime()).toBeGreaterThan(cen.plannedStartAt.getTime());
  });

  it('la entrega sale al inicio de la tarde y deja para mañana a quien ya no puede recibir', async () => {
    jest.setSystemTime(boliviaAt('15:30'));
    prisma.shipment.findMany.mockResolvedValue([
      shipment('sh-ok', 'z-sop', -16.5103, -68.1267, '15:00', '19:00'),
      shipment('sh-tarde', 'z-sop', -16.5110, -68.1270, '14:00', '15:00'), // ya pasó su horario
      shipment('sh-sinpin', 'z-sop', null as any, null as any),
    ]);
    const res = await service.generate('w1', { types: ['DELIVERY' as any] });
    expect(res.deliveryRuns).toBe(1);
    expect(res.skipped.outsideReceptionWindow).toEqual(['sh-tarde']);
    expect(res.skipped.shipmentsWithoutLocation).toEqual(['sh-sinpin']);
    expect(runs[0].plannedStartAt).toEqual(boliviaAt('15:30'));
  });

  it('ordena las entregas para llegar dentro del horario aunque no sea el recorrido más corto', async () => {
    jest.setSystemTime(boliviaAt('14:00'));
    prisma.shipment.findMany.mockResolvedValue([
      shipment('cerca', 'z-sur', -16.5100, -68.1260), // sin horario, al lado del depósito
      shipment('lejos', 'z-sur', -16.5500, -68.0800, '14:00', '14:30'), // ~27 min de viaje, cierra 14:30
    ]);
    await service.generate('w1', { types: ['DELIVERY' as any] });
    const stops = runs[0].stops.create;
    expect(stops.map((s: any) => s.shipment.connect.id)).toEqual(['lejos', 'cerca']);
    expect(stops[0].etaAt.getTime()).toBeLessThanOrEqual(boliviaAt('14:30').getTime());
    expect(runs[0].zoneId).toBe('z-sur');
  });

  it('turno de entrega de una zona: solo compradores de esa zona, salida al inicio del turno y queda el turno en la ruta', async () => {
    jest.setSystemTime(boliviaAt('13:50'));
    prisma.shipment.findMany.mockResolvedValue([shipment('sh1', 'z-sop', -16.5103, -68.1267)]);
    const res = await service.generate('w1', { auto: true, types: ['DELIVERY' as any], zoneId: 'z-sop', shiftId: 'turno1', startAt: boliviaAt('14:00') });
    expect(prisma.shipment.findMany.mock.calls[0][0].where.dropoffZoneId).toBe('z-sop');
    expect(runs).toHaveLength(1);
    expect(runs[0].shiftId).toBe('turno1');
    expect(runs[0].plannedStartAt).toEqual(boliviaAt('14:00'));
    expect(res.runIds).toEqual(['run1']);
  });

  it('turno de recojo de una zona: solo tiendas de esa zona', async () => {
    jest.setSystemTime(boliviaAt('09:00'));
    prisma.orderTicket.findMany.mockResolvedValue([pickupOrder('o1', 's1', 'z-cen', -16.4957, -68.1336)]);
    const res = await service.generate('w1', { auto: true, types: ['PICKUP' as any], zoneId: 'z-cen', shiftId: 'turno2' });
    expect(prisma.orderTicket.findMany.mock.calls[0][0].where.product).toEqual({ seller: { pickupZoneId: 'z-cen' } });
    expect(runs.map((r) => [r.type, r.shiftId])).toEqual([['PICKUP', 'turno2']]);
    expect(res.runIds).toHaveLength(1);
    expect(prisma.shipment.findMany).not.toHaveBeenCalled();
  });
});
