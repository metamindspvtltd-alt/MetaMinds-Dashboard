import { useId, useState } from "react";
import { createPortal } from "react-dom";
import type { Attendance } from "../../types";
import { formatDate, formatTime, durationLabel, shortEmployeeId } from "../../services/api";
import { EmptyState } from "../../components/ui/EmptyState";
import { UserAvatar } from "../../components/ui/UserAvatar";

export interface AttendanceTableProps {
  rows: Attendance[];
  own?: boolean;
  timezone?: string;
  ownName?: string;
  ownEmployeeId?: string | null;
  ownPosition?: string | null;
  ownPhotoUrl?: string | null;
  expectedMinutes?: number;
  onEmployeeClick?: (employeeRowId: number) => void;
}

const SHIFT_START_MIN = 10 * 60; // 10:00 AM
const LATE_GRACE_MIN = 15; // 15-minute grace (after 10:15 AM is late)
const RHYTHM_SLOTS = 20; // 20 x 30m vertical capsules = 10h canvas (10:00 AM -> 8:00 PM)
const RHYTHM_CADENCE = [31, 34, 32, 35, 33, 35, 32, 34];

function timeMinutes(value?: string | null, timezone?: string) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(timezone ? { timeZone: timezone } : {}),
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function CircularProgressRing({ percentage, complete, active }: { percentage: number; complete: boolean; active: boolean }) {
  const size = 48;
  const strokeWidth = 4.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percentage));
  const offset = circumference - (clamped / 100) * circumference;

  const tone = complete
    ? "is-complete"
    : clamped >= 75
    ? "is-indigo"
    : active || clamped > 0
    ? "is-cyan"
    : "is-empty";

  return (
    <div className={`att-ring-wrap ${tone}`} title={`${clamped}% of 8h shift target`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className="att-ring-bg"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={strokeWidth}
        />
        <circle
          className="att-ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="att-ring-label">{clamped}%</span>
    </div>
  );
}

type RhythmSlotKind = "idle" | "late" | "work" | "break" | "overtime";

