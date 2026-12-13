import { Fragment, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  HeartPulse,
  LogOut,
  Palmtree,
} from "lucide-react";
import type { Dashboard, Leave, Section } from "../../types";
import { api, formatDate, shortEmployeeId } from "../../services/api";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { classifyIndianCalendarDay } from "../../utils/indianCalendar";

type ActivePerson = NonNullable<Dashboard["activePeople"]>[number];

export interface PlannedAbsencesBoardProps {
  people: ActivePerson[];
  today: string;
  onNavigate: (section: Section) => void;
  onEmployeeClick?: (employeeId: number) => void;
}

type HolidayRow = {
  id: number;
  holidayDate: string;
  name: string;
  kind?: string;
};

const VISIBLE_DAYS = 16;

function addDays(iso: string, offset: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offset));
  return dt.toISOString().slice(0, 10);
}

function formatWindowLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatRoleSubtitle(person: ActivePerson): string {
  if (person.position && person.position.trim()) return person.position;
  if (person.employmentType === "intern") return "Intern";
  if (person.role === "team_lead") return "Team Lead";
  if (person.role === "hr") return "Human Resources";
  if (person.role === "ceo") return "Chief Executive Officer";
  return person.team || "Employee";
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

export function PlannedAbsencesBoard({ people, today, onNavigate, onEmployeeClick }: PlannedAbsencesBoardProps) {
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [holidays, setHolidays] = useState<HolidayRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | "approved" | "pending">("all");
  const [windowOffset, setWindowOffset] = useState(-8);

  useEffect(() => {
    let active = true;
    Promise.all([
      api<Leave[]>("/api/leave").catch(() => []),
      api<HolidayRow[]>("/api/company-holidays").catch(() => []),
    ]).then(([leaveRows, holidayRows]) => {
      if (!active) return;
      setLeaves(leaveRows);
      setHolidays(holidayRows);
    });
    return () => {
      active = false;
    };
  }, []);

  const holidayMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of holidays) map.set(h.holidayDate, h.name);
    return map;
  }, [holidays]);

  const windowStart = useMemo(() => addDays(today, windowOffset), [today, windowOffset]);
  const days = useMemo(() => {
    return Array.from({ length: VISIBLE_DAYS }, (_, idx) => {
      const date = addDays(windowStart, idx);
      return { date, ...classifyIndianCalendarDay(date, holidayMap) };
    });
  }, [holidayMap, windowStart]);

  const windowEnd = days[days.length - 1]?.date ?? today;
  const todayIdx = days.findIndex((day) => day.date === today);
  const centerDate = days[Math.floor(days.length / 2)]?.date ?? today;

  const rows = useMemo(() => {
    const filteredLeaves = leaves.filter((lv) => {
      if (lv.status === "rejected" || lv.status === "cancelled") return false;
      if (statusFilter !== "all" && lv.status !== statusFilter) return false;
      return lv.endDate >= windowStart && lv.startDate <= windowEnd;
    });

    const mapped = people.map((person) => {
      const personLeaves = filteredLeaves.filter(
        (lv) => lv.employeeId === person.employeeId || lv.employeeRowId === person.id
      );
      return { person, personLeaves };
    });

    mapped.sort((a, b) => b.personLeaves.length - a.personLeaves.length);
    return mapped.slice(0, 5);
  }, [leaves, people, statusFilter, windowEnd, windowStart]);

  return (
    <section className="panel pa-board-panel" aria-label="Planned Absences">
      <div className="pa-board-header">
        <h2>Planned Absences</h2>
        <div className="pa-board-actions">
          <div className="pa-date-chip">
            <button
              type="button"
              className="pa-date-arrow"
              onClick={() => setWindowOffset((v) => v - 7)}
              aria-label="Previous week"
              title="Previous week"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="pa-date-current"
              onClick={() => setWindowOffset(-8)}
              title="Jump back to today"
            >
              <CalendarDays size={14} />
              <span>{formatWindowLabel(centerDate)}</span>
            </button>
            <button
              type="button"
              className="pa-date-arrow"
              onClick={() => setWindowOffset((v) => v + 7)}
              aria-label="Next week"
              title="Next week"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <CustomSelect
            className="att-status-select pa-status-select"
            searchable={false}
            ariaLabel="Filter planned absences"
            value={statusFilter}
            onChange={(next) => setStatusFilter(next as "all" | "approved" | "pending")}
            options={[
              { value: "all", label: "Filter" },
              { value: "approved", label: "Approved" },
              { value: "pending", label: "Pending" },
            ]}
          />
          <button type="button" className="pa-pill-btn" onClick={() => onNavigate("leave")}>
            <ArrowUpRight size={14} /> View all
          </button>
        </div>
      </div>

      <div className="pa-grid-wrap">
        <div
          className="pa-grid"
          style={{
            gridTemplateColumns: `205px repeat(${days.length}, minmax(0, 1fr))`,
          }}
        >
          <div className="pa-header-corner" style={{ gridColumn: 1, gridRow: 1 }}>
            Employees
          </div>

          {days.map((day, idx) => {
            const isToday = day.date === today;
            return (
              <div
                key={day.date}
                className={`pa-day-head ${isToday ? "is-today" : ""} ${day.isOff ? "is-off" : ""}`}
                style={{ gridColumn: idx + 2, gridRow: 1 }}
                title={day.holidayName || undefined}
              >
                <span>{day.weekday}</span>
                <strong>{day.dayNum}</strong>
              </div>
            );
          })}

          {todayIdx !== -1 && rows.length > 0 && (
            <div
              className="pa-today-guide"
              aria-hidden="true"
              style={{
                gridColumn: todayIdx + 2,
                gridRow: `2 / ${rows.length + 2}`,
              }}
            />
          )}

          {rows.map(({ person, personLeaves }, rowIdx) => {
            const gridRow = rowIdx + 2;
            return (
              <Fragment key={person.id}>
                {onEmployeeClick ? (
                  <button
                    type="button"
                    className="pa-emp-card is-clickable"
                    style={{ gridColumn: 1, gridRow, textAlign: "left" }}
                    onClick={() => onEmployeeClick(person.id)}
                    aria-label={`Open attendance details for ${person.name}`}
                  >
                    <UserAvatar
                      user={{ name: person.name, photoUrl: person.photoUrl }}
                      className="pa-emp-avatar"
                    />
                    <div className="pa-emp-copy">
                      <strong className="emp-name-with-id">
                        <span>{person.name}</span>
                        {person.employeeId && <span className="emp-short-id">{shortEmployeeId(person.employeeId)}</span>}
                      </strong>
                      <small>{formatRoleSubtitle(person)}</small>
                    </div>
                  </button>
                ) : (
                  <div className="pa-emp-card" style={{ gridColumn: 1, gridRow }}>
                    <UserAvatar
                      user={{ name: person.name, photoUrl: person.photoUrl }}
                      className="pa-emp-avatar"
                    />
                    <div className="pa-emp-copy">
                      <strong className="emp-name-with-id">
                        <span>{person.name}</span>
                        {person.employeeId && <span className="emp-short-id">{shortEmployeeId(person.employeeId)}</span>}
                      </strong>
                      <small>{formatRoleSubtitle(person)}</small>
                    </div>
                  </div>
                )}

                {days.map((day, dayIdx) => (
                  <div
                    key={`${person.id}-${day.date}`}
                    className={`pa-cell ${day.isOff ? "is-off" : ""}`}
                    style={{ gridColumn: dayIdx + 2, gridRow }}
                    title={day.holidayName || undefined}
                  />
                ))}

                {personLeaves.map((lv) => {
                  const clampedStart = lv.startDate < windowStart ? windowStart : lv.startDate;
                  const clampedEnd = lv.endDate > windowEnd ? windowEnd : lv.endDate;
                  const startIdx = days.findIndex((d) => d.date === clampedStart);
                  const endIdx = days.findIndex((d) => d.date === clampedEnd);
                  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return null;

                  const spanDays = endIdx - startIdx + 1;
                  const tone = leaveTone(lv);
                  const label = formatLeaveLabel(lv.leaveType);
                  const statusLabel = lv.status[0].toUpperCase() + lv.status.slice(1);

                  return (
                    <div
                      key={lv.id}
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
    </section>
  );
}
