import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { pausedStores } from './store-availability';
import { resolveSellerTermsMany } from './commission.util';

/**
 * Tiendas que llegaron al límite de ventas de su plan en el mes (BN1 del 30-10):
 * sus productos se marcan `purchasable: false` en el catálogo y el detalle y
 * salen de destacados, en vez de fallar recién en el checkout.
 *
 * Misma regla que CheckoutService.salesLimitErrors (ventas pagadas del mes
 * calendario, una por orden). El checkout sigue siendo la validación final;
 * esto es un aviso con caché corta (SALES_LIMIT_CACHE_MS, 60 s por defecto).
 */
export const STORE_SALES_LIMIT = 'STORE_SALES_LIMIT';
export const OUT_OF_STOCK = 'OUT_OF_STOCK';
/** La tienda no tiene la suscripción activa (plan único del lanzamiento, 19-11): no vende */
export const STORE_NO_SUBSCRIPTION = 'STORE_NO_SUBSCRIPTION';
export type UnavailableReason = typeof STORE_SALES_LIMIT | typeof OUT_OF_STOCK | typeof STORE_NO_SUBSCRIPTION;

/** Mismos estados que PAID_STATUSES del checkout (sin importarlo para no crear ciclos). */
const PAID = ['RELEASED_TO_SELLER', 'HELD_IN_ESCROW', 'PROCESSING_PAYOUT', 'DISPUTED'];

export interface SalesBlock {
  storeName: string | null;
  message: string;
  reason?: typeof STORE_SALES_LIMIT | typeof STORE_NO_SUBSCRIPTION;
}

export function noSubscriptionMessage(storeName: string | null) {
  return `${storeName ? `La tienda ${storeName}` : 'Esta tienda'} no tiene su suscripción activa: por ahora no puede vender.`;
}

const logger = new Logger('SalesLimit');
let cache: { at: number; value: Map<string, SalesBlock> } | null = null;
let inflight: Promise<Map<string, SalesBlock>> | null = null;

export function resetSalesLimitCache() {
  cache = null;
  inflight = null;
}

export function startOfSalesPeriod(now = new Date()) {
  const d = new Date(now);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function salesLimitMessage(storeName: string | null) {
  return `${storeName ? `La tienda ${storeName}` : 'Esta tienda'} llegó a su límite de ventas de este mes. Vuelve a estar disponible el próximo mes.`;
}

async function compute(prisma: any): Promise<Map<string, SalesBlock>> {
  const out = new Map<string, SalesBlock>();
  const min = await prisma.subscriptionPlan.aggregate({
    where: { deletedAt: null, salesLimitPerPeriod: { not: null } },
    _min: { salesLimitPerPeriod: true },
  });
  const minLimit: number | null = min?._min?.salesLimitPerPeriod ?? null;
  if (minLimit === null) return out;

  // Candidatas: tiendas con al menos tantas ventas como el límite más bajo
  const rows: Array<{ sellerId: string; n: number }> = await prisma.$queryRaw`
    SELECT p."sellerId" AS "sellerId", COUNT(*)::int AS n
    FROM "OrderTicket" o
    JOIN "Product" p ON p."id" = o."productId"
    WHERE o."paymentStatus"::text IN (${Prisma.join(PAID)})
      AND o."createdAt" >= ${startOfSalesPeriod()}
      AND o."deletedAt" IS NULL
    GROUP BY p."sellerId"
    HAVING COUNT(*) >= ${minLimit}`;

  const terms = await resolveSellerTermsMany(prisma, rows.map(r => r.sellerId));
  const blocked = rows.filter(row => {
    const limit = terms.get(row.sellerId)?.salesLimitPerPeriod;
    return limit != null && row.n >= limit;
  });
  if (!blocked.length) return out;
  const sellers = await prisma.sellerProfile.findMany({
    where: { id: { in: blocked.map(r => r.sellerId) } },
    select: { id: true, storeName: true },
  });
  for (const { id, storeName } of sellers) {
    out.set(id, { storeName, message: salesLimitMessage(storeName), reason: STORE_SALES_LIMIT });
  }
  return out;
}

/** sellerId → bloqueo. Si la consulta falla devuelve un mapa vacío (el checkout valida igual). */
async function salesAtLimit(prisma: any): Promise<Map<string, SalesBlock>> {
  const ttl = Number(process.env.SALES_LIMIT_CACHE_MS ?? 60_000);
  if (cache && Date.now() - cache.at < ttl) return cache.value;
  if (!prisma?.$queryRaw || !prisma?.subscriptionPlan?.aggregate) return new Map();
  if (!inflight) {
    const request = compute(prisma)
      .then((value) => {
        if (inflight === request) cache = { at: Date.now(), value };
        return value;
      })
      .catch((err) => {
        logger.warn(`No se pudo calcular el límite de ventas: ${err?.message ?? err}`);
        return new Map<string, SalesBlock>();
      })
      .finally(() => {
        if (inflight === request) inflight = null;
      });
    inflight = request;
  }
  return inflight;
}

export async function salesBlockedSellers(prisma: any, currentPaused?: Awaited<ReturnType<typeof pausedStores>>): Promise<Map<string, SalesBlock>> {
  if (!prisma?.$queryRaw) return new Map();
  const [limited, paused] = await Promise.all([
    salesAtLimit(prisma),
    currentPaused ?? pausedStores(prisma).catch((err) => {
      logger.warn(`No se pudo consultar tiendas pausadas: ${err?.message ?? err}`);
      return [];
    }),
  ]);
  const out = new Map(limited);
  for (const row of paused ?? []) {
    out.set(row.id, { storeName: row.storeName, message: noSubscriptionMessage(row.storeName), reason: STORE_NO_SUBSCRIPTION });
  }

  return out;
}

/** Campos `purchasable`/`unavailableReason`/`unavailableMessage` de un producto. */
export function availabilityOf(
  p: { sellerId: string; stockAvailable?: number | null },
  blocked: Map<string, SalesBlock>,
): { purchasable: boolean; unavailableReason: UnavailableReason | null; unavailableMessage: string | null } {
  const block = blocked.get(p.sellerId);
  if (block) return { purchasable: false, unavailableReason: block.reason ?? STORE_SALES_LIMIT, unavailableMessage: block.message };
  if (p.stockAvailable != null && p.stockAvailable <= 0) {
    return { purchasable: false, unavailableReason: OUT_OF_STOCK, unavailableMessage: 'Sin stock' };
  }
  return { purchasable: true, unavailableReason: null, unavailableMessage: null };
}
