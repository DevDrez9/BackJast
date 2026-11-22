-- Configuración inicial de entrega coordinada (21-11-2026)
BEGIN;

INSERT INTO "AppSetting" ("key", "value", "updatedAt") VALUES
  ('lives.minFollowers', '50'::jsonb, CURRENT_TIMESTAMP),
  ('products.maxPrice', '30000'::jsonb, CURRENT_TIMESTAMP),
  ('orders.serviceFeeTiers', '[{"upTo":5000,"fee":2},{"upTo":10000,"fee":5},{"upTo":20000,"fee":10},{"upTo":30000,"fee":20},{"upTo":null,"fee":50}]'::jsonb, CURRENT_TIMESTAMP),
  ('payments.qrTtlMinutes', '{"checkout":5,"coins":10,"featured":10,"subscription":10}'::jsonb, CURRENT_TIMESTAMP),
  ('lives.giftPayoutMinBs', '1000'::jsonb, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

-- correr solo con OK del usuario
-- UPDATE "GiftType" SET "platformPercentage" = 50;

COMMIT;
