import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  Globe,
  KeyRound,
  LayoutGrid,
  Lock,
  Mail,
  MailCheck,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
} from "lucide-react";
import type { NotifyFn, Section, User } from "../../types";
import { api, formatDate } from "../../services/api";
import { sendEmailJsFromBrowser, type EmailJsBrowserRelay } from "../../services/emailjsRelay";
import { Button } from "../../components/ui/Button";
import { CustomDatePicker } from "../../components/ui/CustomDatePicker";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";

export interface SettingsPageProps {
  user?: User;
  notify: NotifyFn;
  onNavigate?: (section: Section) => void;
}

type CeoCategory = "all" | "general" | "holidays" | "mail" | "security";
type LeadCategory = "all" | "preferences" | "schedule" | "security";
type MailProvider = "smtp" | "emailjs";

type AccountPrefs = {
  notifyLateArrivals: boolean;
  notifyLeaveRequests: boolean;
  notifyTaskUpdates: boolean;
  workdayReminder: boolean;
  compactMode: boolean;
  defaultChartPeriod: "daily" | "weekly" | "monthly";
};

type WorkspaceSummary = {
  role: User["role"];
  employeeId: string | null;
  name: string;
  email: string;
  team: string | null;
  teamMemberCount: number;
  branch: string;
  timezone: string;
  scheduledStart: string;
  scheduledEnd: string;
  expectedHours: number | null;
  attendancePolicyConfirmed: boolean;
};

const TIMEZONE_OPTIONS = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST, UTC+05:30)", hint: "India Standard Time" },
  { value: "Asia/Dubai", label: "Asia/Dubai (GST, UTC+04:00)", hint: "Gulf Standard Time" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT, UTC+08:00)", hint: "Singapore Standard Time" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)", hint: "United Kingdom" },
  { value: "America/New_York", label: "America/New_York (EST/EDT)", hint: "US Eastern" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (PST/PDT)", hint: "US Pacific" },
  { value: "UTC", label: "UTC (Coordinated Universal Time)", hint: "Global reference" },
];

function formatHolidayTile(isoDate: string): { month: string; day: string; weekdayYear: string } {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return { month: "DAY", day: isoDate, weekdayYear: "" };
  const utc = new Date(Date.UTC(y, m - 1, d));
  return {
    month: new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(utc).toUpperCase(),
    day: String(d).padStart(2, "0"),
    weekdayYear: new Intl.DateTimeFormat("en-US", { weekday: "short", year: "numeric", timeZone: "UTC" }).format(utc),
  };
}

export function SettingsPage({ user, notify, onNavigate }: SettingsPageProps) {
  const isCeo = !user || user.role === "ceo";

  if (!isCeo) {
    return <TeamLeadSettingsStudio user={user} notify={notify} onNavigate={onNavigate} />;
  }

  return <CeoSettingsStudio notify={notify} />;
}

function SummaryMetricCard({
  label,
  value,
  meta,
  tone,
  icon,
  selected,
  onClick,
}: {
  label: string;
  value: string;
  meta: string;
  tone: "tone-blue" | "tone-green" | "tone-purple" | "tone-amber" | "tone-rose";
  icon: React.ReactNode;
  selected?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`settings-summary-card ${tone} ${selected ? "is-selected" : ""}`}
      onClick={onClick}
    >
      <div className="settings-summary-top">
        <span className="settings-summary-label">{label}</span>
        <span className={`settings-summary-icon ${tone}`} aria-hidden="true">
          {icon}
        </span>
      </div>
      <strong className="settings-summary-value">{value}</strong>
      <p className="settings-summary-meta">
        <i className="settings-summary-dot" aria-hidden="true" />
        <span>{meta}</span>
      </p>
    </button>
  );
}

/**
 * Shared password rotation card available in both CEO and Team Lead settings security views.
 */
