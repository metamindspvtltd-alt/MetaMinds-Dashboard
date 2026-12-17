import { useCallback, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from "react";
import { Check, Pencil, Search, ShieldAlert, ShieldCheck, Trash2, UserPlus, Users, X } from "lucide-react";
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
  const [pendingEmployeeDeleteId, setPendingEmployeeDeleteId] = useState<number | null>(null);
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
  const showRestrictedSection =
    user.role === "ceo" ||
    user.role === "hr" ||
    (user.role === "team_lead" && restrictedCount > 0);
  const employeeToRestrict = rows.find((row) => row.id === confirmRestrictEmployeeId);
  const employeeToDelete = rows.find((row) => row.id === pendingEmployeeDeleteId);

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

  async function restrictEmployee(person: (typeof rows)[number]) {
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

  async function removeRestrictedEmployeeData(scope: "documents" | "profile") {
    const person = rows.find((row) => row.id === pendingEmployeeDeleteId);
    if (!person) return;
    setRestrictBusyEmployeeId(person.id);
    try {
      if (scope === "documents") {
        const result = await api<{ ok: boolean; documentsRemoved: number }>(
          `/api/employees/${person.id}/documents`,
          { method: "DELETE" },
        );
        setPendingEmployeeDeleteId(null);
        window.dispatchEvent(new CustomEvent("metaminds:dashboard-updated"));
        notify(
          result.documentsRemoved
            ? `Removed ${result.documentsRemoved} uploaded document(s). The restricted employee profile and operational history remain.`
            : "No uploaded documents were found. The employee profile and restricted access remain unchanged.",
        );
        return;
      }

      const result = await api<{ ok: boolean; archivedAt: string }>(
        `/api/employees/${person.id}/archive`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setRows((current) => current.map((row) => row.id === person.id
        ? {
          ...row,
          name: "Former Employee",
          position: "Archived",
          department: null,
          team: null,
          photoUrl: null,
          archivedAt: result.archivedAt,
        }
        : row));
      setPendingEmployeeDeleteId(null);
      setSelectedEmployeeId(null);
      setDirectorySection("archived");
      window.dispatchEvent(new CustomEvent("metaminds:dashboard-updated"));
      notify("The active profile, login credentials, and uploaded documents were removed. Anonymized operational history was retained.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to remove the selected employee data.", "error");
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
        {showRestrictedSection && (
          <button
            type="button"
            className={directorySection === "restricted" ? "is-selected" : ""}
            aria-pressed={directorySection === "restricted"}
            onClick={() => setDirectorySection("restricted")}
          >
            Restricted / former <span>{restrictedCount}</span>
          </button>
        )}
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
            <table className="directory-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Employee ID</th>
                  <th>Enrollment</th>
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
                          <span
                            className="directory-position-name"
                            data-tooltip={person.position || "Position not set"}
                            title={person.position || "Position not set"}
                          >
                            {person.position || "—"}
                          </span>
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
                    <td
                      className="directory-department-cell"
                      title={person.department || undefined}
                    >
                      {person.department || "—"}
                    </td>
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
                          person.archivedAt ? null : person.restrictedAt ? (
                            <button
                              type="button"
                              className="inline-link is-danger-link directory-delete-button"
                              disabled={restrictBusyEmployeeId !== null}
                              aria-label={`Delete employee data for ${person.name}`}
                              title="Choose whether to delete uploaded documents or remove the profile and documents"
                              onClick={(event) => {
                                event.stopPropagation();
                                setPendingEmployeeDeleteId(person.id);
                              }}
                            >
                              <Trash2 size={19} aria-hidden="true" />
                            </button>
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
                ? "Restricted employees appear here until you remove their uploaded documents or anonymize their profile."
                : "Archived employees remain as anonymized references for operational history."
            }
            icon={<Users size={22} />}
          />
        )}
      </section>
      {employeeToRestrict && (
        <div
          className="modal-backdrop employee-action-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && restrictBusyEmployeeId === null) {
              setConfirmRestrictEmployeeId(null);
            }
          }}
        >
          <section
            className="modal-card employee-action-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="restrict-employee-title"
            aria-describedby="restrict-employee-description"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">EMPLOYEE ACCESS</p>
                <h2 id="restrict-employee-title">Restrict {employeeToRestrict.name}?</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Cancel restriction"
                disabled={restrictBusyEmployeeId === employeeToRestrict.id}
                onClick={() => setConfirmRestrictEmployeeId(null)}
              >
                <X size={19} />
              </button>
            </div>
            <p id="restrict-employee-description" className="employee-action-description">
              This signs the employee out of active sessions and blocks portal access until an administrator changes their account status.
            </p>
            <div className="employee-action-footer">
              <Button
                type="button"
                variant="secondary"
                disabled={restrictBusyEmployeeId === employeeToRestrict.id}
                onClick={() => setConfirmRestrictEmployeeId(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={restrictBusyEmployeeId === employeeToRestrict.id}
                aria-label={`Confirm restrict login for ${employeeToRestrict.name}`}
                onClick={() => void restrictEmployee(employeeToRestrict)}
              >
                {restrictBusyEmployeeId === employeeToRestrict.id ? "Restricting…" : "Confirm restriction"}
              </Button>
            </div>
          </section>
        </div>
      )}
      {employeeToDelete && (
        <div
          className="modal-backdrop employee-action-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && restrictBusyEmployeeId === null) {
              setPendingEmployeeDeleteId(null);
            }
          }}
        >
          <section
            className="modal-card employee-action-modal employee-delete-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="employee-delete-title"
            aria-describedby="employee-delete-description"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">RESTRICTED EMPLOYEE</p>
                <h2 id="employee-delete-title">Remove data for {employeeToDelete.name}?</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Cancel employee data removal"
                disabled={restrictBusyEmployeeId === employeeToDelete.id}
                onClick={() => setPendingEmployeeDeleteId(null)}
              >
                <X size={19} />
              </button>
            </div>
            <p id="employee-delete-description" className="employee-action-description">
              Choose what to remove. Portal access remains restricted.
            </p>
            <button
              type="button"
              className="employee-delete-choice"
              disabled={restrictBusyEmployeeId === employeeToDelete.id}
              onClick={() => void removeRestrictedEmployeeData("documents")}
            >
              <span className="employee-delete-choice-icon"><Trash2 size={17} aria-hidden="true" /></span>
              <span>
                <strong>{restrictBusyEmployeeId === employeeToDelete.id ? "Removing…" : "Remove documents only"}</strong>
                <small>Delete uploaded academic and KYC documents. Keep the employee profile and restricted account.</small>
              </span>
            </button>
            <button
              type="button"
              className="employee-delete-choice is-destructive"
              disabled={restrictBusyEmployeeId === employeeToDelete.id}
              onClick={() => void removeRestrictedEmployeeData("profile")}
            >
              <span className="employee-delete-choice-icon"><Trash2 size={17} aria-hidden="true" /></span>
              <span>
                <strong>{restrictBusyEmployeeId === employeeToDelete.id ? "Removing…" : "Remove profile and documents"}</strong>
                <small>Remove identity, contact details, photo, credentials, application data, and documents from the active database. Anonymized attendance, leave, payroll, tasks, and audit history remain; an encrypted profile copy stays in the archive database.</small>
              </span>
            </button>
            <div className="employee-action-footer">
              <Button
                type="button"
                variant="secondary"
                disabled={restrictBusyEmployeeId === employeeToDelete.id}
                onClick={() => setPendingEmployeeDeleteId(null)}
              >
                Cancel
              </Button>
            </div>
          </section>
        </div>
      )}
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
