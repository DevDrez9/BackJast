CREATE TYPE "ConsentType" AS ENUM ('TERMS', 'PRIVACY', 'IMAGE_USE');

CREATE TABLE "UserConsent" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "ConsentType" NOT NULL,
    "version" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserConsent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "UserConsent_userId_type_createdAt_idx" ON "UserConsent"("userId", "type", "createdAt");

ALTER TABLE "UserConsent" ADD CONSTRAINT "UserConsent_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
