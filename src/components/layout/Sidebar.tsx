import type { KeyboardEvent, ReactNode } from "react";
import {
  CalendarDays,
  FileSignature,
  // BrainCircuit,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CircleHelp,
  Clock3,
  FileCheck2,
  LayoutDashboard,
  LogOut,
  Settings,
  Users,
  Wallet,
  X,
} from "lucide-react";
import type { Section, User } from "../../types";
import { BrandMark } from "../ui/BrandMark";
import { UserAvatar } from "../ui/UserAvatar";

export interface SidebarProps {
  user: User;
  section: Section;
  onNavigate: (section: Section) => void;
  onLogout: () => void;
  onHelp: () => void;
  onAccount: () => void;
  open: boolean;
  onClose: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export function Sidebar({
  user,
  section,
  onNavigate,
  onLogout,
  onHelp,
  onAccount,
  open,
  onClose,
  collapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  const items: Array<{ id: Section; label: string; icon: ReactNode; roles: User["role"][] }> = [
    { id: "overview", label: "Dashboard", icon: <LayoutDashboard size={20} />, roles: ["ceo", "hr", "team_lead", "employee"] },
    // { id: "intelligence", label: "People Intelligence", icon: <BrainCircuit size={20} />, roles: ["ceo", "hr", "team_lead", "employee"] },
    { id: "team_work", label: "Team Work", icon: <ClipboardList size={20} />, roles: ["ceo", "hr", "team_lead", "employee"] },
    { id: "applications", label: "Applications", icon: <FileCheck2 size={20} />, roles: ["ceo"] },
    { id: "agreements", label: "Agreements", icon: <FileSignature size={20} />, roles: ["ceo"] },
    {
      id: "employees",
      label: user.role === "ceo" || user.role === "hr" ? "Employee database" : "My team",
      icon: <Users size={20} />,
      roles: ["ceo", "hr", "team_lead", "employee"],
    },
    { id: "attendance", label: "Attendance", icon: <Clock3 size={20} />, roles: ["ceo", "hr", "team_lead", "employee"] },
    { id: "leave", label: "Leave & Calendar", icon: <CalendarDays size={20} />, roles: ["ceo", "team_lead", "employee"] },
    { id: "payroll", label: "Payroll", icon: <Wallet size={20} />, roles: ["ceo"] },
  ];

  function handleSidebarKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!onToggleCollapse) return;
    const targetTag = (event.target as HTMLElement | null)?.tagName;
    if (targetTag === "INPUT" || targetTag === "TEXTAREA" || targetTag === "SELECT") return;
    if (event.key === "ArrowLeft" && !collapsed) {
      event.preventDefault();
      onToggleCollapse();
    } else if (event.key === "ArrowRight" && collapsed) {
      event.preventDefault();
      onToggleCollapse();
    }
  }

  return (
    <>
      <button
        className={`mobile-scrim ${open ? "scrim-visible" : ""}`}
        aria-label="Close navigation"
        onClick={onClose}
      />
      <aside
        className={`sidebar ${open ? "sidebar-open" : ""} ${collapsed ? "sidebar-collapsed" : ""}`}
        onKeyDown={handleSidebarKeyDown}
      >
        <div className="sidebar-top">
          <BrandMark />
          <button className="icon-button mobile-close" onClick={onClose} aria-label="Close navigation">
            <X size={20} />
          </button>
        </div>
        {onToggleCollapse && (
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar (Right arrow)" : "Collapse sidebar (Left arrow)"}
            title={collapsed ? "Expand sidebar (→)" : "Collapse sidebar (←)"}
          >
            {collapsed ? <ChevronRight size={15} strokeWidth={2.3} /> : <ChevronLeft size={15} strokeWidth={2.3} />}
          </button>
        )}
        <div className="sidebar-scroll">
          <nav className="side-nav" aria-label="Main navigation">
            <span className="nav-caption">WORKSPACE</span>
            {items
              .filter((item) => item.roles.includes(user.role))
              .map((item) => (
                <button
                  key={item.id}
                  className={`nav-item ${section === item.id ? "nav-active" : ""}`}
                  title={collapsed ? item.label : undefined}
                  aria-label={item.label}
                  onClick={() => {
                    onNavigate(item.id);
                    onClose();
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
          </nav>
        </div>
        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-user"
            title={collapsed ? user.name : `${user.name} · ${user.position || user.role.replace("_", " ")}`}
            aria-label={`Open ${user.name}'s profile`}
            onClick={() => {
              onAccount();
              onClose();
            }}
          >
            <UserAvatar user={{ name: user.name, photoUrl: user.photoUrl }} className="sidebar-profile-avatar" />
            <span className="user-meta">
              <strong>{user.name}</strong>
              <small>{user.position || user.role.replace("_", " ")}</small>
            </span>
          </button>
          <button
            className={`sidebar-action ${section === "settings" ? "sidebar-action-active" : ""}`}
            title={collapsed ? "Settings" : undefined}
            aria-label="Settings"
            onClick={() => {
              if (user.role === "ceo" || user.role === "team_lead") onNavigate("settings");
              else onAccount();
              onClose();
            }}
          >
            <Settings size={19} />
            <span>Settings</span>
          </button>
          <button
            className="sidebar-action"
            title={collapsed ? "Help Center" : undefined}
            aria-label="Help Center"
            onClick={() => {
              onHelp();
              onClose();
            }}
          >
            <CircleHelp size={19} />
            <span>Help Center</span>
          </button>
          <button
            className="sidebar-action sidebar-logout"
            title={collapsed ? "Log Out" : undefined}
            aria-label="Log Out"
            onClick={onLogout}
          >
            <LogOut size={19} />
            <span>Log Out</span>
          </button>
        </div>
      </aside>
    </>
  );
}
