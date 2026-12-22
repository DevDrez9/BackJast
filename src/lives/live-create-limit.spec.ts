import { LivesService, MAX_SCHEDULED_LIVES } from './lives.service';

jest.mock('./live-eligibility', () => ({
  ...jest.requireActual('./live-eligibility'),
  assertLiveEligibility: jest.fn(),
}));

describe('LivesService.create: límite de programados', () => {
  function setup(open: number) {
    const prisma = {
      live: { count: jest.fn().mockResolvedValue(open), create: jest.fn().mockResolvedValue({ id: 'live' }) },
    };
    const service = Object.create(LivesService.prototype);
    Object.assign(service, {
      prisma,
      sellerOf: jest.fn().mockResolvedValue({ id: 'store', followersCount: 50 }),
      assertProducts: jest.fn(),
      detail: jest.fn().mockResolvedValue({ id: 'live' }),
    });
    return { service: service as LivesService, prisma };
  }
  const scheduledAt = new Date(Date.now() + 60 * 60_000).toISOString();

  it('cuenta solo los que tienen fecha', async () => {
    const { service, prisma } = setup(0);
    await service.create('u', { title: 'Live', scheduledAt } as never);
    expect(prisma.live.count).toHaveBeenCalledWith({ where: { sellerId: 'store', status: 'SCHEDULED', scheduledAt: { not: null } } });
  });

  it('con el cupo lleno rechaza otro con fecha, pero deja transmitir ahora', async () => {
    const { service, prisma } = setup(MAX_SCHEDULED_LIVES);
    await expect(service.create('u', { title: 'Live', scheduledAt } as never)).rejects.toThrow('lives programados');
    expect(prisma.live.create).not.toHaveBeenCalled();
    await expect(service.create('u', { title: 'Live' } as never)).resolves.toEqual({ id: 'live' });
  });
});
