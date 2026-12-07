ALTER TABLE "company_assets"
  ADD COLUMN "is_public" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "published_at" TIMESTAMPTZ(6);

CREATE INDEX "company_assets_company_id_is_public_idx"
  ON "company_assets"("company_id", "is_public");

UPDATE "company_assets" AS asset
SET "is_public" = true, "published_at" = COALESCE(asset."published_at", NOW())
WHERE EXISTS (
  SELECT 1
  FROM "content_posts" AS post
  CROSS JOIN LATERAL regexp_split_to_table(COALESCE(post."image_urls", ''), ',') AS urls(url)
  WHERE post."company_id" = asset."company_id"
    AND post."status" = 'published'
    AND trim(urls.url) = asset."file_url"
);
