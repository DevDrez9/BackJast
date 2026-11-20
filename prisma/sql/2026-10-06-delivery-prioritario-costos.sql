-- =====================================================================
-- Delivery prioritario + valor de compra (capital) — cambios de esquema
-- (2026-10-06)
-- =====================================================================
-- Para una base EXISTENTE. Equivale a correr `npx prisma db push` con el
-- schema.prisma actual. Idempotente.
--
--   psql "$DATABASE_URL" -f prisma/sql/2026-10-06-delivery-prioritario-costos.sql
--
-- Después, el admin debe cargar `priorityFee` en las tarifas de delivery
-- donde quiera ofrecer el prioritario (PATCH/POST /admin/delivery/rates).
-- Mientras una tarifa no tenga priorityFee, en esa ciudad no hay prioritario.
-- =====================================================================

BEGIN;

-- Delivery prioritario -------------------------------------------------
DO $$ BEGIN
  CREATE TYPE "DeliveryType" AS ENUM ('STANDARD', 'PRIORITY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "DeliveryRate" ADD COLUMN IF NOT EXISTS "priorityFee" DECIMAL(10,2);

ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "deliveryType" "DeliveryType" NOT NULL DEFAULT 'STANDARD';
CREATE INDEX IF NOT EXISTS "Shipment_status_originZone_deliveryType_idx"
  ON "Shipment"("status", "originZone", "deliveryType");

-- Valor de compra / capital ---------------------------------------------
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "costPrice" DECIMAL(10,2);

ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "unitCost" DECIMAL(10,2);
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "costAmount" DECIMAL(10,2);

COMMIT;
