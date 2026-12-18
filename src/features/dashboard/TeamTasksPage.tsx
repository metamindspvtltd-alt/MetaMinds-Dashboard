import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Activity,
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  Download,
  FileCode2,
  FolderUp,
  ListTodo,
  Paperclip,
  Search,
  Sparkles,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import type { NotifyFn, User } from "../../types";
import { api, formatDate, shortEmployeeId } from "../../services/api";
import { playNotificationSound } from "../../services/sound";
import { Button } from "../../components/ui/Button";
import { CustomDatePicker } from "../../components/ui/CustomDatePicker";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { EmptyState } from "../../components/ui/EmptyState";
import { LoadingState } from "../../components/ui/LoadingState";
import { PageHeader } from "../../components/ui/PageHeader";
import { UserAvatar } from "../../components/ui/UserAvatar";
import { DailyWorkReportsView } from "../attendance/DailyWorkReportsView";

type TeamTask = {
  id: number;
  title: string;
  description: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: "assigned" | "in_progress" | "blocked" | "completed";
  dueDate: string;
  teamId: number;
  teamName: string;
  assigneeId: number;
  assigneeName: string;
  assigneeCode: string;
  assigneePhotoUrl?: string | null;
  assigneeEmploymentType?: "employee" | "intern";
  assigneePosition?: string | null;
  submissionCount?: number;
  assignedByName?: string;
  assignedByRole?: string;
  createdAt: string;
  updatedAt: string;
};

type TeamMember = {
  id: number;
  name: string;
  employeeId: string;
  position: string;
  team?: string | null;
  employmentType?: "employee" | "intern";
  active: number;
  role: string;
};

type TaskSubmission = {
  id: number;
  fileName: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  note: string;
  createdAt: string;
  submittedByName: string;
};

