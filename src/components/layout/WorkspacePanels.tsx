import { useEffect, useState, type ReactNode } from "react";
import { AlarmClock, Bell, CalendarDays, CheckCheck, ClipboardList, Clock3, FileCheck2, FileSignature, ShieldCheck, X } from "lucide-react";
import type { NotifyFn, Section, User } from "../../types";
import { api } from "../../services/api";
import { EmptyState } from "../ui/EmptyState";
import { LoadingState } from "../ui/LoadingState";
import { UserAvatar } from "../ui/UserAvatar";

export interface WorkspacePanelProps {
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}

export function WorkspacePanel({ title, description, onClose, children }: WorkspacePanelProps) {
  return (
    <div
      className="notification-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="notification-panel workspace-panel" aria-label={title}>
        <div className="notification-heading">
          <div>
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label={`Close ${title}`}>
            <X size={18} />
          </button>
        </div>
        <div className="workspace-panel-content">{children}</div>
      </aside>
    </div>
  );
}

function sectionForNotificationCategory(category: string, role?: User["role"]): Section | null {
  switch (category) {
    case "task":
      return "team_work";
    case "event":
    case "meeting_alarm":
      return "overview";
    case "application":
      return role === "ceo" ? "applications" : "overview";
    case "agreement_completed":
      return role === "ceo" ? "agreements" : "overview";
    case "attendance":
      return "attendance";
    case "leave":
    case "holiday":
      return "leave";
    case "access":
      return "employees";
    default:
      return null;
  }
}

function categoryIcon(category: string) {
  switch (category) {
    case "task":
      return <ClipboardList size={15} />;
    case "meeting_alarm":
      return <AlarmClock size={15} />;
    case "event":
      return <CalendarDays size={15} />;
    case "application":
      return <FileCheck2 size={15} />;
    case "agreement":
    case "agreement_completed":
      return <FileSignature size={15} />;
    case "attendance":
      return <Clock3 size={15} />;
    case "leave":
    case "holiday":
      return <CalendarDays size={15} />;
    case "access":
      return <ShieldCheck size={15} />;
    default:
      return <Bell size={15} />;
  }
}

function formatPanelNotificationBody(item: {
  category: string;
  message: string;
  metadata?: { details?: string } | null;
  actor?: { name: string; employeeId: string | null } | null;
}): string {
  if (item.category === "leave" && item.metadata?.details) {
    return item.metadata.details;
  }
  if (item.actor?.name) {
    const escapedName = item.actor.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = item.message.replace(new RegExp(`^${escapedName}(?:\\s*\\([^)]+\\))?\\s*`), "").trim();
    if (stripped) return stripped.charAt(0).toUpperCase() + stripped.slice(1);
  }
  return item.message;
}

