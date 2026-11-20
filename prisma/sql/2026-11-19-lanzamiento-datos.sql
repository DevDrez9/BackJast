-- =====================================================================
-- Datos del lanzamiento (19-11-2026)
-- =====================================================================
-- Correr DESPUÉS de 2026-11-19-lanzamiento-lives.sql. Idempotente.
--
--   npm run db:sql -- prisma/sql/2026-11-19-lanzamiento-datos.sql
--
-- 1. Plan único «Tienda»: 60 Bs por mes, sin comisión, sin límite de ventas,
--    sin plan anual. Plan por defecto «Sin suscripción»: no vende.
-- 2. Los planes viejos (Particular, Segunda mano, Oficial) quedan ocultos y
--    sin vender; las suscripciones vigentes siguen hasta vencer, sin comisión.
-- 3. 3 meses gratis desde HOY para las tiendas que no tienen suscripción
--    vigente (para que la beta siga vendiendo). El día del lanzamiento:
--    POST /admin/plans/launch-trial?restart=true reinicia la cuenta desde ese día.
-- 4. Delivery 15 Bs y prioritario 30 Bs en La Paz, Cochabamba y Santa Cruz.
-- =====================================================================

BEGIN;

-- ------------------------------------------------------------ 1. planes
INSERT INTO "SubscriptionPlan" ("id", "code", "name", "description", "isActive", "isPublic", "isDefault", "salesLimitPerPeriod", "activeProductsLimit",
  "hasEarningsReport", "hasLivesWithoutVerification", "featuredEverySales", "featuredRewardDays", "canSell", "sortOrder", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, 'SIN_SUSCRIPCION', 'Sin suscripción', 'Tienda sin la mensualidad pagada: no vende hasta suscribirse', true, false, false, NULL, NULL,
  false, false, NULL, 7, false, 99, NOW(), NOW())
ON CONFLICT ("code") DO UPDATE SET "canSell" = false, "isPublic" = false, "isActive" = true, "deletedAt" = NULL, "salesLimitPerPeriod" = NULL, "updatedAt" = NOW();

INSERT INTO "SubscriptionPlan" ("id", "code", "name", "description", "isActive", "isPublic", "isDefault", "salesLimitPerPeriod", "activeProductsLimit",
  "hasEarningsReport", "hasLivesWithoutVerification", "featuredEverySales", "featuredRewardDays", "canSell", "sortOrder", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, 'TIENDA', 'Plan Tienda', '60 Bs al mes. Sin comisión por venta y sin límite de ventas. 3 meses gratis en el lanzamiento.', true, true, false, NULL, NULL,
  true, true, 100, 7, true, 0, NOW(), NOW())
ON CONFLICT ("code") DO UPDATE SET "canSell" = true, "isPublic" = true, "isActive" = true, "deletedAt" = NULL, "salesLimitPerPeriod" = NULL, "activeProductsLimit" = NULL, "updatedAt" = NOW();

-- Opción NONE (0 Bs, 0 %) del plan sin suscripción
INSERT INTO "PlanOption" ("id", "planId", "billingPeriod", "price", "commissionPercentage", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, p."id", 'NONE', 0, 0, true, NOW(), NOW()
FROM "SubscriptionPlan" p
WHERE p."code" = 'SIN_SUSCRIPCION'
  AND NOT EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = p."id" AND o."billingPeriod" = 'NONE' AND o."isActive");

