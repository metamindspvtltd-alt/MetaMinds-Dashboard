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
// session boundaries to avoid counting a break beyond manual checkout.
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

// This only services overdue reports from historical automatic check-outs.
// Attendance sessions are no longer closed by a background worker.
export function runAttendanceAutomation({
  db, withTransaction, notifyUser, queueEmail, now = new Date(),
}) {
  const policy = db.prepare("SELECT activated_at FROM attendance_automation_policy WHERE id = 1").get();
  if (!policy) return { standard: 0, closed: 0, overdue: 0 };
  const nowDate = new Date(now);
  if (!Number.isFinite(nowDate.valueOf())) throw new Error("Automation clock is invalid.");
  const nowIso = nowDate.toISOString();
  const result = { standard: 0, closed: 0, overdue: 0 };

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
