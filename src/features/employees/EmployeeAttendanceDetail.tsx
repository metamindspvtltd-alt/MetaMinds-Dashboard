import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Search,
  X,
} from "lucide-react";
import { api, durationLabel, formatDate, formatTime } from "../../services/api";
import { CustomMonthPicker } from "../../components/ui/CustomMonthPicker";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { LoadingState } from "../../components/ui/LoadingState";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";

type DetailEmployee = {
  id: number;
  employeeId: string;
  name: string;
  role: string;
  employmentType: "employee" | "intern";
  position: string;
  department: string | null;
  team: string | null;
  photoUrl: string | null;
  phone: string | null;
};

type DetailStats = {
  dayOff: number;
  lateClockIn: number;
  lateClockOut: number;
  noClockOut: number;
  offTimeQuotaMinutes: number;
  absent: number;
};

type DetailDay = {
  date: string;
  status: "upcoming" | "day_off" | "absent" | "no_clock_out" | "late" | "present";
  policyReason: string;
  holidayName: string | null;
  clockIn: string | null;
  clockOut: string | null;
  durationMinutes: number | null;
  timeline: {
    workingMinutes: number;
    breakMinutes: number;
    overtimeMinutes: number;
    lateMinutes: number;
    dayOffMinutes: number;
  };
};

type DetailResponse = {
  employee: DetailEmployee;
  timezone: string;
  scheduledStart: string;
  scheduledEnd: string;
  month: string;
  today: string;
  previousEmployeeId: number | null;
  nextEmployeeId: number | null;
  employeeIndex: number;
  visibleEmployeeCount: number;
  stats: { current: DetailStats; previous: DetailStats };
  days: DetailDay[];
};

function roleLabel(employee: DetailEmployee) {
  if (employee.employmentType === "intern") return "Intern";
  if (employee.role === "team_lead") return "Team Lead";
  if (employee.role === "hr") return "HR";
  if (employee.role === "ceo") return "CEO";
  return "Employee";
}

function comparisonParts(current: number, previous: number, minutes = false) {
  const difference = current - previous;
  const formatted = minutes
    ? durationLabel(Math.abs(difference))
    : String(Math.abs(difference));
  if (difference > 0) {
    return { prefix: `+ ${formatted}`, suffix: "vs last month", tone: "pos" as const };
  }
  if (difference < 0) {
    return { prefix: `– ${formatted}`, suffix: "vs last month", tone: "neg" as const };
  }
  return { prefix: minutes ? "0m" : "0", suffix: "vs last month", tone: "zero" as const };
}

