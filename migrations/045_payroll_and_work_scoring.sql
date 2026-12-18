CREATE TABLE IF NOT EXISTS payroll_employee_configs (
  employee_id INTEGER PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  monthly_gross INTEGER NOT NULL DEFAULT 0 CHECK (monthly_gross >= 0),
  basic_amount INTEGER NOT NULL DEFAULT 0 CHECK (basic_amount >= 0),
  hra_amount INTEGER NOT NULL DEFAULT 0 CHECK (hra_amount >= 0),
  special_amount INTEGER NOT NULL DEFAULT 0 CHECK (special_amount >= 0),
  pf_enabled INTEGER NOT NULL DEFAULT 0,
  pt_enabled INTEGER NOT NULL DEFAULT 0,
  tds_percent REAL NOT NULL DEFAULT 0 CHECK (tds_percent >= 0 AND tds_percent <= 50),
  notes TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS payroll_period_adjustments (
  id INTEGER PRIMARY KEY,
  period TEXT NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  bonus_amount INTEGER NOT NULL DEFAULT 0 CHECK (bonus_amount >= 0),
  other_deduction INTEGER NOT NULL DEFAULT 0 CHECK (other_deduction >= 0),
  note TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(period, employee_id)
);

ALTER TABLE team_tasks ADD COLUMN tl_reaction TEXT CHECK (tl_reaction IS NULL OR tl_reaction IN ('outstanding', 'great', 'good', 'needs_work'));
ALTER TABLE team_tasks ADD COLUMN tl_points INTEGER CHECK (tl_points IS NULL OR (tl_points BETWEEN 0 AND 10));
ALTER TABLE team_tasks ADD COLUMN tl_review_note TEXT;
ALTER TABLE team_tasks ADD COLUMN tl_reviewed_by INTEGER REFERENCES users(id);
ALTER TABLE team_tasks ADD COLUMN tl_reviewed_at TEXT;
ALTER TABLE team_tasks ADD COLUMN verified_score INTEGER CHECK (verified_score IS NULL OR (verified_score BETWEEN 0 AND 100));
ALTER TABLE team_tasks ADD COLUMN verified_by INTEGER REFERENCES users(id);
ALTER TABLE team_tasks ADD COLUMN verified_at TEXT;

ALTER TABLE daily_work_reports ADD COLUMN tl_reaction TEXT CHECK (tl_reaction IS NULL OR tl_reaction IN ('outstanding', 'great', 'good', 'needs_work'));
ALTER TABLE daily_work_reports ADD COLUMN tl_points INTEGER CHECK (tl_points IS NULL OR (tl_points BETWEEN 0 AND 10));
ALTER TABLE daily_work_reports ADD COLUMN tl_review_note TEXT;
ALTER TABLE daily_work_reports ADD COLUMN verified_score INTEGER CHECK (verified_score IS NULL OR (verified_score BETWEEN 0 AND 100));
ALTER TABLE daily_work_reports ADD COLUMN verified_by INTEGER REFERENCES users(id);
ALTER TABLE daily_work_reports ADD COLUMN verified_at TEXT;
