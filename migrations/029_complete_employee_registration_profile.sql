ALTER TABLE employee_applications ADD COLUMN work_mode TEXT NOT NULL DEFAULT 'hybrid';
ALTER TABLE employees ADD COLUMN education TEXT NOT NULL DEFAULT '';
ALTER TABLE employees ADD COLUMN work_mode TEXT NOT NULL DEFAULT 'hybrid';

-- Backfill already-approved employee profiles from their original application.
UPDATE employees
SET education = COALESCE((SELECT a.education FROM employee_applications a
  JOIN users u ON u.email = a.email COLLATE NOCASE
  WHERE u.id = employees.user_id ORDER BY a.id DESC LIMIT 1), ''),
    work_mode = COALESCE((SELECT a.work_mode FROM employee_applications a
  JOIN users u ON u.email = a.email COLLATE NOCASE
  WHERE u.id = employees.user_id ORDER BY a.id DESC LIMIT 1), 'hybrid');
