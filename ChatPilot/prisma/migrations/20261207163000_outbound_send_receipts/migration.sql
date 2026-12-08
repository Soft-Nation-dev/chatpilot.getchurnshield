CREATE TABLE outbound_send_receipts (
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  operation_key VARCHAR(150) NOT NULL,
  wb_id TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(contact_id, operation_key)
);
