import { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  FileText,
  FileCheck2,
  MoreHorizontal,
  ShieldCheck,
  X,
} from "lucide-react";
import type { ApplicationDocumentMeta, ApplicationDocumentType } from "../../types";
import { api, durationLabel } from "../../services/api";
import { CustomMonthPicker } from "../../components/ui/CustomMonthPicker";
import {
  APPLICATION_DOC_LABELS,
  applicationDocumentTitle,
  buildDecryptedPreviewDoc,
  ReadOnlyDocumentViewer,
  type DecryptedPreviewDoc,
} from "../../components/ui/DocumentPreview";
import { LoadingState } from "../../components/ui/LoadingState";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";
import type { NotifyFn } from "../../types";
import { CompanyAgreementDialog } from "../agreements/CompanyAgreementDialog";

type CompanyAgreementDocument = {
  id: number;
  status: "sent" | "pending" | "done" | "expired";
  reviewStatus: "submitted" | "approved";
  sentAt: string;
  deadlineStartedAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  employmentType: "employee" | "intern";
  templateName: string;
  templateVersion: number;
};

type DetailEmployee = {
  id: number;
  employeeId: string;
  name: string;
  role: string;
  employmentType: "employee" | "intern";
  position: string;
  department: string | null;
  team: string | null;
  photoUrl: string | null;
  phone: string | null;
  active?: number;
  restrictedAt?: string | null;
  archivedAt?: string | null;
};

type DetailStats = {
  dayOff: number;
  overtimeDays: number;
  noClockOut: number;
  offTimeQuotaMinutes: number;
  absent: number;
};

type DetailResponse = {
  employee: DetailEmployee;
  canViewDocuments?: boolean;
  timezone: string;
  month: string;
  today: string;
  previousEmployeeId: number | null;
  nextEmployeeId: number | null;
  employeeIndex: number;
  visibleEmployeeCount: number;
  stats: { current: DetailStats; previous: DetailStats };
};

function roleLabel(employee: DetailEmployee) {
  if (employee.employmentType === "intern") return "Intern";
  if (employee.role === "team_lead") return "Team Lead";
  if (employee.role === "hr") return "HR";
  if (employee.role === "ceo") return "HR";
  return "Employee";
}

function comparisonParts(current: number, previous: number, minutes = false) {
  const difference = current - previous;
  const formatted = minutes
    ? durationLabel(Math.abs(difference))
    : String(Math.abs(difference));
  if (difference > 0) {
    return { prefix: `+ ${formatted}`, suffix: "vs last month", tone: "pos" as const };
  }
  if (difference < 0) {
    return { prefix: `– ${formatted}`, suffix: "vs last month", tone: "neg" as const };
  }
  return { prefix: minutes ? "0m" : "0", suffix: "vs last month", tone: "zero" as const };
}

