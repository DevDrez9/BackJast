import { BillingPeriod, SellerSubscriptionStatus } from '@prisma/client';
import { addMonths } from './period.util';

/**
 * Plan único del lanzamiento (19-11-2026): 60 Bs por mes, sin comisión por
 * venta, sin límite de ventas y sin plan anual. Cada tienda empieza con
 * 1 mes gratis por defecto; después paga la mensualidad o deja de vender (plan por
 * defecto «Sin suscripción», canSell = false).
 *
 * Variables (opcionales):
 * - LAUNCH_PLAN_CODE    plan de la prueba (por defecto TIENDA)
 * - LAUNCH_TRIAL_MONTHS duración de la prueba en meses (por defecto 1; 0 = sin prueba)
 * - LAUNCH_TRIAL_UNTIL  último día (YYYY-MM-DD) en que una tienda NUEVA recibe la prueba; vacío = siempre
 */
export const LAUNCH_PLAN_CODE = (process.env.LAUNCH_PLAN_CODE || 'TIENDA').trim();
export const LAUNCH_TRIAL_MONTHS = Number(process.env.LAUNCH_TRIAL_MONTHS ?? 1);
export const TRIAL_NOTE = 'Prueba gratis de lanzamiento';

/** ¿Una tienda que se registra en `now` recibe la prueba? */
export function trialOpen(now = new Date(), until = process.env.LAUNCH_TRIAL_UNTIL, months = LAUNCH_TRIAL_MONTHS): boolean {
  if (!(months > 0)) return false;
  const last = (until ?? '').trim();
  if (!last) return true;
  // Hasta el final de ese día en Bolivia (UTC-4)
  const end = new Date(`${last}T23:59:59.999-04:00`);
  return Number.isNaN(end.getTime()) ? true : now.getTime() <= end.getTime();
}

type Db = {
  subscriptionPlan: { findUnique: (a: any) => Promise<any> };
  planOption: { findFirst: (a: any) => Promise<any> };
  sellerSubscription: { findFirst: (a: any) => Promise<any>; create: (a: any) => Promise<any> };
  sellerProfile: { update: (a: any) => Promise<any> };
};

/**
 * Prueba gratis para una tienda: suscripción ACTIVE de 0 Bs en el plan del
 * lanzamiento por LAUNCH_TRIAL_MONTHS meses. Una sola vez por tienda (no se
 * da si ya tuvo una prueba o tiene una suscripción vigente). Devuelve la
 * suscripción creada o null.
 */
export async function grantLaunchTrial(db: Db, sellerId: string, now = new Date(), months = LAUNCH_TRIAL_MONTHS) {
  if (!(months > 0)) return null;
  const plan = await db.subscriptionPlan.findUnique({ where: { code: LAUNCH_PLAN_CODE } });
  if (!plan || !plan.isActive || plan.deletedAt) return null;
  const option = await db.planOption.findFirst({ where: { planId: plan.id, billingPeriod: BillingPeriod.MONTHLY, isActive: true } });
  if (!option) return null;
  const existing = await db.sellerSubscription.findFirst({
    where: {
      sellerId,
      OR: [{ status: { in: [SellerSubscriptionStatus.ACTIVE, SellerSubscriptionStatus.GRACE] } }, { note: TRIAL_NOTE }],
    },
  });
  if (existing) return null;
  const sub = await db.sellerSubscription.create({
    data: {
      sellerId,
      planId: plan.id,
      planOptionId: option.id,
      billingPeriod: BillingPeriod.MONTHLY,
      priceSnapshot: 0,
      commissionSnapshot: 0,
      status: SellerSubscriptionStatus.ACTIVE,
      currentPeriodStart: now,
      currentPeriodEnd: addMonths(now, months),
      // Al vencer, los avisos de renovación (7 y 1 día antes) piden pagar los 60 Bs
      autoRenew: true,
      note: TRIAL_NOTE,
    },
  });
  await db.sellerProfile.update({ where: { id: sellerId }, data: { planId: plan.id } });
  return sub;
}
