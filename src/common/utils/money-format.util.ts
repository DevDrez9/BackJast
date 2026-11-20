import { Prisma } from '@prisma/client';

/**
 * Monto en bolivianos para textos que lee la gente (notificaciones, tickets,
 * mensajes de error): igual que la app, «Bs 146» o «Bs 179,80» (BK4 del 04-11:
 * antes salía «146.00 Bs»).
 */
export function formatBs(amount: Prisma.Decimal | number | string | null | undefined): string {
  const d = new Prisma.Decimal(amount ?? 0).toDecimalPlaces(2);
  const [int, dec] = d.abs().toFixed(2).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sign = d.isNegative() ? '-' : '';
  return dec === '00' ? `Bs ${sign}${grouped}` : `Bs ${sign}${grouped},${dec}`;
}
