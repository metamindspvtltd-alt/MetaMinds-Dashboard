ALTER TABLE employee_agreements
  ADD COLUMN review_status TEXT NOT NULL DEFAULT 'approved'
  CHECK (review_status IN ('submitted', 'approved'));

ALTER TABLE employee_agreements
  ADD COLUMN submitted_at TEXT;

ALTER TABLE employee_agreements
  ADD COLUMN approval_enc TEXT;

ALTER TABLE employee_agreements
  ADD COLUMN approved_at TEXT;

ALTER TABLE employee_agreements
  ADD COLUMN approved_by INTEGER REFERENCES users(id);

UPDATE employee_agreements
SET submitted_at = completed_at
WHERE status = 'done';

DROP INDEX idx_employee_agreements_one_open;
CREATE UNIQUE INDEX idx_employee_agreements_one_open
  ON employee_agreements(employee_id)
  WHERE status IN ('sent', 'pending')
    OR (status = 'done' AND review_status = 'submitted');
