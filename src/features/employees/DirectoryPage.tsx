import { useCallback, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from "react";
import { Check, Pencil, RotateCcw, Search, ShieldAlert, ShieldCheck, Trash2, UserPlus, Users, X } from "lucide-react";
import type { NotifyFn, User } from "../../types";
import { api, shortEmployeeId } from "../../services/api";
import { sendEmailJsFromBrowser, type EmailJsBrowserRelay } from "../../services/emailjsRelay";
import { Button } from "../../components/ui/Button";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { EmployeeAttendanceDetail } from "./EmployeeAttendanceDetail";

export interface DirectoryPageProps {
  user: User;
  notify: NotifyFn;
}

export function DirectoryPage({ user, notify }: DirectoryPageProps) {
  const [rows, setRows] = useState<
    Array<{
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
    }>
  >([]);
  const [teams, setTeams] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [teamName, setTeamName] = useState("");
  const [selectedTeam, setSelectedTeam] = useState("");
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [role, setRole] = useState("employee");
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [assigningAccess, setAssigningAccess] = useState(false);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [editingPositionEmployeeId, setEditingPositionEmployeeId] = useState<number | null>(null);
  const [positionDraft, setPositionDraft] = useState("");
  const [savingPositionEmployeeId, setSavingPositionEmployeeId] = useState<number | null>(null);
  const [confirmRestrictEmployeeId, setConfirmRestrictEmployeeId] = useState<number | null>(null);
  const [restrictBusyEmployeeId, setRestrictBusyEmployeeId] = useState<number | null>(null);
  const [confirmArchiveEmployeeId, setConfirmArchiveEmployeeId] = useState<number | null>(null);
  const [directorySection, setDirectorySection] = useState<"current" | "restricted" | "archived">("current");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [people, teamData] = await Promise.all([
        api<typeof rows>("/api/employees"),
        api<typeof teams>("/api/teams"),
      ]);
      setRows(people);
      setTeams(teamData);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load people.", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = rows.filter((row) =>
    `${row.name} ${row.employeeId} ${row.position} ${row.department ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase())
  );
  const sectionRows = filtered.filter((row) => {
    if (directorySection === "archived") return Boolean(row.archivedAt);
    if (directorySection === "restricted") return !row.archivedAt && Boolean(row.restrictedAt);
    return !row.archivedAt && !row.restrictedAt;
  });
  const currentCount = rows.filter((row) => !row.archivedAt && !row.restrictedAt).length;
  const restrictedCount = rows.filter((row) => !row.archivedAt && row.restrictedAt).length;
  const archivedCount = rows.filter((row) => Boolean(row.archivedAt)).length;

  const assignablePeople = useMemo(
    () => rows.filter((person) => person.role !== "ceo" && !person.restrictedAt && !person.archivedAt),
    [rows],
  );

  const teamMemberCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const person of rows) {
      if (person.team && !person.restrictedAt && !person.archivedAt) {
        counts.set(person.team, (counts.get(person.team) ?? 0) + 1);
      }
    }
    return counts;
  }, [rows]);

  const selectedPersonRecord = useMemo(
    () => assignablePeople.find((person) => String(person.id) === selectedEmployee) ?? null,
    [assignablePeople, selectedEmployee],
  );

  async function createTeam(event: FormEvent) {
    event.preventDefault();
    setCreatingTeam(true);
    try {
      await api("/api/teams", { method: "POST", body: JSON.stringify({ name: teamName }) });
      setTeamName("");
      notify("Team created.");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to create team.", "error");
    } finally {
      setCreatingTeam(false);
    }
  }

  async function assign(event: FormEvent) {
    event.preventDefault();
    setAssigningAccess(true);
    try {
      const result = await api<{ ok: boolean; emailSent?: boolean }>("/api/teams/assign", {
        method: "POST",
        body: JSON.stringify({
          teamId: Number(selectedTeam),
          employeeId: Number(selectedEmployee),
          role,
        }),
      });
      notify(
        result.emailSent
          ? "Team membership & portal access updated, and notification email sent."
          : "Team membership and access role updated (in-app alert sent).",
      );
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to assign team member.", "error");
    } finally {
      setAssigningAccess(false);
    }
  }

  function editPosition(event: MouseEvent<HTMLButtonElement>, person: (typeof rows)[number]) {
    event.stopPropagation();
    setEditingPositionEmployeeId(person.id);
    setPositionDraft(person.position);
  }

  function cancelPositionEdit(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    setEditingPositionEmployeeId(null);
    setPositionDraft("");
  }

  async function savePosition(event: FormEvent, person: (typeof rows)[number]) {
    event.preventDefault();
    event.stopPropagation();
    const position = positionDraft.trim().replace(/\s+/g, " ");
    if (position.length < 2 || position.length > 120) {
      notify("Position must be 2–120 characters.", "error");
      return;
    }

    setSavingPositionEmployeeId(person.id);
    try {
      await api<{ ok: boolean; position: string }>(`/api/employees/${person.id}/position`, {
        method: "POST",
        body: JSON.stringify({ position }),
      });
      setRows((current) =>
        current.map((row) => row.id === person.id ? { ...row, position } : row),
      );
      setEditingPositionEmployeeId(null);
      setPositionDraft("");
      notify(`${person.name}'s position was updated.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to update position.", "error");
    } finally {
      setSavingPositionEmployeeId(null);
    }
  }

  async function restrictEmployee(event: MouseEvent<HTMLButtonElement>, person: (typeof rows)[number]) {
    event.stopPropagation();
    setRestrictBusyEmployeeId(person.id);
    try {
      const result = await api<{
        ok: boolean;
        active: number;
        restrictedAt: string;
        emailQueued: boolean;
        emailError?: string;
        browserRelay?: EmailJsBrowserRelay | null;
      }>(`/api/employees/${person.id}/restrict`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      let sent = result.emailQueued;
      if (!sent && result.browserRelay) {
        try {
          await sendEmailJsFromBrowser(result.browserRelay);
          sent = true;
        } catch {
          // Restriction succeeded even if client email relay failed.
        }
      }
      setRows((current) =>
        current.map((row) =>
          row.id === person.id
            ? { ...row, active: result.active, restrictedAt: result.restrictedAt }
            : row,
        ),
      );
      setConfirmRestrictEmployeeId(null);
      setDirectorySection("restricted");
      window.dispatchEvent(new CustomEvent("metaminds:dashboard-updated"));
      notify(
        sent
          ? `${person.name}'s login access was restricted and a polite email notification was sent.`
          : `${person.name}'s login access was restricted (email delivery unavailable).`,
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to restrict this employee's access.", "error");
    } finally {
      setRestrictBusyEmployeeId(null);
    }
  }

  async function restoreEmployee(event: MouseEvent<HTMLButtonElement>, person: (typeof rows)[number]) {
    event.stopPropagation();
    setRestrictBusyEmployeeId(person.id);
    try {
      const result = await api<{ ok: boolean; active: number; restrictedAt: null }>(
        `/api/employees/${person.id}/restore`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setRows((current) =>
        current.map((row) =>
          row.id === person.id
            ? { ...row, active: result.active, restrictedAt: null }
            : row,
        ),
      );
      setDirectorySection("current");
      window.dispatchEvent(new CustomEvent("metaminds:dashboard-updated"));
      notify(`${person.name}'s portal login access has been restored.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to restore portal access.", "error");
    } finally {
      setRestrictBusyEmployeeId(null);
    }
  }

  async function archiveEmployee(event: MouseEvent<HTMLButtonElement>, person: (typeof rows)[number]) {
    event.stopPropagation();
    setRestrictBusyEmployeeId(person.id);
    try {
      const result = await api<{ ok: boolean; archivedAt: string }>(
        `/api/employees/${person.id}/archive`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setRows((current) =>
        current.map((row) => row.id === person.id
          ? {
            ...row,
            name: "Former Employee",
            position: "Archived",
            department: null,
            team: null,
            photoUrl: null,
            archivedAt: result.archivedAt,
          }
          : row),
      );
      setConfirmArchiveEmployeeId(null);
      setDirectorySection("archived");
      window.dispatchEvent(new CustomEvent("metaminds:dashboard-updated"));
      notify("The employee's identifying profile and KYC data were anonymized. Operational history was retained.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to archive this employee.", "error");
    } finally {
      setRestrictBusyEmployeeId(null);
    }
  }

  async function unarchiveEmployee(event: MouseEvent<HTMLButtonElement>, person: (typeof rows)[number]) {
    event.stopPropagation();
    setRestrictBusyEmployeeId(person.id);
    try {
      const result = await api<{ name: string }>(`/api/employees/${person.id}/unarchive`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await load();
      setDirectorySection("restricted");
      window.dispatchEvent(new CustomEvent("metaminds:dashboard-updated"));
      notify(`${result.name || person.name} was returned to the restricted employees section.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to restore this employee to the directory.", "error");
    } finally {
      setRestrictBusyEmployeeId(null);
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        title={user.role === "ceo" || user.role === "hr" ? "People directory" : "My team"}
        subtitle={
          user.role === "ceo"
            ? "Update employee positions, create teams, manage team assignments, and configure Team Lead or HR portal access."
            : user.role === "hr"
            ? "Review the employee directory and authorized attendance access for all active people."
            : "Your assigned team and its active members. Ask the CEO to change team membership or Team Lead assignments."
        }
        action={
          <span className="count-chip">
            {currentCount} {currentCount === 1 ? "current employee" : "current employees"}
          </span>
        }
      />
      <div className="directory-toolbar">
        <label className="search-box directory-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name, ID, or department"
          />
        </label>
      </div>
      <div className="directory-sections" role="group" aria-label="Employee sections">
        <button
          type="button"
          className={directorySection === "current" ? "is-selected" : ""}
          aria-pressed={directorySection === "current"}
          onClick={() => setDirectorySection("current")}
        >
          Current employees <span>{currentCount}</span>
        </button>
        <button
          type="button"
          className={directorySection === "restricted" ? "is-selected" : ""}
          aria-pressed={directorySection === "restricted"}
          onClick={() => setDirectorySection("restricted")}
        >
          Restricted / former <span>{restrictedCount}</span>
        </button>
        {(user.role === "ceo" || user.role === "hr") && (
          <button
            type="button"
            className={directorySection === "archived" ? "is-selected" : ""}
            aria-pressed={directorySection === "archived"}
            onClick={() => setDirectorySection("archived")}
          >
            Archived employees <span>{archivedCount}</span>
          </button>
        )}
      </div>
      {user.role === "ceo" && (
        <div className="dir-admin-grid">
          <form className="panel dir-admin-card" onSubmit={createTeam} aria-labelledby="dir-create-team-title">
            <div className="dir-admin-head">
              <div className="dir-admin-title">
                <span className="dir-admin-icon tone-blue" aria-hidden="true">
                  <Users size={18} />
                </span>
                <div>
                  <h2 id="dir-create-team-title">Create a team</h2>
                  <p>Organize departments into groups led by Team Leads</p>
                </div>
              </div>
              <span className="count-chip dir-admin-count">
                {teams.length} {teams.length === 1 ? "team" : "teams"}
              </span>
            </div>

            <div className="dir-admin-body">
              <div className="dir-field">
                <label htmlFor="dir-team-name">Team name</label>
                <div className="dir-inline-action">
                  <input
                    id="dir-team-name"
                    name="teamName"
                    required
                    minLength={2}
                    maxLength={80}
                    value={teamName}
                    onChange={(event) => setTeamName(event.target.value)}
                    placeholder="e.g. Platform Engineering"
                  />
                  <Button type="submit" disabled={creatingTeam || teamName.trim().length < 2}>
                    <UserPlus size={15} />
                    {creatingTeam ? "Creating…" : "Create team"}
                  </Button>
                </div>
              </div>

              <div className="dir-team-summary">
                <span className="dir-team-summary-label">Active teams</span>
                {teams.length ? (
                  <div className="dir-team-pills">
                    {teams.map((team) => {
                      const count = teamMemberCounts.get(team.name) ?? 0;
                      return (
                        <span className="dir-team-pill" key={team.id}>
                          <strong>{team.name}</strong>
                          <small>{count} {count === 1 ? "member" : "members"}</small>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <p className="dir-admin-hint">No teams created yet. Add your first team above.</p>
                )}
              </div>
            </div>
          </form>

          <form className="panel dir-admin-card" onSubmit={assign} aria-labelledby="dir-assign-access-title">
            <div className="dir-admin-head">
              <div className="dir-admin-title">
                <span className="dir-admin-icon tone-green" aria-hidden="true">
                  <ShieldCheck size={18} />
                </span>
                <div>
                  <h2 id="dir-assign-access-title">Assign access</h2>
                  <p>Appoint a Team Lead, grant HR access, or transfer a member</p>
                </div>
              </div>
              <span className="count-chip dir-admin-count">
                {assignablePeople.length} {assignablePeople.length === 1 ? "member" : "members"}
              </span>
            </div>

            <div className="dir-admin-body">
              <div className="dir-assign-fields">
                <div className="dir-field">
                  <label id="dir-assign-team-label" htmlFor="dir-assign-team">Team</label>
                  <CustomSelect
                    id="dir-assign-team"
                    ariaLabelledBy="dir-assign-team-label"
                    required
                    value={selectedTeam}
                    onChange={setSelectedTeam}
                    placeholder="Choose team"
                    options={teams.map((team) => ({
                      value: String(team.id),
                      label: team.name,
                      badge: `${teamMemberCounts.get(team.name) ?? 0} ${(teamMemberCounts.get(team.name) ?? 0) === 1 ? "member" : "members"}`,
                    }))}
                  />
                </div>

                <div className="dir-field">
                  <label id="dir-assign-person-label" htmlFor="dir-assign-person">Person</label>
                  <CustomSelect
                    id="dir-assign-person"
                    ariaLabelledBy="dir-assign-person-label"
                    required
                    searchable
                    searchPlaceholder="Search person..."
                    value={selectedEmployee}
                    onChange={setSelectedEmployee}
                    placeholder="Choose person"
                    options={assignablePeople.map((person) => {
                      const shortId = shortEmployeeId(person.employeeId);
                      return {
                        value: String(person.id),
                        label: person.name,
                        hint: person.position || person.department || undefined,
                        badge: shortId || undefined,
                      };
                    })}
                  />
                </div>

                <div className="dir-field">
                  <label id="dir-assign-role-label" htmlFor="dir-assign-role">Role access</label>
                  <CustomSelect
                    id="dir-assign-role"
                    ariaLabelledBy="dir-assign-role-label"
                    value={role}
                    onChange={setRole}
                    searchable={false}
                    options={[
                      { value: "employee", label: "Employee access", hint: "Personal attendance, leave & tasks" },
                      { value: "team_lead", label: "Team Lead access", hint: "Lead assigned team & events" },
                      { value: "hr", label: "HR access", hint: "Company directory & attendance insights" },
                    ]}
                  />
                </div>
              </div>

              <div className="dir-assign-footer">
                <p className="dir-admin-hint">
                  {selectedPersonRecord ? (
                    <>
                      Current:{" "}
                      <strong>
                        {selectedPersonRecord.team || "Unassigned"} ·{" "}
                        {selectedPersonRecord.role === "team_lead"
                          ? "Team Lead"
                          : selectedPersonRecord.role === "hr"
                          ? "HR"
                          : "Employee"}
                      </strong>
                    </>
                  ) : (
                    "Updating role access signs out active sessions for that member."
                  )}
                </p>
                <Button
                  type="submit"
                  disabled={assigningAccess || !teams.length || !assignablePeople.length || !selectedTeam || !selectedEmployee}
                >
                  <ShieldCheck size={15} />
                  {assigningAccess ? "Updating…" : "Assign access"}
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}
      <section className="panel table-panel">
        {loading ? (
          <LoadingState />
        ) : sectionRows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Employee ID</th>
                  <th>Employment type</th>
                  <th>Position</th>
                  <th>Department</th>
                  <th>Team</th>
                  <th>Portal role</th>
                  <th>Account</th>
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
                        className="table-person"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedEmployeeId(person.id);
                        }}
                      >
                        <UserAvatar
                          user={{ name: person.name, photoUrl: person.photoUrl }}
                          className="tiny-avatar"
                        />
                        <span>
                          <strong>{person.name}</strong>
                        </span>
                      </button>
                    </td>
                    <td className="muted-cell">{person.employeeId}</td>
                    <td className="capitalize">{person.employmentType}</td>
                    <td className="directory-position-cell">
                      {editingPositionEmployeeId === person.id ? (
                        <form
                          className="directory-position-form"
                          aria-label={`Update position for ${person.name}`}
                          onClick={(event) => event.stopPropagation()}
                          onSubmit={(event) => { void savePosition(event, person); }}
                        >
                          <input
                            autoFocus
                            required
                            minLength={2}
                            maxLength={120}
                            aria-label={`Position for ${person.name}`}
                            value={positionDraft}
                            onChange={(event) => setPositionDraft(event.target.value)}
                          />
                          <span className="directory-position-actions">
                            <button
                              type="submit"
                              className="directory-position-action is-save"
                              aria-label={`Save position for ${person.name}`}
                              disabled={savingPositionEmployeeId === person.id}
                            >
                              <Check size={15} />
                            </button>
                            <button
                              type="button"
                              className="directory-position-action"
                              aria-label={`Cancel position edit for ${person.name}`}
                              onClick={cancelPositionEdit}
                              disabled={savingPositionEmployeeId === person.id}
                            >
                              <X size={15} />
                            </button>
                          </span>
                        </form>
                      ) : (
                        <span className="directory-position-display">
                          <span>{person.position || "—"}</span>
                          {user.role === "ceo" && person.role !== "ceo" && (
                            <button
                              type="button"
                              className="directory-position-action"
                              aria-label={`Edit position for ${person.name}`}
                              title="Edit position"
                              onClick={(event) => editPosition(event, person)}
                              disabled={savingPositionEmployeeId !== null}
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    <td>{person.department || "—"}</td>
                    <td>{person.team || "—"}</td>
                    <td>{person.role === "team_lead" ? "Team Lead" : person.role === "ceo" ? "CEO" : person.role === "hr" ? "HR" : "Employee"}</td>
                    <td>
                      <div className="directory-account-cell">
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
                        {user.role === "ceo" && person.role !== "ceo" && (
                          person.archivedAt ? (
                            <button
                              type="button"
                              className="inline-link"
                              disabled={restrictBusyEmployeeId === person.id}
                              aria-label={`Return ${person.name} to restricted employees`}
                              onClick={(event) => { void unarchiveEmployee(event, person); }}
                            >
                              <RotateCcw size={13} />
                              {restrictBusyEmployeeId === person.id ? "Restoring…" : "Return to restricted"}
                            </button>
                          ) : person.restrictedAt ? (
                            <span className="directory-restrict-confirm">
                            <button
                              type="button"
                              className="inline-link"
                              disabled={restrictBusyEmployeeId === person.id}
                              aria-label={`Restore login access for ${person.name}`}
                              onClick={(event) => { void restoreEmployee(event, person); }}
                            >
                              <RotateCcw size={13} />
                              {restrictBusyEmployeeId === person.id ? "Restoring…" : "Restore"}
                            </button>
                            {confirmArchiveEmployeeId === person.id ? (
                              <>
                                <button
                                  type="button"
                                  className="inline-link is-danger-link directory-restrict-confirm-btn"
                                  disabled={restrictBusyEmployeeId === person.id}
                                  aria-label={`Confirm archive employee ${person.name}`}
                                  onClick={(event) => { void archiveEmployee(event, person); }}
                                >
                                  {restrictBusyEmployeeId === person.id ? "Archiving…" : "Confirm archive"}
                                </button>
                                <button
                                  type="button"
                                  className="inline-link"
                                  disabled={restrictBusyEmployeeId === person.id}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setConfirmArchiveEmployeeId(null);
                                  }}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="inline-link is-danger-link"
                                disabled={restrictBusyEmployeeId !== null}
                                aria-label={`Archive employee ${person.name}`}
                                title="Remove identifying profile data and KYC documents while retaining operational history"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setConfirmArchiveEmployeeId(person.id);
                                }}
                              >
                                <Trash2 size={18} aria-hidden="true" />
                              </button>
                            )}
                            </span>
                          ) : confirmRestrictEmployeeId === person.id ? (
                            <span className="directory-restrict-confirm">
                              <button
                                type="button"
                                className="inline-link is-danger-link directory-restrict-confirm-btn"
                                disabled={restrictBusyEmployeeId === person.id}
                                aria-label={`Confirm restrict login for ${person.name}`}
                                onClick={(event) => { void restrictEmployee(event, person); }}
                              >
                                {restrictBusyEmployeeId === person.id ? "Restricting…" : "Confirm"}
                              </button>
                              <button
                                type="button"
                                className="inline-link"
                                disabled={restrictBusyEmployeeId === person.id}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setConfirmRestrictEmployeeId(null);
                                }}
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="inline-link is-danger-link"
                              disabled={restrictBusyEmployeeId !== null}
                              aria-label={`Restrict login for ${person.name}`}
                              title="Restrict employee portal login"
                              onClick={(event) => {
                                event.stopPropagation();
                                setConfirmRestrictEmployeeId(person.id);
                              }}
                            >
                              <ShieldAlert size={13} /> Restrict
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title={
              directorySection === "current"
                ? "No matching current employees"
                : directorySection === "restricted"
                ? "No restricted employees"
                : "No archived employees"
            }
            detail={
              directorySection === "current"
                ? "Applications create employee records only after authorized approval."
                : directorySection === "restricted"
                ? "Employees with restricted portal access will appear here until they are restored or archived."
                : "Archived profiles remain available here for historical records."
            }
            icon={<Users size={22} />}
          />
        )}
      </section>
      {selectedEmployeeId && (
        <EmployeeAttendanceDetail
          employeeId={selectedEmployeeId}
          onClose={() => setSelectedEmployeeId(null)}
          onEmployeeChange={setSelectedEmployeeId}
        />
      )}
    </div>
  );
}
