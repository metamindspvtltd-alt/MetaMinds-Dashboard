import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Search, Users } from "lucide-react";
import type { NotifyFn, User } from "../../types";
import { api, formatDate } from "../../services/api";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { EmployeeAttendanceDetail } from "./EmployeeAttendanceDetail";

type DirectoryEmployee = {
  id: number;
  name: string;
  employeeId: string;
  role: string;
  employmentType: string;
  position: string;
  department: string | null;
  team: string | null;
  active: number;
  restrictedAt?: string | null;
  archivedAt?: string | null;
  photoUrl?: string | null;
};

type MyTeamPortalData = {
  fromDate: string;
  toDate: string;
  teams: Array<{
    id: number;
    name: string;
    role: "lead" | "member";
    startDate: string;
    endDate: string;
    lead: { id: number; name: string; employeeId: string; position: string; photoUrl?: string | null } | null;
    members: Array<{ id: number; name: string; employeeId: string; position: string; photoUrl?: string | null }>;
  }>;
  workPlan: Array<{
    id: number;
    teamId: number;
    teamName: string;
    title: string;
    status: string;
    dueDate: string;
    submittedAt?: string | null;
    employeeName: string;
  }>;
};

export interface DirectoryPageProps {
  user: User;
  notify: NotifyFn;
}

