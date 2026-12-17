import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  BriefcaseBusiness,
  CalendarDays,
  ClipboardList,
  Clock3,
  FileCheck2,
  ShieldCheck,
  Users,
} from "lucide-react";
/* Recharts bar trend removed from Team Lead Overview; AttendanceAnalyticsChart provides unified analytics.
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
*/
import type { Attendance, Dashboard, NotifyFn, Section, User } from "../../types";
import { api, durationLabel, formatDate, formatTime, shortEmployeeId } from "../../services/api";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { WorkHoursLollipopChart, type WorkHoursDateDetail, type WorkHoursItem } from "../../WorkHoursLollipopChart";
import { classifyIndianCalendarDay } from "../../utils/indianCalendar";
import { CheckOutModal } from "../attendance/CheckOutModal";
import { PendingAutoReport } from "../attendance/PendingAutoReport";
import type { CheckoutReason } from "../../types";
import { Coffee, Play } from "lucide-react";
import { AttendanceTable } from "../attendance/AttendanceTable";
import { OverviewHero } from "./OverviewHero";
import { StatCard } from "./StatCard";
import { AttendanceAnalyticsChart } from "./AttendanceAnalyticsChart";
import { PlannedAbsencesBoard } from "./PlannedAbsencesBoard";
import { FutureEventsCard } from "./FutureEventsCard";
import { EmployeeAttendanceDetail } from "../employees/EmployeeAttendanceDetail";

type AssignedWorkItem = {
  id: number;
  title: string;
  description: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: "assigned" | "in_progress" | "blocked" | "completed";
  dueDate: string;
  teamName: string;
  assignedByName?: string;
};

