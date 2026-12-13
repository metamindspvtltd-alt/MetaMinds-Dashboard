ALTER TABLE notifications ADD COLUMN actor_employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE notifications ADD COLUMN metadata_json TEXT;
