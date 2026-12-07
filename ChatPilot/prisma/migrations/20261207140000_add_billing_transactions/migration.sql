CREATE TABLE "billing_transactions" (
  "id" SERIAL NOT NULL,
  "company_id" INTEGER NOT NULL,
  "provider" VARCHAR(20) NOT NULL,
  "reference" VARCHAR(100) NOT NULL,
  "provider_transaction_id" VARCHAR(120),
  "payment_type" VARCHAR(32) NOT NULL,
  "plan_code" VARCHAR(32) NOT NULL,
  "billing_cycle" VARCHAR(20) NOT NULL,
  "amount_ngn" INTEGER NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'NGN',
  "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
  "checkout_url" TEXT,
  "metadata" JSONB,
  "paid_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_transactions_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "billing_transactions"
  ADD CONSTRAINT "billing_transactions_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "billing_transactions_reference_key"
  ON "billing_transactions"("reference");
CREATE INDEX "billing_transactions_company_id_created_at_idx"
  ON "billing_transactions"("company_id", "created_at");
CREATE INDEX "billing_transactions_company_id_status_idx"
  ON "billing_transactions"("company_id", "status");
CREATE INDEX "billing_transactions_provider_provider_transaction_id_idx"
  ON "billing_transactions"("provider", "provider_transaction_id");
CREATE INDEX "billing_transactions_company_plan_cycle_type_status_idx"
  ON "billing_transactions"("company_id", "plan_code", "billing_cycle", "payment_type", "status");
