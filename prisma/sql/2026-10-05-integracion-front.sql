-- =====================================================================
-- Integración con el front (2026-10-05) — cambios de esquema
-- =====================================================================
-- Para una base EXISTENTE creada con `prisma db push` (la carpeta
-- migrations/20261002000000_init está vacía). Equivale a correr
-- `npx prisma db push` con el schema.prisma actual. Idempotente.
--
--   psql "$DATABASE_URL" -f prisma/sql/2026-10-05-integracion-front.sql
--
-- En una base nueva basta con `npx prisma db push` (o regenerar la
-- migración init con `npm run db:migration:init` y `npm run db:deploy`).
-- =====================================================================

BEGIN;

-- Nombre visible de las personas -------------------------------------
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "displayName" TEXT;
-- daniela.rojas@gmail.com → "Daniela Rojas" (la app también completa los vacíos al arrancar)
UPDATE "User"
SET "displayName" = COALESCE(
  NULLIF(trim(initcap(regexp_replace(split_part(regexp_replace("email", '^deleted_[0-9]+_', ''), '@', 1), '[._+0-9-]+', ' ', 'g'))), ''),
  'Usuario')
WHERE "displayName" IS NULL;

-- Descripción de la tienda -------------------------------------------
ALTER TABLE "SellerProfile" ADD COLUMN IF NOT EXISTS "description" TEXT;

-- Talla en carrito y orden (el mismo producto puede ir en varias tallas)
ALTER TABLE "CartItem" ADD COLUMN IF NOT EXISTS "size" TEXT;
DROP INDEX IF EXISTS "CartItem_cartId_productId_key";
CREATE INDEX IF NOT EXISTS "CartItem_cartId_productId_idx" ON "CartItem"("cartId", "productId");

ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "size" TEXT;
-- % de comisión congelado al comprar (null en órdenes antiguas → se usa el plan vigente)
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "commissionPercentage" DECIMAL(5,2);
-- Quién marcó la orden lista (dueño o encargado)
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "readyById" TEXT;
DO $$ BEGIN
  ALTER TABLE "OrderTicket" ADD CONSTRAINT "OrderTicket_readyById_fkey"
    FOREIGN KEY ("readyById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Envío: costo de envío devuelto en una disputa ----------------------
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "deliveryFeeRefunded" BOOLEAN NOT NULL DEFAULT false;

-- Chat: marcas de lectura (no leídos) ----------------------------------
ALTER TABLE "ChatSession" ADD COLUMN IF NOT EXISTS "buyerLastReadAt" TIMESTAMP(3);
ALTER TABLE "ChatSession" ADD COLUMN IF NOT EXISTS "storeLastReadAt" TIMESTAMP(3);

-- Soporte: resolución y datos del pago reportado ----------------------
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "resolutionAction" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "resolutionNote" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "refundedAmount" DECIMAL(10,2);
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMP(3);
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "reference" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "receiptUrl" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "note" TEXT;

-- Favoritos en el servidor -------------------------------------------
CREATE TABLE IF NOT EXISTS "Favorite" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Favorite_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Favorite_userId_productId_key" ON "Favorite"("userId", "productId");
CREATE INDEX IF NOT EXISTS "Favorite_userId_createdAt_idx" ON "Favorite"("userId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Dispositivos para push (FCM) ---------------------------------------
DO $$ BEGIN
  CREATE TYPE "DevicePlatform" AS ENUM ('ANDROID', 'IOS', 'WEB');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "UserDevice" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "platform" "DevicePlatform" NOT NULL,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UserDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "UserDevice_token_key" ON "UserDevice"("token");
CREATE INDEX IF NOT EXISTS "UserDevice_userId_idx" ON "UserDevice"("userId");
DO $$ BEGIN
  ALTER TABLE "UserDevice" ADD CONSTRAINT "UserDevice_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
