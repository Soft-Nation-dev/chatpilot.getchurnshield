CREATE TABLE ai_action_receipts (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  action_key VARCHAR(128) NOT NULL,
  result_ciphertext TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(message_id, action_key)
);
