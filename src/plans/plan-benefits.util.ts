import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Campos de beneficios de un plan (para selects). */
export const PLAN_BENEFIT_SELECT = {
  hasEarningsReport: true,
  hasLivesWithoutVerification: true,
  featuredEverySales: true,
  featuredRewardDays: true,
} satisfies Prisma.SubscriptionPlanSelect;

export type PlanBenefitFields = Prisma.SubscriptionPlanGetPayload<{ select: typeof PLAN_BENEFIT_SELECT }>;

export type PlanBenefitCode = 'EARNINGS_REPORT' | 'LIVES_WITHOUT_VERIFICATION' | 'FEATURED_EVERY_SALES';

export interface PlanBenefit {
  code: PlanBenefitCode;
  label: string;
  /** true = se muestra pero todavía no funciona (p. ej. lives) */
  comingSoon: boolean;
}

export const MSG_EARNINGS_REPORT_BENEFIT =
  'El reporte de ganancias es un beneficio de suscripción. Mejora tu plan para verlo.';

/** Beneficios del plan, listos para mostrar en la comparación de planes. */
export function planBenefits(plan: Partial<PlanBenefitFields> | null | undefined): PlanBenefit[] {
  if (!plan) return [];
  const out: PlanBenefit[] = [];
  if (plan.hasEarningsReport) out.push({ code: 'EARNINGS_REPORT', label: 'Reporte de ganancias', comingSoon: false });
  if (plan.featuredEverySales) {
    const days = plan.featuredRewardDays ?? 7;
    out.push({
      code: 'FEATURED_EVERY_SALES',
      label: `1 producto destacado gratis (${days} día${days === 1 ? '' : 's'}) cada ${plan.featuredEverySales} ventas`,
      comingSoon: false,
    });
  }
  if (plan.hasLivesWithoutVerification) {
    out.push({ code: 'LIVES_WITHOUT_VERIFICATION', label: 'Acceso a lives sin verificación', comingSoon: true });
  }
  return out;
}

/** Lanza 403 si el plan no incluye el reporte de ganancias. */
export function assertEarningsReport(plan: Partial<PlanBenefitFields> | null | undefined) {
  if (!plan?.hasEarningsReport) throw new ForbiddenException(MSG_EARNINGS_REPORT_BENEFIT);
}
