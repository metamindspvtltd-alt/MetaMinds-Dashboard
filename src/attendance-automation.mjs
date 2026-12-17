import { evaluateAttendanceDayPolicy, localDateTimeToUtc } from "./domain.mjs";

export const ATTENDANCE_TARGET_MINUTES = 480;
const MINUTE_MS = 60_000;

export function companyDateAt(instant, timezone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(instant));
}

export function nextWorkingDayDeadline(cutoff, timezone, holidays = new Map()) {
  const base = companyDateAt(cutoff, timezone);
  const cursor = new Date(`${base}T12:00:00.000Z`);
  for (let count = 0; count < 370; count += 1) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const date = cursor.toISOString().slice(0, 10);
    if (evaluateAttendanceDayPolicy(date, holidays).isWorkingDay) {
      return localDateTimeToUtc(date, "23:59", timezone).toISOString();
    }
  }
  throw new Error("No working day found for attendance report deadline.");
}

// The totals are always server-derived. Break intervals are clipped to the
// session boundaries to avoid counting a break beyond automatic checkout.
export function sessionDurations(db, record, until) {
  const start = Date.parse(record.check_in);
  const end = new Date(until).valueOf();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new Error("Invalid attendance timestamps.");
  }
  const breaks = db.prepare(
    "SELECT break_start, break_end FROM attendance_breaks WHERE attendance_record_id = ? ORDER BY break_start",
  ).all(record.id);
  let breakMs = 0;
  let lastEnd = start;
  for (const interval of breaks) {
    const from = Date.parse(interval.break_start);
    const to = interval.break_end ? Date.parse(interval.break_end) : end;
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    // Clamp and union overlapping intervals rather than double-count them.
    const clippedStart = Math.max(start, from, lastEnd);
    const clippedEnd = Math.min(end, to);
    if (clippedEnd > clippedStart) {
      breakMs += clippedEnd - clippedStart;
      lastEnd = clippedEnd;
    }
  }
  const elapsedMinutes = Math.floor((end - start) / MINUTE_MS);
  const breakMinutes = Math.min(elapsedMinutes, Math.floor(breakMs / MINUTE_MS));
  return {
    elapsedMinutes,
    breakMinutes,
    activeWorkMinutes: Math.max(0, elapsedMinutes - breakMinutes),
  };
}

function activeWorkCutoff(db, record, targetMinutes, until) {
  const start = Date.parse(record.check_in);
  const end = Date.parse(until);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new Error("Invalid attendance timestamps.");
  }
  let cursor = start;
  let remaining = targetMinutes * MINUTE_MS;
  const breaks = db.prepare(
    "SELECT break_start, break_end FROM attendance_breaks WHERE attendance_record_id = ? ORDER BY break_start",
  ).all(record.id);

  for (const interval of breaks) {
    const rawStart = Date.parse(interval.break_start);
    if (!Number.isFinite(rawStart) || rawStart > end) continue;
    const breakStart = Math.max(start, rawStart);
    if (breakStart > cursor) {
      const activeMs = breakStart - cursor;
      if (remaining <= activeMs) return new Date(cursor + remaining).toISOString();
      remaining -= activeMs;
    }

    const rawEnd = interval.break_end ? Date.parse(interval.break_end) : end;
    if (!Number.isFinite(rawEnd)) continue;
    cursor = Math.max(cursor, Math.min(end, rawEnd));
    if (!interval.break_end) return null;
  }

  if (end > cursor && remaining <= end - cursor) {
    return new Date(cursor + remaining).toISOString();
  }
  return null;
}

