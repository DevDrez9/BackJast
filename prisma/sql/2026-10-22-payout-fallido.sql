-- =====================================================================
-- Pago a la tienda (payout) sin bucle (2026-10-22)
-- =====================================================================
-- Para una base EXISTENTE (después de 2026-10-15-pedidos-front.sql).
-- Deja la base igual que `npx prisma db push` con el schema.prisma actual.
-- Idempotente y SIN BORRAR DATOS.
--
--   npm run db:sql -- prisma/sql/2026-10-22-payout-fallido.sql
--   npx prisma generate
-- =====================================================================

BEGIN;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "payoutAttempt" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "payoutFailedAt" TIMESTAMP(3);
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "payoutFailureCode" TEXT;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "payoutFailureReason" TEXT;

-- Órdenes que quedaron en el bucle viejo: retenidas, con plazo vencido y con un
-- PAYOUT_FAILED registrado (rechazo del banco). Se marcan como fallidas para que el
-- cron deje de reintentarlas; se reintentan al cargar la cuenta o desde el admin.
UPDATE "OrderTicket" o
SET "payoutFailedAt" = NOW(), "payoutFailureCode" = 'REJECTED', "payoutFailureReason" = 'Rechazado por el banco (antes del 2026-10-22)'
WHERE o."paymentStatus" = 'HELD_IN_ESCROW'
  AND o."confirmationDeadline" IS NOT NULL
  AND o."confirmationDeadline" < NOW()
  AND o."payoutFailedAt" IS NULL
  AND EXISTS (SELECT 1 FROM "PaymentLog" l WHERE l."orderId" = o.id AND l."eventType" = 'PAYOUT_FAILED');
COMMIT;
