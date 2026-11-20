-- =====================================================================
-- Lanzamiento: plan único, envío a ciudades sin delivery, recojo todo el día
-- y módulo de lives (19-11-2026)
-- =====================================================================
-- Para una base EXISTENTE (después de 2026-11-05-turnos-delivery.sql).
-- Deja la base igual que `npx prisma db push` con el schema.prisma actual.
-- Idempotente y SIN BORRAR DATOS. Los DATOS (plan de 60 Bs, tarifas) van
-- aparte en 2026-11-19-lanzamiento-datos.sql.
--
--   npm run db:sql -- prisma/sql/2026-11-19-lanzamiento-lives.sql
--   npm run db:sql -- prisma/sql/2026-11-19-lanzamiento-datos.sql
--   npx prisma generate
-- =====================================================================

-- Valor nuevo del enum (fuera de la transacción: Postgres no deja usarlo en la misma)
ALTER TYPE "PaymentPurpose" ADD VALUE IF NOT EXISTS 'COINS';

BEGIN;

-- ---------------------------------------------------------------- planes
ALTER TABLE "SubscriptionPlan" ADD COLUMN IF NOT EXISTS "canSell" BOOLEAN NOT NULL DEFAULT true;

-- ------------------------------------------- envío a ciudades sin delivery
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "carrierPickup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "carrierOffice" TEXT;

-- ---------------------------------------------- recojo «todo el día»
ALTER TABLE "DeliveryShift" ADD COLUMN IF NOT EXISTS "repeatEveryMinutes" INTEGER;
ALTER TABLE "DeliveryShift" ADD COLUMN IF NOT EXISTS "lastGeneratedAt" TIMESTAMP(3);

