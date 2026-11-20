import { BadRequestException } from '@nestjs/common';
import { ShiftsService } from './shifts.service';

/**
 * Turnos: el admin arma el horario por ciudad y zona y asigna repartidores; al
 * empezar el turno las rutas se generan y se asignan solas (sin aceptar).
 */
describe('ShiftsService (turnos de recojo, entrega y prioritario)', () => {
  let prisma: any;
  let planner: any;
  let notifications: any;
  let service: ShiftsService;

  const AREA = 'LA_PAZ:la paz el alto';
  const riderP = (id: string, over: any = {}) => ({
    id, userId: `u-${id}`, riderType: 'STANDARD', employmentType: 'STAFF', vehicleType: null, licensePlate: null,
    isActive: true, isVerified: true, deletedAt: null, department: 'LA_PAZ', city: 'La Paz',
    user: { displayName: `Rider ${id}`, email: `${id}@x.com`, phone: null }, ...over,
  });
  const shift = (over: any = {}) => ({
    id: 'sh1', type: 'PICKUP', name: null, department: 'LA_PAZ', city: 'La Paz', area: AREA, zoneId: 'z-sop',
    zone: { id: 'z-sop', name: 'Sopocachi', code: 'SOP', color: '#1E88E5', city: 'La Paz', department: 'LA_PAZ' },
    weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '11:00', isActive: true, lastGeneratedOn: null,
    riders: [{ deliveryProfileId: 'r1', deliveryProfile: riderP('r1') }, { deliveryProfileId: 'r2', deliveryProfile: riderP('r2') }],
    createdAt: new Date(), updatedAt: new Date(), deletedAt: null, ...over,
  });

  beforeEach(() => {
    prisma = {
      deliveryShift: {
        create: jest.fn().mockResolvedValue({ id: 'sh1' }),
        findUnique: jest.fn().mockResolvedValue(shift()),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      deliveryShiftRider: { deleteMany: jest.fn(), create: jest.fn() },
      deliveryZone: { findUnique: jest.fn().mockResolvedValue({ id: 'z-sop', isActive: true, area: AREA }) },
      warehouse: { findFirst: jest.fn().mockResolvedValue({ id: 'w1', zone: AREA }) },
      deliveryProfile: { findMany: jest.fn().mockResolvedValue([riderP('r1')]), findUnique: jest.fn() },
      deliveryRun: { groupBy: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }), findMany: jest.fn().mockResolvedValue([]) },
      runStop: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
    planner = { generate: jest.fn().mockResolvedValue({ message: 'Se generaron 3 ruta(s)', runIds: ['run1', 'run2', 'run3'] }) };
    notifications = { createNotification: jest.fn() };
    service = new ShiftsService(prisma, planner, notifications);
  });

  afterEach(() => jest.useRealTimers());

  describe('crear', () => {
    const dto = { type: 'PICKUP' as any, department: 'LA_PAZ' as any, city: 'La Paz', zoneId: 'z-sop', weekdays: [5, 1, 2], startTime: '9:00', endTime: '11:00', riderIds: ['r1'] };

    it('guarda área, días ordenados y repartidores, y avisa al repartidor', async () => {
      await service.create(dto);
      expect(prisma.deliveryShift.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'PICKUP', area: AREA, zoneId: 'z-sop', weekdays: [1, 2, 5], startTime: '09:00', endTime: '11:00', riders: { create: [{ deliveryProfileId: 'r1' }] } }),
      });
      expect(notifications.createNotification).toHaveBeenCalledWith('u-r1', 'Nuevo turno asignado', expect.any(String), 'DELIVERY', '/delivery/me/shifts');
    });

    it('recojo / entrega necesitan depósito en la ciudad', async () => {
      prisma.warehouse.findFirst.mockResolvedValue(null);
      await expect(service.create(dto)).rejects.toThrow('No hay un depósito activo en esta ciudad');
    });

    it('la zona tiene que ser de la ciudad del turno', async () => {
      prisma.deliveryZone.findUnique.mockResolvedValue({ id: 'z-scz', isActive: true, area: 'SANTA_CRUZ:santa cruz de la sierra' });
      await expect(service.create(dto)).rejects.toThrow('La zona no pertenece a la ciudad del turno');
    });

    it('horario inválido', async () => {
      await expect(service.create({ ...dto, startTime: '11:00', endTime: '10:00' })).rejects.toThrow('posterior a la de inicio');
    });

    it('un turno prioritario solo acepta motos (riderType PRIORITY); recojo no acepta motos', async () => {
      await expect(service.create({ ...dto, type: 'PRIORITY' as any })).rejects.toThrow('no es repartidor prioritario');
      prisma.deliveryProfile.findMany.mockResolvedValue([riderP('r1', { riderType: 'PRIORITY' })]);
      await expect(service.create(dto)).rejects.toThrow('es repartidor prioritario');
    });

    it('repartidor de otra ciudad o inactivo', async () => {
      prisma.deliveryProfile.findMany.mockResolvedValue([riderP('r1', { department: 'SANTA_CRUZ', city: 'Santa Cruz de la Sierra' })]);
      await expect(service.create(dto)).rejects.toThrow('no opera en la ciudad del turno');
      prisma.deliveryProfile.findMany.mockResolvedValue([riderP('r1', { isActive: false })]);
      await expect(service.create(dto)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('asignación de las rutas del turno (el repartidor no elige)', () => {
    it('reparte las rutas entre los repartidores del turno, el menos cargado primero', async () => {
      prisma.deliveryRun.groupBy.mockResolvedValue([{ riderId: 'r1', _count: { _all: 1 } }]);
      const n = await service.assignRuns(['run1', 'run2', 'run3'], shift() as any);
      expect(n).toBe(3);
      const riders = prisma.deliveryRun.updateMany.mock.calls.map((c: any) => c[0].data.riderId);
      expect(riders).toEqual(['r2', 'r1', 'r2']);
      expect(prisma.deliveryRun.updateMany.mock.calls[0][0]).toEqual({
        where: { id: 'run1', status: 'PLANNED', riderId: null },
        data: expect.objectContaining({ status: 'ASSIGNED', riderId: 'r2' }),
      });
      // un solo aviso por repartidor con todas sus rutas (BT6)
      expect(notifications.createNotification).toHaveBeenCalledTimes(2);
      expect(notifications.createNotification).toHaveBeenCalledWith('u-r2', 'Rutas asignadas', expect.stringContaining('Recojo Sopocachi 09:00–11:00: tienes 2 rutas de recojo'), 'DELIVERY', '/delivery/runs');
      expect(notifications.createNotification).toHaveBeenCalledWith('u-r1', 'Ruta asignada', expect.stringContaining('tienes una ruta de recojo'), 'DELIVERY', '/delivery/runs/run2');
    });

    it('9 rutas para 1 repartidor: un aviso con el total de paquetes y otro al admin', async () => {
      prisma.runStop.findMany.mockResolvedValue([
        { runId: 'a', type: 'BUYER_DROPOFF', _count: { orders: 0 }, shipment: { _count: { orders: 4 } } },
        { runId: 'b', type: 'BUYER_DROPOFF', _count: { orders: 0 }, shipment: { _count: { orders: 2 } } },
      ]);
      const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
      const n = await service.assignRuns(ids, shift({ type: 'DELIVERY', name: 'Entregas La Paz', riders: [{ deliveryProfileId: 'r1', deliveryProfile: riderP('r1') }] }) as any);
      expect(n).toBe(9);
      const toRider = notifications.createNotification.mock.calls.filter((c: any) => c[0] === 'u-r1');
      expect(toRider).toEqual([['u-r1', 'Rutas asignadas', 'Entregas La Paz: tienes 9 rutas de entrega (6 paquetes). Ábrelas en Mis rutas.', 'DELIVERY', '/delivery/runs']]);
      expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Turno con pocos repartidores', expect.stringContaining('9 rutas de entrega para 1 repartidor(es)'), 'DELIVERY', '/admin/delivery/shifts/sh1');
    });

    it('sin repartidores disponibles las rutas quedan sin asignar y se avisa al admin', async () => {
      const n = await service.assignRuns(['run1'], shift({ riders: [{ deliveryProfileId: 'r1', deliveryProfile: riderP('r1', { isActive: false }) }] }) as any);
      expect(n).toBe(0);
      expect(prisma.deliveryRun.updateMany).not.toHaveBeenCalled();
      // link al turno con el problema (BT7)
      expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Turno sin repartidores', expect.any(String), 'DELIVERY', '/admin/delivery/shifts/sh1');
    });
  });

  describe('cron de los turnos', () => {
    // Jueves 05/11/2026, 08:50 en Bolivia (12:50 UTC)
    const now = new Date('2026-11-05T12:50:00.000Z');

    it('15 min antes del inicio genera las rutas de la zona una sola vez por día y las asigna', async () => {
      prisma.deliveryShift.findMany.mockResolvedValue([shift()]);
      await service.shiftJob(now);
      expect(prisma.deliveryShift.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ lastGeneratedOn: new Date('2026-11-05T00:00:00.000Z') }) }));
      expect(planner.generate).toHaveBeenCalledWith('w1', expect.objectContaining({ auto: true, types: ['PICKUP'], zoneId: 'z-sop', shiftId: 'sh1', startAt: new Date('2026-11-05T13:00:00.000Z') }));
      expect(prisma.deliveryRun.updateMany).toHaveBeenCalledTimes(3);

      prisma.deliveryShift.updateMany.mockResolvedValue({ count: 0 }); // otra instancia ya lo tomó
      planner.generate.mockClear();
      await service.shiftJob(now);
      expect(planner.generate).not.toHaveBeenCalled();
    });

    it('fuera de la ventana del turno no genera', async () => {
      prisma.deliveryShift.findMany.mockResolvedValue([shift({ startTime: '14:00', endTime: '18:00' })]);
      await service.shiftJob(now);
      expect(planner.generate).not.toHaveBeenCalled();
    });

    it('turno de entrega: genera rutas DELIVERY', async () => {
      prisma.deliveryShift.findMany.mockResolvedValue([shift({ type: 'DELIVERY' })]);
      await service.shiftJob(now);
      expect(planner.generate.mock.calls[0][1].types).toEqual(['DELIVERY']);
    });
  });

  describe('generación de hoy (BT10)', () => {
    it('«Generar ahora» después de la hora del turno marca el día como generado', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-11-05T14:30:00.000Z')); // jueves 10:30 (turno 09–11)
      await service.generateNow('sh1', 'admin1');
      expect(prisma.deliveryShift.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'sh1' }), data: { lastGeneratedOn: new Date('2026-11-05T00:00:00.000Z') } }));
    });

    it('«Generar ahora» antes de la hora no marca el día (la automática sigue)', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-11-05T11:00:00.000Z')); // jueves 07:00
      await service.generateNow('sh1', 'admin1');
      expect(prisma.deliveryShift.updateMany).not.toHaveBeenCalled();
    });

    it('el detalle dice si la de hoy se hizo, falta o se perdió', () => {
      const thu = (h: string) => new Date(`2026-11-05T${h}:00.000Z`);
      expect(service.shape(shift() as any, thu('12:00')).generationToday).toBe('PENDING'); // 08:00
      expect(service.shape(shift() as any, thu('21:00')).generationToday).toBe('MISSED'); // 17:00, el servidor no estaba
      expect(service.shape(shift({ lastGeneratedOn: new Date('2026-11-05T00:00:00.000Z') }) as any, thu('21:00')).generationToday).toBe('DONE');
      expect(service.shape(shift({ type: 'PRIORITY' }) as any, thu('12:00')).generationToday).toBeNull();
      expect(service.shape(shift() as any, thu('12:00')).generatesAt).toBe('08:45');
    });
  });

  it('mis turnos: dice si el repartidor está en turno ahora', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(new Date('2026-11-05T14:00:00.000Z')); // jueves 10:00
    prisma.deliveryProfile.findUnique.mockResolvedValue(riderP('r1'));
    prisma.deliveryShift.findMany.mockResolvedValue([shift(), shift({ id: 'sh2', type: 'DELIVERY', startTime: '14:00', endTime: '18:00' })]);
    const res = await service.riderShifts('u-r1');
    expect(res.onDuty).toBe(true);
    expect(res.current?.id).toBe('sh1');
    expect(res.shifts).toHaveLength(2);
    expect(res.shifts[1].onNow).toBe(false);
  });
});
