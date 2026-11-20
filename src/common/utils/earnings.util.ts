import { Prisma } from '@prisma/client';

type Dec = Prisma.Decimal | string | number;

/** Neto que cobra la tienda: total de la orden menos la comisión del plan. */
export function netOf(totalAmount: Dec, commission: Dec | null | undefined): Prisma.Decimal {
  const total = new Prisma.Decimal(totalAmount);
  const pct = new Prisma.Decimal(commission ?? 0);
  return total.sub(total.mul(pct).div(100)).toDecimalPlaces(2);
}

/**
 * Ganancia real de una venta: lo que cobra la tienda (neto de comisión) menos
 * el valor de compra (capital). null si la venta no tiene costo cargado.
 */
export function profitOf(netAmount: Dec, costAmount: Dec | null | undefined): Prisma.Decimal | null {
  if (costAmount == null) return null;
  return new Prisma.Decimal(netAmount).sub(costAmount).toDecimalPlaces(2);
}

/** Margen sobre el ingreso: ganancia / ingreso × 100 (2 decimales). null si no se puede calcular. */
export function marginPercent(profit: Dec | null | undefined, revenue: Dec | null | undefined): Prisma.Decimal | null {
  if (profit == null || revenue == null) return null;
  const r = new Prisma.Decimal(revenue);
  if (r.lte(0)) return null;
  return new Prisma.Decimal(profit).div(r).mul(100).toDecimalPlaces(2);
}