-- ------------------------------------------------------------------ lives
DO $$ BEGIN
  CREATE TYPE "LiveStatus" AS ENUM ('SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "CoinTxType" AS ENUM ('PURCHASE', 'GIFT_SENT', 'REFUND', 'ADJUSTMENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "GiftPayoutStatus" AS ENUM ('PENDING', 'PROCESSING', 'PAID', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "Live" (
  "id" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "coverUrl" TEXT,
  "categoryId" TEXT,
  "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "status" "LiveStatus" NOT NULL DEFAULT 'SCHEDULED',
  "scheduledAt" TIMESTAMP(3),
  "startedAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3),
  "endedReason" TEXT,
  "roomId" TEXT,
  "playbackUrl" TEXT,
  "replayUrl" TEXT,
  "viewerCount" INTEGER NOT NULL DEFAULT 0,
  "peakViewers" INTEGER NOT NULL DEFAULT 0,
  "totalViewers" INTEGER NOT NULL DEFAULT 0,
  "likesCount" INTEGER NOT NULL DEFAULT 0,
  "commentsCount" INTEGER NOT NULL DEFAULT 0,
  "giftsCoins" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Live_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Live_roomId_key" ON "Live"("roomId");
CREATE INDEX IF NOT EXISTS "Live_status_startedAt_idx" ON "Live"("status", "startedAt");
CREATE INDEX IF NOT EXISTS "Live_sellerId_status_idx" ON "Live"("sellerId", "status");
CREATE INDEX IF NOT EXISTS "Live_status_scheduledAt_idx" ON "Live"("status", "scheduledAt");
DO $$ BEGIN
  ALTER TABLE "Live" ADD CONSTRAINT "Live_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Live" ADD CONSTRAINT "Live_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "LiveProduct" (
  "id" TEXT NOT NULL,
  "liveId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "livePrice" DECIMAL(10,2),
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "pinnedAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LiveProduct_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LiveProduct_liveId_productId_key" ON "LiveProduct"("liveId", "productId");
CREATE INDEX IF NOT EXISTS "LiveProduct_productId_idx" ON "LiveProduct"("productId");
DO $$ BEGIN
  ALTER TABLE "LiveProduct" ADD CONSTRAINT "LiveProduct_liveId_fkey" FOREIGN KEY ("liveId") REFERENCES "Live"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveProduct" ADD CONSTRAINT "LiveProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "GiftType" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "imageUrl" TEXT NOT NULL,
  "animationUrl" TEXT,
  "coins" INTEGER NOT NULL,
  "platformPercentage" DECIMAL(5,2) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "GiftType_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CoinPackage" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "coins" INTEGER NOT NULL,
  "bonusCoins" INTEGER NOT NULL DEFAULT 0,
  "price" DECIMAL(10,2) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "CoinPackage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CoinWallet" (
  "userId" TEXT NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CoinWallet_pkey" PRIMARY KEY ("userId")
);
DO $$ BEGIN
  ALTER TABLE "CoinWallet" ADD CONSTRAINT "CoinWallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- El saldo nunca baja de cero (segunda barrera además de la del servicio)
DO $$ BEGIN
  ALTER TABLE "CoinWallet" ADD CONSTRAINT "CoinWallet_balance_check" CHECK ("balance" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "LiveGiftPayout" (
  "id" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "status" "GiftPayoutStatus" NOT NULL DEFAULT 'PENDING',
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "failureReason" TEXT,
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LiveGiftPayout_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "LiveGiftPayout_status_idx" ON "LiveGiftPayout"("status");
CREATE INDEX IF NOT EXISTS "LiveGiftPayout_sellerId_status_idx" ON "LiveGiftPayout"("sellerId", "status");
DO $$ BEGIN
  ALTER TABLE "LiveGiftPayout" ADD CONSTRAINT "LiveGiftPayout_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "LiveGift" (
  "id" TEXT NOT NULL,
  "liveId" TEXT NOT NULL,
  "giftTypeId" TEXT NOT NULL,
  "senderUserId" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "coinsTotal" INTEGER NOT NULL,
  "coinValue" DECIMAL(10,4) NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "platformPercentage" DECIMAL(5,2) NOT NULL,
  "platformAmount" DECIMAL(10,2) NOT NULL,
  "sellerAmount" DECIMAL(10,2) NOT NULL,
  "clientRequestId" TEXT NOT NULL,
  "payoutId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LiveGift_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LiveGift_clientRequestId_key" ON "LiveGift"("clientRequestId");
CREATE INDEX IF NOT EXISTS "LiveGift_liveId_createdAt_idx" ON "LiveGift"("liveId", "createdAt");
CREATE INDEX IF NOT EXISTS "LiveGift_sellerId_payoutId_idx" ON "LiveGift"("sellerId", "payoutId");
DO $$ BEGIN
  ALTER TABLE "LiveGift" ADD CONSTRAINT "LiveGift_liveId_fkey" FOREIGN KEY ("liveId") REFERENCES "Live"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveGift" ADD CONSTRAINT "LiveGift_giftTypeId_fkey" FOREIGN KEY ("giftTypeId") REFERENCES "GiftType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveGift" ADD CONSTRAINT "LiveGift_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveGift" ADD CONSTRAINT "LiveGift_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "LiveGift" ADD CONSTRAINT "LiveGift_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "LiveGiftPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "CoinTransaction" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "CoinTxType" NOT NULL,
  "coins" INTEGER NOT NULL,
  "balanceAfter" INTEGER NOT NULL,
  "paymentIntentId" TEXT,
  "liveGiftId" TEXT,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CoinTransaction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoinTransaction_paymentIntentId_key" ON "CoinTransaction"("paymentIntentId");
CREATE UNIQUE INDEX IF NOT EXISTS "CoinTransaction_liveGiftId_key" ON "CoinTransaction"("liveGiftId");
CREATE INDEX IF NOT EXISTS "CoinTransaction_userId_createdAt_idx" ON "CoinTransaction"("userId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "CoinTransaction" ADD CONSTRAINT "CoinTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CoinTransaction" ADD CONSTRAINT "CoinTransaction_paymentIntentId_fkey" FOREIGN KEY ("paymentIntentId") REFERENCES "PaymentIntent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CoinTransaction" ADD CONSTRAINT "CoinTransaction_liveGiftId_fkey" FOREIGN KEY ("liveGiftId") REFERENCES "LiveGift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Recarga de monedas en el PaymentIntent
ALTER TABLE "PaymentIntent" ADD COLUMN IF NOT EXISTS "coinPackageId" TEXT;
ALTER TABLE "PaymentIntent" ADD COLUMN IF NOT EXISTS "coinUserId" TEXT;
ALTER TABLE "PaymentIntent" ADD COLUMN IF NOT EXISTS "coins" INTEGER;
DO $$ BEGIN
  ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_coinPackageId_fkey" FOREIGN KEY ("coinPackageId") REFERENCES "CoinPackage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Compra hecha en un live
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "liveId" TEXT;
CREATE INDEX IF NOT EXISTS "OrderTicket_liveId_idx" ON "OrderTicket"("liveId");
DO $$ BEGIN
  ALTER TABLE "OrderTicket" ADD CONSTRAINT "OrderTicket_liveId_fkey" FOREIGN KEY ("liveId") REFERENCES "Live"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "AppSetting" (
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);

COMMIT;
