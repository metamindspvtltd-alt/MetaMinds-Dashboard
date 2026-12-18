import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileCheck2, FileText, ShieldCheck, UserRound, X } from "lucide-react";
import type { ApplicationDocumentMeta, ApplicationDocumentType, NotifyFn } from "../../types";
import { api } from "../../services/api";
import { LoadingState } from "../../components/ui/LoadingState";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";
import {
  APPLICATION_DOC_LABELS,
  applicationDocumentTitle,
  buildDecryptedPreviewDoc,
  ReadOnlyDocumentViewer,
  type DecryptedPreviewDoc,
} from "../../components/ui/DocumentPreview";
import { CompanyAgreementDialog } from "../agreements/CompanyAgreementDialog";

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

type PersonalDetails = {
  email: string;
  bloodGroup: string | null;
  phone: string | null;
  address: string | null;
  emergencyName: string | null;
  emergencyRelationship: string | null;
  emergencyPhone: string | null;
};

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

type DetailResponse = {
  employee: DetailEmployee;
  personalDetails: PersonalDetails | null;
  canViewDocuments?: boolean;
  previousEmployeeId: number | null;
  nextEmployeeId: number | null;
  employeeIndex: number;
  visibleEmployeeCount: number;
};

const IDENTITY_DOCUMENT_TYPES = new Set<ApplicationDocumentType>([
  "aadharFront",
  "aadharBack",
  "panFront",
  "panBack",
]);

