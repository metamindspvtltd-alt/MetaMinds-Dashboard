import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarCheck2, CalendarClock, Check, CheckCircle2, RotateCcw, Search, ShieldCheck, X } from "lucide-react";
import type { Leave, NotifyFn, User } from "../../types";
import { api, formatDate, shortEmployeeId } from "../../services/api";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { EmployeeAttendanceDetail } from "../employees/EmployeeAttendanceDetail";

function truncatedEmployeeName(name?: string, employeeId?: string) {
  const value = name ?? employeeId ?? "Employee";
  return value.length > 16 ? `${value.slice(0, 16).trimEnd()}…` : value;
}

function formatLeaveDateRange(start: string, end: string) {
  if (start === end) return formatDate(start);
  const startDate = new Date(`${start.slice(0, 10)}T00:00:00`);
  const endDate = new Date(`${end.slice(0, 10)}T00:00:00`);
  if (!Number.isFinite(startDate.valueOf()) || !Number.isFinite(endDate.valueOf())) {
    return `${formatDate(start)} – ${formatDate(end)}`;
  }
  if (startDate.getFullYear() !== endDate.getFullYear()) {
    return `${formatDate(start)} – ${formatDate(end)}`;
  }
  const dayAndMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
  return `${dayAndMonth.format(startDate)} – ${dayAndMonth.format(endDate)} ${endDate.getFullYear()}`;
}

function leaveReasonSummary(reason: string) {
  const separator = reason.indexOf(":");
  return separator < 0 ? reason : reason.slice(separator + 1).trim() || reason;
}

