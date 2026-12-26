CREATE TYPE "VideoAuthorType" AS ENUM ('SELLER', 'BUYER', 'ADMIN');

ALTER TABLE "StoreVideo"
    ALTER COLUMN "sellerId" DROP NOT NULL,
    ADD COLUMN "authorType" "VideoAuthorType" NOT NULL DEFAULT 'SELLER',
    ADD COLUMN "authorId" TEXT,
    ADD CONSTRAINT "StoreVideo_authorId_fkey" FOREIGN KEY ("authorId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StoreVideo_author_check" CHECK (
        ("authorType" = 'SELLER' AND "sellerId" IS NOT NULL)
        OR ("authorType" IN ('BUYER', 'ADMIN') AND "authorId" IS NOT NULL AND "sellerId" IS NULL)
    );

CREATE INDEX "StoreVideo_authorId_idx" ON "StoreVideo"("authorId");
CREATE INDEX "StoreVideo_authorType_status_expiresAt_idx" ON "StoreVideo"("authorType", "status", "expiresAt");
