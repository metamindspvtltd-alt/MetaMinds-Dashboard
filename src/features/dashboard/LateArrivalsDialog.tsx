import { useEffect, useRef } from "react";
import { Clock3, X } from "lucide-react";
import type { LateArrival } from "../../types";
import { durationLabel, formatDate, formatTime, shortEmployeeId } from "../../services/api";
import { EmptyState } from "../../components/ui/EmptyState";
import { UserAvatar } from "../../components/ui/UserAvatar";

export interface LateArrivalsDialogProps {
  open: boolean;
  lateArrivals: LateArrival[];
  scheduledStart: string;
  graceMinutes?: number;
  timezone: string;
  today?: string;
  onClose: () => void;
  onSelectEmployee: (employeeId: number) => void;
}

export function formatShiftClock(hhmm = "10:00", offsetMinutes = 0): string {
  const [hStr, mStr] = hhmm.split(":");
  const hour24 = Number(hStr);
  const minute = Number(mStr);
  if (!Number.isFinite(hour24) || !Number.isFinite(minute)) return hhmm;
  const total = ((hour24 * 60 + minute + offsetMinutes) % 1440 + 1440) % 1440;
  const adjHour24 = Math.floor(total / 60);
  const adjMinute = total % 60;
  const period = adjHour24 >= 12 ? "PM" : "AM";
  const hour12 = adjHour24 % 12 || 12;
  return `${hour12}:${String(adjMinute).padStart(2, "0")} ${period}`;
}

function formatLateOffset(lateMinutes: number): string {
  if (lateMinutes < 60) return `+${lateMinutes}m late`;
  return `+${durationLabel(lateMinutes)} late`;
}

export function LateArrivalsDialog({
  open,
  lateArrivals,
  scheduledStart,
  graceMinutes = 15,
  timezone,
  today,
  onClose,
  onSelectEmployee,
}: LateArrivalsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const outside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = outside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  if (!open) return null;

  const shiftLabel = formatShiftClock(scheduledStart);
  const cutoffLabel = formatShiftClock(scheduledStart, graceMinutes);

  return (
    <dialog
      ref={dialogRef}
      className="late-arrivals-dialog"
      aria-labelledby="late-arrivals-title"
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        onClose();
      }}
    >
      <div className="late-dialog-header">
        <div className="late-dialog-title-group">
          <span className="late-dialog-icon" aria-hidden="true">
            <Clock3 size={19} />
          </span>
          <div>
            <h1 id="late-arrivals-title">Late arrivals today</h1>
            <p>
              Checked in after {cutoffLabel} ({graceMinutes}m grace after {shiftLabel} · {timezone}){today ? ` · ${formatDate(today)}` : ""}
            </p>
          </div>
        </div>
        <div className="late-dialog-header-actions">
          <span className="late-count-pill">
            {lateArrivals.length} {lateArrivals.length === 1 ? "member" : "members"}
          </span>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close late arrivals dialog"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="late-dialog-body">
        {lateArrivals.length ? (
          <div className="late-arrival-list">
            {lateArrivals.map((person) => {
              const shortId = shortEmployeeId(person.employeeId);
              const meta = [person.position, person.team || person.department].filter(Boolean).join(" · ");
              return (
                <button
                  type="button"
                  key={person.id}
                  className="late-arrival-row"
                  onClick={() => onSelectEmployee(person.id)}
                >
                  <div className="late-arrival-person">
                    <UserAvatar
                      user={{ name: person.name, photoUrl: person.photoUrl }}
                      className="late-arrival-avatar"
                    />
                    <div className="late-arrival-copy">
                      <strong className="emp-name-with-id">
                        <span>{person.name}</span>
                        {shortId && <span className="emp-short-id">{shortId}</span>}
                      </strong>
                      <small>{meta || "Active member"}</small>
                    </div>
                  </div>
                  <div className="late-arrival-times">
                    <div>
                      <small>Clock-in</small>
                      <strong>{formatTime(person.checkIn, timezone)}</strong>
                    </div>
                    <div>
                      <small>Clock-out</small>
                      <strong>{person.checkOut ? formatTime(person.checkOut, timezone) : "In progress"}</strong>
                    </div>
                    <span className="late-delay-badge">{formatLateOffset(person.lateMinutes)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="No late arrivals today"
            detail={`Everyone who checked in today arrived by ${cutoffLabel} (${graceMinutes}m grace).`}
            icon={<Clock3 size={22} />}
          />
        )}
      </div>

      <div className="late-dialog-footer">
        <small>Select any member to inspect their full monthly attendance timeline.</small>
        <button type="button" className="button button-secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
