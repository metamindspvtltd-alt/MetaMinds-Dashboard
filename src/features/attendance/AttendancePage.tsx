import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileText,
  HeartPulse,
  LayoutGrid,
  LogOut,
  Palmtree,
  Search,
  ShieldCheck,
  Table2,
} from "lucide-react";
import type { Attendance, Leave, NotifyFn, User } from "../../types";
import { api, durationLabel, formatDate, formatTime, shortEmployeeId } from "../../services/api";
import { CustomMonthPicker } from "../../components/ui/CustomMonthPicker";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { classifyIndianCalendarDay } from "../../utils/indianCalendar";
import { StatCard } from "../dashboard/StatCard";
import { EmployeeAttendanceDetail } from "../employees/EmployeeAttendanceDetail";
import { DailyWorkReportsView } from "./DailyWorkReportsView";

export interface AttendancePageProps {
  user: User;
  notify: NotifyFn;
}

type DirectoryEmployee = {
  id: number;
  employeeId: string;
  name: string;
  position?: string | null;
  department?: string | null;
  photoUrl?: string | null;
  restrictedAt?: string | null;
  archivedAt?: string | null;
};

type HolidayRow = {
  id: number;
  holidayDate: string;
  name: string;
  kind?: string;
};

type TimelineFilter = "all" | "complete" | "in_progress" | "partial" | "leave" | "exception";

const VISIBLE_DAYS = 16;

function getMonthDays(monthStr: string, holidayMap: Map<string, string>) {
  const [yStr, mStr] = monthStr.split("-");
  const year = Number(yStr);
  const monthIndex = Number(mStr) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return [];
  }
  const totalDays = new Date(year, monthIndex + 1, 0).getDate();
  return Array.from({ length: totalDays }, (_, idx) => {
    const d = idx + 1;
    const iso = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return { date: iso, ...classifyIndianCalendarDay(iso, holidayMap) };
  });
}

function formatLeaveLabel(leaveType?: string): string {
  if (!leaveType) return "Paid Leave";
  const lower = leaveType.toLowerCase();
  if (lower.includes("annual")) return "Vacation";
  if (lower.includes("casual")) return "Paid Leave";
  if (lower.includes("sick")) return "Sick Leave";
  if (lower.includes("unpaid")) return "Unpaid Leave";
  return leaveType
    .split(" ")
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : ""))
    .join(" ");
}

function leaveTone(leave: Leave): { cls: string; kind: "sick" | "vacation" | "paid" } {
  const type = (leave.leaveType || "").toLowerCase();
  if (leave.status === "pending") {
    return { cls: "pa-bar-pending", kind: type.includes("sick") ? "sick" : "paid" };
  }
  if (type.includes("sick")) return { cls: "pa-bar-pending", kind: "sick" };
  if (type.includes("annual") || type.includes("vacation")) return { cls: "pa-bar-green", kind: "vacation" };
  return { cls: "pa-bar-purple", kind: "paid" };
}