function formatDayLabel(date: string, today: string) {
  if (date === today) return "Today";
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function localMinutesOfDay(iso: string | null | undefined, timezone: string): number | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone || "Asia/Kolkata",
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function formatMinClock(totalMin: number): string {
  const clamped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function Timeline({ day, timezone }: { day: DetailDay; timezone: string }) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const axisLabels = ["10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00", "00:00"];
  const axisStart = 10 * 60; // 10:00 AM
  const axisSpan = 14 * 60; // 10:00 -> 24:00 (840 mins)

  const toPct = (mins: number) => Math.max(0, Math.min(100, ((mins - axisStart) / axisSpan) * 100));

  type PositionedSegment = {
    key: string;
    label: string;
    className: string;
    leftPct: number;
    widthPct: number;
    durationMins: number;
    timeRange: string;
    capStart?: boolean;
    capEnd?: boolean;
  };

  const bars: PositionedSegment[] = [];

  if (day.status === "day_off") {
    const label = day.holidayName
      ? `Holiday · ${day.holidayName}`
      : day.policyReason === "sunday"
      ? "Sunday weekly off"
      : "Second Saturday off";
    bars.push({
      key: "day-off",
      label,
      className: day.holidayName ? "img4-seg-holiday" : "img4-seg-dayoff",
      leftPct: 0,
      widthPct: 100,
      durationMins: day.timeline.dayOffMinutes || 480,
      timeRange: "Full day off",
    });
  } else if (day.clockIn) {
    const inMinRaw = localMinutesOfDay(day.clockIn, timezone) ?? axisStart;
    const outMinRaw = localMinutesOfDay(day.clockOut, timezone);
    const lateMins = day.timeline.lateMinutes > 0 ? day.timeline.lateMinutes : 0;
    const workStartMin = Math.max(axisStart, inMinRaw);

    if (lateMins > 0) {
      const lateEndPct = toPct(workStartMin);
      if (lateEndPct > 0.5) {
        bars.push({
          key: "late",
          label: "Late",
          className: "img4-seg-late",
          leftPct: 0,
          widthPct: Math.max(3, lateEndPct),
          durationMins: lateMins,
          timeRange: `10:00 – ${formatMinClock(inMinRaw)}`,
        });
      }
    }

    const totalWork = Math.max(0, day.timeline.workingMinutes);
    const breakMins = Math.max(0, day.timeline.breakMinutes);
    const overtimeMins = Math.max(0, day.timeline.overtimeMinutes);
    const regularWork = Math.max(0, totalWork - overtimeMins);

    // If session is live (no clock-out), project elapsed minutes up to current time
    const nowMin = localMinutesOfDay(new Date().toISOString(), timezone) ?? workStartMin + 60;
    const effectiveEnd = outMinRaw ?? Math.max(workStartMin + 30, nowMin);

    if (regularWork > 0 || !day.clockOut) {
      const regSpan = day.clockOut ? regularWork : Math.max(30, effectiveEnd - workStartMin - breakMins);
      if (breakMins > 0 && regSpan > 40) {
        const firstHalf = Math.round(regSpan * 0.52);
        const secondHalf = Math.max(0, regSpan - firstHalf);
        const w1Start = workStartMin;
        const w1End = w1Start + firstHalf;
        const bEnd = w1End + breakMins;
        const w2End = bEnd + secondHalf;

        const l1 = toPct(w1Start);
        const r1 = toPct(w1End);
        bars.push({
          key: "work-1",
          label: "Working time",
          className: "img4-seg-working",
          leftPct: l1,
          widthPct: Math.max(4, r1 - l1),
          durationMins: firstHalf,
          timeRange: `${formatMinClock(w1Start)} – ${formatMinClock(w1End)}`,
          capStart: true,
        });

        const lb = r1;
        const rb = toPct(bEnd);
        bars.push({
          key: "break",
          label: "Break",
          className: "img4-seg-break",
          leftPct: lb,
          widthPct: Math.max(2.5, rb - lb),
          durationMins: breakMins,
          timeRange: `${formatMinClock(w1End)} – ${formatMinClock(bEnd)}`,
        });

        const l2 = rb;
        const r2 = toPct(w2End);
        bars.push({
          key: "work-2",
          label: "Working time",
          className: "img4-seg-working",
          leftPct: l2,
          widthPct: Math.max(4, r2 - l2),
          durationMins: secondHalf,
          timeRange: `${formatMinClock(bEnd)} – ${formatMinClock(w2End)}`,
          capEnd: overtimeMins === 0,
        });

        if (overtimeMins > 0) {
          const otEnd = w2End + overtimeMins;
          const lot = r2;
          const rot = toPct(otEnd);
          bars.push({
            key: "overtime",
            label: "Over time",
            className: "img4-seg-overtime",
            leftPct: lot,
            widthPct: Math.max(3, rot - lot),
            durationMins: overtimeMins,
            timeRange: `${formatMinClock(w2End)} – ${formatMinClock(otEnd)}`,
            capEnd: true,
          });
        }
      } else {
        const wEnd = workStartMin + regSpan;
        const l = toPct(workStartMin);
        const r = toPct(wEnd);
        bars.push({
          key: "work",
          label: day.clockOut ? "Working time" : "Working (Live)",
          className: "img4-seg-working",
          leftPct: l,
          widthPct: Math.max(4, r - l),
          durationMins: regSpan,
          timeRange: `${formatMinClock(workStartMin)} – ${day.clockOut ? formatMinClock(wEnd) : "Now"}`,
          capStart: true,
          capEnd: overtimeMins === 0,
        });
        if (overtimeMins > 0) {
          const otEnd = wEnd + overtimeMins;
          bars.push({
            key: "overtime",
            label: "Over time",
            className: "img4-seg-overtime",
            leftPct: r,
            widthPct: Math.max(3, toPct(otEnd) - r),
            durationMins: overtimeMins,
            timeRange: `${formatMinClock(wEnd)} – ${formatMinClock(otEnd)}`,
            capEnd: true,
          });
        }
      }
    }
  }

  return (
    <div className="img4-timeline-wrap">
      <div className="img4-axis-row" aria-hidden="true">
        {axisLabels.map((lbl) => (
          <span key={lbl}>{lbl}</span>
        ))}
      </div>
      <div
        className="img4-timeline-track img4-timeline-positioned"
        role="img"
        aria-label={bars.map((b) => `${b.label}: ${durationLabel(b.durationMins)}`).join(", ") || "No attendance logged"}
      >
        {bars.map((bar) => (
          <div
            key={bar.key}
            className={`img4-segment img4-seg-abs ${bar.className} ${bar.capStart ? "has-cap-start" : ""} ${bar.capEnd ? "has-cap-end" : ""}`}
            style={{ left: `${bar.leftPct}%`, width: `${bar.widthPct}%` }}
            onMouseEnter={() => setHoveredKey(bar.key)}
            onMouseLeave={() => setHoveredKey(null)}
            title={`${bar.label}: ${bar.timeRange} (${durationLabel(bar.durationMins)})`}
          >
            {bar.widthPct >= 6.5 && <span className="img4-segment-text">{bar.label}</span>}
            {hoveredKey === bar.key && (
              <div className="img4-tooltip" role="tooltip">
                <strong>{bar.label}</strong>
                <span>
                  {bar.timeRange} ({durationLabel(bar.durationMins)})
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmployeeAttendanceDetail({
  employeeId,
  onClose,
  onEmployeeChange,
}: {
  employeeId: number;
  onClose: () => void;
  onEmployeeChange: (employeeId: number) => void;
}) {
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [showDetails, setShowDetails] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setDetail(null);
    try {
      const response = await api<DetailResponse>(`/api/employees/${employeeId}/attendance?month=${month}`);
      setDetail(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Attendance details could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [employeeId, month]);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredDays = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list = (detail?.days ?? []).filter((day) => {
      const matchesStatus = status === "all" || day.status === status;
      const matchesSearch = !query || `${formatDate(day.date)} ${day.status} ${day.policyReason} ${day.holidayName ?? ""}`.toLowerCase().includes(query);
      return matchesStatus && matchesSearch;
    });
    const today = detail?.today ?? "";
    // Show Today & past days in descending order first (like Image 4), followed by upcoming days ascending
    return [...list].sort((a, b) => {
      const aFuture = today ? a.date > today : false;
      const bFuture = today ? b.date > today : false;
      if (aFuture !== bFuture) return aFuture ? 1 : -1;
      return aFuture ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date);
    });
  }, [detail?.days, detail?.today, search, status]);

  function shiftMonth(offset: number) {
    const [year, monthNumber] = month.split("-").map(Number);
    const shifted = new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
    setMonth(shifted.toISOString().slice(0, 7));
  }

  const statCards = detail ? [
    { label: "Day off", current: detail.stats.current.dayOff, previous: detail.stats.previous.dayOff, minutes: false },
    { label: "Late clock-in", current: detail.stats.current.lateClockIn, previous: detail.stats.previous.lateClockIn, minutes: false },
    { label: "Late clock-out", current: detail.stats.current.lateClockOut, previous: detail.stats.previous.lateClockOut, minutes: false },
    { label: "No clock-out", current: detail.stats.current.noClockOut, previous: detail.stats.previous.noClockOut, minutes: false },
    { label: "Off time quota", current: detail.stats.current.offTimeQuotaMinutes, previous: detail.stats.previous.offTimeQuotaMinutes, minutes: true },
    { label: "Absent", current: detail.stats.current.absent, previous: detail.stats.previous.absent, minutes: false },
  ] : [];

  return (
    <div className="modal-backdrop employee-attendance-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="employee-attendance-panel img4-panel" role="dialog" aria-modal="true" aria-labelledby="employee-attendance-title">
        <div className="img4-topbar">
          <div className="img4-pager">
            <button
              type="button"
              className="img4-circle-btn"
              disabled={!detail?.previousEmployeeId}
              onClick={() => detail?.previousEmployeeId && onEmployeeChange(detail.previousEmployeeId)}
              aria-label="Previous employee"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="img4-circle-btn"
              disabled={!detail?.nextEmployeeId}
              onClick={() => detail?.nextEmployeeId && onEmployeeChange(detail.nextEmployeeId)}
              aria-label="Next employee"
            >
              <ChevronRight size={16} />
            </button>
            <span className="img4-pager-text">
              {detail ? `${detail.employeeIndex} out of ${detail.visibleEmployeeCount}` : "Loading…"}
            </span>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close attendance detail">
            <X size={20} />
          </button>
        </div>

        <div className="img4-scroll-body">
        <header className="img4-header">
          <div className="img4-identity">
            <UserAvatar
              user={{ name: detail?.employee.name ?? "Employee", photoUrl: detail?.employee.photoUrl }}
              className="img4-avatar"
            />
            <div className="img4-identity-copy">
              <h2 id="employee-attendance-title">{detail?.employee.name ?? "Loading employee…"}</h2>
              <div className="img4-meta-grid">
                <div>
                  <small>Role</small>
                  <strong>{detail ? (detail.employee.position || roleLabel(detail.employee)) : "—"}</strong>
                </div>
                <div>
                  <small>Employee ID</small>
                  <strong>#{detail?.employee.employeeId ?? "—"}</strong>
                </div>
                <div>
                  <small>Phone Number</small>
                  <span className="img4-phone-pill">{detail?.employee.phone || "Not set"}</span>
                </div>
              </div>
            </div>
          </div>
          <div className="img4-header-actions">
            <button
              type="button"
              className="img4-btn-outline"
              onClick={() => setShowDetails((prev) => !prev)}
            >
              {showDetails ? "Hide Details" : "View Details"}
            </button>
            <button
              type="button"
              className="img4-btn-primary"
              onClick={() => void load()}
              title="Refresh attendance log"
            >
              <CalendarPlus size={15} /> Refresh Attendance
            </button>
            <div className="img4-more-wrap">
              <button
                type="button"
                className="img4-btn-icon"
                aria-label="More options"
                onClick={() => setMoreOpen((prev) => !prev)}
              >
                <MoreHorizontal size={16} />
              </button>
              {moreOpen && (
                <div className="img4-more-menu">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDetails((prev) => !prev);
                      setMoreOpen(false);
                    }}
                  >
                    {showDetails ? "Hide employee details" : "Show employee details"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void load();
                      setMoreOpen(false);
                    }}
                  >
                    Reload month data
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onClose();
                    }}
                  >
                    Close panel
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {showDetails && detail && (
          <div className="img4-details-drawer">
            <div><small>Department</small><strong>{detail.employee.department || "Unassigned"}</strong></div>
            <div><small>Team</small><strong>{detail.employee.team || "Unassigned"}</strong></div>
            <div><small>Employment Type</small><strong style={{ textTransform: "capitalize" }}>{detail.employee.employmentType}</strong></div>
            <div><small>Scheduled Shift</small><strong>{detail.scheduledStart} – {detail.scheduledEnd} ({detail.timezone})</strong></div>
          </div>
        )}

        {loading ? <LoadingState /> : error ? (
          <div className="form-error-banner" role="alert">{error}</div>
        ) : detail ? (
          <>
            <div className="img4-kpi-strip">
              {statCards.map((card) => {
                const delta = comparisonParts(card.current, card.previous, card.minutes);
                return (
                  <article className="img4-kpi-cell" key={card.label}>
                    <span className="img4-kpi-label">{card.label}</span>
                    <strong className="img4-kpi-value">
                      {card.minutes ? durationLabel(card.current) : card.current}
                    </strong>
                    <small className="img4-kpi-delta">
                      <span className={`img4-delta-${delta.tone}`}>{delta.prefix}</span>{" "}
                      <span>{delta.suffix}</span>
                    </small>
                  </article>
                );
              })}
            </div>

            <div className="img4-controls-bar">
              <div className="img4-month-nav">
                <CustomMonthPicker value={month} onChange={setMonth} align="left" compact />
                <div className="img4-month-arrows">
                  <button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                    <ChevronLeft size={15} />
                  </button>
                  <button type="button" onClick={() => shiftMonth(1)} aria-label="Next month">
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
              <div className="img4-filter-controls">
                <label className="att-search-pill">
                  <Search size={14} />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search"
                  />
                </label>
                <CustomSelect
                  className="att-status-select"
                  searchable={false}
                  ariaLabel="Filter status"
                  value={status}
                  onChange={setStatus}
                  options={[
                    { value: "all", label: "All Status" },
                    { value: "present", label: "Present" },
                    { value: "late", label: "Late" },
                    { value: "no_clock_out", label: "No clock-out" },
                    { value: "day_off", label: "Day off" },
                    { value: "absent", label: "Absent" },
                    { value: "upcoming", label: "Upcoming" },
                  ]}
                />
              </div>
            </div>

            <div className="img4-day-list">
              {filteredDays.length ? filteredDays.map((day) => (
                <article className="img4-day-card" key={day.date}>
                  <div className="img4-day-card-head">
                    <div className="img4-day-title">
                      <strong>{formatDayLabel(day.date, detail.today)}</strong>
                      <span>
                        {formatDate(day.date)} · {day.holidayName || (day.policyReason === "sunday" ? "Sunday weekly off" : day.policyReason === "second_saturday" ? "Second Saturday" : "Scheduled workday")}
                      </span>
                    </div>
                    <StatusPill status={day.status} />
                  </div>
                  <div className="img4-day-card-body">
                    <div className="img4-clock-col">
                      <small>Clock-in</small>
                      <strong>{day.clockIn ? formatTime(day.clockIn, detail.timezone) : "—"}</strong>
                    </div>
                    <Timeline day={day} timezone={detail.timezone} />
                    <div className="img4-clock-col">
                      <small>Clock-out</small>
                      <strong>{day.clockOut ? formatTime(day.clockOut, detail.timezone) : "—"}</strong>
                    </div>
                    <div className="img4-clock-col">
                      <small>Duration</small>
                      <strong>{day.durationMinutes !== null ? durationLabel(day.durationMinutes) : "—"}</strong>
                    </div>
                  </div>
                </article>
              )) : (
                <div className="attendance-day-empty">No days match this month, search, and status filter.</div>
              )}
            </div>
          </>
        ) : null}
        </div>
      </section>
    </div>
  );
}
