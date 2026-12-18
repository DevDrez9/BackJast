import { BillingPeriod, Prisma, SellerSubscriptionStatus } from '@prisma/client';

/** Estados de una suscripción que fijan la comisión de la tienda. */
export const COMMISSION_SUB_STATUSES: SellerSubscriptionStatus[] = [
  SellerSubscriptionStatus.ACTIVE,
  SellerSubscriptionStatus.GRACE,
];

/** Comisión de último recurso si el plan por defecto no tiene opción NONE. */
export const FALLBACK_COMMISSION = new Prisma.Decimal(process.env.DEFAULT_COMMISSION_PERCENTAGE || '5');

type Dec = Prisma.Decimal | number | string;

export interface PlanLike {
  id: string;
  code: string;
  name: string;
  salesLimitPerPeriod: number | null;
  activeProductsLimit: number | null;
  /** false = sin suscripción vigente la tienda no vende (plan «Sin suscripción», 19-11). undefined = true */
  canSell?: boolean;
  options?: { billingPeriod: BillingPeriod; commissionPercentage: Dec; isActive: boolean }[];
}

export interface SubscriptionLike {
  id: string;
  status: SellerSubscriptionStatus;
  billingPeriod: BillingPeriod;
  commissionSnapshot: Dec;
  currentPeriodEnd: Date | null;
  plan: PlanLike;
}

/** Condiciones vigentes de una tienda: plan, comisión y límites. */
export interface SellerTerms {
  planId: string;
  planCode: string;
  planName: string;
  commissionPercentage: Prisma.Decimal;
  salesLimitPerPeriod: number | null;
  activeProductsLimit: number | null;
  /** Suscripción que fija la comisión (null = sin suscripción: comisión de la opción NONE). */
  subscriptionId: string | null;
  subscriptionStatus: SellerSubscriptionStatus | null;
  billingPeriod: BillingPeriod;
  /** La tienda puede vender: suscripción ACTIVE/GRACE, o un plan sin suscripción con canSell (19-11). */
  canSell: boolean;
}

/** Comisión de la opción "solo comisión" (NONE) activa de un plan, o null. */
export function noneOptionCommission(plan: PlanLike | null | undefined): Prisma.Decimal | null {
  const opt = plan?.options?.find((o) => o.billingPeriod === BillingPeriod.NONE && o.isActive);
  return opt ? new Prisma.Decimal(opt.commissionPercentage) : null;
}

/**
 * Regla de la comisión (pura, se testea sin base):
 * 1. Suscripción ACTIVE/GRACE → su snapshot (precio y comisión congelados al pagar).
 * 2. Sin suscripción → la opción NONE del plan actual de la tienda.
 * 3. Si ese plan no tiene NONE → la opción NONE del plan por defecto.
 * 4. Último recurso → DEFAULT_COMMISSION_PERCENTAGE (5).
 */
export function pickTerms(
  currentPlan: PlanLike | null | undefined,
  subscription: SubscriptionLike | null,
  defaultPlan: PlanLike | null,
): SellerTerms {
  if (subscription && COMMISSION_SUB_STATUSES.includes(subscription.status)) {
    const plan = subscription.plan;
    return {
      planId: plan.id,
      planCode: plan.code,
      planName: plan.name,
      commissionPercentage: new Prisma.Decimal(subscription.commissionSnapshot),
      salesLimitPerPeriod: plan.salesLimitPerPeriod,
      activeProductsLimit: plan.activeProductsLimit,
      subscriptionId: subscription.id,
      subscriptionStatus: subscription.status,
      billingPeriod: subscription.billingPeriod,
      canSell: true,
    };
  }
  const own = noneOptionCommission(currentPlan);
  const plan: PlanLike = (own || !defaultPlan ? currentPlan : defaultPlan) ??
    defaultPlan ?? { id: '', code: '', name: '', salesLimitPerPeriod: null, activeProductsLimit: null };
  return {
    planId: plan.id,
    planCode: plan.code,
    planName: plan.name,
    commissionPercentage: own ?? noneOptionCommission(defaultPlan) ?? FALLBACK_COMMISSION,
    salesLimitPerPeriod: plan.salesLimitPerPeriod,
    activeProductsLimit: plan.activeProductsLimit,
    subscriptionId: null,
    subscriptionStatus: null,
    billingPeriod: BillingPeriod.NONE,
    canSell: plan.canSell !== false,
  };
}

