CREATE TABLE IF NOT EXISTS employee_promotion_challenges (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  requested_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  current_employee_code TEXT NOT NULL,
  proposed_employee_code TEXT NOT NULL,
  proposed_position TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_employee_promotion_challenges_actor
  ON employee_promotion_challenges(requested_by, employee_id, created_at);
