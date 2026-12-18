import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Clock3,
  Copy,
  FileCheck2,
  FileText,
  Mail,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
  ZoomIn,
} from "lucide-react";
import type { Application, ApplicationDocumentType, NotifyFn } from "../../types";
import { api, formatDate } from "../../services/api";
import { sendEmailJsFromBrowser, type EmailJsBrowserRelay } from "../../services/emailjsRelay";
import { Button } from "../../components/ui/Button";
import { InviteCandidateForm } from "./InviteCandidateModal";
import {
  APPLICATION_DOC_LABELS,
  buildDecryptedPreviewDoc,
  ReadOnlyDocumentViewer,
  type DecryptedPreviewDoc,
} from "../../components/ui/DocumentPreview";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";

const EDUCATION_DOCUMENTS_BY_LEVEL: Record<string, ApplicationDocumentType[]> = {
  "10th / SSC": ["education10thDoc"],
  "Intermediate / 12th": ["education10thDoc", "educationInterDoc"],
  "Undergraduate (UG)": ["education10thDoc", "educationInterDoc", "educationHigherDoc"],
  "Postgraduate (PG)": ["education10thDoc", "educationInterDoc", "educationHigherDoc", "educationPgDoc"],
};
const ALL_EDUCATION_DOCUMENTS: ApplicationDocumentType[] = [
  "education10thDoc",
  "educationInterDoc",
  "educationHigherDoc",
  "educationPgDoc",
];

export interface ApplicationsPageProps {
  notify: NotifyFn;
}