export function ManageLeavePage({ user, notify }: { user: User; notify: NotifyFn }) {
  const [rows, setRows] = useState<Leave[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "approved" | "rejected" | "revoked">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);

  const reload = useCallback(async () => {
    try {
      setRows(await api<Leave[]>("/api/leave"));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load requests.");
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function decide(id: number, decision: "approve" | "reject") {
    setBusy(id);
    setError("");
    try {
      await api(`/api/leave/${id}/${decision}`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      notify(decision === "approve" ? "Leave approved." : "Leave rejected.");
      window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update request.");
    } finally {
      setBusy(null);
    }
  }

  async function revoke(id: number) {
    if (!window.confirm("Revoke this approved leave? The employee will be notified.")) return;
    setBusy(id);
    setError("");
    try {
      await api(`/api/leave/${id}/revoke`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      notify("Approved leave revoked.");
      window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to revoke approved leave.");
    } finally {
      setBusy(null);
    }
  }

  const pendingCount = rows.filter((r) => r.status === "pending").length;
  const approvedCount = rows.filter((r) => r.status === "approved").length;
  const exemptionCount = rows.filter((r) => Boolean(r.exemptionDay)).length;

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter === "revoked" && row.status !== "cancelled") return false;
      if (statusFilter !== "all" && statusFilter !== "revoked" && row.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (row.name || "").toLowerCase().includes(q) ||
        (row.employeeId || "").toLowerCase().includes(q) ||
        (row.reason || "").toLowerCase().includes(q) ||
        (row.leaveType || "").toLowerCase().includes(q)
      );
    });
  }, [rows, searchQuery, statusFilter]);

  return (
    <div className="page-content">
      <PageHeader
        title="Leave approvals"
        subtitle="Review personal leave requests, exemption days, and team absence schedules."
      />

      {error && <p role="alert" className="form-error-banner">{error}</p>}

      <div className="apps-kpi-grid">
        <div className="apps-kpi-card">
          <div className="apps-kpi-icon tone-amber"><CalendarClock size={19} /></div>
          <div>
            <span>Pending review</span>
            <strong>{pendingCount}</strong>
            <small>Awaiting decision</small>
          </div>
        </div>
        <div className="apps-kpi-card">
          <div className="apps-kpi-icon tone-green"><CheckCircle2 size={19} /></div>
          <div>
            <span>Approved</span>
            <strong>{approvedCount}</strong>
            <small>Scheduled absences</small>
          </div>
        </div>
        <div className="apps-kpi-card">
          <div className="apps-kpi-icon tone-blue"><ShieldCheck size={19} /></div>
          <div>
            <span>Exemption requests</span>
            <strong>{exemptionCount}</strong>
            <small>1 per employee / year</small>
          </div>
        </div>
      </div>

      <section className="panel table-panel apps-section-card">
        <div className="apps-toolbar">
          <div className="tab-pill-group" role="tablist" aria-label="Leave status filter">
            {(["all", "pending", "approved", "rejected", "revoked"] as const).map((status) => (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={statusFilter === status}
                className={`tab-pill-btn ${statusFilter === status ? "tab-pill-active" : ""}`}
                onClick={() => setStatusFilter(status)}
              >
                {status[0].toUpperCase() + status.slice(1)}
              </button>
            ))}
          </div>
          <div className="apps-toolbar-right">
            <label className="att-search-pill">
              <Search size={14} />
              <input
                type="search"
                placeholder="Search employee or reason..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="hub-empty-state">
            <CalendarCheck2 size={40} />
            <h3>No matching leave requests</h3>
            <p>Submitted employee leave requests will appear here for review.</p>
          </div>
        ) : (
          <div className="table-scroll leave-manage-table-scroll">
            <table className="leave-manage-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Date range</th>
                  <th>Leave type &amp; Reason</th>
                  <th>Status</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr
                    key={row.id}
                    className={row.employeeRowId ? "table-row-interactive" : undefined}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest("button, input, form")) return;
                      if (row.employeeRowId) setSelectedEmployeeId(row.employeeRowId);
                    }}
                  >
                    <td>
                      {row.employeeRowId ? (
                        <button
                          type="button"
                          className="table-person"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedEmployeeId(row.employeeRowId!);
                          }}
                        >
                          <UserAvatar user={{ name: row.name ?? row.employeeId ?? "Employee", photoUrl: row.photoUrl }} className="table-avatar" />
                          <div>
                            <strong className="emp-name-with-id">
                              <span
                                className="leave-employee-name"
                                title={row.name ?? row.employeeId ?? "Employee"}
                              >
                                {truncatedEmployeeName(row.name, row.employeeId)}
                              </span>
                              {row.employeeId && <span className="emp-short-id">{shortEmployeeId(row.employeeId)}</span>}
                            </strong>
                            {(row.position || row.department) && (
                              <small className="leave-employee-meta">
                                {[row.position, row.department].filter(Boolean).join(" · ")}
                              </small>
                            )}
                          </div>
                        </button>
                      ) : (
                        <div className="employee-cell-with-avatar">
                          <UserAvatar user={{ name: row.name ?? row.employeeId ?? "Employee", photoUrl: row.photoUrl }} className="table-avatar" />
                          <div>
                            <strong className="emp-name-with-id">
                              <span
                                className="leave-employee-name"
                                title={row.name ?? row.employeeId ?? "Employee"}
                              >
                                {truncatedEmployeeName(row.name, row.employeeId)}
                              </span>
                              {row.employeeId && <span className="emp-short-id">{shortEmployeeId(row.employeeId)}</span>}
                            </strong>
                            {(row.position || row.department) && (
                              <small className="leave-employee-meta">
                                {[row.position, row.department].filter(Boolean).join(" · ")}
                              </small>
                            )}
                          </div>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="leave-date-badge">
                        {formatLeaveDateRange(row.startDate, row.endDate)}
                      </span>
                    </td>
                    <td>
                      <div className="leave-reason-cell">
                        <span className="leave-type-chip">{(row.leaveType || "Leave").replace(/\s+request$/i, "")}</span>
                        <small title={row.reason}>{leaveReasonSummary(row.reason)}</small>
                      </div>
                    </td>
                    <td>
                      <span className={`hub-request-status ${row.status}`}>
                        {row.exemptionDay ? "Exemption · " : ""}
                        {row.status === "cancelled" ? "revoked" : row.status}
                      </span>
                    </td>
                    <td>
                      {row.status === "pending" ? (
                        user.role === "ceo" || (row.policyMode === "legacy" && !row.requiresCeoApproval) ? (
                          <div className="hub-management-actions">
                            <Button type="button" disabled={busy === row.id} onClick={() => void decide(row.id, "approve")}>
                              <Check size={15} /> Approve
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busy === row.id}
                              onClick={() => void decide(row.id, "reject")}
                            >
                              <X size={15} /> Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="muted-cell">Awaiting CEO decision</span>
                        )
                      ) : row.status === "approved" && (user.role === "ceo" || user.role === "hr") ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy === row.id}
                          onClick={() => void revoke(row.id)}
                        >
                          <RotateCcw size={15} /> {busy === row.id ? "Revoking…" : "Revoke"}
                        </Button>
                      ) : (
                        <span className="muted-cell">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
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
