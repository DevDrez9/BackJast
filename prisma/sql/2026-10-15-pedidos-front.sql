-- =====================================================================
-- Pedidos del front (2026-10-15): cambio de correo/celular con código,
-- código de 6 dígitos para restablecer la contraseña, revocación de sesiones
-- y tickets de soporte GENERAL.
-- =====================================================================
-- Para una base EXISTENTE (después de 2026-10-14-zonas-horarios-beneficios.sql).
-- Deja la base igual que `npx prisma db push` con el schema.prisma actual.
-- Idempotente y SIN BORRAR DATOS: solo agrega tipos, columnas y tablas.
--
--   psql "$DATABASE_URL" -f prisma/sql/2026-10-15-pedidos-front.sql
--   npx prisma generate
-- =====================================================================

-- Valores de enum fuera de la transacción (ALTER TYPE ... ADD VALUE)
DO $$ BEGIN ALTER TYPE "SupportEntityType" ADD VALUE IF NOT EXISTS 'GENERAL'; EXCEPTION WHEN others THEN NULL; END $$;

BEGIN;
DO $$ BEGIN CREATE TYPE "SupportTopic" AS ENUM ('ACCOUNT', 'PAYOUT', 'RIDER', 'OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "ContactChannel" AS ENUM ('EMAIL', 'SMS'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ------------------------------------------------ revocación de sesiones
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "tokensValidAfter" TIMESTAMP(3);

-- ------------------------------------------------ tickets GENERAL
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "topic" "SupportTopic";

-- ------------------------------------------------ cambio de correo / celular
CREATE TABLE IF NOT EXISTS "ContactChangeRequest" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "newEmail" TEXT,
  "newPhone" TEXT,
  "channel" "ContactChannel" NOT NULL,
  "codeHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "confirmedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContactChangeRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ContactChangeRequest_userId_createdAt_idx" ON "ContactChangeRequest"("userId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "ContactChangeRequest" ADD CONSTRAINT "ContactChangeRequest_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ------------------------------------------------ código para restablecer la contraseña
CREATE TABLE IF NOT EXISTS "PasswordResetCode" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PasswordResetCode_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PasswordResetCode_userId_createdAt_idx" ON "PasswordResetCode"("userId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "PasswordResetCode" ADD CONSTRAINT "PasswordResetCode_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
