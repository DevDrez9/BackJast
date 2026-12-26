import { Logger } from '@nestjs/common';
import { createHmac } from 'crypto';
import { AccessStatsService } from './access-stats.service';

describe('AccessStatsService', () => {
  const secret = 'secreto-de-prueba';
  const beforeMidnight = new Date('2026-12-27T03:59:59.999Z');
  const midnight = new Date('2026-12-27T04:00:00.000Z');
  let service: AccessStatsService;
  let prisma: {
    userAccessDaily: { createMany: jest.Mock; deleteMany: jest.Mock };
    guestAccessDaily: { createMany: jest.Mock; deleteMany: jest.Mock };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(beforeMidnight);
    prisma = {
      userAccessDaily: { createMany: jest.fn(), deleteMany: jest.fn() },
      guestAccessDaily: { createMany: jest.fn(), deleteMany: jest.fn() },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(),
    };
    service = new AccessStatsService(prisma as never, { getOrThrow: () => secret } as never);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('deduplica accesos concurrentes y vuelve a contar a medianoche de Bolivia', async () => {
    await Promise.all([service.recordUser('cuenta'), service.recordUser('cuenta')]);
    expect(prisma.userAccessDaily.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.userAccessDaily.createMany).toHaveBeenNthCalledWith(1, {
      data: { day: new Date('2026-12-26'), userId: 'cuenta' }, skipDuplicates: true,
    });

    jest.setSystemTime(midnight);
    await service.recordUser('cuenta');
    expect(prisma.userAccessDaily.createMany).toHaveBeenNthCalledWith(2, {
      data: { day: new Date('2026-12-27'), userId: 'cuenta' }, skipDuplicates: true,
    });
  });

  it('solo guarda la fecha y un hash diferente cada día, e ignora invitados sin IP', async () => {
    const ip = '192.0.2.10';
    const agent = 'agente';
    await service.recordGuest(undefined, agent);
    await Promise.all([service.recordGuest(ip, agent), service.recordGuest(ip, agent)]);
    expect(prisma.guestAccessDaily.createMany).toHaveBeenCalledTimes(1);

    jest.setSystemTime(midnight);
    await service.recordGuest(ip, agent);
    expect(prisma.guestAccessDaily.createMany.mock.calls).toEqual(['2026-12-26', '2026-12-27'].map((day) => [{
      data: {
        day: new Date(day),
        visitorHash: createHmac('sha256', secret).update(`${day}|${ip}|${agent}`).digest('hex').slice(0, 32),
      },
      skipDuplicates: true,
    }]));
    const [first, second] = prisma.guestAccessDaily.createMany.mock.calls;
    expect(first[0].data.visitorHash).not.toBe(second[0].data.visitorHash);
  });

  it('reintenta una escritura de invitado fallida y omite detalles sensibles del aviso', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    prisma.guestAccessDaily.createMany.mockRejectedValueOnce(new Error('192.0.2.10'));
    await service.recordGuest('192.0.2.10');
    await service.recordGuest('192.0.2.10');
    expect(prisma.guestAccessDaily.createMany).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls).toEqual([['No se pudo registrar un acceso diario de invitado']]);
  });

  it('limita a 50 000 las claves de invitados en memoria y sigue enviando accesos nuevos a la BD', async () => {
    for (let index = 0; index < 50_000; index++) {
      await service.recordGuest('192.0.2.10', `agente-${index}`);
    }
    prisma.guestAccessDaily.createMany.mockClear();
    await service.recordGuest('192.0.2.10', 'agente-0');
    await service.recordGuest('192.0.2.10', 'otro');
    await service.recordGuest('192.0.2.10', 'otro');
    expect(prisma.guestAccessDaily.createMany).toHaveBeenCalledTimes(2);
    expect(prisma.guestAccessDaily.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));

    jest.setSystemTime(midnight);
    await service.recordGuest('192.0.2.10', 'otro');
    await service.recordGuest('192.0.2.10', 'otro');
    expect(prisma.guestAccessDaily.createMany).toHaveBeenCalledTimes(3);
  });

  const aggregateDay = (day: string) => ({
    day, users: null, sellers: null, guests: null, newAccounts: null,
    trackingSince: null, last7Days: 0, last30Days: 0,
  });

  it('entrega fechas ordenadas, distingue días en cero e informa altas previas al seguimiento', async () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      ...aggregateDay(`2026-12-${20 + index}`), trackingSince: '2026-12-24', last7Days: 3, last30Days: 5,
    }));
    prisma.$queryRaw.mockResolvedValue([
      { ...rows[0], newAccounts: 2 }, ...rows.slice(1, -1),
      { ...rows[6], users: 3, sellers: 1, guests: 4, newAccounts: 1 },
    ]);

    const result = await service.dailyUsers(7);
    expect(result.timezone).toBe('America/La_Paz');
    expect(result.trackingSince).toBe('2026-12-24');
    expect(result.days.map(({ day }) => day)).toEqual(rows.map(({ day }) => day));
    expect(result.days[0]).toEqual({ day: '2026-12-20', users: null, buyers: null, sellers: null, guests: null, newAccounts: 2 });
    expect(result.days[5]).toEqual({ day: '2026-12-25', users: 0, buyers: 0, sellers: 0, guests: 0, newAccounts: 0 });
    expect(result.days[6]).toEqual({ day: '2026-12-26', users: 3, buyers: 2, sellers: 1, guests: 4, newAccounts: 1 });
    expect(result.summary).toEqual({
      today: 3, yesterday: 0, last7Days: 3, last30Days: 5,
      todayBuyers: 2, todaySellers: 1, todayGuests: 4, todayNewAccounts: 1,
    });
    expect(prisma.$queryRaw.mock.calls[0][0].values).toEqual(['2026-12-26', 7]);
  });

  it('devuelve ayer como null si el primer acceso fue hoy', async () => {
    prisma.$queryRaw.mockResolvedValue(['20', '21', '22', '23', '24', '25', '26'].map((day) => ({
      ...aggregateDay(`2026-12-${day}`), trackingSince: '2026-12-26',
    })));
    expect((await service.dailyUsers(7)).summary.yesterday).toBeNull();
  });

  it('devuelve seguimiento null y resumen en cero sin registros de acceso', async () => {
    prisma.$queryRaw.mockResolvedValue(['20', '21', '22', '23', '24', '25', '26'].map((day) => aggregateDay(`2026-12-${day}`)));
    const result = await service.dailyUsers(7);
    expect(result.trackingSince).toBeNull();
    expect(result.days).toHaveLength(7);
    expect(result.days.every(({ users, guests, newAccounts }) => users === null && guests === null && newAccounts === 0)).toBe(true);
    expect(Object.values(result.summary)).toEqual(Array(8).fill(0));
  });

  it('cachea 60 segundos por rango y cambia la fecha al llegar a medianoche', async () => {
    jest.setSystemTime(new Date('2026-12-27T03:58:59.000Z'));
    prisma.$queryRaw.mockResolvedValue([aggregateDay('2026-12-26')]);
    await service.dailyUsers(7);
    await service.dailyUsers(30);
    jest.advanceTimersByTime(59_999);
    await service.dailyUsers(7);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(1);
    await service.dailyUsers(7);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
    jest.setSystemTime(midnight);
    await service.dailyUsers(7);
    expect(prisma.$queryRaw.mock.calls[3][0].values).toEqual(['2026-12-27', 7]);
  });

  it('borra de ambas tablas los días estrictamente anteriores al corte de 400 días', async () => {
    jest.setSystemTime(midnight);
    prisma.userAccessDaily.deleteMany.mockReturnValue('cuentas');
    prisma.guestAccessDaily.deleteMany.mockReturnValue('invitados');
    await service.cleanOldAccess();
    const where = { day: { lt: new Date('2025-11-22') } };
    expect(prisma.userAccessDaily.deleteMany).toHaveBeenCalledWith({ where });
    expect(prisma.guestAccessDaily.deleteMany).toHaveBeenCalledWith({ where });
    expect(prisma.$transaction).toHaveBeenCalledWith(['invitados', 'cuentas']);
  });
});