function formatShortWindowDate(iso?: string): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function AttendancePage({ user, notify }: AttendancePageProps) {
  const [activeTab, setActiveTab] = useState<"attendance" | "reports">("attendance");
  const [viewMode, setViewMode] = useState<"board" | "table">("board");
  const [rows, setRows] = useState<Attendance[]>([]);
  const [employees, setEmployees] = useState<DirectoryEmployee[]>([]);
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [holidays, setHolidays] = useState<HolidayRow[]>([]);
  const [month, setMonth] = useState("");
  const [todayDate, setTodayDate] = useState("");
  const [startOffset, setStartOffset] = useState<number | null>(null);
  const [expectedMinutes, setExpectedMinutes] = useState<number | null>(null);
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TimelineFilter>("all");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const policy = await api<{ expectedWorkingMinutes: number | null; timezone: string; today: string }>(
        "/api/policy"
      );
      const selectedMonth = month || policy.today.slice(0, 7);
      if (!month) setMonth(selectedMonth);
      setTodayDate(policy.today);

      const [records, empList, leaveList, holidayList] = await Promise.all([
        api<Attendance[]>(`/api/attendance?month=${selectedMonth}`),
        user.role !== "employee"
          ? api<DirectoryEmployee[]>("/api/employees").catch(() => [])
          : Promise.resolve([]),
        api<Leave[]>("/api/leave").catch(() => []),
        api<HolidayRow[]>("/api/company-holidays").catch(() => []),
      ]);

      setRows(records);
      setEmployees(empList.filter((employee) => !employee.restrictedAt && !employee.archivedAt));
      setLeaves(leaveList);
      setHolidays(holidayList);
      setExpectedMinutes(policy.expectedWorkingMinutes);
      setTimezone(policy.timezone);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load attendance.", "error");
    } finally {
      setLoading(false);
    }
  }, [month, notify, user.role]);

  useEffect(() => {
    void load();
  }, [load]);

  const holidayMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of holidays) map.set(h.holidayDate, h.name);
    return map;
  }, [holidays]);

  const totalMinutes = rows.reduce((sum, row) => sum + (row.workedMinutes ?? 0), 0);
  const expectedLabel = expectedMinutes ? `${(expectedMinutes / 60).toLocaleString("en-IN")}h` : "Not configured";
  const monthDays = useMemo(() => getMonthDays(month, holidayMap), [holidayMap, month]);

  const maxStartOffset = Math.max(0, monthDays.length - VISIBLE_DAYS);

  const effectiveStart = useMemo(() => {
    if (startOffset !== null) {
      return Math.max(0, Math.min(maxStartOffset, startOffset));
    }
    const todayIdx = monthDays.findIndex((d) => d.date === todayDate);
    if (todayIdx !== -1) {
      return Math.max(0, Math.min(maxStartOffset, todayIdx - Math.floor(VISIBLE_DAYS / 2)));
    }
    return 0;
  }, [maxStartOffset, monthDays, startOffset, todayDate]);

  const visibleDays = useMemo(
    () => monthDays.slice(effectiveStart, effectiveStart + VISIBLE_DAYS),
    [effectiveStart, monthDays],
  );

  const windowStartDate = visibleDays[0]?.date ?? "";
  const windowEndDate = visibleDays[visibleDays.length - 1]?.date ?? "";
  const todayIdx = visibleDays.findIndex((d) => d.date === todayDate);

  function handleMonthChange(nextMonth: string) {
    setStartOffset(null);
    setMonth(nextMonth);
  }

  function stepDay(delta: number) {
    setStartOffset(Math.max(0, Math.min(maxStartOffset, effectiveStart + delta)));
  }

  const boardPeople = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        employeeRowId?: number;
        name: string;
        employeeId: string;
        subtitle: string;
        photoUrl?: string | null;
        attendanceByDate: Map<string, Attendance>;
        leaves: Leave[];
      }
    >();

    if (user.role === "employee") {
      const key = user.employeeId || String(user.id);
      map.set(key, {
        key,
        name: user.name,
        employeeId: user.employeeId || "Self",
        subtitle: user.position || user.department || "Employee",
        photoUrl: user.photoUrl,
        attendanceByDate: new Map(),
        leaves: [],
      });
    } else {
      for (const emp of employees) {
        const key = emp.employeeId || String(emp.id);
        map.set(key, {
          key,
          employeeRowId: emp.id,
          name: emp.name,
          employeeId: emp.employeeId,
          subtitle: emp.position || emp.department || emp.employeeId,
          photoUrl: emp.photoUrl,
          attendanceByDate: new Map(),
          leaves: [],
        });
      }
    }

    for (const row of rows) {
      const key = row.employeeId || (user.role === "employee" ? user.employeeId || String(user.id) : row.name || "unknown");
      if (!map.has(key)) {
        map.set(key, {
          key,
          employeeRowId: row.employeeRowId,
          name: row.name || user.name,
          employeeId: row.employeeId || user.employeeId || "",
          subtitle: row.position || row.email || row.employeeId || "Employee",
          photoUrl: row.photoUrl,
          attendanceByDate: new Map(),
          leaves: [],
        });
      }
      const person = map.get(key)!;
      if (!person.employeeRowId && row.employeeRowId) person.employeeRowId = row.employeeRowId;
      if (!person.photoUrl && row.photoUrl) person.photoUrl = row.photoUrl;
      person.attendanceByDate.set(row.date, row);
    }

    for (const lv of leaves) {
      if (lv.status === "rejected" || lv.status === "cancelled") continue;
      const key = lv.employeeId || (user.role === "employee" ? user.employeeId || String(user.id) : "");
      if (key && map.has(key)) {
        map.get(key)!.leaves.push(lv);
      }
    }

    const q = searchQuery.trim().toLowerCase();
    return Array.from(map.values()).filter((person) => {
      if (q && !person.name.toLowerCase().includes(q) && !person.employeeId.toLowerCase().includes(q) && !person.subtitle.toLowerCase().includes(q)) {
        return false;
      }
      if (statusFilter === "all") return true;
      if (statusFilter === "leave") return person.leaves.length > 0;
      const records = Array.from(person.attendanceByDate.values());
      if (statusFilter === "in_progress") return records.some((r) => r.workedMinutes === null);
      if (statusFilter === "exception") return records.some((r) => Boolean(r.exceptionStatus));
      if (statusFilter === "complete") {
        return records.some((r) => expectedMinutes && r.workedMinutes !== null && r.workedMinutes >= expectedMinutes);
      }
      if (statusFilter === "partial") {
        return records.some((r) => expectedMinutes && r.workedMinutes !== null && r.workedMinutes < expectedMinutes);
      }
      return true;
    });
  }, [employees, expectedMinutes, leaves, rows, searchQuery, statusFilter, user]);

  const filteredTableRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (q && !(row.name || "").toLowerCase().includes(q) && !(row.employeeId || "").toLowerCase().includes(q)) {
        return false;
      }
      if (statusFilter === "all") return true;
      if (statusFilter === "in_progress") return row.workedMinutes === null;
      if (statusFilter === "exception") return Boolean(row.exceptionStatus);
      if (statusFilter === "complete") return Boolean(expectedMinutes && row.workedMinutes !== null && row.workedMinutes >= expectedMinutes);
      if (statusFilter === "partial") return Boolean(expectedMinutes && row.workedMinutes !== null && row.workedMinutes < expectedMinutes);
      return true;
    });
  }, [expectedMinutes, rows, searchQuery, statusFilter]);

  return (
    <div className="page-content">
      <PageHeader
        title="Attendance & Reporting"
        subtitle="Server-recorded work hours, daily work reports, and attendance exceptions."
        action={
          activeTab === "attendance" ? (
            <CustomMonthPicker value={month} onChange={handleMonthChange} />
          ) : undefined
        }
      />

      <div className="tab-pill-group" role="tablist" aria-label="Attendance sections" style={{ marginBottom: "20px" }}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "attendance"}
          className={`tab-pill-btn ${activeTab === "attendance" ? "tab-pill-active" : ""}`}
          onClick={() => setActiveTab("attendance")}
        >
          <Clock3 size={16} /> Attendance Board
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "reports"}
          className={`tab-pill-btn ${activeTab === "reports" ? "tab-pill-active" : ""}`}
          onClick={() => setActiveTab("reports")}
        >
          <FileText size={16} /> Daily Work Reports
        </button>
      </div>

      {activeTab === "reports" ? (
        <DailyWorkReportsView user={user} notify={notify} timezone={timezone} />
      ) : (
        <>
          <div className="stats-grid stats-three">
            <StatCard
              label="Recorded days"
              value={rows.length}
              detail="For selected month"
              icon={<CalendarDays size={20} />}
              tone="tone-blue"
            />
            <StatCard
              label="Recorded hours"
              value={`${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`}
              detail="Checked-out days only"
              icon={<Clock3 size={20} />}
              tone="tone-green"
            />
            <StatCard
              label="Expected hours"
              value={expectedLabel}
              detail={expectedMinutes ? "Flexible check-in · 8 active work hours" : "Confirm attendance policy"}
              icon={<CircleHelp size={20} />}
              tone="tone-amber"
            />
          </div>

          <section className="panel pa-board-panel">
            <div className="pa-board-header">
              <div className="att-board-heading">
                <h2>Attendance &amp; Planned Absences</h2>
                <span className="att-count-badge">{boardPeople.length} {boardPeople.length === 1 ? "person" : "people"}</span>
              </div>
              <div className="pa-board-actions">
                {viewMode === "board" && visibleDays.length > 0 && (
                  <div className="pa-date-chip" title="Step day by day">
                    <button
                      type="button"
                      className="pa-date-arrow"
                      disabled={effectiveStart <= 0}
                      onClick={() => stepDay(-1)}
                      aria-label="Previous day"
                      title="Previous day"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <span className="att-range-label">
                      <CalendarDays size={14} />
                      {formatShortWindowDate(windowStartDate)} – {formatShortWindowDate(windowEndDate)}
                    </span>
                    <button
                      type="button"
                      className="pa-date-arrow"
                      disabled={effectiveStart >= maxStartOffset}
                      onClick={() => stepDay(1)}
                      aria-label="Next day"
                      title="Next day"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
                <label className="att-search-pill">
                  <Search size={14} />
                  <input
                    type="search"
                    placeholder="Search employee..."
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </label>
                <CustomSelect
                  className="att-status-select pa-status-select"
                  searchable={false}
                  ariaLabel="Filter attendance status"
                  value={statusFilter}
                  onChange={(next) => setStatusFilter(next as TimelineFilter)}
                  options={[
                    { value: "all", label: "All statuses" },
                    { value: "complete", label: "Complete" },
                    { value: "in_progress", label: "In progress" },
                    { value: "partial", label: "Partial" },
                    { value: "leave", label: "On leave" },
                    { value: "exception", label: "Exceptions" },
                  ]}
                />
                <button
                  type="button"
                  className="pa-pill-btn"
                  onClick={() => setViewMode((prev) => (prev === "board" ? "table" : "board"))}
                >
                  {viewMode === "board" ? (
                    <>
                      <Table2 size={14} /> Table view
                    </>
                  ) : (
                    <>
                      <LayoutGrid size={14} /> Timeline view
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="legend-row" style={{ marginBottom: "16px" }}>
              <span><i className="legend-dot dot-green" />Complete / Vacation</span>
              <span><i className="legend-dot dot-blue" />In progress / Partial</span>
              <span><i className="legend-dot dot-purple" />Paid / Casual leave</span>
              <span><i className="legend-dot dot-amber" />Pending / Exception</span>
              <span><i className="legend-dot dot-gray" />Sunday, 2nd Sat &amp; Public holiday</span>
            </div>

            {loading ? (
              <LoadingState />
            ) : viewMode === "board" ? (
              boardPeople.length && visibleDays.length ? (
                <div className="att-pa-vertical-scroll">
                  <div
                    className="pa-grid att-pa-grid"
                    style={{
                      gridTemplateColumns: `205px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                    }}
                  >
                    <div className="pa-header-corner att-pa-sticky-head" style={{ gridColumn: 1, gridRow: 1 }}>
                      Employees
                    </div>
                    {visibleDays.map((day, idx) => {
                      const isToday = day.date === todayDate;
                      return (
                        <div
                          key={day.date}
                          className={`pa-day-head att-pa-sticky-head ${isToday ? "is-today" : ""} ${day.isOff ? "is-off" : ""}`}
                          style={{ gridColumn: idx + 2, gridRow: 1 }}
                          title={day.holidayName || undefined}
                        >
                          <span>{day.weekday}</span>
                          <strong>{day.dayNum}</strong>
                        </div>
                      );
                    })}

                    {todayIdx !== -1 && (
                      <div
                        className="pa-today-guide"
                        aria-hidden="true"
                        style={{
                          gridColumn: todayIdx + 2,
                          gridRow: `2 / ${boardPeople.length + 2}`,
                        }}
                      />
                    )}

                    {boardPeople.map((person, rowIdx) => {
                      const gridRow = rowIdx + 2;
                      const visibleLeaves = person.leaves.filter(
                        (lv) => lv.endDate >= windowStartDate && lv.startDate <= windowEndDate
                      );
                      return (
                        <Fragment key={person.key}>
                          <button
                            type="button"
                            className={`pa-emp-card ${person.employeeRowId && user.role !== "employee" ? "is-clickable" : ""}`}
                            style={{ gridColumn: 1, gridRow, textAlign: "left" }}
                            disabled={!person.employeeRowId || user.role === "employee"}
                            onClick={() => person.employeeRowId && setSelectedEmployeeId(person.employeeRowId)}
                          >
                            <UserAvatar
                              user={{ name: person.name, photoUrl: person.photoUrl }}
                              className="pa-emp-avatar"
                            />
                            <div className="pa-emp-copy">
                              <strong className="emp-name-with-id">
                                <span>{person.name}</span>
                                {person.employeeId && person.employeeId !== "Self" && (
                                  <span className="emp-short-id">{shortEmployeeId(person.employeeId)}</span>
                                )}
                              </strong>
                              <small>{person.subtitle}</small>
                            </div>
                          </button>

                          {visibleDays.map((day, dayIdx) => {
                            const record = person.attendanceByDate.get(day.date);
                            const coveredByLeave = visibleLeaves.some(
                              (lv) => day.date >= lv.startDate && day.date <= lv.endDate
                            );
                            const pct =
                              record && expectedMinutes && record.workedMinutes !== null
                                ? Math.min(100, Math.round((record.workedMinutes / expectedMinutes) * 100))
                                : null;

                            let pillClass = "";
                            let pillLabel = "";
                            let pillSub = "";
                            let tooltip = day.holidayName
                              ? `${person.name} · ${formatDate(day.date)} · ${day.holidayName}`
                              : `${person.name} · ${formatDate(day.date)}`;

                            if (record && !coveredByLeave) {
                              if (record.exceptionStatus) {
                                pillClass = "att-day-pill is-amber";
                                pillLabel = "Review";
                              } else if (record.workedMinutes === null) {
                                pillClass = "att-day-pill is-live";
                                pillLabel = "Active";
                                pillSub = formatTime(record.checkIn, timezone);
                              } else if (pct !== null && pct >= 100) {
                                pillClass = "att-day-pill is-green";
                                pillLabel = durationLabel(record.workedMinutes);
                              } else {
                                pillClass = "att-day-pill is-sky";
                                pillLabel = durationLabel(record.workedMinutes);
                              }
                              tooltip = `${person.name} · ${formatDate(day.date)}\nCheck-in: ${formatTime(record.checkIn, timezone)} | Check-out: ${formatTime(record.checkOut, timezone)} | Hours: ${durationLabel(record.workedMinutes)}`;
                            }

                            return (
                              <div
                                key={`${person.key}-${day.date}`}
                                className={`pa-cell att-pa-cell ${day.isOff ? "is-off" : ""}`}
                                style={{ gridColumn: dayIdx + 2, gridRow }}
                                title={tooltip}
                              >
                                {pillClass && (
                                  <div className={pillClass}>
                                    {pillClass.includes("is-green") ? (
                                      <CheckCircle2 size={11} />
                                    ) : (
                                      <Clock3 size={11} />
                                    )}
                                    <span>{pillLabel}</span>
                                    {pillSub && <small>{pillSub}</small>}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {visibleLeaves.map((lv) => {
                            const clampedStart = lv.startDate < windowStartDate ? windowStartDate : lv.startDate;
                            const clampedEnd = lv.endDate > windowEndDate ? windowEndDate : lv.endDate;
                            const startIdx = visibleDays.findIndex((d) => d.date === clampedStart);
                            const endIdx = visibleDays.findIndex((d) => d.date === clampedEnd);
                            if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return null;

                            const spanDays = endIdx - startIdx + 1;
                            const tone = leaveTone(lv);
                            const label = formatLeaveLabel(lv.leaveType);
                            const statusLabel = lv.status[0].toUpperCase() + lv.status.slice(1);

                            return (
                              <div
                                key={`lv-${person.key}-${lv.id}`}
                                className={`pa-leave-bar ${tone.cls} ${spanDays === 1 ? "is-single-day" : ""} ${spanDays === 2 ? "is-two-day" : ""}`}
                                style={{
                                  gridColumn: `${startIdx + 2} / ${endIdx + 3}`,
                                  gridRow,
                                }}
                                title={`${person.name} · ${label} (${statusLabel}) · ${formatDate(lv.startDate)} – ${formatDate(lv.endDate)}`}
                              >
                                <span className="pa-bar-icon">
                                  {tone.kind === "sick" ? (
                                    <HeartPulse size={15} />
                                  ) : tone.kind === "vacation" ? (
                                    <Palmtree size={15} />
                                  ) : (
                                    <LogOut size={15} />
                                  )}
                                </span>
                                {spanDays >= 2 && <span className="pa-bar-title">{label}</span>}
                                {spanDays >= 3 && (
                                  <span className="pa-bar-status">
                                    <i className={`pa-status-dot is-${lv.status}`} />
                                    {statusLabel}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </Fragment>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="No attendance records"
                  detail="Check-in records and planned leaves will appear on the timeline board for this month."
                  icon={<Clock3 size={22} />}
                />
              )
            ) : filteredTableRows.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {user.role !== "employee" && <th>Employee</th>}
                      <th>Date</th>
                      <th>Check in</th>
                      <th>Check out</th>
                      <th>Hours</th>
                      <th>Completion</th>
                      <th>Exception</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTableRows.map((row, index) => {
                      const percentage =
                        expectedMinutes && row.workedMinutes !== null
                          ? Math.min(100, Math.round((row.workedMinutes / expectedMinutes) * 100))
                          : null;
                      const status = percentage === null ? null : percentage >= 100 ? "complete" : "partial";
                      const clickableEmployeeId = user.role !== "employee" && row.employeeRowId ? row.employeeRowId : null;
                      return (
                        <tr
                          key={`${row.date}-${index}`}
                          className={clickableEmployeeId ? "table-row-interactive" : undefined}
                          onClick={() => clickableEmployeeId && setSelectedEmployeeId(clickableEmployeeId)}
                        >
                          {user.role !== "employee" && (
                            <td>
                              {clickableEmployeeId ? (
                                <button
                                  type="button"
                                  className="table-person"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSelectedEmployeeId(clickableEmployeeId);
                                  }}
                                >
                                  <UserAvatar
                                    user={{ name: row.name || "Employee", photoUrl: row.photoUrl }}
                                    className="table-avatar"
                                  />
                                  <div>
                                    <div className="emp-name-with-id">
                                      <strong>{row.name}</strong>
                                      {row.employeeId && <span className="emp-short-id">{shortEmployeeId(row.employeeId)}</span>}
                                    </div>
                                    <small className="table-sub">{row.position || "Employee"}</small>
                                  </div>
                                </button>
                              ) : (
                                <div className="employee-cell-with-avatar">
                                  <UserAvatar
                                    user={{ name: row.name || "Employee", photoUrl: row.photoUrl }}
                                    className="table-avatar"
                                  />
                                  <div>
                                    <div className="emp-name-with-id">
                                      <strong>{row.name}</strong>
                                      {row.employeeId && <span className="emp-short-id">{shortEmployeeId(row.employeeId)}</span>}
                                    </div>
                                    <small className="table-sub">{row.position || "Employee"}</small>
                                  </div>
                                </div>
                              )}
                            </td>
                          )}
                          <td>{formatDate(row.date)}</td>
                          <td>{formatTime(row.checkIn, timezone)}</td>
                          <td>{formatTime(row.checkOut, timezone)}</td>
                          <td>{durationLabel(row.workedMinutes)}</td>
                          <td>
                            {row.workedMinutes === null ? (
                              <span className="muted-cell">In progress</span>
                            ) : status ? (
                              <div className="completion-cell">
                                <StatusPill status={status} />
                                <small>
                                  {percentage}% · {durationLabel(row.workedMinutes)}
                                </small>
                                {expectedMinutes && row.workedMinutes > expectedMinutes && (
                                  <small className="overtime-note">
                                    Overtime +{durationLabel(row.workedMinutes - expectedMinutes)}
                                  </small>
                                )}
                              </div>
                            ) : (
                              <span className="muted-cell">Policy not configured</span>
                            )}
                          </td>
                          <td>{row.exceptionStatus ? <StatusPill status={row.exceptionStatus} /> : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No attendance records"
                detail="Check-in records will be shown for this month. Company holidays and weekly offs are not marked absent."
                icon={<Clock3 size={22} />}
              />
            )}
          </section>
        </>
      )}
      <div className="notice notice-info">
        <ShieldCheck size={17} />
        <span>
          Work duration is calculated by the server. Approved breaks and overtime still require confirmed company
          policy. Overtime is not included in the displayed completion percentage.
        </span>
      </div>
      {selectedEmployeeId && (
        <EmployeeAttendanceDetail
          employeeId={selectedEmployeeId}
          notify={notify}
          onClose={() => setSelectedEmployeeId(null)}
          onEmployeeChange={setSelectedEmployeeId}
        />
      )}
    </div>
  );
}
