import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock3,
  FileCheck2,
  Hourglass,
  Search,
  ShieldCheck,
  Send,
} from "lucide-react";
import { api } from "../../services/api";
import type { NotifyFn } from "../../types";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { CompanyAgreementDialog } from "./CompanyAgreementDialog";

type EmploymentType = "employee" | "intern";
type AgreementStatus = "pending" | "sent" | "submitted" | "done" | "expired";
type AgreementFilter = "all" | "employee_pending" | "submitted" | "approved" | "expired";

type AgreementEmployee = {
  id: number;
  employeeId: string;
  name: string;
  employmentType: EmploymentType;
  position: string;
  department: string | null;
  email: string;
};

type AgreementRow = {
  id: number;
  employeeId: number;
  employeeName: string;
  employeeCode: string;
  photoUrl: string | null;
  email: string;
  employmentType: EmploymentType;
  position: string;
  department: string | null;
  status: AgreementStatus;
  tenureExpired: boolean;
  reviewStatus: "submitted" | "approved";
  sentAt: string;
  deadlineStartedAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  expiresAt: string | null;
  templateName: string;
  templateVersion: number;
};

type AgreementsResponse = {
  employees: AgreementEmployee[];
  pendingAssignments: AgreementEmployee[];
  agreements: AgreementRow[];
  counts: Record<AgreementStatus, number>;
};

