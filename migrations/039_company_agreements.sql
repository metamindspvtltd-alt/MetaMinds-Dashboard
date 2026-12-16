CREATE TABLE company_agreement_templates (
  id INTEGER PRIMARY KEY,
  employment_type TEXT NOT NULL CHECK (employment_type IN ('employee', 'intern')),
  version INTEGER NOT NULL CHECK (version > 0),
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type = 'application/pdf'),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  encrypted_content TEXT NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (employment_type, version)
);
CREATE UNIQUE INDEX idx_company_agreement_templates_current
  ON company_agreement_templates(employment_type)
  WHERE is_current = 1;

CREATE TABLE employee_agreements (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  template_id INTEGER NOT NULL REFERENCES company_agreement_templates(id),
  assigned_by INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'pending', 'done', 'expired')),
  sent_at TEXT NOT NULL,
  deadline_started_at TEXT,
  due_at TEXT,
  completed_at TEXT,
  response_enc TEXT,
  created_at TEXT NOT NULL,
  CHECK (
    (status = 'sent' AND deadline_started_at IS NULL AND due_at IS NULL AND completed_at IS NULL AND response_enc IS NULL)
    OR (status = 'pending' AND deadline_started_at IS NOT NULL AND due_at IS NOT NULL AND completed_at IS NULL AND response_enc IS NULL)
    OR (status = 'done' AND completed_at IS NOT NULL AND response_enc IS NOT NULL)
    OR (status = 'expired' AND deadline_started_at IS NOT NULL AND due_at IS NOT NULL AND completed_at IS NULL AND response_enc IS NULL)
  )
);
CREATE INDEX idx_employee_agreements_employee_status
  ON employee_agreements(employee_id, status, id DESC);
CREATE UNIQUE INDEX idx_employee_agreements_one_open
  ON employee_agreements(employee_id)
  WHERE status IN ('sent', 'pending');
