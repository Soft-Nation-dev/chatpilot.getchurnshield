ALTER TABLE "company_assets"
  ADD COLUMN "property_extraction_status" VARCHAR(20) NOT NULL DEFAULT 'pending',
  ADD COLUMN "property_extraction_error" TEXT;

UPDATE "company_assets"
SET "property_extraction_status" = 'completed'
WHERE "property_extracted_at" IS NOT NULL;

CREATE INDEX "company_assets_company_id_property_extraction_status_idx"
  ON "company_assets"("company_id", "property_extraction_status");
