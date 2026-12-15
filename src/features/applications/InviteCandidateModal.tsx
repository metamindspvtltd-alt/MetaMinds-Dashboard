import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Copy, Mail, RotateCcw, ShieldCheck, UserPlus, X } from "lucide-react";
import type { NotifyFn } from "../../types";
import { api } from "../../services/api";
import { sendEmailJsFromBrowser, type EmailJsBrowserRelay } from "../../services/emailjsRelay";
import { Button } from "../../components/ui/Button";

export interface InviteCandidateResult {
  invitationUrl: string;
  emailQueued: boolean;
  emailError?: string;
  recipientEmail?: string;
  recipientName?: string;
  mailProvider?: string;
}

export interface InviteCandidateFormProps {
  notify: NotifyFn;
  onCreated?: (result: InviteCandidateResult) => void;
  title?: string;
  subtitle?: string;
  badgeText?: string;
}

export function InviteCandidateForm({
  notify,
  onCreated,
  title = "Invite an interviewed candidate",
  subtitle = "The private link expires in 7 days and can be used once.",
  badgeText,
}: InviteCandidateFormProps) {
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<InviteCandidateResult | null>(null);
  const submittingRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  function resetForAnotherCandidate() {
    setCreatedInvite(null);
    setInviteName("");
    setInviteEmail("");
    window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 0);
  }

  async function submitInvitation(event: FormEvent) {
    event.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setInviteBusy(true);
    try {
      const result = await api<{
        email: string;
        fullName: string;
        invitationUrl: string;
        emailQueued: boolean;
        emailError?: string;
        mailProvider?: string;
        browserRelay?: EmailJsBrowserRelay | null;
      }>("/api/application-invitations", {
        method: "POST",
        body: JSON.stringify({ fullName: inviteName.trim(), email: inviteEmail.trim() }),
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

      const summary: InviteCandidateResult = {
        invitationUrl: result.invitationUrl,
        emailQueued: sent,
        emailError: errMsg,
        recipientEmail: result.email,
        recipientName: result.fullName,
        mailProvider: result.mailProvider,
      };
      setCreatedInvite(summary);
      setInviteName("");
      setInviteEmail("");
      notify(
        sent
          ? `Invitation emailed successfully to ${result.email}.`
          : errMsg || "Invitation created. Email did not send; copy the private registration link below.",
        sent ? "success" : "error",
      );
      window.dispatchEvent(new CustomEvent("metaminds:invitations-updated"));
      onCreated?.(summary);
      window.setTimeout(() => {
        nameInputRef.current?.focus();
      }, 0);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to create candidate invitation.", "error");
    } finally {
      submittingRef.current = false;
      setInviteBusy(false);
    }
  }

  async function copyCandidateInvite() {
    if (!createdInvite?.invitationUrl) return;
    await navigator.clipboard.writeText(createdInvite.invitationUrl);
    notify("Candidate invitation link copied.");
  }

  return (
    <div className="invite-candidate-panel-body">
      {(title || badgeText) && (
        <div className="panel-heading invite-panel-heading">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {badgeText && <span className="count-chip">{badgeText}</span>}
        </div>
      )}
      <form className="apps-invite-form" onSubmit={(event) => void submitInvitation(event)}>
        <label>
          <span>Candidate name</span>
          <input
            ref={nameInputRef}
            required
            minLength={2}
            maxLength={120}
            value={inviteName}
            disabled={inviteBusy}
            onChange={(event) => {
              setInviteName(event.target.value);
              if (createdInvite) setCreatedInvite(null);
            }}
            placeholder="Candidate's legal name"
          />
        </label>
        <label>
          <span>Candidate email</span>
          <input
            required
            type="email"
            maxLength={254}
            value={inviteEmail}
            disabled={inviteBusy}
            onChange={(event) => {
              setInviteEmail(event.target.value);
              if (createdInvite) setCreatedInvite(null);
            }}
            placeholder="candidate@example.com"
          />
        </label>
        <div className="apps-invite-submit">
          <Button type="submit" disabled={inviteBusy}>
            <UserPlus size={15} />
            {inviteBusy ? "Creating…" : "Create invitation"}
          </Button>
        </div>
      </form>
      {createdInvite && (
        <div className={`notice invite-link-result ${createdInvite.emailQueued ? "notice-success" : "notice-warning"}`}>
          {createdInvite.emailQueued ? <ShieldCheck size={17} /> : <Mail size={17} />}
          <div className="invite-link-result-body">
            <div className="invite-link-result-head">
              <strong>
                {createdInvite.emailQueued
                  ? `Official onboarding invitation sent to ${createdInvite.recipientEmail || "the candidate"}.`
                  : createdInvite.emailError?.includes("EmailJS setup incomplete")
                    ? "Automatic email delivery isn't configured on the server. Use the link below to send it to the candidate."
                    : createdInvite.emailError || "Automated email could not be delivered; share the private link directly below."}
              </strong>
              <button
                type="button"
                className="icon-button invite-result-dismiss"
                aria-label="Dismiss invitation confirmation"
                onClick={() => setCreatedInvite(null)}
              >
                <X size={15} />
              </button>
            </div>
            <input aria-label="Candidate invitation link" readOnly value={createdInvite.invitationUrl} />
            <div className="invite-result-actions">
              <Button type="button" variant="secondary" onClick={() => void copyCandidateInvite()}>
                <Copy size={15} /> Copy invitation link
              </Button>
              <Button type="button" variant="quiet" onClick={resetForAnotherCandidate}>
                <RotateCcw size={14} /> Invite another candidate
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
    </div>
  );
}

export function InviteCandidateModal({
  isOpen,
  onClose,
  notify,
}: {
  isOpen: boolean;
  onClose: () => void;
  notify: NotifyFn;
}) {
  const backdropPressedRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="modal-backdrop invite-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        backdropPressedRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && backdropPressedRef.current) {
          onClose();
        }
        backdropPressedRef.current = false;
      }}
    >
      <section
        className="modal-card topbar-invite-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="topbar-invite-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-heading invite-modal-heading">
          <div>
            <p className="eyebrow">EMPLOYEE ONBOARDING</p>
            <h2 id="topbar-invite-modal-title">Invite an interviewed candidate</h2>
            <p>Send a one-time onboarding registration link valid for 7 days.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close invite modal">
            <X size={19} />
          </button>
        </div>
        <InviteCandidateForm notify={notify} title="" subtitle="" />
      </section>
    </div>
  );

  return createPortal(modalContent, document.body);
}
