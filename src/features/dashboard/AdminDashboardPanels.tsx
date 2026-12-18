import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, CheckCircle2, Clock3 } from "lucide-react";
import type { Dashboard, Leave, NotifyFn, Section } from "../../types";
import { api, formatDate, formatTime, shortEmployeeId } from "../../services/api";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";

type ActivePerson = NonNullable<Dashboard["activePeople"]>[number];

export function AdminAttendanceStatus({
  people,
  onEmployeeClick,
}: {
  people: ActivePerson[];
  onEmployeeClick: (employeeId: number) => void;
}) {
  const active = people.filter((person) => person.workdayActivity === "active");
  const inactive = people.filter((person) =>
    person.workdayActivity === "on_break" || person.workdayActivity === "checked_out"
  );
  const groups = [
    { key: "active", title: "Active people", detail: "Checked in and working right now", people: active, icon: <CheckCircle2 size={17} /> },
    { key: "activity", title: "Workday activity", detail: "Employees on break or checked out today", people: inactive, icon: <Clock3 size={17} /> },
  ];

  return (
    <section className="panel admin-attendance-status" aria-label="Today's workday status">
      <div className="panel-heading">
        <div>
          <h2>Today's workday status</h2>
          <p>Active people are working now; workday activity includes breaks and completed sessions.</p>
        </div>
      </div>
      <div className="admin-attendance-status-grid">
        {groups.map((group) => (
          <section className={`admin-attendance-status-group is-${group.key}`} key={group.key}>
            <div className="admin-attendance-status-heading">
              <span>{group.icon}{group.title}</span>
              <strong>{group.people.length}</strong>
            </div>
            <p>{group.detail}</p>
            {group.people.length ? (
              <div className="admin-attendance-status-list">
                {group.people.map((person) => {
                  const isOnBreak = person.workdayActivity === "on_break";
                  const isCheckedOut = person.workdayActivity === "checked_out";
                  return (
                    <button
                      className="admin-attendance-status-person"
                      key={person.id}
                      onClick={() => onEmployeeClick(person.id)}
                      type="button"
                    >
                      <UserAvatar user={{ name: person.name, photoUrl: person.photoUrl }} className="table-avatar" />
                      <span className="admin-attendance-status-person-copy">
                        <strong>{person.name}</strong>
                        <small>{shortEmployeeId(person.employeeId) || person.position || "Employee"}</small>
                      </span>
                      <span className="admin-attendance-status-time">
                        {isOnBreak
                          ? "On break"
                          : isCheckedOut
                            ? `Checked out ${formatTime(person.todayCheckOut)}`
                            : `Working since ${formatTime(person.todayCheckIn)}`}
                      </span>
                      <StatusPill status={isOnBreak ? "On break" : isCheckedOut ? "Checked out" : "Working"} />
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="admin-dashboard-empty">No employees in this status today.</p>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

export function AdminOpenCheckinsCard({
  people,
  onEmployeeClick,
}: {
  people: ActivePerson[];
  onEmployeeClick: (employeeId: number) => void;
}) {
  const openCheckins = people.filter((person) => person.todayCheckIn && !person.todayCheckOut);

  return (
    <section className="panel admin-open-checkins" aria-label="Employees checked in but not checked out">
      <div className="panel-heading">
        <div>
          <h2>Checked in but not checked out</h2>
          <p>Employees with an open attendance session today.</p>
        </div>
        <strong>{openCheckins.length}</strong>
      </div>
      {openCheckins.length ? (
        <div className="admin-attendance-status-list">
          {openCheckins.map((person) => (
            <button
              className="admin-attendance-status-person"
              key={person.id}
              onClick={() => onEmployeeClick(person.id)}
              type="button"
            >
              <UserAvatar user={{ name: person.name, photoUrl: person.photoUrl }} className="table-avatar" />
              <span className="admin-attendance-status-person-copy">
                <strong>{person.name}</strong>
                <small>{shortEmployeeId(person.employeeId) || person.position || "Employee"}</small>
              </span>
              <span className="admin-attendance-status-time">
                Checked in {formatTime(person.todayCheckIn)}
              </span>
              <StatusPill status={person.workdayActivity === "on_break" ? "On break" : "Check-out pending"} />
            </button>
          ))}
        </div>
      ) : (
        <p className="admin-dashboard-empty">No employees are waiting to check out today.</p>
      )}
    </section>
  );
}

export function AdminNotAtWorkCard({
  people,
  onEmployeeClick,
}: {
  people: ActivePerson[];
  onEmployeeClick: (employeeId: number) => void;
}) {
  const notCheckedIn = people.filter((person) => person.workdayActivity === "not_checked_in");

  return (
    <section className="panel admin-workday-followup" aria-label="People not checked in today">
      <div className="panel-heading">
        <div>
          <h2>Not checked in today</h2>
          <p>Employees with no attendance check-in recorded today.</p>
        </div>
        <strong>{notCheckedIn.length}</strong>
      </div>
      {notCheckedIn.length ? (
        <div className="admin-attendance-status-list">
          {notCheckedIn.map((person) => (
            <button
              className="admin-attendance-status-person"
              key={person.id}
              onClick={() => onEmployeeClick(person.id)}
              type="button"
            >
              <UserAvatar user={{ name: person.name, photoUrl: person.photoUrl }} className="table-avatar" />
              <span className="admin-attendance-status-person-copy">
                <strong>{person.name}</strong>
                <small>{shortEmployeeId(person.employeeId) || person.position || "Employee"}</small>
              </span>
              <span className="admin-attendance-status-time">No check-in recorded</span>
              <StatusPill status="Not checked in" />
            </button>
          ))}
        </div>
      ) : (
        <p className="admin-dashboard-empty">No employees without a check-in today.</p>
      )}
    </section>
  );
}

export function AdminLeaveCards({
  today,
  notify,
  onNavigate,
}: {
  today: string;
  notify: NotifyFn;
  onNavigate: (section: Section) => void;
}) {
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadLeaves = useCallback(async () => {
    try {
      setLeaves(await api<Leave[]>("/api/leave"));
      setLoadError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Leave information could not be loaded.";
      setLoadError(message);
      notify(message, "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadLeaves();
    const interval = window.setInterval(() => void loadLeaves(), 15_000);
    const onRealtime = () => void loadLeaves();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadLeaves();
      }
    };
    window.addEventListener("metaminds:realtime-update", onRealtime);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("metaminds:realtime-update", onRealtime);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onVisibilityChange);
    };
  }, [loadLeaves]);

  const relevantLeaves = useMemo(
    () => leaves
      .filter((leave) => leave.status === "approved" || leave.status === "pending")
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.name || "").localeCompare(b.name || "")),
    [leaves]
  );
  const todayLeaves = relevantLeaves.filter((leave) => leave.startDate <= today && leave.endDate >= today);
  const futureLeaves = relevantLeaves.filter((leave) => leave.startDate > today);
  const cards = [
    { key: "today", title: "Today’s leaves", detail: "Employees on approved or pending leave today", rows: todayLeaves },
    { key: "future", title: "Future leaves", detail: "Upcoming approved or pending leave", rows: futureLeaves },
  ];

  return (
    <div className="admin-leave-cards">
      {cards.map((card) => (
        <section className="panel admin-leave-card" key={card.key}>
          <div className="panel-heading">
            <div>
              <h2>{card.title}</h2>
              <p>{card.detail}</p>
            </div>
            <button className="text-button" onClick={() => onNavigate("leave")} type="button">
              View leaves <ArrowUpRight size={15} />
            </button>
          </div>
          {loading ? (
            <p className="admin-dashboard-empty">Loading leaves…</p>
          ) : loadError ? (
            <p className="admin-dashboard-empty" role="alert">{loadError}</p>
          ) : card.rows.length ? (
            <div className="admin-leave-list">
              {card.rows.map((leave) => (
                <div className="admin-leave-row" key={leave.id}>
                  <span className="admin-leave-date">{formatDate(leave.startDate)}{leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate)}` : ""}</span>
                  <span className="admin-leave-person">
                    <strong>{leave.name || leave.employeeId || "Employee"}</strong>
                    <small>{leave.leaveType}</small>
                  </span>
                  <StatusPill status={leave.status} />
                </div>
              ))}
            </div>
          ) : (
            <p className="admin-dashboard-empty">No {card.key === "today" ? "leaves today" : "upcoming leaves"}.</p>
          )}
        </section>
      ))}
    </div>
  );
}