function dateLabel(value: string | null) {
  if (!value) return "Awaiting first check-in";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "Not available"
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function typeLabel(value: EmploymentType) {
  return value === "intern" ? "Intern" : "Full-time employee";
}

const statusLabels: Record<AgreementStatus, string> = {
  pending: "Pending",
  sent: "Sent",
  submitted: "Admin review",
  done: "Approved",
  expired: "Expired",
};

export function AgreementsPage({ notify }: { notify: NotifyFn }) {
  const [data, setData] = useState<AgreementsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [assignBusy, setAssignBusy] = useState(false);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [selectedEmploymentType, setSelectedEmploymentType] = useState<EmploymentType>("employee");
  const [agreementQuery, setAgreementQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AgreementFilter>("all");
  const [showPendingAssignments, setShowPendingAssignments] = useState(false);
  const [previewAgreement, setPreviewAgreement] = useState<AgreementRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await api<AgreementsResponse>("/api/company-agreements"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load company agreements.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredAgreements = (data?.agreements ?? []).filter((agreement) => {
    const matchesStatus = statusFilter === "all" ||
      (statusFilter === "employee_pending" && ["sent", "pending"].includes(agreement.status)) ||
      (statusFilter === "submitted" && agreement.status === "submitted") ||
      (statusFilter === "approved" && agreement.status === "done") ||
      (statusFilter === "expired" && agreement.status === "expired");
    return matchesStatus &&
      `${agreement.employeeName} ${agreement.employeeCode} ${agreement.position} ${agreement.department ?? ""}`
        .toLowerCase()
        .includes(agreementQuery.trim().toLowerCase());
  });

  async function submitAgreement() {
    if (assignBusy) return;
    if (!selectedEmployeeId) {
      setError("Select an employee or intern before submitting the agreement.");
      return;
    }
    setAssignBusy(true);
    setError("");
    try {
      await api<{ ok: boolean; agreementId: number }>("/api/company-agreements/send", {
        method: "POST",
        body: JSON.stringify({
          employeeId: Number(selectedEmployeeId),
          employmentType: selectedEmploymentType,
        }),
      });
      const employee = data?.employees.find((candidate) => candidate.id === Number(selectedEmployeeId));
      notify(`${typeLabel(selectedEmploymentType)} agreement sent to ${employee?.name ?? "the selected employee"}.`);
      setSelectedEmployeeId("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not submit the agreement.");
    } finally {
      setAssignBusy(false);
    }
  }

  return (
    <div className="page-content agreements-page">
      <PageHeader
        title="Agreements"
        subtitle="Assign employment agreements, review employee signatures, and approve the final company-signed record."
        action={
          <span className="agreements-secure-chip">
            <ShieldCheck size={15} aria-hidden="true" /> Encrypted and access-controlled
          </span>
        }
      />

      {error && <div className="agreement-page-error" role="alert">{error}</div>}

      <section className="agreement-metrics-grid" aria-label="Agreement status summary">
        <button
          type="button"
          className="agreement-metric-card agreement-metric-unsent"
          aria-expanded={showPendingAssignments}
          aria-controls="agreement-pending-assignment-list"
          aria-label={`Agreement pending to send: ${data?.pendingAssignments.length ?? 0}. Click to view employees who have not been sent an agreement.`}
          onClick={() => setShowPendingAssignments((visible) => !visible)}
        >
          <span className="agreement-metric-icon"><Send size={19} aria-hidden="true" /></span>
          <span className="agreement-metric-copy">
            <span>Agreement pending to send</span>
            <strong>{data?.pendingAssignments.length ?? 0}</strong>
            <small>Awaiting admin assignment</small>
          </span>
          <span className="agreement-metric-details" aria-hidden="true">
            <strong>Employees</strong>
            {data?.pendingAssignments.length
              ? data.pendingAssignments.map((employee) => <span key={employee.id}>{employee.name}</span>)
              : <span>No employees are waiting for an agreement.</span>}
          </span>
        </button>
        {([
          ["done", "approved", "Agreement approved for", "Signed and approved by admin", <CheckCircle2 size={19} />],
          ["pending", "employee_pending", "From employee pending", "Awaiting employee signature", <Hourglass size={19} />],
          ["submitted", "submitted", "Admin review", "Needs company sign-off", <FileCheck2 size={19} />],
          ["expired", "expired", "Expired", "Needs a new assignment", <Clock3 size={19} />],
        ] as const).map(([key, filter, title, caption, icon]) => {
          const matchingAgreements = (data?.agreements ?? []).filter((agreement) =>
            filter === "employee_pending"
              ? agreement.status === "sent" || agreement.status === "pending"
              : filter === "approved"
                ? agreement.status === "done"
                : filter === "submitted"
                  ? agreement.status === "submitted"
                  : agreement.status === "expired",
          );
          const employeeNames = [...new Set(matchingAgreements.map((agreement) => agreement.employeeName))];
          const count = key === "pending"
            ? (data?.counts.pending ?? 0) + (data?.counts.sent ?? 0)
            : data?.counts[key] ?? 0;
          const details = employeeNames.length ? employeeNames.join(", ") : "No employees in this status.";
          return (
            <button
              type="button"
              className={`agreement-metric-card agreement-metric-${key} ${statusFilter === filter ? "is-selected" : ""}`}
              aria-pressed={statusFilter === filter}
              aria-label={`${title}: ${count}. ${details}`}
              title={details}
              onClick={() => setStatusFilter(filter)}
              key={key}
            >
              <span className="agreement-metric-icon">{icon}</span>
              <span className="agreement-metric-copy">
                <span>{title}</span>
                <strong>{count}</strong>
                <small>{caption}</small>
              </span>
              <span className="agreement-metric-details" aria-hidden="true">
                <strong>Employees</strong>
                {employeeNames.length
                  ? employeeNames.map((name) => <span key={name}>{name}</span>)
                  : <span>No employees in this status.</span>}
              </span>
            </button>
          );
        })}
      </section>
      {showPendingAssignments && (
        <section
          className="panel agreement-pending-assignment-list"
          id="agreement-pending-assignment-list"
          aria-label="Employees not yet sent an agreement"
        >
          <div>
            <h2>Employees not yet sent an agreement</h2>
            <p>{data?.pendingAssignments.length ?? 0} employees are awaiting an agreement assignment from admin.</p>
          </div>
          {data?.pendingAssignments.length ? (
            <ul>
              {data.pendingAssignments.map((employee) => (
                <li key={employee.id}>
                  <strong>{employee.name}</strong>
                  <span>{employee.employeeId} · {employee.position}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="agreement-pending-assignment-empty">All active employees have an agreement assigned.</p>
          )}
        </section>
      )}

      <form
        className="panel agreement-assignment-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submitAgreement();
        }}
      >
        <label>
          <span>Candidate name</span>
          <select
            value={selectedEmployeeId}
            required
            onChange={(event) => setSelectedEmployeeId(event.currentTarget.value)}
          >
            <option value="">Select candidate</option>
            {(data?.employees ?? [])
              .filter((employee) => employee.employmentType === selectedEmploymentType)
              .map((employee) => (
                <option value={employee.id} key={employee.id}>
                  {employee.name} · {employee.employeeId}
                </option>
              ))}
          </select>
        </label>
        <label>
          <span>Position</span>
          <select
            value={selectedEmploymentType}
            onChange={(event) => {
              setSelectedEmploymentType(event.currentTarget.value as EmploymentType);
              setSelectedEmployeeId("");
            }}
          >
            <option value="employee">Employee</option>
            <option value="intern">Intern</option>
          </select>
        </label>
        <Button type="submit" disabled={assignBusy || !selectedEmployeeId}>
          {assignBusy ? "Submitting…" : "Submit agreement"}
        </Button>
      </form>

      <div className="agreement-workspace-grid">
      <section className="panel agreement-history-card">
        <div className="agreement-history-heading">
          <div>
            <span className="agreement-section-kicker">AGREEMENT STATUS</span>
            <h2>Employee agreements</h2>
            <p>Pending agreements include employee signatures awaiting completion and admin review.</p>
          </div>
          <span className="agreement-history-count">{data?.agreements.length ?? 0} records</span>
        </div>
        <div className="agreement-list-controls">
          <label className="agreement-search-wrap">
            <Search size={16} aria-hidden="true" />
            <input
              value={agreementQuery}
              onChange={(event) => setAgreementQuery(event.target.value)}
              placeholder="Search employee…"
              aria-label="Search agreements by employee"
            />
          </label>
        </div>
        <div className="agreement-status-tabs" role="tablist" aria-label="Agreement status">
          {([
            ["all", "All"],
            ["employee_pending", "Pending"],
            ["submitted", "Admin review"],
            ["approved", "Approved"],
            ["expired", "Expired"],
          ] as const).map(([filter, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === filter}
              className={statusFilter === filter ? "is-active" : ""}
              onClick={() => setStatusFilter(filter)}
              key={filter}
            >
              {label}
            </button>
          ))}
        </div>
        {loading ? (
          <LoadingState />
        ) : filteredAgreements.length ? (
          <div className="agreement-table-wrap">
            <table className="agreement-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Agreement</th>
                  <th>Status</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {filteredAgreements.map((agreement) => {
                  const isEmployeePending = agreement.status === "sent" || agreement.status === "pending";
                  const displayStatus = isEmployeePending ? "pending" : agreement.status;
                  return (
                    <tr key={agreement.id}>
                      <td>
                        <button
                          type="button"
                          className="agreement-employee-cell agreement-profile-open"
                          aria-label={`Open ${agreement.employeeName}'s agreement`}
                          onClick={() => setPreviewAgreement(agreement)}
                        >
                          <UserAvatar
                            user={{ name: agreement.employeeName, photoUrl: agreement.photoUrl }}
                            className="agreement-employee-avatar"
                          />
                          <div>
                            <strong>{agreement.employeeName}</strong>
                            <small>{agreement.position} · {agreement.employeeCode}</small>
                          </div>
                        </button>
                      </td>
                      <td>
                        <strong>{typeLabel(agreement.employmentType)}</strong>
                        <small>{agreement.templateName} · v{agreement.templateVersion}</small>
                      </td>
                      <td>
                        <span className={`agreement-status-pill agreement-status-${displayStatus}`}>
                          {isEmployeePending ? "Pending" : statusLabels[agreement.status]}
                        </span>
                      </td>
                      <td>
                        {agreement.status === "submitted"
                          ? `Submitted ${dateLabel(agreement.submittedAt)}`
                          : agreement.status === "done"
                            ? `Approved · Expires ${agreement.expiresAt ? dateLabel(agreement.expiresAt) : "date unavailable"}`
                            : agreement.status === "sent"
                              ? `Sent ${dateLabel(agreement.sentAt)}`
                              : agreement.status === "pending"
                                ? `Due ${dateLabel(agreement.dueAt)}`
                                : agreement.status === "expired" && agreement.tenureExpired && agreement.expiresAt
                                  ? `Expired ${dateLabel(agreement.expiresAt)}`
                                  : `Expired ${dateLabel(agreement.dueAt)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title={statusFilter === "all" && !agreementQuery ? "No agreement activity yet" : "No agreements match"}
            detail={agreementQuery || statusFilter !== "all"
              ? "Try changing the search or status filter."
              : "Select an employee and position above, then submit an agreement."}
            icon={<FileCheck2 size={22} />}
          />
        )}
      </section>
      </div>
      {previewAgreement && (
        <CompanyAgreementDialog
          agreementId={previewAgreement.id}
          employeeId={previewAgreement.employeeId}
          reviewMode={previewAgreement.status === "submitted"}
          notify={notify}
          onClose={() => setPreviewAgreement(null)}
          onSubmitted={() => {
            setPreviewAgreement(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
