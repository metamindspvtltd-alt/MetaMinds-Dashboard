ALTER TABLE team_tasks ADD COLUMN employee_submitted_at TEXT;
ALTER TABLE team_tasks ADD COLUMN admin_reaction TEXT CHECK (admin_reaction IS NULL OR admin_reaction IN ('outstanding', 'great', 'good', 'needs_work'));
