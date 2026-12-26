import { HomeService } from './home.service';
import { resetSalesLimitCache } from '../plans/sales-limit.util';

/**
 * N2 del 19-11: la portada se cachea 5 min. Una tienda que llegó a su límite de
 * ventas en ese rato seguía en «Destacados» como disponible.
 */
describe('Portada cacheada y límite de ventas del plan (N2)', () => {
  let prisma: any;
  let cache: any;
  let service: HomeService;
  const card = (id: string, sellerId: string) => ({ id, sellerId, title: id, stockAvailable: 5, purchasable: true, unavailableReason: null, unavailableMessage: null, sponsored: false });

  beforeEach(() => {
    resetSalesLimitCache();
    prisma = {
      subscriptionPlan: { aggregate: jest.fn().mockResolvedValue({ _min: { salesLimitPerPeriod: 30 } }), findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockImplementation(async (sql: TemplateStringsArray) =>
        sql.join('').includes('SellerSubscription') ? [] : [{ sellerId: 'fit-sajama', n: 30 }]),
      sellerProfile: {
        findMany: jest.fn(async ({ select }: any) => select.followersCount
          ? [{ id: 'otra', followersCount: 12 }, { id: 'fit-sajama', followersCount: 8 }]
          : [{ id: 'fit-sajama', storeName: 'Fit Sajama', plan: { id: 'p1', code: 'BASIC', name: 'Básico', salesLimitPerPeriod: 30, activeProductsLimit: null, options: [] } }]),
      },
      sellerSubscription: { findMany: jest.fn().mockResolvedValue([]) },
    };
    cache = {
      get: jest.fn().mockResolvedValue({ type: 'products', items: [card('pelota', 'fit-sajama'), card('falda', 'otra')] }),
      set: jest.fn(),
    };
    service = new HomeService(prisma, {} as any, {} as any, cache);
  });

  it('saca de la respuesta cacheada los productos de la tienda bloqueada', async () => {
    const res: any = await service.getFeatured({} as any);
    expect(res.items.map((p: any) => p.id)).toEqual(['falda']);
    expect(res.items[0].purchasable).toBe(true);
  });

  it('en «tiendas destacadas» saca la tienda bloqueada', async () => {
    cache.get.mockResolvedValue({ type: 'stores', items: [{ id: 'fit-sajama' }, { id: 'otra' }] });
    const res: any = await service.getFeatured({ type: 'stores' } as any);
    expect(res.items.map((s: any) => s.id)).toEqual(['otra']);
  });

  it('cachea los candidatos, rota los orgánicos y conserva el orden de todos los pagados', async () => {
    const sponsored = [card('p2', 'otra'), card('p1', 'otra')];
    const organic = Array.from({ length: 60 }, (_, i) => card(`o${i}`, i % 2 ? 'otra' : `seller${i}`));
    prisma.product = { findMany: jest.fn(async ({ where: { id } }) =>
      [...sponsored, ...organic].filter(item => id.in.includes(item.id)).reverse()) };
    const analytics = { topByViews: jest.fn().mockResolvedValue(organic.map(({ id }) => ({ id }))) };
    const featured = { getActiveSponsored: jest.fn(async (_target, _department, max) =>
      sponsored.map(({ id }) => ({ productId: id })).slice(0, max)) };
    const persisted = new Map();
    cache.get.mockImplementation(async key => persisted.get(key));
    cache.set.mockImplementation(async (key, pool) => { persisted.set(key, pool); });
    service = new HomeService(prisma, analytics as never, featured as never, cache);

    const first = await service.getFeatured({ limit: 6 }, 'seed01');
    const second = await service.getFeatured({ limit: 6 }, 'seed02');
    const repeat = await service.getFeatured({ limit: 6 }, 'seed01');
    expect(repeat.items.map(item => item.id)).toEqual(first.items.map(item => item.id));
    expect(first.items.map(item => item.id)).not.toEqual(second.items.map(item => item.id));
    for (const response of [first, second]) {
      expect(response.items).toHaveLength(6);
      expect(response.items.slice(0, 2)).toMatchObject([{ id: 'p2', sponsored: true }, { id: 'p1', sponsored: true }]);
      expect(response.items[2].sellerId).not.toBe('otra');
    }
    expect(cache.set.mock.calls[0][0]).toMatch(/^home:featured:v2:/);
    expect(cache.set.mock.calls[0][1].items).toHaveLength(62);
    expect(analytics.topByViews).toHaveBeenCalledTimes(1);

    const small = await service.getFeatured({ limit: 1 }, 'seed01');
    expect(small.items.map(item => item.id)).toEqual(['p2', 'p1']);
  });

  it('usa una clave distinta al pausar una tienda y al restaurar el catálogo', async () => {
    const paused = [{ id: 'fit-sajama', storeName: 'Fit Sajama' }];
    let current: typeof paused = [];
    let version = 'original';
    prisma.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
      sql.join('').includes('SellerSubscription') ? current : [],
    );
    cache.get.mockImplementation(async (key: string) => key === 'home:catalog-version'
      ? version
      : { type: 'products', items: [card('pelota', 'fit-sajama')] });

    await service.getFeatured({});
    const initialKey = cache.get.mock.calls.at(-1)[0];
    current = paused;
    version = 'paused';
    await expect(service.getFeatured({})).resolves.toMatchObject({ items: [] });
    const pausedKey = cache.get.mock.calls.at(-1)[0];
    current = [];
    version = 'restored';
    await expect(service.getFeatured({})).resolves.toMatchObject({ items: [expect.objectContaining({ id: 'pelota' })] });
    expect(new Set([initialKey, pausedKey, cache.get.mock.calls.at(-1)[0]]).size).toBe(3);
  });
});
