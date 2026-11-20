-- =====================================================================
-- Depósito, rutas, custodia QR, rastreo, identidad, planes y tarifa de
-- servicio (2026-10-13)
-- =====================================================================
-- Para una base EXISTENTE. Deja la base igual que `npx prisma db push` con el
-- schema.prisma actual y además MIGRA LOS DATOS de los planes viejos:
--   * SubscriptionPlan.tierName → code/name; monthlyCost/annualCost/
--     commissionPercentage → opciones (PlanOption) NONE/MONTHLY/ANNUAL.
--   * Suscripciones pagadas con el flujo viejo (PaymentLog SUBSCRIPTION_COMPLETED)
--     → SellerSubscription MONTHLY de 1 mes desde ese pago (el cron las vence).
-- Idempotente: se puede correr varias veces.
--
--   psql "$DATABASE_URL" -f prisma/sql/2026-10-13-deposito-rutas-planes-identidad.sql
--
-- Después:
--   1. Crear el depósito de cada zona con envíos estándar (POST /admin/warehouses).
--      Sin depósito en la zona de la tienda el delivery estándar no se puede cotizar.
--   2. Revisar los planes y sus opciones en /admin/plans.
--   3. Variables nuevas (ver docs/07-deposito-rutas-planes.md): MAPBOX_*, FCM_*,
--      QR_ENCRYPTION_KEY, SERVICE_FEE_PER_PRODUCT, IDENTITY_*.
-- =====================================================================

BEGIN;

-- ------------------------------------------------------------- enums
DO $$ BEGIN ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'WAREHOUSE_OPERATOR'; EXCEPTION WHEN others THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'AT_WAREHOUSE' AFTER 'PICKED_UP'; EXCEPTION WHEN others THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "PaymentPurpose" ADD VALUE IF NOT EXISTS 'SUBSCRIPTION'; EXCEPTION WHEN others THEN NULL; END $$;

