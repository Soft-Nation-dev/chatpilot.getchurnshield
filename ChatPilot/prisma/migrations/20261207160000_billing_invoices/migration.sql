CREATE TABLE billing_invoices (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  plan_code VARCHAR(32) NOT NULL,
  billing_cycle VARCHAR(20) NOT NULL,
  total_ngn INTEGER NOT NULL CHECK (total_ngn > 0),
  upfront_ngn INTEGER NOT NULL CHECK (upfront_ngn > 0 AND upfront_ngn <= total_ngn),
  paid_ngn INTEGER NOT NULL DEFAULT 0 CHECK (paid_ngn BETWEEN 0 AND total_ngn),
  settled_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX billing_invoices_one_open ON billing_invoices(company_id) WHERE settled_at IS NULL;
CREATE INDEX billing_invoices_company_id_id_idx ON billing_invoices(company_id,id);
ALTER TABLE billing_transactions ADD COLUMN invoice_id INTEGER REFERENCES billing_invoices(id);
CREATE UNIQUE INDEX billing_transactions_one_pending ON billing_transactions(invoice_id) WHERE status = 'pending';
