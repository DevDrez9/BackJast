import { invalidateSellerTerms, resolvePublicSellerTerms, resolveSellerTerms, resolveSellerTermsMany } from './commission.util';
import { queryPausedStores } from './store-availability';

const plan = { id: 'base', canSell: false, options: [] };
function client() {
  return {
    sellerProfile: { findUnique: jest.fn().mockResolvedValue({ plan }), findMany: jest.fn() },
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn() },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(plan) },
  };
}

describe('condiciones públicas', () => {
  const env = process.env;
  beforeEach(() => {
    jest.useFakeTimers();
    process.env = { ...env, NODE_ENV: 'development', SELLER_TERMS_TTL_MS: '15000' };
  });
  afterEach(() => {
    process.env = env;
    jest.useRealTimers();
  });

  it('comparte consultas en vuelo y aciertos hasta el TTL, sin afectar lecturas frescas', async () => {
    const db = client();
    const pending = resolvePublicSellerTerms(db, 'a');
    expect(resolvePublicSellerTerms(db, 'a')).toBe(pending);
    await pending;
    jest.advanceTimersByTime(14999);
    await resolvePublicSellerTerms(db, 'a');
    expect(db.sellerProfile.findUnique).toHaveBeenCalledTimes(1);
    await resolveSellerTerms(db, 'a');
    jest.advanceTimersByTime(1);
    await resolvePublicSellerTerms(db, 'a');
    expect(db.sellerProfile.findUnique).toHaveBeenCalledTimes(3);
  });

  it('invalida solo la tienda indicada incluso durante la consulta', async () => {
    const db = client();
    await resolvePublicSellerTerms(db, 'b');
    const old = resolvePublicSellerTerms(db, 'a');
    invalidateSellerTerms(db, 'a');
    await old;
    await resolvePublicSellerTerms(db, 'a');
    await resolvePublicSellerTerms(db, 'b');
    expect(db.sellerProfile.findUnique).toHaveBeenCalledTimes(3);
    invalidateSellerTerms(db);
    await resolvePublicSellerTerms(db, 'b');
    expect(db.sellerProfile.findUnique).toHaveBeenCalledTimes(4);
  });

  it('descarta errores y desactiva la cach? en test', async () => {
    const db = client();
    db.sellerProfile.findUnique.mockResolvedValueOnce(null);
    await expect(resolvePublicSellerTerms(db, 'a')).rejects.toThrow();
    await resolvePublicSellerTerms(db, 'a');
    process.env.NODE_ENV = 'test';
    await resolvePublicSellerTerms(db, 'a');
    expect(db.sellerProfile.findUnique).toHaveBeenCalledTimes(3);
  });
});

it('resuelve suscripci?n, NONE y plan por defecto con tres llamadas por lote', async () => {
  const db = client();
  db.sellerProfile.findMany.mockResolvedValue([
    { id: 'a', plan }, { id: 'b', plan }, { id: 'c', plan }, { id: 'd', plan: {
      ...plan, canSell: true, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: 0 }],
    } },
  ]);
  db.sellerSubscription.findMany.mockResolvedValue([
    { sellerId: 'a', status: 'GRACE', plan, commissionSnapshot: 7 },
  ]);
  const result = await resolveSellerTermsMany(db as any, ['a', 'b', 'c', 'd', 'a']);
  expect([...result.values()].map(t => t.canSell)).toEqual([true, false, false, true]);
  expect(result.get('a')?.commissionPercentage.toString()).toBe('7');
  expect(result.get('d')?.commissionPercentage.toString()).toBe('0');
  expect(db.sellerProfile.findMany).toHaveBeenCalledTimes(1);
  expect(db.sellerSubscription.findMany).toHaveBeenCalledTimes(1);
  expect(db.subscriptionPlan.findFirst).toHaveBeenCalledTimes(1);
});

it('SQL de pausas excluye ACTIVE/GRACE, prioriza NONE activo y solo pausa por false expl?cito', async () => {
  const raw = jest.fn().mockResolvedValue([]);
  await queryPausedStores({ $queryRaw: raw } as any);
  const [parts, statuses] = raw.mock.calls[0];
  const sql = parts.join('?').replace(/\s+/g, ' ');
  expect(statuses.values).toEqual(['ACTIVE', 'GRACE']);
  expect(sql).toContain('ss."status"::text IN (?)');
  expect(sql).toContain('s."deletedAt" IS NULL AND ss."sellerId" IS NULL AND p."canSell" IS FALSE');
  expect(sql.match(/"isDefault"/g)).toHaveLength(1);
  expect(sql).toContain('WHERE "isDefault" AND "deletedAt" IS NULL LIMIT 1');
  expect(sql).toContain("SELECT DISTINCT \"planId\" FROM \"PlanOption\" WHERE \"billingPeriod\"::text = 'NONE' AND \"isActive\"");
  expect(sql).toContain('WHEN o."planId" IS NOT NULL THEN s."subscriptionId" ELSE COALESCE(d."id", s."subscriptionId") END');
});
