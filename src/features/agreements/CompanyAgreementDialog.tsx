import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Clock3, FileCheck2, ShieldCheck, Upload, X } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { toViewOnlyPdfUrl } from "../../components/ui/DocumentPreview";
import { api, formatDate } from "../../services/api";
import type { NotifyFn } from "../../types";

type AgreementDetail = {
  id: number;
  status: "sent" | "pending" | "done" | "expired";
  reviewStatus: "submitted" | "approved";
  sentAt: string;
  deadlineStartedAt: string | null;
  dueAt: string | null;
  expiresAt: string | null;
  completedAt: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  employmentType: "employee" | "intern";
  templateVersion: number;
  employee: {
    fullName: string;
    employeeId: string;
    email: string;
    address: string;
    position: string;
    department: string;
    dateOfJoining: string;
  };
  template: {
    originalName: string;
    mimeType: string;
    dataUrl: string;
  };
  response: {
    address: string;
    fullName: string;
    employeeId?: string;
    readAndUnderstood: boolean;
    acceptedTerms: boolean;
    signatureDataUrl: string;
    completedAt: string;
  } | null;
  approval: {
    authorizedSignatory: string;
    designation: string;
    approvalDate?: string;
    signatureDataUrl: string;
    approvedAt: string;
  } | null;
};

const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const allowedSignatureTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read the signature image."));
    };
    reader.onerror = () => reject(new Error("Could not read the signature image."));
    reader.readAsDataURL(file);
  });
}