type StagedDeliverable = {
  fileName: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
};

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_FILES_PER_BATCH = 25;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error(`Could not read "${file.name}".`));
    };
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function TeamTasksPage({ user, notify }: { user: User; notify: NotifyFn }) {
  const [tasks, setTasks] = useState<TeamTask[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [today, setToday] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState<TeamTask["priority"]>("normal");

  const [expandedTaskId, setExpandedTaskId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | TeamTask["status"]>("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | TeamTask["priority"]>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [taskSearch, setTaskSearch] = useState("");
  const [submissionsByTask, setSubmissionsByTask] = useState<Record<number, TaskSubmission[]>>({});
  const [stagedFiles, setStagedFiles] = useState<Record<number, StagedDeliverable[]>>({});
  const [submissionNote, setSubmissionNote] = useState<Record<number, string>>({});
  const [uploadingTaskId, setUploadingTaskId] = useState<number | null>(null);

  const fileInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const folderInputsRef = useRef<Record<number, HTMLInputElement | null>>({});

  const isManagement = user.role === "ceo" || user.role === "hr";
  const canAssign = isManagement || user.role === "team_lead";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [taskRows, policy, people] = await Promise.all([
        api<TeamTask[]>("/api/tasks"),
        api<{ today: string }>("/api/policy"),
        canAssign ? api<TeamMember[]>("/api/employees") : Promise.resolve([] as TeamMember[]),
      ]);
      setTasks(taskRows);
      setToday(policy.today);
      setDueDate((current) => current || policy.today);
      const assignableMembers = people.filter((person) =>
        person.active && (isManagement ? person.role !== "ceo" : person.role === "employee")
      );
      setMembers(assignableMembers);
      const firstMember = assignableMembers[0];
      if (firstMember) setAssigneeId((current) => current || String(firstMember.id));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Team work could not be loaded.", "error");
    } finally {
      setLoading(false);
    }
  }, [canAssign, isManagement, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadSubmissions = useCallback(async (taskId: number) => {
    try {
      const rows = await api<TaskSubmission[]>(`/api/tasks/${taskId}/submissions`);
      setSubmissionsByTask((prev) => ({ ...prev, [taskId]: rows }));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load submitted deliverables.", "error");
    }
  }, [notify]);

  function toggleDeliverables(taskId: number) {
    if (expandedTaskId === taskId) {
      setExpandedTaskId(null);
      return;
    }
    setExpandedTaskId(taskId);
    void loadSubmissions(taskId);
  }

  async function handleSelectFiles(taskId: number, event: ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!fileList.length) return;

    const current = stagedFiles[taskId] ?? [];
    if (current.length + fileList.length > MAX_FILES_PER_BATCH) {
      notify(`You can upload up to ${MAX_FILES_PER_BATCH} files at once.`, "error");
      return;
    }

    const prepared: StagedDeliverable[] = [];
    for (const file of fileList) {
      if (file.size === 0) continue;
      if (file.size > MAX_FILE_BYTES) {
        notify(`"${file.name}" exceeds the 4 MB per-file limit.`, "error");
        return;
      }
      const dataUrl = await readFileAsDataUrl(file);
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      prepared.push({
        fileName: file.name,
        relativePath: rel,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        dataUrl,
      });
    }

    if (!prepared.length) {
      notify("No non-empty files were found in the selection.", "error");
      return;
    }
    setStagedFiles((prev) => ({ ...prev, [taskId]: [...current, ...prepared] }));
  }

  async function submitDeliverables(taskId: number) {
    const files = stagedFiles[taskId] ?? [];
    if (!files.length) return;
    setUploadingTaskId(taskId);
    try {
      await api(`/api/tasks/${taskId}/submissions`, {
        method: "POST",
        body: JSON.stringify({
          note: submissionNote[taskId] ?? "",
          files,
        }),
      });
      notify(`Uploaded ${files.length} deliverable file(s).`);
      setStagedFiles((prev) => ({ ...prev, [taskId]: [] }));
      setSubmissionNote((prev) => ({ ...prev, [taskId]: "" }));
      await Promise.all([loadSubmissions(taskId), load()]);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not upload deliverables.", "error");
    } finally {
      setUploadingTaskId(null);
    }
  }

  async function downloadDeliverable(taskId: number, subId: number) {
    try {
      const payload = await api<{ fileName: string; mimeType: string; dataUrl: string }>(
        `/api/tasks/${taskId}/submissions/${subId}/download`,
      );
      const link = document.createElement("a");
      link.href = payload.dataUrl;
      link.download = payload.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not download file.", "error");
    }
  }

  async function createTask(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify({ title, description, assigneeId: Number(assigneeId), dueDate, priority }),
      });
      setTitle("");
      setDescription("");
      notify("Task assigned. The team member has been notified.");
      playNotificationSound();
      window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Task could not be assigned.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(task: TeamTask, status: TeamTask["status"]) {
    setSaving(true);
    try {
      await api(`/api/tasks/${task.id}/status`, { method: "POST", body: JSON.stringify({ status }) });
      notify("Task progress updated.");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Task status could not be updated.", "error");
    } finally {
      setSaving(false);
    }
  }

  const openCount = tasks.filter((task) => task.status !== "completed").length;
  const inProgressCount = tasks.filter((task) => task.status === "in_progress").length;
  const blockedCount = tasks.filter((task) => task.status === "blocked").length;
  const overdueCount = tasks.filter((task) => task.status !== "completed" && task.dueDate < today).length;
  const isIntern = user.employmentType === "intern";

  const priorityWeight: Record<TeamTask["priority"], number> = {
    urgent: 0,
    high: 1,
    normal: 2,
    low: 3,
  };
  const statusWeight: Record<TeamTask["status"], number> = {
    blocked: 0,
    in_progress: 1,
    assigned: 2,
    completed: 3,
  };

  const normalizedTaskQuery = taskSearch.trim().toLowerCase();
  const visibleTasks = tasks
    .filter((task) => {
      if (statusFilter !== "all" && task.status !== statusFilter) return false;
      if (priorityFilter !== "all" && task.priority !== priorityFilter) return false;
      if (canAssign && assigneeFilter !== "all" && String(task.assigneeId) !== assigneeFilter) return false;
      if (!normalizedTaskQuery) return true;
      return `${task.title} ${task.description} ${task.assigneeName} ${task.assigneeCode} ${task.teamName}`
        .toLowerCase()
        .includes(normalizedTaskQuery);
    })
    .slice()
    .sort((left, right) => {
      const leftCompleted = left.status === "completed" ? 1 : 0;
      const rightCompleted = right.status === "completed" ? 1 : 0;
      if (leftCompleted !== rightCompleted) return leftCompleted - rightCompleted;

      const prioDiff = priorityWeight[left.priority] - priorityWeight[right.priority];
      if (prioDiff !== 0) return prioDiff;

      const statusDiff = statusWeight[left.status] - statusWeight[right.status];
      if (statusDiff !== 0) return statusDiff;

      const dueDiff = left.dueDate.localeCompare(right.dueDate);
      if (dueDiff !== 0) return dueDiff;

      return right.id - left.id;
    });

  if (loading) {
    return (
      <div className="page-content">
        <LoadingState />
      </div>
    );
  }

  return (
    <div className="page-content team-work-page">
      <PageHeader
        title={isManagement ? "Company Work" : canAssign ? "Team Work" : "My Work"}
        subtitle={
          isManagement
            ? "Assign work across teams, review progress, and download submitted assignment deliverables."
            : canAssign
            ? "Assign tasks to your employees and interns, review progress, and download submitted assignment files."
            : isIntern
            ? "Review your assigned tasks, update progress, and upload assignment files or project folders."
            : "Review your assigned work, due dates, and submit deliverables."
        }
        action={
          <span className="count-chip">
            {tasks.length} {tasks.length === 1 ? "assignment" : "assignments"}
          </span>
        }
      />

      <div className="team-work-stats team-work-stats-four">
        <article className="tw-stat-card tone-blue">
          <span className="tw-stat-icon"><ListTodo size={18} /></span>
          <div>
            <strong>{openCount}</strong>
            <span>Open tasks</span>
          </div>
        </article>
        <article className="tw-stat-card tone-indigo">
          <span className="tw-stat-icon"><Activity size={18} /></span>
          <div>
            <strong>{inProgressCount}</strong>
            <span>In progress</span>
          </div>
        </article>
        <article className="tw-stat-card tone-amber">
          <span className="tw-stat-icon"><CircleAlert size={18} /></span>
          <div>
            <strong>{blockedCount}</strong>
            <span>Blocked</span>
          </div>
        </article>
        <article className="tw-stat-card tone-rose">
          <span className="tw-stat-icon"><CalendarClock size={18} /></span>
          <div>
            <strong>{overdueCount}</strong>
            <span>Past due</span>
          </div>
        </article>
      </div>

      <div className={canAssign ? "team-work-workspace" : "team-work-single"}>
        {canAssign && (
          <section className="team-task-compose team-task-compose-modern panel">
            <div className="panel-heading">
              <div>
                <h2>{isManagement ? "Assign work to staff" : "Assign work to your team"}</h2>
                <p>Set clear ownership, target date, priority, and deliverables.</p>
              </div>
              <span className="tw-compose-badge">
                <Sparkles size={16} />
              </span>
            </div>
            {!members.length ? (
              <div className="tw-empty-members">
                <ClipboardList size={22} />
                <p>
                  {isManagement
                    ? "No active employees, interns, or team leads are available yet. Once candidates are approved or active staff join, you can assign work here."
                    : "No active employee or intern members are assigned to your team yet. Ask HR to assign your team and members in People Directory."}
                </p>
              </div>
            ) : (
              <form onSubmit={createTask} className="team-task-form-modern">
                <label>
                  <span>Task title</span>
                  <input
                    required
                    minLength={3}
                    maxLength={140}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Finalize Q4 API documentation"
                  />
                </label>

                <div className="tw-field-group">
                  <span className="tw-field-label">Assign to</span>
                  <CustomSelect
                    ariaLabel="Assign task to staff member"
                    required
                    searchable
                    searchPlaceholder="Search staff member..."
                    value={assigneeId}
                    onChange={setAssigneeId}
                    placeholder={isManagement ? "Choose a staff member" : "Choose a team member"}
                    options={members.map((member) => {
                      const roleTag =
                        member.employmentType === "intern"
                          ? "Intern"
                          : member.role === "team_lead"
                          ? "Team Lead"
                          : member.role === "hr"
                          ? "HR"
                          : "Employee";
                      return {
                        value: String(member.id),
                        label: member.name,
                        hint: member.position || undefined,
                        badge: roleTag,
                      };
                    })}
                  />
                </div>

                <div className="tw-form-row-two">
                  <div className="tw-field-group">
                    <span className="tw-field-label">Due date</span>
                    <CustomDatePicker
                      value={dueDate}
                      onChange={setDueDate}
                      minDate={today}
                      todayDate={today}
                      required
                      placeholder="Select due date"
                      ariaLabel="Select due date"
                    />
                  </div>
                  <div className="tw-field-group">
                    <span className="tw-field-label">Priority</span>
                    <div className="tw-priority-pills" role="radiogroup" aria-label="Task priority">
                      {(["low", "normal", "high", "urgent"] as const).map((level) => (
                        <button
                          key={level}
                          type="button"
                          role="radio"
                          aria-checked={priority === level}
                          className={`tw-priority-pill is-${level} ${priority === level ? "is-selected" : ""}`}
                          onClick={() => setPriority(level)}
                        >
                          <i aria-hidden="true" />
                          {level.charAt(0).toUpperCase() + level.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <label>
                  <span className="tw-label-between">
                    <span>Description &amp; acceptance criteria</span>
                    <small>{description.length} / 2000</small>
                  </span>
                  <textarea
                    required
                    minLength={1}
                    maxLength={2000}
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Outline requirements, context, references, or what 'done' looks like..."
                  />
                </label>

                <Button type="submit" disabled={saving || !assigneeId || !dueDate} className="tw-submit-btn">
                  <UserRound size={16} /> {saving ? "Assigning…" : "Assign work"}
                </Button>
              </form>
            )}
          </section>
        )}

        <section className="team-task-list team-task-list-modern panel">
          <div className="panel-heading">
            <div>
              <h2>{isManagement ? "All team tasks" : canAssign ? "Team task board" : "Assigned to me"}</h2>
              <p>{visibleTasks.length} of {tasks.length} {tasks.length === 1 ? "task" : "tasks"} visible</p>
            </div>
            <CheckCircle2 size={19} />
          </div>

          <div className="tw-board-toolbar">
            <div className="tw-toolbar-top">
              <div className="tw-status-tabs" role="tablist" aria-label="Filter tasks by status">
                {(
                  [
                    { id: "all", label: "All", count: tasks.length },
                    { id: "assigned", label: "Assigned", count: tasks.filter((t) => t.status === "assigned").length },
                    { id: "in_progress", label: "In progress", count: inProgressCount },
                    { id: "blocked", label: "Blocked", count: blockedCount },
                    { id: "completed", label: "Completed", count: tasks.filter((t) => t.status === "completed").length },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === tab.id}
                    className={`tw-status-tab ${statusFilter === tab.id ? "is-active" : ""}`}
                    onClick={() => setStatusFilter(tab.id)}
                  >
                    {tab.label}
                    <span>{tab.count}</span>
                  </button>
                ))}
              </div>
              <label className="tw-task-search">
                <Search size={14} />
                <input
                  type="search"
                  value={taskSearch}
                  onChange={(e) => setTaskSearch(e.target.value)}
                  placeholder="Search title or owner..."
                  aria-label="Search tasks"
                />
              </label>
            </div>

            <div className="tw-toolbar-filters">
              <div className="tw-priority-filter">
                <CustomSelect
                  id="tw-priority-filter"
                  ariaLabel="Filter tasks by priority"
                  searchable={false}
                  value={priorityFilter}
                  onChange={(next) => setPriorityFilter((next || "all") as "all" | TeamTask["priority"])}
                  placeholder="All priorities"
                  options={[
                    { value: "all", label: "All priorities", badge: String(tasks.length) },
                    ...(["urgent", "high", "normal", "low"] as const).map((level) => ({
                      value: level,
                      label: `${level.charAt(0).toUpperCase() + level.slice(1)} priority`,
                      badge: String(tasks.filter((t) => t.priority === level).length),
                      icon: <span className={`tw-prio-dot is-${level}`} aria-hidden="true" />,
                    })),
                  ]}
                />
              </div>

              {canAssign && members.length > 0 && (
                <div className="tw-member-filter">
                  <CustomSelect
                    id="tw-member-filter"
                    ariaLabel="Filter tasks by team member"
                    searchable
                    searchPlaceholder="Find member..."
                    value={assigneeFilter}
                    onChange={setAssigneeFilter}
                    options={[
                      { value: "all", label: isManagement ? "All staff members" : "All team members" },
                      ...members.map((member) => ({
                        value: String(member.id),
                        label: member.name,
                        hint: member.position || undefined,
                      })),
                    ]}
                  />
                </div>
              )}
            </div>
          </div>

          {visibleTasks.length ? (
            <div className="team-task-cards">
              {visibleTasks.map((task) => {
              const isAssignee = Boolean(user.employeeId && task.assigneeCode === user.employeeId);
              const isExpanded = expandedTaskId === task.id;
              const taskSubmissions = submissionsByTask[task.id] ?? [];
              const taskStaged = stagedFiles[task.id] ?? [];
              const shortCode = shortEmployeeId(task.assigneeCode);
              const isOverdue = task.status !== "completed" && task.dueDate < today;

              return (
                <article className={`team-task-card task-${task.status} priority-border-${task.priority}`} key={task.id}>
                  <div className="team-task-card-top">
                    <div className="team-task-badges">
                      <span className={`task-priority priority-${task.priority}`}>{task.priority}</span>
                      <span className="team-task-team">{task.teamName}</span>
                      {task.assigneeEmploymentType === "intern" && (
                        <span className="task-intern-badge">Intern</span>
                      )}
                    </div>
                    <div className="team-task-top-right">
                      <span className={`task-due-chip ${isOverdue ? "is-overdue" : ""}`}>
                        <CalendarClock size={13} />
                        Due {formatDate(task.dueDate)}
                        {isOverdue ? " · Overdue" : ""}
                      </span>
                      <span className={`task-status status-${task.status}`}>{task.status.replace("_", " ")}</span>
                    </div>
                  </div>

                  <div className="team-task-body">
                    <h3>{task.title}</h3>
                    <p>{task.description}</p>
                  </div>

                  <div className="team-task-footer">
                    <div className="team-task-owner">
                      {user.role === "employee" ? (
                        <span className="inline-avatar-meta">
                          <UserRound size={15} />
                          <span>Assigned by <strong>{task.assignedByName || "Team Lead"}</strong></span>
                        </span>
                      ) : (
                        <span className="inline-avatar-meta">
                          <UserAvatar
                            user={{ name: task.assigneeName, photoUrl: task.assigneePhotoUrl }}
                            className="tiny-avatar"
                          />
                          <span className="team-task-owner-copy">
                            <strong>{task.assigneeName}</strong>
                            <small>
                              {shortCode ? `${shortCode}` : ""}
                              {shortCode && task.assigneePosition ? " · " : ""}
                              {task.assigneePosition || ""}
                            </small>
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="task-card-actions-row">
                      {task.status !== "completed" &&
                        (canAssign || isAssignee) && (
                          <div className="task-status-control">
                            <CustomSelect
                              ariaLabel="Task progress status"
                              disabled={saving}
                              searchable={false}
                              value={task.status}
                              onChange={(next) => void updateStatus(task, next as TeamTask["status"])}
                              options={[
                                { value: "assigned", label: "Assigned" },
                                { value: "in_progress", label: "In progress" },
                                { value: "blocked", label: "Blocked" },
                                { value: "completed", label: "Completed" },
                              ]}
                            />
                          </div>
                        )}

                      <button
                        type="button"
                        className={`task-deliverables-toggle ${isExpanded ? "is-open" : ""}`}
                        onClick={() => toggleDeliverables(task.id)}
                      >
                        <Paperclip size={14} />
                        {isAssignee && isIntern ? "Deliverables" : "Work deliverables"} ({task.submissionCount ?? 0})
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="task-deliverables-drawer">
                      {isAssignee && (
                        <div className="task-upload-box">
                          <div className="task-upload-head">
                            <strong>
                              {isIntern
                                ? "Submit intern assignment files or folder"
                                : "Attach work deliverables"}
                            </strong>
                            <span>Up to 25 files · max 4 MB per file</span>
                          </div>
                          <div className="task-upload-buttons">
                            <input
                              ref={(el) => {
                                fileInputsRef.current[task.id] = el;
                              }}
                              type="file"
                              multiple
                              hidden
                              onChange={(e) => void handleSelectFiles(task.id, e)}
                            />
                            <input
                              ref={(el) => {
                                folderInputsRef.current[task.id] = el;
                              }}
                              type="file"
                              multiple
                              hidden
                              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                              onChange={(e) => void handleSelectFiles(task.id, e)}
                            />
                            <button
                              type="button"
                              className="task-upload-pick-btn"
                              onClick={() => fileInputsRef.current[task.id]?.click()}
                            >
                              <Upload size={14} /> Upload file(s)
                            </button>
                            <button
                              type="button"
                              className="task-upload-pick-btn"
                              onClick={() => folderInputsRef.current[task.id]?.click()}
                            >
                              <FolderUp size={14} /> Upload folder
                            </button>
                          </div>

                          {taskStaged.length > 0 && (
                            <div className="task-staged-wrap">
                              <ul className="task-staged-list">
                                {taskStaged.map((item, idx) => (
                                  <li key={`${item.relativePath}-${idx}`}>
                                    <span>
                                      <FileCode2 size={13} /> {item.relativePath}
                                    </span>
                                    <div className="task-staged-right">
                                      <small>{formatFileSize(item.sizeBytes)}</small>
                                      <button
                                        type="button"
                                        aria-label={`Remove ${item.fileName}`}
                                        onClick={() =>
                                          setStagedFiles((prev) => ({
                                            ...prev,
                                            [task.id]: (prev[task.id] ?? []).filter((_, i) => i !== idx),
                                          }))
                                        }
                                      >
                                        <X size={13} />
                                      </button>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                              <div className="task-submit-row">
                                <input
                                  type="text"
                                  maxLength={500}
                                  placeholder="Optional note for your Team Lead..."
                                  value={submissionNote[task.id] ?? ""}
                                  onChange={(e) =>
                                    setSubmissionNote((prev) => ({ ...prev, [task.id]: e.target.value }))
                                  }
                                />
                                <Button
                                  type="button"
                                  disabled={uploadingTaskId === task.id}
                                  onClick={() => void submitDeliverables(task.id)}
                                >
                                  {uploadingTaskId === task.id ? "Uploading…" : `Submit ${taskStaged.length} file(s)`}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {taskSubmissions.length > 0 ? (
                        <div className="task-submitted-list">
                          <strong>Submitted files</strong>
                          <ul>
                            {taskSubmissions.map((sub) => (
                              <li key={sub.id}>
                                <div className="task-submitted-info">
                                  <span className="task-submitted-path">
                                    <FileCode2 size={14} /> {sub.relativePath}
                                  </span>
                                  <small>
                                    {formatFileSize(sub.sizeBytes)} · {formatDate(sub.createdAt)}
                                    {sub.note ? ` · "${sub.note}"` : ""}
                                  </small>
                                </div>
                                <button
                                  type="button"
                                  className="task-download-btn"
                                  onClick={() => void downloadDeliverable(task.id, sub.id)}
                                >
                                  <Download size={13} /> Download
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <p className="task-deliverables-empty">No files or folders uploaded for this assignment yet.</p>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title={statusFilter === "all" && priorityFilter === "all" && assigneeFilter === "all" && !taskSearch ? (canAssign ? "No team tasks yet" : "No assigned work") : "No matching tasks"}
            detail={
              statusFilter === "all" && priorityFilter === "all" && assigneeFilter === "all" && !taskSearch
                ? canAssign
                  ? "Create the first assignment from the panel on the left to set clear ownership and a due date."
                  : user.role === "ceo"
                  ? "Team leads and administrators can assign tasks once staff accounts are active."
                  : "Tasks assigned to you will appear here."
                : "Try switching status, priority, or member filters."
            }
            icon={<ClipboardList size={22} />}
          />
        )}
        </section>
      </div>
      <section className="team-work-reports-section">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">DAILY WORK REPORTS</p>
            <h2>Daily work reports</h2>
            <p>Review submitted employee work summaries and automatic checkout reports.</p>
          </div>
        </div>
        <DailyWorkReportsView user={user} notify={notify} />
      </section>
    </div>
  );
}