export function EmployeeAttendanceDetail({
  employeeId,
  notify,
  onClose,
  onEmployeeChange,
  allowDocumentViewing = true,
}: {
  employeeId: number;
  notify: NotifyFn;
  onClose: () => void;
  onEmployeeChange: (employeeId: number) => void;
  allowDocumentViewing?: boolean;
}) {
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [documents, setDocuments] = useState<ApplicationDocumentMeta[] | null>(null);
  const [agreements, setAgreements] = useState<CompanyAgreementDocument[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [documentsLoaded, setDocumentsLoaded] = useState(false);
  const [documentsError, setDocumentsError] = useState("");
  const [loadingDocKey, setLoadingDocKey] = useState<ApplicationDocumentType | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DecryptedPreviewDoc | null>(null);
  const [openAgreementId, setOpenAgreementId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const previewUrlRef = useRef<string | null>(null);

  const clearPreviewDoc = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewDoc(null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setDetail(null);
    try {
      setDetail(await api<DetailResponse>(`/api/employees/${employeeId}/attendance`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Employee profile could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  const loadDocuments = useCallback(async () => {
    if (!allowDocumentViewing || !detail?.canViewDocuments || documentsLoading || documentsLoaded) return;
    setDocumentsLoading(true);
    setDocumentsError("");
    try {
      const [documentsResponse, agreementsResponse] = await Promise.all([
        api<{ documents: ApplicationDocumentMeta[] }>(`/api/employees/${employeeId}/documents`),
        api<{ agreements: CompanyAgreementDocument[] }>(`/api/employees/${employeeId}/company-agreements`),
      ]);
      setDocuments(documentsResponse.documents.filter((item) => IDENTITY_DOCUMENT_TYPES.has(item.docType)));
      setAgreements(agreementsResponse.agreements);
    } catch (cause) {
      setDocumentsError(cause instanceof Error ? cause.message : "Employee records could not be loaded.");
    } finally {
      setDocumentsLoading(false);
      setDocumentsLoaded(true);
    }
  }, [allowDocumentViewing, detail?.canViewDocuments, documentsLoaded, documentsLoading, employeeId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setDocuments(null);
    setAgreements([]);
    setDocumentsLoaded(false);
    setDocumentsError("");
    setLoadingDocKey(null);
    setOpenAgreementId(null);
    clearPreviewDoc();
  }, [employeeId, clearPreviewDoc]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  const inspectDocument = useCallback(async (docType: ApplicationDocumentType) => {
    setLoadingDocKey(docType);
    setDocumentsError("");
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
      setDocumentsError(cause instanceof Error ? cause.message : "Unable to preview this encrypted document.");
    } finally {
      setLoadingDocKey(null);
    }
  }, [clearPreviewDoc, employeeId]);

  const identityDocuments = documents ?? [];

  return (
    <div
      className="modal-backdrop employee-attendance-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="employee-attendance-panel img4-panel employee-profile-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="employee-attendance-title"
      >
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
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close employee profile">
            <X size={20} />
          </button>
        </div>

        <div className="img4-scroll-body">
          {loading ? <LoadingState /> : error ? (
            <div className="form-error-banner" role="alert">{error}</div>
          ) : detail ? (
            <>
              <header className="img4-header employee-profile-header">
                <div className="img4-identity">
                  <UserAvatar
                    user={{ name: detail.employee.name, photoUrl: detail.employee.photoUrl }}
                    className="img4-avatar"
                  />
                  <div className="img4-identity-copy">
                    <div className="img4-identity-title-row">
                      <h2 id="employee-attendance-title">{detail.employee.name}</h2>
                      {detail.employee.archivedAt ? (
                        <StatusPill status="archived" />
                      ) : detail.employee.restrictedAt ? (
                        <StatusPill status="restricted" />
                      ) : null}
                    </div>
                    <div className="img4-meta-grid">
                      <div><small>Employee ID</small><strong>{detail.employee.employeeId || "—"}</strong></div>
                      <div><small>Position</small><strong>{detail.employee.position || "—"}</strong></div>
                      <div><small>Employment type</small><strong>{detail.employee.employmentType === "intern" ? "Intern" : "Employee"}</strong></div>
                    </div>
                  </div>
                </div>
              </header>

              <div className="employee-profile-record-grid">
                <section className="employee-profile-record-card" aria-labelledby="employee-personal-details-title">
                  <div className="employee-profile-card-heading">
                    <UserRound size={18} aria-hidden="true" />
                    <h3 id="employee-personal-details-title">Personal details</h3>
                  </div>
                  {detail.personalDetails ? (
                    <dl className="employee-profile-detail-grid">
                      <div><dt>Name</dt><dd>{detail.employee.name}</dd></div>
                      <div><dt>Mobile number</dt><dd>{detail.personalDetails.phone || "Not provided"}</dd></div>
                      <div><dt>Address</dt><dd>{detail.personalDetails.address || "Not provided"}</dd></div>
                      <div className="employee-profile-email-detail">
                        <dt>Email</dt>
                        <dd title={detail.personalDetails.email}>{detail.personalDetails.email}</dd>
                      </div>
                      <div><dt>Blood group</dt><dd>{detail.personalDetails.bloodGroup || "Not provided"}</dd></div>
                      <div><dt>Employee ID</dt><dd>{detail.employee.employeeId || "Not provided"}</dd></div>
                    </dl>
                  ) : (
                    <p className="employee-profile-private-note">Personal contact details are available to the CEO only.</p>
                  )}
                </section>

                <section className="employee-profile-record-card" aria-labelledby="employee-emergency-details-title">
                  <div className="employee-profile-card-heading">
                    <ShieldCheck size={18} aria-hidden="true" />
                    <h3 id="employee-emergency-details-title">Emergency details</h3>
                  </div>
                  {detail.personalDetails ? (
                    <dl className="employee-profile-detail-grid">
                      <div><dt>Contact name</dt><dd>{detail.personalDetails.emergencyName || "Not provided"}</dd></div>
                      <div><dt>Relationship</dt><dd>{detail.personalDetails.emergencyRelationship || "Not provided"}</dd></div>
                      <div><dt>Phone</dt><dd>{detail.personalDetails.emergencyPhone || "Not provided"}</dd></div>
                    </dl>
                  ) : (
                    <p className="employee-profile-private-note">Emergency contact details are available to the CEO only.</p>
                  )}
                </section>

                <section className="employee-profile-record-card" aria-labelledby="employee-identity-documents-title">
                  <div className="employee-profile-card-heading">
                    <FileText size={18} aria-hidden="true" />
                    <h3 id="employee-identity-documents-title">Identity documents</h3>
                    <span> Aadhaar &amp; PAN</span>
                  </div>
                  {!allowDocumentViewing || !detail.canViewDocuments ? (
                    <p className="employee-profile-private-note">Encrypted Aadhaar and PAN documents are restricted to the CEO.</p>
                  ) : documentsLoading ? (
                    <LoadingState />
                  ) : documentsError ? (
                    <div className="form-error-banner" role="alert">{documentsError}</div>
                  ) : identityDocuments.length ? (
                    <>
                      <div className="emp-docs-grid">
                        {identityDocuments.map((item) => {
                          const title = APPLICATION_DOC_LABELS.find((label) => label.key === item.docType)?.title ?? item.docType;
                          const active = previewDoc?.docType === item.docType;
                          return (
                            <div key={item.id} className={`emp-doc-item ${active ? "is-active" : ""}`}>
                              <span className="emp-doc-icon" aria-hidden="true">
                                {APPLICATION_DOC_LABELS.find((label) => label.key === item.docType)?.icon ?? <FileText size={15} />}
                              </span>
                              <div className="emp-doc-copy">
                                <strong>{title}</strong>
                                <small>{Math.max(1, Math.ceil(item.sizeBytes / 1024))} KB · Encrypted</small>
                              </div>
                              <button
                                type="button"
                                className="emp-doc-view-btn"
                                disabled={loadingDocKey === item.docType}
                                onClick={() => active ? clearPreviewDoc() : void inspectDocument(item.docType)}
                                aria-label={`${active ? "Close" : "View"} ${title}`}
                              >
                                {loadingDocKey === item.docType ? "Opening…" : active ? "Close" : "View"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      {previewDoc && (
                        <div className="emp-doc-inline-preview">
                          <div className="emp-doc-inline-head">
                            <div><strong>{previewDoc.title}</strong><small>{previewDoc.originalName}</small></div>
                            <button type="button" className="emp-doc-close-btn" onClick={clearPreviewDoc} aria-label="Close document preview">
                              <X size={15} /> Close preview
                            </button>
                          </div>
                          <ReadOnlyDocumentViewer doc={previewDoc} compact />
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="emp-docs-empty">No Aadhaar or PAN documents are attached to this employee record.</p>
                  )}
                </section>

                <section className="employee-profile-record-card" aria-labelledby="employee-agreements-title">
                  <div className="employee-profile-card-heading">
                    <FileCheck2 size={18} aria-hidden="true" />
                    <h3 id="employee-agreements-title">Agreement</h3>
                  </div>
                  {!allowDocumentViewing || !detail.canViewDocuments ? (
                    <p className="employee-profile-private-note">Agreement records are available to the CEO only.</p>
                  ) : documentsLoading ? (
                    <LoadingState />
                  ) : agreements.length ? (
                    <div className="agreement-document-list">
                      {agreements.map((agreement) => (
                        <article className="agreement-document-row" key={agreement.id}>
                          <span className="agreement-document-icon"><FileCheck2 size={18} /></span>
                          <div>
                            <strong>{agreement.employmentType === "intern" ? "Intern Agreement" : "Employee Agreement"}</strong>
                            <span>{agreement.templateName} · Version {agreement.templateVersion}</span>
                            <small>
                              {agreement.status === "expired" ? "Expired"
                                : agreement.status !== "done" ? "Awaiting employee signature"
                                : agreement.reviewStatus === "submitted" ? "Awaiting admin approval"
                                : "Approved"}
                            </small>
                          </div>
                          {agreement.status === "done" && agreement.reviewStatus === "approved" && (
                            <button type="button" className="emp-doc-view-btn" onClick={() => setOpenAgreementId(agreement.id)}>
                              View
                            </button>
                          )}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="emp-docs-empty">No agreement has been assigned to this employee.</p>
                  )}
                </section>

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