function SecurityPasswordCard({ notify }: { notify: NotifyFn }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);

  const hasLength = newPassword.length >= 12;
  const hasUpper = /[A-Z]/.test(newPassword);
  const hasNumber = /[0-9]/.test(newPassword);
  const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);
  const matches = Boolean(newPassword && newPassword === confirmPassword);

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (!matches) {
      notify("New password and confirmation do not match.", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      notify(res.message);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not update password.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel settings-panel settings-card-modern">
      <div className="panel-heading">
        <div>
          <h2>Account Security &amp; Password</h2>
          <p>Update your portal password using strong organizational credentials.</p>
        </div>
        <span className="settings-section-icon tone-rose"><KeyRound size={18} /></span>
      </div>

      <form className="settings-password-form" onSubmit={(e) => void submitPassword(e)}>
        <div className="settings-grid">
          <label className="full-width">
            Current password
            <div className="settings-input-wrap">
              <input
                type={showCurrent ? "text" : "password"}
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
              />
              <button
                type="button"
                className="settings-eye-btn"
                aria-label={showCurrent ? "Hide current password" : "Show current password"}
                onClick={() => setShowCurrent((v) => !v)}
              >
                {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>
          <label>
            New password
            <div className="settings-input-wrap">
              <input
                type={showNew ? "text" : "password"}
                required
                minLength={12}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 12 characters"
              />
              <button
                type="button"
                className="settings-eye-btn"
                aria-label={showNew ? "Hide new password" : "Show new password"}
                onClick={() => setShowNew((v) => !v)}
              >
                {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>
          <label>
            Confirm new password
            <input
              type={showNew ? "text" : "password"}
              required
              minLength={12}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
            />
          </label>
        </div>

        <div className="pw-rules-grid" aria-live="polite">
          <span className={hasLength ? "is-met" : ""}>12+ characters</span>
          <span className={hasUpper ? "is-met" : ""}>Uppercase letter</span>
          <span className={hasNumber ? "is-met" : ""}>Number (0-9)</span>
          <span className={hasSpecial ? "is-met" : ""}>Special character</span>
          <span className={matches ? "is-met" : ""}>Passwords match</span>
        </div>

        <div className="hub-save-actions">
          <Button
            type="submit"
            disabled={busy || !currentPassword || !hasLength || !hasUpper || !hasNumber || !hasSpecial || !matches}
          >
            <ShieldCheck size={15} />
            {busy ? "Updating…" : "Update password"}
          </Button>
        </div>
      </form>
    </section>
  );
}

/**
 * Dedicated, redesigned Settings workspace for the Team Lead Portal.
 */
function TeamLeadSettingsStudio({
  user,
  notify,
  onNavigate,
}: {
  user: User;
  notify: NotifyFn;
  onNavigate?: (section: Section) => void;
}) {
  const [category, setCategory] = useState<LeadCategory>("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [prefs, setPrefs] = useState<AccountPrefs>({
    notifyLateArrivals: true,
    notifyLeaveRequests: true,
    notifyTaskUpdates: true,
    workdayReminder: true,
    compactMode: false,
    defaultChartPeriod: "daily",
  });
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);

  const loadLeadSettings = useCallback(async () => {
    try {
      const result = await api<{ preferences: AccountPrefs; workspace: WorkspaceSummary }>("/api/account/settings");
      setPrefs(result.preferences);
      setWorkspace(result.workspace);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load Team Lead settings.", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadLeadSettings();
  }, [loadLeadSettings]);

  async function savePreferences(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const res = await api<{ message: string; preferences: AccountPrefs }>("/api/account/settings", {
        method: "POST",
        body: JSON.stringify(prefs),
      });
      setPrefs(res.preferences);
      notify(res.message);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save preferences.", "error");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingState />;

  const showSection = (name: Exclude<LeadCategory, "all">) => category === "all" || category === name;

  return (
    <div className="page-content settings-studio-page">
      <PageHeader
        title="Team Lead settings"
        subtitle="Manage team notifications, dashboard preferences, schedule visibility, and password security."
        action={
          onNavigate && (
            <Button type="button" variant="secondary" onClick={() => onNavigate("profile")}>
              Edit personal profile
            </Button>
          )
        }
      />

      <div className="settings-summary-strip">
        <SummaryMetricCard
          label="Assigned Team"
          value={workspace?.team || "No team assigned"}
          meta={`${workspace?.teamMemberCount ?? 0} active member(s)`}
          tone="tone-blue"
          icon={<Users size={18} />}
          selected={category === "schedule"}
          onClick={() => setCategory("schedule")}
        />
        <SummaryMetricCard
          label="Company Shift Window"
          value={`${workspace?.scheduledStart || "10:00"} – ${workspace?.scheduledEnd || "18:00"}`}
          meta={workspace?.expectedHours ? `${workspace.expectedHours}h daily target` : "Target unconfirmed"}
          tone="tone-green"
          icon={<Clock3 size={18} />}
          selected={category === "preferences"}
          onClick={() => setCategory("preferences")}
        />
        <SummaryMetricCard
          label="Branch & Timezone"
          value={workspace?.branch || "Head Office"}
          meta={workspace?.timezone || "Asia/Kolkata"}
          tone="tone-purple"
          icon={<Building2 size={18} />}
          selected={category === "schedule"}
          onClick={() => setCategory("schedule")}
        />
        <SummaryMetricCard
          label="Lead Identity"
          value={user.employeeId || "Team Lead"}
          meta={user.position || "Engineering Lead"}
          tone="tone-amber"
          icon={<Fingerprint size={18} />}
          selected={category === "security"}
          onClick={() => setCategory("security")}
        />
      </div>

      <div className="settings-studio-shell">
        <aside className="settings-rail" aria-label="Team Lead settings categories">
          <span className="settings-rail-caption">SETTINGS MENU</span>
          {[
            { id: "all" as const, label: "All preferences", hint: "Full workspace view", icon: <LayoutGrid size={17} /> },
            { id: "preferences" as const, label: "Alerts & Workspace", hint: "Notifications & charts", icon: <Bell size={17} /> },
            { id: "schedule" as const, label: "Schedule & Team Policy", hint: "Shift & branch hours", icon: <CalendarDays size={17} /> },
            { id: "security" as const, label: "Password & Security", hint: "Credentials & access", icon: <ShieldCheck size={17} /> },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              className={`settings-rail-btn ${category === item.id ? "is-active" : ""}`}
              onClick={() => setCategory(item.id)}
            >
              <span className="settings-rail-icon">{item.icon}</span>
              <span className="settings-rail-copy">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
            </button>
          ))}
        </aside>

        <div className="settings-studio-main">
          {showSection("preferences") && (
            <form className="panel settings-panel settings-card-modern" onSubmit={(e) => void savePreferences(e)}>
              <div className="panel-heading">
                <div>
                  <h2>Notifications &amp; Workspace Preferences</h2>
                  <p>Tailor how your Team Lead portal surfaces team alerts and attendance charts.</p>
                </div>
                <span className="settings-section-icon tone-blue"><SlidersHorizontal size={18} /></span>
              </div>

              <div className="settings-toggle-list">
                <label className="settings-toggle-row">
                  <div>
                    <strong>Late check-in alerts</strong>
                    <small>Highlight when an assigned team member checks in past scheduled shift start.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.notifyLateArrivals}
                    onChange={(e) => setPrefs((p) => ({ ...p, notifyLateArrivals: e.target.checked }))}
                  />
                </label>

                <label className="settings-toggle-row">
                  <div>
                    <strong>Leave request alerts</strong>
                    <small>Receive immediate bell alerts whenever team members submit leave requests.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.notifyLeaveRequests}
                    onChange={(e) => setPrefs((p) => ({ ...p, notifyLeaveRequests: e.target.checked }))}
                  />
                </label>

                <label className="settings-toggle-row">
                  <div>
                    <strong>Task &amp; deliverable submissions</strong>
                    <small>Notify when employees or interns attach work deliverables or complete assigned tasks.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.notifyTaskUpdates}
                    onChange={(e) => setPrefs((p) => ({ ...p, notifyTaskUpdates: e.target.checked }))}
                  />
                </label>

                <label className="settings-toggle-row">
                  <div>
                    <strong>Personal workday reminder</strong>
                    <small>Show daily check-in and pending work-report prompts at start and close of shift.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.workdayReminder}
                    onChange={(e) => setPrefs((p) => ({ ...p, workdayReminder: e.target.checked }))}
                  />
                </label>
              </div>

              <div className="settings-grid" style={{ marginTop: "18px" }}>
                <div className="dir-field">
                  <label id="lead-chart-period-label">Default Avg. Work Hours view</label>
                  <CustomSelect
                    ariaLabelledBy="lead-chart-period-label"
                    searchable={false}
                    value={prefs.defaultChartPeriod}
                    onChange={(next) =>
                      setPrefs((p) => ({
                        ...p,
                        defaultChartPeriod: next as AccountPrefs["defaultChartPeriod"],
                      }))
                    }
                    options={[
                      { value: "daily", label: "Daily breakdown", hint: "Day-by-day shift view" },
                      { value: "weekly", label: "Weekly average", hint: "Monday–Saturday summary" },
                      { value: "monthly", label: "Monthly rollup", hint: "Multi-week trend comparison" },
                    ]}
                  />
                </div>
              </div>

              <div className="settings-card-footer">
                <small>Preferences are saved per Team Lead account across sessions.</small>
                <Button type="submit" disabled={saving}>
                  <CheckCircle2 size={15} />
                  {saving ? "Saving…" : "Save preferences"}
                </Button>
              </div>
            </form>
          )}

          {showSection("schedule") && (
            <section className="panel settings-panel settings-card-modern">
              <div className="panel-heading">
                <div>
                  <h2>Company Shift &amp; Team Scope</h2>
                  <p>Company-wide hours and holidays are governed by the CEO Portal.</p>
                </div>
                <span className="settings-section-icon tone-green"><CalendarDays size={18} /></span>
              </div>

              <div className="settings-readonly-grid">
                <div>
                  <small>Office Branch</small>
                  <strong>{workspace?.branch || "Head Office"}</strong>
                </div>
                <div>
                  <small>Authorized Timezone</small>
                  <strong>{workspace?.timezone || "Asia/Kolkata"}</strong>
                </div>
                <div>
                  <small>Standard Shift</small>
                  <strong>{workspace?.scheduledStart || "10:00"} – {workspace?.scheduledEnd || "18:00"}</strong>
                </div>
                <div>
                  <small>Weekly Off Schedule</small>
                  <strong>Every Sunday &amp; 2nd Saturday</strong>
                </div>
              </div>

              {onNavigate && (
                <div className="hub-save-actions" style={{ marginTop: "16px" }}>
                  <Button type="button" variant="secondary" onClick={() => onNavigate("employees")}>
                    Open My Team
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => onNavigate("team_work")}>
                    Open Team Work
                  </Button>
                  <Button type="button" variant="quiet" onClick={() => onNavigate("leave")}>
                    Review Leave Calendar
                  </Button>
                </div>
              )}
            </section>
          )}

          {showSection("security") && <SecurityPasswordCard notify={notify} />}
        </div>
      </div>
    </div>
  );
}