function AssignedWorkSummary({
  onNavigate,
  notify,
}: {
  onNavigate: (section: Section) => void;
  notify: NotifyFn;
}) {
  const [tasks, setTasks] = useState<AssignedWorkItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      setTasks(await api<AssignedWorkItem[]>("/api/tasks?scope=mine"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Assigned work could not be loaded.", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const activeTasks = tasks
    .filter((task) => task.status !== "completed")
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 4);

  return (
    <section className="panel employee-assigned-work">
      <div className="panel-heading">
        <div>
          <h2>Assigned work</h2>
          <p>Keep track of tasks assigned to you</p>
        </div>
        <button className="text-button" onClick={() => onNavigate("team_work")}>
          Open Team Work <ArrowUpRight size={14} />
        </button>
      </div>
      {loading ? (
        <LoadingState />
      ) : activeTasks.length ? (
        <div className="employee-assigned-work-list">
          {activeTasks.map((task) => (
            <button
              type="button"
              className="employee-assigned-work-item"
              key={task.id}
              onClick={() => onNavigate("team_work")}
            >
              <span className={`employee-assigned-work-icon priority-${task.priority}`}>
                <ClipboardList size={17} />
              </span>
              <span className="employee-assigned-work-copy">
                <strong>{task.title}</strong>
                <small>{task.teamName}{task.assignedByName ? ` · Assigned by ${task.assignedByName}` : ""}</small>
              </span>
              <span className="employee-assigned-work-meta">
                <StatusPill status={task.status} />
                <small>Due {formatDate(task.dueDate)}</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="employee-assigned-work-empty">
          <ClipboardList size={18} />
          <span>No active work is assigned to you right now.</span>
        </div>
      )}
    </section>
  );
}

export interface OverviewProps {
  user: User;
  notify: NotifyFn;
  onNavigate: (section: Section) => void;
}

function activePersonRole(person: NonNullable<Dashboard["activePeople"]>[number]) {
  if (person.employmentType === "intern") return { key: "intern", label: "Intern" };
  if (person.role === "team_lead") return { key: "team-lead", label: "Team Lead" };
  if (person.role === "hr") return { key: "hr", label: "HR" };
  if (person.role === "ceo") return { key: "ceo", label: "CEO" };
  return { key: "employee", label: "Employee" };
}

function statusClassFor(person: NonNullable<Dashboard["activePeople"]>[number]) {
  if (person.status.includes("sick")) return "status-sick";
  if (person.status.includes("casual")) return "status-casual";
  if (person.status.includes("personal")) return "status-personal";
  if (person.status.includes("unpaid")) return "status-unpaid";
  if (person.status.includes("annual")) return "status-annual";
  if (person.status === "active") return "status-active";
  if (person.status === "inactive") return "status-inactive";
  return "status-leave";
}

function ActiveProfile({
  person,
  onProfileClick,
}: {
  person: NonNullable<Dashboard["activePeople"]>[number];
  onProfileClick: (employeeId: number) => void;
}) {
  const role = activePersonRole(person);
  const breakMinutes = person.todayBreakMinutes ?? 0;
  const isLive = !person.todayCheckOut && Boolean(person.todayCheckIn);
  const liveElapsed = isLive && person.todayCheckIn
    ? Math.max(0, Math.round((Date.now() - Date.parse(person.todayCheckIn)) / 60000) - breakMinutes)
    : 0;
  const worked = person.todayWorkedMinutes ?? liveElapsed;
  const overtime = Math.max(0, worked - 480);
  const working = Math.max(0, worked - overtime);
  const shiftCanvas = 600; // 10:00 AM -> 8:00 PM (8h shift + up to 2h OT)
  const workingWidth = Math.min(100, (working / shiftCanvas) * 100);
  const breakWidth = Math.min(100 - workingWidth, (breakMinutes / shiftCanvas) * 100);
  const overtimeWidth = Math.min(100 - workingWidth - breakWidth, (overtime / shiftCanvas) * 100);
  const positionLabel = person.position || role.label;
  const shortId = shortEmployeeId(person.employeeId);

  return (
    <button
      type="button"
      className="people-status-profile people-status-profile-active"
      onClick={() => onProfileClick(person.id)}
      aria-label={`Open attendance details for ${person.name}`}
    >
      <div className="people-status-active-top">
        <span className="people-status-avatar">
          <UserAvatar user={{ name: person.name, photoUrl: person.photoUrl }} className="people-status-avatar-image" />
          <i className="status-dot-pulse status-active" />
        </span>
        <span className="people-status-copy">
          <strong className="emp-name-with-id">
            <span>{person.name}</span>
            {shortId && <span className="emp-short-id">{shortId}</span>}
          </strong>
          <small title={positionLabel}>{positionLabel}</small>
        </span>
        <span className="people-status-active-times">
          <span><small>Clock-in</small><strong>{formatTime(person.todayCheckIn)}</strong></span>
          <span><small>Clock-out</small><strong>{formatTime(person.todayCheckOut)}</strong></span>
          <span><small>Duration</small><strong>{person.todayWorkedMinutes !== null && person.todayWorkedMinutes !== undefined ? durationLabel(person.todayWorkedMinutes) : durationLabel(worked)}</strong></span>
        </span>
      </div>
      <span className="people-status-active-timeline" aria-label="Today's shift timeline (10 AM – 6 PM)">
        <span className="people-status-active-timeline-bar shift-canvas-track">
          <i className="shift-tick" style={{ left: "0%" }} />
          <i className="shift-tick" style={{ left: "40%" }} />
          <i className="shift-tick shift-tick-end" style={{ left: "80%" }} />
          {workingWidth > 0 && (
            <i
              className={isLive ? "timeline-working-live" : "timeline-working-indigo"}
              style={{ width: `${Math.max(2, workingWidth)}%` }}
            />
          )}
          {breakWidth > 0 && <i className="timeline-break-amber" style={{ width: `${breakWidth}%` }} />}
          {overtimeWidth > 0 && <i className="timeline-overtime-rose" style={{ width: `${overtimeWidth}%` }} />}
        </span>
        <span className="people-status-active-timeline-labels">
          <span><i className="timeline-working-indigo" />Working</span>
          <span><i className="timeline-break-amber" />Break</span>
          <span><i className="timeline-overtime-rose" />Overtime</span>
        </span>
      </span>
    </button>
  );
}

function PeopleStatusSection({
  people,
  onProfileClick,
}: {
  people: NonNullable<Dashboard["activePeople"]>;
  onProfileClick: (employeeId: number) => void;
}) {
  const active = people.filter((person) => person.status === "active");
  const onLeave = people.filter((person) => person.status !== "active" && person.status !== "inactive");
  const inactive = people.filter((person) => person.status === "inactive");
  const secondaryGroups = [
    { key: "leave", title: "On leave", detail: "Requested or approved for today", people: onLeave, dot: "status-leave" },
    { key: "inactive", title: "Inactive", detail: "No attendance today", people: inactive, dot: "status-inactive" },
  ].filter((group) => group.people.length > 0);
  const secondaryLayoutClass = secondaryGroups.length === 1
    ? "people-status-secondary-grid is-single"
    : "people-status-secondary-grid";

  const renderCompactGroup = (group: (typeof secondaryGroups)[number]) => (
    <div className={`people-status-group people-status-group-${group.key}`} key={group.key}>
      <div className="people-status-group-title">
        <span><i className={`status-dot-pulse ${group.dot}`} />{group.title}</span>
        <strong>{group.people.length}</strong>
      </div>
      <p>{group.detail}</p>
      <div className="people-status-profiles people-status-profiles-compact" role="list" aria-label={group.title}>
        {group.people.map((person) => {
          const role = activePersonRole(person);
          const statusClass = statusClassFor(person);
          return (
            <button
              type="button"
              role="listitem"
              className="people-status-profile"
              key={person.id}
              onClick={() => onProfileClick(person.id)}
              aria-label={`Open attendance details for ${person.name}`}
            >
              <span className="people-status-avatar">
                <UserAvatar user={{ name: person.name, photoUrl: person.photoUrl }} className="people-status-avatar-image" />
                <i className={`status-dot-pulse ${statusClass}`} />
              </span>
              <span className="people-status-copy">
                <strong title={person.name}>{person.name}</strong>
                <small title={`${role.label} · ${person.statusLabel}`}>{role.label} · {person.statusLabel}</small>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <section className="panel people-status-panel">
      <div className="panel-heading people-status-heading">
        <div>
          <p className="eyebrow">PEOPLE STATUS</p>
          <h2>People at a glance</h2>
          <p>Live account, attendance, and leave status. Select a profile to open full attendance.</p>
        </div>
        <div className="people-status-legend" aria-label="People status colour legend">
          <span><i className="status-dot-pulse status-active" />Active</span>
          <span><i className="status-dot-pulse status-inactive" />Inactive</span>
          <span><i className="status-dot-pulse status-leave" />Leave</span>
          <span><i className="status-dot-pulse status-sick" />Sick leave</span>
          <span><i className="status-dot-pulse status-casual" />Casual</span>
          <span><i className="status-dot-pulse status-personal" />Personal</span>
          <span><i className="status-dot-pulse status-annual" />Annual leave</span>
          <span><i className="status-dot-pulse status-unpaid" />Unpaid</span>
        </div>
      </div>
      <div className="people-status-grid">
        <div className="people-status-group people-status-active-group">
          <div className="people-status-group-title">
            <span><i className="status-dot-pulse status-active" />Active now</span>
            <strong>{active.length}</strong>
          </div>
          <p>Checked in today · full attendance timeline</p>
          <div className="people-status-profiles people-status-profiles-active">
            {active.length
              ? active.map((person) => (
                <ActiveProfile person={person} onProfileClick={onProfileClick} key={person.id} />
              ))
              : <span className="people-status-empty">No active profiles for today.</span>}
          </div>
        </div>
      </div>
      {secondaryGroups.length > 0 && (
        <div className={secondaryLayoutClass}>
          {secondaryGroups.map(renderCompactGroup)}
        </div>
      )}
    </section>
  );
}

interface OverviewChartsProps {
  data: Dashboard | null;
  chartPeriod: "daily" | "weekly" | "monthly";
  onPeriodChange: (period: "daily" | "weekly" | "monthly") => void;
  isWorking: boolean;
  isOnBreak: boolean;
  isCompleted: boolean;
  liveElapsedMinutes: number;
  employeeAttendance: Attendance | null;
  isWorkingDay: boolean;
  dayPolicy: Dashboard["attendanceDayPolicy"];
}

function OverviewCharts({
  data,
  chartPeriod,
  onPeriodChange,
  isWorking,
  isOnBreak,
  isCompleted,
  liveElapsedMinutes,
  employeeAttendance,
  isWorkingDay,
  dayPolicy,
}: OverviewChartsProps) {
  const [selectedDate, setSelectedDate] = useState("");
  const [holidayMap, setHolidayMap] = useState<Map<string, string>>(() => new Map());
  const [fetchedMonths, setFetchedMonths] = useState<Record<string, Attendance[]>>({});

  useEffect(() => {
    let active = true;
    api<Array<{ holidayDate: string; name: string }>>("/api/company-holidays")
      .then((holidays) => {
        if (!active) return;
        setHolidayMap(new Map(holidays.map((holiday) => [holiday.holidayDate, holiday.name])));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedDate) return;
    const month = selectedDate.slice(0, 7);
    if (fetchedMonths[month]) return;
    let active = true;
    api<Attendance[]>(`/api/attendance?month=${month}&scope=own`)
      .then((records) => {
        if (!active) return;
        setFetchedMonths((prev) => ({ ...prev, [month]: records }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedDate, fetchedMonths]);

  const trend = data?.personalAttendanceTrend ?? data?.attendanceTrend ?? [];
  const report = data?.personalAttendanceReport ?? data?.attendanceReport ?? [];
  const targetConfigured = data?.settings?.attendance_policy_confirmed === "true";
  const expectedTargetMinutes = data?.attendanceAutomation?.standardWorkMinutes ?? 480;

  const activeToday = data?.today || new Date().toISOString().slice(0, 10);
  const trendMap = new Map(trend.map((item) => [item.date, item]));
  const reportMap = new Map(report.map((item) => [item.date, item]));
  const extraRecordsMap = new Map<string, Attendance>();
  for (const monthRecords of Object.values(fetchedMonths)) {
    for (const rec of monthRecords) {
      extraRecordsMap.set(rec.date, rec);
    }
  }

  function buildDayRow(dayKey: string): WorkHoursItem {
    const d = new Date(`${dayKey}T00:00:00Z`);
    const isToday = dayKey === activeToday;
    const trendItem = trendMap.get(dayKey);
    const extraItem = extraRecordsMap.get(dayKey);
    const reportItem = reportMap.get(dayKey);

    let mins = trendItem?.averageMinutes ?? extraItem?.workedMinutes ?? null;
    if (isToday) {
      mins = (isWorking || isOnBreak || isCompleted || (liveElapsedMinutes > 0))
        ? (employeeAttendance?.workedMinutes ?? liveElapsedMinutes)
        : (trendItem?.averageMinutes ?? null);
    }

    const hasRecord = mins !== null && mins > 0;
    const hours = mins !== null ? Math.round((mins / 60) * 100) / 100 : 0;

    let status: WorkHoursItem["status"] = hasRecord ? "completed" : "no_record";
    let holidayName: string | null = reportItem?.holidayName ?? (isToday ? dayPolicy?.holidayName ?? null : null);

    if (isToday) {
      if (isWorking) status = "active";
      else if (isOnBreak) status = "on_break";
      else if (isCompleted) status = "completed";
      else if (!isWorkingDay) {
        status = dayPolicy?.reason === "sunday" || dayPolicy?.reason === "second_saturday" ? "weekly_off" : "company_holiday";
      }
    } else if (reportItem?.status) {
      if (reportItem.status === "completed") status = "completed";
      else if (reportItem.status === "weekly_off") status = "weekly_off";
      else if (reportItem.status === "company_holiday") status = "company_holiday";
    } else if (!hasRecord) {
      const calInfo = classifyIndianCalendarDay(dayKey, holidayMap);
      if (calInfo.isOff) {
        status = calInfo.offReason === "holiday" ? "company_holiday" : "weekly_off";
        holidayName = calInfo.holidayName;
      }
    }

    return {
      id: dayKey,
      label: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(d),
      fullLabel: new Intl.DateTimeFormat("en", {
        weekday: "long",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }).format(d),
      initial: new Intl.DateTimeFormat("en", { weekday: "narrow", timeZone: "UTC" }).format(d),
      hours,
      workedMinutes: mins,
      breakMinutes: trendItem?.breakMinutes ?? extraItem?.breakMinutes ?? (isToday ? employeeAttendance?.breakMinutes : 0),
      status,
      isToday,
      hasRecord,
      holidayName,
    };
  }

  function buildSixDayWindow(windowEndKey: string): WorkHoursItem[] {
    return Array.from({ length: 6 }, (_, index) => {
      const offset = 5 - index;
      const d = new Date(`${windowEndKey}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - offset);
      return buildDayRow(d.toISOString().slice(0, 10));
    });
  }

  function buildSixDayWindowStarting(windowStartKey: string): WorkHoursItem[] {
    return Array.from({ length: 6 }, (_, index) => {
      const d = new Date(`${windowStartKey}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + index);
      return buildDayRow(d.toISOString().slice(0, 10));
    });
  }

  function isSaturdayWeeklyOffForMonday(mondayKey: string): boolean {
    const monday = new Date(`${mondayKey}T00:00:00Z`);
    if (monday.getUTCDay() !== 1) return false;
    const saturday = new Date(monday);
    saturday.setUTCDate(saturday.getUTCDate() - 2);
    return classifyIndianCalendarDay(saturday.toISOString().slice(0, 10), holidayMap).offReason === "second_saturday";
  }

  // Keep today in the third position: two past dates and three future dates.
  const futureWindowEnd = new Date(`${activeToday}T00:00:00Z`);
  futureWindowEnd.setUTCDate(futureWindowEnd.getUTCDate() + 3);
  const dailyRows = isSaturdayWeeklyOffForMonday(activeToday)
    ? buildSixDayWindowStarting(activeToday)
    : buildSixDayWindow(futureWindowEnd.toISOString().slice(0, 10));

  // When inspecting an older date, keep it in the third position as well.
  const chartEndKey = (() => {
    if (!selectedDate || selectedDate >= dailyRows[0].id) {
      return futureWindowEnd.toISOString().slice(0, 10);
    }
    const candidate = new Date(`${selectedDate}T00:00:00Z`);
    candidate.setUTCDate(candidate.getUTCDate() + 3);
    const candidateIso = candidate.toISOString().slice(0, 10);
    return candidateIso > futureWindowEnd.toISOString().slice(0, 10)
      ? futureWindowEnd.toISOString().slice(0, 10)
      : candidateIso;
  })();
  const lookupDailyRows = selectedDate && isSaturdayWeeklyOffForMonday(selectedDate)
    ? buildSixDayWindowStarting(selectedDate)
    : chartEndKey === futureWindowEnd.toISOString().slice(0, 10)
      ? dailyRows
      : buildSixDayWindow(chartEndKey);

  // Weekly View: 6 weekly windows up to activeToday
  const weeklyRows: WorkHoursItem[] = Array.from({ length: 6 }, (_, index) => {
    const endOffset = (5 - index) * 7;
    const end = new Date(`${activeToday}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() - endOffset);

    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 6);

    const startKey = start.toISOString().slice(0, 10);
    const endKey = end.toISOString().slice(0, 10);

    const recordedDays = trend.filter((t) => t.date >= startKey && t.date <= endKey && t.averageMinutes !== null && t.averageMinutes > 0);

    const isCurrentWeek = index === 5;
    let totalMins = recordedDays.reduce((sum, d) => sum + (d.averageMinutes ?? 0), 0);
    let countDays = recordedDays.length;

    if (isCurrentWeek && (isWorking || isOnBreak) && !recordedDays.some((d) => d.date === activeToday)) {
      totalMins += liveElapsedMinutes;
      countDays += 1;
    }

    const avgMins = countDays > 0 ? Math.round(totalMins / countDays) : 0;
    const hours = Math.round((avgMins / 60) * 100) / 100;

    return {
      id: `week-${index}`,
      label: new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" }).format(start),
      fullLabel: `${new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" }).format(start)} – ${new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" }).format(end)}`,
      initial: `${index + 1}`,
      hours,
      workedMinutes: avgMins,
      hasRecord: countDays > 0,
      workdayCount: countDays,
      isProvisional: isCurrentWeek && (isWorking || isOnBreak),
      isToday: isCurrentWeek,
    };
  });

  // Monthly View: Up to current month of current year (no future dates)
  const currentYear = parseInt(activeToday.slice(0, 4), 10);
  const currentMonthIdx = parseInt(activeToday.slice(5, 7), 10) - 1;
  const monthInitials = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

  const monthlyRows: WorkHoursItem[] = Array.from({ length: 12 }, (_, index) => {
    const monthDate = new Date(Date.UTC(currentYear, index, 1));
    const nextMonth = new Date(Date.UTC(currentYear, index + 1, 1));
    const startKey = monthDate.toISOString().slice(0, 10);
    const endKey = nextMonth.toISOString().slice(0, 10);

    const isFutureMonth = index > currentMonthIdx;
    const isCurrentMonth = index === currentMonthIdx;

    const recordedDays = !isFutureMonth
      ? trend.filter((t) => t.date >= startKey && t.date < endKey && t.averageMinutes !== null && t.averageMinutes > 0)
      : [];

    let totalMins = recordedDays.reduce((sum, d) => sum + (d.averageMinutes ?? 0), 0);
    let countDays = recordedDays.length;

    if (isCurrentMonth && (isWorking || isOnBreak) && !recordedDays.some((d) => d.date === activeToday)) {
      totalMins += liveElapsedMinutes;
      countDays += 1;
    }

    const avgMins = countDays > 0 ? Math.round(totalMins / countDays) : 0;
    const hours = Math.round((avgMins / 60) * 100) / 100;

    return {
      id: `month-${index}`,
      label: new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(monthDate),
      fullLabel: new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(monthDate),
      initial: monthInitials[index],
      hours,
      workedMinutes: avgMins,
      hasRecord: countDays > 0,
      workdayCount: countDays,
      isToday: isCurrentMonth,
    };
  });

  const workChartRows = chartPeriod === "daily" ? lookupDailyRows : chartPeriod === "weekly" ? weeklyRows : monthlyRows;

  const selectedDateDetail: WorkHoursDateDetail | null = (() => {
    if (!selectedDate) return null;
    const dayRow = buildDayRow(selectedDate);
    const isToday = selectedDate === activeToday;
    const trendItem = trendMap.get(selectedDate);
    const extraItem = extraRecordsMap.get(selectedDate);
    const checkIn = (isToday ? employeeAttendance?.checkIn : null) ?? trendItem?.checkIn ?? extraItem?.checkIn ?? null;
    const checkOut = (isToday ? employeeAttendance?.checkOut : null) ?? trendItem?.checkOut ?? extraItem?.checkOut ?? null;
    const breakMinutes = dayRow.breakMinutes ?? 0;

    let statusLabel = "No check-in recorded";
    let tone: WorkHoursDateDetail["tone"] = "muted";
    if (dayRow.status === "active") {
      statusLabel = "Active session";
      tone = "success";
    } else if (dayRow.status === "on_break") {
      statusLabel = "On break";
      tone = "warning";
    } else if (dayRow.status === "completed" || dayRow.hasRecord) {
      statusLabel = "Completed";
      tone = "success";
    } else if (dayRow.status === "weekly_off") {
      statusLabel = dayRow.holidayName || "Weekly off";
      tone = "info";
    } else if (dayRow.status === "company_holiday") {
      statusLabel = dayRow.holidayName || "Company holiday";
      tone = "info";
    }

    const fullDateText = new Intl.DateTimeFormat("en", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${selectedDate}T00:00:00Z`));

    return {
      date: selectedDate,
      fullLabel: fullDateText,
      checkIn,
      checkOut,
      workedMinutes: dayRow.workedMinutes,
      breakMinutes,
      statusLabel,
      tone,
    };
  })();

  function handleDateLookup(nextDate: string) {
    setSelectedDate(nextDate);
    if (nextDate && chartPeriod !== "daily") {
      onPeriodChange("daily");
    }
  }

  return (
    <WorkHoursLollipopChart
      period={chartPeriod}
      onPeriodChange={onPeriodChange}
      liveData={isWorking || isOnBreak || liveElapsedMinutes > 0}
      data={workChartRows}
      selectedDate={selectedDate}
      onSelectDate={handleDateLookup}
      maxDate={activeToday}
      dateDetail={selectedDateDetail}
      timezone={data?.settings?.timezone}
      targetConfigured={targetConfigured}
      expectedTargetMinutes={expectedTargetMinutes}
    />
  );
}

export function Overview({ user, notify, onNavigate }: OverviewProps) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [chartPeriod, setChartPeriod] = useState<"daily" | "weekly" | "monthly">("daily");
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [isMobileDevice, setIsMobileDevice] = useState(() => {
    if (typeof window === "undefined") return false;
    const ua = navigator.userAgent || "";
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua) || window.innerWidth <= 768;
  });

  useEffect(() => {
    const checkDevice = () => {
      const ua = navigator.userAgent || "";
      setIsMobileDevice(/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua) || window.innerWidth <= 768);
    };
    window.addEventListener("resize", checkDevice);
    return () => window.removeEventListener("resize", checkDevice);
  }, []);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [employeeDetailOpen, setEmployeeDetailOpen] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await api<Dashboard>("/api/dashboard");
      setData(res);
      window.dispatchEvent(new Event("metaminds:dashboard-updated"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to load overview.", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void reload();
    // Auto-refresh polling every 30 seconds for real-time dashboard sync
    const interval = setInterval(() => {
      void reload();
    }, 30000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void reload();
      }
    };
    const onWindowRestore = () => {
      void reload();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onWindowRestore);
    window.addEventListener("pageshow", onWindowRestore);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onWindowRestore);
      window.removeEventListener("pageshow", onWindowRestore);
    };
  }, [reload]);

  const employeeAttendance =
    data?.personalAttendance ??
    (data?.attendance && !Array.isArray(data.attendance) ? data.attendance : null);
  const isOnBreak = employeeAttendance?.status === "on_break";
  const isCompleted = Boolean(employeeAttendance?.checkOut);
  const isWorking = Boolean(employeeAttendance?.checkIn && !employeeAttendance?.checkOut && !isOnBreak);

  // Real-time ticking elapsed minutes for checked-in employee
  const [liveElapsedMinutes, setLiveElapsedMinutes] = useState<number>(() => {
    if (employeeAttendance?.checkIn && !employeeAttendance?.checkOut) {
      return Math.max(0, Math.floor((Date.now() - new Date(employeeAttendance.checkIn).getTime()) / 60000));
    }
    return employeeAttendance?.workedMinutes ?? 0;
  });

  useEffect(() => {
    if (!employeeAttendance?.checkIn || employeeAttendance?.checkOut) {
      setLiveElapsedMinutes(employeeAttendance?.workedMinutes ?? 0);
      return;
    }
    const updateElapsed = () => {
      if (employeeAttendance.status === "on_break") {
        setLiveElapsedMinutes(employeeAttendance.workedMinutes ?? 0);
        return;
      }
      const elapsed = Math.max(0, Math.floor((Date.now() - new Date(employeeAttendance.checkIn!).getTime()) / 60000));
      // Active-work progress excludes tracked breaks; 9/10-hour limits use elapsed time.
      setLiveElapsedMinutes(Math.max(0, elapsed - (employeeAttendance.breakMinutes ?? 0)));
    };
    updateElapsed();
    const interval = setInterval(updateElapsed, 5000);
    return () => clearInterval(interval);
  }, [
    employeeAttendance?.checkIn,
    employeeAttendance?.checkOut,
    employeeAttendance?.workedMinutes,
    employeeAttendance?.breakMinutes,
    employeeAttendance?.status,
  ]);

  async function handleCheckIn() {
    setBusy(true);
    try {
      await api("/api/attendance/check-in", { method: "POST", body: JSON.stringify({}) });
      notify("Check-in recorded using server time.");
      window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Attendance could not be updated.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleStartBreak() {
    setBusy(true);
    try {
      await api("/api/attendance/break/start", { method: "POST", body: JSON.stringify({}) });
      notify("Work session paused. Enjoy your break!");
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to start break.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleResumeWork() {
    setBusy(true);
    try {
      await api("/api/attendance/break/resume", { method: "POST", body: JSON.stringify({}) });
      notify("Work session resumed. Welcome back!");
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to resume work.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckoutConfirm(
    reason: CheckoutReason,
    note?: string,
    reportData?: { workSummary: string; projectReference?: string; blockers?: string }
  ) {
    setBusy(true);
    try {
      await api("/api/attendance/check-out", {
        method: "POST",
        body: JSON.stringify({
          reason,
          note,
          workSummary: reportData?.workSummary,
          projectReference: reportData?.projectReference,
          blockers: reportData?.blockers,
        }),
      });
      if (reason === "workday_complete") {
        notify("Workday completed. Your daily work report has been submitted.");
      } else {
        notify("Check-out recorded successfully.");
      }
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Attendance could not be updated.", "error");
      throw error; // Keep checkout dialog open and retain the employee's summary.
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <LoadingState />;

  if (user.role === "ceo" || user.role === "hr") {
    return (
      <div className="page-content">
        <OverviewHero
          user={user}
          today={data?.today}
          label={user.role === "ceo" ? "EXECUTIVE OVERVIEW" : "HR OVERVIEW"}
          description="Your central view of people, attendance, and onboarding at MetaMinds Pvt. Ltd."
        />
        {!data?.emailConfigured && (
          <div className="notice notice-warning">
            <ShieldCheck size={18} />
            <span>
              <strong>Email updates are unavailable.</strong> Approvals and employee ID assignment still work,
              but email verification, password recovery, and applicant notifications need SMTP.{" "}
              <button className="inline-link" onClick={() => onNavigate("settings")}>
                Review settings
              </button>
            </span>
          </div>
        )}
        <div className="stats-grid">
          <StatCard
            label="Active people"
            value={data?.employees ?? 0}
            detail={`${data?.interns ?? 0} active interns`}
            icon={<Users size={20} />}
            tone="tone-blue"
            onClick={() => onNavigate("employees")}
          />
          <StatCard
            label="Present today"
            value={data?.present ?? 0}
            detail="Recorded check-ins"
            icon={<Activity size={20} />}
            tone="tone-green"
            onClick={() => onNavigate("attendance")}
          />
          <StatCard
            label="Pending applications"
            value={data?.pendingApplications ?? 0}
            detail="Awaiting CEO review"
            icon={<FileCheck2 size={20} />}
            tone="tone-purple"
            onClick={user.role === "ceo" ? () => onNavigate("applications") : undefined}
          />
          <StatCard
            label="Leave requests"
            value={data?.pendingLeaves ?? 0}
            detail="Pending approval"
            icon={<CalendarDays size={20} />}
            tone="tone-amber"
            onClick={user.role === "ceo" ? () => onNavigate("leave") : undefined}
          />
        </div>
        <div className="ceo-analytics-events-grid">
          <AttendanceAnalyticsChart people={data?.activePeople ?? []} />
          {data?.today && (
            <FutureEventsCard
              user={user}
              notify={notify}
              today={data.today}
              people={data.activePeople ?? []}
            />
          )}
        </div>
        <section className="panel attendance-board-panel" style={{ marginBottom: "20px" }}>
          <div className="panel-heading">
            <div>
              <h2>Today’s attendance</h2>
              <p>Most recent check-ins · each employee completes eight active work hours</p>
            </div>
            <button className="text-button" onClick={() => onNavigate("attendance")}>
              View attendance <ArrowUpRight size={15} />
            </button>
          </div>
          <AttendanceTable
            rows={Array.isArray(data?.attendance) ? data.attendance : []}
            timezone={data?.settings?.timezone}
            expectedMinutes={480}
            onEmployeeClick={(employeeId) => {
              setSelectedEmployeeId(employeeId);
              setEmployeeDetailOpen(true);
            }}
          />
        </section>
        {data?.today && (data?.activePeople?.length ?? 0) > 0 && (
          <PlannedAbsencesBoard
            people={data.activePeople ?? []}
            today={data.today}
            onNavigate={onNavigate}
            onEmployeeClick={(employeeId) => {
              setSelectedEmployeeId(employeeId);
              setEmployeeDetailOpen(true);
            }}
          />
        )}
        <div className="overview-two-grid">
          <section className="panel overview-departments">
            <div className="panel-heading">
              <div>
                <h2>People by department</h2>
                <p>Active employee records</p>
              </div>
              <span className="panel-icon">
                <Users size={18} />
              </span>
            </div>
            {data?.departmentDistribution?.length ? (() => {
              const totalDeptStaff = data.departmentDistribution.reduce(
                (sum, d) => sum + Number(d.count || 0),
                0
              );
              const maxDeptCount = Math.max(
                1,
                ...data.departmentDistribution.map((d) => Number(d.count || 0))
              );
              return (
                <div className="department-list">
                  {data.departmentDistribution.map((item) => {
                    const sharePct = totalDeptStaff
                      ? Math.round((Number(item.count || 0) / totalDeptStaff) * 100)
                      : 0;
                    const barPct = Math.max(
                      8,
                      Math.round((Number(item.count || 0) / maxDeptCount) * 100)
                    );
                    return (
                      <div className="department-row" key={item.name}>
                        <div className="department-row-head">
                          <span className="department-label-group">
                            <span className="department-dot" />
                            <span className="department-name">{item.name}</span>
                          </span>
                          <span className="department-stats">
                            <small>{sharePct}%</small>
                            <strong>{item.count}</strong>
                          </span>
                        </div>
                        <div className="department-bar-track" aria-hidden="true">
                          <div
                            className="department-bar-fill"
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })() : (
              <EmptyState
                title="No department data"
                detail="Department counts will appear after approved onboarding."
              />
            )}
          </section>
          <section className="panel compact-apps-panel">
            <div className="panel-heading">
              <div>
                <h2>Recent applications</h2>
                <p>Onboarding activity</p>
              </div>
              <button className="text-button" onClick={() => onNavigate("applications")}>
                View all <ArrowUpRight size={15} />
              </button>
            </div>
            {data?.recentApplications?.length ? (
              <div className="recent-list">
                {data.recentApplications.map((item) => (
                  <div className="recent-row" key={item.reference}>
                    <span className="recent-avatar">{item.name.slice(0, 1).toUpperCase()}</span>
                    <span className="recent-meta">
                      <strong>{item.name}</strong>
                      <small>
                        {item.employmentType} · {item.reference}
                      </small>
                    </span>
                    <StatusPill status={item.status} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="compact-empty-apps">
                <span className="compact-empty-icon">
                  <FileCheck2 size={18} />
                </span>
                <div>
                  <strong>No applications yet</strong>
                  <p>New candidate submissions appear here for CEO review.</p>
                </div>
              </div>
            )}
          </section>
        </div>
        <PeopleStatusSection
          people={data?.activePeople ?? []}
          onProfileClick={(employeeId) => {
            setSelectedEmployeeId(employeeId);
            setEmployeeDetailOpen(true);
          }}
        />
        {Boolean(data?.attendanceExceptions) && (
          <div className="notice notice-warning">
            <Clock3 size={18} />
            <span>
              <strong>{data?.attendanceExceptions} attendance exception(s) need review.</strong> Potential
              unpaid absences are flagged for CEO review only; no deduction is calculated or applied
              automatically.
            </span>
            <button className="inline-link" onClick={() => onNavigate("attendance")}>
              Open attendance
            </button>
          </div>
        )}
        {employeeDetailOpen && selectedEmployeeId && (
          <EmployeeAttendanceDetail
            employeeId={selectedEmployeeId}
            notify={notify}
            onClose={() => setEmployeeDetailOpen(false)}
            onEmployeeChange={setSelectedEmployeeId}
          />
        )}
      </div>
    );
  }

  const todayAttendance = employeeAttendance;
  const currentWorkedMins = isWorking ? liveElapsedMinutes : (todayAttendance?.workedMinutes ?? null);
  const dayPolicy = data?.attendanceDayPolicy;
  const isWorkingDay = dayPolicy?.isWorkingDay ?? true;
  const isApprovedLeaveToday = data?.approvedLeaveToday ?? false;

  function renderTodayAtWorkPanel(subtitlePrefix?: string) {
    return (
      <section className="panel today-panel">
        <div className="panel-heading">
          <div>
            <h2>Today at work</h2>
            <p>
              {subtitlePrefix ? `${subtitlePrefix} · ` : ""}
              {data?.settings?.timezone || "Company timezone"} · {data?.settings?.attendance_policy_confirmed === "true" ? "8 hours/day standard" : "Target not configured"}
            </p>
          </div>
          <span
            className={`attendance-indicator ${
              isCompleted
                ? "indicator-complete"
                : isOnBreak
                ? "indicator-break"
                : isWorking
                ? "indicator-active"
                : !isWorkingDay
                ? "indicator-holiday"
                : "indicator-idle"
            }`}
            title={
              isOnBreak
                ? "On Break"
                : isWorking
                ? "Working — Active session"
                : isCompleted
                ? `Completed — ${durationLabel(todayAttendance?.workedMinutes)}`
                : isApprovedLeaveToday
                ? "Approved leave"
                : !isWorkingDay
                ? dayPolicy?.message
                : "Not checked in"
            }
          />
        </div>
        {!isWorkingDay && (
          <div className="notice notice-info compact-notice" role="status" style={{ marginBottom: "16px" }}>
            <CalendarDays size={18} />
            <div>
              <strong>
                {dayPolicy?.reason === "sunday"
                  ? "Sunday — Weekly Off"
                  : dayPolicy?.reason === "second_saturday"
                  ? "Second Saturday — Weekly Off"
                  : `${dayPolicy?.holidayName ? `${dayPolicy.holidayName} — ` : ""}Company Holiday`}
              </strong>
              <p style={{ margin: "4px 0 0", fontSize: "12.5px" }}>
                {dayPolicy?.reason === "sunday"
                  ? "Enjoy your weekly off. Attendance will be available on your next scheduled working day."
                  : dayPolicy?.reason === "second_saturday"
                  ? "Today is a scheduled company holiday. Attendance is unavailable."
                  : `${dayPolicy?.holidayName ? `${dayPolicy.holidayName} is an official company holiday.` : "Today is a company holiday."} Attendance is unavailable.`}
              </p>
            </div>
          </div>
        )}
        {isApprovedLeaveToday && (
          <div className="notice notice-info compact-notice" role="status" style={{ marginBottom: "16px" }}>
            <CalendarDays size={18} />
            <span>
              {todayAttendance
                ? "Attendance is recorded on an approved leave date. Ask management to review the leave record."
                : "You have approved leave today. Check-in is unavailable unless management revokes the leave."}
            </span>
          </div>
        )}
        <div className="time-row">
          <div>
            <small>CHECK IN</small>
            <strong>
              {formatTime(todayAttendance?.check_in ?? todayAttendance?.checkIn, data?.settings?.timezone)}
            </strong>
          </div>
          <div className="time-divider" />
          <div>
            <small>CHECK OUT</small>
            <strong>
              {formatTime(todayAttendance?.check_out ?? todayAttendance?.checkOut, data?.settings?.timezone)}
            </strong>
          </div>
          <div className="time-divider" />
          <div>
            <small>{isOnBreak ? "ACTIVE WORK" : "WORKED"}</small>
            <strong>{todayAttendance ? durationLabel(currentWorkedMins) : "—"}</strong>
          </div>
          {Boolean(todayAttendance?.breakMinutes && todayAttendance.breakMinutes > 0) && (
            <>
              <div className="time-divider" />
              <div>
                <small>BREAKS</small>
                <strong style={{ color: isOnBreak ? "#f59e0b" : "#64748b" }}>
                  {todayAttendance?.breakMinutes ?? 0}m
                </strong>
              </div>
            </>
          )}
        </div>
        {todayAttendance?.checkIn && !isCompleted && (
          <div className="notice notice-info compact-notice" role="status" style={{ marginTop: 12, marginBottom: 12 }}>
            <Clock3 size={17} aria-hidden="true" />
            <span>
              <strong>
                {currentWorkedMins !== null && currentWorkedMins >= 480
                  ? "Eight active work hours completed"
                  : `Active work: ${durationLabel(currentWorkedMins)} / 8h target`}
              </strong>
              <small style={{ display: "block" }}>
                Your check-in stays active if you close the browser. The session ends after eight active work hours; breaks pause the work-hour count.
              </small>
            </span>
          </div>
        )}
        <div className="attendance-actions">
          {isMobileDevice ? (
            <p className="muted-note" style={{ margin: 0 }}>
              Check-in and check-out are only available on a PC.
            </p>
          ) : isApprovedLeaveToday && !todayAttendance ? (
            <Button type="button" disabled title="Approved leave must be revoked by management before check-in">
              <CalendarDays size={16} /> On approved leave
            </Button>
          ) : !todayAttendance ? (
            <Button
              disabled={busy || !isWorkingDay}
              onClick={() => void handleCheckIn()}
              title={!isWorkingDay ? dayPolicy?.message : undefined}
            >
              <Clock3 size={16} /> Check in
            </Button>
          ) : isOnBreak ? (
            <>
              <Button
                onClick={() => void handleResumeWork()}
                disabled={busy}
                style={{ background: "#10b981", borderColor: "#059669", color: "#ffffff" }}
              >
                <Play size={16} /> Resume Work
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => setCheckoutModalOpen(true)}
              >
                <ArrowDownToLine size={16} /> Finish Session
              </Button>
            </>
          ) : isWorking ? (
            <>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void handleStartBreak()}
                style={{ color: "#d97706" }}
              >
                <Coffee size={16} /> Take Break
              </Button>
              <Button
                disabled={busy}
                onClick={() => setCheckoutModalOpen(true)}
              >
                <ArrowDownToLine size={16} /> Check out
              </Button>
            </>
          ) : (
            <Button
              variant="secondary"
              disabled={true}
              title="Workday completed"
            >
              Completed
            </Button>
          )}
        </div>
        {isOnBreak && (
          <p style={{ fontSize: "12px", color: "#d97706", margin: "10px 0 0", textAlign: "center", fontWeight: 600 }}>
            Session paused on break. Click "Resume Work" when ready to continue.
          </p>
        )}
        {isCompleted && todayAttendance?.checkoutReason && (
          <p style={{ fontSize: "12px", color: "#64748b", margin: "10px 0 0", textAlign: "center" }}>
            Finalized ({todayAttendance.checkoutReason === "automatic_timeout" ? "Automatically checked out — report required" : todayAttendance.checkoutReason === "leaving_early" ? "Leaving Early" : todayAttendance.checkoutReason === "other" ? "Other Reason" : "Workday Complete"}).
          </p>
        )}
        {!isWorkingDay && !isWorking && !isOnBreak && !isCompleted && (
          <p style={{ fontSize: "12px", color: "#64748b", margin: "10px 0 0", textAlign: "center" }}>
            {dayPolicy?.message}
          </p>
        )}
      </section>
    );
  }

  function renderYourProfilePanel() {
    return (
      <section className="panel profile-panel">
        <UserAvatar user={user} className="profile-avatar" />
        <p className="eyebrow">YOUR PROFILE</p>
        <h2>{user.name}</h2>
        <p>{user.position || "Position not assigned"}</p>
        <div className="profile-divider" />
        <div className="profile-detail">
          <span>Employee ID</span>
          <strong>{user.employeeId || "Pending"}</strong>
        </div>
        <div className="profile-detail">
          <span>{user.role === "team_lead" && user.team ? "Team" : "Employment type"}</span>
          <strong>{user.role === "team_lead" ? (user.team || "Team Lead") : (user.employmentType || "—")}</strong>
        </div>
        <div className="profile-detail">
          <span>Department</span>
          <strong>{user.department || "Unassigned"}</strong>
        </div>
      </section>
    );
  }

  if (user.role === "team_lead") {
    const teamRows = Array.isArray(data?.attendance) ? data.attendance : [];

    return (
      <div className="page-content">
        <OverviewHero
          user={user}
          today={data?.today}
          label="TEAM LEAD OVERVIEW"
          description="A focused view of your workday, personal attendance hours, and your team’s live schedule."
        />
        <div className="stats-grid stats-three">
          <StatCard
            label="Team members"
            value={data?.teamMembers ?? 0}
            detail="Active assigned accounts"
            icon={<Users size={20} />}
            tone="tone-blue"
            onClick={() => onNavigate("employees")}
          />
          <StatCard
            label="Present today"
            value={data?.present ?? 0}
            detail="Server-recorded check-ins"
            icon={<Activity size={20} />}
            tone="tone-green"
            onClick={() => onNavigate("attendance")}
          />
          <StatCard
            label="Pending leave"
            value={data?.pendingLeaves ?? 0}
            detail="Requests for your team"
            icon={<CalendarDays size={20} />}
            tone="tone-purple"
            onClick={() => onNavigate("leave")}
          />
        </div>
        <div className="employee-grid">
          {renderTodayAtWorkPanel()}
          {renderYourProfilePanel()}
        </div>
        <AssignedWorkSummary onNavigate={onNavigate} notify={notify} />
        <PendingAutoReport reports={data?.pendingAutoReports ?? []} notify={notify} onSubmitted={reload} timezone={data?.settings?.timezone} />
        <div className="employee-analytics-events-grid">
          <OverviewCharts
            data={data}
            chartPeriod={chartPeriod}
            onPeriodChange={setChartPeriod}
            isWorking={isWorking}
            isOnBreak={isOnBreak}
            isCompleted={isCompleted}
            liveElapsedMinutes={liveElapsedMinutes}
            employeeAttendance={employeeAttendance}
            isWorkingDay={isWorkingDay}
            dayPolicy={dayPolicy}
          />
          {data?.today && (
            <FutureEventsCard
              user={user}
              notify={notify}
              today={data.today}
              people={data?.activePeople ?? []}
            />
          )}
        </div>
        <AttendanceAnalyticsChart people={data?.activePeople ?? []} />
        {/* Team work-hours trend & static Attendance exceptions panel omitted because AttendanceAnalyticsChart and the conditional exception notice handle them cleanly. */}
        <section className="panel attendance-board-panel" style={{ marginBottom: "16px" }}>
          <div className="panel-heading">
            <div>
              <h2>Team attendance today</h2>
              <p>Only your assigned team is visible</p>
            </div>
            <button className="text-button" onClick={() => onNavigate("attendance")}>
              View history <ArrowUpRight size={15} />
            </button>
          </div>
          <AttendanceTable
            rows={teamRows}
            timezone={data?.settings?.timezone}
            expectedMinutes={480}
            onEmployeeClick={(employeeId) => {
              setSelectedEmployeeId(employeeId);
              setEmployeeDetailOpen(true);
            }}
          />
        </section>
        <CheckOutModal
          isOpen={checkoutModalOpen}
          onClose={() => setCheckoutModalOpen(false)}
          onConfirmCheckout={handleCheckoutConfirm}
        />
        {employeeDetailOpen && selectedEmployeeId && (
          <EmployeeAttendanceDetail
            employeeId={selectedEmployeeId}
            notify={notify}
            onClose={() => setEmployeeDetailOpen(false)}
            onEmployeeChange={setSelectedEmployeeId}
          />
        )}
        {Boolean(data?.attendanceExceptions) && (
          <div className="notice notice-warning">
            <Clock3 size={18} />
            <span>
              <strong>{data?.attendanceExceptions} exception(s) need follow-up.</strong> Any salary
              treatment requires CEO authorization and is never automatic.
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="page-content">
      <OverviewHero
        user={user}
        today={data?.today}
        label="EMPLOYEE OVERVIEW"
        description={`Your personal workday, attendance, and leave workspace${
          user.position ? ` · ${user.position}` : ""
        }.`}
      />
      {user.employmentType === "intern" && (
        <div className="notice notice-info">
          <BriefcaseBusiness size={17} />
          <span>
            You are viewing the employee experience for an <strong>intern</strong>. Employment category is
            separate from system access.
          </span>
        </div>
      )}
      <div className="employee-grid">
        {renderTodayAtWorkPanel()}
        {renderYourProfilePanel()}
      </div>
      <AssignedWorkSummary onNavigate={onNavigate} notify={notify} />
      <PendingAutoReport reports={data?.pendingAutoReports ?? []} notify={notify} onSubmitted={reload} timezone={data?.settings?.timezone} />
      <div className="employee-analytics-events-grid">
        <OverviewCharts
          data={data}
          chartPeriod={chartPeriod}
          onPeriodChange={setChartPeriod}
          isWorking={isWorking}
          isOnBreak={isOnBreak}
          isCompleted={isCompleted}
          liveElapsedMinutes={liveElapsedMinutes}
          employeeAttendance={employeeAttendance}
          isWorkingDay={isWorkingDay}
          dayPolicy={dayPolicy}
        />
        {data?.today && (
          <FutureEventsCard
            user={user}
            notify={notify}
            today={data.today}
          />
        )}
      </div>
      <CheckOutModal
        isOpen={checkoutModalOpen}
        onClose={() => setCheckoutModalOpen(false)}
        onConfirmCheckout={handleCheckoutConfirm}
      />
      <section className="panel attendance-board-panel" style={{ marginBottom: "16px" }}>
        <div className="panel-heading">
          <div>
            <h2>Recent attendance</h2>
            <p>Your latest recorded workdays</p>
          </div>
          <button className="text-button" onClick={() => onNavigate("attendance")}>
            View history <ArrowUpRight size={14} />
          </button>
        </div>
        {data?.recentAttendance?.length ? (
          <AttendanceTable
            rows={data.recentAttendance}
            own
            timezone={data?.settings?.timezone}
            ownName={user.name}
            ownEmployeeId={user.employeeId}
            ownPosition={user.position}
            ownPhotoUrl={user.photoUrl}
            expectedMinutes={480}
          />
        ) : (
          <EmptyState
            title="No attendance records yet"
            detail="Your check-ins will appear here."
          />
        )}
      </section>
    </div>
  );
}