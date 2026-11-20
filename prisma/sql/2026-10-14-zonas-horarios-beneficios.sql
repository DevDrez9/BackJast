-- =====================================================================
-- Zonas de reparto con color, sin dirección escrita, recojo en la mañana y
-- reparto en la tarde, horario de recepción del comprador, ruteo por zonas,
-- beneficios de plan y premios de destacado (2026-10-14)
-- =====================================================================
-- Para una base EXISTENTE (después de 2026-10-13-deposito-rutas-planes-identidad.sql).
-- Deja la base igual que `npx prisma db push` con el schema.prisma actual.
-- Idempotente: se puede correr varias veces.
--
--   psql "$DATABASE_URL" -f prisma/sql/2026-10-14-zonas-horarios-beneficios.sql
--
-- NO BORRA DATOS: las columnas de dirección escrita (BuyerAddress.address,
-- Shipment.dropoffAddress, SellerProfile.pickupAddress, RunStop.address)
-- quedan en la base como históricas (nullable, el back ya no las usa). Se
-- pueden borrar cuando ya no hagan falta (bloque comentado al final).
--
-- Después:
--   1. Crear las zonas de cada ciudad con su color (POST /admin/delivery-zones).
--   2. Las tiendas eligen su zona de recojo + pin (PATCH /stores/profile) y los
--      compradores completan sus direcciones (zona + pin). Mientras no lo hagan,
--      el checkout responde que falta la zona/ubicación.
--   3. Revisar beneficios de cada plan en /admin/plans (este script activa el
--      reporte de ganancias en los planes con opción paga).
-- =====================================================================