DO $$ BEGIN CREATE TYPE "BillingPeriod" AS ENUM ('NONE', 'MONTHLY', 'ANNUAL'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SellerSubscriptionStatus" AS ENUM ('PENDING_PAYMENT', 'ACTIVE', 'GRACE', 'EXPIRED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "RiderType" AS ENUM ('PRIORITY', 'STANDARD'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "RunType" AS ENUM ('PICKUP', 'DELIVERY', 'PRIORITY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "RunStatus" AS ENUM ('PLANNED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "StopType" AS ENUM ('STORE_PICKUP', 'WAREHOUSE', 'BUYER_DROPOFF'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "StopStatus" AS ENUM ('PENDING', 'ARRIVED', 'DONE', 'FAILED', 'SKIPPED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "CustodyEventType" AS ENUM ('STORE_PICKUP', 'WAREHOUSE_RECEIVED', 'LOADED_FOR_DELIVERY', 'DISPATCHED_TO_CARRIER', 'DEST_WAREHOUSE_RECEIVED', 'DELIVERED', 'DELIVERY_FAILED', 'RETURNED_TO_WAREHOUSE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HandoffMethod" AS ENUM ('QR', 'PIN', 'MANUAL'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "IdentityPurpose" AS ENUM ('SELLER', 'RIDER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "IdentityStatus" AS ENUM ('PENDING', 'PROCESSING', 'MANUAL_REVIEW', 'APPROVED', 'REJECTED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "RiderApplicationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'REJECTED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;

-- Los valores nuevos de un enum no se pueden usar en la misma transacción en
-- que se agregaron: el resto va en una transacción aparte.
BEGIN;

-- ------------------------------------------------------- planes (datos)
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "code" TEXT;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "name" TEXT;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "description" TEXT;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "isPublic" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "isDefault" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "fallbackPlanId" TEXT;
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SubscriptionPlan" ALTER COLUMN "salesLimitPerPeriod" DROP NOT NULL;

CREATE TABLE IF NOT EXISTS "PlanOption" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "billingPeriod" "BillingPeriod" NOT NULL,
  "price" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "commissionPercentage" DECIMAL(5,2) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlanOption_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PlanOption_planId_isActive_idx" ON "PlanOption"("planId", "isActive");

-- Migración de columnas viejas (solo si todavía existen)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'SubscriptionPlan' AND column_name = 'tierName') THEN
    UPDATE "SubscriptionPlan" SET "code" = "tierName"::text WHERE "code" IS NULL;
    UPDATE "SubscriptionPlan" SET "name" = CASE "tierName"::text
        WHEN 'PARTICULAR' THEN 'Particular'
        WHEN 'SEGUNDA_MANO' THEN 'Segunda mano'
        WHEN 'OFICIAL' THEN 'Tienda oficial'
        ELSE initcap(replace("tierName"::text, '_', ' ')) END
      WHERE "name" IS NULL;
    UPDATE "SubscriptionPlan" SET "isDefault" = true
      WHERE "tierName"::text = 'PARTICULAR'
        AND NOT EXISTS (SELECT 1 FROM "SubscriptionPlan" WHERE "isDefault" = true);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'SubscriptionPlan' AND column_name = 'monthlyCost') THEN
    -- Plan gratis (sin costo): opción NONE con su comisión
    INSERT INTO "PlanOption" ("id", "planId", "billingPeriod", "price", "commissionPercentage", "updatedAt")
    SELECT gen_random_uuid()::text, p."id", 'NONE', 0, p."commissionPercentage", NOW()
    FROM "SubscriptionPlan" p
    WHERE p."monthlyCost" = 0 AND p."annualCost" = 0
      AND NOT EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = p."id");
    -- Planes pagos: opción mensual y anual con la comisión del plan
    INSERT INTO "PlanOption" ("id", "planId", "billingPeriod", "price", "commissionPercentage", "updatedAt")
    SELECT gen_random_uuid()::text, p."id", 'MONTHLY', p."monthlyCost", p."commissionPercentage", NOW()
    FROM "SubscriptionPlan" p
    WHERE p."monthlyCost" > 0
      AND NOT EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = p."id" AND o."billingPeriod" = 'MONTHLY');
    INSERT INTO "PlanOption" ("id", "planId", "billingPeriod", "price", "commissionPercentage", "updatedAt")
    SELECT gen_random_uuid()::text, p."id", 'ANNUAL', p."annualCost", p."commissionPercentage", NOW()
    FROM "SubscriptionPlan" p
    WHERE p."annualCost" > 0
      AND NOT EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = p."id" AND o."billingPeriod" = 'ANNUAL');
  END IF;
END $$;

-- Plan por defecto si la base no tenía PARTICULAR
INSERT INTO "SubscriptionPlan" ("id", "code", "name", "isDefault", "salesLimitPerPeriod", "activeProductsLimit", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'PARTICULAR', 'Particular', true, 10, 20, NOW(), NOW()
WHERE NOT EXISTS (SELECT 1 FROM "SubscriptionPlan" WHERE "isDefault" = true)
  AND NOT EXISTS (SELECT 1 FROM "SubscriptionPlan" WHERE "code" = 'PARTICULAR');
UPDATE "SubscriptionPlan" SET "isDefault" = true
WHERE "code" = 'PARTICULAR' AND NOT EXISTS (SELECT 1 FROM "SubscriptionPlan" WHERE "isDefault" = true);
INSERT INTO "PlanOption" ("id", "planId", "billingPeriod", "price", "commissionPercentage", "updatedAt")
SELECT gen_random_uuid()::text, p."id", 'NONE', 0, 5, NOW()
FROM "SubscriptionPlan" p
WHERE p."isDefault" = true
  AND NOT EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = p."id" AND o."billingPeriod" = 'NONE');

UPDATE "SubscriptionPlan" SET "name" = "code" WHERE "name" IS NULL;
ALTER TABLE "SubscriptionPlan" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "SubscriptionPlan" ALTER COLUMN "name" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionPlan_code_key" ON "SubscriptionPlan"("code");

