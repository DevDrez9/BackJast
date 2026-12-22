-- CreateEnum
CREATE TYPE "VideoStatus" AS ENUM ('UPLOADING', 'PROCESSING', 'READY', 'FAILED');

-- AlterEnum
ALTER TYPE "SupportEntityType" ADD VALUE 'VIDEO';

-- CreateTable
CREATE TABLE "StoreVideo" (
    "id" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "businessId" TEXT,
    "productId" TEXT,
    "caption" VARCHAR(150),
    "status" "VideoStatus" NOT NULL DEFAULT 'UPLOADING',
    "failReason" TEXT,
    "videoUrl" TEXT,
    "posterUrl" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "durationMs" INTEGER,
    "sizeBytes" INTEGER,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "likesCount" INTEGER NOT NULL DEFAULT 0,
    "sharesCount" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreVideoLike" (
    "videoId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "StoreVideoLike_pkey" PRIMARY KEY ("videoId","userId")
);

-- CreateTable
CREATE TABLE "StoreVideoView" (
    "videoId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "watchedMs" INTEGER NOT NULL,

    CONSTRAINT "StoreVideoView_pkey" PRIMARY KEY ("videoId","userId")
);

-- CreateTable
CREATE TABLE "ChatVideo" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "VideoStatus" NOT NULL DEFAULT 'UPLOADING',
    "failReason" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoDeletion" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoDeletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoreVideo_sellerId_status_expiresAt_idx" ON "StoreVideo"("sellerId", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "StoreVideo_status_expiresAt_idx" ON "StoreVideo"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "StoreVideoLike_userId_idx" ON "StoreVideoLike"("userId");

-- CreateIndex
CREATE INDEX "StoreVideoView_userId_idx" ON "StoreVideoView"("userId");

-- CreateIndex
CREATE INDEX "ChatVideo_userId_createdAt_idx" ON "ChatVideo"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatVideo_sessionId_idx" ON "ChatVideo"("sessionId");

-- CreateIndex
CREATE INDEX "ChatVideo_status_createdAt_idx" ON "ChatVideo"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "StoreVideo" ADD CONSTRAINT "StoreVideo_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreVideo" ADD CONSTRAINT "StoreVideo_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "StoreBusiness"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreVideo" ADD CONSTRAINT "StoreVideo_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreVideoLike" ADD CONSTRAINT "StoreVideoLike_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "StoreVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreVideoLike" ADD CONSTRAINT "StoreVideoLike_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreVideoView" ADD CONSTRAINT "StoreVideoView_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "StoreVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreVideoView" ADD CONSTRAINT "StoreVideoView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatVideo" ADD CONSTRAINT "ChatVideo_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatVideo" ADD CONSTRAINT "ChatVideo_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