/**
 * Completely redesigned executive Settings Studio for the CEO Portal.
 */
function CeoSettingsStudio({ notify }: { notify: NotifyFn }) {
  const [category, setCategory] = useState<CeoCategory>("all");
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [activeProvider, setActiveProvider] = useState<MailProvider>("emailjs");
  const [emailModalView, setEmailModalView] = useState<MailProvider>("emailjs");
  const [ceoNotificationConfigured, setCeoNotificationConfigured] = useState(false);
  const [pendingEmails, setPendingEmails] = useState(0);
  const [failedEmails, setFailedEmails] = useState(0);

  const [smtpSource, setSmtpSource] = useState<"env" | "database" | "none">("none");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("587");
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpFrom, setSmtpFrom] = useState("");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [smtpHasPassword, setSmtpHasPassword] = useState(false);
  const [ceoAlertEmail, setCeoAlertEmail] = useState("vijaykumaryenuganti1@gmail.com");

  const [emailjsSource, setEmailjsSource] = useState<"env" | "database" | "none">("none");
  const [emailjsConfigured, setEmailjsConfigured] = useState(false);
  const [emailjsServiceId, setEmailjsServiceId] = useState("");
  const [emailjsTemplateId, setEmailjsTemplateId] = useState("");
  const [emailjsPublicKey, setEmailjsPublicKey] = useState("");
  const [emailjsPrivateKey, setEmailjsPrivateKey] = useState("");
  const [emailjsHasPrivateKey, setEmailjsHasPrivateKey] = useState(false);
  const [emailjsFromName, setEmailjsFromName] = useState("MetaMinds Pvt. Ltd.");
  const [emailjsFromEmail, setEmailjsFromEmail] = useState("vijaykumaryenuganti1@gmail.com");
  const [emailjsLogoUrl, setEmailjsLogoUrl] = useState("");

  const [holidays, setHolidays] = useState<Array<{
    id: number; holidayDate: string; name: string;
    kind?: "government" | "ceo" | "legacy";
    sourceUrl?: string | null; note?: string | null;
  }>>([]);
  const [companyToday, setCompanyToday] = useState("");
  const [holidayEndDate, setHolidayEndDate] = useState("");
  const [holidayNote, setHolidayNote] = useState("");
  const [adjustingHolidayId, setAdjustingHolidayId] = useState<number | null>(null);
  const [adjustedDate, setAdjustedDate] = useState("");
  const [adjustedSource, setAdjustedSource] = useState("");
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayName, setHolidayName] = useState("");
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [emailActionBusy, setEmailActionBusy] = useState(false);
  const [testEmailRecipient, setTestEmailRecipient] = useState("vijaykumaryenuganti1@gmail.com");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [result, calendar] = await Promise.all([
        api<{
          settings: Record<string, string>;
          emailConfigured: boolean;
          mailProvider?: MailProvider;
          ceoNotificationConfigured: boolean;
          pendingEmails: number;
          failedEmails: number;
          smtpConfig?: {
            source: "env" | "database" | "none";
            host: string;
            port: string;
            secure: boolean;
            user: string;
            from: string;
            hasPassword: boolean;
            ceoNotificationEmail: string;
          };
          emailjsConfig?: {
            source: "env" | "database" | "none";
            configured: boolean;
            serviceId: string;
            templateId: string;
            publicKey: string;
            hasPrivateKey: boolean;
            fromName: string;
            fromEmail: string;
            logoUrl?: string;
          };
        }>("/api/settings"),
        api<{
          today: string;
          holidays: Array<{
            id: number; holidayDate: string; name: string;
            kind?: "government" | "ceo" | "legacy";
            sourceUrl?: string | null; note?: string | null;
          }>;
        }>("/api/company-calendar"),
      ]);
      setHolidays(calendar.holidays);
      setCompanyToday(calendar.today);
      setSettings(result.settings);
      setEmailConfigured(result.emailConfigured);
      const resolvedProvider: MailProvider = result.mailProvider === "smtp" && result.emailConfigured ? "smtp" : "emailjs";
      setActiveProvider(resolvedProvider);
      setEmailModalView(resolvedProvider);
      setCeoNotificationConfigured(result.ceoNotificationConfigured);
      setPendingEmails(result.pendingEmails);
      setFailedEmails(result.failedEmails);
      if (result.smtpConfig) {
        setSmtpSource(result.smtpConfig.source);
        setSmtpHost(result.smtpConfig.host);
        setSmtpPort(result.smtpConfig.port || "587");
        setSmtpSecure(result.smtpConfig.secure);
        setSmtpUser(result.smtpConfig.user);
        setSmtpFrom(result.smtpConfig.from);
        setSmtpHasPassword(result.smtpConfig.hasPassword);
        setCeoAlertEmail(result.smtpConfig.ceoNotificationEmail || "vijaykumaryenuganti1@gmail.com");
      }
      if (result.emailjsConfig) {
        setEmailjsSource(result.emailjsConfig.source);
        setEmailjsConfigured(result.emailjsConfig.configured);
        setEmailjsServiceId(result.emailjsConfig.serviceId);
        setEmailjsTemplateId(result.emailjsConfig.templateId);
        setEmailjsPublicKey(result.emailjsConfig.publicKey);
        setEmailjsHasPrivateKey(result.emailjsConfig.hasPrivateKey);
        setEmailjsFromName(result.emailjsConfig.fromName || "MetaMinds Pvt. Ltd.");
        setEmailjsFromEmail(result.emailjsConfig.fromEmail || "vijaykumaryenuganti1@gmail.com");
        setEmailjsLogoUrl(result.emailjsConfig.logoUrl || "");
      }
      setTestEmailRecipient((current) =>
        current.trim()
          ? current
          : result.emailjsConfig?.fromEmail || result.smtpConfig?.ceoNotificationEmail || "vijaykumaryenuganti1@gmail.com",
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load settings.", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  function change(key: string, value: string) {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  const attendancePolicyConfirmed = settings.attendance_policy_confirmed === "true";

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/api/settings", {
        method: "POST",
        body: JSON.stringify({
          timezone: settings.timezone,
          company_branch: settings.company_branch || "Head Office",
          scheduled_start: settings.scheduled_start || "10:00",
          scheduled_end: settings.scheduled_end || "18:00",
          expected_working_minutes: attendancePolicyConfirmed ? settings.expected_working_minutes : "",
          absence_warning_hours: settings.absence_warning_hours,
          attendance_policy_confirmed: attendancePolicyConfirmed ? "true" : "false",
        }),
      });
      notify("Company settings saved.");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save company settings.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function addHoliday() {
    if (!holidayDate || !holidayName.trim()) {
      notify("Enter a company closure date and name.", "error");
      return;
    }
    setHolidayBusy(true);
    try {
      const response = await api<{ count: number }>("/api/company-holidays/declare", {
        method: "POST",
        body: JSON.stringify({
          startDate: holidayDate,
          endDate: holidayEndDate || holidayDate,
          name: holidayName,
          note: holidayNote,
        }),
      });
      setHolidayDate("");
      setHolidayEndDate("");
      setHolidayName("");
      setHolidayNote("");
      notify(`${response.count} company day(s) off declared. Employees have been notified.`);
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not add company holiday.", "error");
    } finally {
      setHolidayBusy(false);
    }
  }

  async function removeHoliday(id: number) {
    setHolidayBusy(true);
    try {
      await api("/api/company-holidays/remove", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      notify("Company holiday removed.");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not remove company holiday.", "error");
    } finally {
      setHolidayBusy(false);
    }
  }

  async function correctHolidayDate() {
    if (!adjustingHolidayId || !adjustedDate) {
      notify("Select the corrected date.", "error");
      return;
    }
    setHolidayBusy(true);
    try {
      await api("/api/company-holidays/reschedule", {
        method: "POST",
        body: JSON.stringify({ id: adjustingHolidayId, date: adjustedDate, sourceUrl: adjustedSource }),
      });
      setAdjustingHolidayId(null);
      setAdjustedDate("");
      setAdjustedSource("");
      notify("Holiday date corrected. Employees have been notified.");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not correct holiday date.", "error");
    } finally { setHolidayBusy(false); }
  }

  function applySmtpPreset(preset: "gmail" | "workspace" | "outlook") {
    if (preset === "gmail") {
      setSmtpHost("smtp.gmail.com");
      setSmtpPort("465");
      setSmtpSecure(true);
      notify("Gmail SSL preset applied. Enter your Gmail address and 16-char Google App Password, then click Save & Verify SMTP.");
    } else if (preset === "workspace") {
      setSmtpHost("smtp.gmail.com");
      setSmtpPort("587");
      setSmtpSecure(false);
      notify("Google Workspace STARTTLS (587) preset applied.");
    } else {
      setSmtpHost("smtp.office365.com");
      setSmtpPort("587");
      setSmtpSecure(false);
      notify("Microsoft 365 / Outlook STARTTLS (587) preset applied.");
    }
    if (!smtpFrom.trim() && smtpUser.trim()) setSmtpFrom(smtpUser.trim());
  }

  async function saveEmailJsSettings() {
    setEmailActionBusy(true);
    try {
      const result = await api<{ message: string }>("/api/settings/email/emailjs", {
        method: "POST",
        body: JSON.stringify({
          serviceId: emailjsServiceId,
          templateId: emailjsTemplateId,
          publicKey: emailjsPublicKey,
          privateKey: emailjsPrivateKey,
          fromName: emailjsFromName,
          fromEmail: emailjsFromEmail,
          logoUrl: emailjsLogoUrl,
        }),
      });
      setEmailjsPrivateKey("");
      notify(result.message);
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save EmailJS configuration.", "error");
    } finally {
      setEmailActionBusy(false);
    }
  }

  async function clearEmailJsSettings() {
    setEmailActionBusy(true);
    try {
      await api("/api/settings/email/emailjs", {
        method: "POST",
        body: JSON.stringify({ clear: true }),
      });
      setEmailjsServiceId("");
      setEmailjsTemplateId("");
      setEmailjsPublicKey("");
      setEmailjsPrivateKey("");
      setEmailjsLogoUrl("");
      notify("EmailJS keys cleared cleanly. Enter new credentials or switch to Official Company SMTP anytime.");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not clear EmailJS settings.", "error");
    } finally {
      setEmailActionBusy(false);
    }
  }

  async function copyUniversalEmailJsTemplate() {
    const templateHtml = "<div style=\"margin:0;padding:0;\">{{{message_html}}}</div>";
    try {
      await navigator.clipboard.writeText(templateHtml);
      notify("Universal EmailJS template HTML copied! Paste it into EmailJS Source Code (<>) view.");
    } catch {
      notify("Clipboard blocked — copy {{{message_html}}} manually from the template box.", "error");
    }
  }

  async function switchMailProvider(provider: MailProvider) {
    setEmailActionBusy(true);
    try {
      const res = await api<{ message: string }>("/api/settings/email/provider", {
        method: "POST",
        body: JSON.stringify({ provider }),
      });
      notify(res.message);
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not switch active email provider.", "error");
    } finally {
      setEmailActionBusy(false);
    }
  }

  async function saveSmtpSettings() {
    setEmailActionBusy(true);
    try {
      const result = await api<{ message: string }>("/api/settings/email/config", {
        method: "POST",
        body: JSON.stringify({
          host: smtpHost,
          port: smtpPort,
          secure: smtpSecure,
          user: smtpUser,
          from: smtpFrom || smtpUser,
          password: smtpPassword,
          ceoNotificationEmail: ceoAlertEmail,
        }),
      });
      setSmtpPassword("");
      notify(result.message);
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save SMTP settings.", "error");
    } finally {
      setEmailActionBusy(false);
    }
  }

  async function sendTestEmail() {
    setEmailActionBusy(true);
    try {
      const result = await api<{
        ok: boolean;
        recipient?: string;
        message: string;
        browserRelay?: EmailJsBrowserRelay;
      }>("/api/settings/email/test", {
        method: "POST",
        body: JSON.stringify(testEmailRecipient.trim() ? { recipient: testEmailRecipient.trim() } : {}),
      });
      if (!result.ok && result.browserRelay) {
        await sendEmailJsFromBrowser(result.browserRelay);
        notify(`EmailJS test delivered from browser to ${result.recipient || "recipient"}!`);
      } else {
        notify(result.message);
      }
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Test email failed.", "error");
    } finally {
      setEmailActionBusy(false);
    }
  }

  async function retryFailedEmails() {
    setEmailActionBusy(true);
    try {
      const result = await api<{ queued: number; pendingEmails: number; failedEmails: number }>("/api/settings/email/retry", {
        method: "POST",
        body: JSON.stringify({}),
      });
      notify(
        result.failedEmails === 0
          ? `Retried ${result.queued} queued email(s) successfully.`
          : `Retried ${result.queued} email(s); ${result.pendingEmails} pending, ${result.failedEmails} failed.`,
      );
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not retry queued emails.", "error");
    } finally {
      setEmailActionBusy(false);
    }
  }

  const upcomingHolidays = holidays.filter((item) => !companyToday || item.holidayDate >= companyToday);
  const showSection = (name: Exclude<CeoCategory, "all">) => category === "all" || category === name;

  if (loading) return <LoadingState />;

  const providerLabel = !emailConfigured
    ? "Setup required"
    : activeProvider === "emailjs"
    ? "EmailJS Active"
    : "Official SMTP Active";

  return (
    <div className="page-content settings-studio-page">
      <PageHeader
        title="Executive Company Settings"
        subtitle="Control attendance policy, office branch, holidays, EmailJS/SMTP mail delivery, and account security."
      />

      <div className="settings-summary-strip">
        <SummaryMetricCard
          label="Attendance Policy"
          value={attendancePolicyConfirmed ? "Confirmed" : "Needs confirmation"}
          meta={`${settings.scheduled_start || "10:00"} – ${settings.scheduled_end || "18:00"} shift`}
          tone={attendancePolicyConfirmed ? "tone-green" : "tone-amber"}
          icon={<Clock3 size={18} />}
          selected={category === "general"}
          onClick={() => setCategory("general")}
        />
        <SummaryMetricCard
          label="Mail Delivery Engine"
          value={providerLabel}
          meta={
            !emailConfigured && emailjsFromEmail
              ? `${emailjsFromEmail} · Add EmailJS keys`
              : `${pendingEmails} queued · ${failedEmails} failed`
          }
          tone={emailConfigured ? "tone-blue" : "tone-rose"}
          icon={<MailCheck size={18} />}
          selected={category === "mail"}
          onClick={() => setCategory("mail")}
        />
        <SummaryMetricCard
          label="Office Branch"
          value={settings.company_branch || "Head Office"}
          meta={settings.timezone || "Asia/Kolkata"}
          tone="tone-purple"
          icon={<Building2 size={18} />}
          selected={category === "general"}
          onClick={() => setCategory("general")}
        />
        <SummaryMetricCard
          label="Upcoming Holidays"
          value={`${upcomingHolidays.length} scheduled`}
          meta={ceoNotificationConfigured ? "CEO alerts enabled" : "CEO alert email optional"}
          tone="tone-amber"
          icon={<CalendarDays size={18} />}
          selected={category === "holidays"}
          onClick={() => setCategory("holidays")}
        />
      </div>

      <div className="settings-studio-shell">
        <aside className="settings-rail" aria-label="CEO settings sections">
          <span className="settings-rail-caption">SETTINGS WORKSPACE</span>
          {[
            { id: "all" as const, label: "All settings", hint: "Overview of all controls", icon: <LayoutGrid size={17} /> },
            { id: "general" as const, label: "Branch & Attendance", hint: "Shift hours & timezone", icon: <Clock3 size={17} /> },
            { id: "holidays" as const, label: "Company Holidays", hint: `${upcomingHolidays.length} upcoming closure(s)`, icon: <CalendarDays size={17} /> },
            { id: "mail" as const, label: "Mail Delivery", hint: "EmailJS, SMTP & Demo", icon: <Mail size={17} /> },
            { id: "security" as const, label: "Identity & Security", hint: "Employee IDs & password", icon: <ShieldCheck size={17} /> },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              className={`settings-rail-btn ${category === item.id ? "is-active" : ""}`}
              onClick={() => setCategory(item.id)}
            >
              <span className="settings-rail-icon">{item.icon}</span>
              <span className="settings-rail-copy">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
            </button>
          ))}
        </aside>

        <div className="settings-studio-main">
          {showSection("general") && (
            <form className="panel settings-panel settings-card-modern" onSubmit={(e) => void save(e)}>
              <div className="panel-heading">
                <div>
                  <h2>Branch &amp; Attendance Policy</h2>
                  <p>Attendance calculates progress using server timestamps and your authorized company timezone.</p>
                </div>
                <span className="settings-section-icon tone-blue"><Globe size={18} /></span>
              </div>

              {!attendancePolicyConfirmed ? (
                <div className="notice notice-warning">
                  <ShieldCheck size={17} />
                  <span>
                    Schedule policy is not confirmed. Automatic absence reminders and completion percentages stay
                    disabled until confirmed below.
                  </span>
                </div>
              ) : (
                <div className="notice notice-info">
                  <ShieldCheck size={17} />
                  <span>
                    Attendance policy confirmed. Automated reminders use the configured shift schedule and holiday calendar.
                  </span>
                </div>
              )}

              <div className="settings-grid">
                <label>
                  Branch / Office location
                  <input
                    maxLength={80}
                    value={settings.company_branch || "Head Office"}
                    onChange={(event) => change("company_branch", event.target.value)}
                    placeholder="e.g. Hyderabad HQ"
                  />
                  <small>Displayed in workspace headers across active sessions.</small>
                </label>

                <div className="dir-field">
                  <label id="ceo-timezone-label">Company timezone</label>
                  <CustomSelect
                    ariaLabelledBy="ceo-timezone-label"
                    searchable
                    searchPlaceholder="Search IANA timezone..."
                    value={settings.timezone || "Asia/Kolkata"}
                    onChange={(val) => change("timezone", val)}
                    options={
                      TIMEZONE_OPTIONS.some((o) => o.value === settings.timezone)
                        ? TIMEZONE_OPTIONS
                        : [
                            ...(settings.timezone
                              ? [{ value: settings.timezone, label: settings.timezone, hint: "Configured timezone" }]
                              : []),
                            ...TIMEZONE_OPTIONS,
                          ]
                    }
                  />
                  <small className="field-subhint">Authorized IANA zone used for day boundaries &amp; shift start.</small>
                </div>

                <label>
                  Scheduled start
                  <input
                    required={attendancePolicyConfirmed}
                    type="time"
                    value={attendancePolicyConfirmed ? settings.scheduled_start || "" : ""}
                    onChange={(event) => change("scheduled_start", event.target.value)}
                  />
                </label>
                <label>
                  Scheduled end
                  <input
                    required={attendancePolicyConfirmed}
                    type="time"
                    value={attendancePolicyConfirmed ? settings.scheduled_end || "" : ""}
                    onChange={(event) => change("scheduled_end", event.target.value)}
                  />
                </label>
                <label>
                  Expected workday hours
                  <input
                    required={attendancePolicyConfirmed}
                    type="number"
                    min="0.25"
                    max="24"
                    step="0.25"
                    value={
                      attendancePolicyConfirmed && settings.expected_working_minutes
                        ? Number(settings.expected_working_minutes) / 60
                        : ""
                    }
                    onChange={(event) =>
                      change(
                        "expected_working_minutes",
                        event.target.value ? String(Math.round(Number(event.target.value) * 60)) : "",
                      )
                    }
                    placeholder="Set approved hours"
                  />
                  <small>Company-approved shift target duration.</small>
                </label>
                <label>
                  Manager review threshold (hours)
                  <input
                    required
                    type="number"
                    min="1"
                    max="24"
                    value={settings.absence_warning_hours || "3"}
                    onChange={(event) => change("absence_warning_hours", event.target.value)}
                  />
                  <small>Flags unresolved absence exceptions after this threshold.</small>
                </label>
                <label className="full-width consent-row">
                  <input
                    type="checkbox"
                    checked={attendancePolicyConfirmed}
                    onChange={(event) => {
                      const confirmed = event.target.checked;
                      setSettings((current) => ({
                        ...current,
                        attendance_policy_confirmed: confirmed ? "true" : "false",
                        ...(!confirmed ? { expected_working_minutes: "" } : {}),
                      }));
                    }}
                  />
                  <span>
                    I confirm these working hours and attendance rules are approved company policy.
                  </span>
                </label>
              </div>

              <div className="settings-card-footer">
                <small>Saved changes apply immediately across all portals.</small>
                <Button disabled={busy}>
                  <CheckCircle2 size={15} />
                  {busy ? "Saving…" : "Save attendance policy"}
                </Button>
              </div>
            </form>
          )}

          {showSection("holidays") && (
            <section className="panel settings-panel settings-card-modern ceo-holiday-manager" aria-label="CEO company holidays">
              <div className="panel-heading">
                <div>
                  <h2>Company holidays &amp; CEO-declared days off</h2>
                  <p>Declare single-day or multi-day office closures and maintain verified holiday schedules.</p>
                </div>
                <div className="holiday-header-right">
                  <span className="count-chip">{upcomingHolidays.length} upcoming</span>
                  <span className="settings-section-icon tone-amber"><CalendarDays size={18} /></span>
                </div>
              </div>

              <div className="holiday-composer-box">
                <div className="holiday-composer-head">
                  <strong>Declare a holiday or company closure</strong>
                  <small>Immediately blocks check-in and adjusts team leave schedules across the portal.</small>
                </div>
                <div className="settings-grid">
                  <div className="dir-field">
                    <label>First day off</label>
                    <CustomDatePicker
                      value={holidayDate}
                      onChange={(d) => {
                        setHolidayDate(d);
                        setHolidayEndDate("");
                      }}
                      minDate={companyToday || undefined}
                      todayDate={companyToday || undefined}
                      placeholder="Select start date"
                      ariaLabel="First day off"
                    />
                  </div>
                  <div className="dir-field">
                    <label>Last day off (optional)</label>
                    <CustomDatePicker
                      value={holidayEndDate}
                      onChange={setHolidayEndDate}
                      minDate={holidayDate || companyToday || undefined}
                      todayDate={companyToday || undefined}
                      placeholder="Single day if blank"
                      ariaLabel="Last day off"
                    />
                  </div>
                  <label>
                    Name / occasion
                    <input
                      maxLength={120}
                      value={holidayName}
                      onChange={(event) => setHolidayName(event.target.value)}
                      placeholder="e.g. Company special holiday, festival"
                    />
                  </label>
                  <label>
                    Reason or details (optional)
                    <input
                      maxLength={500}
                      value={holidayNote}
                      onChange={(event) => setHolidayNote(event.target.value)}
                      placeholder="e.g. Company annual celebration"
                    />
                  </label>
                </div>
                <div className="holiday-composer-footer">
                  <small>Leave Last day off blank for a single-day closure (max 31 consecutive days).</small>
                  <Button
                    type="button"
                    disabled={holidayBusy || !holidayDate || !holidayName.trim()}
                    onClick={() => void addHoliday()}
                  >
                    <Plus size={15} />
                    {holidayBusy ? "Saving…" : "Declare company day off"}
                  </Button>
                </div>
              </div>

              {upcomingHolidays.length ? (
                <div className="holiday-schedule-list">
                  <div className="holiday-schedule-bar">
                    <span>Scheduled dates</span>
                    <span>Classification &amp; actions</span>
                  </div>
                  {upcomingHolidays.map((holiday) => {
                    const tile = formatHolidayTile(holiday.holidayDate);
                    const isGov = holiday.kind === "government";
                    const isCeo = holiday.kind === "ceo";
                    const isTodayLocked = holiday.holidayDate <= companyToday;
                    const isAdjusting = adjustingHolidayId === holiday.id;
                    return (
                      <div key={holiday.id} className={`holiday-row-card ${isAdjusting ? "is-editing" : ""}`}>
                        <div className="holiday-row-main-wrap">
                          <div className={`holiday-date-tile ${isCeo ? "is-ceo" : isGov ? "is-gov" : "is-cfg"}`}>
                            <span>{tile.month}</span>
                            <strong>{tile.day}</strong>
                          </div>

                          <div className="holiday-row-copy">
                            <div className="holiday-row-title-line">
                              <h3>{holiday.name}</h3>
                              <span className={`holiday-kind-pill ${isCeo ? "is-ceo" : isGov ? "is-gov" : "is-cfg"}`}>
                                {isGov ? "Government" : isCeo ? "CEO-declared" : "Configured"}
                              </span>
                            </div>
                            <div className="holiday-row-meta">
                              <span>{formatDate(holiday.holidayDate)} · {tile.weekdayYear}</span>
                              {holiday.note && <span className="holiday-note-sep">· {holiday.note}</span>}
                              {holiday.sourceUrl && (
                                <a
                                  className="holiday-source-pill"
                                  href={holiday.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Official source <ExternalLink size={11} />
                                </a>
                              )}
                            </div>
                          </div>

                          <div className="holiday-row-actions">
                            {!isTodayLocked ? (
                              <>
                                <button
                                  type="button"
                                  className="holiday-act-btn"
                                  disabled={holidayBusy}
                                  onClick={() => {
                                    setAdjustingHolidayId(isAdjusting ? null : holiday.id);
                                    setAdjustedDate(holiday.holidayDate);
                                    setAdjustedSource("");
                                  }}
                                >
                                  <CalendarClock size={14} />
                                  {isAdjusting ? "Close" : "Correct date"}
                                </button>
                                {!isGov && (
                                  <button
                                    type="button"
                                    className="holiday-act-btn is-danger"
                                    disabled={holidayBusy}
                                    onClick={() => void removeHoliday(holiday.id)}
                                  >
                                    <Trash2 size={14} />
                                    Remove
                                  </button>
                                )}
                              </>
                            ) : (
                              <span className="holiday-locked-pill">
                                <Lock size={12} /> Today — locked
                              </span>
                            )}
                          </div>
                        </div>

                        {isAdjusting && (
                          <div className="holiday-inline-reschedule" role="group" aria-label="Correct future holiday date">
                            <div className="dir-field">
                              <label>Corrected date</label>
                              <CustomDatePicker
                                value={adjustedDate}
                                onChange={setAdjustedDate}
                                minDate={companyToday || undefined}
                                todayDate={companyToday || undefined}
                              />
                            </div>
                            <label className="holiday-inline-url">
                              <span>Updated official notice URL</span>
                              <input
                                type="url"
                                maxLength={500}
                                placeholder="https://…"
                                value={adjustedSource}
                                onChange={(event) => setAdjustedSource(event.target.value)}
                              />
                            </label>
                            <div className="holiday-inline-btns">
                              <Button type="button" disabled={holidayBusy || !adjustedDate} onClick={() => void correctHolidayDate()}>
                                Save date
                              </Button>
                              <Button type="button" variant="secondary" onClick={() => setAdjustingHolidayId(null)}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  title="No upcoming holidays configured"
                  detail="Declare a company day off or verify the annual holiday calendar."
                  icon={<CalendarDays size={22} />}
                />
              )}
            </section>
          )}

          {showSection("mail") && (
            <section className="panel settings-panel settings-card-modern">
              <div className="panel-heading">
                <div>
                  <h2>Mail Delivery Studio (EmailJS &amp; Official Company SMTP)</h2>
                  <p>
                    Send live invitations, OTP verifications, and notifications using EmailJS with your official email
                    or Official Company SMTP anytime.
                  </p>
                </div>
                <span className="settings-section-icon tone-purple"><Mail size={18} /></span>
              </div>

              <div className="mail-provider-selector" role="tablist" aria-label="Select mail delivery mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={emailModalView === "emailjs"}
                  className={`mail-provider-tab ${emailModalView === "emailjs" ? "is-selected" : ""}`}
                  onClick={() => setEmailModalView("emailjs")}
                >
                  <div className="mail-provider-tab-head">
                    <strong>EmailJS API</strong>
                    {activeProvider === "emailjs" && emailjsConfigured && <span className="mail-active-pill">Active</span>}
                  </div>
                  <small>Sends live emails over HTTPS port 443 using your official email — bypasses local SMTP blocks.</small>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={emailModalView === "smtp"}
                  className={`mail-provider-tab ${emailModalView === "smtp" ? "is-selected" : ""}`}
                  onClick={() => setEmailModalView("smtp")}
                >
                  <div className="mail-provider-tab-head">
                    <strong>Official Company SMTP</strong>
                    {activeProvider === "smtp" && emailConfigured && <span className="mail-active-pill">Active</span>}
                  </div>
                  <small>Gmail / Google Workspace / Outlook / custom company domain mail server.</small>
                </button>
              </div>

              {emailModalView === "emailjs" && (
                <div className="mail-config-surface">
                  <div className="smtp-setup-head">
                    <div>
                      <strong>EmailJS Cloud Delivery Setup</strong>
                      <small>
                        {emailjsSource === "env"
                          ? "Loaded from server .env EMAILJS_* variables."
                          : "Enter your EmailJS Service ID, Template ID, and Public Key to deliver invites & notifications immediately."}
                      </small>
                    </div>
                    {emailjsConfigured && activeProvider !== "emailjs" && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={emailActionBusy}
                        onClick={() => void switchMailProvider("emailjs")}
                      >
                        Activate EmailJS
                      </Button>
                    )}
                  </div>

                  <div className="settings-grid">
                    <label>
                      EmailJS Service ID
                      <input
                        value={emailjsServiceId}
                        disabled={emailjsSource === "env"}
                        onChange={(e) => setEmailjsServiceId(e.target.value)}
                        placeholder="e.g. service_xxxxxxx"
                      />
                    </label>
                    <label>
                      EmailJS Template ID
                      <input
                        value={emailjsTemplateId}
                        disabled={emailjsSource === "env"}
                        onChange={(e) => setEmailjsTemplateId(e.target.value)}
                        placeholder="e.g. template_xxxxxxx"
                      />
                    </label>
                    <label>
                      EmailJS Public Key
                      <input
                        value={emailjsPublicKey}
                        disabled={emailjsSource === "env"}
                        onChange={(e) => setEmailjsPublicKey(e.target.value)}
                        placeholder="e.g. your_public_key"
                      />
                    </label>
                    <label>
                      Private Key / Access Token (recommended)
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={emailjsPrivateKey}
                        disabled={emailjsSource === "env"}
                        onChange={(e) => setEmailjsPrivateKey(e.target.value)}
                        placeholder={emailjsHasPrivateKey ? "•••••••••••• (saved — leave blank to keep)" : "Required for background OTP & approval emails"}
                      />
                    </label>
                    <label>
                      Sender display name
                      <input
                        value={emailjsFromName}
                        disabled={emailjsSource === "env"}
                        onChange={(e) => setEmailjsFromName(e.target.value)}
                        placeholder="MetaMinds Pvt. Ltd."
                      />
                    </label>
                    <label>
                      Official sender / Reply-To email
                      <input
                        type="email"
                        value={emailjsFromEmail}
                        disabled={emailjsSource === "env"}
                        onChange={(e) => setEmailjsFromEmail(e.target.value)}
                        placeholder="vijaykumaryenuganti1@gmail.com"
                      />
                    </label>
                    <label className="full-span">
                      Company Logo Public URL (HTTPS, optional for Gmail + EmailJS)
                      <input
                        type="url"
                        value={emailjsLogoUrl}
                        disabled={emailjsSource === "env"}
                        onChange={(e) => setEmailjsLogoUrl(e.target.value)}
                        placeholder="https://your-domain.com/Company_Logo.png (optional — auto-embedded via CID on Official SMTP)"
                      />
                    </label>
                  </div>

                  <div className="emailjs-blueprint-card">
                    <div className="emailjs-blueprint-head">
                      <div>
                        <strong>1 Universal EmailJS Template Setup (Switchable to Company Mail Anytime)</strong>
                        <small>
                          {!emailjsConfigured && emailjsFromEmail
                            ? `Pre-configured for ${emailjsFromEmail} now. Replace Official sender email or switch to Official Company SMTP whenever your company mailbox is ready.`
                            : "One EmailJS template handles invites, OTP codes, approvals, password resets, and test emails automatically."}
                        </small>
                      </div>
                      <Button type="button" variant="quiet" onClick={() => void copyUniversalEmailJsTemplate()}>
                        <Copy size={14} /> Copy Template HTML
                      </Button>
                    </div>
                    <div className="emailjs-blueprint-fields">
                      <span><strong>To Email:</strong> <code>{"{{to_email}}"}</code></span>
                      <span><strong>From Name:</strong> <code>{"{{from_name}}"}</code></span>
                      <span><strong>Reply To:</strong> <code>{"{{reply_to}}"}</code></span>
                      <span><strong>Subject:</strong> <code>{"{{subject}}"}</code></span>
                      <span className="full-span"><strong>Content (Source Code &lt;&gt;):</strong> <code>{"<div style=\"margin:0;padding:0;\">{{{message_html}}}</div>"}</code></span>
                    </div>
                  </div>

                  {emailjsSource !== "env" && (
                    <div className="hub-save-actions" style={{ marginTop: "14px" }}>
                      <Button
                        type="button"
                        disabled={
                          emailActionBusy ||
                          !emailjsServiceId.trim() ||
                          !emailjsTemplateId.trim() ||
                          !emailjsPublicKey.trim()
                        }
                        onClick={() => void saveEmailJsSettings()}
                      >
                        {emailActionBusy ? "Saving EmailJS…" : "Save & Activate EmailJS"}
                      </Button>
                      {emailjsConfigured && (
                        <Button
                          type="button"
                          variant="quiet"
                          disabled={emailActionBusy}
                          onClick={() => void clearEmailJsSettings()}
                        >
                          Switch / Clear EmailJS Keys
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {emailModalView === "smtp" && (
                <div className="smtp-setup-card">
                  <div className="smtp-setup-head">
                    <div>
                      <strong>Official Company SMTP Server</strong>
                      <small>
                        {smtpSource === "env"
                          ? "Loaded from server .env SMTP_* variables."
                          : smtpSource === "database"
                          ? "Encrypted in company settings · Auto-retries companion TLS port (465 ↔ 587) if blocked."
                          : "Configure Gmail, Google Workspace, Outlook, or custom domain SMTP for company email delivery."}
                      </small>
                    </div>
                    <div className="hub-save-actions">
                      <Button type="button" variant="quiet" disabled={smtpSource === "env"} onClick={() => applySmtpPreset("gmail")}>
                        Gmail (465 SSL)
                      </Button>
                      <Button type="button" variant="quiet" disabled={smtpSource === "env"} onClick={() => applySmtpPreset("workspace")}>
                        Workspace (587)
                      </Button>
                      <Button type="button" variant="quiet" disabled={smtpSource === "env"} onClick={() => applySmtpPreset("outlook")}>
                        Outlook (587)
                      </Button>
                      {smtpHost && smtpFrom && activeProvider !== "smtp" && (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={emailActionBusy}
                          onClick={() => void switchMailProvider("smtp")}
                        >
                          Activate SMTP
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="settings-grid">
                    <label>
                      SMTP host
                      <input
                        value={smtpHost}
                        disabled={smtpSource === "env"}
                        onChange={(event) => setSmtpHost(event.target.value)}
                        placeholder="smtp.gmail.com"
                      />
                    </label>
                    <label>
                      SMTP port
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={smtpPort}
                        disabled={smtpSource === "env"}
                        onChange={(event) => setSmtpPort(event.target.value)}
                        placeholder="465"
                      />
                    </label>
                    <label>
                      SMTP username / email
                      <input
                        type="email"
                        value={smtpUser}
                        disabled={smtpSource === "env"}
                        onChange={(event) => {
                          const next = event.target.value;
                          setSmtpUser(next);
                          if (!smtpFrom || smtpFrom === smtpUser) setSmtpFrom(next);
                        }}
                        placeholder="notifications@yourcompany.com"
                      />
                    </label>
                    <label>
                      SMTP App Password / Password
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={smtpPassword}
                        disabled={smtpSource === "env"}
                        onChange={(event) => setSmtpPassword(event.target.value)}
                        placeholder={smtpHasPassword ? "•••••••••••• (saved — leave blank to keep)" : "16-char Google App Password"}
                      />
                    </label>
                    <label>
                      From email address
                      <input
                        type="email"
                        value={smtpFrom}
                        disabled={smtpSource === "env"}
                        onChange={(event) => setSmtpFrom(event.target.value)}
                        placeholder="notifications@yourcompany.com"
                      />
                    </label>
                    <label>
                      CEO alert email (optional)
                      <input
                        type="email"
                        value={ceoAlertEmail}
                        disabled={smtpSource === "env"}
                        onChange={(event) => setCeoAlertEmail(event.target.value)}
                        placeholder="ceo@yourcompany.com"
                      />
                    </label>
                    <label className="full-width consent-row">
                      <input
                        type="checkbox"
                        checked={smtpSecure}
                        disabled={smtpSource === "env"}
                        onChange={(event) => setSmtpSecure(event.target.checked)}
                      />
                      <span>Use implicit SSL/TLS (port 465 SSL; port 587 STARTTLS auto-aligns securely).</span>
                    </label>
                  </div>
                  {smtpSource !== "env" && (
                    <div className="hub-save-actions" style={{ marginTop: "12px" }}>
                      <Button
                        type="button"
                        disabled={emailActionBusy || !smtpHost.trim() || !(smtpFrom.trim() || smtpUser.trim())}
                        onClick={() => void saveSmtpSettings()}
                      >
                        {emailActionBusy ? "Verifying SMTP…" : "Save & Verify Official SMTP"}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <div className="settings-test-bar">
                <label>
                  Test live mail delivery
                  <input
                    type="email"
                    maxLength={254}
                    value={testEmailRecipient}
                    onChange={(event) => setTestEmailRecipient(event.target.value)}
                    placeholder="vijaykumaryenuganti1@gmail.com"
                  />
                </label>
                <div className="hub-save-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!emailConfigured || emailActionBusy}
                    onClick={() => void sendTestEmail()}
                  >
                    <Send size={14} />
                    {emailActionBusy ? "Sending…" : "Send test email"}
                  </Button>
                  {failedEmails > 0 && (
                    <Button
                      type="button"
                      variant="quiet"
                      disabled={!emailConfigured || emailActionBusy}
                      onClick={() => void retryFailedEmails()}
                    >
                      <RefreshCw size={14} />
                      Retry {failedEmails} failed
                    </Button>
                  )}
                </div>
              </div>
            </section>
          )}

          {showSection("security") && (
            <div className="settings-security-stack">
              <section className="panel settings-panel settings-card-modern">
                <div className="panel-heading">
                  <div>
                    <h2>Employee ID Standard</h2>
                    <p>Used as suggested convention; CEOs can assign exact custom IDs on candidate approval.</p>
                  </div>
                  <span className="settings-section-icon tone-blue"><Fingerprint size={18} /></span>
                </div>
                <div className="format-preview">
                  <small>Recommended company code pattern</small>
                  <strong>MM-YYYY-NNNN</strong>
                  <small>Example: MM-2026-0001 (Unique per active employee or custom manual entry)</small>
                </div>
              </section>
              <SecurityPasswordCard notify={notify} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
