import type { Job } from 'bull';
import { LiveProgrammingService, scheduleOccurrences } from './live-programming.service';
import { LivesService } from './lives.service';

const date = (value: string) => new Date(value);
const seller = { id: 'store', userId: 'owner', storeName: 'Tienda', followersCount: 50 };
const schedule = {
  id: 'schedule', sellerId: seller.id, title: 'Estreno', weekdays: [1, 7], startTime: '21:30',
  startsOn: date('2026-11-22'), endsOn: null, isActive: true, missedCount: 2,
};

describe('programación de lives', () => {
  const now = date('2026-11-22T00:00:00Z');
  beforeEach(() => jest.useFakeTimers().setSystemTime(now));
  afterEach(() => jest.useRealTimers());

  const setup = () => {
    const prisma = {
      sellerProfile: { findUnique: jest.fn().mockResolvedValue(seller) },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue({ canSell: true }) },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      appSetting: { findUnique: jest.fn().mockResolvedValue({ value: 50 }) },
      liveSchedule: {
        create: jest.fn().mockResolvedValue(schedule),
        findUnique: jest.fn().mockResolvedValue(schedule),
        findMany: jest.fn().mockResolvedValue([{ id: schedule.id }]),
        update: jest.fn().mockResolvedValue(schedule),
      },
      live: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({ id: 'live' }),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue({ id: 'live', title: 'Estreno', status: 'SCHEDULED', scheduledAt: date('2026-11-22T01:00:00Z'), seller }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'live', sellerId: seller.id, title: 'Estreno', seller }),
        createMany: jest.fn(),
        deleteMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ id: 'future' }]),
      },
      storeFollow: { findMany: jest.fn().mockResolvedValue([{ userId: 'both' }, { userId: 'owner' }]) },
      liveReminder: {
        createMany: jest.fn(), deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{ userId: 'both' }, { userId: 'reminded' }]),
        updateManyAndReturn: jest.fn().mockResolvedValue([{ userId: 'reminded' }]),
      },
      $queryRaw: jest.fn(),
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
    };
    const notifications = { createBatch: jest.fn(), persistBatch: jest.fn(), pushBatch: jest.fn() };
    const queue = { add: jest.fn(), getJob: jest.fn() };
    const service = new LiveProgrammingService(prisma as never, notifications as never, queue as never);
    return { prisma, notifications, queue, service };
  };

  it('cruza medianoche UTC, respeta domingo/lunes, límites y horizonte de siete días', () => {
    expect(scheduleOccurrences(schedule, now).map((d) => d.toISOString())).toEqual([
      '2026-11-23T01:30:00.000Z', '2026-11-24T01:30:00.000Z',
    ]);
    expect(scheduleOccurrences({ ...schedule, endsOn: date('2026-11-22') }, now)).toHaveLength(1);
  });

  it('genera las ocurrencias una vez', async () => {
    const { service, prisma } = setup();
    await service.generateUpcoming();
    const { data } = prisma.live.createMany.mock.calls[0][0];
    prisma.live.findMany.mockResolvedValue(data);
    await service.generateUpcoming();
    expect(prisma.live.createMany).toHaveBeenCalledTimes(1);
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({ scheduleId: 'schedule', status: 'SCHEDULED', scheduledAt: date('2026-11-23T01:30:00Z') });
  });

  it('exige 50 seguidores para programar, iniciar y crear o editar horarios', async () => {
    const { service, prisma } = setup();
    prisma.sellerProfile.findUnique.mockResolvedValue({ ...seller, followersCount: 49 });
    prisma.live.findUnique.mockResolvedValue({ id: 'live', sellerId: seller.id, status: 'SCHEDULED' });
    const lives = new LivesService(prisma as never, {} as never);
    const response = { message: 'Necesitas 50 seguidores para hacer lives', followersCount: 49, required: 50 };
    await expect(lives.create('owner', { title: 'Estreno' })).rejects.toHaveProperty('response', response);
    await expect(lives.start('owner', 'live')).rejects.toHaveProperty('response', response);
    await expect(service.createSchedule('owner', { ...schedule, startsOn: '2026-11-22', endsOn: null })).rejects.toHaveProperty('response', response);
    await expect(service.updateSchedule('owner', 'schedule', { title: 'Otro' })).rejects.toHaveProperty('response', response);
  });

  it('rechaza crear, iniciar y programar sin permiso de venta, incluso con pocos seguidores', async () => {
    const { service, prisma } = setup();
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ canSell: false });
    prisma.sellerProfile.findUnique.mockResolvedValue({ ...seller, followersCount: 49 });
    prisma.live.findUnique.mockResolvedValue({ id: 'live', sellerId: seller.id, status: 'SCHEDULED' });
    const lives = new LivesService(prisma as never, {} as never);
    const error = { status: 403, response: {
      code: 'SUBSCRIPTION_REQUIRED',
      message: 'Para hacer lives necesitas tu plan al día. Págalo desde "Mi plan".',
      canSell: false, followersCount: 49, required: 50,
    } };
    await expect(lives.create('owner', { title: 'Estreno' })).rejects.toMatchObject(error);
    await expect(lives.start('owner', 'live')).rejects.toMatchObject(error);
    await expect(lives.update('owner', 'live', { scheduledAt: '2026-11-23T01:30:00Z' })).rejects.toMatchObject(error);
    await expect(service.createSchedule('owner', { ...schedule, startsOn: '2026-11-22', endsOn: null })).rejects.toMatchObject(error);
    await service.generateUpcoming();
    expect(prisma.live.create).not.toHaveBeenCalled();
    expect(prisma.live.createMany).not.toHaveBeenCalled();
  });

  it('permite crear e iniciar con permiso de venta y bloquea la reconexión tras vencer', async () => {
    const { prisma } = setup();
    const live = { id: 'live', sellerId: seller.id, title: 'Estreno', status: 'SCHEDULED' };
    prisma.live.findUnique.mockResolvedValue(live);
    const client = {
      assertConfigured: jest.fn(),
      createRoom: jest.fn().mockResolvedValue({ roomId: 'room' }),
      token: jest.fn().mockReturnValue({ token: 'publisher-token' }),
    };
    const lives = new LivesService(prisma as never, client as never);
    jest.spyOn(lives, 'detail').mockResolvedValue({ id: 'live' } as never);

    await expect(lives.create('owner', { title: 'Estreno' })).resolves.toEqual({ id: 'live' });
    await expect(lives.start('owner', 'live')).resolves.toMatchObject({ publish: { token: 'publisher-token' } });
    expect(prisma.live.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'LIVE' }) }));

    prisma.subscriptionPlan.findFirst.mockResolvedValue({ canSell: false });
    prisma.live.findUnique.mockResolvedValue({ ...live, status: 'LIVE', roomId: 'room' });
    await expect(lives.start('owner', 'live')).rejects.toMatchObject({ response: { code: 'SUBSCRIPTION_REQUIRED' } });
    expect(prisma.live.updateMany).toHaveBeenCalledTimes(1);
  });

  it('preserva los lives con recordatorios al editar y avisa al editar y pausar', async () => {
    const { service, prisma, notifications } = setup();
    const live = { id: 'live', title: 'Estreno', reminders: [{ userId: 'reminded' }] };
    prisma.live.findMany.mockResolvedValueOnce([live]).mockResolvedValueOnce([]).mockResolvedValueOnce([live]);
    await service.updateSchedule('owner', 'schedule', { title: 'Otro' });
    expect(prisma.live.deleteMany).toHaveBeenCalledWith({ where: expect.objectContaining({ reminders: { none: {} } }) });
    expect(notifications.createBatch).toHaveBeenCalledWith(['reminded'], 'Cambió el horario recurrente', 'Estreno', '/lives/live');
    prisma.liveSchedule.update.mockResolvedValueOnce({ ...schedule, isActive: false });
    await service.updateSchedule('owner', 'schedule', { isActive: false });
    expect(prisma.live.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'CANCELLED' }) }));
    expect(notifications.createBatch).toHaveBeenLastCalledWith(['reminded'], 'Live cancelado', 'Estreno', '/lives/live');
  });

  it('cancela el tercer ausente, incrementa el contador y pausa el horario', async () => {
    const { service, prisma, notifications } = setup();
    prisma.live.findMany.mockResolvedValueOnce([{ id: 'live', title: 'Estreno', scheduleId: schedule.id, seller }]);
    prisma.live.findUnique.mockResolvedValue({ title: 'Estreno', reminders: [{ userId: 'reminded' }] });
    await service.cancelMissed();
    expect(prisma.live.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ scheduledAt: { lt: date('2026-11-21T22:00:00Z') } }),
      data: expect.objectContaining({ status: 'CANCELLED' }),
    }));
    expect(prisma.liveSchedule.update).toHaveBeenCalledWith({ where: { id: schedule.id }, data: { missedCount: { increment: 1 }, isActive: false } });
    expect(notifications.createBatch).toHaveBeenCalledWith(['owner'], 'Horario pausado', expect.any(String), '/lives/live');
    expect(notifications.createBatch).toHaveBeenCalledWith(['reminded'], 'Live cancelado', 'Estreno', '/lives/future');
  });

  it('cancela solo los lives sin fecha abandonados hace dos días', async () => {
    const { service, prisma } = setup();
    prisma.live.updateMany.mockResolvedValueOnce({ count: 3 });
    const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60_000);
    await service.cancelAbandoned();
    expect(prisma.live.updateMany).toHaveBeenCalledWith({
      where: { status: 'SCHEDULED', scheduledAt: null, startedAt: null, scheduleId: null, updatedAt: { lt: cutoff } },
      data: { status: 'CANCELLED', endedAt: new Date(), endedReason: 'El live no inició' },
    });
  });

  it('registra y retira recordatorios y programa un job a diez minutos', async () => {
    const { service, prisma, queue, notifications } = setup();
    await expect(service.remind('reminded', 'live', true)).resolves.toEqual({ isReminded: true });
    expect(queue.add).toHaveBeenCalledWith('remind', { liveId: 'live' }, expect.objectContaining({ delay: 50 * 60_000, jobId: 'remind-live' }));
    jest.setSystemTime(date('2026-11-22T00:56:00Z'));
    await service.sendReminder({ data: { liveId: 'live' } } as Job<{ liveId: string }>);
    expect(prisma.liveReminder.updateManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({ where: { liveId: 'live', notifiedAt: null } }));
    expect(notifications.pushBatch).toHaveBeenCalledWith(['reminded'], 'Tienda empieza en 10 min: Estreno', 'Estreno', '/lives/live');
    await expect(service.remind('reminded', 'live', false)).resolves.toEqual({ isReminded: false });
    expect(prisma.liveReminder.deleteMany).toHaveBeenCalledWith({ where: { liveId: 'live', userId: 'reminded' } });
  });

  it('reserva por tienda y seguidor durante seis horas y mantiene recordatorios', async () => {
    const { service, prisma, notifications } = setup();
    prisma.$queryRaw.mockResolvedValueOnce([{ userId: 'fan' }]).mockResolvedValueOnce([]);
    for (const liveId of ['live', 'otro']) await service.notifyFollowers({ data: { liveId } } as Job<{ liveId: string }>);
    const sql = prisma.$queryRaw.mock.calls[0][0].join('');
    expect(sql).toContain('"notifyLives"');
    expect(sql).toContain('ON CONFLICT ("sellerId","userId")');
    expect(sql).toContain("INTERVAL '6 hours'");
    expect(notifications.pushBatch.mock.calls.map((c) => c[0])).toEqual([
      ['fan', 'both', 'reminded'],
      ['both', 'reminded'],
    ]);
  });

  it('envía un solo aviso inicial por usuario y excluye al dueño', async () => {
    const { service, prisma, notifications } = setup();
    prisma.live.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    prisma.$queryRaw.mockResolvedValueOnce([{userId:'both'}]);
    const job = { data: { liveId: 'live' } } as Job<{ liveId: string }>;
    await service.notifyFollowers(job);
    await service.notifyFollowers(job);
    expect(prisma.live.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ followersNotifiedAt: null }) }));
    expect(notifications.persistBatch).toHaveBeenCalledWith(prisma, ['both', 'reminded'], 'Tienda está en vivo', 'Estreno', '/lives/live');
    expect(notifications.pushBatch).toHaveBeenCalledTimes(1);
  });
});

