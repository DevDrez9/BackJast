-- =====================================================================
-- Correcciones del 30-10-2026 (tarde)
-- =====================================================================
-- Para una base EXISTENTE (después de 2026-10-22-payout-fallido.sql).
-- Deja la base igual que `npx prisma db push` con el schema.prisma actual.
-- Idempotente y SIN BORRAR DATOS.
--
--   npm run db:sql -- prisma/sql/2026-10-30-correcciones-tarde.sql
--   npx prisma generate
-- =====================================================================

BEGIN;

-- Zonas: centro y radio para centrar el mapa (GET /delivery-zones → lat, lng, radiusM)
ALTER TABLE "DeliveryZone" ADD COLUMN IF NOT EXISTS "centerLat" DECIMAL(9,6);
ALTER TABLE "DeliveryZone" ADD COLUMN IF NOT EXISTS "centerLng" DECIMAL(9,6);
ALTER TABLE "DeliveryZone" ADD COLUMN IF NOT EXISTS "radiusM" INTEGER;

-- Mapa del admin (B7): rutas abiertas, las más nuevas primero
CREATE INDEX IF NOT EXISTS "DeliveryRun_status_createdAt_idx" ON "DeliveryRun"("status", "createdAt");

-- BN2: planes creados antes de los beneficios (featuredEverySales nunca configurado)
UPDATE "SubscriptionPlan" SET "featuredEverySales" = 100, "featuredRewardDays" = 7, "hasEarningsReport" = true
WHERE "code" = 'SEGUNDA_MANO' AND "featuredEverySales" IS NULL;
UPDATE "SubscriptionPlan" SET "featuredEverySales" = 100, "featuredRewardDays" = 7, "hasEarningsReport" = true, "hasLivesWithoutVerification" = true
WHERE "code" = 'OFICIAL' AND "featuredEverySales" IS NULL;

-- BN7: celulares bolivianos siempre como +591XXXXXXXX
-- (8 dígitos → +591…, "591…" → "+591…"; los fijos de 7 dígitos solo pierden espacios y guiones)
CREATE OR REPLACE FUNCTION pg_temp.jast_phone(raw TEXT) RETURNS TEXT AS $$
DECLARE s TEXT := regexp_replace(trim(raw), '[\s\-().]', '', 'g');
BEGIN
  IF s LIKE '00%' THEN s := '+' || substr(s, 3); END IF;
  IF s ~ '^\d{8}$' THEN RETURN '+591' || s; END IF;
  IF s ~ '^591\d{8}$' THEN RETURN '+' || s; END IF;
  RETURN s;
END $$ LANGUAGE plpgsql IMMUTABLE;

UPDATE "BuyerAddress" SET "phone" = pg_temp.jast_phone("phone") WHERE "phone" IS DISTINCT FROM pg_temp.jast_phone("phone");
UPDATE "SellerProfile" SET "pickupPhone" = pg_temp.jast_phone("pickupPhone") WHERE "pickupPhone" IS NOT NULL AND "pickupPhone" IS DISTINCT FROM pg_temp.jast_phone("pickupPhone");
UPDATE "Warehouse" SET "phone" = pg_temp.jast_phone("phone") WHERE "phone" IS NOT NULL AND "phone" IS DISTINCT FROM pg_temp.jast_phone("phone");
UPDATE "RiderApplication" SET "emergencyContactPhone" = pg_temp.jast_phone("emergencyContactPhone") WHERE "emergencyContactPhone" IS NOT NULL AND "emergencyContactPhone" IS DISTINCT FROM pg_temp.jast_phone("emergencyContactPhone");
-- Envíos en curso (los entregados quedan como se registraron)
UPDATE "Shipment" SET "dropoffPhone" = pg_temp.jast_phone("dropoffPhone")
WHERE "status" NOT IN ('DELIVERED', 'RETURNED_TO_STORE') AND "dropoffPhone" IS DISTINCT FROM pg_temp.jast_phone("dropoffPhone");
-- Cuentas: el celular es único; si ya existe otra cuenta con el formato +591 no se toca (revisar a mano)
UPDATE "User" u SET "phone" = pg_temp.jast_phone(u."phone")
WHERE u."phone" IS DISTINCT FROM pg_temp.jast_phone(u."phone")
  AND NOT EXISTS (SELECT 1 FROM "User" o WHERE o."id" <> u."id" AND (o."phone" = pg_temp.jast_phone(u."phone") OR pg_temp.jast_phone(o."phone") = pg_temp.jast_phone(u."phone")));

COMMIT;

-- Cuentas que quedaron sin normalizar por choque con otra cuenta (debería salir vacío):
SELECT u."id", u."phone", u."email" FROM "User" u
WHERE u."phone" IS DISTINCT FROM regexp_replace(u."phone", '[\s\-().]', '', 'g') OR u."phone" ~ '^\d{8}$' OR u."phone" ~ '^591\d{8}$';
