import { PriorityDispatchService } from './priority-dispatch.service';

/**
 * Delivery prioritario: el envío listo va solo a la moto LIBRE más cercana en
 * turno; sin moto libre queda en cola para el cron de cada minuto.
 */
describe('PriorityDispatchService', () => {
  let prisma: any;
  let redis: any;
  let delivery: any;
  let notifications: any;
  let service: PriorityDispatchService;

  // Jueves 05/11/2026 10:00 en Bolivia
  const now = new Date('2026-11-05T14:00:00.000Z');
  const AREA = 'LA_PAZ:la paz el alto';
  const moto = (id: string, over: any = {}) => ({ deliveryProfile: { id, userId: `u-${id}`, riderType: 'PRIORITY', isActive: true, isVerified: true, deletedAt: null, ...over } });
  const turno = (riders: any[], over: any = {}) => ({ id: 't1', type: 'PRIORITY', area: AREA, zoneId: null, weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '08:00', endTime: '20:00', isActive: true, riders, ...over });
  const shipment = (over: any = {}) => ({
    id: 'sh1', status: 'READY_FOR_PICKUP', deliveryType: 'PRIORITY', pickupDeliveryId: null, originZone: AREA,
    orders: [{ product: { seller: { storeName: 'Tienda Demo', pickupLat: -16.5, pickupLng: -68.13, pickupZoneId: 'z-sop', pickupZone: { name: 'Sopocachi' } } } }],
    ...over,
  });

  beforeEach(() => {
    prisma = {
      shipment: {
        findUnique: jest.fn().mockResolvedValue(shipment()),
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      deliveryShift: { findMany: jest.fn().mockResolvedValue([turno([moto('lejos'), moto('cerca'), moto('ocupada')])]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
    };
    redis = {
      lock: jest.fn().mockResolvedValue('tok'),
      acquire: jest.fn().mockResolvedValue(true),
      unlock: jest.fn(),
      mgetJson: jest.fn().mockImplementation(async (keys: string[]) =>
        keys.map((k) =>
          k.endsWith(':cerca') ? { lat: -16.501, lng: -68.131, ts: now.getTime() - 60_000 } : k.endsWith(':lejos') ? { lat: -16.55, lng: -68.08, ts: now.getTime() - 60_000 } : null,
        ),
      ),
    };
    delivery = { assignPriority: jest.fn().mockResolvedValue(true) };
    notifications = { createNotification: jest.fn() };
    service = new PriorityDispatchService(prisma, redis, delivery, notifications);
  });

  it('asigna a la moto libre más cercana a la tienda y le avisa', async () => {
    prisma.shipment.findMany.mockResolvedValue([{ pickupDeliveryId: 'ocupada' }]);
    const res = await service.dispatch('sh1', now);
    expect(res).toEqual(expect.objectContaining({ assigned: true, riderId: 'cerca' }));
    expect(delivery.assignPriority).toHaveBeenCalledWith('sh1', 'cerca');
    expect(notifications.createNotification).toHaveBeenCalledWith('u-cerca', 'Nuevo envío prioritario', expect.stringContaining('Tienda Demo (Sopocachi)'), 'DELIVERY', '/delivery/shipments/sh1');
    // turnos que cubren la zona de la tienda (o toda la ciudad)
    expect(prisma.deliveryShift.findMany.mock.calls[0][0].where).toEqual(expect.objectContaining({ type: 'PRIORITY', area: AREA, OR: [{ zoneId: null }, { zoneId: 'z-sop' }] }));
    expect(redis.unlock).toHaveBeenCalledWith(`priority:dispatch:${AREA}`, 'tok');
  });

  it('sin posición reciente: la que lleva más tiempo sin un prioritario', async () => {
    redis.mgetJson.mockResolvedValue([null, null, null]);
    prisma.shipment.groupBy.mockResolvedValue([
      { pickupDeliveryId: 'lejos', _max: { assignedAt: new Date('2026-11-05T13:50:00Z') } },
      { pickupDeliveryId: 'cerca', _max: { assignedAt: new Date('2026-11-05T13:00:00Z') } },
    ]);
    await service.dispatch('sh1', now);
    // 'ocupada' nunca tuvo uno → primero
    expect(delivery.assignPriority.mock.calls[0][1]).toBe('ocupada');
  });

  it('todas las motos ocupadas: queda en cola', async () => {
    prisma.shipment.findMany.mockResolvedValue([{ pickupDeliveryId: 'lejos' }, { pickupDeliveryId: 'cerca' }, { pickupDeliveryId: 'ocupada' }]);
    await expect(service.dispatch('sh1', now)).resolves.toEqual({ assigned: false, reason: 'NO_FREE_RIDER', detail: '3 moto(s) en turno: 3 ocupada(s)' });
    expect(delivery.assignPriority).not.toHaveBeenCalled();
  });

  it('un prioritario viejo sin movimiento no deja a la moto ocupada (BT1)', async () => {
    await service.dispatch('sh1', now);
    // «ocupada» = prioritario en curso con asignación, recojo, salida o llegada en las últimas horas
    const where = prisma.shipment.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ in: ['ASSIGNED', 'PICKED_UP', 'IN_TRANSIT'] });
    const since = where.OR[0].assignedAt.gte as Date;
    expect(now.getTime() - since.getTime()).toBe(3 * 60 * 60 * 1000);
    expect(where.OR.map((o: any) => Object.keys(o)[0])).toEqual(['assignedAt', 'pickedUpAt', 'dispatchedAt', 'arrivedAt']);
  });

  it('fuera del turno de motos no se asigna', async () => {
    prisma.deliveryShift.findMany.mockResolvedValue([turno([moto('cerca')], { startTime: '18:00', endTime: '22:00' })]);
    await expect(service.dispatch('sh1', now)).resolves.toEqual(expect.objectContaining({ assigned: false, reason: 'NO_SHIFT' }));
  });

  it('las motos inactivas o de otro tipo no reciben envíos', async () => {
    prisma.deliveryShift.findMany.mockResolvedValue([turno([moto('a', { isActive: false }), moto('b', { riderType: 'STANDARD' })])]);
    await expect(service.dispatch('sh1', now)).resolves.toEqual({ assigned: false, reason: 'NO_FREE_RIDER', detail: '0 moto(s) en turno: 0 ocupada(s), 2 inactiva(s) o sin verificar' });
  });

  it('un envío que ya tiene moto o no es prioritario no se toca', async () => {
    prisma.shipment.findUnique.mockResolvedValue(shipment({ pickupDeliveryId: 'x' }));
    await expect(service.dispatch('sh1', now)).resolves.toEqual({ assigned: false, reason: 'NOT_PENDING' });
    expect(redis.lock).not.toHaveBeenCalled();
  });

  it('el cron despacha la cola de prioritarios pagados', async () => {
    prisma.shipment.findMany.mockResolvedValueOnce([{ id: 'sh1' }, { id: 'sh2' }]).mockResolvedValue([]);
    const res = await service.dispatchQueued(now);
    expect(prisma.shipment.findMany.mock.calls[0][0].where.AND[0]).toEqual(
      expect.objectContaining({ deliveryType: 'PRIORITY', status: 'READY_FOR_PICKUP', pickupDeliveryId: null, paymentIntent: { paidAt: { not: null } } }),
    );
    expect(res).toEqual({ pending: 2, assigned: 2, expired: 0 });
  });

  it('B6 del 19-11: solo despacha solo los listos hace menos de PRIORITY_QUEUE_MAX_HOURS (4 h)', async () => {
    prisma.shipment.findMany.mockResolvedValue([]);
    await service.dispatchQueued(now);
    const fresh = prisma.shipment.findMany.mock.calls[0][0].where.AND[1];
    const cutoff = new Date(now.getTime() - 4 * 3_600_000);
    expect(fresh).toEqual({ OR: [{ orders: { some: { readyAt: { gte: cutoff } } } }, { orders: { every: { readyAt: null } }, updatedAt: { gte: cutoff } }] });
    // La segunda consulta trae los vencidos (los mismos filtros, negados)
    expect(prisma.shipment.findMany.mock.calls[1][0].where.AND[1]).toEqual({ NOT: fresh });
  });

  it('B6 del 19-11: un prioritario vencido en cola no se asigna; avisa al admin', async () => {
    const old = { id: 'd029cdb0-0000', updatedAt: now, orders: [{ readyAt: new Date(now.getTime() - 14 * 24 * 3_600_000), product: { seller: { storeName: 'Tienda Demo' } } }] };
    prisma.shipment.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([old]);
    const res = await service.dispatchQueued(now);
    expect(res).toEqual({ pending: 0, assigned: 0, expired: 1 });
    expect(delivery.assignPriority).not.toHaveBeenCalled();
    expect(notifications.createNotification).toHaveBeenCalledWith(
      'admin1',
      'Prioritarios vencidos en cola',
      expect.stringContaining('1 prioritario espera moto hace más de 4 h y ya no se asigna solo: #D029CDB0 (Tienda Demo, 336 h)'),
      'DELIVERY',
      '/admin/delivery/shipments?deliveryType=PRIORITY&status=READY_FOR_PICKUP',
    );
  });

  it('N1 del 19-11: varios vencidos van en UN aviso por día', async () => {
    const mk = (i: number) => ({ id: `0eeff0${i}0-0000`, updatedAt: now, orders: [{ readyAt: new Date(now.getTime() - (5 + i) * 3_600_000), product: { seller: { storeName: 'Fit Sajama' } } }] });
    const many = Array.from({ length: 12 }, (_, i) => mk(i));
    prisma.shipment.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(many);
    await service.dispatchQueued(now);
    const titles = notifications.createNotification.mock.calls.map((c: any[]) => c[1]);
    expect(titles).toEqual(['Prioritarios vencidos en cola']);
    expect(notifications.createNotification.mock.calls[0][2]).toEqual(expect.stringContaining('12 prioritarios esperan moto hace más de 4 h'));
    expect(notifications.createNotification.mock.calls[0][2]).toEqual(expect.stringContaining('y 4 más'));
    // Mismo día: no se repite
    notifications.createNotification.mockClear();
    prisma.shipment.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(many);
    await service.dispatchQueued(now);
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('en cola más de 10 min: avisa una vez al admin con el motivo', async () => {
    const queued = { id: 'abcdef12-0000', updatedAt: now, orders: [{ readyAt: new Date(now.getTime() - 12 * 60_000), product: { seller: { storeName: 'Tienda Demo' } } }] };
    prisma.shipment.findMany
      .mockResolvedValueOnce([queued]) // cola
      .mockResolvedValueOnce([{ pickupDeliveryId: 'lejos' }, { pickupDeliveryId: 'cerca' }, { pickupDeliveryId: 'ocupada' }]) // todas ocupadas
      .mockResolvedValueOnce([]); // vencidos
    prisma.shipment.findUnique.mockResolvedValue(shipment({ id: queued.id }));
    const res = await service.dispatchQueued(now);
    expect(res).toEqual({ pending: 1, assigned: 0, expired: 0 });
    expect(notifications.createNotification).toHaveBeenCalledWith(
      'admin1',
      'Prioritario sin moto',
      expect.stringContaining('#ABCDEF12 de Tienda Demo espera moto hace 12 min (3 moto(s) en turno: 3 ocupada(s))'),
      'DELIVERY',
      '/admin/delivery/shipments',
    );
  });

  it('avisa al admin de un prioritario «en curso» sin movimiento', async () => {
    prisma.shipment.findMany.mockResolvedValue([
      { id: '3f818bb2-0000', status: 'IN_TRANSIT', assignedAt: null, pickedUpAt: null, dispatchedAt: new Date(now.getTime() - 26 * 3_600_000), arrivedAt: null, pickupDelivery: { user: { displayName: 'Carlos Mamani' } } },
    ]);
    await expect(service.reportStale(now)).resolves.toEqual({ stale: 1 });
    expect(notifications.createNotification).toHaveBeenCalledWith(
      'admin1',
      'Prioritarios sin movimiento',
      expect.stringContaining('1 prioritario sigue en curso sin movimiento: #3F818BB2 («En camino» hace 26 h, Carlos Mamani)'),
      'DELIVERY',
      '/admin/delivery/shipments?deliveryType=PRIORITY',
    );
  });
});
