import { RunCleanupService, isEmptyRun, isStaleRun } from './run-cleanup.service';

/**
 * B2 / B3 / B4 del 19-11: rutas viejas vacías que bloqueaban las de hoy, envíos
 * colgados de rutas que nunca se hicieron y fechas estimadas que ya pasaron.
 */
describe('RunCleanupService (rutas vencidas y fechas que pasaron)', () => {
  // Jueves 19/11/2026 13:22 en Bolivia
  const now = new Date('2026-11-19T17:22:00.000Z');
  const AREA = 'LA_PAZ:la paz el alto';
  let prisma: any;
  let runs: any;
  let notifications: any;
  let redis: any;
  let service: RunCleanupService;

  beforeEach(() => {
    prisma = {
      deliveryRun: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      runStop: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      orderTicket: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      shipment: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      deliveryShift: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
    runs = { maybeComplete: jest.fn().mockResolvedValue(true) };
    notifications = { createNotification: jest.fn() };
    redis = { acquire: jest.fn().mockResolvedValue(true) };
    service = new RunCleanupService(prisma, runs, notifications, redis);
  });

  describe('reglas', () => {
    it('una ruta asignada de un día anterior está vencida; la de hoy o la prioritaria no', () => {
      expect(isStaleRun({ type: 'DELIVERY' as any, status: 'ASSIGNED' as any, serviceDate: new Date('2026-11-05T00:00:00.000Z') }, now)).toBe(true);
      expect(isStaleRun({ type: 'DELIVERY' as any, status: 'ASSIGNED' as any, serviceDate: new Date('2026-11-19T00:00:00.000Z') }, now)).toBe(false);
      expect(isStaleRun({ type: 'DELIVERY' as any, status: 'IN_PROGRESS' as any, serviceDate: new Date('2026-11-05T00:00:00.000Z') }, now)).toBe(false);
      expect(isStaleRun({ type: 'PRIORITY' as any, status: 'ASSIGNED' as any, serviceDate: new Date('2026-11-05T00:00:00.000Z') }, now)).toBe(false);
    });

    it('una ruta solo con la parada del depósito (o sin paradas) está vacía', () => {
      expect(isEmptyRun({ type: 'DELIVERY' as any, stops: [] })).toBe(true);
      expect(isEmptyRun({ type: 'PICKUP' as any, stops: [{ type: 'WAREHOUSE' as any, status: 'PENDING' as any }, { type: 'STORE_PICKUP' as any, status: 'SKIPPED' as any }] })).toBe(true);
      expect(isEmptyRun({ type: 'PICKUP' as any, stops: [{ type: 'STORE_PICKUP' as any, status: 'PENDING' as any }] })).toBe(false);
    });
  });

  it('B2: cancela las rutas asignadas sin paradas abiertas (las de Jorge del 5 nov)', async () => {
    prisma.deliveryRun.findMany.mockResolvedValueOnce([{ id: 'r-vacia', status: 'ASSIGNED' }, { id: 'r-curso', status: 'IN_PROGRESS' }]);
    await expect(service.closeEmptyRuns(now)).resolves.toEqual({ cancelled: 1, completed: 1 });
    expect(prisma.deliveryRun.findMany.mock.calls[0][0].where).toEqual(
      expect.objectContaining({ stops: { none: { type: { not: 'WAREHOUSE' }, status: { in: ['PENDING', 'ARRIVED'] } } } }),
    );
    expect(prisma.deliveryRun.updateMany).toHaveBeenCalledWith({ where: { id: 'r-vacia', status: { in: ['PLANNED', 'ASSIGNED'] } }, data: { status: 'CANCELLED', cancelledAt: now } });
    expect(runs.maybeComplete).toHaveBeenCalledWith('r-curso');
  });

  it('B3: cancela la ruta de recojo vencida, suelta los pedidos y avisa al repartidor y al admin', async () => {
    prisma.deliveryRun.findMany.mockResolvedValueOnce([
      {
        id: 'r-recojo', type: 'PICKUP', serviceDate: new Date('2026-11-05T00:00:00.000Z'), riderId: 'jorge', rider: { userId: 'u-jorge' },
        stops: [{ id: 'st1', type: 'STORE_PICKUP', shipment: null, orders: [{ shipmentId: 'd3cc692a-0000' }] }],
      },
    ]);
    const res = await service.cancelStaleRuns(now);
    expect(res).toEqual({ cancelled: 1, released: ['d3cc692a-0000'] });
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({ where: { pickupStop: { runId: 'r-recojo' }, deliveryStatus: 'READY_FOR_PICKUP' }, data: { pickupStopId: null } });
    expect(prisma.runStop.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'SKIPPED', failReason: 'Ruta vencida: no se hizo el 2026-11-05' } }));
    expect(notifications.createNotification).toHaveBeenCalledWith('u-jorge', 'Rutas vencidas cerradas', expect.stringContaining('1 ruta(s) de días anteriores'), 'DELIVERY', '/delivery/runs');
    expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Rutas vencidas cerradas', expect.any(String), 'DELIVERY', '/admin/delivery/runs?status=CANCELLED');
  });

  it('no suelta sola una ruta vencida con paquetes cargados', async () => {
    prisma.deliveryRun.findMany.mockResolvedValueOnce([
      { id: 'r-ent', type: 'DELIVERY', serviceDate: new Date('2026-11-05T00:00:00.000Z'), riderId: 'jorge', rider: { userId: 'u-jorge' }, stops: [{ id: 'st', type: 'BUYER_DROPOFF', shipment: { id: 's1', status: 'IN_TRANSIT' }, orders: [] }] },
    ]);
    await expect(service.cancelStaleRuns(now)).resolves.toEqual({ cancelled: 0, released: [] });
    expect(prisma.deliveryRun.updateMany).not.toHaveBeenCalled();
    expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Rutas vencidas con paquetes cargados', expect.any(String), 'DELIVERY', '/admin/delivery/runs?status=ASSIGNED');
  });

  it('ruta de recojo EN CURSO de un día anterior: suelta las tiendas no visitadas y la cierra', async () => {
    prisma.deliveryRun.findMany.mockResolvedValueOnce([
      { id: 'r-ayer', type: 'PICKUP', serviceDate: new Date('2026-11-18T00:00:00.000Z'), stops: [{ id: 'st1', type: 'STORE_PICKUP' }, { id: 'st2', type: 'STORE_PICKUP' }] },
      { id: 'r-ent', type: 'DELIVERY', serviceDate: new Date('2026-11-18T00:00:00.000Z'), stops: [{ id: 'st3', type: 'BUYER_DROPOFF' }] },
    ]);
    prisma.runStop.updateMany.mockResolvedValueOnce({ count: 2 });
    await expect(service.releaseUnfinishedRuns(now)).resolves.toEqual({ released: 2, deliveries: 1 });
    expect(prisma.deliveryRun.findMany.mock.calls[0][0].where).toEqual(expect.objectContaining({ status: 'IN_PROGRESS', serviceDate: { lt: new Date('2026-11-19T00:00:00.000Z') } }));
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({ where: { pickupStopId: { in: ['st1', 'st2'] }, deliveryStatus: 'READY_FOR_PICKUP' }, data: { pickupStopId: null } });
    expect(runs.maybeComplete).toHaveBeenCalledWith('r-ayer');
    expect(runs.maybeComplete).not.toHaveBeenCalledWith('r-ent');
    expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Rutas de entrega sin terminar', expect.any(String), 'DELIVERY', '/admin/delivery/runs?status=IN_PROGRESS');
  });

  it('en el depósito solo cuenta como atrasado si ya pasó su día de salida', async () => {
    await service.alertStuck(now);
    const where = prisma.shipment.findMany.mock.calls[0][0].where;
    expect(where.OR[1]).toEqual(expect.objectContaining({ status: 'AT_WAREHOUSE', OR: [{ estimatedDispatchDate: null }, { estimatedDispatchDate: { lt: new Date('2026-11-19T00:00:00.000Z') } }] }));
  });

  it('B3/B4: recalcula la fecha que ya pasó con los turnos y avisa al comprador', async () => {
    prisma.shipment.findMany.mockResolvedValueOnce([
      {
        id: 'd3cc692a-0000', status: 'READY_FOR_PICKUP', isIntercity: false, estimatedDays: 0, estimatedDispatchDate: new Date('2026-11-05T00:00:00.000Z'),
        originZone: AREA, destZone: AREA, dropoffZoneId: 'z-cen', receptionFrom: '15:00', receptionTo: '19:00', buyer: { userId: 'u-buyer' },
        orders: [{ product: { seller: { pickupZoneId: 'z-cen' } } }],
      },
    ]);
    const lunSab = [1, 2, 3, 4, 5, 6];
    prisma.deliveryShift.findMany.mockResolvedValueOnce([
      { id: 'p1', type: 'PICKUP', area: AREA, zoneId: null, weekdays: lunSab, startTime: '11:00', endTime: '13:00', lastGeneratedOn: null },
      { id: 'd1', type: 'DELIVERY', area: AREA, zoneId: null, weekdays: lunSab, startTime: '14:00', endTime: '19:00', lastGeneratedOn: null },
    ]);
    await expect(service.rescheduleOverdue(now)).resolves.toBe(1);
    // Hoy el recojo de las 11:00 ya pasó: se recoge mañana y sale a reparto mañana (vie 20)
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
      where: { id: 'd3cc692a-0000', estimatedDispatchDate: new Date('2026-11-05T00:00:00.000Z') },
      data: { estimatedDispatchDate: new Date('2026-11-20T00:00:00.000Z') },
    });
    expect(notifications.createNotification).toHaveBeenCalledWith(
      'u-buyer',
      'Tu pedido cambió de fecha',
      'Tu pedido #D3CC692A no salió en la fecha prevista. Ahora sale a reparto mañana entre 15:00 y 19:00.',
      'DELIVERY',
      '/orders',
    );
  });

  it('si la tienda todavía no lo marcó listo, recalcula sin avisar al comprador', async () => {
    prisma.shipment.findMany.mockResolvedValueOnce([
      {
        id: 's2', status: 'AWAITING_STORE', isIntercity: false, estimatedDays: 0, estimatedDispatchDate: new Date('2026-11-19T00:00:00.000Z'),
        originZone: AREA, destZone: AREA, dropoffZoneId: null, receptionFrom: null, receptionTo: null, buyer: { userId: 'u-buyer' },
        orders: [{ product: { seller: { pickupZoneId: null } } }],
      },
    ]);
    prisma.deliveryShift.findMany.mockResolvedValueOnce([
      { id: 'p1', type: 'PICKUP', area: AREA, zoneId: null, weekdays: [1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '13:00', lastGeneratedOn: null },
      { id: 'd1', type: 'DELIVERY', area: AREA, zoneId: null, weekdays: [1, 2, 3, 4, 5, 6], startTime: '14:00', endTime: '19:00', lastGeneratedOn: null },
    ]);
    await expect(service.rescheduleOverdue(now)).resolves.toBe(1);
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { estimatedDispatchDate: new Date('2026-11-20T00:00:00.000Z') } }));
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('avisa al admin de los envíos atrasados en UN resumen por día', async () => {
    prisma.shipment.findMany.mockResolvedValueOnce([
      { id: 'd3cc692a-0000', status: 'READY_FOR_PICKUP', pickedUpAt: null, estimatedDispatchDate: new Date('2026-11-20T00:00:00.000Z'), orders: [{ readyAt: new Date('2026-11-05T21:54:00.000Z') }] },
    ]);
    await expect(service.alertStuck(now)).resolves.toBe(1);
    expect(notifications.createNotification).toHaveBeenCalledWith(
      'admin1',
      'Envíos atrasados',
      expect.stringContaining('#D3CC692A (listo para recoger hace 14 día(s), sale mañana)'),
      'DELIVERY',
      '/admin/delivery/shipments?status=READY_FOR_PICKUP',
    );
    // Mismo día: los que cruzan las 24 h después no mandan otro aviso (log del 19-11: uno cada 10 min)
    notifications.createNotification.mockClear();
    prisma.shipment.findMany.mockResolvedValueOnce([{ id: 'ae8f1c5c-0000', status: 'READY_FOR_PICKUP', pickedUpAt: null, estimatedDispatchDate: null, orders: [] }]);
    await expect(service.alertStuck(now)).resolves.toBe(0);
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('no cuenta como atrasado lo que ya va en una ruta abierta de hoy', async () => {
    await service.alertStuck(now);
    const where = prisma.shipment.findMany.mock.calls[0][0].where;
    const openToday = { status: { in: ['PENDING', 'ARRIVED'] }, run: { status: { in: expect.any(Array) }, serviceDate: { gte: new Date('2026-11-19T00:00:00.000Z') } } };
    expect(where.AND).toEqual([{ runStops: { none: openToday }, orders: { none: { pickupStop: openToday } } }]);
  });

  it('fecha pasada de un envío que ya va en una ruta de hoy: pasa al día de la ruta o al próximo turno de entrega', async () => {
    prisma.shipment.findMany.mockResolvedValueOnce([
      { id: 'en-entrega', estimatedDispatchDate: new Date('2026-11-18T00:00:00.000Z'), destZone: AREA, dropoffZoneId: null, receptionFrom: null, receptionTo: null, runStops: [{ run: { serviceDate: new Date('2026-11-19T00:00:00.000Z') } }] },
      { id: 'en-recojo', estimatedDispatchDate: new Date('2026-11-18T00:00:00.000Z'), destZone: AREA, dropoffZoneId: null, receptionFrom: null, receptionTo: null, runStops: [] },
    ]);
    prisma.deliveryShift.findMany.mockResolvedValueOnce([{ id: 'd1', type: 'DELIVERY', area: AREA, zoneId: null, weekdays: [1, 2, 3, 4, 5, 6], startTime: '14:00', endTime: '19:00', lastGeneratedOn: null }]);
    await expect(service.rescheduleInTodaysRun(now)).resolves.toBe(2);
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith({ where: { id: 'en-entrega', estimatedDispatchDate: new Date('2026-11-18T00:00:00.000Z') }, data: { estimatedDispatchDate: new Date('2026-11-19T00:00:00.000Z') } });
    // 13:22: el turno de entrega de hoy (14:00, se arma 13:45) todavía no se generó → hoy
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith({ where: { id: 'en-recojo', estimatedDispatchDate: new Date('2026-11-18T00:00:00.000Z') }, data: { estimatedDispatchDate: new Date('2026-11-19T00:00:00.000Z') } });
  });
});
