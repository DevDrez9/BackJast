ALTER TYPE "MessageKind" ADD VALUE 'PAYMENT_QR';

ALTER TABLE "SellerProfile"
    ADD COLUMN "paymentQrUrl" TEXT,
    ADD COLUMN "paymentQrExpiresAt" TIMESTAMP(3);
