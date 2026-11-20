import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resolveSellerTerms } from './commission.util';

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
  // 19-11: sin suscripción ACTIVE/GRACE y en un plan que no vende (canSell = false)
  // → la tienda no vende. Misma regla que pickTerms (plan propio si tiene opción
  // NONE; si no, el plan por defecto).
  const noSub: Array<{ id: string; storeName: string | null }> = await prisma.$queryRaw`
    SELECT s."id", s."storeName"
    FROM "SellerProfile" s
    WHERE s."deletedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "SellerSubscription" ss
        WHERE ss."sellerId" = s."id" AND ss."status"::text IN ('ACTIVE', 'GRACE'))
      AND COALESCE((
        SELECT p."canSell" FROM "SubscriptionPlan" p
        WHERE p."id" = CASE
          WHEN EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = s."subscriptionId" AND o."billingPeriod"::text = 'NONE' AND o."isActive")
            THEN s."subscriptionId"
          ELSE (SELECT d."id" FROM "SubscriptionPlan" d WHERE d."isDefault" AND d."deletedAt" IS NULL LIMIT 1)
        END), true) = false`;
  for (const row of noSub ?? []) {
    out.set(row.id, { storeName: row.storeName, message: noSubscriptionMessage(row.storeName), reason: STORE_NO_SUBSCRIPTION });
  }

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

  for (const row of rows) {
    const terms = await resolveSellerTerms(prisma, row.sellerId).catch(() => null);
    const limit = terms?.salesLimitPerPeriod ?? null;
    if (limit === null || row.n < limit) continue;
    if (out.has(row.sellerId)) continue;
    const seller = await prisma.sellerProfile.findUnique({ where: { id: row.sellerId }, select: { storeName: true } });
    out.set(row.sellerId, { storeName: seller?.storeName ?? null, message: salesLimitMessage(seller?.storeName ?? null), reason: STORE_SALES_LIMIT });
  }
  return out;
}

/** sellerId → bloqueo. Si la consulta falla devuelve un mapa vacío (el checkout valida igual). */
export async function salesBlockedSellers(prisma: any): Promise<Map<string, SalesBlock>> {
  const ttl = Number(process.env.SALES_LIMIT_CACHE_MS ?? 60_000);
  if (cache && Date.now() - cache.at < ttl) return cache.value;
  if (!prisma?.$queryRaw || !prisma?.subscriptionPlan?.aggregate) return new Map();
  if (!inflight) {
    inflight = compute(prisma)
      .then((value) => {
        cache = { at: Date.now(), value };
        return value;
      })
      .catch((err) => {
        logger.warn(`No se pudo calcular el límite de ventas: ${err?.message ?? err}`);
        return new Map<string, SalesBlock>();
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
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