type PrismaLike = {
  sellerProfile: { findUnique: (args: any) => Promise<any> };
  sellerSubscription: { findFirst: (args: any) => Promise<any> };
  subscriptionPlan: { findFirst: (args: any) => Promise<any> };
};

const PLAN_WITH_OPTIONS = { include: { options: { where: { isActive: true } } } } as const;

/**
 * Condiciones vigentes de una tienda (lo usan checkout, productos, ganancias
 * y el payout). Acepta el cliente de Prisma o un cliente de transacción.
 */
export async function resolveSellerTerms(db: PrismaLike, sellerId: string): Promise<SellerTerms> {
  const [seller, subscription] = await Promise.all([
    db.sellerProfile.findUnique({ where: { id: sellerId }, select: { id: true, plan: PLAN_WITH_OPTIONS } }),
    db.sellerSubscription.findFirst({
      where: { sellerId, status: { in: COMMISSION_SUB_STATUSES } },
      orderBy: [{ currentPeriodEnd: 'desc' }],
      include: { plan: true },
    }),
  ]);
  if (!seller) throw new Error(`Tienda ${sellerId} no encontrada`);
  const needsDefault = !subscription && !noneOptionCommission(seller.plan);
  const defaultPlan = needsDefault
    ? await db.subscriptionPlan.findFirst({ where: { isDefault: true, deletedAt: null }, ...PLAN_WITH_OPTIONS })
    : null;
  return pickTerms(seller.plan, subscription, defaultPlan);
}

type TermsEntry = { expires: number; result: Promise<SellerTerms> };
const publicTerms = new WeakMap<object, Map<string, TermsEntry>>();

export function invalidateSellerTerms(db: object, sellerId?: string) {
  if (sellerId === undefined) publicTerms.delete(db);
  else publicTerms.get(db)?.delete(sellerId);
}

/** Solo para lectura pública. Nunca compartir datos de una transacción. */
export function resolvePublicSellerTerms(db: PrismaLike, sellerId: string): Promise<SellerTerms> {
  const ttl = Number(process.env.SELLER_TERMS_TTL_MS ?? 20_000);
  if (process.env.NODE_ENV === 'test' || !Number.isFinite(ttl) || ttl <= 0) {
    return resolveSellerTerms(db, sellerId);
  }
  let cache = publicTerms.get(db);
  if (!cache) publicTerms.set(db, cache = new Map());
  const hit = cache.get(sellerId);
  if (hit && hit.expires > Date.now()) return hit.result;

  const entries = cache;
  const entry: TermsEntry = {
    expires: Infinity,
    result: resolveSellerTerms(db, sellerId).then((terms) => {
      entry.expires = Date.now() + ttl;
      const timer = setTimeout(() => {
        if (entries.get(sellerId) === entry) entries.delete(sellerId);
      }, ttl);
      timer.unref();
      return terms;
    }, (error) => {
      if (entries.get(sellerId) === entry) entries.delete(sellerId);
      throw error;
    }),
  };
  entries.set(sellerId, entry);
  return entry.result;
}

/** Lote fresco para checkout y límites. El plan por defecto se consulta como máximo una vez. */
export async function resolveSellerTermsMany(db: Prisma.TransactionClient, sellerIds: string[]) {
  const ids = [...new Set(sellerIds)];
  const result = new Map<string, SellerTerms>();
  if (!ids.length) return result;
  const [profiles, subscriptions] = await Promise.all([
    db.sellerProfile.findMany({ where: { id: { in: ids } }, select: { id: true, plan: PLAN_WITH_OPTIONS } }),
    db.sellerSubscription.findMany({
      where: { sellerId: { in: ids }, status: { in: COMMISSION_SUB_STATUSES } },
      orderBy: { currentPeriodEnd: 'desc' },
      distinct: ['sellerId'],
      include: { plan: true },
    }),
  ]);
  const sellers = new Map(profiles.map(s => [s.id, s]));
  const active = new Map(subscriptions.map(s => [s.sellerId, s]));
  const fallback = profiles.some(s => !active.has(s.id) && !noneOptionCommission(s.plan))
    ? await db.subscriptionPlan.findFirst({ where: { isDefault: true, deletedAt: null }, ...PLAN_WITH_OPTIONS })
    : null;
  for (const id of ids) {
    const seller = sellers.get(id);
    if (!seller) throw new Error('Tienda ' + id + ' no encontrada');
    result.set(id, pickTerms(seller.plan, active.get(id) ?? null, fallback));
  }
  return result;
}
