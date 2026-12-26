import { HomeService } from './home.service';

jest.mock('../plans/sales-limit.util', () => ({
  salesBlockedSellers: async () => new Map(), availabilityOf: () => ({}),
}));

it.each(['stores', 'products'] as const)('refresca seguidores en portada cacheada de %s', async type => {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    sellerProfile: { findMany: jest.fn().mockResolvedValue([{ id: 's', followersCount: 12 }]) },
  };
  const item = type === 'stores' ? { id: 's', followersCount: 0 } : { id: 'p', sellerId: 's', seller: { followersCount: 0 } };
  const cache = { get: jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ type, items: [item] }) };
  const service = new HomeService(prisma as never, {} as never, {} as never, cache as never);
  const result = await service.getFeatured({ type });
  expect(result.items[0]).toMatchObject(type === 'stores' ? { followersCount: 12 } : { seller: { followersCount: 12 } });
});
