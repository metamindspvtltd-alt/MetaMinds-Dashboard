import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  CalendarCheck2,
  CalendarPlus,
  LogOut,
  MailWarning,
  Menu,
  Plus,
  Settings,
  UserRound,
} from "lucide-react";
import type { Dashboard, Section, User } from "../../types";
import { api } from "../../services/api";
import { InviteCandidateModal } from "../../features/applications/InviteCandidateModal";
import type { NotifyFn } from "../../types";
import { UserAvatar } from "../ui/UserAvatar";

export interface TopbarProps {
  user: User;
  title: string;
  unreadCount?: number;
  emailConfigured?: boolean | null;
  notify?: NotifyFn;
  onMenu: () => void;
  onNotifications: () => void;
  onMessages?: () => void;
  onNavigate: (section: Section) => void;
  onAccount: () => void;
  onLogout: () => void;
}

type ActiveStackPerson = NonNullable<Dashboard["activePeople"]>[number];

type ShiftStatusKind = "working" | "on_break" | "completed" | "off_day" | "idle";

function portalMeta(role: User["role"]) {
  if (role === "ceo") return { label: "Executive Portal", tone: "tone-ceo", title: "Chief Executive Officer" };
  if (role === "hr") return { label: "HR Portal", tone: "tone-hr", title: "Human Resources" };
  if (role === "team_lead") return { label: "Team Lead Portal", tone: "tone-lead", title: "Team Lead" };
  return { label: "Employee Portal", tone: "tone-emp", title: "Employee" };
}

function formattedDisplayName(user: User): string {
  if (user.role === "ceo" && user.name.toLowerCase() === "ceo") return "CEO";
  return user.name;
}

