/**
 * Clave del pago a la tienda que se envía a la pasarela (idempotencyKey /
 * transactionId del webhook). Intento 1: `payout-<orderId>` (formato
 * histórico). Intentos siguientes: `payout-<orderId>-r<n>`.
 *
 * Solo se abre un intento nuevo cuando la pasarela RECHAZÓ el anterior (no
 * movió dinero). Ante un error técnico se reintenta con la MISMA clave para que
 * la pasarela no pague dos veces.
 */
export type PayoutFailureCode = 'NO_BANK_ACCOUNT' | 'REJECTED' | 'GATEWAY_ERROR';

export function payoutKey(orderId: string, attempt: number | null | undefined): string {
  const n = attempt && attempt > 1 ? attempt : 1;
  return n === 1 ? `payout-${orderId}` : `payout-${orderId}-r${n}`;
}

export function parsePayoutKey(transactionId: string | null | undefined): { orderId: string; attempt: number } | null {
  const m = /^payout-(.+?)(?:-r(\d+))?$/.exec(transactionId ?? '');
  if (!m || !m[1]) return null;
  return { orderId: m[1], attempt: m[2] ? Number(m[2]) : 1 };
}
