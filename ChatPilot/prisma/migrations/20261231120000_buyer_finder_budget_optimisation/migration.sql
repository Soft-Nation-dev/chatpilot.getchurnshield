ALTER TABLE "buyer_finder_apify_requests"
  ADD COLUMN "charged_usd_cents" INTEGER,
  ADD COLUMN "cost_settled_at" TIMESTAMPTZ(6),
  ADD COLUMN "budget_state" VARCHAR(80),
  ADD COLUMN "request_kind" VARCHAR(24);

ALTER TABLE "buyer_finder_apify_requests" ADD CONSTRAINT "buyer_finder_nonnegative_charge"
  CHECK ("charged_usd_cents" IS NULL OR "charged_usd_cents" >= 0);

CREATE INDEX "buyer_finder_apify_requests_budget_state_budget_day_idx"
  ON "buyer_finder_apify_requests"("budget_state", "budget_day");
