import { Prisma } from '@prisma/client';
import { LivesService } from './lives.service';

const live = {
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
  await expect(service.list({ scope: 'following' }, { userId: 'buyer' })).resolves.toMatchObject({
    data: [{ isFollowing: true, isReminded: true, store: { bannerUrl: live.seller.bannerUrl, followersCount: 62 } }],
  });
  expect(prisma.live.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ seller: expect.objectContaining({ followers: { some: { userId: 'buyer' } } }) }),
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