CREATE TABLE IF NOT EXISTS "SellerSubscription" (
  "id" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "planOptionId" TEXT NOT NULL,
  "status" "SellerSubscriptionStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
  "billingPeriod" "BillingPeriod" NOT NULL,
  "priceSnapshot" DECIMAL(10,2) NOT NULL,
  "commissionSnapshot" DECIMAL(5,2) NOT NULL,
  "currentPeriodStart" TIMESTAMP(3),
  "currentPeriodEnd" TIMESTAMP(3),
  "graceEndsAt" TIMESTAMP(3),
  "autoRenew" BOOLEAN NOT NULL DEFAULT true,
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "scheduledPlanOptionId" TEXT,
  "assignedById" TEXT,
  "note" TEXT,
  "renewalNotice7dAt" TIMESTAMP(3),
  "renewalNotice1dAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SellerSubscription_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SellerSubscription_sellerId_status_idx" ON "SellerSubscription"("sellerId", "status");
CREATE INDEX IF NOT EXISTS "SellerSubscription_status_currentPeriodEnd_idx" ON "SellerSubscription"("status", "currentPeriodEnd");
CREATE INDEX IF NOT EXISTS "SellerSubscription_status_graceEndsAt_idx" ON "SellerSubscription"("status", "graceEndsAt");

-- Suscripciones pagadas con el flujo viejo: 1 mes desde el último pago completado
INSERT INTO "SellerSubscription" ("id", "sellerId", "planId", "planOptionId", "status", "billingPeriod",
  "priceSnapshot", "commissionSnapshot", "currentPeriodStart", "currentPeriodEnd", "note", "updatedAt")
SELECT gen_random_uuid()::text, sp."id", pl."id", o."id",
  'ACTIVE', 'MONTHLY', o."price", o."commissionPercentage",
  last_pay."createdAt", last_pay."createdAt" + INTERVAL '1 month', 'Migrada del flujo de suscripción anterior', NOW()
FROM "SellerProfile" sp
JOIN "SubscriptionPlan" pl ON pl."id" = sp."subscriptionId"
JOIN "PlanOption" o ON o."planId" = pl."id" AND o."billingPeriod" = 'MONTHLY' AND o."isActive" = true
JOIN LATERAL (
  SELECT l."createdAt" FROM "PaymentLog" l
  WHERE l."sellerId" = sp."id" AND l."eventType" = 'SUBSCRIPTION_COMPLETED'
  ORDER BY l."createdAt" DESC LIMIT 1
) last_pay ON true
WHERE NOT EXISTS (SELECT 1 FROM "SellerSubscription" s WHERE s."sellerId" = sp."id");

-- Columnas viejas (ya migradas a PlanOption)
ALTER TABLE "SubscriptionPlan" DROP COLUMN IF EXISTS "tierName";
ALTER TABLE "SubscriptionPlan" DROP COLUMN IF EXISTS "commissionPercentage";
ALTER TABLE "SubscriptionPlan" DROP COLUMN IF EXISTS "monthlyCost";
ALTER TABLE "SubscriptionPlan" DROP COLUMN IF EXISTS "annualCost";
DROP TYPE IF EXISTS "SubscriptionTier";

-- --------------------------------------------- tarifa de servicio (+1 Bs)
ALTER TABLE "PaymentIntent" ADD COLUMN IF NOT EXISTS "serviceFeeAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "PaymentIntent" ADD COLUMN IF NOT EXISTS "subscriptionId" TEXT;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "serviceFeeAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- --------------------------------------------------------------- depósito
CREATE TABLE IF NOT EXISTS "Warehouse" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "department" "BolivianDepartment" NOT NULL,
  "city" TEXT NOT NULL,
  "zone" TEXT NOT NULL,
  "address" TEXT NOT NULL,
  "lat" DECIMAL(9,6) NOT NULL,
  "lng" DECIMAL(9,6) NOT NULL,
  "phone" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "routeWindowStart" TEXT NOT NULL DEFAULT '08:00',
  "routeCutoff" TEXT NOT NULL DEFAULT '15:00',
  "workDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
  "maxStopsPerRun" INTEGER NOT NULL DEFAULT 10,
  "maxPackagesPerRun" INTEGER NOT NULL DEFAULT 30,
  "lastAutoRoutedOn" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Warehouse_code_key" ON "Warehouse"("code");
CREATE INDEX IF NOT EXISTS "Warehouse_zone_isActive_idx" ON "Warehouse"("zone", "isActive");

CREATE TABLE IF NOT EXISTS "WarehouseStaff" (
  "id" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WarehouseStaff_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WarehouseStaff_userId_key" ON "WarehouseStaff"("userId");
CREATE INDEX IF NOT EXISTS "WarehouseStaff_warehouseId_isActive_idx" ON "WarehouseStaff"("warehouseId", "isActive");

ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "originWarehouseId" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "destWarehouseId" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "estimatedDispatchDate" DATE;
CREATE INDEX IF NOT EXISTS "Shipment_status_originWarehouseId_idx" ON "Shipment"("status", "originWarehouseId");
CREATE INDEX IF NOT EXISTS "Shipment_status_destWarehouseId_idx" ON "Shipment"("status", "destWarehouseId");

ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "shelfCode" TEXT;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "receivedAtWarehouseAt" TIMESTAMP(3);
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "pickupStopId" TEXT;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "labelVersion" INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS "OrderTicket_warehouseId_deliveryStatus_idx" ON "OrderTicket"("warehouseId", "deliveryStatus");
CREATE INDEX IF NOT EXISTS "OrderTicket_pickupStopId_idx" ON "OrderTicket"("pickupStopId");

ALTER TABLE "DeliveryProfile" ADD COLUMN IF NOT EXISTS "riderType" "RiderType" NOT NULL DEFAULT 'STANDARD';

-- ------------------------------------------------------------------ rutas
CREATE TABLE IF NOT EXISTS "DeliveryRun" (
  "id" TEXT NOT NULL,
  "type" "RunType" NOT NULL,
  "status" "RunStatus" NOT NULL DEFAULT 'PLANNED',
  "warehouseId" TEXT,
  "riderId" TEXT,
  "serviceDate" DATE NOT NULL,
  "provider" TEXT NOT NULL,
  "optimizationRef" TEXT,
  "geometry" JSONB,
  "distanceM" INTEGER,
  "durationS" INTEGER,
  "createdById" TEXT,
  "assignedAt" TIMESTAMP(3),
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeliveryRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "DeliveryRun_warehouseId_status_serviceDate_idx" ON "DeliveryRun"("warehouseId", "status", "serviceDate");
CREATE INDEX IF NOT EXISTS "DeliveryRun_riderId_status_idx" ON "DeliveryRun"("riderId", "status");
CREATE INDEX IF NOT EXISTS "DeliveryRun_type_status_idx" ON "DeliveryRun"("type", "status");

CREATE TABLE IF NOT EXISTS "RunStop" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "type" "StopType" NOT NULL,
  "status" "StopStatus" NOT NULL DEFAULT 'PENDING',
  "sellerId" TEXT,
  "shipmentId" TEXT,
  "warehouseId" TEXT,
  "lat" DECIMAL(9,6) NOT NULL,
  "lng" DECIMAL(9,6) NOT NULL,
  "address" TEXT,
  "etaAt" TIMESTAMP(3),
  "legDurationS" INTEGER,
  "legDistanceM" INTEGER,
  "arrivedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "failReason" TEXT,
  "nearNotifiedAt" TIMESTAMP(3),
  "arrivedNotifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RunStop_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "RunStop_runId_sequence_idx" ON "RunStop"("runId", "sequence");
CREATE INDEX IF NOT EXISTS "RunStop_shipmentId_idx" ON "RunStop"("shipmentId");
CREATE INDEX IF NOT EXISTS "RunStop_sellerId_status_idx" ON "RunStop"("sellerId", "status");

-- -------------------------------------------------------- custodia y QR
CREATE TABLE IF NOT EXISTS "CustodyEvent" (
  "id" TEXT NOT NULL,
  "type" "CustodyEventType" NOT NULL,
  "shipmentId" TEXT NOT NULL,
  "orderId" TEXT,
  "actorUserId" TEXT,
  "warehouseId" TEXT,
  "runId" TEXT,
  "method" "HandoffMethod" NOT NULL,
  "lat" DECIMAL(9,6),
  "lng" DECIMAL(9,6),
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustodyEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CustodyEvent_shipmentId_createdAt_idx" ON "CustodyEvent"("shipmentId", "createdAt");
CREATE INDEX IF NOT EXISTS "CustodyEvent_orderId_idx" ON "CustodyEvent"("orderId");

CREATE TABLE IF NOT EXISTS "HandoffToken" (
  "id" TEXT NOT NULL,
  "jtiHash" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "shipmentId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "usedById" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HandoffToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HandoffToken_jtiHash_key" ON "HandoffToken"("jtiHash");
CREATE INDEX IF NOT EXISTS "HandoffToken_shipmentId_createdAt_idx" ON "HandoffToken"("shipmentId", "createdAt");

CREATE TABLE IF NOT EXISTS "RiderTrackPoint" (
  "id" TEXT NOT NULL,
  "riderId" TEXT NOT NULL,
  "runId" TEXT,
  "lat" DECIMAL(9,6) NOT NULL,
  "lng" DECIMAL(9,6) NOT NULL,
  "accuracy" DOUBLE PRECISION,
  "speed" DOUBLE PRECISION,
  "heading" DOUBLE PRECISION,
  "recordedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RiderTrackPoint_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "RiderTrackPoint_riderId_recordedAt_idx" ON "RiderTrackPoint"("riderId", "recordedAt");
CREATE INDEX IF NOT EXISTS "RiderTrackPoint_runId_recordedAt_idx" ON "RiderTrackPoint"("runId", "recordedAt");

-- --------------------------------------------------------------- identidad
CREATE TABLE IF NOT EXISTS "IdentityVerification" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "purpose" "IdentityPurpose" NOT NULL,
  "provider" TEXT NOT NULL,
  "providerRef" TEXT,
  "status" "IdentityStatus" NOT NULL DEFAULT 'PENDING',
  "ciNumberEnc" TEXT,
  "ciHash" TEXT,
  "ciFrontUrl" TEXT,
  "ciBackUrl" TEXT,
  "selfieUrl" TEXT,
  "livenessChallenge" TEXT,
  "ocrData" JSONB,
  "ocrMatched" BOOLEAN,
  "faceMatchScore" DOUBLE PRECISION,
  "livenessScore" DOUBLE PRECISION,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "rejectionReason" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "consentAt" TIMESTAMP(3) NOT NULL,
  "consentVersion" TEXT NOT NULL,
  "mediaPurgedAt" TIMESTAMP(3),
  "isLegacy" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IdentityVerification_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "IdentityVerification_userId_purpose_idx" ON "IdentityVerification"("userId", "purpose");
CREATE INDEX IF NOT EXISTS "IdentityVerification_status_createdAt_idx" ON "IdentityVerification"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "IdentityVerification_ciHash_idx" ON "IdentityVerification"("ciHash");
-- Una persona = una verificación aprobada por propósito (evita cuentas duplicadas)
CREATE UNIQUE INDEX IF NOT EXISTS "IdentityVerification_approved_ciHash_purpose_key"
  ON "IdentityVerification"("ciHash", "purpose") WHERE "status" = 'APPROVED' AND "ciHash" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "RiderApplication" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "RiderApplicationStatus" NOT NULL DEFAULT 'DRAFT',
  "riderType" "RiderType" NOT NULL DEFAULT 'STANDARD',
  "department" "BolivianDepartment" NOT NULL,
  "city" TEXT NOT NULL,
  "vehicleType" TEXT NOT NULL,
  "licensePlate" TEXT,
  "emergencyContactName" TEXT,
  "emergencyContactPhone" TEXT,
  "identityVerificationId" TEXT,
  "rejectionReason" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RiderApplication_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RiderApplication_userId_key" ON "RiderApplication"("userId");
CREATE INDEX IF NOT EXISTS "RiderApplication_status_submittedAt_idx" ON "RiderApplication"("status", "submittedAt");

-- ------------------------------------------------------------ llaves foráneas
DO $$
DECLARE fk RECORD;
BEGIN
  FOR fk IN SELECT * FROM (VALUES
    ('SubscriptionPlan', 'SubscriptionPlan_fallbackPlanId_fkey', '"fallbackPlanId"', '"SubscriptionPlan"("id")', 'SET NULL'),
    ('PlanOption', 'PlanOption_planId_fkey', '"planId"', '"SubscriptionPlan"("id")', 'RESTRICT'),
    ('SellerSubscription', 'SellerSubscription_sellerId_fkey', '"sellerId"', '"SellerProfile"("id")', 'RESTRICT'),
    ('SellerSubscription', 'SellerSubscription_planId_fkey', '"planId"', '"SubscriptionPlan"("id")', 'RESTRICT'),
    ('SellerSubscription', 'SellerSubscription_planOptionId_fkey', '"planOptionId"', '"PlanOption"("id")', 'RESTRICT'),
    ('SellerSubscription', 'SellerSubscription_scheduledPlanOptionId_fkey', '"scheduledPlanOptionId"', '"PlanOption"("id")', 'SET NULL'),
    ('PaymentIntent', 'PaymentIntent_subscriptionId_fkey', '"subscriptionId"', '"SellerSubscription"("id")', 'SET NULL'),
    ('WarehouseStaff', 'WarehouseStaff_warehouseId_fkey', '"warehouseId"', '"Warehouse"("id")', 'RESTRICT'),
    ('WarehouseStaff', 'WarehouseStaff_userId_fkey', '"userId"', '"User"("id")', 'RESTRICT'),
    ('Shipment', 'Shipment_originWarehouseId_fkey', '"originWarehouseId"', '"Warehouse"("id")', 'SET NULL'),
    ('Shipment', 'Shipment_destWarehouseId_fkey', '"destWarehouseId"', '"Warehouse"("id")', 'SET NULL'),
    ('OrderTicket', 'OrderTicket_warehouseId_fkey', '"warehouseId"', '"Warehouse"("id")', 'SET NULL'),
    ('OrderTicket', 'OrderTicket_pickupStopId_fkey', '"pickupStopId"', '"RunStop"("id")', 'SET NULL'),
    ('DeliveryRun', 'DeliveryRun_warehouseId_fkey', '"warehouseId"', '"Warehouse"("id")', 'SET NULL'),
    ('DeliveryRun', 'DeliveryRun_riderId_fkey', '"riderId"', '"DeliveryProfile"("id")', 'SET NULL'),
    ('RunStop', 'RunStop_runId_fkey', '"runId"', '"DeliveryRun"("id")', 'CASCADE'),
    ('RunStop', 'RunStop_sellerId_fkey', '"sellerId"', '"SellerProfile"("id")', 'SET NULL'),
    ('RunStop', 'RunStop_shipmentId_fkey', '"shipmentId"', '"Shipment"("id")', 'SET NULL'),
    ('CustodyEvent', 'CustodyEvent_shipmentId_fkey', '"shipmentId"', '"Shipment"("id")', 'RESTRICT'),
    ('CustodyEvent', 'CustodyEvent_orderId_fkey', '"orderId"', '"OrderTicket"("id")', 'SET NULL'),
    ('CustodyEvent', 'CustodyEvent_warehouseId_fkey', '"warehouseId"', '"Warehouse"("id")', 'SET NULL'),
    ('HandoffToken', 'HandoffToken_shipmentId_fkey', '"shipmentId"', '"Shipment"("id")', 'RESTRICT'),
    ('RiderTrackPoint', 'RiderTrackPoint_riderId_fkey', '"riderId"', '"DeliveryProfile"("id")', 'RESTRICT'),
    ('RiderTrackPoint', 'RiderTrackPoint_runId_fkey', '"runId"', '"DeliveryRun"("id")', 'SET NULL'),
    ('IdentityVerification', 'IdentityVerification_userId_fkey', '"userId"', '"User"("id")', 'RESTRICT'),
    ('RiderApplication', 'RiderApplication_userId_fkey', '"userId"', '"User"("id")', 'RESTRICT')
  ) AS t(tbl, name, col, ref, ondelete)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = fk.name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%s) REFERENCES %s ON DELETE %s ON UPDATE CASCADE',
        fk.tbl, fk.name, fk.col, fk.ref, fk.ondelete);
    END IF;
  END LOOP;
END $$;

COMMIT;
