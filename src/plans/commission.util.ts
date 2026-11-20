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
