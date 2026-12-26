CREATE TABLE "StoreVideoComment" (
    "id" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreVideoComment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StoreVideoComment_videoId_createdAt_id_idx" ON "StoreVideoComment"("videoId", "createdAt", "id");
CREATE INDEX "StoreVideoComment_userId_idx" ON "StoreVideoComment"("userId");

ALTER TABLE "StoreVideoComment" ADD CONSTRAINT "StoreVideoComment_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "StoreVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreVideoComment" ADD CONSTRAINT "StoreVideoComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
