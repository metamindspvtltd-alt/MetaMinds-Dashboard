import { useCallback, useEffect, useState } from "react";
import { Search, Users } from "lucide-react";
import type { NotifyFn, User } from "../../types";
import { api } from "../../services/api";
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

export interface DirectoryPageProps {
  user: User;
  notify: NotifyFn;
}

export function DirectoryPage({ user, notify }: DirectoryPageProps) {
  const [rows, setRows] = useState<DirectoryEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [directorySection, setDirectorySection] = useState<"current" | "restricted" | "archived">("current");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await api<DirectoryEmployee[]>("/api/employees"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load employee records.", "error");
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
      .includes(query.toLowerCase()),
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

  return (
    <div className="page-content">
      <PageHeader
        title={user.role === "ceo" || user.role === "hr" ? "Employee database" : "My team"}
        subtitle={
          user.role === "ceo"
            ? "Review employee contact records, identity documents, agreements, and employment details."
            : user.role === "hr"
              ? "Search employee records and review authorized team information."
              : "View your assigned team members and their employee records."
        }
        action={
          <span className="count-chip">
            {currentCount} {currentCount === 1 ? "current employee" : "current employees"}
          </span>
        }
      />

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
            title={directorySection === "current" ? "No matching current employees" : directorySection === "restricted" ? "No restricted employees" : "No archived employees"}
            detail={
              directorySection === "current"
                ? "Approved applications create employee records in this database."
                : directorySection === "restricted"
                  ? "Restricted employees appear here for status review."
                  : "Archived employee records remain available to authorized administrators."
            }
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
    </div>
  );
}
