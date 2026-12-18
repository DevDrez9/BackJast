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
