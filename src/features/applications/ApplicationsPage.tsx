import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  Clock3,
  Copy,
  CreditCard,
  FileCheck2,
  FileText,
  GraduationCap,
  IdCard,
  Mail,
  Search,
  ShieldCheck,
  UserPlus,
  X,
  ZoomIn,
} from "lucide-react";
import type { Application, ApplicationDocumentType, NotifyFn } from "../../types";
import { api, formatDate } from "../../services/api";
import { sendEmailJsFromBrowser, type EmailJsBrowserRelay } from "../../services/emailjsRelay";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusPill } from "../../components/ui/StatusPill";
import { UserAvatar } from "../../components/ui/UserAvatar";

const DOC_LABELS: Array<{ key: ApplicationDocumentType; title: string; icon: ReactNode }> = [
  { key: "education10thDoc", title: "10th / SSC Certificate", icon: <GraduationCap size={15} /> },
  { key: "educationInterDoc", title: "Intermediate / 12th Certificate", icon: <GraduationCap size={15} /> },
  { key: "educationHigherDoc", title: "UG / Higher Education Certificate", icon: <GraduationCap size={15} /> },
  { key: "panFront", title: "PAN Card (Front)", icon: <CreditCard size={15} /> },
  { key: "panBack", title: "PAN Card (Back)", icon: <CreditCard size={15} /> },
  { key: "aadharFront", title: "Aadhaar Card (Front)", icon: <IdCard size={15} /> },
  { key: "aadharBack", title: "Aadhaar Card (Back)", icon: <IdCard size={15} /> },
  { key: "experienceLetter", title: "Experience Letter", icon: <FileText size={15} /> },
  { key: "paySlip", title: "Pay Slip", icon: <FileText size={15} /> },
  { key: "offerLetter", title: "Offer Letter", icon: <FileText size={15} /> },
];

type DecryptedDoc = {
  title: string;
  originalName: string;
  mimeType: string;
  dataUrl: string;
  previewUrl: string;
  isBlob: boolean;
};

function toPdfPreviewUrl(dataUrl: string): { previewUrl: string; isBlob: boolean } {
  try {
    const [, base64 = ""] = dataUrl.split(",");
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: "application/pdf" });
    return { previewUrl: URL.createObjectURL(blob), isBlob: true };
  } catch {
    return { previewUrl: dataUrl, isBlob: false };
  }
}

export interface ApplicationsPageProps {
  notify: NotifyFn;
  onOpenSettings?: () => void;
}

