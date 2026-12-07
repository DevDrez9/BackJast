import { Prisma } from '@prisma/client';
import { LivesService } from './lives.service';

const live = {
  viewerCount: 12, likesCount: 20, startedAt: new Date(1000),
  id: 'live', sellerId: 'store', title: 'Estreno', roomId: 'room', status: 'LIVE',
  seller: { id: 'store', userId: 'owner', bannerUrl: 'https://cdn.example/banner.webp', followersCount: 62 },
  _count: { products: 1 },
  products: [{
    isActive: true, livePrice: new Prisma.Decimal(50),
    product: { id: 'product', price: new Prisma.Decimal(100), stockAvailable: 0, stockReserved: 1, status: 'ACTIVE' },
  }],
};

it('scope following requiere sesión y devuelve flags, portada y contador', async () => {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'store' }) },
    live: { findMany: jest.fn().mockResolvedValue([live]), count: jest.fn().mockResolvedValue(1) },
    storeFollow: { findMany: jest.fn().mockResolvedValue([{ sellerId: 'store' }]) },
    liveReminder: { findMany: jest.fn().mockResolvedValue([{ liveId: 'live' }]) },
  };
  const service = new LivesService(prisma as never, {} as never);
  await expect(service.list({ scope: 'following' })).rejects.toMatchObject({ status: 401 });
  await expect(service.list({ scope: 'following', categoryId: 'category', sellerId: 'store', q: ' Estreno ' }, { userId: 'buyer' })).resolves.toMatchObject({
    data: [{ viewerCount: 12, likesCount: 20, isFollowing: true, isReminded: true, store: { bannerUrl: live.seller.bannerUrl, followersCount: 62 } }],
  });
  const where = expect.objectContaining({
    status: 'LIVE',
    categoryId: 'category',
    sellerId: 'store',
    seller: expect.objectContaining({ deletedAt: null, followers: { some: { userId: 'buyer' } } }),
    AND: [{ OR: [
      { title: { contains: 'Estreno', mode: 'insensitive' } },
      { tags: { has: 'estreno' } },
      { seller: { storeName: { contains: 'Estreno', mode: 'insensitive' } } },
      { products: { some: { isActive: true, product: { title: { contains: 'Estreno', mode: 'insensitive' } } } } },
    ] }],
  });
  expect(prisma.live.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where, take: 500 }));
  expect(prisma.live.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
    where: expect.objectContaining({ ...prisma.live.findMany.mock.calls[0][0].where, id: { in: ['live'] } }),
  }));
});

it('expone el stock reservado en el catálogo y usa precio especial solo durante el live', async () => {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([]), sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) }, subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) }, sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'store' }) }, live: { findUnique: jest.fn().mockResolvedValueOnce(live).mockResolvedValueOnce({ ...live, status: 'SCHEDULED' }) } };
  const service = new LivesService(prisma as never, {} as never);
  const onAir = await service.detail('live');
  const scheduled = await service.detail('live');
  expect(onAir.products[0]).toMatchObject({ stockReserved: 1, isReserved: true, purchasable: false });
  expect(onAir.products[0].currentPrice.toString()).toBe('50');
  expect(scheduled.products[0].currentPrice.toString()).toBe('100');
});

it('registra viewer.left con máximo atómico, deduplicación e invalidación de señales', async () => {
  let watchedSec = 0;
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'store' }) },
    live: { findUnique: jest.fn().mockResolvedValue(live) },
    $executeRaw: jest.fn((sql: TemplateStringsArray, _id: string, _liveId: string, incoming: number) => {
      expect(sql.join(' ')).toContain('ON CONFLICT ("userId", "liveId") DO UPDATE');
      expect(sql.join(' ')).toContain('GREATEST("LiveViewer"."watchedSec", EXCLUDED."watchedSec")');
      watchedSec = Math.max(watchedSec, incoming);
    }),
  };
  const redis = {
    acquire: jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    deleteKey: jest.fn(),
  };
  const service = new LivesService(prisma as never, {} as never, redis as never);
  const event = { id: 'first', type: 'live.viewer.left' as const, liveId: 'live', roomId: 'room', data: { liveId: 'live', userId: 'buyer', watchedSec: 75 } };
  await expect(service.handleServiceEvent(event)).resolves.toEqual({ ok: true });
  await expect(service.handleServiceEvent(event)).resolves.toEqual({ ok: true, duplicate: true });
  await service.handleServiceEvent({ ...event, id: 'older', data: { ...event.data, watchedSec: 25 } });
  expect(watchedSec).toBe(75);
  expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
  expect(redis.deleteKey).toHaveBeenCalledWith('reco:signals:buyer');
});


it('ordena los lives por espectadores y corazones antes de paginar, con desempate por inicio', async () => {
  const candidates = [
    { id: 'fewer-likes', viewerCount: 10, likesCount: 2, startedAt: new Date(5000) },
    { id: 'fewer-viewers', viewerCount: 9, likesCount: 5, startedAt: new Date(4000) },
    { id: 'older-tie', viewerCount: 10, likesCount: 20, startedAt: new Date(3000) },
    { id: 'newer-tie', viewerCount: 9, likesCount: 30, startedAt: new Date(3500) },
    { id: 'most-popular', viewerCount: 10, likesCount: 25, startedAt: new Date(1000) },
  ];
  const findMany = jest.fn().mockImplementation(async ({ select, where }) => {
    if (select) return [...candidates];
    return candidates.filter(({ id }) => where.id.in.includes(id)).map((row) => ({ ...live, ...row }));
  });
  const prisma = { live: { findMany } };
  const service = new LivesService(prisma as never, {} as never);

  await expect(service.list({ limit: 3 }, { internal: true })).resolves.toMatchObject({
    data: [
      { id: 'most-popular', viewerCount: 10, likesCount: 25 },
      { id: 'newer-tie', viewerCount: 9, likesCount: 30 },
      { id: 'older-tie', viewerCount: 10, likesCount: 20 },
    ],
    meta: { total: 5, totalPages: 2 },
  });
  await expect(service.list({ page: 2, limit: 3 }, { internal: true })).resolves.toMatchObject({
    data: [{ id: 'fewer-likes' }, { id: 'fewer-viewers' }],
  });
});
