ALTER TABLE employees ADD COLUMN first_name TEXT;
ALTER TABLE employees ADD COLUMN last_name TEXT;
ALTER TABLE employees ADD COLUMN phone TEXT;
ALTER TABLE employees ADD COLUMN discussed_salary TEXT;

UPDATE employees
SET
  first_name = COALESCE(
    (SELECT a.first_name FROM employee_applications a JOIN users u ON u.email = a.email COLLATE NOCASE WHERE u.id = employees.user_id ORDER BY a.id DESC LIMIT 1),
    CASE WHEN instr(trim(full_name), ' ') > 0 THEN substr(trim(full_name), 1, instr(trim(full_name), ' ') - 1) ELSE trim(full_name) END
  ),
  last_name = COALESCE(
    (SELECT a.last_name FROM employee_applications a JOIN users u ON u.email = a.email COLLATE NOCASE WHERE u.id = employees.user_id ORDER BY a.id DESC LIMIT 1),
    CASE WHEN instr(trim(full_name), ' ') > 0 THEN trim(substr(trim(full_name), instr(trim(full_name), ' ') + 1)) ELSE '' END
  ),
  phone = (SELECT a.phone FROM employee_applications a JOIN users u ON u.email = a.email COLLATE NOCASE WHERE u.id = employees.user_id ORDER BY a.id DESC LIMIT 1),
  discussed_salary = (SELECT a.discussed_salary FROM employee_applications a JOIN users u ON u.email = a.email COLLATE NOCASE WHERE u.id = employees.user_id ORDER BY a.id DESC LIMIT 1)
WHERE first_name IS NULL;