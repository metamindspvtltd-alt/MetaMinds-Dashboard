import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  Download,
  FileText,
  Pencil,
  Save,
  FolderGit2,
  Search,
  X,
} from "lucide-react";
import type { AutoWorkReport, DailyWorkReport, NotifyFn, User } from "../../types";
import { api, durationLabel, formatDate, formatTime, shortEmployeeId } from "../../services/api";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { EmployeeAttendanceDetail } from "../employees/EmployeeAttendanceDetail";

export interface DailyWorkReportsViewProps {
  user: User;
  notify: NotifyFn;
  timezone?: string;
  initialDate?: string;
}

export function DailyWorkReportsView({ user, notify, timezone = "Asia/Kolkata", initialDate = "" }: DailyWorkReportsViewProps) {
  const [reports, setReports] = useState<DailyWorkReport[]>([]);
  const [automaticReports, setAutomaticReports] = useState<AutoWorkReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState(initialDate);
  const [dateTo, setDateTo] = useState(initialDate);
  const [selectedReport, setSelectedReport] = useState<DailyWorkReport | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [editingReportId, setEditingReportId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState({ workSummary: "", projectReference: "", blockers: "" });
  const [savingReport, setSavingReport] = useState(false);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);
      if (search.trim()) params.set("employeeId", search.trim());
      const query = params.toString() ? `?${params.toString()}` : "";
      const [data, automation] = await Promise.all([
        api<DailyWorkReport[]>(`/api/daily-work-reports${query}`),
        api<AutoWorkReport[]>("/api/attendance/auto-reports"),
      ]);
      setReports(data);
      setAutomaticReports(automation.filter((item) => item.status !== "submitted"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to load daily work reports.", "error");
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, search, notify]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const filteredReports = reports.filter((r) => {
    if (!search.trim()) return true;
    const term = search.toLowerCase();
    return (
      (r.employeeName?.toLowerCase().includes(term) ?? false) ||
      (r.companyEmployeeId?.toLowerCase().includes(term) ?? false) ||
      r.workSummary.toLowerCase().includes(term) ||
      (r.projectReference?.toLowerCase().includes(term) ?? false)
    );
  });

  function beginEdit(report: DailyWorkReport) {
    setEditingReportId(report.id);
    setEditDraft({
      workSummary: report.workSummary,
      projectReference: report.projectReference ?? "",
      blockers: report.blockers ?? "",
    });
  }

  async function saveReport() {
    if (!selectedReport || savingReport) return;
    setSavingReport(true);
    try {
      const updated = await api<DailyWorkReport>(`/api/daily-work-reports/${selectedReport.id}`, {
        method: "POST",
        body: JSON.stringify(editDraft),
      });
      setReports((current) => current.map((report) => report.id === updated.id ? updated : report));
      setSelectedReport(updated);
      setEditingReportId(null);
      notify("Daily work report updated.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to update your daily work report.", "error");
    } finally {
      setSavingReport(false);
    }
  }

  function exportReports() {
    const escapeCell = (value: string | number | null | undefined) => {
      const text = String(value ?? "");
      const safe = /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const columns = ["Work date", "Employee", "Employee ID", "Worked minutes", "Work summary", "Project / task", "Blockers", "Submitted at"];
    const rows = filteredReports.map((report) => [
      report.workDate,
      report.employeeName || user.name,
      report.companyEmployeeId || user.employeeId || "",
      report.workedMinutes ?? "",
      report.workSummary,
      report.projectReference ?? "",
      report.blockers ?? "",
      report.submittedAt,
    ]);
    const csv = [columns, ...rows].map((row) => row.map(escapeCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `daily-work-reports-${dateFrom || "all"}-to-${dateTo || "all"}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="daily-work-reports-view">
      {user.role !== "employee" && (
        <section className="panel" aria-labelledby="pending-auto-report-heading" style={{ marginBottom: 18 }}>
          <div className="panel-heading">
            <div>
              <h2 id="pending-auto-report-heading">Automatic Check-Out Reports</h2>
              <p>Today's pending employee work summaries. Previous workdays are not shown.</p>
            </div>
            <span className="panel-badge">{loading ? "Loading…" : `${automaticReports.length} pending`}</span>
          </div>
          {loading && <LoadingState />}
          {!loading && automaticReports.length === 0 && (
            <EmptyState
              title="No automatic check-out reports for today"
              detail="Reports from previous workdays are not shown here."
            />
          )}
          {automaticReports.length > 0 && <div className="table-scroll">
            <table className="work-reports-table">
              <thead><tr><th>Employee</th><th>Work date</th><th>Active hours</th><th>Due date</th><th>Status</th></tr></thead>
              <tbody>
                {automaticReports.map((entry) => (
                  <tr
                    key={entry.attendanceRecordId}
                    className={entry.employeeRowId ? "table-row-interactive" : undefined}
                    onClick={() => entry.employeeRowId && setSelectedEmployeeId(entry.employeeRowId)}
                  >
                    <td>
                      {entry.employeeRowId ? (
                        <button
                          type="button"
                          className="table-person"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedEmployeeId(entry.employeeRowId!);
                          }}
                        >
                          <UserAvatar user={{ name: entry.employeeName || "Employee", photoUrl: entry.photoUrl }} className="table-avatar" />
                          <div>
                            <strong className="emp-name-with-id">
                              <span>{entry.employeeName}</span>
                              {entry.employeeCode && <span className="emp-short-id">{shortEmployeeId(entry.employeeCode)}</span>}
                            </strong>
                          </div>
                        </button>
                      ) : (
                        <div className="employee-cell-with-avatar">
                          <UserAvatar user={{ name: entry.employeeName || "Employee", photoUrl: entry.photoUrl }} className="table-avatar" />
                          <div>
                            <strong className="emp-name-with-id">
                              <span>{entry.employeeName}</span>
                              {entry.employeeCode && <span className="emp-short-id">{shortEmployeeId(entry.employeeCode)}</span>}
                            </strong>
                          </div>
                        </div>
                      )}
                    </td>
                    <td>{formatDate(entry.workDate)}</td>
                    <td>{durationLabel(entry.activeWorkMinutes)}</td>
                    <td>{new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: timezone }).format(new Date(entry.dueAt))}</td>
                    <td><span className="status-pill">{entry.status === "overdue" ? "Overdue" : "Pending"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
        </section>
      )}
      {/* Search and Filters */}
      <div className="reports-filter-bar">
        <div className="reports-search-wrap">
          <Search size={16} className="reports-search-icon" />
          <input
            type="text"
            placeholder={user.role === "employee" ? "Search summary or project..." : "Search employee, ID, or keywords..."}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="reports-search-input"
          />
        </div>
        <label className="reports-date-filter">
          <CalendarDays size={16} className="reports-date-icon" />
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="reports-date-input"
            aria-label="Reports from date"
          />
          <span>From</span>
        </label>
        <label className="reports-date-filter">
          <CalendarDays size={16} className="reports-date-icon" />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="reports-date-input"
            aria-label="Reports through date"
          />
          <span>To</span>
        </label>
        <button
          type="button"
          className="reports-export-btn"
          onClick={exportReports}
          disabled={loading || filteredReports.length === 0 || Boolean(dateFrom && dateTo && dateFrom > dateTo)}
        >
          <Download size={15} /> Export Excel CSV
        </button>
      </div>

      {loading ? (
        <LoadingState />
      ) : filteredReports.length ? (
        <div className="table-scroll">
          <table className="work-reports-table">
            <thead>
              <tr>
                {user.role !== "employee" && <th>Employee</th>}
                <th>Date</th>
                <th>Worked</th>
                <th>Work Summary</th>
                <th>Project / Task</th>
                <th>Submitted</th>
                <th>Details</th>
                {user.role === "employee" && <th>Edit</th>}
              </tr>
            </thead>
            <tbody>
              {filteredReports.map((report) => {
                const clickableEmployeeId = user.role !== "employee" && report.employeeId ? report.employeeId : null;
                return (
                <tr
                  key={report.id}
                  className={clickableEmployeeId ? "table-row-interactive" : undefined}
                  onClick={() => clickableEmployeeId && setSelectedEmployeeId(clickableEmployeeId)}
                >
                  {user.role !== "employee" && (
                    <td>
                      <button
                        type="button"
                        className="table-person"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (clickableEmployeeId) setSelectedEmployeeId(clickableEmployeeId);
                        }}
                      >
                        <UserAvatar user={{ name: report.employeeName || "Employee", photoUrl: report.photoUrl }} className="table-avatar" />
                        <div className="report-emp-cell">
                          <strong className="emp-name-with-id">
                            <span>{report.employeeName || "Employee"}</span>
                            {report.companyEmployeeId && <span className="emp-short-id">{shortEmployeeId(report.companyEmployeeId)}</span>}
                          </strong>
                          <small className="table-sub">{report.department || "Team member"}</small>
                        </div>
                      </button>
                    </td>
                  )}
                  <td>
                    <span className="report-date-cell">{formatDate(report.workDate)}</span>
                  </td>
                  <td>
                    <span className="report-worked-pill">{durationLabel(report.workedMinutes)}</span>
                  </td>
                  <td className="report-summary-cell">
                    <p className="report-summary-snippet" title={report.workSummary}>
                      {report.workSummary.length > 85
                        ? `${report.workSummary.slice(0, 85)}...`
                        : report.workSummary}
                    </p>
                  </td>
                  <td>
                    {report.assignedTaskTitle || report.projectReference ? (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
                        <span className="project-ref-chip" title={report.assignedTaskTitle || report.projectReference || undefined}>
                          {report.assignedTaskTitle || report.projectReference}
                        </span>
                        {report.workCompletionLevel !== null && report.workCompletionLevel !== undefined && (
                          <span className="report-completion-pill">{report.workCompletionLevel}% done</span>
                        )}
                      </div>
                    ) : report.workCompletionLevel !== null && report.workCompletionLevel !== undefined ? (
                      <span className="report-completion-pill">{report.workCompletionLevel}% done</span>
                    ) : (
                      <span className="muted-cell">—</span>
                    )}
                  </td>
                  <td>
                    <span className="report-time-cell">{formatTime(report.submittedAt, timezone)}</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn-view-report"
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelectedReport(report);
                      }}
                      title="View complete report"
                    >
                      View
                    </button>
                  </td>
                  {user.role === "employee" && (
                    <td>
                      <button
                        type="button"
                        className="btn-view-report"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedReport(report);
                          beginEdit(report);
                        }}
                        title="Edit submitted report"
                        aria-label={`Edit report for ${formatDate(report.workDate)}`}
                      >
                        <Pencil size={14} /> Edit
                      </button>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          title="No daily work reports"
          detail={
            dateFrom || dateTo || search
              ? "No work reports match your search criteria. Try adjusting your filters."
              : "Completed daily work summaries will be visible here after check-out."
          }
          icon={<FileText size={22} />}
        />
      )}

      {/* Report Details Modal */}
      {selectedReport && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedReport(null);
              setEditingReportId(null);
            }
          }}
        >
          <div className="modal-dialog report-details-modal" role="dialog" aria-modal="true" aria-labelledby="report-modal-title">
            <div className="modal-header">
              <div>
                <h3 id="report-modal-title" style={{ margin: 0, fontSize: "1.125rem", fontWeight: 700, color: "#0f172a" }}>
                  Daily Work Report
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: "0.8125rem", color: "#64748b" }}>
                  {formatDate(selectedReport.workDate)} · {selectedReport.employeeName ? `${selectedReport.employeeName} (${selectedReport.companyEmployeeId})` : "Personal Report"}
                </p>
              </div>
              <button
                type="button"
                className="checkout-close-btn"
                aria-label="Close"
                onClick={() => {
                  setSelectedReport(null);
                  setEditingReportId(null);
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ marginTop: "16px" }}>
              <div className="report-modal-meta-grid">
                <div>
                  <small>WORKED HOURS</small>
                  <strong>{durationLabel(selectedReport.workedMinutes)}</strong>
                </div>
                <div>
                  <small>CHECKOUT TYPE</small>
                  <strong>{selectedReport.checkoutReason ? selectedReport.checkoutReason.replace(/_/g, " ") : "Workday Complete"}</strong>
                </div>
                <div>
                  <small>SUBMITTED AT</small>
                  <strong>{formatTime(selectedReport.submittedAt, timezone)}</strong>
                </div>
                {selectedReport.department && (
                  <div>
                    <small>DEPARTMENT</small>
                    <strong>{selectedReport.department}</strong>
                  </div>
                )}
                {selectedReport.workCompletionLevel !== null && selectedReport.workCompletionLevel !== undefined && (
                  <div>
                    <small>WORK COMPLETED</small>
                    <strong>{selectedReport.workCompletionLevel}%</strong>
                  </div>
                )}
              </div>

              <div className="report-detail-section" style={{ marginTop: "16px" }}>
                <h4 className="detail-section-title">
                  <FileText size={16} /> Work Summary
                </h4>
                {editingReportId === selectedReport.id ? (
                  <textarea
                    className="report-edit-textarea"
                    minLength={20}
                    maxLength={2000}
                    required
                    value={editDraft.workSummary}
                    onChange={(event) => setEditDraft((current) => ({ ...current, workSummary: event.target.value }))}
                    aria-label="Edit work summary"
                  />
                ) : (
                  <div className="detail-summary-box">{selectedReport.workSummary}</div>
                )}
              </div>

              {(selectedReport.projectReference || editingReportId === selectedReport.id) && (
                <div className="report-detail-section" style={{ marginTop: "14px" }}>
                  <h4 className="detail-section-title">
                    <FolderGit2 size={16} /> Project / Task Reference
                  </h4>
                  {editingReportId === selectedReport.id ? (
                    <input
                      className="report-edit-input"
                      maxLength={255}
                      value={editDraft.projectReference}
                      onChange={(event) => setEditDraft((current) => ({ ...current, projectReference: event.target.value }))}
                      aria-label="Edit project or task reference"
                    />
                  ) : <div className="detail-meta-box">{selectedReport.projectReference}</div>}
                </div>
              )}

              {(selectedReport.blockers || editingReportId === selectedReport.id) && (
                <div className="report-detail-section" style={{ marginTop: "14px" }}>
                  <h4 className="detail-section-title" style={{ color: "#d97706" }}>
                    <AlertCircle size={16} /> Challenges / Blockers
                  </h4>
                  {editingReportId === selectedReport.id ? (
                    <textarea
                      className="report-edit-textarea"
                      maxLength={1000}
                      value={editDraft.blockers}
                      onChange={(event) => setEditDraft((current) => ({ ...current, blockers: event.target.value }))}
                      aria-label="Edit blockers"
                    />
                  ) : <div className="detail-meta-box blocker-box">{selectedReport.blockers}</div>}
                </div>
              )}
            </div>

            <div className="modal-actions" style={{ marginTop: "20px", display: "flex", justifyContent: "flex-end" }}>
              {editingReportId === selectedReport.id && (
                <button
                  type="button"
                  className="checkout-btn-cancel"
                  disabled={savingReport}
                  onClick={() => setEditingReportId(null)}
                >
                  Cancel edit
                </button>
              )}
              {user.role === "employee" && editingReportId !== selectedReport.id && (
                <button type="button" className="btn-view-report" onClick={() => beginEdit(selectedReport)}>
                  <Pencil size={14} /> Edit report
                </button>
              )}
              {editingReportId === selectedReport.id ? (
                <button
                  type="button"
                  className="btn-view-report"
                  disabled={savingReport || editDraft.workSummary.trim().length < 20}
                  onClick={() => void saveReport()}
                >
                  <Save size={14} /> {savingReport ? "Saving…" : "Save report"}
                </button>
              ) : null}
              <button
                type="button"
                className="checkout-btn-cancel"
                onClick={() => {
                  setSelectedReport(null);
                  setEditingReportId(null);
                }}
              >
                Close
              </button>
            </div>
          </div>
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
