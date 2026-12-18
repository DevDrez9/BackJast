import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { COMMISSION_SUB_STATUSES, resolvePublicSellerTerms, resolveSellerTerms } from './commission.util';

export const STORE_PAUSED = 'STORE_PAUSED';

export async function assertStoreActive(prisma: Prisma.TransactionClient, sellerId: string) {
  const terms = await resolveSellerTerms(prisma, sellerId);
  if (!terms.canSell) {
    throw new ForbiddenException({
      code: STORE_PAUSED,
      message: 'Tu tienda está pausada. Activa tu plan desde "Mi plan" para usar esta función.',
    });
  }
  return terms;
}

export async function assertPublicStoreVisible(prisma: Prisma.TransactionClient, sellerId: string) {
  assertVisible((await resolvePublicSellerTerms(prisma, sellerId)).canSell);
}

export async function assertStoreVisible(prisma: Prisma.TransactionClient, sellerId: string) {
  assertVisible((await resolveSellerTerms(prisma, sellerId)).canSell);
}

function assertVisible(canSell: boolean) {
  if (!canSell) {
    throw new NotFoundException({ code: STORE_PAUSED, message: 'Esta tienda no está disponible por ahora.' });
  }
}

type PausedStore = { id: string; storeName: string | null };

/**
 * Se consulta en casi todas las peticiones públicas (catálogo, portada, búsqueda):
 * sin caché saturó la base de producción (16-12-2026). Cada cliente de Prisma guarda
 * el resultado PAUSED_STORES_TTL_MS (30 s por defecto) y comparte la consulta en vuelo;
 * un cambio de plan tarda como máximo eso en reflejarse en los catálogos.
 */
const PAUSED_STORES_TTL_MS = Number(process.env.PAUSED_STORES_TTL_MS ?? (process.env.NODE_ENV === 'test' ? 0 : 30_000));
const pausedCache = new WeakMap<object, { at: number; value?: PausedStore[]; inflight?: Promise<PausedStore[]> }>();

export function invalidatePausedStores(prisma?: object) {
  if (prisma) pausedCache.delete(prisma);
}

export async function pausedStores(prisma: Pick<Prisma.TransactionClient, '$queryRaw'>): Promise<PausedStore[]> {
  if (!(PAUSED_STORES_TTL_MS > 0)) return queryPausedStores(prisma);
  const entry = pausedCache.get(prisma);
  if (entry?.value && Date.now() - entry.at < PAUSED_STORES_TTL_MS) return entry.value;
  if (entry?.inflight) return entry.inflight;
  const inflight = queryPausedStores(prisma)
    .then((value) => {
      if (pausedCache.get(prisma)?.inflight === inflight) pausedCache.set(prisma, { at: Date.now(), value });
      return value;
    })
    .catch((err) => {
      if (pausedCache.get(prisma)?.inflight === inflight) pausedCache.delete(prisma);
      throw err;
    });
  pausedCache.set(prisma, { at: entry?.at ?? 0, value: entry?.value, inflight });
  return inflight;
}

/** Consulta vigente (sin caché) para que los catálogos reflejen cambios de plan en todos los procesos. */
export async function queryPausedStores(prisma: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  return prisma.$queryRaw<PausedStore[]>`
    WITH default_plan AS (
      SELECT "id" FROM "SubscriptionPlan" WHERE "isDefault" AND "deletedAt" IS NULL LIMIT 1
    ), none_plans AS (
      SELECT DISTINCT "planId" FROM "PlanOption" WHERE "billingPeriod"::text = 'NONE' AND "isActive"
    )
    SELECT s."id", s."storeName"
    FROM "SellerProfile" s
    LEFT JOIN default_plan d ON true
    LEFT JOIN none_plans o ON o."planId" = s."subscriptionId"
    LEFT JOIN "SubscriptionPlan" p ON p."id" = CASE WHEN o."planId" IS NOT NULL
      THEN s."subscriptionId" ELSE COALESCE(d."id", s."subscriptionId") END
    LEFT JOIN "SellerSubscription" ss ON ss."sellerId" = s."id"
      AND ss."status"::text IN (${Prisma.join(COMMISSION_SUB_STATUSES)})
    WHERE s."deletedAt" IS NULL AND ss."sellerId" IS NULL AND p."canSell" IS FALSE`;
}

export async function sellingStoresWhere(prisma: Prisma.TransactionClient): Promise<Prisma.SellerProfileWhereInput> {
  const ids = (await pausedStores(prisma)).map(({ id }) => id);
  return ids.length ? { AND: [{ id: { notIn: ids } }] } : {};
}