// Designed for an idempotent, restart-safe server-side minute worker.
// The caller supplies the existing transactional notification/email/audit helpers.
export function runAttendanceAutomation({
  db, withTransaction, notifyUser, queueEmail, audit,
  now = new Date(), timezone = "Asia/Kolkata", holidays = new Map(),
}) {
  const policy = db.prepare("SELECT activated_at FROM attendance_automation_policy WHERE id = 1").get();
  if (!policy) return { standard: 0, closed: 0, overdue: 0 };
  const nowDate = new Date(now);
  const nowMs = nowDate.valueOf();
  if (!Number.isFinite(nowMs)) throw new Error("Automation clock is invalid.");
  const nowIso = nowDate.toISOString();
  const result = { standard: 0, closed: 0, overdue: 0 };

  const openSessions = db.prepare(`
    SELECT a.id, a.employee_id, a.check_in, a.attendance_date,
           e.user_id, u.email
    FROM attendance_records a
    JOIN employees e ON e.id = a.employee_id
    JOIN users u ON u.id = e.user_id
    WHERE a.check_out IS NULL AND a.check_in >= ?
    ORDER BY a.check_in
  `).all(policy.activated_at);

  for (const session of openSessions) {
    const started = Date.parse(session.check_in);
    if (!Number.isFinite(started) || started > nowMs) continue;
    const cutoffIso = activeWorkCutoff(db, session, ATTENDANCE_TARGET_MINUTES, nowIso);

    if (cutoffIso) {
      withTransaction(() => {
        const current = db.prepare("SELECT * FROM attendance_records WHERE id = ? AND check_out IS NULL").get(session.id);
        if (!current) return;
        db.prepare(`
          UPDATE attendance_breaks SET break_end = ?
          WHERE attendance_record_id = ? AND break_end IS NULL
        `).run(cutoffIso, session.id);
        const totals = sessionDurations(db, current, cutoffIso);
        const updated = db.prepare(`
          UPDATE attendance_records
          SET check_out = ?, worked_minutes = ?, break_minutes = ?,
              status = 'completed', checkout_reason = 'automatic_timeout',
              checkout_note = 'Automatically checked out after completing eight active work hours.'
          WHERE id = ? AND check_out IS NULL
        `).run(cutoffIso, totals.activeWorkMinutes, totals.breakMinutes, session.id);
        if (updated.changes !== 1) return;
        db.prepare(`INSERT INTO attendance_automation(attendance_record_id, standard_notified_at)
          VALUES (?, ?) ON CONFLICT(attendance_record_id) DO UPDATE SET
          standard_notified_at = COALESCE(standard_notified_at, excluded.standard_notified_at)`)
          .run(session.id, cutoffIso);
        const deadline = nextWorkingDayDeadline(cutoffIso, timezone, holidays);
        db.prepare(`
          INSERT INTO attendance_automation(attendance_record_id, auto_closed_at, report_due_at)
          VALUES (?, ?, ?)
          ON CONFLICT(attendance_record_id) DO UPDATE SET
            auto_closed_at = excluded.auto_closed_at, report_due_at = excluded.report_due_at
        `).run(session.id, cutoffIso, deadline);
        notifyUser(session.user_id, "attendance", "Eight-hour workday completed",
          "Your attendance was automatically checked out after eight active work hours. Please submit your daily work summary by the next working day.");
        queueEmail(session.email, "MetaMinds | Automatic check-out recorded",
          `Your attendance was automatically checked out after eight active work hours. Please sign in to submit your daily work report by ${deadline}. If your recorded work hours are incorrect, request an attendance correction.`);
        for (const manager of db.prepare("SELECT id FROM users WHERE role = 'ceo' AND active = 1").all()) {
          notifyUser(manager.id, "attendance", "Automatic check-out needs work report",
            `An employee session was automatically closed and its daily report is pending (attendance record ${session.id}).`);
        }
        audit(null, "attendance.automatically_checked_out", "attendance_record", session.id);
        result.closed += 1;
      });
      continue;
    }

  }

  const overdue = db.prepare(`
    SELECT a.attendance_record_id, e.user_id, u.email
    FROM attendance_automation a
    JOIN attendance_records r ON r.id = a.attendance_record_id
    JOIN employees e ON e.id = r.employee_id
    JOIN users u ON u.id = e.user_id
    WHERE a.auto_closed_at IS NOT NULL
      AND a.report_submitted_at IS NULL
      AND a.report_due_at < ?
      AND a.overdue_notified_at IS NULL
  `).all(nowIso);
  for (const row of overdue) {
    withTransaction(() => {
      const changed = db.prepare(`
        UPDATE attendance_automation SET overdue_notified_at = ?
        WHERE attendance_record_id = ? AND report_submitted_at IS NULL AND overdue_notified_at IS NULL
      `).run(nowIso, row.attendance_record_id);
      if (changed.changes !== 1) return;
      notifyUser(row.user_id, "attendance", "Daily work report overdue",
        "Your automatic check-out report is overdue. Please submit your work summary as soon as possible.");
      queueEmail(row.email, "MetaMinds | Daily work report overdue",
        "Your daily work report following automatic check-out is overdue. Please sign in and submit it.");
      result.overdue += 1;
    });
  }
  return result;
}