-- Opción MONTHLY 60 Bs (0 %) del plan Tienda
INSERT INTO "PlanOption" ("id", "planId", "billingPeriod", "price", "commissionPercentage", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, p."id", 'MONTHLY', 60, 0, true, NOW(), NOW()
FROM "SubscriptionPlan" p
WHERE p."code" = 'TIENDA'
  AND NOT EXISTS (SELECT 1 FROM "PlanOption" o WHERE o."planId" = p."id" AND o."billingPeriod" = 'MONTHLY' AND o."isActive");
UPDATE "PlanOption" o SET "price" = 60, "commissionPercentage" = 0, "updatedAt" = NOW()
FROM "SubscriptionPlan" p WHERE o."planId" = p."id" AND p."code" = 'TIENDA' AND o."billingPeriod" = 'MONTHLY' AND o."isActive";
-- El plan Tienda no tiene anual ni «solo comisión»
UPDATE "PlanOption" o SET "isActive" = false, "updatedAt" = NOW()
FROM "SubscriptionPlan" p WHERE o."planId" = p."id" AND p."code" = 'TIENDA' AND o."billingPeriod" <> 'MONTHLY';

-- Plan por defecto = Sin suscripción
UPDATE "SubscriptionPlan" SET "isDefault" = ("code" = 'SIN_SUSCRIPCION'), "updatedAt" = NOW();

-- Planes viejos: ocultos, sin vender sin suscripción y con respaldo en «Sin suscripción»
UPDATE "SubscriptionPlan" SET "isPublic" = false, "isActive" = false, "canSell" = false, "updatedAt" = NOW()
WHERE "code" NOT IN ('TIENDA', 'SIN_SUSCRIPCION');
UPDATE "SubscriptionPlan" SET "fallbackPlanId" = (SELECT "id" FROM "SubscriptionPlan" WHERE "code" = 'SIN_SUSCRIPCION'), "updatedAt" = NOW()
WHERE "code" <> 'SIN_SUSCRIPCION';

-- Sin comisión en ningún lado (las órdenes ya hechas guardan la suya)
UPDATE "PlanOption" SET "commissionPercentage" = 0, "updatedAt" = NOW() WHERE "commissionPercentage" <> 0;
UPDATE "SellerSubscription" SET "commissionSnapshot" = 0, "updatedAt" = NOW()
WHERE "status" IN ('ACTIVE', 'GRACE', 'PENDING_PAYMENT') AND "commissionSnapshot" <> 0;

-- ------------------------------------------- 3. prueba gratis desde hoy
INSERT INTO "SellerSubscription" ("id", "sellerId", "planId", "planOptionId", "status", "billingPeriod", "priceSnapshot", "commissionSnapshot",
  "currentPeriodStart", "currentPeriodEnd", "autoRenew", "cancelAtPeriodEnd", "note", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, s."id", p."id", o."id", 'ACTIVE', 'MONTHLY', 0, 0,
  NOW(), NOW() + INTERVAL '3 months', true, false, 'Prueba gratis de lanzamiento', NOW(), NOW()
FROM "SellerProfile" s
CROSS JOIN "SubscriptionPlan" p
JOIN "PlanOption" o ON o."planId" = p."id" AND o."billingPeriod" = 'MONTHLY' AND o."isActive"
WHERE p."code" = 'TIENDA'
  AND s."deletedAt" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "SellerSubscription" ss
    WHERE ss."sellerId" = s."id" AND (ss."status" IN ('ACTIVE', 'GRACE') OR ss."note" = 'Prueba gratis de lanzamiento'));

-- La tienda queda en el plan de su suscripción vigente
UPDATE "SellerProfile" s SET "subscriptionId" = ss."planId", "updatedAt" = NOW()
FROM "SellerSubscription" ss
WHERE ss."sellerId" = s."id" AND ss."note" = 'Prueba gratis de lanzamiento' AND ss."status" = 'ACTIVE' AND s."subscriptionId" <> ss."planId";

-- ------------------------------------------- 4. tarifas de delivery
-- 15 Bs a domicilio y 30 Bs prioritario en las tres ciudades con delivery
UPDATE "DeliveryRate" SET "fee" = 15, "priorityFee" = 30, "isActive" = true, "updatedAt" = NOW()
WHERE "department" IN ('LA_PAZ', 'COCHABAMBA', 'SANTA_CRUZ');
INSERT INTO "DeliveryRate" ("id", "department", "city", "fee", "priorityFee", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, d.dep::"BolivianDepartment", NULL, 15, 30, true, NOW(), NOW()
FROM (VALUES ('LA_PAZ'), ('COCHABAMBA'), ('SANTA_CRUZ')) AS d(dep)
WHERE NOT EXISTS (SELECT 1 FROM "DeliveryRate" r WHERE r."department" = d.dep::"BolivianDepartment" AND r."city" IS NULL);
-- En las demás ciudades no hay tiendas (solo compran): su tarifa local no se usa
UPDATE "DeliveryRate" SET "priorityFee" = NULL, "updatedAt" = NOW()
WHERE "department" IS NOT NULL AND "department" NOT IN ('LA_PAZ', 'COCHABAMBA', 'SANTA_CRUZ');

COMMIT;
