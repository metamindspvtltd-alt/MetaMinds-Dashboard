ALTER TABLE employees
ADD COLUMN mobile_attendance_enabled INTEGER NOT NULL DEFAULT 0
CHECK (mobile_attendance_enabled IN (0, 1));