export function DirectoryPage({ user, notify }: DirectoryPageProps) {
  const [rows, setRows] = useState<DirectoryEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [myTeam, setMyTeam] = useState<MyTeamPortalData | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const isManagement = user.role === "ceo" || user.role === "hr";
      const isTeamPortal = user.role === "employee" || user.role === "team_lead";
      const [people, teamPortal] = await Promise.all([
        isManagement ? api<DirectoryEmployee[]>("/api/employees") : Promise.resolve([] as DirectoryEmployee[]),
        isTeamPortal ? api<MyTeamPortalData>("/api/my-team") : Promise.resolve(null),
      ]);
      setRows(people);
      setMyTeam(teamPortal);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load employee records.", "error");
    } finally {
      setLoading(false);
    }
  }, [notify, user.role]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = rows.filter((row) =>
    `${row.name} ${row.employeeId} ${row.position} ${row.department ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const sectionRows = filtered.filter((row) => !row.archivedAt && !row.restrictedAt);
  const currentCount = rows.filter((row) => !row.archivedAt && !row.restrictedAt).length;

  return (
    <div className="page-content">
      <PageHeader
        title={user.role === "ceo" || user.role === "hr" ? "Employee database" : "My team"}
        subtitle={
          user.role === "ceo"
            ? "Review employee contact records, identity documents, agreements, and employment details."
            : user.role === "hr"
              ? "Search employee records and review authorized team information."
              : "Review your team roster, assignment dates, and weekly work plan."
        }
        action={user.role === "ceo" || user.role === "hr" ? (
          <span className="count-chip">
            {currentCount} {currentCount === 1 ? "current employee" : "current employees"}
          </span>
        ) : undefined}
      />

      {(user.role === "employee" || user.role === "team_lead") && (
        <section className="my-team-overview" aria-label="My team overview">
          <div className="my-team-overview-heading">
            <div>
              <p className="eyebrow">{user.role === "team_lead" ? "TEAM LEAD" : "EMPLOYEE PORTAL"}</p>
              <h2>{user.role === "team_lead" ? "Your Team Dashboard" : "My Team"}</h2>
              <p>Current team membership, lead, and assigned work for the next seven days.</p>
            </div>
            <span className="count-chip"><CalendarDays size={15} /> 7-day view</span>
          </div>
          {loading ? (
            <LoadingState />
          ) : myTeam?.teams.length ? (
            <div className="my-team-grid">
              {myTeam.teams.map((team) => (
                <article className="panel my-team-card" key={team.id}>
                  <div className="my-team-card-heading">
                    <div>
                      <h3>{team.name}</h3>
                      <span className={`my-team-role is-${team.role}`}>{team.role === "lead" ? "Team Lead" : "Team Member"}</span>
                    </div>
                    <span className="my-team-dates">{formatDate(team.startDate)} – {formatDate(team.endDate)}</span>
                  </div>
                  <div className="my-team-lead">
                    {team.lead ? (
                      <>
                        <UserAvatar user={{ name: team.lead.name, photoUrl: team.lead.photoUrl }} className="tiny-avatar" />
                        <span><small>Team Lead</small><strong>{team.lead.name}</strong></span>
                      </>
                    ) : <span className="muted-cell">Team Lead not assigned</span>}
                  </div>
                  <div className="my-team-roster">
                    <h4>Team members <span>{team.members.length}</span></h4>
                    {team.members.length ? team.members.map((member) => (
                      <div className="my-team-roster-member" key={member.id}>
                        <UserAvatar user={{ name: member.name, photoUrl: member.photoUrl }} className="tiny-avatar" />
                        <span><strong>{member.name}</strong><small>{member.position || member.employeeId}</small></span>
                      </div>
                    )) : <p className="muted-cell">No members are active for this period.</p>}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <section className="panel my-team-empty">
              <EmptyState
                title="No active team assignment"
                detail="Your team and membership dates will appear here after an administrator assigns them."
                icon={<Users size={22} />}
              />
            </section>
          )}
          {myTeam && (
            <section className="panel my-team-work-plan">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">{user.role === "team_lead" ? "TEAM WORK PLAN" : "MY WORK PLAN"}</p>
                  <h3>Work plan · 7 days</h3>
                  <p>{formatDate(myTeam.fromDate)} – {formatDate(myTeam.toDate)}</p>
                </div>
              </div>
              {myTeam.workPlan.length ? (
                <div className="table-scroll">
                  <table className="my-team-work-table">
                    <thead>
                      <tr>
                        <th>Due date</th>
                        {user.role === "team_lead" && <th>Team member</th>}
                        <th>Work details</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myTeam.workPlan.map((task) => (
                        <tr key={task.id}>
                          <td>{formatDate(task.dueDate)}</td>
                          {user.role === "team_lead" && <td>{task.employeeName}</td>}
                          <td><strong>{task.title}</strong><small>{task.teamName}</small></td>
                          <td>
                            <span className={`tw-week-status is-${task.submittedAt ? "submitted" : task.status}`}>
                              {task.submittedAt ? "Submitted" : task.status.replace("_", " ")}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  title="No work assigned for these dates"
                  detail={user.role === "team_lead" ? "Work assigned to your team will appear here." : "Your team lead or administrator will add your weekly work here."}
                  icon={<CalendarDays size={22} />}
                />
              )}
            </section>
          )}
        </section>
      )}

      {(user.role === "ceo" || user.role === "hr") && (
        <>
          <div className="directory-toolbar">
            <label className="search-box directory-search">
              <Search size={16} aria-hidden="true" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by name, ID, or position"
              />
            </label>
          </div>

          <div className="directory-sections" role="group" aria-label="Employee sections">
            <button type="button" className="is-selected" aria-pressed="true">
              Current employees <span>{currentCount}</span>
            </button>
          </div>

          <section className="panel table-panel">
            {loading ? (
              <LoadingState />
            ) : sectionRows.length ? (
              <div className="table-scroll directory-table-scroll">
                <table className="directory-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Employee ID</th>
                      <th>Position</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sectionRows.map((person) => (
                      <tr
                        key={person.id}
                        className="table-row-interactive"
                        onClick={() => setSelectedEmployeeId(person.id)}
                      >
                        <td>
                          <button
                            type="button"
                            className="table-person directory-person"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedEmployeeId(person.id);
                            }}
                          >
                            <UserAvatar
                              user={{ name: person.name, photoUrl: person.photoUrl }}
                              className="tiny-avatar directory-person-avatar"
                            />
                            <span className="directory-person-name">
                              <strong>{person.name}</strong>
                              <span className="directory-person-tooltip" aria-hidden="true">{person.name}</span>
                            </span>
                          </button>
                        </td>
                        <td className="muted-cell">{person.employeeId}</td>
                        <td className="directory-position-cell">
                          <span
                            className="directory-position-name"
                            data-tooltip={person.position || "Position not set"}
                            title={person.position || "Position not set"}
                          >
                            {person.position || "—"}
                          </span>
                        </td>
                        <td>
                          <StatusPill
                            status={
                              person.archivedAt
                                ? "archived"
                                : person.restrictedAt
                                  ? "restricted"
                                  : person.active
                                    ? "active"
                                    : "activation pending"
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No matching current employees"
                detail="Approved applications create employee records in this database."
                icon={<Users size={22} />}
              />
            )}
          </section>

          {selectedEmployeeId && (
            <EmployeeAttendanceDetail
              employeeId={selectedEmployeeId}
              notify={notify}
              onClose={() => setSelectedEmployeeId(null)}
              onEmployeeChange={setSelectedEmployeeId}
              allowDocumentViewing
            />
          )}
        </>
      )}
    </div>
  );
}