export function ApplicationsPage({ notify }: ApplicationsPageProps) {
  const [rows, setRows] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState<Application | null>(null);
  const [applicantPhotoOpen, setApplicantPhotoOpen] = useState(false);
  const [inspectingDoc, setInspectingDoc] = useState<DecryptedPreviewDoc | null>(null);
  const [loadingDocType, setLoadingDocType] = useState<ApplicationDocumentType | null>(null);
  const [reason, setReason] = useState("");
  const [correctionDocTypes, setCorrectionDocTypes] = useState<ApplicationDocumentType[]>([]);
  const [correctionLink, setCorrectionLink] = useState("");
  const [customEmployeeId, setCustomEmployeeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [mobileAccessBusyApplicationId, setMobileAccessBusyApplicationId] = useState<number | null>(null);
  const [confirmDeleteApplicationId, setConfirmDeleteApplicationId] = useState<number | null>(null);
  const [deletingApplicationId, setDeletingApplicationId] = useState<number | null>(null);
  const [invitations, setInvitations] = useState<Array<{
    id: number; email: string; fullName: string; expiresAt: string; status: string;
    registeredEmployeeId?: string | null;
    registeredFullName?: string | null;
    registeredPhotoUrl?: string | null;
    registeredPosition?: string | null;
    registeredDepartment?: string | null;
    applicationPosition?: string | null;
    applicationDepartment?: string | null;
    applicationStatus?: string | null;
  }>>([]);
  const [deletingInviteId, setDeletingInviteId] = useState<number | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<{
    invitationUrl: string;
    emailQueued: boolean;
    emailError?: string;
    recipientEmail?: string;
    recipientName?: string;
    mailProvider?: string;
  } | null>(null);

  const closeInspector = useCallback(() => {
    setInspectingDoc((current) => {
      if (current?.isBlob) URL.revokeObjectURL(current.previewUrl);
      return null;
    });
  }, []);

  useEffect(() => () => {
    if (inspectingDoc?.isBlob) URL.revokeObjectURL(inspectingDoc.previewUrl);
  }, [inspectingDoc]);

  useEffect(() => {
    setCustomEmployeeId("");
    setReason(selected?.correctionRequested ? selected.rejectionReason ?? "" : "");
    setCorrectionDocTypes(
      selected?.correctionRequested
        ? (selected.correctionDocTypes ?? []).filter((docType) => docType !== "panBack")
        : [],
    );
    setCorrectionLink("");
    if (!selected) setApplicantPhotoOpen(false);
  }, [selected?.id]);

  useEffect(() => {
    if (!applicantPhotoOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setApplicantPhotoOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [applicantPhotoOpen]);

  const loadInvitations = useCallback(async () => {
    try {
      const data = await api<typeof invitations>("/api/application-invitations");
      setInvitations(data);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load candidate invitations.", "error");
    }
  }, [notify]);

  useEffect(() => {
    void loadInvitations();
    const handleUpdated = () => {
      void loadInvitations();
    };
    window.addEventListener("metaminds:invitations-updated", handleUpdated);
    return () => window.removeEventListener("metaminds:invitations-updated", handleUpdated);
  }, [loadInvitations]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<Application[]>(`/api/applications?status=${filter}`)
      .then((data) => {
        if (!cancelled) {
          setRows(data);
          setLoading(false);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          notify(error instanceof Error ? error.message : "Could not load applications.", "error");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filter, notify]);

  const reload = useCallback(async () => {
    try {
      const data = await api<Application[]>(`/api/applications?status=${filter}`);
      setRows(data);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load applications.", "error");
    }
  }, [filter, notify]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if ((row.status || "").toLowerCase() !== filter.toLowerCase()) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.email.toLowerCase().includes(q) ||
        row.position.toLowerCase().includes(q) ||
        (row.reference || "").toLowerCase().includes(q)
      );
    });
  }, [rows, filter, searchQuery]);

  const selectedEducationDocuments = selected
    ? new Set(EDUCATION_DOCUMENTS_BY_LEVEL[selected.education] ?? ALL_EDUCATION_DOCUMENTS)
    : new Set<ApplicationDocumentType>();
  const reviewDocumentLabels = selected
    ? APPLICATION_DOC_LABELS.filter((item) => {
      if (ALL_EDUCATION_DOCUMENTS.includes(item.key)) return selectedEducationDocuments.has(item.key);
      if (["experienceLetter", "paySlip", "offerLetter"].includes(item.key)) {
        if (selected.employmentType === "intern") {
          return selected.internProfile?.experienceLevel === "experienced";
        }
        return item.key !== "offerLetter" && selected.experienceLevel === "experienced";
      }
      return true;
    })
    : [];
  const attachedDocumentCount = reviewDocumentLabels.filter((item) =>
    selected?.documents?.some((document) => document.docType === item.key)
  ).length;

  async function decide(decision: "approve" | "reject") {
    if (!selected) return;
    const manualEmployeeId = customEmployeeId.trim().toUpperCase();
    if (decision === "approve") {
      if (!manualEmployeeId) {
        notify("Employee ID is required before approving an application.", "error");
        return;
      }
      if (!/^[A-Z0-9][A-Z0-9_-]{1,22}[A-Z0-9]$/.test(manualEmployeeId)) {
        notify("Employee ID must be 3 to 24 characters using letters, numbers, hyphens, or underscores.", "error");
        return;
      }
    }
    setBusy(true);
    try {
      if (decision === "approve") {
        const result = await api<{ employeeId: string; emailQueued: boolean; activationUrl?: string }>(
          `/api/applications/${selected.id}/approve`,
          {
            method: "POST",
            body: JSON.stringify({ employeeId: manualEmployeeId }),
          }
        );
        setSelected({
          ...selected,
          status: "approved",
          employeeId: result.employeeId,
          activationUrl: result.activationUrl,
        });
        notify(
          result.emailQueued
            ? `Application approved. Employee ID: ${result.employeeId}. Approval email queued.`
            : `Application approved. Employee ID: ${result.employeeId}. SMTP is unavailable; applicant was not emailed.`
        );
      } else {
        const result = await api<{ emailQueued: boolean }>(
          `/api/applications/${selected.id}/reject`,
          { method: "POST", body: JSON.stringify({ reason }) }
        );
        setSelected({ ...selected, status: "rejected", rejectionReason: reason });
        notify(
          result.emailQueued
            ? "Application rejected. Notification email queued."
            : "Application rejected. SMTP is unavailable, so no notification email was sent."
        );
      }
      setReason("");
      setCustomEmployeeId("");
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to update application.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function requestDocumentCorrection() {
    if (!selected) return;
    if (correctionDocTypes.length === 0) {
      notify("Select at least one attached document to replace.", "error");
      return;
    }
    if (reason.trim().length < 3) {
      notify("Enter a message explaining what the applicant must correct.", "error");
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ emailQueued: boolean; correctionUrl?: string }>(
        `/api/applications/${selected.id}/request-correction`,
        {
          method: "POST",
          body: JSON.stringify({ reason, docTypes: correctionDocTypes }),
        },
      );
      setSelected({
        ...selected,
        correctionRequested: true,
        correctionDocTypes,
        rejectionReason: reason,
      });
      setCorrectionLink(result.correctionUrl ?? "");
      notify(
        result.emailQueued
          ? "Correction request emailed to the applicant."
          : "Correction request saved, but email is unavailable. Use the secure link below to contact the applicant.",
        result.emailQueued ? "success" : "error",
      );
      await reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to request document corrections.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function copyCorrectionLink() {
    if (!correctionLink) return;
    try {
      await navigator.clipboard.writeText(correctionLink);
      notify("Secure correction link copied.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to copy the correction link. Select and copy it manually.", "error");
    }
  }

  async function deleteRejectedApplication(application: Application) {
    setDeletingApplicationId(application.id);
    try {
      await api(`/api/applications/${application.id}`, { method: "DELETE" });
      setRows((current) => current.filter((row) => row.id !== application.id));
      setConfirmDeleteApplicationId(null);
      if (selected?.id === application.id) {
        closeInspector();
        setSelected(null);
      }
      window.dispatchEvent(new CustomEvent("metaminds:invitations-updated"));
      notify(`Rejected application for ${application.name} was permanently deleted.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to delete this rejected application.", "error");
    } finally {
      setDeletingApplicationId(null);
    }
  }

  async function copyActivationLink() {
    if (!selected?.activationUrl) return;
    try {
      await navigator.clipboard.writeText(selected.activationUrl);
      notify("One-time activation link copied. Share it directly with the applicant.");
    } catch {
      notify("Clipboard access was blocked. Copy the activation link manually.", "error");
    }
  }

  async function setMobileAttendanceAccess(application: Application) {
    if (!application.employeeRowId) {
      notify("Mobile attendance access is available after the approved employee account is registered.", "error");
      return;
    }
    const enabled = !application.mobileAttendanceEnabled;
    setMobileAccessBusyApplicationId(application.id);
    try {
      const result = await api<{ mobileAttendanceEnabled: boolean }>(
        `/api/applications/${application.id}/mobile-attendance-access`,
        { method: "POST", body: JSON.stringify({ enabled }) },
      );
      setRows((current) => current.map((row) =>
        row.id === application.id
          ? { ...row, mobileAttendanceEnabled: result.mobileAttendanceEnabled }
          : row,
      ));
      notify(`${enabled ? "Granted" : "Revoked"} mobile check-in/out access for ${application.name}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to update mobile attendance access.", "error");
    } finally {
      setMobileAccessBusyApplicationId(null);
    }
  }

  async function copyCandidateInvite() {
    if (!createdInvite) return;
    try {
      await navigator.clipboard.writeText(createdInvite.invitationUrl);
      notify("One-time registration invitation link copied.");
    } catch {
      notify("Clipboard access was blocked. Select and copy the invitation link manually.", "error");
    }
  }

  async function revokeInvitation(id: number) {
    try {
      await api(`/api/application-invitations/${id}/revoke`, { method: "POST", body: JSON.stringify({}) });
      notify("Candidate invitation revoked. The link is now disabled.");
      await loadInvitations();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to revoke this invitation.", "error");
    }
  }

  async function deleteInvitation(id: number) {
    setDeletingInviteId(id);
    try {
      await api(`/api/application-invitations/${id}`, { method: "DELETE", body: JSON.stringify({}) });
      setInvitations((current) => current.filter((row) => row.id !== id));
      notify("Invitation removed from the portal and database.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to remove this invitation.", "error");
    } finally {
      setDeletingInviteId(null);
    }
  }

  async function resendInvitation(id: number) {
    const existingRow = invitations.find((row) => row.id === id);
    try {
      const result = await api<{
        invitationUrl: string;
        emailQueued: boolean;
        emailError?: string;
        mailProvider?: string;
        browserRelay?: EmailJsBrowserRelay;
      }>(`/api/application-invitations/${id}/resend`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      let sent = result.emailQueued;
      let errMsg = result.emailError || "";
      if (!sent && result.browserRelay) {
        try {
          await sendEmailJsFromBrowser(result.browserRelay);
          sent = true;
          errMsg = "";
        } catch (relayErr) {
          errMsg = relayErr instanceof Error ? relayErr.message : "EmailJS browser dispatch failed.";
        }
      }
      setCreatedInvite({
        invitationUrl: result.invitationUrl,
        emailQueued: sent,
        emailError: errMsg,
        recipientEmail: existingRow?.email,
        recipientName: existingRow?.fullName,
        mailProvider: result.mailProvider,
      });
      setInviteOpen(true);
      notify(
        sent
          ? `Invitation link refreshed and emailed to ${existingRow?.email || "the candidate"}.`
          : errMsg || `Invitation link refreshed but not emailed to ${existingRow?.email || "the candidate"}. Use the link below to send it.`,
        sent ? "success" : "error",
      );
      await loadInvitations();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to resend this invitation.", "error");
    }
  }

  async function viewDocument(docType: ApplicationDocumentType, title: string) {
    if (!selected) return;
    setLoadingDocType(docType);
    try {
      const result = await api<{
        originalName: string;
        mimeType: string;
        dataUrl: string;
      }>(`/api/applications/${selected.id}/documents/${docType}`);
      const nextPreview = buildDecryptedPreviewDoc({ ...result, docType }, title);
      setInspectingDoc((current) => {
        if (current?.isBlob) URL.revokeObjectURL(current.previewUrl);
        return nextPreview;
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to decrypt the document.", "error");
    } finally {
      setLoadingDocType(null);
    }
  }

  const activeInviteCount = invitations.filter((row) => row.status === "active").length;
  const pendingInvitations = invitations.filter((row) => row.status === "active");

  return (
    <div className="page-content apps-modern-page">
      <PageHeader
        title="Employee Applications"
        subtitle="Invite interviewed candidates, then review their completed onboarding applications."
        action={
          <Button onClick={() => { setInviteOpen((open) => !open); setCreatedInvite(null); }}>
            <UserPlus size={16} /> {inviteOpen ? "Close invite form" : "Invite candidate"}
          </Button>
        }
      />

      <div className="apps-kpi-grid">
        <div className="apps-kpi-card">
          <div className="apps-kpi-icon tone-blue"><Mail size={19} /></div>
          <div>
            <span>Active invitations</span>
            <strong>{activeInviteCount}</strong>
            <small>{invitations.length} total sent</small>
          </div>
        </div>
        <div className="apps-kpi-card">
          <div className="apps-kpi-icon tone-amber"><Clock3 size={19} /></div>
          <div>
            <span>{filter[0].toUpperCase() + filter.slice(1)} queue</span>
            <strong>{filteredRows.length}</strong>
            <small>Onboarding submissions</small>
          </div>
        </div>
        <div className="apps-kpi-card">
          <div className="apps-kpi-icon tone-green"><ShieldCheck size={19} /></div>
          <div>
            <span>Approval authority</span>
            <strong>HR Only</strong>
            <small>Encrypted KYC &amp; ID assignment</small>
          </div>
        </div>
      </div>

      {inviteOpen && (
        <section className="panel apps-invite-drawer">
          <InviteCandidateForm
            notify={notify}
            badgeText={`${activeInviteCount} active`}
            onCreated={() => setCreatedInvite(null)}
          />
          {createdInvite && (
            <div className={`notice invite-link-result ${createdInvite.emailQueued ? "notice-success" : "notice-warning"}`}>
              {createdInvite.emailQueued ? <ShieldCheck size={17} /> : <Mail size={17} />}
              <div className="invite-link-result-body">
                <strong>
                  {createdInvite.emailQueued
                    ? `Official onboarding invitation sent to ${createdInvite.recipientEmail || "the candidate"}.`
                    : createdInvite.emailError?.includes("EmailJS setup incomplete")
                      ? "Automatic email delivery isn't configured on the server. Use the link below to send it to the candidate."
                      : createdInvite.emailError || "Automated email could not be delivered; share the private link directly below."}
                </strong>
                <input aria-label="Candidate invitation link" readOnly value={createdInvite.invitationUrl} />
                <div className="invite-result-actions">
                  <Button type="button" variant="secondary" onClick={() => void copyCandidateInvite()}>
                    <Copy size={15} /> Copy invitation link
                  </Button>
                  {!createdInvite.emailQueued && createdInvite.recipientEmail && (
                    <a
                      className="button button-quiet"
                      href={`mailto:${encodeURIComponent(createdInvite.recipientEmail)}?subject=${encodeURIComponent("MetaMinds Employee Onboarding Invitation")}&body=${encodeURIComponent(`Hello ${createdInvite.recipientName || "Candidate"},\n\nComplete your MetaMinds onboarding using this one-time private link (valid 7 days):\n${createdInvite.invitationUrl}\n`)}`}
                    >
                      <Mail size={15} /> Send via Mail App
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      <section className="panel table-panel apps-section-card">
        <div className="panel-heading">
          <div>
            <h2>Candidate invitations</h2>
            <p>Only invitations awaiting candidate registration are shown.</p>
          </div>
          <span className="count-chip">{activeInviteCount} active</span>
        </div>
        {pendingInvitations.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Email</th>
                  <th>Department</th>
                  <th>Status</th>
                  <th>Expires</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pendingInvitations.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="employee-cell-with-avatar">
                        <UserAvatar
                          user={{
                            name: row.registeredFullName || row.fullName,
                            photoUrl: row.registeredPhotoUrl,
                          }}
                          className="table-avatar"
                        />
                        <span className="candidate-invitation-profile">
                          <strong>{row.registeredFullName || row.fullName}</strong>
                          <small>
                            {row.registeredEmployeeId
                              ? `${row.registeredPosition || row.applicationPosition || "Employee"} · ${row.registeredEmployeeId}`
                              : row.applicationStatus
                                ? `${row.applicationPosition || "Applicant"} · Application ${row.applicationStatus}`
                                : "Registration not completed"}
                          </small>
                        </span>
                      </div>
                    </td>
                    <td>{row.email}</td>
                    <td>{row.registeredDepartment || row.applicationDepartment || "—"}</td>
                    <td><StatusPill status={row.status === "used" ? "registered" : row.status} /></td>
                    <td>{formatDate(row.expiresAt)}</td>
                    <td>
                      <div className="hub-save-actions">
                        {row.status === "active" && (
                          <>
                            <button type="button" className="inline-link" onClick={() => void resendInvitation(row.id)}>
                              Resend email
                            </button>
                            <button
                              type="button"
                              className="inline-link is-danger-link invite-revoke-button"
                              aria-label={`Revoke invitation for ${row.fullName}`}
                              title={`Revoke invitation for ${row.fullName}`}
                              onClick={() => void revokeInvitation(row.id)}
                            >
                              <X size={18} aria-hidden="true" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="inline-link is-danger-link invite-delete-button"
                          disabled={deletingInviteId === row.id}
                          aria-label={`Delete invitation for ${row.fullName}`}
                          title={`Delete invitation for ${row.fullName}`}
                          onClick={() => void deleteInvitation(row.id)}
                        >
                          <Trash2 size={18} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No pending candidate invitations" detail="Registered, expired, and revoked invitations are not shown here." icon={<UserPlus size={22} />} />
        )}
      </section>

      <section className="panel table-panel apps-section-card">
        <div className="apps-toolbar">
          <div className="tab-pill-group" role="tablist" aria-label="Application status">
            {["pending", "approved", "rejected"].map((status) => (
              <button
                type="button"
                role="tab"
                aria-selected={filter === status}
                className={`tab-pill-btn ${filter === status ? "tab-pill-active" : ""}`}
                onClick={() => {
                  setFilter(status);
                  setSelected(null);
                  setConfirmDeleteApplicationId(null);
                }}
                key={status}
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
                placeholder="Search applicant or role..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
          </div>
        </div>

        {loading ? (
          <LoadingState />
        ) : filteredRows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Applicant</th>
                  <th>Applying for</th>
                  <th>Requested role</th>
                  {/* <th>Discussed salary</th> */}
                  <th>Phone number</th>
                  <th>Joining date</th>
                  <th>Submitted</th>
                  <th>Status</th>
                  {filter === "approved" && <th>Mobile check-in/out access</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => {
                  const isApproved = row.status === "approved";
                  return (
                  <tr
                    key={row.id}
                    className={isApproved ? undefined : "table-row-interactive"}
                    onClick={isApproved ? undefined : () => setSelected(row)}
                  >
                    <td>
                      <div className="table-person applicant-table-person">
                        {row.photoUrl ? (
                          isApproved ? (
                            <UserAvatar user={{ name: row.name, photoUrl: row.photoUrl }} className="applicant-list-avatar" />
                          ) : (
                            <button
                              type="button"
                              className="applicant-list-photo-button"
                              aria-label={`View ${row.name}'s profile photo`}
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelected(row);
                                setApplicantPhotoOpen(true);
                              }}
                            >
                              <UserAvatar user={{ name: row.name, photoUrl: row.photoUrl }} className="applicant-list-avatar" />
                            </button>
                          )
                        ) : (
                          <UserAvatar user={{ name: row.name }} className="applicant-list-avatar" />
                        )}
                        {isApproved ? (
                          <div className="applicant-list-details-button applicant-list-details-static">
                            <span>
                              <strong>{row.name}</strong>
                              <small>{row.email}</small>
                            </span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="applicant-list-details-button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(row);
                            }}
                          >
                            <span>
                              <strong>{row.name}</strong>
                              <small>{row.email}</small>
                            </span>
                          </button>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className="category-tag">
                        {row.employmentType === "intern" ? "Internship" : "Employee"}
                      </span>
                    </td>
                    <td>
                      <strong>{row.position}</strong>
                      <small className="table-sub">{row.department || "General Department"}</small>
                    </td>
                    {/* Discussed salary column temporarily commented out while payroll settings are paused.
                    <td>
                      <span className="salary-pill-chip">
                        {row.discussedSalary
                          ? row.discussedSalary.startsWith("₹")
                            ? row.discussedSalary
                            : `₹${row.discussedSalary}`
                          : "—"}
                      </span>
                    </td>
                    */}
                    <td>{row.phone || "—"}</td>
                    <td>{formatDate(row.proposedJoiningDate)}</td>
                    <td>{formatDate(row.createdAt)}</td>
                    <td>
                      <StatusPill status={row.status} />
                      {row.correctionRequested && <small className="table-sub">Waiting for corrected documents</small>}
                    </td>
                    {filter === "approved" && (
                      <td>
                        {row.employeeRowId ? (
                          <label className="application-mobile-access">
                            <input
                              type="checkbox"
                              checked={Boolean(row.mobileAttendanceEnabled)}
                              disabled={mobileAccessBusyApplicationId !== null}
                              aria-label={`${row.mobileAttendanceEnabled ? "Revoke" : "Give"} mobile check-in/out access for ${row.name}`}
                              onChange={() => void setMobileAttendanceAccess(row)}
                            />
                            <span>{row.mobileAttendanceEnabled ? "Access given" : "Give access"}</span>
                          </label>
                        ) : (
                          <span className="application-mobile-access-unavailable">Not registered</span>
                        )}
                      </td>
                    )}
                    <td>
                      <div className="apps-row-actions">
                        {row.status === "rejected" && (
                          confirmDeleteApplicationId === row.id ? (
                            <span className="application-delete-confirm">
                              <button
                                type="button"
                                className="inline-link is-danger-link"
                                disabled={deletingApplicationId === row.id}
                                aria-label={`Confirm delete application for ${row.name}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void deleteRejectedApplication(row);
                                }}
                              >
                                {deletingApplicationId === row.id ? "Deleting…" : "Delete"}
                              </button>
                              <button
                                type="button"
                                className="inline-link"
                                disabled={deletingApplicationId === row.id}
                                aria-label={`Cancel delete application for ${row.name}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setConfirmDeleteApplicationId(null);
                                }}
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="icon-button application-delete-button"
                              disabled={deletingApplicationId !== null}
                              aria-label={`Delete rejected application for ${row.name}`}
                              title="Permanently delete rejected application and uploaded documents"
                              onClick={(event) => {
                                event.stopPropagation();
                                setConfirmDeleteApplicationId(row.id);
                              }}
                            >
                              <Trash2 size={19} aria-hidden="true" />
                            </button>
                          )
                        )}
                        {!isApproved && (
                          <button
                            type="button"
                            className="icon-button table-open"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(row);
                            }}
                            aria-label={`Open application for ${row.name}`}
                          >
                            <ArrowUpRight size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title={`No ${filter} applications`}
            detail="New applications submitted through the registration portal will appear here for HR review."
            icon={<FileCheck2 size={22} />}
          />
        )}
      </section>

      {selected && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeInspector();
              setSelected(null);
            }
          }}
        >
          <section
            className="modal-card modal-card-wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="application-modal-title"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">APPLICATION REF · {selected.reference}</p>
                <h2 id="application-modal-title">{selected.name}</h2>
                <p>
                  {selected.position} ·{" "}
                  {selected.employmentType === "intern" ? "Internship" : "Full-Time Employee"}
                </p>
              </div>
              <button className="icon-button" onClick={() => { closeInspector(); setSelected(null); }} aria-label="Close">
                <X size={19} />
              </button>
            </div>

            {selected.photoUrl && (
              <div className="modal-photo-preview">
                <div className="modal-photo-card">
                  <button
                    type="button"
                    className="modal-photo-image-button"
                    aria-label={`View ${selected.name}'s profile photo`}
                    onClick={() => setApplicantPhotoOpen(true)}
                  >
                    <img
                      src={selected.photoUrl}
                      alt={selected.name}
                      className="modal-applicant-img"
                      draggable={false}
                      onContextMenu={(event) => event.preventDefault()}
                    />
                  </button>
                  <button
                    type="button"
                    className="modal-photo-zoom-btn"
                    onClick={() => setApplicantPhotoOpen(true)}
                  >
                    <ZoomIn size={14} aria-hidden="true" /> View larger
                  </button>
                </div>
                <div className="modal-photo-meta">
                  <span className="modal-photo-badge">Official Applicant Photograph</span>
                  <p className="modal-photo-desc">
                    Passport-style headshot submitted during onboarding for official identification and team
                    profile.
                  </p>
                </div>
              </div>
            )}

            <div className="modal-details">
              <div>
                <small>Contact Email</small>
                <strong>{selected.email}</strong>
              </div>
              <div>
                <small>Phone / Mobile</small>
                <strong>{selected.phone || "Not specified"}</strong>
              </div>
              <div>
                <small>Blood Group</small>
                <strong>{selected.bloodGroup || "Not provided"}</strong>
              </div>
              {selected.employmentType !== "intern" && (
                <div>
                  <small>Experience</small>
                  <strong>
                    {selected.experienceLevel === "experienced"
                      ? `${selected.experienceYears ?? 0} years, ${selected.experienceMonths ?? 0} months`
                      : selected.experienceLevel === "fresher" ? "Fresher" : "Not provided"}
                  </strong>
                </div>
              )}
              <div>
                <small>Department</small>
                <strong>{selected.department || "General"}</strong>
              </div>
              <div>
                <small>Proposed Joining Date</small>
                <strong>{formatDate(selected.proposedJoiningDate)}</strong>
              </div>
              {selected.employeeId && (
                <div>
                  <small>Assigned Employee ID</small>
                  <strong className="text-primary">{selected.employeeId}</strong>
                </div>
              )}
              <div className="modal-detail-wide">
                <small>Educational Background</small>
                <p>{selected.education || "No summary text provided."}</p>
              </div>
            </div>

            {selected.internProfile && (
              <div className="intern-review-card modal-detail-wide">
                <div className="intern-review-head">
                  <ShieldCheck size={19} />
                  <div>
                    <strong>Intern agreement &amp; profile</strong>
                    <span>
                      Agreement {selected.internAgreementVersion || "1.0"} accepted
                      {selected.internAgreementAcceptedAt ? ` on ${formatDate(selected.internAgreementAcceptedAt)}` : ""}
                    </span>
                  </div>
                </div>
                <div className="intern-review-grid">
                  <div><small>Experience level</small><strong>{selected.internProfile.experienceLevel === "experienced" ? "Experienced" : "Fresher"}</strong></div>
                  <div><small>Designation</small><strong>{selected.internProfile.designation}</strong></div>
                  <div><small>Reporting manager</small><strong>{selected.internProfile.reportingManager}</strong></div>
                  {selected.internProfile.experienceLevel === "experienced" && (
                    <>
                      <div><small>Previous company</small><strong>{selected.internProfile.companyName || "—"}</strong></div>
                      <div><small>Company contact</small><strong>{selected.internProfile.companyContact || "—"}</strong></div>
                    </>
                  )}
                </div>
                {selected.internSignatureDataUrl && (
                  <div className="intern-review-signature">
                    <small>Accepted signature</small>
                    <img src={selected.internSignatureDataUrl} alt="Intern accepted signature" />
                  </div>
                )}
              </div>
            )}

            {/* Agreed compensation preview temporarily commented out while payroll settings are paused.
            <div className="salary-overview-box modal-detail-wide">
              <div className="salary-overview-head">
                <Sparkles size={18} className="text-primary" />
                <div>
                  <strong>Agreed Monthly Compensation: {selected.discussedSalary || "Not specified"}</strong>
                  <p>
                    This amount is recorded as interview context only. No salary structure is generated until
                    compensation terms and applicable policies are approved and configured.
                  </p>
                </div>
              </div>
            </div>
            */}

            <div className="kyc-section modal-detail-wide">
              <div className="kyc-section-header">
                <h3>Encrypted Educational &amp; KYC Certificates</h3>
                <span className="kyc-badge">
                  {attachedDocumentCount} / {reviewDocumentLabels.length} Attached
                </span>
              </div>
              {selected.status === "pending" && !selected.correctionRequested && (
                <p className="correction-selection-hint">
                  Select only attached documents that need correction. The employee will only be asked to replace checked documents.
                </p>
              )}
              <div className="kyc-docs-grid">
                {reviewDocumentLabels.map((item) => {
                  const meta = selected.documents?.find((d) => d.docType === item.key);
                  return (
                    <div key={item.key} className={`kyc-doc-card ${meta ? "kyc-doc-ready" : "kyc-doc-empty"}`}>
                      <div className="kyc-doc-top">
                        <span className="kyc-doc-icon" aria-hidden="true">{item.icon}</span>
                        <strong className="kyc-doc-name">{item.title}</strong>
                        {meta && selected.status === "pending" && (
                          <label
                            className="correction-document-toggle"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={correctionDocTypes.includes(item.key)}
                              onChange={(event) => setCorrectionDocTypes((current) =>
                                event.target.checked
                                  ? [...current, item.key]
                                  : current.filter((docType) => docType !== item.key)
                              )}
                            />
                            <span>Request replacement</span>
                          </label>
                        )}
                        {meta ? (
                          <span className="doc-chip-ready"><Check size={12} aria-hidden="true" /> Encrypted</span>
                        ) : (
                          <span className="doc-chip-missing">Missing</span>
                        )}
                      </div>
                      {meta ? (
                        <div className="kyc-doc-action-row">
                          <div className="kyc-doc-pdf-chip">
                            <FileText size={18} aria-hidden="true" />
                            <span>{Math.max(1, Math.ceil(meta.sizeBytes / 1024))} KB</span>
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: "12px", color: "#334155", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {meta.originalName}
                            </div>
                          </div>
                          <Button
                            type="button"
                            variant="secondary"
                            className="kyc-inspect-btn"
                            disabled={loadingDocType === item.key}
                            onClick={() => void viewDocument(item.key, item.title)}
                          >
                            <ZoomIn size={14} aria-hidden="true" />
                            {loadingDocType === item.key ? "Decrypting…" : "View"}
                          </Button>
                        </div>
                      ) : (
                        <p className="kyc-doc-none">No file submitted for this requirement.</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {selected.activationUrl && (
              <div className="notice notice-warning">
                <ShieldCheck size={17} />
                <span>
                  Email is unavailable. Copy this one-time activation link and share it with the applicant using
                  a secure channel. It expires in 24 hours.
                </span>
                <Button variant="secondary" onClick={() => void copyActivationLink()}>
                  <Copy size={15} /> Copy activation link
                </Button>
              </div>
            )}

            {selected.status === "pending" && selected.correctionRequested && (
              <>
                <div className="notice notice-warning">
                  <ShieldCheck size={17} />
                  <span>Current replacement request includes: {
                    (selected.correctionDocTypes ?? [])
                      .filter((docType) => docType !== "panBack")
                      .map((docType) => APPLICATION_DOC_LABELS.find((item) => item.key === docType)?.title ?? docType)
                      .join(", ") || "the requested documents"
                  }. Only checked documents will be included if you update this request.</span>
                </div>
                <label className="full-width">
                  <span>Reason for correction <b>*</b></span>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Explain what needs to be corrected."
                  />
                </label>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || reason.trim().length < 3 || correctionDocTypes.length === 0}
                  onClick={() => void requestDocumentCorrection()}
                >
                  Update correction request &amp; email employee
                </Button>
                {correctionLink && (
                  <div className="notice notice-warning modal-detail-wide">
                    <span>Email is unavailable. Share this secure link with the applicant:</span>
                    <input type="text" readOnly value={correctionLink} aria-label="Secure correction link" />
                    <Button type="button" variant="secondary" onClick={() => void copyCorrectionLink()}>
                      <Copy size={15} /> Copy link
                    </Button>
                  </div>
                )}
              </>
            )}

            {selected.status === "pending" && !selected.correctionRequested && (
              <div className="modal-footer">
                <label className="full-width">
                  <span>Employee ID <b>*</b></span>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={customEmployeeId}
                    onChange={(event) => setCustomEmployeeId(event.target.value.toUpperCase())}
                    placeholder="e.g. MM-INTN-010 or MM-2026-0105"
                    autoComplete="off"
                  />
                  <small className="modal-field-hint">
                    Required. Enter 3–24 characters using letters, numbers, hyphens, or underscores.
                  </small>
                </label>
                <label className="full-width">
                  <span>Message to applicant <b>*</b></span>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Explain what needs to be corrected. This message is sent by email."
                  />
                </label>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || reason.trim().length < 3 || correctionDocTypes.length === 0}
                  onClick={() => void requestDocumentCorrection()}
                >
                  Request selected document correction
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy || reason.trim().length < 3}
                  onClick={() => void decide("reject")}
                >
                  Reject Application
                </Button>
                <Button disabled={busy || !customEmployeeId.trim()} onClick={() => void decide("approve")}>
                  <Check size={16} /> Approve &amp; Provision Employee ID
                </Button>
              </div>
            )}

            {selected.status === "rejected" && selected.rejectionReason && (
              <div className="notice notice-warning">HR review rejection note: {selected.rejectionReason}</div>
            )}
          </section>
        </div>
      )}

      {inspectingDoc && (
        <div
          className="modal-backdrop inspector-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeInspector();
          }}
        >
          <div className="doc-inspector-card" role="dialog" aria-modal="true" aria-labelledby="doc-inspector-title">
            <div className="doc-inspector-header">
              <div>
                <p className="eyebrow">ENCRYPTED KYC DOCUMENT VIEWER</p>
                <h3 id="doc-inspector-title">{inspectingDoc.title}</h3>
                <p>{selected?.name} · {inspectingDoc.originalName}</p>
              </div>
              <button className="icon-button" onClick={closeInspector} aria-label="Close document viewer">
                <X size={20} />
              </button>
            </div>
            <ReadOnlyDocumentViewer doc={inspectingDoc} />
            <div className="doc-inspector-footer">
              <Button onClick={closeInspector}>Close Viewer</Button>
            </div>
          </div>
        </div>
      )}
      {applicantPhotoOpen && selected?.photoUrl && (
        <div
          className="applicant-photo-lightbox"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setApplicantPhotoOpen(false);
          }}
        >
          <section
            className="applicant-photo-lightbox-card"
            role="dialog"
            aria-modal="true"
            aria-label={`${selected.name} profile photo`}
          >
            <button
              type="button"
              className="icon-button applicant-photo-lightbox-close"
              aria-label="Close profile photo"
              onClick={() => setApplicantPhotoOpen(false)}
            >
              <X size={20} />
            </button>
            <img
              src={selected.photoUrl}
              alt={`${selected.name} profile`}
              className="applicant-photo-lightbox-img"
              draggable={false}
              onContextMenu={(event) => event.preventDefault()}
            />
            <p>{selected.name} · Profile photo</p>
          </section>
        </div>
      )}
    </div>
  );
}
