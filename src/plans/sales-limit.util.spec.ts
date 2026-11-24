import { availabilityOf, resetSalesLimitCache, salesBlockedSellers, STORE_NO_SUBSCRIPTION, STORE_SALES_LIMIT } from './sales-limit.util';

/** Consulta 1 (19-11): tiendas sin suscripción en un plan que no vende. Consulta 2: ventas del período. */
const isNoSubQuery = (strings: TemplateStringsArray) => strings.join('').includes('"SellerSubscription"');

describe('límite de ventas en el catálogo (BN1)', () => {
  const plan = (sales: number | null) => ({ id: 'p', code: 'PARTICULAR', name: 'Particular', salesLimitPerPeriod: sales, activeProductsLimit: 20, options: [{ billingPeriod: 'NONE', commissionPercentage: 12, isActive: true }] });
  let prisma: any;

  beforeEach(() => {
    resetSalesLimitCache();
    prisma = {
      subscriptionPlan: { aggregate: jest.fn().mockResolvedValue({ _min: { salesLimitPerPeriod: 10 } }), findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) =>
        isNoSubQuery(strings) ? [] : [
          { sellerId: 'lleno', n: 10 },
          { sellerId: 'oficial', n: 400 },
        ]),
      sellerProfile: {
        findUnique: jest.fn().mockImplementation(async ({ where, select }: any) => {
          if (select?.storeName) return { storeName: where.id === 'lleno' ? 'Bijou Plus' : 'Oficial' };
          return { id: where.id, plan: where.id === 'lleno' ? plan(10) : plan(null) };
        }),
      },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    };
  });

  it('marca solo la tienda que llegó a su límite (las de plan sin límite no)', async () => {
    const blocked = await salesBlockedSellers(prisma);
    expect([...blocked.keys()]).toEqual(['lleno']);
    expect(blocked.get('lleno')!.message).toContain('Bijou Plus');
  });

  it('consulta las pausas en cada listado y reutiliza el conteo de ventas', async () => {
    await salesBlockedSellers(prisma);
    await salesBlockedSellers(prisma);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3); // sin suscripción + ventas, una sola vez
  });

  it('19-11: la tienda sin suscripción (plan que no vende) queda bloqueada con su motivo', async () => {
    prisma.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => (isNoSubQuery(strings) ? [{ id: 'sin-sub', storeName: 'Moda Illimani' }] : []));
    const blocked = await salesBlockedSellers(prisma);
    expect(blocked.get('sin-sub')).toEqual(expect.objectContaining({ reason: STORE_NO_SUBSCRIPTION }));
    expect(blocked.get('sin-sub')!.message).toContain('Moda Illimani');
  });

  it('si ningún plan tiene límite no consulta las ventas', async () => {
    prisma.subscriptionPlan.aggregate.mockResolvedValue({ _min: { salesLimitPerPeriod: null } });
    expect((await salesBlockedSellers(prisma)).size).toBe(0);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1); // solo la de «sin suscripción», no las ventas
  });

  it('si la consulta falla no rompe el catálogo', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('db caída'));
    expect((await salesBlockedSellers(prisma)).size).toBe(0);
  });

  it('availabilityOf: límite de ventas, sin stock y disponible', () => {
    const blocked = new Map([['lleno', { storeName: 'Bijou Plus', message: 'm' }]]);
    expect(availabilityOf({ sellerId: 'lleno', stockAvailable: 44 }, blocked)).toEqual({ purchasable: false, unavailableReason: STORE_SALES_LIMIT, unavailableMessage: 'm' });
    expect(availabilityOf({ sellerId: 'otra', stockAvailable: 0 }, blocked)).toMatchObject({ purchasable: false, unavailableReason: 'OUT_OF_STOCK' });
    expect(availabilityOf({ sellerId: 'otra', stockAvailable: 3 }, blocked)).toEqual({ purchasable: true, unavailableReason: null, unavailableMessage: null });
  });
});
