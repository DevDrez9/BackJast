ALTER TYPE "MessageKind" ADD VALUE IF NOT EXISTS 'SALE_OFFER';

DO $$ BEGIN
  CREATE TYPE "SaleOfferStatus" AS ENUM ('PENDING', 'PAYING', 'PAID', 'CANCELLED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "chatGreeting" VARCHAR(500);
ALTER TABLE "OrderTicket" ADD COLUMN IF NOT EXISTS "sourceSaleOfferId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "ChatSession_active_trio_key"
  ON "ChatSession" ("buyerId", "sellerId", "productId")
  WHERE "stage" IN ('CONSULTA_NUEVA', 'POR_CONCRETAR');
CREATE INDEX IF NOT EXISTS "ChatSession_buyerId_sellerId_productId_idx"
  ON "ChatSession" ("buyerId", "sellerId", "productId");
ALTER TABLE "ChatSession" DROP CONSTRAINT IF EXISTS "ChatSession_buyerId_sellerId_productId_key";
DROP INDEX IF EXISTS "ChatSession_buyerId_sellerId_productId_key";

CREATE TABLE IF NOT EXISTS "SaleOffer" (
  "id" TEXT PRIMARY KEY,
  "chatSessionId" TEXT NOT NULL REFERENCES "ChatSession" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "productId" TEXT NOT NULL REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "variantId" TEXT REFERENCES "ProductVariant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "sellerId" TEXT NOT NULL,
  "buyerId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unitPrice" DECIMAL(10,2) NOT NULL,
  "serviceFeeAmount" DECIMAL(10,2) NOT NULL,
  "totalAmount" DECIMAL(10,2) NOT NULL,
  "status" "SaleOfferStatus" NOT NULL DEFAULT 'PENDING',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "orderId" TEXT REFERENCES "OrderTicket" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "SaleOffer_orderId_key" ON "SaleOffer" ("orderId");
CREATE INDEX IF NOT EXISTS "SaleOffer_chatSessionId_idx" ON "SaleOffer" ("chatSessionId");
CREATE INDEX IF NOT EXISTS "SaleOffer_status_expiresAt_idx" ON "SaleOffer" ("status", "expiresAt");
