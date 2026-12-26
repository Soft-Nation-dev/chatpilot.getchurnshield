CREATE TABLE "buyer_finder_apify_requests" (
  "id" SERIAL PRIMARY KEY,
  "request_key" VARCHAR(64) NOT NULL UNIQUE,
  "actor_id" VARCHAR(180) NOT NULL,
  "status" VARCHAR(24) NOT NULL,
  "remote_run_id" VARCHAR(80),
  "dataset_id" VARCHAR(80),
  "reserved_usd_cents" INTEGER NOT NULL CHECK ("reserved_usd_cents" > 0),
  "item_limit" INTEGER NOT NULL CHECK ("item_limit" > 0),
  "budget_day" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL
);
CREATE INDEX "buyer_finder_apify_requests_budget_day_idx" ON "buyer_finder_apify_requests" ("budget_day");
CREATE INDEX "buyer_finder_apify_requests_status_created_at_idx" ON "buyer_finder_apify_requests" ("status", "created_at");
