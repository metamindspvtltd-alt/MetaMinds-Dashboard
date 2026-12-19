CREATE TABLE IF NOT EXISTS team_assignments (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  assignment_role TEXT NOT NULL CHECK (assignment_role IN ('lead', 'member')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  assigned_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (start_date <= end_date)
);

INSERT INTO team_assignments(team_id, employee_id, assignment_role, start_date, end_date)
SELECT tm.team_id, tm.employee_id,
       CASE WHEN u.role = 'team_lead' THEN 'lead' ELSE 'member' END,
       COALESCE(substr(e.created_at, 1, 10), strftime('%Y-%m-%d', 'now')),
       '9999-12-31'
FROM team_members tm
JOIN employees e ON e.id = tm.employee_id
JOIN users u ON u.id = e.user_id;

CREATE INDEX IF NOT EXISTS team_assignments_employee_period
  ON team_assignments(employee_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS team_assignments_team_period_role
  ON team_assignments(team_id, assignment_role, start_date, end_date);

CREATE TABLE IF NOT EXISTS team_lead_coverage (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  coverage_date TEXT NOT NULL,
  assigned_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(team_id, coverage_date)
);

ALTER TABLE team_tasks ADD COLUMN admin_points INTEGER CHECK (admin_points IS NULL OR admin_points BETWEEN 0 AND 10);
ALTER TABLE team_tasks ADD COLUMN admin_review_note TEXT;
ALTER TABLE team_tasks ADD COLUMN admin_reviewed_by INTEGER REFERENCES users(id);
ALTER TABLE team_tasks ADD COLUMN admin_reviewed_at TEXT;
