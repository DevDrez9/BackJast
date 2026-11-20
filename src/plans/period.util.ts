import { BillingPeriod, Prisma } from '@prisma/client';

/** Suma meses respetando el fin de mes (31 ene + 1 mes = 28/29 feb). */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** Fin de un período que empieza en `start`. NONE no tiene fin. */
export function periodEnd(start: Date, period: BillingPeriod): Date | null {
  if (period === BillingPeriod.MONTHLY) return addMonths(start, 1);
  if (period === BillingPeriod.ANNUAL) return addMonths(start, 12);
  return null;
}

/** Precio equivalente por mes (para decidir si un cambio sube o baja de plan). */
export function monthlyEquivalent(price: Prisma.Decimal.Value, period: BillingPeriod): Prisma.Decimal {
  const p = new Prisma.Decimal(price);
  if (period === BillingPeriod.ANNUAL) return p.div(12);
  if (period === BillingPeriod.NONE) return new Prisma.Decimal(0);
  return p;
}

/** Días de gracia tras vencer una suscripción sin renovar (mantiene la comisión del plan). */
export const SUBSCRIPTION_GRACE_DAYS = Number(process.env.SUBSCRIPTION_GRACE_DAYS) || 5;