export function ApplicationsPage({ notify, onOpenSettings }: ApplicationsPageProps) {
  const [rows, setRows] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState<Application | null>(null);
  const [inspectingDoc, setInspectingDoc] = useState<DecryptedDoc | null>(null);
  const [loadingDocType, setLoadingDocType] = useState<ApplicationDocumentType | null>(null);
  const [reason, setReason] = useState("");
  const [customEmployeeId, setCustomEmployeeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [invitations, setInvitations] = useState<Array<{
    id: number; email: string; fullName: string; expiresAt: string; status: string;
  }>>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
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
    setReason("");
  }, [selected?.id]);

  const loadInvitations = useCallback(async () => {
    try {
      const data = await api<typeof invitations>("/api/application-invitations");
      setInvitations(data);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load candidate invitations.", "error");
    }
  }, [notify]);

  useEffect(() => { void loadInvitations(); }, [loadInvitations]);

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

  const reviewDocumentLabels = selected
    ? DOC_LABELS.filter((item) =>
      item.key !== "experienceLetter"
      && item.key !== "paySlip"
      && item.key !== "offerLetter"
        ? true
        : selected.internProfile?.experienceLevel === "experienced"
    )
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

  async function copyActivationLink() {
    if (!selected?.activationUrl) return;
    try {
      await navigator.clipboard.writeText(selected.activationUrl);
      notify("One-time activation link copied. Share it directly with the applicant.");
    } catch {
      notify("Clipboard access was blocked. Copy the activation link manually.", "error");
    }
  }

  async function submitInvitation(event: FormEvent) {
    event.preventDefault();
    setInviteBusy(true);
    setCreatedInvite(null);
    const targetName = inviteName.trim();
    const targetEmail = inviteEmail.trim();
    try {
      const result = await api<{
        invitationUrl: string;
        emailQueued: boolean;
        emailError?: string;
        mailProvider?: string;
        browserRelay?: EmailJsBrowserRelay;
      }>("/api/application-invitations", {
        method: "POST",
        body: JSON.stringify({ fullName: targetName, email: targetEmail }),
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
        recipientEmail: targetEmail,
        recipientName: targetName,
        mailProvider: result.mailProvider,
      });
      setInviteName("");
      setInviteEmail("");
      notify(
        sent
          ? `Candidate invitation created and emailed to ${targetEmail}.`
          : errMsg || "Invitation link generated. Connect EmailJS or SMTP in Settings, or copy the link.",
        sent ? "success" : "error",
      );
      await loadInvitations();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to create the candidate invitation.", "error");
    } finally {
      setInviteBusy(false);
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
      notify("Candidate invitation revoked.");
      await loadInvitations();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to revoke this invitation.", "error");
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
          : errMsg || "Invitation refreshed. Configure EmailJS / SMTP in Settings or copy the link.",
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
      const preview = result.mimeType === "application/pdf"
        ? toPdfPreviewUrl(result.dataUrl)
        : { previewUrl: result.dataUrl, isBlob: false };
      setInspectingDoc((current) => {
        if (current?.isBlob) URL.revokeObjectURL(current.previewUrl);
        return {
          title,
          originalName: result.originalName,
          mimeType: result.mimeType,
          dataUrl: result.dataUrl,
          ...preview,
        };
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to decrypt the document.", "error");
    } finally {
      setLoadingDocType(null);
    }
  }

  const activeInviteCount = invitations.filter((row) => row.status === "active").length;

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
            <strong>CEO Only</strong>
            <small>Encrypted KYC &amp; ID assignment</small>
          </div>
        </div>
      </div>

      {inviteOpen && (
        <section className="panel apps-invite-drawer">
          <div className="panel-heading">
            <div><h2>Invite an interviewed candidate</h2><p>The private link expires in 7 days and can be used once.</p></div>
            <span className="count-chip">{activeInviteCount} active</span>
          </div>
          <form className="apps-invite-form" onSubmit={(event) => void submitInvitation(event)}>
            <label>
              <span>Candidate name</span>
              <input required minLength={2} maxLength={120} value={inviteName} onChange={(event) => setInviteName(event.target.value)} placeholder="Candidate's legal name" />
            </label>
            <label>
              <span>Candidate email</span>
              <input required type="email" maxLength={254} value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="candidate@example.com" />
            </label>
            <div className="apps-invite-submit">
              <Button type="submit" disabled={inviteBusy}>{inviteBusy ? "Creating…" : "Create invitation"}</Button>
            </div>
          </form>
          {createdInvite && (
            <div className={`notice invite-link-result ${createdInvite.emailQueued ? "notice-success" : "notice-warning"}`}>
              {createdInvite.emailQueued ? <ShieldCheck size={17} /> : <Mail size={17} />}
              <div className="invite-link-result-body">
                <strong>
                  {createdInvite.emailQueued
                    ? `Official onboarding invitation sent to ${createdInvite.recipientEmail || "the candidate"}.`
                    : createdInvite.emailError?.includes("SMTP setup incomplete")
                      ? "No automated mail sender connected yet — connect EmailJS or Official Company SMTP in Settings to auto-send."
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
                  {!createdInvite.emailQueued && onOpenSettings && (
                    <Button type="button" onClick={onOpenSettings}>
                      Configure EmailJS / SMTP <ArrowUpRight size={15} />
                    </Button>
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
            <p>Active links can be revoked before they are used.</p>
          </div>
          <span className="count-chip">{activeInviteCount} active</span>
        </div>
        {invitations.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Email</th>
                  <th>Expires</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {invitations.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="employee-cell-with-avatar">
                        <UserAvatar user={{ name: row.fullName }} className="table-avatar" />
                        <strong>{row.fullName}</strong>
                      </div>
                    </td>
                    <td>{row.email}</td>
                    <td>{formatDate(row.expiresAt)}</td>
                    <td><StatusPill status={row.status} /></td>
                    <td>
                      {row.status === "active" && (
                        <div className="hub-save-actions">
                          <button type="button" className="inline-link" onClick={() => void resendInvitation(row.id)}>
                            Resend email
                          </button>
                          <button type="button" className="inline-link" onClick={() => void revokeInvitation(row.id)}>
                            Revoke
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No candidate invitations yet" detail="After an interview, use Invite candidate to send a private registration link." icon={<UserPlus size={22} />} />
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
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr
                    key={row.id}
                    className="table-row-interactive"
                    onClick={() => setSelected(row)}
                  >
                    <td>
                      <button
                        type="button"
                        className="table-person"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelected(row);
                        }}
                      >
                        <UserAvatar user={{ name: row.name, photoUrl: row.photoUrl }} className="tiny-avatar" />
                        <span>
                          <strong>{row.name}</strong>
                          <small>{row.email}</small>
                        </span>
                      </button>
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
                    </td>
                    <td>
                      <button
                        className="icon-button table-open"
                        onClick={() => setSelected(row)}
                        aria-label={`Open application for ${row.name}`}
                      >
                        <ArrowUpRight size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title={`No ${filter} applications`}
            detail="New applications submitted through the registration portal will appear here for CEO review."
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
                  <img src={selected.photoUrl} alt={selected.name} className="modal-applicant-img" />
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
              <div className="kyc-docs-grid">
                {reviewDocumentLabels.map((item) => {
                  const meta = selected.documents?.find((d) => d.docType === item.key);
                  return (
                    <div key={item.key} className={`kyc-doc-card ${meta ? "kyc-doc-ready" : "kyc-doc-empty"}`}>
                      <div className="kyc-doc-top">
                        <span className="kyc-doc-icon" aria-hidden="true">{item.icon}</span>
                        <strong className="kyc-doc-name">{item.title}</strong>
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

            {selected.status === "pending" && (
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
                  <span>If rejecting, record a reason</span>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Provide feedback to the applicant..."
                  />
                </label>
                <Button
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

            {selected.status !== "pending" && selected.rejectionReason && (
              <div className="notice notice-warning">CEO review rejection note: {selected.rejectionReason}</div>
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
            <div className="doc-inspector-content">
              {inspectingDoc.mimeType.startsWith("image/") ? (
                <img src={inspectingDoc.previewUrl} alt={inspectingDoc.title} className="doc-inspector-img" />
              ) : (
                <iframe src={inspectingDoc.previewUrl} title={inspectingDoc.title} className="doc-inspector-frame" />
              )}
            </div>
            <div className="doc-inspector-footer">
              <a
                href={inspectingDoc.dataUrl}
                download={inspectingDoc.originalName}
                className="button button-secondary"
              >
                Download Document
              </a>
              <Button onClick={closeInspector}>Close Viewer</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
