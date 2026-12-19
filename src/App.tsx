import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { AlarmClock, BellRing, CalendarDays, Check, ClipboardList, ShieldCheck, X } from "lucide-react";

import type { User, Section } from "./types";
import { sectionTitles } from "./types";
import { api, setCsrfToken } from "./services/api";
import { bindNotificationAudioUnlock, playMeetingAlarmSound, playNotificationSound } from "./services/sound";

import { BrandMark, LoadingState } from "./components/ui";
import { UserAvatar } from "./components/ui/UserAvatar";
import {
  Sidebar,
  Topbar,
  NotificationsPanel,
  AccountPanel,
  HelpPanel,
  EmailStatusPanel,
} from "./components/layout";

import {
  Login,
  Register,
  Activate,
  PasswordReset,
  ApplicationSubmittedScreen,
} from "./features/auth";

import { Overview } from "./features/dashboard";
// import { PeopleIntelligencePage } from "./features/dashboard/PeopleIntelligencePage";
import { TeamTasksPage } from "./features/dashboard/TeamTasksPage";
import { ApplicationsPage } from "./features/applications";
import { DirectoryPage } from "./features/employees";
import { ApplicationCorrectionPage } from "./features/auth/ApplicationCorrectionPage";
import { EmployeeProfilePage } from "./features/employees/EmployeeProfilePage";
import { AgreementsPage } from "./features/agreements/AgreementsPage";
import { CompanyAgreementDialog } from "./features/agreements/CompanyAgreementDialog";
import { AttendancePage } from "./features/attendance";
import { ManageLeavePage } from "./features/leave/ManageLeavePage";
import { EmployeeLeavePage } from "./features/leave/EmployeeLeavePage";
import { PayrollPage } from "./features/payroll";
import { SettingsPage } from "./features/settings";
import { AuditPage } from "./features/audit";

type PortalNotificationItem = {
  id: number;
  category: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
  metadata?: {
    kind?: string;
    eventId?: number;
    eventDate?: string;
    startTime?: string;
    endTime?: string;
    minutesUntilStart?: number;
    startDate?: string;
    endDate?: string;
    workingDays?: number;
    reasonLabel?: string;
    details?: string;
    exemption?: boolean;
    agreementId?: number;
  } | null;
  actor?: {
    name: string;
    employeeId: string | null;
    photoUrl: string | null;
    position: string | null;
  } | null;
};

function isMeetingAlarmItem(item: PortalNotificationItem): boolean {
  return item.category === "meeting_alarm" || item.metadata?.kind === "meeting_alarm";
}

function edgeAlertSubtitle(alert: PortalNotificationItem, isMeetingAlarm: boolean): string {
  if (isMeetingAlarm) {
    const cleanTitle = alert.title.replace(/^Meeting starting [^:]+:\s*/i, "");
    const timeWindow = alert.metadata?.startTime
      ? ` · ${alert.metadata.startTime}${alert.metadata.endTime ? `–${alert.metadata.endTime}` : ""}`
      : "";
    return `${cleanTitle}${timeWindow}`;
  }
  if (alert.category === "leave" && alert.metadata?.startDate) {
    const range =
      alert.metadata.startDate === alert.metadata.endDate || !alert.metadata.endDate
        ? alert.metadata.startDate
        : `${alert.metadata.startDate} – ${alert.metadata.endDate}`;
    const days = alert.metadata.workingDays ? ` (${alert.metadata.workingDays}d)` : "";
    return `${alert.metadata.reasonLabel || "Leave request"} · ${range}${days}`;
  }
  if (alert.actor) {
    const escapedName = alert.actor.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return alert.message.replace(new RegExp(`^${escapedName}(?:\\s*\\([^)]+\\))?\\s*`), "").trim() || alert.title;
  }
  return alert.message;
}

