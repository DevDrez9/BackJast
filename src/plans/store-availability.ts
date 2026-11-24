import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { COMMISSION_SUB_STATUSES, resolveSellerTerms } from './commission.util';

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

export async function assertStoreVisible(prisma: Prisma.TransactionClient, sellerId: string) {
  if (!(await resolveSellerTerms(prisma, sellerId)).canSell) {
    throw new NotFoundException({ code: STORE_PAUSED, message: 'Esta tienda no está disponible por ahora.' });
  }
}

/** Consulta vigente para que los catálogos reflejen cambios de plan en todos los procesos. */
export async function pausedStores(prisma: Pick<Prisma.TransactionClient, '$queryRaw'>) {
  return prisma.$queryRaw<Array<{ id: string; storeName: string | null }>>`
    SELECT s."id", s."storeName"
    FROM "SellerProfile" s
    WHERE s."deletedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "SellerSubscription" ss
        WHERE ss."sellerId" = s."id" AND ss."status"::text IN (${Prisma.join(COMMISSION_SUB_STATUSES)}))
      AND COALESCE((
        SELECT p."canSell" FROM "SubscriptionPlan" p
        WHERE p."id" = CASE
          WHEN EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = s."subscriptionId" AND o."billingPeriod"::text = 'NONE' AND o."isActive")
            THEN s."subscriptionId"
          ELSE COALESCE((SELECT d."id" FROM "SubscriptionPlan" d WHERE d."isDefault" AND d."deletedAt" IS NULL LIMIT 1), s."subscriptionId")
        END), true) = false`;
}

export async function sellingStoresWhere(prisma: Prisma.TransactionClient): Promise<Prisma.SellerProfileWhereInput> {
  const ids = (await pausedStores(prisma)).map(({ id }) => id);
  return ids.length ? { AND: [{ id: { notIn: ids } }] } : {};
}
