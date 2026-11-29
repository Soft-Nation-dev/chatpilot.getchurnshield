ALTER TABLE "buyer_finder_accounts"
ADD COLUMN "backfill_completed_at" TIMESTAMPTZ(6);

CREATE INDEX "buyer_finder_accounts_backfill_completed_at_last_scanned_at_idx"
ON "buyer_finder_accounts"("backfill_completed_at", "last_scanned_at");