function formatSlotClock(minutesFromMidnight: number): string {
  const norm = ((minutesFromMidnight % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const suffix = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

type HoveredBarTooltip = {
  index: number;
  kind: RhythmSlotKind;
  headline: string;
  slotWindow: string;
  detail: string;
  x: number;
  y: number;
  placeBelow: boolean;
};

function ShiftRhythmChart({
  uid,
  isLive,
  startMinutes,
  lateMinutes,
  workingMinutes,
  breakMinutes,
  overtimeMinutes,
  checkInLabel,
  checkOutLabel,
  tooltip,
}: {
  uid: string;
  isLive: boolean;
  startMinutes: number | null;
  lateMinutes: number;
  workingMinutes: number;
  breakMinutes: number;
  overtimeMinutes: number;
  checkInLabel: string;
  checkOutLabel: string;
  tooltip: string;
}) {
  const [hoveredBar, setHoveredBar] = useState<HoveredBarTooltip | null>(null);
  const W = 320;
  const H = 46;
  const baseBottom = H - 3;
  const pitch = W / RHYTHM_SLOTS; // 16px per 30m slot
  const barW = 10.5;
  const barOffsetX = (pitch - barW) / 2;

  const isEveningShift = startMinutes !== null && startMinutes >= 17 * 60;
  const lateSlots = !isEveningShift && lateMinutes > 0
    ? Math.max(1, Math.min(8, Math.round(lateMinutes / 30)))
    : 0;
  const startSlot = startMinutes === null
    ? 0
    : isEveningShift
    ? Math.max(8, RHYTHM_SLOTS - Math.max(1, Math.round((workingMinutes + overtimeMinutes + breakMinutes) / 30)))
    : lateSlots > 0
    ? lateSlots
    : Math.max(0, Math.min(RHYTHM_SLOTS - 2, Math.floor(Math.max(0, startMinutes - SHIFT_START_MIN) / 30)));

  const activeWorkSlots = workingMinutes > 0 ? Math.max(1, Math.round(workingMinutes / 30)) : 0;
  const otSlots = overtimeMinutes > 0 ? Math.max(1, Math.round(overtimeMinutes / 30)) : 0;
  const breakSlots = breakMinutes > 0 && activeWorkSlots >= 2
    ? Math.max(1, Math.min(2, Math.round(breakMinutes / 30)))
    : 0;

  const workEndIdx = Math.min(RHYTHM_SLOTS, startSlot + activeWorkSlots + breakSlots);
  const otEndIdx = Math.min(RHYTHM_SLOTS, workEndIdx + otSlots);
  const breakStartIdx = breakSlots > 0
    ? Math.min(
        Math.max(startSlot + 1, startSlot + Math.floor((activeWorkSlots + breakSlots) * 0.52)),
        Math.max(startSlot + 1, workEndIdx - breakSlots),
      )
    : -1;
  const breakEndIdx = breakStartIdx >= 0 ? breakStartIdx + breakSlots : -1;

  const slots: Array<{ kind: RhythmSlotKind; height: number; isTip: boolean }> = [];
  const lastFilledIdx = otEndIdx > startSlot ? otEndIdx - 1 : workEndIdx - 1;

  for (let i = 0; i < RHYTHM_SLOTS; i += 1) {
    let kind: RhythmSlotKind = "idle";
    let height = 7;

    if (startMinutes !== null) {
      if (i < lateSlots) {
        kind = "late";
        height = 15;
      } else if (breakStartIdx >= 0 && i >= breakStartIdx && i < breakEndIdx) {
        kind = "break";
        height = 20;
      } else if (i >= startSlot && i < workEndIdx) {
        kind = "work";
        height = RHYTHM_CADENCE[i % RHYTHM_CADENCE.length];
      } else if (otSlots > 0 && i >= workEndIdx && i < otEndIdx) {
        kind = "overtime";
        height = 40;
      }
    }

    slots.push({ kind, height, isTip: isLive && i === lastFilledIdx && kind !== "idle" });
  }

  const workGradId = `${uid}-work`;
  const otGradId = `${uid}-ot`;
  const targetLineX = 16 * pitch; // 6:00 PM = 8h standard milestone boundary

  function barInfoFor(index: number, kind: RhythmSlotKind) {
    const slotStartMin = SHIFT_START_MIN + index * 30;
    const slotWindow = isEveningShift && kind !== "idle"
      ? `Shift ${checkInLabel} – ${checkOutLabel}`
      : `${formatSlotClock(slotStartMin)} – ${formatSlotClock(slotStartMin + 30)}`;
    if (kind === "work") {
      return {
        headline: isLive ? "Active work" : "Working",
        slotWindow,
        detail: `Worked: ${durationLabel(workingMinutes)} · ${checkInLabel} – ${checkOutLabel}`,
      };
    }
    if (kind === "break") {
      return {
        headline: "Break",
        slotWindow,
        detail: `${breakMinutes}m tracked break during shift`,
      };
    }
    if (kind === "overtime") {
      return {
        headline: "Overtime (>8h)",
        slotWindow,
        detail: `+${durationLabel(overtimeMinutes)} beyond standard 8h target`,
      };
    }
    if (kind === "late") {
      return {
        headline: "Late arrival",
        slotWindow,
        detail: `Checked in ${checkInLabel} (+${lateMinutes}m after 10:00 am)`,
      };
    }
    return {
      headline: "No activity",
      slotWindow,
      detail: tooltip || "No attendance logged in this interval",
    };
  }

  function showBarTooltip(index: number, kind: RhythmSlotKind, targetEl: SVGGraphicsElement) {
    const rect = targetEl.getBoundingClientRect();
    const rawX = rect.left + rect.width / 2;
    const clampedX = Math.max(130, Math.min(window.innerWidth - 130, rawX));
    const placeBelow = rect.top < 110;
    const y = placeBelow ? rect.bottom + 8 : rect.top - 8;
    setHoveredBar({
      index,
      kind,
      ...barInfoFor(index, kind),
      x: clampedX,
      y,
      placeBelow,
    });
  }

  return (
    <div
      className="shift-rhythm-shell"
      aria-label={tooltip}
      onMouseLeave={() => setHoveredBar(null)}
    >
      <svg
        className="shift-rhythm-svg"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={tooltip || "Shift timeline"}
      >
        <defs>
          <linearGradient id={workGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={isLive ? "#06b6d4" : "#6366f1"} />
            <stop offset="100%" stopColor={isLive ? "#2563eb" : "#3b82f6"} />
          </linearGradient>
          <linearGradient id={otGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#f43f5e" />
            <stop offset="100%" stopColor="#db2777" />
          </linearGradient>
        </defs>

        {/* Subtle 8h target crest guide and baseline */}
        <line x1="0" y1={baseBottom - 34} x2={targetLineX} y2={baseBottom - 34} stroke="#e2e8f0" strokeWidth="1" strokeDasharray="3 4" />
        <line x1="0" y1={baseBottom} x2={W} y2={baseBottom} stroke="#e2e8f0" strokeWidth="1" />

        {/* Vertical 2-hour guide ticks (12p, 2p, 4p) */}
        {[4, 8, 12].map((slotIdx) => (
          <line
            key={slotIdx}
            x1={slotIdx * pitch}
            y1={5}
            x2={slotIdx * pitch}
            y2={baseBottom}
            stroke="#eef2f6"
            strokeWidth="1"
          />
        ))}

        {/* 6:00 PM standard 8h end milestone rule */}
        <line
          x1={targetLineX}
          y1={2}
          x2={targetLineX}
          y2={H - 1}
          stroke="#6366f1"
          strokeWidth="1.3"
          strokeDasharray="3 3"
          strokeOpacity="0.65"
        />

        {/* 20 Vertical Shift Capsule Bars + interactive hitboxes */}
        {slots.map((slot, i) => {
          const x = i * pitch + barOffsetX;
          const y = baseBottom - slot.height;
          const isHovered = hoveredBar?.index === i;
          const fill =
            slot.kind === "work"
              ? `url(#${workGradId})`
              : slot.kind === "overtime"
              ? `url(#${otGradId})`
              : slot.kind === "break"
              ? "#f59e0b"
              : slot.kind === "late"
              ? "#fb7185"
              : "#e2e8f0";

          return (
            <g
              key={i}
              className="shift-rhythm-slot"
              data-slot-index={i}
              data-slot-kind={slot.kind}
              onMouseEnter={(event) => showBarTooltip(i, slot.kind, event.currentTarget)}
            >
              <rect
                className="shift-rhythm-hitbox"
                x={i * pitch}
                y="0"
                width={pitch}
                height={H}
                fill="transparent"
              />
              <rect
                className={`shift-rhythm-bar is-${slot.kind} ${slot.isTip ? "is-live-tip" : ""} ${isHovered ? "is-hovered" : ""}`}
                x={x}
                y={y}
                width={barW}
                height={slot.height}
                rx="4"
                fill={fill}
                fillOpacity={slot.kind === "idle" && !isHovered ? 0.72 : 1}
              />
              {slot.kind === "late" && (
                <rect x={x} y={y} width={barW} height="3.5" rx="1.75" fill="#dc2626" />
              )}
              {slot.isTip && (
                <circle
                  cx={x + barW / 2}
                  cy={Math.max(4, y - 4)}
                  r="3"
                  fill="#06b6d4"
                  stroke="#ffffff"
                  strokeWidth="1.5"
                />
              )}
            </g>
          );
        })}
      </svg>
      {hoveredBar &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={`shift-bar-tooltip is-${hoveredBar.kind} ${hoveredBar.placeBelow ? "is-below" : ""}`}
            role="tooltip"
            style={{ left: `${hoveredBar.x}px`, top: `${hoveredBar.y}px` }}
          >
            <div className="shift-bar-tooltip-head">
              <span className={`att-dot is-${hoveredBar.kind}`} aria-hidden="true" />
              <strong>{hoveredBar.headline}</strong>
              <span className="shift-bar-tooltip-time">{hoveredBar.slotWindow}</span>
            </div>
            <p>{hoveredBar.detail}</p>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function AttendanceTable({
  rows,
  own = false,
  timezone,
  ownName = "My attendance",
  ownEmployeeId,
  ownPosition,
  ownPhotoUrl,
  expectedMinutes = 480,
  onEmployeeClick,
}: AttendanceTableProps) {
  const baseUid = useId().replace(/:/g, "");

  if (!rows.length) {
    return (
      <EmptyState
        title="No attendance records"
        detail="Check-in records will appear here after staff activity."
      />
    );
  }

  return (
    <div
      className={`attendance-board ${own ? "attendance-board-own" : ""}`}
      role="table"
      aria-label={own ? "Recent attendance" : "Today's attendance"}
    >
      <div className="attendance-board-header" role="row">
        {!own && <span role="columnheader">Staff member</span>}
        <span role="columnheader">Date</span>
        <span role="columnheader" className="att-timeline-colhead">
          <span>Shift Timeline (10a–6p)</span>
          <span className="att-hour-ruler" aria-hidden="true">
            <span>10a</span>
            <span>12p</span>
            <span>2p</span>
            <span>4p</span>
            <span>6p</span>
          </span>
        </span>
        <span role="columnheader">Check in</span>
        <span role="columnheader">Check out</span>
        <span role="columnheader">Duration</span>
        <span role="columnheader" style={{ textAlign: "center" }}>Progress</span>
      </div>

      <div className="attendance-board-legendbar" aria-label="Timeline legend">
        <span><i className="att-dot is-work" /> Working</span>
        <span><i className="att-dot is-break" /> Break</span>
        <span><i className="att-dot is-overtime" /> Overtime (&gt;8h)</span>
        <span><i className="att-dot is-late" /> Late (&gt;10:15 AM)</span>
      </div>

      <div className="attendance-board-scroll">
        {rows.map((row, rowIndex) => {
          const name = own ? ownName : row.name || "Employee";
          const position = own ? ownPosition : row.position;
          const employeeId = own ? ownEmployeeId : row.employeeId;
          const shortId = shortEmployeeId(employeeId);
          const photoUrl = own ? ownPhotoUrl : row.photoUrl;
          const isLive = !row.checkOut;

          const breakMinutes = row.breakMinutes ?? 0;
          const liveElapsedMins = isLive && row.checkIn
            ? Math.max(0, Math.round((Date.now() - Date.parse(row.checkIn)) / 60000) - breakMinutes)
            : 0;
          const effectiveWorked = row.workedMinutes !== null && row.workedMinutes !== undefined
            ? row.workedMinutes
            : row.activeWorkMinutes ?? liveElapsedMins;

          const calculatedPercentage = Math.min(100, Math.round((effectiveWorked / expectedMinutes) * 100));
          const percentage = row.progress?.percentage ?? calculatedPercentage;
          const complete = row.progress?.complete ?? (!isLive && percentage >= 100);

          const startMinutes = timeMinutes(row.checkIn, timezone);
          const lateMinutes = startMinutes !== null && startMinutes > SHIFT_START_MIN + LATE_GRACE_MIN
            ? startMinutes - SHIFT_START_MIN
            : 0;

          const overtimeMinutes = Math.max(0, effectiveWorked - expectedMinutes);
          const workingMinutes = Math.max(0, effectiveWorked - overtimeMinutes);

          const roleSubtitle = position || (row.role === "team_lead" ? "Team Lead" : row.role === "hr" ? "Human Resources" : "Employee");
          const clickableId = !own && row.employeeRowId && onEmployeeClick ? row.employeeRowId : null;
          const tooltip = [
            `Working: ${durationLabel(workingMinutes)}`,
            breakMinutes > 0 ? `Break: ${durationLabel(breakMinutes)}` : null,
            overtimeMinutes > 0 ? `Overtime: ${durationLabel(overtimeMinutes)}` : null,
            lateMinutes > 0 ? `Late check-in (+${lateMinutes}m after 10:00 AM)` : null,
          ].filter(Boolean).join(" · ");

          return (
            <div
              className={`attendance-board-row ${clickableId ? "is-clickable" : ""}`}
              role="row"
              tabIndex={clickableId ? 0 : undefined}
              key={`${row.employeeId || "own"}-${row.date}`}
              onClick={() => clickableId && onEmployeeClick?.(clickableId)}
              onKeyDown={(event) => {
                if (!clickableId) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onEmployeeClick?.(clickableId);
                }
              }}
            >
              {!own && (
                <div className="attendance-board-person" role="cell">
                  <UserAvatar
                    user={{ name, photoUrl }}
                    className="attendance-board-avatar"
                  />
                  <span>
                    <strong className="emp-name-with-id">
                      <span>{name}</span>
                      {shortId && <span className="emp-short-id">{shortId}</span>}
                    </strong>
                    <small title={roleSubtitle}>{roleSubtitle}</small>
                  </span>
                </div>
              )}
              <div className="attendance-board-date" role="cell">
                <strong>{formatDate(row.date)}</strong>
                <small className={isLive ? "is-live-text" : lateMinutes > 0 ? "is-late-text" : ""}>
                  {isLive ? "In progress" : lateMinutes > 0 ? `Completed · +${lateMinutes}m late` : "Completed"}
                </small>
              </div>
              <div className="attendance-board-timeline" role="cell">
                <ShiftRhythmChart
                  uid={`${baseUid}-${rowIndex}`}
                  isLive={isLive}
                  startMinutes={startMinutes}
                  lateMinutes={lateMinutes}
                  workingMinutes={workingMinutes}
                  breakMinutes={breakMinutes}
                  overtimeMinutes={overtimeMinutes}
                  checkInLabel={formatTime(row.checkIn, timezone)}
                  checkOutLabel={row.checkOut ? formatTime(row.checkOut, timezone) : "In progress"}
                  tooltip={tooltip}
                />
              </div>
              <div className="attendance-board-time" role="cell">
                <strong>{formatTime(row.checkIn, timezone)}</strong>
              </div>
              <div className="attendance-board-time" role="cell">
                <strong>{formatTime(row.checkOut, timezone)}</strong>
              </div>
              <div className="attendance-board-duration" role="cell">
                <strong>{row.workedMinutes !== null ? durationLabel(row.workedMinutes) : durationLabel(effectiveWorked)}</strong>
                {breakMinutes > 0 && <small>{breakMinutes}m break</small>}
              </div>
              <div className="attendance-board-progress" role="cell">
                <CircularProgressRing percentage={percentage} complete={complete} active={isLive} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
