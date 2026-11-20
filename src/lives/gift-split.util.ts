import { Prisma } from '@prisma/client';

/** Valor de 1 moneda en Bs si el admin no lo cambió (AppSetting lives.coinValueBs). */
export const DEFAULT_COIN_VALUE_BS = 0.1;
export const COIN_VALUE_SETTING = 'lives.coinValueBs';
export const GIFT_MAX_QUANTITY = 99;

const round2 = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/**
 * Reparto de un regalo: monto en Bs = monedas × valor de la moneda; la
 * plataforma se queda su % (redondeado a centavos) y la tienda el resto. La
 * suma siempre da el monto exacto (la tienda absorbe el redondeo).
 */
export function splitGift(coinsTotal: number, coinValue: Prisma.Decimal.Value, platformPercentage: Prisma.Decimal.Value) {
  if (!Number.isInteger(coinsTotal) || coinsTotal <= 0) throw new Error('coinsTotal debe ser un entero positivo');
  const pct = new Prisma.Decimal(platformPercentage);
  if (pct.lt(0) || pct.gt(100)) throw new Error('platformPercentage fuera de 0–100');
  const amount = round2(new Prisma.Decimal(coinValue).mul(coinsTotal));
  const platformAmount = round2(amount.mul(pct).div(100));
  return { amount, platformAmount, sellerAmount: amount.sub(platformAmount), platformPercentage: pct };
}

/** Clave del pago semanal de regalos a la tienda (transactionId del webhook PAYOUT_*). */
export function giftPayoutKey(payoutId: string, attempt: number | null | undefined): string {
  const n = attempt && attempt > 1 ? attempt : 1;
  return n === 1 ? `giftpayout-${payoutId}` : `giftpayout-${payoutId}-r${n}`;
}

export function parseGiftPayoutKey(transactionId: string | null | undefined): { payoutId: string; attempt: number } | null {
  const m = /^giftpayout-(.+?)(?:-r(\d+))?$/.exec(transactionId ?? '');
  if (!m || !m[1]) return null;
  return { payoutId: m[1], attempt: m[2] ? Number(m[2]) : 1 };
}
