CREATE TABLE IF NOT EXISTS team_projects (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 140),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing', 'completed')),
  due_date TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_team_projects_status ON team_projects(status, due_date);
CREATE INDEX IF NOT EXISTS idx_team_projects_team ON team_projects(team_id, status);

ALTER TABLE team_tasks ADD COLUMN project_id INTEGER REFERENCES team_projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_team_tasks_project ON team_tasks(project_id, status);

ALTER TABLE attendance_records ADD COLUMN work_completion_level INTEGER CHECK (work_completion_level IS NULL OR (work_completion_level BETWEEN 0 AND 100));
ALTER TABLE daily_work_reports ADD COLUMN work_completion_level INTEGER CHECK (work_completion_level IS NULL OR (work_completion_level BETWEEN 0 AND 100));
ALTER TABLE daily_work_reports ADD COLUMN assigned_task_id INTEGER REFERENCES team_tasks(id) ON DELETE SET NULL;

