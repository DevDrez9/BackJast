-- =====================================================================
-- Entrega coordinada (21-11-2026)
-- =====================================================================
-- Para una base EXISTENTE (después de 2026-11-19-lanzamiento-lives.sql).
-- Deja la base igual que `npx prisma db push` con el schema.prisma actual.
-- Idempotente y SIN BORRAR DATOS. Los DATOS van
-- aparte en 2026-11-21-entrega-coordinada-datos.sql.
--
--   npm run db:sql -- prisma/sql/2026-11-21-entrega-coordinada.sql
--   npm run db:sql -- prisma/sql/2026-11-21-entrega-coordinada-datos.sql
--   npx prisma generate
-- =====================================================================

-- Valores nuevos de enums (fuera de la transacción)
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'AWAITING_HANDOFF';
ALTER TYPE "MessageKind" ADD VALUE IF NOT EXISTS 'LOCATION';

BEGIN;

-- ---------------------------------------------------- entrega coordinada
DO $$ BEGIN
  CREATE TYPE "FulfillmentMode" AS ENUM ('PLATFORM_DELIVERY', 'COORDINATED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "fulfillmentMode" "FulfillmentMode" NOT NULL DEFAULT 'COORDINATED';
ALTER TABLE "OrderTicket" ALTER COLUMN "shipmentId" DROP NOT NULL;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "sellerDeliveredAt" TIMESTAMP(3);
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "buyerConfirmedAt" TIMESTAMP(3);
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "sellerNotDeliveredAt" TIMESTAMP(3);
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "sellerNotDeliveredReason" TEXT;
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "reviewRequestedAt" TIMESTAMP(3);
UPDATE "OrderTicket" SET "fulfillmentMode" = 'PLATFORM_DELIVERY'
WHERE "shipmentId" IS NOT NULL AND "fulfillmentMode" = 'COORDINATED';
ALTER TABLE "OrderTicket" DROP CONSTRAINT IF EXISTS "OrderTicket_shipmentId_fkey";
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "meta" JSONB;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "suspendedUntil" TIMESTAMP(3);
ALTER TABLE "SellerProfile" ADD COLUMN IF NOT EXISTS "followersCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "GiftType" ALTER COLUMN "platformPercentage" SET DEFAULT 50;
ALTER TABLE "Live" ADD COLUMN IF NOT EXISTS "scheduleId" TEXT;
ALTER TABLE "Live" ADD COLUMN IF NOT EXISTS "followersNotifiedAt" TIMESTAMP(3);
DO $$ BEGIN
  ALTER TABLE "OrderTicket" ADD CONSTRAINT "OrderTicket_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "StoreFollow" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StoreFollow_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "StoreFollow_userId_sellerId_key" ON "StoreFollow"("userId", "sellerId");
CREATE INDEX IF NOT EXISTS "StoreFollow_sellerId_idx" ON "StoreFollow"("sellerId");
DO $$ BEGIN
  ALTER TABLE "StoreFollow" ADD CONSTRAINT "StoreFollow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "StoreFollow" ADD CONSTRAINT "StoreFollow_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "LiveSchedule" (
  "id" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "coverUrl" TEXT,
  "categoryId" TEXT,
  "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "weekdays" INTEGER[],
  "startTime" TEXT NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'America/La_Paz',
  "startsOn" TIMESTAMP(3) NOT NULL,
  "endsOn" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "missedCount" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LiveSchedule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "LiveSchedule_sellerId_isActive_idx" ON "LiveSchedule"("sellerId", "isActive");
DO $$ BEGIN
  ALTER TABLE "LiveSchedule" ADD CONSTRAINT "LiveSchedule_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveSchedule" ADD CONSTRAINT "LiveSchedule_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "LiveReminder" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "liveId" TEXT NOT NULL,
  "notifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LiveReminder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LiveReminder_userId_liveId_key" ON "LiveReminder"("userId", "liveId");
CREATE INDEX IF NOT EXISTS "LiveReminder_liveId_idx" ON "LiveReminder"("liveId");
DO $$ BEGIN
  ALTER TABLE "LiveReminder" ADD CONSTRAINT "LiveReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveReminder" ADD CONSTRAINT "LiveReminder_liveId_fkey" FOREIGN KEY ("liveId") REFERENCES "Live"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "SearchQuery" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "query" TEXT NOT NULL,
  "terms" TEXT[],
  "categoryId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SearchQuery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SearchQuery_userId_createdAt_idx" ON "SearchQuery"("userId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "SearchQuery" ADD CONSTRAINT "SearchQuery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "LiveViewer" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "liveId" TEXT NOT NULL,
  "watchedSec" INTEGER NOT NULL DEFAULT 0,
  "lastSeenAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LiveViewer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LiveViewer_userId_liveId_key" ON "LiveViewer"("userId", "liveId");
CREATE INDEX IF NOT EXISTS "LiveViewer_userId_lastSeenAt_idx" ON "LiveViewer"("userId", "lastSeenAt");
DO $$ BEGIN
  ALTER TABLE "LiveViewer" ADD CONSTRAINT "LiveViewer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveViewer" ADD CONSTRAINT "LiveViewer_liveId_fkey" FOREIGN KEY ("liveId") REFERENCES "Live"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "Live_scheduleId_idx" ON "Live"("scheduleId");
DO $$ BEGIN
  ALTER TABLE "Live" ADD CONSTRAINT "Live_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "LiveSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
