ALTER TABLE "buyer_finder_settings"
  ADD COLUMN "manual_scan_job_id" VARCHAR(120),
  ADD COLUMN "manual_scan_requested_at" TIMESTAMPTZ(6);
