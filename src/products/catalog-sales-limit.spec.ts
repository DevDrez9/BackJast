import { ProductsService } from './products.service';
import { resetSalesLimitCache } from '../plans/sales-limit.util';

/**
 * N2 del 19-11: los productos de una tienda que llegó al límite de ventas de su
 * plan salían en el catálogo como disponibles y recién el detalle decía que no
 * se podían comprar. Ahora no salen en el catálogo ni en la búsqueda; en la
 * página de la tienda (?sellerId) siguen, con `purchasable: false`.
 */
describe('Catálogo sin las tiendas en el límite de su plan (N2)', () => {
  let prisma: any;
  let search: any;
  let service: ProductsService;

  beforeEach(() => {
    resetSalesLimitCache();
    prisma = {
      subscriptionPlan: { aggregate: jest.fn().mockResolvedValue({ _min: { salesLimitPerPeriod: 30 } }), findFirst: jest.fn().mockResolvedValue(null) },
      // 1ª consulta (19-11): tiendas sin suscripción → ninguna; 2ª: ventas del período
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) => (strings.join('').includes('"SellerSubscription"') ? [] : [{ sellerId: 'fit-sajama', n: 30 }])),
      // Plan «Básico» con límite de 30 ventas al mes y sin suscripción
      sellerProfile: {
        findUnique: jest.fn().mockResolvedValue({ id: 'fit-sajama', storeName: 'Fit Sajama', plan: { id: 'p1', code: 'BASIC', name: 'Básico', salesLimitPerPeriod: 30, activeProductsLimit: null, options: [] } }),
      },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      product: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      review: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
    search = { enabled: true, search: jest.fn().mockResolvedValue({ ids: [], total: 0 }), reportMiss: jest.fn() };
    service = new ProductsService(prisma, {} as any, {} as any, undefined, search);
  });

  it('el listado excluye a la tienda bloqueada (Postgres)', async () => {
    await service.searchProducts({} as any);
    expect(prisma.product.count.mock.calls[0][0].where.sellerId).toEqual({ notIn: ['fit-sajama'] });
  });

  it('la búsqueda en MeiliSearch también la excluye', async () => {
    await service.searchProducts({ q: 'pelota' } as any);
    expect(search.search.mock.calls[0][1].filter).toEqual(['sellerId NOT IN ["fit-sajama"]']);
  });

  it('en la página de la tienda (?sellerId) sus productos siguen', async () => {
    await service.searchProducts({ sellerId: 'fit-sajama' } as any);
    expect(prisma.product.count.mock.calls[0][0].where.sellerId).toBe('fit-sajama');
  });

  it('N7: si falla el camino de MeiliSearch, la búsqueda cae a Postgres (no da 500)', async () => {
    search.search.mockResolvedValue({ ids: ['p1'], total: 1 });
    prisma.product.findMany.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue([]);
    const res: any = await service.searchProducts({ q: 'pelota' } as any);
    expect(res.data).toEqual([]);
    expect(prisma.product.findMany).toHaveBeenCalledTimes(2);
  });
});
