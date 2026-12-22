-- AlterTable
ALTER TABLE "SellerProfile" ADD COLUMN     "publicAddress" VARCHAR(120),
ADD COLUMN     "publicLat" DOUBLE PRECISION,
ADD COLUMN     "publicLng" DOUBLE PRECISION,
ADD COLUMN     "showOnMap" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "chatSessionId" TEXT,
ALTER COLUMN "orderId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "StoreFollow" ADD COLUMN     "notifyLives" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "StoreBusiness" (
    "id" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "logoUrl" TEXT,
    "color" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "description" VARCHAR(200),
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "StoreBusiness_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoreBusiness_sellerId_deletedAt_sortOrder_idx" ON "StoreBusiness"("sellerId", "deletedAt", "sortOrder");

-- CreateIndex
CREATE INDEX "Product_businessId_idx" ON "Product"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "Review_chatSessionId_key" ON "Review"("chatSessionId");

-- AddForeignKey
ALTER TABLE "StoreBusiness" ADD CONSTRAINT "StoreBusiness_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "StoreBusiness"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_chatSessionId_fkey" FOREIGN KEY ("chatSessionId") REFERENCES "ChatSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "LiveFollowNotice" (
  "sellerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sentAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("sellerId","userId")
);