function formatDateTime(value: string | null) {
  if (!value) return "Not started";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "Not available"
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function timeRemaining(dueAt: string, now: number) {
  const remaining = Math.max(0, Date.parse(dueAt) - now);
  if (!Number.isFinite(remaining)) return "Deadline unavailable";
  const hours = Math.floor(remaining / 3_600_000);
  const minutes = Math.floor((remaining % 3_600_000) / 60_000);
  return remaining === 0 ? "Deadline reached" : `${hours}h ${minutes}m remaining`;
}

export function CompanyAgreementDialog({
  agreementId,
  employeeId,
  reviewMode = false,
  notify,
  onClose,
  onSubmitted,
}: {
  agreementId: number;
  employeeId?: number;
  reviewMode?: boolean;
  notify: NotifyFn;
  onClose: () => void;
  onSubmitted?: () => void;
}) {
  const [detail, setDetail] = useState<AgreementDetail | null>(null);
  const [address, setAddress] = useState("");
  const [signatureDataUrl, setSignatureDataUrl] = useState("");
  const [approvalSignatureDataUrl, setApprovalSignatureDataUrl] = useState("");
  const [readAndUnderstood, setReadAndUnderstood] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [employeeName, setEmployeeName] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [authorizedSignatory, setAuthorizedSignatory] = useState("");
  const [designation, setDesignation] = useState("");
  const [approvalDate, setApprovalDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  const readOnly = employeeId !== undefined || detail?.status === "done" || detail?.status === "expired";
  const isAdminReview = reviewMode && detail?.status === "done" && detail.reviewStatus === "submitted";
  const pdfPreview = useMemo(
    () => detail ? toViewOnlyPdfUrl(detail.template.dataUrl) : null,
    [detail?.template.dataUrl],
  );

  useEffect(() => {
    if (!pdfPreview?.isBlob) return;
    return () => URL.revokeObjectURL(pdfPreview.previewUrl.split("#", 1)[0]);
  }, [pdfPreview]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const path = employeeId === undefined
      ? `/api/me/agreements/${agreementId}`
      : `/api/employees/${employeeId}/agreements/${agreementId}`;
    api<AgreementDetail>(path)
      .then((result) => {
        if (!active) return;
        setDetail(result);
        const completion = result.response;
        setAddress(completion?.address ?? result.employee.address);
        setSignatureDataUrl(completion?.signatureDataUrl ?? "");
        setReadAndUnderstood(completion?.readAndUnderstood ?? false);
        setAcceptedTerms(completion?.acceptedTerms ?? false);
        setEmployeeName(completion?.fullName ?? (completion ? result.employee.fullName : ""));
        setEmployeeCode(completion?.employeeId ?? (completion ? result.employee.employeeId : ""));
        setAuthorizedSignatory(result.approval?.authorizedSignatory ?? "");
        setDesignation(result.approval?.designation ?? "");
        setApprovalDate(
          result.approval?.approvalDate ?? result.approvedAt?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
        );
        setApprovalSignatureDataUrl(result.approval?.signatureDataUrl ?? "");
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load this agreement.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [agreementId, employeeId]);

  useEffect(() => {
    if (detail?.status !== "pending" || !detail.dueAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [detail?.status, detail?.dueAt]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if ((readOnly && !isAdminReview) || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const result = isAdminReview
        ? await api<{ ok: boolean }>(`/api/employees/${employeeId}/agreements/${agreementId}/approve`, {
          method: "POST",
          body: JSON.stringify({
            authorizedSignatory,
            designation,
            approvalDate,
            signatureDataUrl: approvalSignatureDataUrl,
          }),
        })
        : await api<{ ok: boolean }>(`/api/me/agreements/${agreementId}/submit`, {
          method: "POST",
          body: JSON.stringify({
            address,
            fullName: employeeName,
            employeeId: employeeCode,
            signatureDataUrl,
            readAndUnderstood,
            acceptedTerms,
          }),
        });
      if (!result.ok) throw new Error("Agreement submission was not confirmed.");
      notify(isAdminReview
        ? "Agreement approved and sent to the employee."
        : "Your agreement was submitted and is waiting for authorized company approval.");
      onSubmitted?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not submit the company agreement.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleSignature(file: File | undefined, isApproval = false) {
    if (!file) return;
    if (!allowedSignatureTypes.has(file.type)) {
      setError("Choose a PNG, JPG, or WebP signature image.");
      return;
    }
    if (file.size > MAX_SIGNATURE_BYTES) {
      setError("Signature image must be 2 MB or smaller.");
      return;
    }
    setError("");
    void readFileAsDataUrl(file)
      .then(isApproval ? setApprovalSignatureDataUrl : setSignatureDataUrl)
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not read the signature image."));
  }

  return (
    <div
      className="agreement-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <section
        className="agreement-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agreement-dialog-title"
      >
        <header className="agreement-dialog-header">
          <div className="agreement-dialog-brand">
            <span className="agreement-brand-icon"><FileCheck2 size={20} /></span>
            <div>
              <p className="eyebrow">METAMINDS · COMPANY DOCUMENTS</p>
              <h2 id="agreement-dialog-title">
                {detail?.status === "done" && detail.reviewStatus === "submitted"
                  ? "Agreement pending company approval"
                  : detail?.status === "done"
                    ? "Approved employment agreement"
                    : detail?.status === "expired"
                      ? "Expired employment agreement"
                    : "Employee employment agreement"}
              </h2>
            </div>
          </div>
          <button type="button" className="icon-button" aria-label="Close agreement" onClick={onClose} disabled={submitting}>
            <X size={20} />
          </button>
        </header>

        {loading ? (
          <div className="agreement-dialog-loading" role="status">Loading your secure agreement…</div>
        ) : error && !detail ? (
          <div className="agreement-dialog-error" role="alert"><AlertCircle size={18} />{error}</div>
        ) : detail ? (
          <>
            <div className="agreement-deadline-banner">
              <Clock3 size={17} aria-hidden="true" />
              <div>
                <strong>
                  {detail.status === "done" && detail.reviewStatus === "submitted"
                    ? `Submitted ${formatDateTime(detail.submittedAt)} · waiting for company approval`
                    : detail.status === "done"
                    ? `Approved ${formatDateTime(detail.approvedAt ?? detail.completedAt)}`
                    : detail.status === "expired"
                      ? "This agreement has expired"
                      : detail.status === "pending" && detail.dueAt
                        ? timeRemaining(detail.dueAt, now)
                        : "Your 48-hour window begins at your first check-in"}
                </strong>
                <span>
                  {detail.status === "pending" && detail.dueAt
                    ? `Due ${formatDateTime(detail.dueAt)}`
                    : detail.status === "expired"
                      ? "Contact HR to request a new agreement."
                      : detail.status === "done" && detail.reviewStatus === "submitted"
                        ? "Your submitted agreement is with the administrator for authorized signatory review. Preview access will be enabled after approval."
                        : "Your agreement and signature are stored securely in your employee documents."}
                </span>
              </div>
            </div>

            <div className="agreement-dialog-grid">
              <form className="agreement-form-panel" onSubmit={(event) => void submit(event)}>
                <section className="agreement-document-parties" aria-labelledby="agreement-document-heading">
                  <span className="agreement-section-kicker">DIGITAL AGREEMENT</span>
                  <h2 id="agreement-document-heading">EMPLOYEE EMPLOYMENT AGREEMENT</h2>
                  <dl className="agreement-document-meta">
                    <div>
                      <dt>Document Type</dt>
                      <dd>Employment Agreement</dd>
                    </div>
                    <div>
                      <dt>Company</dt>
                      <dd>META MINDS PRIVATE LIMITED</dd>
                    </div>
                    <div>
                      <dt>Effective Date</dt>
                      <dd>Date of digital acceptance</dd>
                    </div>
                    <div>
                      <dt>Agreement Version</dt>
                      <dd>1.0</dd>
                    </div>
                  </dl>
                  <p className="agreement-parties-intro">
                    This Employment Agreement (“Agreement”) is entered into between:
                  </p>
                  <div className="agreement-employer-card">
                    <span>THE EMPLOYER</span>
                    <strong>META MINDS PRIVATE LIMITED</strong>
                    <p>
                      A company incorporated under the Companies Act, 2013, having its registered office at:
                    </p>
                    <p className="agreement-registered-address">
                      <b>Registered Address:</b> Mangalagiri, Guntur, Andhra Pradesh, India.
                    </p>
                    <small>Hereinafter referred to as the “Company” or “Employer”.</small>
                  </div>
                </section>

                <div className="agreement-form-heading">
                  <span className="agreement-section-kicker">EMPLOYEE ACKNOWLEDGEMENT</span>
                  <h3>THE EMPLOYEE</h3>
                  <p>Review your details and complete the required acknowledgement.</p>
                </div>

                <div className="agreement-identity-grid">
                  <label className="agreement-field-wide">
                    <span>Residential Address</span>
                    <textarea
                      value={address}
                      maxLength={600}
                      readOnly={readOnly}
                      required
                      rows={3}
                      onChange={(event) => setAddress(event.target.value)}
                    />
                  </label>
                  <label>
                    <span>Email ID</span>
                    <input value={detail.employee.email} readOnly />
                  </label>
                  <label>
                    <span>Designation</span>
                    <input value={detail.employee.position} readOnly />
                  </label>
                  <label>
                    <span>Department</span>
                    <input value={detail.employee.department || "—"} readOnly />
                  </label>
                  <label>
                    <span>Date of Joining</span>
                    <input value={detail.employee.dateOfJoining || "—"} readOnly />
                  </label>
                </div>

                <section className="agreement-preview-panel agreement-preview-panel-inline" aria-label="Agreement PDF preview">
                  <div className="agreement-preview-heading">
                    <div>
                      <span className="agreement-section-kicker">AGREEMENT PDF</span>
                      <h3>{detail.template.originalName}</h3>
                    </div>
                    <span className="agreement-version">v{detail.templateVersion}</span>
                  </div>
                  <iframe
                    src={pdfPreview?.previewUrl}
                    title={`${detail.employmentType} company agreement`}
                    className="agreement-pdf-frame"
                  />
                </section>

                <p className="agreement-legal-intro">
                  Hereinafter referred to as the “Employee”. Both parties voluntarily agree to the terms and conditions in this document.
                </p>

                <div className="agreement-consents">
                  <label className="agreement-consent-row">
                    <input
                      type="checkbox"
                      checked={readAndUnderstood}
                      disabled={readOnly}
                      required
                      onChange={(event) => setReadAndUnderstood(event.target.checked)}
                    />
                    <span>I confirm that I have read and understood the complete agreement and company policies shown on the left.</span>
                  </label>
                  <label className="agreement-consent-row">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      disabled={readOnly}
                      required
                      onChange={(event) => setAcceptedTerms(event.target.checked)}
                    />
                    <span>I agree to follow these terms and confirm that my employee details above are accurate.</span>
                  </label>
                </div>

                <div className="agreement-identity-grid">
                  <label>
                    <span>Employee name</span>
                    <input
                      value={employeeName}
                      maxLength={160}
                      readOnly={readOnly}
                      required
                      onChange={(event) => setEmployeeName(event.target.value)}
                    />
                  </label>
                  <label>
                    <span>Employee ID</span>
                    <input
                      value={employeeCode}
                      maxLength={40}
                      readOnly={readOnly}
                      required
                      onChange={(event) => setEmployeeCode(event.target.value)}
                    />
                  </label>
                </div>

                <div className="agreement-signature-block">
                  <div className="agreement-signature-label">
                    <div>
                      <strong>Employee signature</strong>
                      <span>Upload a clear image of your signature (PNG, JPG, WebP · 2 MB max).</span>
                    </div>
                    {!readOnly && (
                      <label className="agreement-signature-upload">
                        <Upload size={15} aria-hidden="true" />
                        {signatureDataUrl ? "Replace signature" : "Upload signature"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          aria-label="Upload signature image"
                          onChange={(event) => {
                            handleSignature(event.currentTarget.files?.[0]);
                            event.currentTarget.value = "";
                          }}
                        />
                      </label>
                    )}
                  </div>
                  {signatureDataUrl ? (
                    <div className="agreement-signature-preview">
                      <img src={signatureDataUrl} alt="Employee signature" />
                      {employeeName && <span>{employeeName}</span>}
                    </div>
                  ) : (
                    <div className="agreement-signature-empty">Your signature preview will appear here</div>
                  )}
                </div>

                {isAdminReview && (
                  <section className="agreement-authorized-signatory" aria-labelledby="agreement-signatory-heading">
                    <div>
                      <span className="agreement-section-kicker">COMPANY APPROVAL</span>
                      <h3 id="agreement-signatory-heading">Authorized signatory</h3>
                      <p>Complete the company signature details to approve and release this agreement to the employee.</p>
                    </div>
                    <div className="agreement-signatory-fields">
                      <label>
                        <span>Authorized Signatory</span>
                        <input
                          value={authorizedSignatory}
                          maxLength={160}
                          required
                          onChange={(event) => setAuthorizedSignatory(event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Designation</span>
                        <input
                          value={designation}
                          maxLength={120}
                          required
                          onChange={(event) => setDesignation(event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Date</span>
                        <input
                          type="date"
                          value={approvalDate}
                          required
                          onChange={(event) => setApprovalDate(event.target.value)}
                        />
                      </label>
                    </div>
                    <div className="agreement-signature-label agreement-authorized-signature-label">
                      <div>
                        <strong>Sign upload input</strong>
                        <span>Upload a PNG, JPG, or WebP signature image (2 MB maximum).</span>
                      </div>
                      <label className="agreement-signature-upload">
                        <Upload size={15} aria-hidden="true" />
                        {approvalSignatureDataUrl ? "Replace signature" : "Upload signature"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          aria-label="Upload authorized signatory signature"
                          onChange={(event) => {
                            handleSignature(event.currentTarget.files?.[0], true);
                            event.currentTarget.value = "";
                          }}
                        />
                      </label>
                    </div>
                    {approvalSignatureDataUrl ? (
                      <div className="agreement-signature-preview">
                        <img src={approvalSignatureDataUrl} alt="Authorized signatory signature" />
                        <span>{authorizedSignatory || "Authorized signatory"}</span>
                      </div>
                    ) : (
                      <div className="agreement-signature-empty">Authorized signature preview will appear here</div>
                    )}
                  </section>
                )}

                {detail.approval && !isAdminReview && (
                  <section className="agreement-authorized-signatory" aria-label="Company authorized signatory">
                    <div>
                      <span className="agreement-section-kicker">COMPANY APPROVAL</span>
                      <h3>Authorized signatory</h3>
                      <p>
                        {detail.approval.authorizedSignatory} · {detail.approval.designation}
                        {" · "}{formatDate(detail.approval.approvalDate ?? detail.approvedAt?.slice(0, 10))}
                      </p>
                    </div>
                    <div className="agreement-signature-preview">
                      <img src={detail.approval.signatureDataUrl} alt="Authorized signatory signature" />
                      <span>{detail.approval.authorizedSignatory}</span>
                    </div>
                  </section>
                )}

                {error && <p className="agreement-inline-error" role="alert">{error}</p>}

                <footer className="agreement-submit-row">
                  {isAdminReview ? (
                    <Button type="submit" disabled={submitting || !approvalSignatureDataUrl || !authorizedSignatory.trim() || !designation.trim() || !approvalDate}>
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {submitting ? "Approving and sending…" : "Approve & send to employee"}
                    </Button>
                  ) : readOnly ? (
                    <span className="agreement-readonly-note">
                      <ShieldCheck size={16} aria-hidden="true" />
                      {detail.status === "done" && detail.reviewStatus === "submitted"
                        ? "Pending company approval · preview disabled in your documents"
                        : detail.status === "done"
                          ? "Approved signed record · view only"
                          : "Read-only agreement"}
                    </span>
                  ) : (
                    <Button type="submit" disabled={submitting || !signatureDataUrl}>
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {submitting ? "Submitting securely…" : "Submit agreement"}
                    </Button>
                  )}
                </footer>
              </form>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
