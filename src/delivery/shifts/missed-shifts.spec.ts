import { ShiftsService, generationToday, missedShiftAction } from './shifts.service';

/**
 * B1 del 19-11: el servidor arrancó a las 13:22 y los turnos de recojo de La Paz
 * (09:00 y 11:00) quedaron «Rutas de hoy sin generar» (MISSED). Ahora el back
 * avisa al admin y recupera los recojos que terminaron hace poco.
 */
describe('Turnos que no se generaron a su hora (B1)', () => {
  // Jueves 19/11/2026 13:22 en Bolivia
  const now = new Date('2026-11-19T17:22:00.000Z');
  const AREA = 'LA_PAZ:la paz el alto';
  const base = { isActive: true, weekdays: [1, 2, 3, 4, 5, 6], lastGeneratedOn: null as Date | null, area: AREA, city: 'La Paz' };
  const sop = { ...base, id: 'sop', type: 'PICKUP' as any, name: 'Recojo Sopocachi', zoneId: 'z-sop', zone: { name: 'Sopocachi' }, startTime: '09:00', endTime: '11:00' };
  const resto = { ...base, id: 'resto', type: 'PICKUP' as any, name: 'Recojo La Paz (resto de zonas)', zoneId: null, zone: null, startTime: '11:00', endTime: '13:00' };
  const tarde = { ...base, id: 'tarde', type: 'PICKUP' as any, name: 'Recojo tarde', zoneId: null, zone: null, startTime: '15:00', endTime: '17:00' };
  const entregaManana = { ...base, id: 'ent', type: 'DELIVERY' as any, name: 'Entregas mañana', zoneId: null, zone: null, startTime: '09:00', endTime: '12:00' };
  const withState = (rows: any[]) => rows.map((r) => ({ ...r, state: generationToday(r, now) }));

  describe('missedShiftAction', () => {
    it('recojo que terminó hace poco y sin otro turno hoy: se genera tarde', () => {
      expect(generationToday(sop, now)).toBe('MISSED');
      expect(missedShiftAction(sop, withState([sop, resto]), now)).toEqual({ action: 'CATCH_UP' });
    });

    it('N6: si un turno posterior que cubre la zona ya se generó, cuenta como cubierto', () => {
      const restoHecho = { ...resto, lastGeneratedOn: new Date('2026-11-19T00:00:00.000Z') };
      const tarde4h = new Date('2026-11-19T18:30:00.000Z'); // 14:30: Sopocachi terminó hace 3,5 h
      expect(missedShiftAction(sop, withState([sop, restoHecho]), tarde4h)).toEqual({ action: 'COVERED', byShiftId: 'resto' });
    });

    it('si otro turno de recojo de hoy cubre la zona, se lo deja a ese', () => {
      expect(missedShiftAction(sop, withState([sop, resto, tarde]), now)).toEqual({ action: 'DEFER', byShiftId: 'tarde' });
    });

    it('un turno de otra zona no cuenta', () => {
      const otraZona = { ...tarde, zoneId: 'z-sur' };
      expect(missedShiftAction(sop, withState([sop, otraZona]), now)).toEqual({ action: 'CATCH_UP' });
    });

    it('entrega que terminó: solo aviso (no se reparte fuera de horario)', () => {
      expect(missedShiftAction(entregaManana, withState([entregaManana]), now)).toEqual({ action: 'ALERT_ONLY' });
    });

    it('recojo que terminó hace más de SHIFT_CATCHUP_MAX_HOURS (3 h): solo aviso', () => {
      const later = new Date('2026-11-19T19:30:00.000Z'); // 15:30
      expect(missedShiftAction(sop, [], later)).toEqual({ action: 'ALERT_ONLY' });
      expect(missedShiftAction(sop, [], now, 0)).toEqual({ action: 'ALERT_ONLY' });
    });
  });

  describe('recoverMissed / bootCheck', () => {
    let prisma: any;
    let planner: any;
    let notifications: any;
    let redis: any;
    let service: ShiftsService;

    beforeEach(() => {
      const rider = { id: 'r1', userId: 'u-r1', riderType: 'STANDARD', isActive: true, isVerified: true, deletedAt: null, user: { displayName: 'Jorge', email: 'j@x.com', phone: null } };
      const rows = [sop, resto].map((s) => ({ ...s, riders: [{ deliveryProfileId: 'r1', deliveryProfile: rider }] }));
      prisma = {
        deliveryShift: {
          findMany: jest.fn().mockImplementation(async (args: any) => (args.include ? rows : rows.map(({ riders, ...r }) => r))),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        warehouse: { findFirst: jest.fn().mockResolvedValue({ id: 'w1', zone: AREA }) },
        deliveryRun: { groupBy: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        runStop: { findMany: jest.fn().mockResolvedValue([]) },
        user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
      };
      planner = { generate: jest.fn().mockResolvedValue({ message: 'Se generaron 1 ruta(s) de recojo', runIds: ['run1'] }) };
      notifications = { createNotification: jest.fn() };
      redis = { acquire: jest.fn().mockResolvedValue(true), getJson: jest.fn(), setJson: jest.fn().mockResolvedValue(true) };
      service = new ShiftsService(prisma, planner, notifications, redis);
    });

    it('genera tarde los recojos de hoy y avisa al admin; el de zona queda cubierto por el de toda la ciudad', async () => {
      const res = await service.recoverMissed(now);
      expect(res).toEqual({ missed: 2, caughtUp: 1 });
      expect(planner.generate).toHaveBeenCalledTimes(1);
      // Sopocachi: marcado como generado (lo tomó «resto»), sin aviso propio
      expect(prisma.deliveryShift.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'sop' }) }));
      // Primero el que terminó último (cubre toda la ciudad)
      expect(planner.generate.mock.calls[0][1]).toEqual(expect.objectContaining({ shiftId: 'resto', zoneId: null, startAt: now }));
      expect(prisma.deliveryShift.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'resto' }), data: { lastGeneratedOn: new Date('2026-11-19T00:00:00.000Z') } }));
      expect(notifications.createNotification).toHaveBeenCalledWith(
        'admin1',
        'Rutas de recojo generadas tarde',
        expect.stringContaining('las rutas no se generaron a las 10:45 (el servidor no estaba encendido). Se generaron ahora, a las 13:22'),
        'DELIVERY',
        '/admin/delivery/shifts/resto',
      );
    });

    it('cada turno se atiende una sola vez por día', async () => {
      await service.recoverMissed(now);
      planner.generate.mockClear();
      await service.recoverMissed(now);
      expect(planner.generate).not.toHaveBeenCalled();
    });

    it('al arrancar tras horas sin cron avisa que el servidor estuvo apagado', async () => {
      (service as any).beatBeforeBoot = new Date('2026-11-18T23:10:00.000Z').getTime(); // ayer 19:10
      await service.bootCheck(now);
      expect(notifications.createNotification).toHaveBeenCalledWith(
        'admin1',
        'El servidor estuvo apagado',
        expect.stringContaining('no corrieron desde ayer 19:10 hasta 13:22. Turnos de hoy que no se generaron a su hora: «Recojo Sopocachi» (08:45), «Recojo La Paz (resto de zonas)» (10:45)'),
        'DELIVERY',
        '/admin/delivery/shifts',
      );
    });

    it('el cron deja su latido en Redis', async () => {
      prisma.deliveryShift.findMany.mockResolvedValue([]);
      await service.shiftJob(now);
      expect(redis.setJson).toHaveBeenCalledWith('cron:heartbeat', { ts: now.getTime() }, 7 * 24 * 60 * 60);
    });
  });
});
