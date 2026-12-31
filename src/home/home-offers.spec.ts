import { HomeService } from './home.service';
import { HomeOffersQueryDto } from './home.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { resetSalesLimitCache } from '../plans/sales-limit.util';

describe('Ofertas del inicio', () => {
  const now = new Date('2026-12-31T15:00:00Z');
  const earlier = new Date('2026-12-31T14:00:00Z');
  const later = new Date('2026-12-31T16:00:00Z');
  const offer = { status: 'ACTIVE', deletedAt: null, startsAt: earlier, endsAt: null, salesLimit: null, unitsSold: 0 };
  const product = (id: string, city: string, department: string, customOffer = {}) => ({
    id, title: id, sellerId: id, city, department, status: 'ACTIVE', deletedAt: null, stockAvailable: 1,
    offers: [{ ...offer, ...customOffer }],
  });

  beforeEach(() => {
    resetSalesLimitCache();
    jest.useFakeTimers().setSystemTime(now);
  });
  afterEach(() => jest.useRealTimers());

  it('ordena por área de la ciudad, departamento y país y vuelve a comprobar vigencia, stock y bloqueo', async () => {
    const rows = [
      product('nacional', 'Oruro', 'ORURO'),
      product('departamento', 'Copacabana', 'LA_PAZ'),
      product('la-paz', 'La Paz', 'LA_PAZ', { startsAt: now, endsAt: later }),
      product('el-alto', 'El Alto', 'LA_PAZ'),
      product('vencida', 'La Paz', 'LA_PAZ', { endsAt: now }),
      product('futura', 'La Paz', 'LA_PAZ', { startsAt: later }),
      product('agotada', 'La Paz', 'LA_PAZ', { salesLimit: 5, unitsSold: 5 }),
      product('eliminada', 'La Paz', 'LA_PAZ', { deletedAt: earlier }),
      { ...product('sin-stock', 'La Paz', 'LA_PAZ'), stockAvailable: 0 },
    ];
    let paused: { id: string; storeName: string }[] = [];
    let sales: { sellerId: string; n: number }[] = [];
    const db = {
      $queryRaw: jest.fn(async (sql: TemplateStringsArray) => sql.join('').includes('SellerSubscription') ? paused : sales),
      subscriptionPlan: { aggregate: jest.fn().mockResolvedValue({ _min: { salesLimitPerPeriod: 5 } }), findFirst: jest.fn().mockResolvedValue(null) },
      sellerProfile: { findMany: jest.fn().mockResolvedValue([{ id: 'departamento', storeName: 'Tienda', plan: { salesLimitPerPeriod: 5 } }]) },
      sellerSubscription: { findMany: jest.fn().mockResolvedValue([]) },
      offer: { findMany: jest.fn(async () => rows.map(({ id }) => ({ productId: id }))) },
      product: { findMany: jest.fn(async ({ where, select }) => rows
        .filter((p) => where.id.in.includes(p.id) && !where.sellerId.notIn.includes(p.sellerId) && p.stockAvailable > where.stockAvailable.gt)
        .map((p) => ({ ...p, offers: p.offers.filter((o) => o.status === select.offers.where.status && o.deletedAt === select.offers.where.deletedAt) }))) },
    };
    const stored = new Map();
    const cache = { get: jest.fn(async (key) => stored.get(key)), set: jest.fn(async (key, value) => { stored.set(key, value); }) };
    const service = new HomeService(db as never, {} as never, {} as never, cache as never);
    const query = plainToInstance(HomeOffersQueryDto, { department: 'LA_PAZ', city: 'La Paz' });
    const first = await service.getOffers(query, 'seed');
    expect(first.type).toBe('products');
    expect(first.items.slice(0, 2).map(({ id }) => id).sort()).toEqual(['el-alto', 'la-paz']);
    expect(first.items.slice(2).map(({ id }) => id)).toEqual(['departamento', 'nacional']);
    expect(first.items.every((item) => item.sponsored === false && item.purchasable)).toBe(true);
    expect(cache.set).toHaveBeenCalledWith(expect.stringMatching(/^home:offers:v2:products:/), expect.any(Array), 180000);

    jest.setSystemTime(later);
    const second = await service.getOffers(query, 'seed');
    expect(second.items.map(({ id }) => id)).toContain('futura');
    expect(second.items.map(({ id }) => id)).not.toContain('la-paz');
    expect(db.offer.findMany).toHaveBeenCalledTimes(1);
    sales = [{ sellerId: 'departamento', n: 5 }];
    resetSalesLimitCache();
    const limited = await service.getOffers(query, 'seed');
    expect(limited.items.map(({ id }) => id)).not.toContain('departamento');
    expect(db.offer.findMany).toHaveBeenCalledTimes(1);
    paused = [{ id: 'nacional', storeName: 'Pausada' }];
    const third = await service.getOffers(query, 'seed');
    expect(third.items.map(({ id }) => id)).not.toContain('nacional');
  });

  it.each([0, 101, 1.5])('rechaza limit=%s', async (limit) => {
    expect(await validate(plainToInstance(HomeOffersQueryDto, { limit }))).not.toHaveLength(0);
  });
});
