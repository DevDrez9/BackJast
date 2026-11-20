import { Test } from '@nestjs/testing';
import { TrackingService } from './tracking.service';
import { ArrivalNotifier } from './arrival-notifier.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { RoutingService } from '../routing/routing.service';
import { CustodyService } from '../custody/custody.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';

/** Rastreo: ingesta (descarta saltos/viejos), visibilidad y avisos de llegada. */
describe('TrackingService', () => {
  let service: TrackingService;
  let prisma: any;
  let redis: any;
  let arrivals: any;
  let hub: any;
  let store: Map<string, any>;

  const stop = (over: any = {}) => ({ id: 'st1', runId: 'run1', type: 'BUYER_DROPOFF', sellerId: null, shipmentId: 'sh1', lat: -16.5, lng: -68.13, status: 'PENDING', ...over });

  beforeEach(async () => {
    store = new Map();
    redis = {
      getJson: jest.fn(async (k: string) => store.get(k) ?? null),
      setJson: jest.fn(async (k: string, v: any) => (store.set(k, v), true)),
      acquire: jest.fn().mockResolvedValue(true),
      zadd: jest.fn(),
    };
    prisma = {
      deliveryProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'r1', isActive: true, isVerified: true, deletedAt: null, department: 'LA_PAZ', city: 'La Paz' }) },
      deliveryRun: { findFirst: jest.fn().mockResolvedValue({ id: 'run1', type: 'DELIVERY', status: 'IN_PROGRESS', stops: [stop()] }) },
      riderTrackPoint: { create: jest.fn().mockResolvedValue({}) },
      shipment: { findUnique: jest.fn().mockResolvedValue({ status: 'IN_TRANSIT', buyer: { userId: 'buyer' } }) },
    };
    arrivals = { near: jest.fn(), arrived: jest.fn() };
    hub = { emitToUser: jest.fn(), emitToStore: jest.fn(), emitToRoom: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        TrackingService,
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: redis },
        { provide: RoutingService, useValue: { eta: jest.fn().mockResolvedValue({ durationS: 900, distanceM: 4000 }) } },
        { provide: ArrivalNotifier, useValue: arrivals },
        { provide: CustodyService, useValue: { timeline: jest.fn() } },
        { provide: RealtimeHub, useValue: hub },
      ],
    }).compile();
    service = module.get(TrackingService);
  });

  it('sin ruta activa y fuera de turno no se comparte la ubicación', async () => {
    prisma.deliveryRun.findFirst.mockResolvedValue(null);
    prisma.deliveryShift = { findMany: jest.fn().mockResolvedValue([]) };
    await expect(service.ingest('riderUser', [{ lat: -16.5, lng: -68.1 }])).resolves.toEqual(expect.objectContaining({ accepted: 0 }));
    expect(redis.setJson).not.toHaveBeenCalled();
  });

  it('moto en turno sin ruta: guarda la posición (para elegir la más cercana) sin muestrear ni emitir', async () => {
    prisma.deliveryRun.findFirst.mockResolvedValue(null);
    prisma.deliveryShift = { findMany: jest.fn().mockResolvedValue([{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '00:00', endTime: '23:59' }]) };
    const res = await service.ingest('riderUser', [{ lat: -16.53, lng: -68.13, ts: Date.now() - 1000 }]);
    expect(res.accepted).toBe(1);
    expect(store.get('rider:pos:r1')).toEqual(expect.objectContaining({ lat: -16.53, runId: null }));
    expect(prisma.riderTrackPoint.create).not.toHaveBeenCalled();
  });

  it('guarda la última posición, muestrea a la base y emite al comprador cuando su entrega es la siguiente', async () => {
    const res = await service.ingest('riderUser', [{ lat: -16.53, lng: -68.13, ts: Date.now() - 1000 }]);
    expect(res.accepted).toBe(1);
    expect(store.get('rider:pos:r1')).toEqual(expect.objectContaining({ lat: -16.53, runId: 'run1' }));
    expect(prisma.riderTrackPoint.create).toHaveBeenCalled();
    expect(hub.emitToUser).toHaveBeenCalledWith('buyer', 'riderLocationUpdated', expect.objectContaining({ shipmentId: 'sh1', etaSeconds: 900 }));
  });

  it('descarta un salto imposible (más de ~200 km/h) y puntos viejos', async () => {
    const now = Date.now();
    const res = await service.ingest('riderUser', [
      { lat: -16.53, lng: -68.13, ts: now - 2000 },
      { lat: -17.5, lng: -68.13, ts: now - 1000 }, // 100 km en 1 s
      { lat: -16.53, lng: -68.13, ts: now - 20 * 60 * 1000 }, // 20 min atrás
    ]);
    expect(res.accepted).toBe(1);
    expect(store.get('rider:pos:r1').lat).toBe(-16.53);
  });

  it('a ≤ 100 m avisa "llegó"; a ≤ 500 m o ETA ≤ 5 min avisa "cerca"', async () => {
    await service.ingest('riderUser', [{ lat: -16.5004, lng: -68.13 }]); // ~45 m
    expect(arrivals.arrived).toHaveBeenCalledWith(expect.objectContaining({ id: 'st1' }));
    arrivals.arrived.mockClear();
    store.clear();
    await service.ingest('riderUser', [{ lat: -16.503, lng: -68.13 }]); // ~330 m
    expect(arrivals.near).toHaveBeenCalled();
    expect(arrivals.arrived).not.toHaveBeenCalled();
  });

  it('recojo: la tienda ve al repartidor mientras su parada es la siguiente', async () => {
    prisma.deliveryRun.findFirst.mockResolvedValue({ id: 'run1', type: 'PICKUP', status: 'IN_PROGRESS', stops: [stop({ type: 'STORE_PICKUP', sellerId: 's1', shipmentId: null })] });
    await service.ingest('riderUser', [{ lat: -16.55, lng: -68.13 }]);
    expect(hub.emitToStore).toHaveBeenCalledWith('s1', 'riderLocationUpdated', expect.objectContaining({ type: 'PICKUP' }));
    expect(hub.emitToUser).not.toHaveBeenCalled();
  });
});

describe('ArrivalNotifier', () => {
  it('el aviso "cerca" sale una sola vez aunque lleguen varias posiciones (marca atómica)', async () => {
    const prisma: any = {
      runStop: { updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }) },
      shipment: { findUnique: jest.fn().mockResolvedValue({ buyer: { userId: 'buyer' } }) },
    };
    const notifications = { createNotification: jest.fn() };
    const n = new ArrivalNotifier(prisma, notifications as any, undefined);
    const s = { id: 'st1', runId: 'run1', type: 'BUYER_DROPOFF' as any, sellerId: null, shipmentId: 'sh1' };
    await n.near(s, 240);
    await n.near(s, 200);
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createNotification).toHaveBeenCalledWith('buyer', 'El repartidor está cerca', 'Llega en unos 4 min.', 'DELIVERY', '/orders');
  });
});
