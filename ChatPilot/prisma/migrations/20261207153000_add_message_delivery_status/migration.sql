ALTER TABLE "messages"
  ADD COLUMN "delivery_status" VARCHAR(20),
  ADD COLUMN "delivery_updated_at" TIMESTAMPTZ(6);

UPDATE "messages"
SET "delivery_status" = CASE WHEN "is_read" = TRUE THEN 'read' ELSE 'sent' END
WHERE "wb_id" IS NOT NULL
  AND "author_type" IN ('bot', 'user_whatsapp');