export function EmployeeAttendanceDetail({
  employeeId,
  notify,
  onClose,
  onEmployeeChange,
  allowDocumentViewing = false,
}: {
  employeeId: number;
  notify: NotifyFn;
  onClose: () => void;
  onEmployeeChange: (employeeId: number) => void;
  allowDocumentViewing?: boolean;
}) {
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [showDetails, setShowDetails] = useState(false);
  const [showDocuments, setShowDocuments] = useState(false);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState("");
  const [docsList, setDocsList] = useState<ApplicationDocumentMeta[] | null>(null);
  const [companyAgreements, setCompanyAgreements] = useState<CompanyAgreementDocument[] | null>(null);
  const [openAgreementId, setOpenAgreementId] = useState<number | null>(null);
  const [loadingDocKey, setLoadingDocKey] = useState<ApplicationDocumentType | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DecryptedPreviewDoc | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const clearPreviewDoc = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewDoc(null);
  }, []);

  useEffect(() => {
    setShowDocuments(false);
    setDocsList(null);
    setDocsError("");
    setLoadingDocKey(null);
    clearPreviewDoc();
  }, [employeeId, clearPreviewDoc]);

  useEffect(() => () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  const openDocumentsDrawer = useCallback(async () => {
    if (showDocuments) {
      setShowDocuments(false);
      return;
    }
    setShowDocuments(true);
    if (docsList !== null) return;
    setDocsLoading(true);
    setDocsError("");
    try {
      const [response, agreementsResponse] = await Promise.all([
        api<{ documents: ApplicationDocumentMeta[] }>(`/api/employees/${employeeId}/documents`),
        api<{ agreements: CompanyAgreementDocument[] }>(`/api/employees/${employeeId}/company-agreements`),
      ]);
      setDocsList(response.documents ?? []);
      setCompanyAgreements(agreementsResponse.agreements.filter((agreement) =>
        agreement.status === "done" && agreement.reviewStatus === "approved",
      ));
    } catch (cause) {
      setDocsError(cause instanceof Error ? cause.message : "Could not load employee documents.");
    } finally {
      setDocsLoading(false);
    }
  }, [showDocuments, docsList, employeeId]);

  useEffect(() => {
    setShowDocuments(false);
    setDocsList(null);
    setCompanyAgreements(null);
    setOpenAgreementId(null);
    clearPreviewDoc();
  }, [employeeId, clearPreviewDoc]);

  const inspectEmployeeDocument = useCallback(async (docType: ApplicationDocumentType) => {
    setLoadingDocKey(docType);
    setDocsError("");
    try {
      const result = await api<{
        docType: ApplicationDocumentType;
        originalName: string;
        mimeType: string;
        dataUrl: string;
      }>(`/api/employees/${employeeId}/documents/${docType}`);
      const next = buildDecryptedPreviewDoc(result, applicationDocumentTitle(docType));
      clearPreviewDoc();
      if (next.isBlob) previewUrlRef.current = next.previewUrl;
      setPreviewDoc(next);
    } catch (cause) {
      setDocsError(cause instanceof Error ? cause.message : "Unable to view this encrypted document.");
    } finally {
      setLoadingDocKey(null);
    }
  }, [employeeId, clearPreviewDoc]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setDetail(null);
    try {
      const response = await api<DetailResponse>(`/api/employees/${employeeId}/attendance?month=${month}`);
      setDetail(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Attendance details could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [employeeId, month]);

  useEffect(() => {
    void load();
  }, [load]);

  function shiftMonth(offset: number) {
    const [year, monthNumber] = month.split("-").map(Number);
    const shifted = new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
    setMonth(shifted.toISOString().slice(0, 7));
  }

  const statCards = detail ? [
    { label: "Day off", current: detail.stats.current.dayOff, previous: detail.stats.previous.dayOff, minutes: false },
    { label: "Overtime days", current: detail.stats.current.overtimeDays, previous: detail.stats.previous.overtimeDays, minutes: false },
    { label: "No clock-out", current: detail.stats.current.noClockOut, previous: detail.stats.previous.noClockOut, minutes: false },
    { label: "Off time quota", current: detail.stats.current.offTimeQuotaMinutes, previous: detail.stats.previous.offTimeQuotaMinutes, minutes: true },
    { label: "Absent", current: detail.stats.current.absent, previous: detail.stats.previous.absent, minutes: false },
  ] : [];

  return (
    <div className="modal-backdrop employee-attendance-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="employee-attendance-panel img4-panel" role="dialog" aria-modal="true" aria-labelledby="employee-attendance-title">
        <div className="img4-topbar">
          <div className="img4-pager">
            <button
              type="button"
              className="img4-circle-btn"
              disabled={!detail?.previousEmployeeId}
              onClick={() => detail?.previousEmployeeId && onEmployeeChange(detail.previousEmployeeId)}
              aria-label="Previous employee"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="img4-circle-btn"
              disabled={!detail?.nextEmployeeId}
              onClick={() => detail?.nextEmployeeId && onEmployeeChange(detail.nextEmployeeId)}
              aria-label="Next employee"
            >
              <ChevronRight size={16} />
            </button>
            <span className="img4-pager-text">
              {detail ? `${detail.employeeIndex} out of ${detail.visibleEmployeeCount}` : "Loading…"}
            </span>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close attendance detail">
            <X size={20} />
          </button>
        </div>

        <div className="img4-scroll-body">
        <header className="img4-header">
          <div className="img4-identity">
            <UserAvatar
              user={{ name: detail?.employee.name ?? "Employee", photoUrl: detail?.employee.photoUrl }}
              className="img4-avatar"
            />
            <div className="img4-identity-copy">
              <div className="img4-identity-title-row">
                <h2 id="employee-attendance-title">{detail?.employee.name ?? "Loading employee…"}</h2>
                {detail?.employee.archivedAt ? (
                  <StatusPill status="archived" />
                ) : detail?.employee.restrictedAt ? (
                  <StatusPill status="restricted" />
                ) : null}
              </div>
              <div className="img4-meta-grid">
                <div>
                  <small>Role</small>
                  <strong>{detail ? (detail.employee.position || roleLabel(detail.employee)) : "—"}</strong>
                </div>
                <div>
                  <small>Employee ID</small>
                  <strong>#{detail?.employee.employeeId ?? "—"}</strong>
                </div>
                <div>
                  <small>Phone Number</small>
                  <span className="img4-phone-pill">{detail?.employee.phone || "Not set"}</span>
                </div>
              </div>
            </div>
          </div>
          <div className="img4-header-actions">
            {allowDocumentViewing && detail?.canViewDocuments && (
              <button
                type="button"
                className={`img4-btn-outline ${showDocuments ? "is-active" : ""}`}
                onClick={() => void openDocumentsDrawer()}
              >
                <FileText size={15} /> {showDocuments ? "Hide Documents" : "Documents"}
              </button>
            )}
            <button
              type="button"
              className="img4-btn-outline"
              onClick={() => setShowDetails((prev) => !prev)}
            >
              {showDetails ? "Hide Details" : "View Details"}
            </button>
            <button
              type="button"
              className="img4-btn-primary"
              onClick={() => void load()}
              title="Refresh attendance log"
            >
              <CalendarPlus size={15} /> Refresh Attendance
            </button>
            <div className="img4-more-wrap">
              <button
                type="button"
                className="img4-btn-icon"
                aria-label="More options"
                onClick={() => setMoreOpen((prev) => !prev)}
              >
                <MoreHorizontal size={16} />
              </button>
              {moreOpen && (
                <div className="img4-more-menu">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDetails((prev) => !prev);
                      setMoreOpen(false);
                    }}
                  >
                    {showDetails ? "Hide employee details" : "Show employee details"}
                  </button>
                  {allowDocumentViewing && detail?.canViewDocuments && (
                    <button
                      type="button"
                      onClick={() => {
                        void openDocumentsDrawer();
                        setMoreOpen(false);
                      }}
                    >
                      {showDocuments ? "Hide employee documents" : "View employee documents"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void load();
                      setMoreOpen(false);
                    }}
                  >
                    Reload month data
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onClose();
                    }}
                  >
                    Close panel
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {showDetails && detail && (
          <div className="img4-details-drawer">
            <div><small>Department</small><strong>{detail.employee.department || "Unassigned"}</strong></div>
            <div><small>Team</small><strong>{detail.employee.team || "Unassigned"}</strong></div>
            <div><small>Employment Type</small><strong style={{ textTransform: "capitalize" }}>{detail.employee.employmentType}</strong></div>
            <div><small>Daily target</small><strong>8 active work hours</strong></div>
          </div>
        )}

        {allowDocumentViewing && showDocuments && detail?.canViewDocuments && (
          <section className="emp-docs-drawer" aria-label="Encrypted employee documents">
            <div className="emp-docs-drawer-head">
              <div>
                <strong>
                  <ShieldCheck size={15} aria-hidden="true" /> Encrypted Employee Documents
                </strong>
                <span>Admin view-only verification · Downloads and full-screen expansion disabled</span>
              </div>
              <button
                type="button"
                className="img4-btn-outline"
                onClick={() => setShowDocuments(false)}
              >
                Close
              </button>
            </div>
            {docsLoading ? (
              <LoadingState />
            ) : docsError ? (
              <div className="form-error-banner" role="alert">{docsError}</div>
            ) : docsList && docsList.length > 0 ? (
              <>
                <div className="emp-docs-grid">
                  {docsList.map((item) => {
                    const metaDef = APPLICATION_DOC_LABELS.find((label) => label.key === item.docType);
                    const isActive = previewDoc?.docType === item.docType;
                    return (
                      <div key={item.id} className={`emp-doc-item ${isActive ? "is-active" : ""}`}>
                        <span className="emp-doc-icon" aria-hidden="true">
                          {metaDef?.icon ?? <FileText size={15} />}
                        </span>
                        <div className="emp-doc-copy">
                          <strong>{metaDef?.title ?? item.docType}</strong>
                          <small>{Math.max(1, Math.ceil(item.sizeBytes / 1024))} KB · Encrypted</small>
                        </div>
                        <button
                          type="button"
                          className="emp-doc-view-btn"
                          disabled={loadingDocKey === item.docType}
                          onClick={() => {
                            if (isActive) clearPreviewDoc();
                            else void inspectEmployeeDocument(item.docType);
                          }}
                          aria-label={`${isActive ? "Close" : "View"} ${metaDef?.title ?? item.docType}`}
                        >
                          {loadingDocKey === item.docType ? "Opening…" : isActive ? <><X size={14} /> Close</> : "View"}
                        </button>
                      </div>
                    );
                  })}
                </div>
                {previewDoc && (
                  <div className="emp-doc-inline-preview">
                    <div className="emp-doc-inline-head">
                      <div>
                        <strong>{previewDoc.title}</strong>
                        <small>{previewDoc.originalName}</small>
                      </div>
                      <button
                        type="button"
                        className="emp-doc-close-btn"
                        onClick={clearPreviewDoc}
                        aria-label="Close document preview"
                      >
                        <X size={15} /> Close preview
                      </button>
                    </div>
                    <ReadOnlyDocumentViewer doc={previewDoc} compact />
                  </div>
                )}
              </>
            ) : (
              <p className="emp-docs-empty">No onboarding documents are attached to this employee record.</p>
            )}
            <section className="emp-agreement-documents" aria-labelledby="employee-agreements-title">
              <div className="emp-agreement-documents-heading">
                <ShieldCheck size={16} aria-hidden="true" />
                <div>
                  <strong id="employee-agreements-title">Company Agreements</strong>
                  <span>Completed signed records · view only</span>
                </div>
              </div>
              {docsLoading ? null : companyAgreements?.length ? (
                <div className="emp-docs-grid">
                  {companyAgreements.map((agreement) => (
                    <div className="emp-doc-item" key={agreement.id}>
                      <span className="emp-doc-icon" aria-hidden="true"><FileCheck2 size={15} /></span>
                      <div className="emp-doc-copy">
                        <strong>{agreement.employmentType === "intern" ? "Intern Agreement" : "Employee Agreement"}</strong>
                        <small>{agreement.templateName} · Version {agreement.templateVersion}</small>
                      </div>
                      <button
                        type="button"
                        className="emp-doc-view-btn"
                        onClick={() => setOpenAgreementId(agreement.id)}
                      >
                        View
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="emp-docs-empty">No completed company agreements are available.</p>
              )}
            </section>
          </section>
        )}

        {loading ? <LoadingState /> : error ? (
          <div className="form-error-banner" role="alert">{error}</div>
        ) : detail ? (
          <>
            <div className="img4-kpi-strip">
              {statCards.map((card) => {
                const delta = comparisonParts(card.current, card.previous, card.minutes);
                return (
                  <article className="img4-kpi-cell" key={card.label}>
                    <span className="img4-kpi-label">{card.label}</span>
                    <strong className="img4-kpi-value">
                      {card.minutes ? durationLabel(card.current) : card.current}
                    </strong>
                    <small className="img4-kpi-delta">
                      <span className={`img4-delta-${delta.tone}`}>{delta.prefix}</span>{" "}
                      <span>{delta.suffix}</span>
                    </small>
                  </article>
                );
              })}
            </div>

            <div className="img4-controls-bar">
              <div className="img4-month-nav">
                <CustomMonthPicker value={month} onChange={setMonth} align="left" compact />
                <div className="img4-month-arrows">
                  <button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                    <ChevronLeft size={15} />
                  </button>
                  <button type="button" onClick={() => shiftMonth(1)} aria-label="Next month">
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : null}
        </div>
        {openAgreementId !== null && (
          <CompanyAgreementDialog
            key={`${employeeId}-${openAgreementId}`}
            agreementId={openAgreementId}
            employeeId={employeeId}
            notify={notify}
            onClose={() => setOpenAgreementId(null)}
          />
        )}
      </section>
    </div>
  );
}
