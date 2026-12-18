CREATE TYPE "ProductAudience" AS ENUM ('WOMEN', 'MEN', 'KIDS', 'UNISEX');
ALTER TABLE "Product" ADD COLUMN "audience" "ProductAudience";
ALTER TABLE "SellerProfile" ADD COLUMN "liveBlockedWords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ChatSession" ADD COLUMN "buyerArchivedAt" TIMESTAMP(3), ADD COLUMN "sellerArchivedAt" TIMESTAMP(3);

CREATE TABLE "StoreCategoryLink" (
  "sellerId" TEXT NOT NULL REFERENCES "SellerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "categoryId" TEXT NOT NULL REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "position" INTEGER NOT NULL,
  PRIMARY KEY ("sellerId", "categoryId")
);
CREATE INDEX "StoreCategoryLink_categoryId_idx" ON "StoreCategoryLink"("categoryId");
INSERT INTO "StoreCategoryLink" ("sellerId", "categoryId", "position")
SELECT "id", "storeCategoryId", 0 FROM "SellerProfile" WHERE "storeCategoryId" IS NOT NULL;

ALTER TABLE "SearchQuery" ADD COLUMN "subcategoryId" TEXT, ADD COLUMN "audience" "ProductAudience";
