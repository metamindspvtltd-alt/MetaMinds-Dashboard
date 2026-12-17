ALTER TABLE employee_applications
  ADD COLUMN correction_requested INTEGER NOT NULL DEFAULT 0
  CHECK (correction_requested IN (0, 1));

ALTER TABLE employee_applications ADD COLUMN correction_doc_types TEXT;
ALTER TABLE employee_applications ADD COLUMN correction_token_hash TEXT;
ALTER TABLE employee_applications ADD COLUMN correction_expires_at TEXT;