BEGIN;
DO $$ BEGIN CREATE TYPE "FeaturedCreditStatus" AS ENUM ('AVAILABLE', 'USED', 'REVOKED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
COMMIT;

BEGIN;

-- ------------------------------------------------------------ zonas
CREATE TABLE IF NOT EXISTS "DeliveryZone" (
  "id" TEXT NOT NULL,
  "department" "BolivianDepartment" NOT NULL,
  "city" TEXT NOT NULL,
  "area" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "color" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeliveryZone_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DeliveryZone_area_code_key" ON "DeliveryZone"("area", "code");
CREATE UNIQUE INDEX IF NOT EXISTS "DeliveryZone_area_name_key" ON "DeliveryZone"("area", "name");
CREATE INDEX IF NOT EXISTS "DeliveryZone_area_isActive_idx" ON "DeliveryZone"("area", "isActive");
CREATE INDEX IF NOT EXISTS "DeliveryZone_department_city_idx" ON "DeliveryZone"("department", "city");

-- --------------------------------------- sin dirección escrita: zona + pin
ALTER TABLE "BuyerAddress" ADD COLUMN IF NOT EXISTS "zoneId" TEXT;
ALTER TABLE "BuyerAddress" ADD COLUMN IF NOT EXISTS "receptionFrom" TEXT;
ALTER TABLE "BuyerAddress" ADD COLUMN IF NOT EXISTS "receptionTo" TEXT;
DO $$ BEGIN ALTER TABLE "BuyerAddress" ALTER COLUMN "address" DROP NOT NULL; EXCEPTION WHEN undefined_column THEN NULL; END $$;

ALTER TABLE "SellerProfile" ADD COLUMN IF NOT EXISTS "pickupZoneId" TEXT;
ALTER TABLE "SellerProfile" ADD COLUMN IF NOT EXISTS "rewardSalesProgress" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "dropoffZoneId" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "receptionFrom" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "receptionTo" TEXT;
DO $$ BEGIN ALTER TABLE "Shipment" ALTER COLUMN "dropoffAddress" DROP NOT NULL; EXCEPTION WHEN undefined_column THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "Shipment_dropoffZoneId_status_idx" ON "Shipment"("dropoffZoneId", "status");

ALTER TABLE "RunStop" ADD COLUMN IF NOT EXISTS "zoneId" TEXT;

ALTER TABLE "DeliveryRun" ADD COLUMN IF NOT EXISTS "zoneId" TEXT;
ALTER TABLE "DeliveryRun" ADD COLUMN IF NOT EXISTS "plannedStartAt" TIMESTAMP(3);
ALTER TABLE "DeliveryRun" ADD COLUMN IF NOT EXISTS "estimatedEndAt" TIMESTAMP(3);

-- ------------------------------- recojo en la mañana, reparto en la tarde
ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "deliveryWindowStart" TEXT NOT NULL DEFAULT '14:00';
ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "deliveryWindowEnd" TEXT NOT NULL DEFAULT '19:00';
ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "lastAutoDeliveryRoutedOn" DATE;
ALTER TABLE "Warehouse" ALTER COLUMN "routeCutoff" SET DEFAULT '13:00';
-- Depósitos con el corte viejo por defecto (15:00): el recojo pasa a ser solo en la mañana
UPDATE "Warehouse" SET "routeCutoff" = '13:00' WHERE "routeCutoff" = '15:00' AND "deliveryWindowStart" = '14:00';

-- ------------------------------------------------- beneficios de plan
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "hasEarningsReport" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "hasLivesWithoutVerification" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "featuredEverySales" INTEGER;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "featuredRewardDays" INTEGER NOT NULL DEFAULT 7;

-- Una sola vez (si ningún plan tiene todavía el beneficio): los planes con
-- opción paga (MONTHLY/ANNUAL) conservan el reporte de ganancias que ya veían.
UPDATE "SubscriptionPlan" p SET "hasEarningsReport" = true
WHERE NOT EXISTS (SELECT 1 FROM "SubscriptionPlan" WHERE "hasEarningsReport" = true)
  AND EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = p."id" AND o."isActive" AND o."billingPeriod" <> 'NONE');

-- ---------------------------------------------- premios de destacado
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "rewardCountedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "FeaturedCredit" (
  "id" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "days" INTEGER NOT NULL,
  "status" "FeaturedCreditStatus" NOT NULL DEFAULT 'AVAILABLE',
  "planId" TEXT,
  "salesTarget" INTEGER NOT NULL,
  "reason" TEXT NOT NULL DEFAULT 'SALES_REWARD',
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeaturedCredit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "FeaturedCredit_sellerId_status_idx" ON "FeaturedCredit"("sellerId", "status");

ALTER TABLE "FeaturedPlacement" ALTER COLUMN "paymentIntentId" DROP NOT NULL;
ALTER TABLE "FeaturedPlacement" ADD COLUMN IF NOT EXISTS "creditId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "FeaturedPlacement_creditId_key" ON "FeaturedPlacement"("creditId");
-- La relación con el pago pasa a ser opcional (Prisma: ON DELETE SET NULL)
ALTER TABLE "FeaturedPlacement" DROP CONSTRAINT IF EXISTS "FeaturedPlacement_paymentIntentId_fkey";
ALTER TABLE "FeaturedPlacement" ADD CONSTRAINT "FeaturedPlacement_paymentIntentId_fkey"
  FOREIGN KEY ("paymentIntentId") REFERENCES "PaymentIntent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ------------------------------------------------------- llaves foráneas
DO $$
DECLARE fk RECORD;
BEGIN
  FOR fk IN SELECT * FROM (VALUES
    ('BuyerAddress', 'BuyerAddress_zoneId_fkey', '"zoneId"', '"DeliveryZone"("id")', 'SET NULL'),
    ('SellerProfile', 'SellerProfile_pickupZoneId_fkey', '"pickupZoneId"', '"DeliveryZone"("id")', 'SET NULL'),
    ('Shipment', 'Shipment_dropoffZoneId_fkey', '"dropoffZoneId"', '"DeliveryZone"("id")', 'SET NULL'),
    ('DeliveryRun', 'DeliveryRun_zoneId_fkey', '"zoneId"', '"DeliveryZone"("id")', 'SET NULL'),
    ('RunStop', 'RunStop_zoneId_fkey', '"zoneId"', '"DeliveryZone"("id")', 'SET NULL'),
    ('FeaturedCredit', 'FeaturedCredit_sellerId_fkey', '"sellerId"', '"SellerProfile"("id")', 'RESTRICT'),
    ('FeaturedPlacement', 'FeaturedPlacement_creditId_fkey', '"creditId"', '"FeaturedCredit"("id")', 'SET NULL')
  ) AS t(tbl, name, col, ref, ondelete)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = fk.name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%s) REFERENCES %s ON DELETE %s ON UPDATE CASCADE',
        fk.tbl, fk.name, fk.col, fk.ref, fk.ondelete);
    END IF;
  END LOOP;
END $$;

COMMIT;

-- ------------------------------------------------------------------------
-- Opcional, cuando ya no se necesiten las direcciones escritas históricas:
-- ALTER TABLE "BuyerAddress" DROP COLUMN IF EXISTS "address";
-- ALTER TABLE "Shipment" DROP COLUMN IF EXISTS "dropoffAddress";
-- ALTER TABLE "SellerProfile" DROP COLUMN IF EXISTS "pickupAddress";
-- ALTER TABLE "RunStop" DROP COLUMN IF EXISTS "address";
