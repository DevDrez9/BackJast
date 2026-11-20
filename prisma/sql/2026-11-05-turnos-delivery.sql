-- =====================================================================
-- Turnos de recojo, entrega y prioritario (05-11-2026)
-- =====================================================================
-- Para una base EXISTENTE (después de 2026-10-30-correcciones-tarde.sql).
-- Deja la base igual que `npx prisma db push` con el schema.prisma actual.
-- Idempotente y SIN BORRAR DATOS.
--
--   npm run db:sql -- prisma/sql/2026-11-05-turnos-delivery.sql
--   npx prisma generate
-- =====================================================================

BEGIN;

DO $$ BEGIN
  CREATE TYPE "RiderEmployment" AS ENUM ('STAFF', 'ASSOCIATE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ShiftType" AS ENUM ('PICKUP', 'DELIVERY', 'PRIORITY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Repartidor: personal propio o asociado
ALTER TABLE "DeliveryProfile" ADD COLUMN IF NOT EXISTS "employmentType" "RiderEmployment" NOT NULL DEFAULT 'STAFF';

-- Turnos del horario semanal por ciudad y zona
CREATE TABLE IF NOT EXISTS "DeliveryShift" (
  "id" TEXT NOT NULL,
  "type" "ShiftType" NOT NULL,
  "name" TEXT,
  "department" "BolivianDepartment" NOT NULL,
  "city" TEXT NOT NULL,
  "area" TEXT NOT NULL,
  "zoneId" TEXT,
  "weekdays" INTEGER[],
  "startTime" TEXT NOT NULL,
  "endTime" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lastGeneratedOn" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "DeliveryShift_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "DeliveryShift_type_area_isActive_idx" ON "DeliveryShift"("type", "area", "isActive");
DO $$ BEGIN
  ALTER TABLE "DeliveryShift" ADD CONSTRAINT "DeliveryShift_zoneId_fkey"
    FOREIGN KEY ("zoneId") REFERENCES "DeliveryZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Repartidores asignados a cada turno
CREATE TABLE IF NOT EXISTS "DeliveryShiftRider" (
  "id" TEXT NOT NULL,
  "shiftId" TEXT NOT NULL,
  "deliveryProfileId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryShiftRider_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DeliveryShiftRider_shiftId_deliveryProfileId_key" ON "DeliveryShiftRider"("shiftId", "deliveryProfileId");
CREATE INDEX IF NOT EXISTS "DeliveryShiftRider_deliveryProfileId_idx" ON "DeliveryShiftRider"("deliveryProfileId");
DO $$ BEGIN
  ALTER TABLE "DeliveryShiftRider" ADD CONSTRAINT "DeliveryShiftRider_shiftId_fkey"
    FOREIGN KEY ("shiftId") REFERENCES "DeliveryShift"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "DeliveryShiftRider" ADD CONSTRAINT "DeliveryShiftRider_deliveryProfileId_fkey"
    FOREIGN KEY ("deliveryProfileId") REFERENCES "DeliveryProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Rutas: turno que las generó
ALTER TABLE "DeliveryRun" ADD COLUMN IF NOT EXISTS "shiftId" TEXT;
CREATE INDEX IF NOT EXISTS "DeliveryRun_shiftId_idx" ON "DeliveryRun"("shiftId");
DO $$ BEGIN
  ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_shiftId_fkey"
    FOREIGN KEY ("shiftId") REFERENCES "DeliveryShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Rutas estándar que quedaron sin repartidor del sistema viejo (el repartidor
-- las aceptaba): siguen PLANNED y el admin las asigna desde el panel.

COMMIT;