export function NotificationsPanel({
  onClose,
  notify,
  userRole,
  onNavigate,
  onAgreementOpen,
  onUpdated,
}: {
  onClose: () => void;
  notify: NotifyFn;
  userRole?: User["role"];
  onNavigate?: (section: Section) => void;
  onAgreementOpen?: (agreementId: number) => void;
  onUpdated?: (unreadCount: number) => void;
}) {
  const [items, setItems] = useState<
    Array<{
      id: number;
      category: string;
      title: string;
      message: string;
      readAt: string | null;
      createdAt: string;
      metadata?: {
        leaveRequestId?: number;
        startDate?: string;
        endDate?: string;
        workingDays?: number;
        reasonLabel?: string;
        details?: string;
        exemption?: boolean;
        kind?: string;
        agreementId?: number;
      } | null;
      actor?: { name: string; employeeId: string | null; photoUrl: string | null; position: string | null } | null;
    }>
  >([]);
  const [markingAll, setMarkingAll] = useState(false);

  useEffect(() => {
    const loadNotifications = () => {
      api<typeof items>("/api/notifications")
        .then((rows) => {
          setItems(rows);
          onUpdated?.(rows.filter((item) => !item.readAt).length);
        })
        .catch((error) => notify(error instanceof Error ? error.message : "Could not load notifications.", "error"));
    };
    loadNotifications();
    window.addEventListener("metaminds:refresh-notifications", loadNotifications);
    return () => window.removeEventListener("metaminds:refresh-notifications", loadNotifications);
  }, [notify, onUpdated]);

  const unreadCount = items.filter((item) => !item.readAt).length;

  async function markRead(item: (typeof items)[number]) {
    try {
      if (!item.readAt) {
        await api("/api/notifications/read", { method: "POST", body: JSON.stringify({ id: item.id }) });
        const nextItems = items.map((entry) =>
          entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry,
        );
        setItems(nextItems);
        onUpdated?.(nextItems.filter((entry) => !entry.readAt).length);
      }
      if (item.category === "agreement" && item.metadata?.agreementId && onAgreementOpen) {
        onAgreementOpen(item.metadata.agreementId);
        onClose();
        return;
      }
      const target = sectionForNotificationCategory(item.category, userRole);
      if (target && onNavigate) {
        onNavigate(target);
        onClose();
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to mark notification read.", "error");
    }
  }

  async function markAllRead() {
    if (!unreadCount || markingAll) return;
    setMarkingAll(true);
    try {
      await api("/api/notifications/read-all", { method: "POST", body: JSON.stringify({}) });
      const now = new Date().toISOString();
      setItems((current) => current.map((item) => (item.readAt ? item : { ...item, readAt: now })));
      onUpdated?.(0);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to mark all notifications read.", "error");
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div
      className="notification-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="notification-panel" aria-label="Notifications">
        <div className="notification-heading">
          <div>
            <h2>
              Notifications
              {unreadCount > 0 && <span className="notification-unread-pill">{unreadCount} new</span>}
            </h2>
            <p>Live updates for your portal and role</p>
          </div>
          <div className="notification-head-actions">
            {unreadCount > 0 && (
              <button
                type="button"
                className="notification-read-all"
                disabled={markingAll}
                onClick={() => void markAllRead()}
              >
                <CheckCheck size={14} /> Mark all read
              </button>
            )}
            <button className="icon-button" onClick={onClose} aria-label="Close notifications">
              <X size={18} />
            </button>
          </div>
        </div>
        {items.length ? (
          <div className="notification-list">
            {items.map((item) => (
              <button
                key={item.id}
                className={`notification-item is-capsule ${item.readAt ? "" : "notification-unread"} ${item.category === "meeting_alarm" ? "is-meeting-alarm" : ""}`}
                onClick={() => void markRead(item)}
              >
                {item.actor ? (
                  <span className="notification-actor-avatar-wrap">
                    <UserAvatar
                      user={{ name: item.actor.name, photoUrl: item.actor.photoUrl }}
                      className="notification-actor-avatar"
                    />
                    <span className={`notification-actor-cat cat-${item.category || "general"}`}>
                      {categoryIcon(item.category)}
                    </span>
                  </span>
                ) : (
                  <span className={`notification-cat-icon cat-${item.category || "general"}`}>
                    {categoryIcon(item.category)}
                  </span>
                )}
                <span className="notification-item-body">
                  <span className="notification-item-head-row">
                    <strong>{item.title}</strong>
                    <span className="notification-head-right">
                      <time>
                        {new Intl.DateTimeFormat("en-IN", { dateStyle: "short", timeStyle: "short" }).format(
                          new Date(item.createdAt),
                        )}
                      </time>
                      {!item.readAt && <i className="notification-dot" />}
                    </span>
                  </span>
                  {item.actor && (
                    <span className="notification-actor-meta">
                      <span className="notification-actor-name">{item.actor.name}</span>
                      {item.actor.employeeId && (
                        <span className="notification-actor-id">{item.actor.employeeId}</span>
                      )}
                    </span>
                  )}
                  <small>{formatPanelNotificationBody(item)}</small>
                  {item.category === "leave" && item.metadata?.startDate && (
                    <span className="notification-leave-chips">
                      {item.metadata.reasonLabel && (
                        <span className="notification-leave-chip">{item.metadata.reasonLabel}</span>
                      )}
                      <span className="notification-leave-chip">
                        {item.metadata.startDate === item.metadata.endDate || !item.metadata.endDate
                          ? item.metadata.startDate
                          : `${item.metadata.startDate} – ${item.metadata.endDate}`}
                        {item.metadata.workingDays ? ` · ${item.metadata.workingDays} ${item.metadata.workingDays === 1 ? "day" : "days"}` : ""}
                      </span>
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <EmptyState
            title="You're all caught up"
            detail="New portal updates will appear here."
            icon={<Bell size={21} />}
          />
        )}
      </aside>
    </div>
  );
}

export function AccountPanel({ user, onClose }: { user: User; onClose: () => void }) {
  return (
    <WorkspacePanel title="My account" description="Your MetaMinds workspace profile" onClose={onClose}>
      <div className="account-profile">
        <UserAvatar user={user} className="topbar-avatar" />
        <div>
          <strong>{user.name}</strong>
          <small>{user.role.replace("_", " ")}</small>
        </div>
      </div>
      <dl className="account-details">
        <div>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </div>
        <div>
          <dt>Employee ID</dt>
          <dd>{user.employeeId ?? "Assigned after approval"}</dd>
        </div>
        <div>
          <dt>Position</dt>
          <dd>{user.position || "Not specified"}</dd>
        </div>
        <div>
          <dt>Department</dt>
          <dd>{user.department || "Not specified"}</dd>
        </div>
      </dl>
      <p className="workspace-panel-note">For profile or access changes, contact your workspace administrator.</p>
    </WorkspacePanel>
  );
}

export function HelpPanel({ onClose }: { onClose: () => void }) {
  return (
    <WorkspacePanel title="Help Center" description="Quick guidance for your people workspace" onClose={onClose}>
      <div className="help-topic">
        <strong>Attendance</strong>
        <p>Use the Attendance page to review check-ins and check-outs recorded by the portal.</p>
      </div>
      <div className="help-topic">
        <strong>Leave requests</strong>
        <p>Submit a request from Leave and follow its status there. Team leads can review requests assigned to their team.</p>
      </div>
      <div className="help-topic">
        <strong>Account access</strong>
        <p>Use Forgot password on the sign-in screen if email delivery is configured. Otherwise, ask your workspace administrator for help.</p>
      </div>
      <p className="workspace-panel-note">For urgent access or data corrections, contact your MetaMinds workspace administrator.</p>
    </WorkspacePanel>
  );
}

export function EmailStatusPanel({ onClose, notify }: { onClose: () => void; notify: NotifyFn }) {
  const [status, setStatus] = useState<{ emailConfigured: boolean; mailProvider?: string } | null>(null);

  useEffect(() => {
    api<{ emailConfigured: boolean; mailProvider?: string }>("/api/health")
      .then(setStatus)
      .catch((error) => notify(error instanceof Error ? error.message : "Could not load delivery status.", "error"));
  }, [notify]);

  const providerName = status?.mailProvider === "resend"
    ? "Resend HTTPS API"
    : status?.mailProvider === "smtp"
      ? "Company SMTP"
      : "EmailJS";

  return (
    <WorkspacePanel title="Messages" description="Email verification and notification delivery" onClose={onClose}>
      {status ? (
        <>
          <div className="delivery-status-row">
            <span>Email service</span>
            <strong className={status.emailConfigured ? "delivery-ready" : "delivery-unavailable"}>
              {status.emailConfigured ? `Configured (${providerName})` : "Not configured"}
            </strong>
          </div>
          <p className="workspace-panel-note">
            {status.emailConfigured
              ? `Transactional emails are routed automatically through ${providerName}.`
              : "Email verification is unavailable until an administrator configures Resend, EmailJS, or SMTP in the server environment."}
          </p>
        </>
      ) : (
        <LoadingState />
      )}
    </WorkspacePanel>
  );
}