export function Topbar({
  user,
  title,
  unreadCount = 0,
  emailConfigured,
  notify,
  onMenu,
  onNotifications,
  onNavigate,
  onAccount,
  onLogout,
}: TopbarProps) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [peopleList, setPeopleList] = useState<ActiveStackPerson[]>([]);
  const [pendingLeaves, setPendingLeaves] = useState(0);
  const [employeeShift, setEmployeeShift] = useState<{ kind: ShiftStatusKind; label: string }>({
    kind: "idle",
    label: "Not Checked In",
  });
  const profileRef = useRef<HTMLDivElement>(null);

  const portal = portalMeta(user.role);
  const displayName = formattedDisplayName(user);
  const branchLabel = user.branch || "Head Office";

  const loadTopbarContext = useCallback(() => {
    api<Dashboard>("/api/dashboard")
      .then((dash) => {
        if (user.role !== "employee") {
          const activeOnly = (dash.activePeople ?? []).filter((person) => {
            if (person.status !== "active" || person.todayCheckOut) return false;
            if (user.role === "team_lead") {
              if (person.email && user.email && person.email.toLowerCase() === user.email.toLowerCase()) return false;
              if (person.employeeId && user.employeeId && person.employeeId === user.employeeId) return false;
            }
            return true;
          });
          setPeopleList(activeOnly);
        }

        if (user.role === "team_lead") {
          setPendingLeaves(dash.pendingLeaves ?? 0);
          return;
        }

        if (user.role === "employee") {
          const att = dash.attendance && !Array.isArray(dash.attendance) ? dash.attendance : null;
          if (att?.checkOut) {
            setEmployeeShift({ kind: "completed", label: "Workday Completed" });
          } else if (att?.status === "on_break") {
            setEmployeeShift({ kind: "on_break", label: "On Break" });
          } else if (att?.checkIn) {
            setEmployeeShift({ kind: "working", label: "Checked In" });
          } else if (dash.attendanceDayPolicy && !dash.attendanceDayPolicy.isWorkingDay) {
            setEmployeeShift({
              kind: "off_day",
              label: dash.attendanceDayPolicy.reason === "company_holiday" ? "Holiday" : "Weekly Off",
            });
          } else {
            setEmployeeShift({ kind: "idle", label: "Ready to Check In" });
          }
        }
      })
      .catch(() => {});
  }, [user.role, user.email, user.employeeId]);

  useEffect(() => {
    loadTopbarContext();
    const handleSync = () => loadTopbarContext();
    window.addEventListener("metaminds:dashboard-updated", handleSync);
    window.addEventListener("metaminds:refresh-notifications", handleSync);
    return () => {
      window.removeEventListener("metaminds:dashboard-updated", handleSync);
      window.removeEventListener("metaminds:refresh-notifications", handleSync);
    };
  }, [user.id, user.role, loadTopbarContext]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const previewPeople = peopleList.slice(0, 3);
  const overflowPeopleCount = Math.max(0, peopleList.length - 3);

  function renderActiveAvatarStack(scopeLabel: string) {
    if (previewPeople.length === 0) return null;
    const summaryText = `${peopleList.length} ${scopeLabel} active now`;
    return (
      <button
        type="button"
        className="topbar-avatar-stack"
        onClick={() => onNavigate("employees")}
        title={summaryText}
        aria-label={summaryText}
      >
        {previewPeople.map((person, index) => (
          <span
            className="topbar-stack-ring"
            key={person.id}
            style={{ zIndex: previewPeople.length - index + 1 }}
            title={`${person.name} · Active now`}
          >
            <UserAvatar
              user={{ name: person.name, photoUrl: person.photoUrl }}
              className="topbar-stack-avatar"
            />
            <span className="topbar-stack-active-dot" aria-hidden="true" />
          </span>
        ))}
        {overflowPeopleCount > 0 && (
          <span className="topbar-stack-more" style={{ zIndex: 1 }}>
            {overflowPeopleCount}+
          </span>
        )}
      </button>
    );
  }

  return (
    <header className="topbar topbar-minimal">
      <div className="topbar-left">
        <button className="icon-button menu-toggle" onClick={onMenu} aria-label="Open navigation">
          <Menu size={19} />
        </button>
        <span className="topbar-title">{title}</span>
      </div>

      <div className="topbar-actions">
        {(user.role === "ceo" || user.role === "hr") && (
          <div className="topbar-admin-cluster" aria-label="People quick actions">
            {renderActiveAvatarStack("staff")}
            <button
              type="button"
              className="topbar-pill-action"
              onClick={() => {
                if (user.role === "ceo") setInviteModalOpen(true);
                else onNavigate("team_work");
              }}
            >
              <Plus size={15} />
              <span>{user.role === "ceo" ? "Add Employee" : "Assign Work"}</span>
            </button>
          </div>
        )}

        {user.role === "team_lead" && (
          <div className="topbar-admin-cluster" aria-label="Team Lead quick actions">
            {renderActiveAvatarStack("team members")}
            <button
              type="button"
              className="topbar-pill-action"
              onClick={() => onNavigate("team_work")}
            >
              <Plus size={15} />
              <span>Assign Task</span>
            </button>
            <button
              type="button"
              className="topbar-pill-action is-subtle"
              onClick={() => onNavigate("leave")}
            >
              <CalendarCheck2 size={15} />
              <span>Leave Requests</span>
              {pendingLeaves > 0 && <span className="topbar-pill-count">{pendingLeaves}</span>}
            </button>
          </div>
        )}

        {user.role === "employee" && (
          <div className="topbar-admin-cluster" aria-label="Employee quick actions">
            <button
              type="button"
              className={`topbar-pill-action topbar-shift-pill is-${employeeShift.kind}`}
              onClick={() => onNavigate("attendance")}
              title="Open Attendance"
            >
              <i className="topbar-shift-dot" aria-hidden="true" />
              <span>{employeeShift.label}</span>
            </button>
            <button
              type="button"
              className="topbar-pill-action is-subtle"
              onClick={() => onNavigate("leave")}
            >
              <CalendarPlus size={15} />
              <span>Request Leave</span>
            </button>
          </div>
        )}

        <span className="topbar-cluster-divider" aria-hidden="true" />

        <div className="topbar-utility-group">
          <button
            type="button"
            className={`topbar-circle-btn topbar-bell-btn ${unreadCount > 0 ? "has-unread" : ""}`}
            onClick={onNotifications}
            aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
            title={unreadCount > 0 ? `${unreadCount} unread notification(s)` : "Notifications"}
          >
            <Bell size={18} />
            {unreadCount > 0 && (
              <span className="notification-badge-count">{unreadCount > 9 ? "9+" : unreadCount}</span>
            )}
          </button>

          <div ref={profileRef} className="profile-menu-wrap">
            <button
              type="button"
              className="profile-trigger topbar-avatar-btn"
              aria-expanded={profileOpen}
              onClick={() => setProfileOpen((open) => !open)}
              aria-label="User profile menu"
              title={displayName}
            >
              <UserAvatar user={{ name: displayName, photoUrl: user.photoUrl }} className="topbar-avatar profile-capsule-avatar topbar-circle-avatar" />
              <i className="profile-online-dot" aria-hidden="true" />
            </button>
          {profileOpen && (
            <div className="profile-menu profile-menu-modern">
              <div className="profile-menu-identity">
                <div className="profile-menu-head">
                  <UserAvatar
                    user={{ name: displayName, photoUrl: user.photoUrl }}
                    className="profile-menu-avatar"
                  />
                  <div className="profile-menu-copy">
                    <strong>{displayName}</strong>
                    <small>{user.email}</small>
                  </div>
                </div>
                <div className="profile-menu-tags">
                  <span>{portal.label}</span>
                  <span>{branchLabel}</span>
                  {user.department && <span>{user.department}</span>}
                  {user.employeeId && <span>{user.employeeId}</span>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onAccount();
                  setProfileOpen(false);
                }}
              >
                <UserRound size={17} /> My account
              </button>
              {user.role === "ceo" && emailConfigured === false && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate("settings");
                    setProfileOpen(false);
                  }}
                >
                  <MailWarning size={17} /> Configure mail delivery
                </button>
              )}
              {(user.role === "ceo" || user.role === "team_lead") && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate("settings");
                    setProfileOpen(false);
                  }}
                >
                  <Settings size={17} /> {user.role === "ceo" ? "Company settings" : "Workspace settings"}
                </button>
              )}
              <button
                type="button"
                className="profile-logout"
                onClick={() => {
                  onLogout();
                  setProfileOpen(false);
                }}
              >
                <LogOut size={17} /> Log out
              </button>
            </div>
          )}
          </div>
        </div>
      </div>
      {user.role === "ceo" && (
        <InviteCandidateModal
          isOpen={inviteModalOpen}
          onClose={() => setInviteModalOpen(false)}
          notify={notify ?? (() => {})}
        />
      )}
    </header>
  );
}