export type LoginResult = { authenticated: true; user: User };

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [section, setSection] = useState<Section>("overview");
function normalizeUrlToken(raw: string | null): string {
  return (raw || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .replace(/[.,;)>\]'"]+$/, "");
}

  const [candidateInviteToken, setCandidateInviteToken] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const urlToken = normalizeUrlToken(params.get("invite"));
    if (urlToken) return urlToken;
    try {
      return normalizeUrlToken(window.sessionStorage.getItem("metaminds-candidate-invite"));
    } catch {
      return "";
    }
  });
  const [submission, setSubmission] = useState<{
    reference: string;
    email: string;
    fullName: string;
    position: string;
    emailQueued: boolean;
  } | null>(null);
  const [prefilledIdentifier, setPrefilledIdentifier] = useState("");
  const [activationComplete, setActivationComplete] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetComplete, setResetComplete] = useState(false);
  const [loading, setLoading] = useState(true);
  const [logoutPending, setLogoutPending] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ text: string; kind: "success" | "error" } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem("metaminds-sidebar-collapsed") === "true";
    } catch {
      return false;
    }
  });
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [agreementDialogId, setAgreementDialogId] = useState<number | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [edgeAlerts, setEdgeAlerts] = useState<PortalNotificationItem[]>([]);
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null);

  const activationToken = useMemo(
    () => new URLSearchParams(window.location.search).get("activate") || "",
    [],
  );
  const resetToken = useMemo(
    () => new URLSearchParams(window.location.search).get("reset") || "",
    [],
  );
  const correctionToken = useMemo(
    () => normalizeUrlToken(new URLSearchParams(window.location.search).get("correction")),
    [],
  );

  useEffect(() => {
    if (!candidateInviteToken) return;
    try {
      window.sessionStorage.setItem("metaminds-candidate-invite", candidateInviteToken);
    } catch {
      // The URL token remains in component state if browser storage is unavailable.
    }
    // Preserve `?invite=` in the URL bar so mobile in-app browsers ("Open in Chrome/Safari")
    // and OS tab reloads during Step 2 OTP checks retain the active invitation token.
    const currentUrl = new URL(window.location.href);
    if (!currentUrl.searchParams.has("invite")) {
      currentUrl.searchParams.set("invite", candidateInviteToken);
      window.history.replaceState({}, "", `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
    }
  }, [candidateInviteToken]);

  const clearCandidateInvite = useCallback(() => {
    try {
      window.sessionStorage.removeItem("metaminds-candidate-invite");
    } catch {
      // Storage is optional; the invite token is cleared from component state below.
    }
    setCandidateInviteToken("");
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("invite");
    window.history.replaceState({}, "", `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
  }, []);

  const toastTimerRef = useRef<number | null>(null);
  const edgeTimersRef = useRef<Map<number, number>>(new Map());

  useEffect(() => {
    bindNotificationAudioUnlock();
  }, []);

  const dismissEdgeAlert = useCallback((id: number) => {
    const existingTimer = edgeTimersRef.current.get(id);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      edgeTimersRef.current.delete(id);
    }
    setEdgeAlerts((current) => current.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((message: string, kind: "success" | "error" = "success") => {
    setToast({ text: message, kind });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4200);
  }, []);

  const updatePhotoUrl = useCallback((photoUrl: string | null) => {
    setUser((current) => (current ? { ...current, photoUrl } : current));
  }, []);
  const sessionPollWarningShownRef = useRef(false);
  const expireSession = useCallback(() => {
    setCsrfToken("");
    setUser(null);
    setSection("overview");
    setPrefilledIdentifier("");
    setSubmission(null);
    setMenuOpen(false);
    setNotificationsOpen(false);
    setAccountOpen(false);
    setHelpOpen(false);
    setMessagesOpen(false);
    setResetMode(false);
    setLogoutPending(false);
    setError("");
    clearCandidateInvite();
    notify("Your portal access is no longer active. Please sign in again.", "error");
  }, [clearCandidateInvite, notify]);

  const scheduleEdgeDismiss = useCallback((item: PortalNotificationItem) => {
    const existing = edgeTimersRef.current.get(item.id);
    if (existing) {
      window.clearTimeout(existing);
    }
    const timeoutMs = isMeetingAlarmItem(item) ? 25000 : 7500;
    const t = window.setTimeout(() => dismissEdgeAlert(item.id), timeoutMs);
    edgeTimersRef.current.set(item.id, t);
  }, [dismissEdgeAlert]);

  const pauseEdgeDismiss = useCallback((id: number) => {
    const existing = edgeTimersRef.current.get(id);
    if (existing) {
      window.clearTimeout(existing);
      edgeTimersRef.current.delete(id);
    }
  }, []);

  const refreshHeaderStatus = useCallback(() => {
    if (!user) return;
    api<PortalNotificationItem[]>("/api/notifications")
      .then((items) => {
        const unread = items.filter((item) => !item.readAt);
        setUnreadCount(unread.length);
        const activeUnreadIds = new Set(unread.map((item) => item.id));
        setEdgeAlerts((current) => current.filter((entry) => activeUnreadIds.has(entry.id)));

        const storageKey = `metaminds-popped-notifs-${user.id}`;
        let seenIds = new Set<number>();
        try {
          const parsed = JSON.parse(window.sessionStorage.getItem(storageKey) || "[]");
          if (Array.isArray(parsed)) seenIds = new Set(parsed.map(Number));
        } catch {
          seenIds = new Set<number>();
        }

        const freshUnread = unread.filter((item) => !seenIds.has(item.id));
        if (freshUnread.length > 0) {
          for (const item of freshUnread) seenIds.add(item.id);
          try {
            window.sessionStorage.setItem(storageKey, JSON.stringify([...seenIds].slice(-100)));
          } catch {}

          const meetingAlarms = freshUnread.filter(isMeetingAlarmItem);
          if (meetingAlarms.length > 0) {
            playMeetingAlarmSound(meetingAlarms[0].metadata?.eventId);
          } else {
            playNotificationSound();
          }

          const leadAnnouncement = meetingAlarms[0] || freshUnread[0];
          const docWithAriaNotify = document as unknown as { ariaNotify?: (text: string) => void };
          if (typeof docWithAriaNotify.ariaNotify === "function" && leadAnnouncement) {
            docWithAriaNotify.ariaNotify(`${leadAnnouncement.title}. ${leadAnnouncement.message}`);
          }

          const newestSlice = freshUnread.slice(0, 3);
          setEdgeAlerts((current) => {
            const existingIds = new Set(current.map((entry) => entry.id));
            const appended = newestSlice.filter((entry) => !existingIds.has(entry.id));
            return [...appended, ...current].slice(0, 3);
          });
          for (const entry of newestSlice) {
            if (!edgeTimersRef.current.has(entry.id)) {
              scheduleEdgeDismiss(entry);
            }
          }
        }
      })
      .catch(() => {});
    api<{ emailConfigured: boolean }>("/api/health")
      .then((res) => setEmailConfigured(res.emailConfigured))
      .catch(() => {});
  }, [user, scheduleEdgeDismiss]);

  useEffect(() => {
    if (!user?.id || typeof EventSource === "undefined") return;
    const stream = new EventSource("/api/realtime");
    stream.addEventListener("update", (event) => {
      let topics: string[] = ["dashboard"];
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data || "{}");
        if (Array.isArray(parsed.topics)) topics = parsed.topics;
      } catch {
        // Default to dashboard topic on malformed payload.
      }
      window.dispatchEvent(new CustomEvent("metaminds:realtime-update", { detail: { topics } }));
      if (topics.includes("notifications") || topics.includes("events") || topics.includes("dashboard")) {
        refreshHeaderStatus();
      }
    });
    return () => {
      stream.close();
    };
  }, [user?.id, refreshHeaderStatus]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const alarmTimers: number[] = [];

    const scheduleUpcomingMeetingChecks = () => {
      for (const timerId of alarmTimers.splice(0)) {
        window.clearTimeout(timerId);
      }
      api<Array<{ id: number; startAtUtc?: string | null }>>("/api/events")
        .then((events) => {
          if (cancelled) return;
          const nowMs = Date.now();
          for (const ev of events) {
            if (!ev.startAtUtc) continue;
            const startMs = Date.parse(ev.startAtUtc);
            if (!Number.isFinite(startMs)) continue;
            const triggerAtMs = startMs - 5 * 60_000;
            const delayMs = triggerAtMs - nowMs;
            // Schedule exact check at T-5min (capped cleanly inside 24h to avoid Node/browser 32-bit timer overflow).
            if (delayMs >= 0 && delayMs <= 24 * 60 * 60_000) {
              const t = window.setTimeout(() => refreshHeaderStatus(), delayMs + 200);
              alarmTimers.push(t);
            }
          }
        })
        .catch(() => {});
    };

    scheduleUpcomingMeetingChecks();
    window.addEventListener("metaminds:events-updated", scheduleUpcomingMeetingChecks);
    return () => {
      cancelled = true;
      window.removeEventListener("metaminds:events-updated", scheduleUpcomingMeetingChecks);
      for (const timerId of alarmTimers) {
        window.clearTimeout(timerId);
      }
    };
  }, [user, refreshHeaderStatus]);

  useEffect(() => {
    if (!user) {
      setUnreadCount(0);
      setEdgeAlerts([]);
      return;
    }
    refreshHeaderStatus();
    const timer = window.setInterval(refreshHeaderStatus, 6000);
    const onRefreshEvent = () => refreshHeaderStatus();
    const onFocus = () => refreshHeaderStatus();
    window.addEventListener("metaminds:refresh-notifications", onRefreshEvent);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("metaminds:refresh-notifications", onRefreshEvent);
      window.removeEventListener("focus", onFocus);
    };
  }, [user, section, refreshHeaderStatus]);

  useEffect(() => {
    api<{ user: User | null; csrfToken: string }>("/api/auth/me")
      .then((result) => {
        setUser(result.user);
        setLoading(false);
      })
      .catch((caught) => {
        setError(caught instanceof Error ? caught.message : "Portal could not be reached.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!user?.id || typeof EventSource === "undefined") return;
    const stream = new EventSource("/api/realtime");
    stream.addEventListener("update", (event) => {
      let topics: string[] = ["dashboard"];
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data || "{}");
        if (Array.isArray(parsed.topics)) topics = parsed.topics;
      } catch {
        // Default to dashboard topic on malformed payload.
      }
      window.dispatchEvent(new CustomEvent("metaminds:realtime-update", { detail: { topics } }));
      if (topics.includes("notifications") || topics.includes("events") || topics.includes("dashboard")) {
        refreshHeaderStatus();
      }
    });
    return () => {
      stream.close();
    };
  }, [user?.id, refreshHeaderStatus]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const checkSession = async () => {
      try {
        const result = await api<{ user: User | null }>("/api/auth/me");
        sessionPollWarningShownRef.current = false;
        if (active && !result.user) expireSession();
      } catch (caught) {
        if (active && !sessionPollWarningShownRef.current) {
          sessionPollWarningShownRef.current = true;
          notify(
            caught instanceof Error ? `Could not verify your portal session: ${caught.message}` : "Could not verify your portal session.",
            "error",
          );
        }
      }
    };
    const handleSessionExpired = () => expireSession();
    const handleFocus = () => { void checkSession(); };
    const timer = window.setInterval(() => { void checkSession(); }, 5000);
    window.addEventListener("metaminds:session-expired", handleSessionExpired);
    window.addEventListener("focus", handleFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("metaminds:session-expired", handleSessionExpired);
      window.removeEventListener("focus", handleFocus);
    };
  }, [user?.id, expireSession, notify]);

  async function login(identifier: string, password: string): Promise<LoginResult> {
    const result = await api<{ user: User; csrfToken: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    });
    setUser(result.user);
    setSection("overview");
    return { authenticated: true, user: result.user };
  }

  async function openEdgeNotification(item: PortalNotificationItem) {
    dismissEdgeAlert(item.id);
    try {
      await api("/api/notifications/read", { method: "POST", body: JSON.stringify({ id: item.id }) });
      setUnreadCount((count) => Math.max(0, count - 1));
    } catch {}
    if (item.category === "task") setSection("team_work");
    else if (item.category === "event" || item.category === "meeting_alarm") setSection("overview");
    else if (item.category === "leave" || item.category === "holiday") setSection("leave");
    else if (item.category === "attendance") setSection("attendance");
    else if (item.category === "application" && user?.role === "ceo") setSection("applications");
    else if (item.category === "agreement" && item.metadata?.agreementId) {
      setAgreementDialogId(item.metadata.agreementId);
    }
    else if (item.category === "agreement_completed" && user?.role === "ceo") setSection("agreements");
    else setNotificationsOpen(true);
  }

  async function logout() {
    if (logoutPending) return;
    setLogoutPending(true);
    try {
      await api("/api/auth/logout", { method: "POST", body: JSON.stringify({}) }).catch(() => undefined);
      try {
        const session = await api<{ csrfToken?: string }>("/api/auth/me");
        if (!session.csrfToken) setCsrfToken("");
      } catch {
        setCsrfToken("");
      }
    } finally {
      try {
        window.sessionStorage.removeItem("metaminds-candidate-invite");
      } catch {
        // Ignore storage restrictions.
      }
      setUser(null);
      setPrefilledIdentifier("");
      setSubmission(null);
      setSection("overview");
      setMenuOpen(false);
      setNotificationsOpen(false);
      setAccountOpen(false);
      setHelpOpen(false);
      setMessagesOpen(false);
      setResetMode(false);
      setError("");
      await new Promise<void>((resolve) => window.setTimeout(resolve, 260));
      setLogoutPending(false);
    }
  }

  if (logoutPending) {
    return (
      <main className="logout-transition" role="status" aria-live="polite">
        <div className="logout-transition-card">
          <BrandMark />
          <span className="logout-transition-spinner" aria-hidden="true" />
          <div>
            <strong>Signing out securely...</strong>
            <p>Returning you to sign in</p>
          </div>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <div className="launch-loading">
        <BrandMark />
        <LoadingState />
      </div>
    );
  }

  if (activationToken && !activationComplete) {
    return <Activate token={activationToken} onDone={() => setActivationComplete(true)} />;
  }

  if (resetToken && !resetComplete) {
    return (
      <PasswordReset
        token={resetToken}
        onDone={() => {
          setResetComplete(true);
          void api<{ user: User | null }>("/api/auth/me").then((result) => setUser(result.user));
        }}
        onBack={() => {
          setResetComplete(true);
          void api<{ user: User | null }>("/api/auth/me").then((result) => setUser(result.user));
        }}
      />
    );
  }

  if (submission) {
    return (
      <ApplicationSubmittedScreen
        submission={submission}
        onProceedToLogin={(approvedId) => {
          if (approvedId) {
            setPrefilledIdentifier(approvedId);
          } else if (submission.email) {
            setPrefilledIdentifier(submission.email);
          }
          setSubmission(null);
        }}
      />
    );
  }

  if (correctionToken) {
    return <ApplicationCorrectionPage token={correctionToken} />;
  }

  if (candidateInviteToken && !submission) {
    return <Register
      inviteToken={candidateInviteToken}
      onBack={clearCandidateInvite}
      onSubmitted={(sub) => {
        void api("/api/auth/logout", { method: "POST", body: JSON.stringify({}) }).catch(() => undefined);
        setUser(null);
        clearCandidateInvite();
        setSubmission(sub);
      }}
    />;
  }

  if (!user) {
    return resetMode ? (
      <PasswordReset onDone={() => setResetMode(false)} onBack={() => setResetMode(false)} />
    ) : (
      <>
        <Login
          onLogin={login}
          onForgot={() => setResetMode(true)}
          onRegister={(token) => {
            if (token) setCandidateInviteToken(token);
          }}
          initialIdentifier={prefilledIdentifier}
        />
        {error && (
          <div className="toast toast-error" role="alert">
            {error}
          </div>
        )}
      </>
    );
  }

  return (
    <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <Sidebar
        user={user}
        section={section}
        onNavigate={setSection}
        onLogout={() => void logout()}
        onHelp={() => setHelpOpen(true)}
        onAccount={() => setSection("profile")}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => {
          setSidebarCollapsed((prev) => {
            const next = !prev;
            try {
              window.localStorage.setItem("metaminds-sidebar-collapsed", String(next));
            } catch {
              // ignore storage errors
            }
            return next;
          });
        }}
      />
      <main className="main-area">
        <Topbar
          user={user}
          section={section}
          title={section === "settings" && user.role === "team_lead" ? "Team Lead settings" : sectionTitles[section]}
          unreadCount={unreadCount}
          emailConfigured={emailConfigured}
          notify={notify}
          onMenu={() => setMenuOpen(true)}
          onNotifications={() => setNotificationsOpen(true)}
          onNavigate={setSection}
          onAccount={() => setSection("profile")}
          onLogout={() => void logout()}
        />
        {user.mustChangePassword && section !== "settings" && (
          <div className="notice notice-warning" style={{ margin: "12px 24px 0" }}>
            <ShieldCheck size={17} />
            <span style={{ flex: 1 }}>
              Signed in with initial company admin credentials. Once setup verification is complete, update your HR password.
            </span>
            <button
              type="button"
              className="text-button"
              onClick={() => setSection("settings")}
            >
              Change password
            </button>
          </div>
        )}
        {section === "overview" && <Overview user={user} notify={notify} onNavigate={setSection} />}
        {/* {section === "intelligence" && <PeopleIntelligencePage user={user} notify={notify} />} */}
        {section === "team_work" && <TeamTasksPage user={user} notify={notify} />}
        {section === "applications" && user.role === "ceo" && (
          <ApplicationsPage notify={notify} />
        )}
        {section === "agreements" && user.role === "ceo" && <AgreementsPage notify={notify} />}
        {section === "employees" && <DirectoryPage user={user} notify={notify} />}
        {section === "profile" && (
          <EmployeeProfilePage
            user={user}
            notify={notify}
            onPhotoChange={updatePhotoUrl}
            onProfileChange={(updates) => setUser((current) => (current ? { ...current, ...updates } : current))}
          />
        )}
        {section === "attendance" && <AttendancePage user={user} notify={notify} />}
        {section === "leave" && (user.role === "employee" ? <EmployeeLeavePage user={user} notify={notify} /> : <ManageLeavePage user={user} notify={notify} />)}
        {section === "payroll" && user.role === "ceo" && <PayrollPage notify={notify} />}
        {section === "settings" && (user.role === "ceo" || user.role === "team_lead") && (
          <SettingsPage
            user={user}
            notify={notify}
            onNavigate={setSection}
            onPasswordRotated={() => setUser((current) => (current ? { ...current, mustChangePassword: false } : current))}
          />
        )}
        {section === "audit" && user.role === "ceo" && <AuditPage notify={notify} />}
      </main>
      {notificationsOpen && (
        <NotificationsPanel
          onClose={() => {
            setNotificationsOpen(false);
            refreshHeaderStatus();
          }}
          notify={notify}
          userRole={user.role}
          onNavigate={setSection}
          onAgreementOpen={setAgreementDialogId}
          onUpdated={setUnreadCount}
        />
      )}
      {agreementDialogId !== null && user.role === "employee" && (
        <CompanyAgreementDialog
          agreementId={agreementDialogId}
          notify={notify}
          onClose={() => setAgreementDialogId(null)}
          onSubmitted={() => {
            setAgreementDialogId(null);
            setSection("profile");
            window.dispatchEvent(new CustomEvent("metaminds:agreements-updated"));
            refreshHeaderStatus();
          }}
        />
      )}
      {messagesOpen && <EmailStatusPanel onClose={() => setMessagesOpen(false)} notify={notify} />}
      {helpOpen && <HelpPanel onClose={() => setHelpOpen(false)} />}
      {accountOpen && <AccountPanel user={user} onClose={() => setAccountOpen(false)} />}
      {toast && (
        <div className={`toast ${toast.kind === "error" ? "toast-error" : ""}`} role="status">
          {toast.kind === "error" ? <X size={17} /> : <Check size={17} />}
          {toast.text}
        </div>
      )}
      {!notificationsOpen && edgeAlerts.length > 0 && (
        <div className="notification-edge-stack" role="region" aria-label="New notifications">
          {edgeAlerts.map((alert) => {
            const isMeetingAlarm = isMeetingAlarmItem(alert);
            return (
              <div
                key={alert.id}
                className={`notification-edge-card is-edge-capsule ${isMeetingAlarm ? "is-meeting-alarm" : ""}`}
                role={isMeetingAlarm ? "alert" : "status"}
                onMouseEnter={() => pauseEdgeDismiss(alert.id)}
                onMouseLeave={() => scheduleEdgeDismiss(alert)}
                onFocusCapture={() => pauseEdgeDismiss(alert.id)}
                onBlurCapture={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    scheduleEdgeDismiss(alert);
                  }
                }}
              >
                {alert.actor ? (
                  <UserAvatar
                    user={{ name: alert.actor.name, photoUrl: alert.actor.photoUrl }}
                    className={`notification-edge-avatar ${isMeetingAlarm ? "is-alarm" : ""}`}
                  />
                ) : (
                  <div className={`notification-edge-icon ${isMeetingAlarm ? "is-alarm" : ""}`}>
                    {isMeetingAlarm ? (
                      <AlarmClock size={17} />
                    ) : alert.category === "task" ? (
                      <ClipboardList size={16} />
                    ) : alert.category === "event" ? (
                      <CalendarDays size={16} />
                    ) : (
                      <BellRing size={16} />
                    )}
                  </div>
                )}
                <div className="notification-edge-capsule-body">
                  <div className="notification-edge-headline">
                    {isMeetingAlarm ? (
                      <span className="notification-edge-kicker is-alarm">
                        {alert.metadata?.minutesUntilStart === 0
                          ? "Meeting alarm · Now"
                          : `Meeting alarm · In ${alert.metadata?.minutesUntilStart ?? 5}m`}
                      </span>
                    ) : alert.actor ? (
                      <span className="notification-actor-meta">
                        <span className="notification-actor-name">{alert.actor.name}</span>
                        {alert.actor.employeeId && (
                          <span className="notification-actor-id">{alert.actor.employeeId}</span>
                        )}
                      </span>
                    ) : (
                      <strong className="notification-edge-capsule-title">{alert.title}</strong>
                    )}
                  </div>
                  <p className="notification-edge-subtitle">{edgeAlertSubtitle(alert, isMeetingAlarm)}</p>
                </div>
                <div className="notification-edge-capsule-actions">
                  <button type="button" className="notification-edge-open-pill" onClick={() => void openEdgeNotification(alert)}>
                    {isMeetingAlarm ? "View" : "Open"}
                  </button>
                  <button
                    type="button"
                    className="notification-edge-close"
                    aria-label="Dismiss notification popup"
                    onClick={() => dismissEdgeAlert(alert.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default App;
