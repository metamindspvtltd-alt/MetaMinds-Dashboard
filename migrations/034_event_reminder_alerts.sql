CREATE TABLE IF NOT EXISTS event_reminder_alerts (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES company_events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reminder_type TEXT NOT NULL DEFAULT '5m_before',
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(event_id, user_id, reminder_type)
);

CREATE INDEX IF NOT EXISTS idx_event_reminder_alerts_event ON event_reminder_alerts(event_id);
CREATE INDEX IF NOT EXISTS idx_company_events_date ON company_events(event_date, start_time);
