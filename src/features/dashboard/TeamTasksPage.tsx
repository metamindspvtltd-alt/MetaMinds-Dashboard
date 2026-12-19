import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Activity,
  Award,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  ClipboardList,
  Clock3,
  Download,
  FileCode2,
  FolderKanban,
  FolderUp,
  ListTodo,
  Paperclip,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import type { NotifyFn, TeamProject, TeamProjectStatus, User } from "../../types";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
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
  projectId?: number | null;
  projectTitle?: string | null;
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
  employeeSubmittedAt?: string | null;
  tlReviewedAt?: string | null;
  tlReviewNote?: string | null;
  adminReviewedAt?: string | null;
};

type TaskReaction = "outstanding" | "great" | "good" | "needs_work";

type DailyWorkLogItem = {
  taskId: number;
  taskTitle: string;
  taskDescription: string;
  priority: TeamTask["priority"];
  status: TeamTask["status"];
  dueDate: string;
  assignedDate: string;
  workDate: string;
  employeeSubmittedAt?: string | null;
  teamId?: number | null;
  teamName: string;
  projectTitle?: string | null;
  employeeRowId: number;
  employeeName: string;
  employeeCode: string;
  photoUrl?: string | null;
  position?: string | null;
  assignedByName?: string | null;
  deliverableCount: number;
  reportId?: number | null;
  employeeWorkSummary?: string | null;
  employeeCompletionPercent: number;
  tlReaction?: TaskReaction | null;
  tlPoints?: number | null;
  tlReviewNote?: string | null;
  tlReviewedAt?: string | null;
  reviewedByName?: string | null;
  adminPoints?: number | null;
  adminReaction?: TaskReaction | null;
  adminReviewNote?: string | null;
  adminReviewedAt?: string | null;
  adminReviewedByName?: string | null;
  verifiedScore?: number | null;
  verifiedAt?: string | null;
  verified: boolean;
};

const REACTION_OPTIONS: Array<{ value: TaskReaction; label: string; badge: string }> = [
  { value: "outstanding", label: "Outstanding", badge: "Top Impact" },
  { value: "great", label: "Great work", badge: "Exceeded" },
  { value: "good", label: "Good progress", badge: "On track" },
  { value: "needs_work", label: "Needs improvement", badge: "Follow-up" },
];

type TeamOption = {
  id: number;
  name: string;
};

type TeamFormationData = {
  teams: TeamOption[];
  employees: Array<{ id: number; name: string; employeeId: string; position: string; role: string }>;
  assignments: Array<{
    id: number;
    teamId: number;
    teamName: string;
    employeeId: number;
    employeeName: string;
    role: "lead" | "member";
    startDate: string;
    endDate: string;
  }>;
  coverage: Array<{
    id: number;
    teamId: number;
    teamName: string;
    employeeId: number;
    employeeName: string;
    date: string;
  }>;
};

type TaskStatusFilter = "all" | "pending" | TeamTask["status"];
type AdminTaskStatKey = "active" | "completed" | "pending";
type ProjectFilter = "all" | TeamProjectStatus;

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

type TeamDailyMember = Pick<TeamMember, "id" | "name" | "employeeId" | "position"> & {
  photoUrl?: string | null;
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

function addDays(date: string, days: number): string {
  if (!date) return "";
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function TeamTasksPage({ user, notify }: { user: User; notify: NotifyFn }) {
  const [tasks, setTasks] = useState<TeamTask[]>([]);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [formationData, setFormationData] = useState<TeamFormationData>({
    teams: [],
    employees: [],
    assignments: [],
    coverage: [],
  });
  const [teamNameInput, setTeamNameInput] = useState("");
  const [formationTeamId, setFormationTeamId] = useState("");
  const [formationLeadId, setFormationLeadId] = useState("");
  const [formationMemberIds, setFormationMemberIds] = useState<string[]>([]);
  const [formationStartDate, setFormationStartDate] = useState("");
  const [formationEndDate, setFormationEndDate] = useState("");
  const [editingFormationPeriod, setEditingFormationPeriod] = useState<{ teamId: number; startDate: string; endDate: string } | null>(null);
  const formationAssignmentFormRef = useRef<HTMLFormElement | null>(null);
  const [coverageTeamId, setCoverageTeamId] = useState("");
  const [coverageEmployeeId, setCoverageEmployeeId] = useState("");
  const [coverageDate, setCoverageDate] = useState("");
  const [savingFormation, setSavingFormation] = useState(false);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [today, setToday] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [taskProjectId, setTaskProjectId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState<TeamTask["priority"]>("normal");
  const [teamWorkTeamId, setTeamWorkTeamId] = useState("");
  const [teamWorkDate, setTeamWorkDate] = useState("");
  const [teamWorkAssigneeId, setTeamWorkAssigneeId] = useState("");
  const [teamWorkTitle, setTeamWorkTitle] = useState("");
  const [teamWorkDescription, setTeamWorkDescription] = useState("");
  const [teamWorkMembers, setTeamWorkMembers] = useState<TeamDailyMember[]>([]);
  const [loadingTeamWorkMembers, setLoadingTeamWorkMembers] = useState(false);
  const [savingTeamWork, setSavingTeamWork] = useState(false);
  const [employeeWeekStart, setEmployeeWeekStart] = useState("");

  const [expandedTaskId, setExpandedTaskId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | TeamTask["priority"]>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [taskSearch, setTaskSearch] = useState("");
  const [hoveredTaskCard, setHoveredTaskCard] = useState<AdminTaskStatKey | null>(null);
  const [projectDrawerFilter, setProjectDrawerFilter] = useState<ProjectFilter | null>(null);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [projectTitleInput, setProjectTitleInput] = useState("");
  const [projectDescInput, setProjectDescInput] = useState("");
  const [projectTeamInput, setProjectTeamInput] = useState("");
  const [projectDueInput, setProjectDueInput] = useState("");
  const [selectedLinkTaskIds, setSelectedLinkTaskIds] = useState<number[]>([]);
  const [savingProject, setSavingProject] = useState(false);
  const [dailyLog, setDailyLog] = useState<DailyWorkLogItem[]>([]);
  const [logDateFilter, setLogDateFilter] = useState<string>("");
  const [reviewingItem, setReviewingItem] = useState<DailyWorkLogItem | null>(null);
  const [reviewReaction, setReviewReaction] = useState<TaskReaction>("great");
  const [reviewPoints, setReviewPoints] = useState<number>(8);
  const [reviewNoteInput, setReviewNoteInput] = useState("");
  const [savingReview, setSavingReview] = useState(false);
  const [submissionsByTask, setSubmissionsByTask] = useState<Record<number, TaskSubmission[]>>({});
  const [stagedFiles, setStagedFiles] = useState<Record<number, StagedDeliverable[]>>({});
  const [submissionNote, setSubmissionNote] = useState<Record<number, string>>({});
  const [uploadingTaskId, setUploadingTaskId] = useState<number | null>(null);

  const fileInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const folderInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const taskBoardRef = useRef<HTMLElement | null>(null);

  const isManagement = user.role === "ceo" || user.role === "hr";
  const canAssign = isManagement || user.role === "team_lead";

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const logUrl = logDateFilter ? `/api/tasks/daily-log?date=${encodeURIComponent(logDateFilter)}` : "/api/tasks/daily-log";
      const [taskRows, projectRows, dailyLogRows, policy, people, teamData, teamOptions] = await Promise.all([
        api<TeamTask[]>("/api/tasks"),
        api<TeamProject[]>("/api/projects"),
        api<DailyWorkLogItem[]>(logUrl),
        api<{ today: string }>("/api/policy"),
        canAssign ? api<TeamMember[]>("/api/employees") : Promise.resolve([] as TeamMember[]),
        isManagement
          ? api<TeamFormationData>("/api/team-formations")
          : Promise.resolve({ teams: [], employees: [], assignments: [], coverage: [] } as TeamFormationData),
        canAssign ? api<TeamOption[]>("/api/teams") : Promise.resolve([] as TeamOption[]),
      ]);
      setTasks(taskRows);
      setProjects(projectRows);
      setDailyLog(dailyLogRows);
      setTeams(teamOptions);
      setFormationData(teamData);
      setToday(policy.today);
      setFormationStartDate((current) => current || policy.today);
      setFormationEndDate((current) => current || policy.today);
      setCoverageDate((current) => current || policy.today);
      setFormationTeamId((current) => current || String(teamData.teams[0]?.id ?? ""));
      setCoverageTeamId((current) => current || String(teamData.teams[0]?.id ?? ""));
      setFormationLeadId((current) => current || String(teamData.employees[0]?.id ?? ""));
      setTeamWorkTeamId((current) => current || String(teamOptions[0]?.id ?? ""));
      setTeamWorkDate((current) => current || policy.today);
      setEmployeeWeekStart((current) => current || policy.today);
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
      if (!silent) setLoading(false);
    }
  }, [canAssign, isManagement, logDateFilter, notify]);

  useEffect(() => {
    void load(false);
    const relevantTopics = new Set(["tasks", "projects", "attendance", "teams", "employees"]);
    const onRealtimeUpdate = (event: Event) => {
      const topics = (event as CustomEvent<{ topics?: string[] }>).detail?.topics;
      if (!topics?.some((topic) => relevantTopics.has(topic))) return;
      void load(true);
    };
    window.addEventListener("metaminds:realtime-update", onRealtimeUpdate);
    return () => window.removeEventListener("metaminds:realtime-update", onRealtimeUpdate);
  }, [load]);

  useEffect(() => {
    const refreshTimer = window.setInterval(() => {
      void load(true);
    }, 60_000);
    return () => window.clearInterval(refreshTimer);
  }, [load]);

  useEffect(() => {
    if (!editingFormationPeriod) return;
    const frame = requestAnimationFrame(() => {
      formationAssignmentFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      formationAssignmentFormRef.current?.querySelector("select")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [editingFormationPeriod]);

  useEffect(() => {
    if (user.role !== "team_lead" || !teamWorkTeamId || !teamWorkDate) {
      setTeamWorkMembers([]);
      return;
    }
    let active = true;
    setLoadingTeamWorkMembers(true);
    api<TeamDailyMember[]>(
      `/api/teams/${teamWorkTeamId}/members?date=${encodeURIComponent(teamWorkDate)}`,
    )
      .then((rows) => {
        if (!active) return;
        setTeamWorkMembers(rows);
        setTeamWorkAssigneeId((selected) =>
          selected === "self" || rows.some((member) => String(member.id) === selected) ? selected : "",
        );
      })
      .catch((error) => {
        if (!active) return;
        setTeamWorkMembers([]);
        setTeamWorkAssigneeId("");
        notify(error instanceof Error ? error.message : "Team members could not be loaded for this work date.", "error");
      })
      .finally(() => {
        if (active) setLoadingTeamWorkMembers(false);
      });
    return () => {
      active = false;
    };
  }, [notify, teamWorkDate, teamWorkTeamId, user.role]);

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
        body: JSON.stringify({
          title,
          description,
          assigneeId: Number(assigneeId),
          dueDate,
          priority,
          projectId: taskProjectId ? Number(taskProjectId) : undefined,
        }),
      });
      setTitle("");
      setDescription("");
      notify("Task assigned. The team member has been notified.");
      playNotificationSound();
      window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Task could not be assigned.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function assignDailyTeamWork(event: FormEvent) {
    event.preventDefault();
    setSavingTeamWork(true);
    try {
      await api("/api/team-daily-assignments", {
        method: "POST",
        body: JSON.stringify({
          teamId: Number(teamWorkTeamId),
          assigneeId: teamWorkAssigneeId === "self" ? "self" : Number(teamWorkAssigneeId),
          workDate: teamWorkDate,
          title: teamWorkTitle,
          description: teamWorkDescription,
        }),
      });
      notify("Daily work assigned. The assignee has been notified.");
      playNotificationSound();
      window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      setTeamWorkTitle("");
      setTeamWorkDescription("");
      setTeamWorkAssigneeId("");
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Daily team work could not be assigned.", "error");
    } finally {
      setSavingTeamWork(false);
    }
  }

  async function createTeam(event: FormEvent) {
    event.preventDefault();
    setSavingFormation(true);
    try {
      const createdTeam = await api<{ id: number }>("/api/teams", {
        method: "POST",
        body: JSON.stringify({ name: teamNameInput }),
      });
      setTeamNameInput("");
      setFormationTeamId(String(createdTeam.id));
      setCoverageTeamId(String(createdTeam.id));
      notify("Team created.");
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Team could not be created.", "error");
    } finally {
      setSavingFormation(false);
    }
  }

  async function assignTeamFormation(event: FormEvent) {
    event.preventDefault();
    setSavingFormation(true);
    try {
      await api("/api/team-formations/bulk", {
        method: "POST",
        body: JSON.stringify({
          teamId: Number(formationTeamId),
          leadEmployeeId: Number(formationLeadId),
          memberEmployeeIds: formationMemberIds.map(Number),
          startDate: formationStartDate,
          endDate: formationEndDate,
          ...(editingFormationPeriod ? { replacePeriod: editingFormationPeriod } : {}),
        }),
      });
      setFormationMemberIds([]);
      setEditingFormationPeriod(null);
      notify(editingFormationPeriod ? "Team formation updated." : "Team lead and members assigned for the selected dates.");
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Team assignment could not be saved.", "error");
    } finally {
      setSavingFormation(false);
    }
  }

  async function assignLeadCoverage(event: FormEvent) {
    event.preventDefault();
    setSavingFormation(true);
    try {
      await api("/api/teams/coverage", {
        method: "POST",
        body: JSON.stringify({
          teamId: Number(coverageTeamId),
          employeeId: Number(coverageEmployeeId),
          date: coverageDate,
        }),
      });
      notify("Acting Team Lead coverage saved for that date.");
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Team Lead coverage could not be saved.", "error");
    } finally {
      setSavingFormation(false);
    }
  }

  async function toggleProjectStatus(project: TeamProject) {
    const nextStatus: TeamProjectStatus = project.status === "completed" ? "ongoing" : "completed";
    setSavingProject(true);
    try {
      await api(`/api/projects/${project.id}/status`, {
        method: "POST",
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(nextStatus === "completed" ? `Marked "${project.title}" as completed.` : `Reopened "${project.title}" as ongoing.`);
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Project status could not be updated.", "error");
    } finally {
      setSavingProject(false);
    }

  }

  async function createProject(event: FormEvent) {
    event.preventDefault();
    setSavingProject(true);
    try {
      await api("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          title: projectTitleInput,
          description: projectDescInput,
          teamId: projectTeamInput ? Number(projectTeamInput) : undefined,
          dueDate: projectDueInput || undefined,
          taskIds: selectedLinkTaskIds,
        }),
      });
      setProjectTitleInput("");
      setProjectDescInput("");
      setProjectTeamInput("");
      setProjectDueInput("");
      setSelectedLinkTaskIds([]);
      setNewProjectOpen(false);
      notify("Project created successfully.");
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Project could not be created.", "error");
    } finally {
      setSavingProject(false);
    }
  }

  async function updateStatus(task: TeamTask, status: TeamTask["status"]) {
    setSaving(true);
    try {
      await api(`/api/tasks/${task.id}/status`, { method: "POST", body: JSON.stringify({ status }) });
      notify(status === "completed" ? "Work submitted for review." : "Task progress updated.");
      if (status === "completed") window.dispatchEvent(new Event("metaminds:refresh-notifications"));
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Task status could not be updated.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function submitTaskReview(event: FormEvent) {
    event.preventDefault();
    if (!reviewingItem || savingReview) return;
    setSavingReview(true);
    try {
      await api(`/api/tasks/${reviewingItem.taskId}/review`, {
        method: "POST",
        body: JSON.stringify({
          reaction: reviewReaction,
          points: reviewPoints,
          reviewNote: reviewNoteInput,
        }),
      });
      notify(`Saved reaction & verified work score for ${reviewingItem.employeeName}.`);
      setReviewingItem(null);
      await load(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Unable to verify work score.", "error");
    } finally {
      setSavingReview(false);
    }
  }

  function openReviewModal(entry: DailyWorkLogItem) {
    setReviewingItem(entry);
    setReviewReaction((isManagement ? entry.adminReaction : entry.tlReaction) || "great");
    setReviewPoints(
      (isManagement ? entry.adminPoints : entry.tlPoints) ??
        (entry.employeeCompletionPercent >= 90 ? 9 : entry.employeeCompletionPercent >= 60 ? 7 : 5),
    );
    setReviewNoteInput((isManagement ? entry.adminReviewNote : entry.tlReviewNote) || "");
  }

  const employeeCompletionAverages = useMemo(() => {
    const map = new Map<
      number,
      {
        employeeId: number;
        name: string;
        shortName: string;
        totalTasks: number;
        completedTasks: number;
        sumCompletion: number;
        verifiedCount: number;
        sumVerifiedScore: number;
      }
    >();
    const sourceRows = dailyLog.length > 0
      ? dailyLog.map((d) => ({
          empId: d.employeeRowId,
          name: d.employeeName,
          completed: d.status === "completed" || d.employeeCompletionPercent === 100,
          pct: d.employeeCompletionPercent,
          verifiedScore: d.verifiedScore,
        }))
      : tasks.map((t) => ({
          empId: t.assigneeId,
          name: t.assigneeName,
          completed: t.status === "completed",
          pct: t.status === "completed" ? 100 : t.status === "in_progress" ? 50 : t.status === "blocked" ? 25 : 0,
          verifiedScore: null,
        }));

    for (const item of sourceRows) {
      const existing = map.get(item.empId) || {
        employeeId: item.empId,
        name: item.name,
        shortName: item.name.split(/\s+/).slice(0, 2).join(" "),
        totalTasks: 0,
        completedTasks: 0,
        sumCompletion: 0,
        verifiedCount: 0,
        sumVerifiedScore: 0,
      };
      existing.totalTasks += 1;
      if (item.completed) existing.completedTasks += 1;
      existing.sumCompletion += item.pct;
      if (item.verifiedScore !== null && item.verifiedScore !== undefined) {
        existing.verifiedCount += 1;
        existing.sumVerifiedScore += Number(item.verifiedScore);
      }
      map.set(item.empId, existing);
    }

    return [...map.values()]
      .map((entry) => ({
        ...entry,
        avgCompletionPercent: Math.round(entry.sumCompletion / entry.totalTasks),
        avgVerifiedScore: entry.verifiedCount > 0 ? Math.round(entry.sumVerifiedScore / entry.verifiedCount) : null,
      }))
      .sort((a, b) => b.avgCompletionPercent - a.avgCompletionPercent || a.name.localeCompare(b.name));
  }, [dailyLog, tasks]);

  const taskNeedsReview = (task: TeamTask) => {
    if (task.status !== "completed" || !task.employeeSubmittedAt) return false;
    if (user.role === "employee") return !task.tlReviewedAt;
    if (user.role === "team_lead" && task.assigneeCode === user.employeeId) return false;
    return !task.tlReviewedAt && !task.adminReviewedAt;
  };
  const activeTasksList = tasks.filter((task) => task.status === "in_progress");
  const completedTasksList = tasks.filter((task) =>
    task.status === "completed" && !taskNeedsReview(task)
  );
  const pendingTasksList = tasks.filter((task) =>
    task.status === "assigned" || task.status === "blocked" || taskNeedsReview(task)
  );
  const openCount = tasks.length - completedTasksList.length;
  const inProgressCount = activeTasksList.length;
  const completedCount = completedTasksList.length;
  const pendingCount = pendingTasksList.length;
  const blockedCount = tasks.filter((task) => task.status === "blocked").length;
  const overdueCount = tasks.filter((task) => task.status !== "completed" && task.dueDate < today).length;
  const completedProjects = projects.filter((proj) => proj.status === "completed");
  const ongoingProjects = projects.filter((proj) => proj.status === "ongoing");
  const ongoingLinkedActiveTasks = ongoingProjects.reduce((sum, proj) => sum + Number(proj.activeTasks || 0) + Number(proj.pendingTasks || 0), 0);
  const projectCompletionPct = projects.length > 0 ? Math.round((completedProjects.length / projects.length) * 100) : 0;
  const visibleProjectsDrawer = projectDrawerFilter === null
    ? []
    : projects.filter((proj) => projectDrawerFilter === "all" || proj.status === projectDrawerFilter);
  const isIntern = user.employmentType === "intern";
  const employeeWeekEnd = addDays(employeeWeekStart, 6);
  const employeeWeekTasks = tasks.filter((task) =>
    task.dueDate >= employeeWeekStart && task.dueDate <= employeeWeekEnd
  );
  const teamFormationPeriods = useMemo(() => {
    const groups = new Map<string, {
      teamId: number;
      teamName: string;
      startDate: string;
      endDate: string;
      lead: TeamFormationData["assignments"][number] | null;
      members: TeamFormationData["assignments"];
    }>();
    for (const assignment of formationData.assignments) {
      const key = `${assignment.teamId}:${assignment.startDate}:${assignment.endDate}`;
      const group = groups.get(key) ?? {
        teamId: assignment.teamId,
        teamName: assignment.teamName,
        startDate: assignment.startDate,
        endDate: assignment.endDate,
        lead: null,
        members: [],
      };
      if (assignment.role === "lead") group.lead = assignment;
      else group.members.push(assignment);
      groups.set(key, group);
    }
    return [...groups.values()].sort((left, right) =>
      left.teamName.localeCompare(right.teamName) || left.startDate.localeCompare(right.startDate)
    );
  }, [formationData.assignments]);
  const openTaskCategory = (nextStatus: TaskStatusFilter, expandTaskId?: number) => {
    setStatusFilter(nextStatus);
    setHoveredTaskCard(null);
    if (expandTaskId) {
      setExpandedTaskId(expandTaskId);
      void loadSubmissions(expandTaskId);
    }
    requestAnimationFrame(() => {
      taskBoardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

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
      if (statusFilter === "pending") {
        if (task.status !== "assigned" && task.status !== "blocked" && !taskNeedsReview(task)) return false;
      } else if (statusFilter === "completed") {
        if (task.status !== "completed" || taskNeedsReview(task)) return false;
      } else if (statusFilter !== "all" && task.status !== statusFilter) {
        return false;
      }
      if (priorityFilter !== "all" && task.priority !== priorityFilter) return false;
      if (canAssign && assigneeFilter !== "all" && String(task.assigneeId) !== assigneeFilter) return false;
      if (projectFilter !== "all" && String(task.projectId ?? "") !== projectFilter) return false;
      if (!normalizedTaskQuery) return true;
      return `${task.title} ${task.description} ${task.assigneeName} ${task.assigneeCode} ${task.teamName} ${task.projectTitle || ""}`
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
        title={isManagement ? "Company Work" : canAssign ? "Team Dashboard" : "My Work"}
        subtitle={
          isManagement
            ? "Create teams, assign individual work, and review submitted work."
            : canAssign
            ? "Assign daily work to team members, review submissions, and track progress."
            : isIntern
            ? "Review your assigned tasks, update progress, and upload assignment files or project folders."
            : "Review your assigned work, due dates, and submit deliverables."
        }
      />

      {isManagement && (
        <>
          <div className="team-projects-stats" aria-label="Project overview">
            <button
              type="button"
              className={`tw-stat-card tw-project-card tone-blue ${projectDrawerFilter === "all" ? "is-selected" : ""}`}
              onClick={() => setProjectDrawerFilter((curr) => (curr === "all" ? null : "all"))}
            >
              <span className="tw-stat-icon"><FolderKanban size={18} /></span>
              <div className="tw-project-card-copy">
                <strong>{projects.length}</strong>
                <span>Total projects</span>
                <small>
                  {projects.length
                    ? `${ongoingProjects.length} ongoing · ${completedProjects.length} completed`
                    : "Click to view projects"}
                </small>
              </div>
              <span className="tw-project-hover-data" aria-hidden="true">
                {projects.length ? projects.slice(0, 5).map((project) => (
                  <span key={project.id}><strong>{project.title}</strong><small>{project.teamName} · {project.completedTasks}/{project.totalTasks} tasks</small></span>
                )) : <span>No projects yet</span>}
              </span>
            </button>

            <button
              type="button"
              className={`tw-stat-card tw-project-card tone-green ${projectDrawerFilter === "completed" ? "is-selected" : ""}`}
              onClick={() => setProjectDrawerFilter((curr) => (curr === "completed" ? null : "completed"))}
            >
              <span className="tw-stat-icon"><CheckCircle2 size={18} /></span>
              <div className="tw-project-card-copy">
                <strong>{completedProjects.length}</strong>
                <span>Completed projects</span>
                <small>
                  {projects.length
                    ? `${projectCompletionPct}% delivery rate`
                    : "No completed projects yet"}
                </small>
              </div>
              <span className="tw-project-hover-data" aria-hidden="true">
                {completedProjects.length ? completedProjects.slice(0, 5).map((project) => (
                  <span key={project.id}><strong>{project.title}</strong><small>{project.teamName} · {project.progressPercent}% complete</small></span>
                )) : <span>No completed projects</span>}
              </span>
            </button>

            <button
              type="button"
              className={`tw-stat-card tw-project-card tone-indigo ${projectDrawerFilter === "ongoing" ? "is-selected" : ""}`}
              onClick={() => setProjectDrawerFilter((curr) => (curr === "ongoing" ? null : "ongoing"))}
            >
              <span className="tw-stat-icon"><Rocket size={18} /></span>
              <div className="tw-project-card-copy">
                <strong>{ongoingProjects.length}</strong>
                <span>On going projects</span>
                <small>
                  {ongoingProjects.length
                    ? `${ongoingLinkedActiveTasks} active or pending task(s)`
                    : "No active projects in flight"}
                </small>
              </div>
              <span className="tw-project-hover-data" aria-hidden="true">
                {ongoingProjects.length ? ongoingProjects.slice(0, 5).map((project) => (
                  <span key={project.id}><strong>{project.title}</strong><small>{project.teamName} · {project.completedTasks}/{project.totalTasks} tasks</small></span>
                )) : <span>No ongoing projects</span>}
              </span>
            </button>
          </div>

          {projectDrawerFilter !== null && (
            <section className="panel tw-projects-drawer" aria-label="Projects list">
              <div className="panel-heading">
                <div>
                  <h2>
                    {projectDrawerFilter === "all"
                      ? "All company projects"
                      : projectDrawerFilter === "completed"
                      ? "Completed projects"
                      : "On going projects"}
                  </h2>
                  <p>
                    Linked tasks automatically sync project completion when all tasks reach completed status.
                  </p>
                </div>
                <div className="tw-projects-drawer-actions">
                  <button
                    type="button"
                    className="text-button"
                    aria-label="Close projects panel"
                    onClick={() => setProjectDrawerFilter(null)}
                  >
                    <X size={15} /> Close
                  </button>
                </div>
              </div>

              {visibleProjectsDrawer.length > 0 ? (
                <div className="tw-projects-grid">
                  {visibleProjectsDrawer.map((proj) => (
                    <article
                      key={proj.id}
                      className={`tw-project-item ${proj.status === "completed" ? "is-completed" : "is-ongoing"}`}
                    >
                      <div className="tw-project-item-top">
                        <div>
                          <span className="team-task-team">{proj.teamName}</span>
                          <h3>{proj.title}</h3>
                        </div>
                        <span className={`tw-project-status-pill is-${proj.status}`}>
                          {proj.status === "completed" ? "Completed" : "On going"}
                        </span>
                      </div>
                      {proj.description && <p className="tw-project-desc">{proj.description}</p>}
                      <div className="tw-project-progress-row">
                        <span>
                          {proj.totalTasks > 0
                            ? `${proj.completedTasks}/${proj.totalTasks} tasks completed`
                            : "No linked tasks · mark completed when delivered"}
                          {proj.dueDate ? ` · Due ${formatDate(proj.dueDate)}` : ""}
                        </span>
                        <strong>{proj.progressPercent}%</strong>
                      </div>
                      <div className="tw-project-progress-track" aria-hidden="true">
                        <div style={{ width: `${proj.progressPercent}%` }} />
                      </div>
                      <div className="tw-project-item-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={savingProject}
                          onClick={() => void toggleProjectStatus(proj)}
                        >
                          {proj.status === "completed" ? "Mark on going" : "Mark completed"}
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title={
                    projectDrawerFilter === "completed"
                      ? "No completed projects yet"
                      : projectDrawerFilter === "ongoing"
                      ? "No ongoing projects"
                      : "No projects created yet"
                  }
                  detail="Project details and milestone progress will appear here when available."
                  icon={<FolderKanban size={22} />}
                />
              )}
            </section>
          )}
        </>
      )}

      {isManagement ? (
        <div className="team-work-stats team-work-stats-three" aria-label="Task summary">
          {(
            [
              {
                key: "active" as const,
                label: "Active tasks",
                count: inProgressCount,
                statusTarget: "in_progress" as const,
                tone: "tone-indigo",
                icon: <Activity size={18} />,
                items: activeTasksList,
                emptyText: "No tasks are currently in progress.",
                hint: "Currently underway across teams",
              },
              {
                key: "completed" as const,
                label: "Completed tasks",
                count: completedCount,
                statusTarget: "completed" as const,
                tone: "tone-green",
                icon: <CheckCircle2 size={18} />,
                items: completedTasksList,
                emptyText: "No tasks have been completed yet.",
                hint: "Finished & delivered assignments",
              },
              {
                key: "pending" as const,
                label: "Pending tasks",
                count: pendingCount,
                statusTarget: "pending" as const,
                tone: "tone-amber",
                icon: <Clock3 size={18} />,
                items: pendingTasksList,
                emptyText: "All tasks have started or completed.",
                hint: `${blockedCount} blocked · ${overdueCount} past due`,
              },
            ]
          ).map((stat) => {
            const isHovered = hoveredTaskCard === stat.key;
            const isSelected = !isManagement && statusFilter === stat.statusTarget;
            return (
              <div
                key={stat.key}
                className={`tw-stat-dropdown-wrap ${isHovered ? "is-open" : ""}`}
                onMouseEnter={() => setHoveredTaskCard(stat.key)}
                onMouseLeave={() => setHoveredTaskCard((curr) => (curr === stat.key ? null : curr))}
              >
                <button
                  type="button"
                  className={`tw-stat-card tw-stat-card-clickable ${stat.tone} ${isSelected ? "is-selected" : ""}`}
                  aria-expanded={isHovered}
                  onClick={() => {
                    if (isManagement) setHoveredTaskCard(stat.key);
                    else openTaskCategory(stat.statusTarget);
                  }}
                >
                  <span className="tw-stat-icon">{stat.icon}</span>
                  <div className="tw-stat-copy">
                    <strong>{stat.count}</strong>
                    <span className="tw-stat-label-row">
                      <span>{stat.label}</span>
                      <ChevronDown size={14} className="tw-stat-chevron" aria-hidden="true" />
                    </span>
                    <small>{stat.hint}</small>
                  </div>
                </button>

                {isHovered && (
                  <div className="tw-card-hover-dropdown" role="region" aria-label={`${stat.label} preview`}>
                    <div className="tw-hover-dropdown-head">
                      <span>{stat.label} ({stat.items.length})</span>
                      {!isManagement && (
                        <button
                          type="button"
                          className="tw-hover-view-all"
                          onClick={() => openTaskCategory(stat.statusTarget)}
                        >
                          Open all
                        </button>
                      )}
                    </div>
                    {stat.items.length > 0 ? (
                      <ul className="tw-hover-dropdown-list">
                        {stat.items.slice(0, 6).map((item) => {
                          const itemOverdue = item.status !== "completed" && item.dueDate < today;
                          const itemContent = (
                            <>
                              <span className={`tw-prio-dot is-${item.priority}`} aria-hidden="true" />
                              <span className="tw-hover-item-main">
                                <strong>{item.title}</strong>
                                <small>
                                  {item.assigneeName} · Due {formatDate(item.dueDate)}
                                  {itemOverdue ? " · Overdue" : ""}
                                </small>
                              </span>
                              <span className={`task-status status-${item.status}`}>
                                {item.status.replace("_", " ")}
                              </span>
                            </>
                          );
                          return (
                            <li key={item.id}>
                              {isManagement ? (
                                <div className="tw-hover-dropdown-item is-static">{itemContent}</div>
                              ) : (
                                <button
                                  type="button"
                                  className="tw-hover-dropdown-item"
                                  onClick={() => openTaskCategory(stat.statusTarget, item.id)}
                                >
                                  {itemContent}
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="tw-hover-dropdown-empty">{stat.emptyText}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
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
      )}

      {user.role === "employee" && (
        <section className="panel tw-employee-week-plan" aria-label="My team work plan">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">MY TEAM WORK</p>
              <h2>Work plan · 7 days</h2>
              <p>{employeeWeekStart ? `${formatDate(employeeWeekStart)} – ${formatDate(employeeWeekEnd)}` : "Your assigned work for the next seven days."}</p>
            </div>
            <label className="tw-week-start-picker">
              <span>Week starts</span>
              <input
                type="date"
                value={employeeWeekStart}
                onChange={(event) => setEmployeeWeekStart(event.target.value)}
              />
            </label>
          </div>
          {employeeWeekTasks.length ? (
            <div className="table-scroll">
              <table className="tw-week-plan-table">
                <thead>
                  <tr><th>Due date</th><th>Assigned work</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {employeeWeekTasks.map((task) => (
                    <tr key={task.id}>
                      <td>{formatDate(task.dueDate)}</td>
                      <td>
                        <strong>{task.title}</strong>
                        <small>{task.teamName}</small>
                      </td>
                      <td>
                        <span className={`tw-week-status is-${taskNeedsReview(task) ? "submitted" : task.status}`}>
                          {taskNeedsReview(task)
                            ? "Awaiting Team Lead feedback"
                            : task.employeeSubmittedAt ? "Completed" : task.status.replace("_", " ")}
                        </span>
                      </td>
                      <td>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => openTaskCategory(
                            task.status === "completed" && !taskNeedsReview(task) ? "completed" :
                              task.status === "in_progress" ? "in_progress" :
                                task.status === "blocked" ? "blocked" : "pending",
                            task.id,
                          )}
                        >
                          View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No work assigned for these dates"
              detail="Your team lead or administrator will add your weekly work here."
              icon={<ClipboardList size={22} />}
            />
          )}
        </section>
      )}

      <div className={canAssign ? `team-work-workspace ${isManagement ? "tw-admin-workspace" : "tw-teamlead-workspace"}` : "team-work-single"}>
        <div className={isManagement ? "tw-admin-team-workflow panel" : "tw-workflow-sections"}>
          {isManagement && (
            <div className="tw-admin-team-workflow-heading">
              <p className="eyebrow">ADMIN TEAM WORKFLOW</p>
              <h2>Team formation</h2>
              <p>Create teams, choose leads and members, and set their assignment dates.</p>
            </div>
          )}
        {isManagement && (
          <section className="tw-team-formation tw-admin-team-formation" aria-label="Team formation">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">TEAM FORMATION</p>
                <h2>Teams, leads &amp; members</h2>
                <p>Choose one lead and team members for the same date range.</p>
              </div>
              <span className="count-chip">{formationData.teams.length} teams</span>
            </div>

            <form onSubmit={createTeam} className="tw-create-team-form">
              <label>
                <span>Create team</span>
                <input
                  required
                  minLength={2}
                  maxLength={80}
                  value={teamNameInput}
                  onChange={(event) => setTeamNameInput(event.target.value)}
                  placeholder="Team name"
                />
              </label>
              <Button type="submit" disabled={savingFormation || teamNameInput.trim().length < 2}>
                Create team
              </Button>
            </form>

            <form ref={formationAssignmentFormRef} id="tw-formation-assignment-form" onSubmit={assignTeamFormation} className="tw-formation-assignment-form">
              <div className="tw-formation-primary-fields">
                <label>
                  <span>Team</span>
                  <select
                    required
                    value={formationTeamId}
                    onChange={(event) => {
                      setFormationTeamId(event.target.value);
                      setFormationMemberIds([]);
                    }}
                  >
                    <option value="">Choose team</option>
                    {formationData.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                  </select>
                </label>
                <label>
                  <span>Team Lead · choose one</span>
                  <select
                    required
                    value={formationLeadId}
                    onChange={(event) => {
                      setFormationLeadId(event.target.value);
                      setFormationMemberIds((current) => current.filter((id) => id !== event.target.value));
                    }}
                  >
                    <option value="">Choose team lead</option>
                    {formationData.employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>{employee.name} · {employee.employeeId}</option>
                    ))}
                  </select>
                </label>
              </div>

              <fieldset className="tw-member-checklist">
                <legend>Team members · all employees except the Team Lead</legend>
                <div className="tw-member-checklist-options">
                  {formationData.employees
                    .filter((employee) => String(employee.id) !== formationLeadId)
                    .map((employee) => (
                      <label key={employee.id} className="tw-member-check-option">
                        <input
                          type="checkbox"
                          value={employee.id}
                          checked={formationMemberIds.includes(String(employee.id))}
                          onChange={(event) => setFormationMemberIds((current) =>
                            event.target.checked
                              ? [...current, String(employee.id)]
                              : current.filter((id) => id !== String(employee.id))
                          )}
                        />
                        <span>
                          <strong>{employee.name}</strong>
                          <small>{employee.employeeId}</small>
                        </span>
                      </label>
                    ))}
                  {!formationData.employees.some((employee) => String(employee.id) !== formationLeadId) && (
                    <p className="tw-member-checklist-empty">No other active employees are available for this team.</p>
                  )}
                </div>
              </fieldset>

              <div className="tw-formation-date-fields">
                <label>
                  <span>From date</span>
                  <input
                    required
                    type="date"
                    value={formationStartDate}
                    onChange={(event) => setFormationStartDate(event.target.value)}
                  />
                </label>
                <label>
                  <span>To date</span>
                  <input
                    required
                    type="date"
                    min={formationStartDate}
                    value={formationEndDate}
                    onChange={(event) => setFormationEndDate(event.target.value)}
                  />
                </label>
              </div>
              <Button
                type="submit"
                disabled={
                  savingFormation ||
                  !formationTeamId ||
                  !formationLeadId ||
                  formationMemberIds.length === 0 ||
                  !formationStartDate ||
                  !formationEndDate
                }
              >
                {editingFormationPeriod ? "Update team formation" : "Assign Team Lead & members"}
              </Button>
              {editingFormationPeriod && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setEditingFormationPeriod(null);
                    setFormationMemberIds([]);
                    setFormationStartDate(today);
                    setFormationEndDate(today);
                  }}
                >
                  Cancel edit
                </Button>
              )}
            </form>

            <div id="tw-coverage-panel" className="tw-coverage-panel">
              <div>
                <h3>One-day Team Lead coverage</h3>
                <p>Select any active employee to cover this team on one specific date.</p>
              </div>
              <form onSubmit={assignLeadCoverage} className="tw-coverage-form">
                <label>
                  <span>Team</span>
                  <select
                    required
                    value={coverageTeamId}
                    onChange={(event) => {
                      setCoverageTeamId(event.target.value);
                      setCoverageEmployeeId("");
                    }}
                  >
                    <option value="">Choose team</option>
                    {formationData.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                  </select>
                </label>
                <label>
                  <span>Employee</span>
                  <select
                    required
                    value={coverageEmployeeId}
                    onChange={(event) => setCoverageEmployeeId(event.target.value)}
                    disabled={formationData.employees.length === 0}
                  >
                    <option value="">Choose employee</option>
                    {formationData.employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>{employee.name} · {employee.employeeId}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Coverage date · one day only</span>
                  <input
                    required
                    type="date"
                    value={coverageDate}
                    onChange={(event) => {
                      setCoverageDate(event.target.value);
                      setCoverageEmployeeId("");
                    }}
                  />
                </label>
                <Button
                  type="submit"
                  disabled={savingFormation || !coverageTeamId || !coverageEmployeeId || !coverageDate}
                >
                  Assign coverage for this day
                </Button>
              </form>
              {formationData.employees.length === 0 && (
                <p className="tw-member-checklist-empty">No active employees are available for coverage.</p>
              )}
            </div>

            {formationData.assignments.length > 0 && (
              <div className="table-scroll tw-formation-roster">
                <table>
                  <thead><tr><th>Team</th><th>Employee</th><th>Role</th><th>From</th><th>To</th></tr></thead>
                  <tbody>
                    {formationData.assignments.map((assignment) => (
                      <tr key={assignment.id}>
                        <td>{assignment.teamName}</td>
                        <td>{assignment.employeeName}</td>
                        <td>{assignment.role === "lead" ? "Team Lead" : "Team Member"}</td>
                        <td>{formatDate(assignment.startDate)}</td>
                        <td>{formatDate(assignment.endDate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {formationData.coverage.length > 0 && (
              <p className="muted-cell">
                Acting lead coverage: {formationData.coverage.map((item) => `${item.teamName} · ${item.employeeName} · ${formatDate(item.date)}`).join(" | ")}
              </p>
            )}

            <section className="tw-all-teams" aria-label="All teams">
              <h3>Formed teams</h3>
              {teamFormationPeriods.length ? (
                <div className="table-scroll tw-formed-teams-scroll">
                  <table className="tw-formation-table">
                    <thead>
                      <tr>
                        <th>Team</th>
                        <th>Team Lead</th>
                        <th>Members</th>
                        <th>Duration</th>
                        <th>From–To</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {teamFormationPeriods.map((period) => {
                        const duration = Math.round(
                          (Date.parse(`${period.endDate}T00:00:00Z`) - Date.parse(`${period.startDate}T00:00:00Z`)) /
                            (24 * 60 * 60 * 1000),
                        ) + 1;
                        return (
                          <tr key={`${period.teamId}:${period.startDate}:${period.endDate}`}>
                            <td><strong>{period.teamName}</strong></td>
                            <td>{period.lead?.employeeName ?? "Not assigned"}</td>
                            <td>
                              <div className="tw-formation-members">
                                {period.members.length ? period.members.map((member) => (
                                  <span className="tw-formation-member-name" key={member.employeeId}>
                                    {member.employeeName}
                                  </span>
                                )) : <span className="muted-cell">No members</span>}
                              </div>
                            </td>
                            <td>{duration} days</td>
                            <td>{formatDate(period.startDate)} – {formatDate(period.endDate)}</td>
                            <td>
                              <div className="tw-formation-actions">
                                <Button
                                  type="button"
                                  variant="secondary"
                                  onClick={() => {
                                    setEditingFormationPeriod({
                                      teamId: period.teamId,
                                      startDate: period.startDate,
                                      endDate: period.endDate,
                                    });
                                    setFormationTeamId(String(period.teamId));
                                    setFormationLeadId(String(period.lead?.employeeId ?? ""));
                                    setFormationMemberIds(period.members.map((member) => String(member.employeeId)));
                                    setFormationStartDate(period.startDate);
                                    setFormationEndDate(period.endDate);
                                  }}
                                >
                                  Edit
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  onClick={() => {
                                    setCoverageTeamId(String(period.teamId));
                                    setCoverageEmployeeId("");
                                    setCoverageDate(
                                      period.startDate <= today && period.endDate >= today ? today : period.startDate,
                                    );
                                    document.getElementById("tw-coverage-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
                                  }}
                                >
                                  Assign Alternate
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="tw-member-checklist-empty">No team formations have been assigned yet.</p>
              )}
            </section>
          </section>
        )}
        {user.role === "team_lead" && (
          <section className="team-task-compose team-task-compose-modern panel tw-teamlead-daily-section">
            <div className="panel-heading">
              <div>
                <h2>Assign daily work</h2>
                <p>Assign one dated task to an individual team member or yourself during your team-lead period.</p>
              </div>
              <span className="tw-compose-badge">
                <Sparkles size={16} />
              </span>
            </div>
            <form onSubmit={assignDailyTeamWork} className="tw-daily-work-form">
              <label>
                <span>Team</span>
                <select
                  required
                  value={teamWorkTeamId}
                  onChange={(event) => {
                    setTeamWorkTeamId(event.target.value);
                    setTeamWorkAssigneeId("");
                  }}
                  disabled={!teams.length}
                >
                  <option value="">Choose team</option>
                  {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </label>

              <div className="tw-daily-work-fields">
                <label>
                  <span>Work date</span>
                  <input
                    required
                    type="date"
                    min={today}
                    value={teamWorkDate}
                    onChange={(event) => setTeamWorkDate(event.target.value)}
                  />
                </label>
                <div className="tw-daily-assignee-field">
                  <span className="tw-field-label">Assign to</span>
                  <CustomSelect
                    value={teamWorkAssigneeId}
                    onChange={setTeamWorkAssigneeId}
                    ariaLabel="Assign daily work to"
                    placeholder={loadingTeamWorkMembers ? "Loading assignees…" : "Choose an assignee"}
                    disabled={loadingTeamWorkMembers || !teamWorkTeamId || !teamWorkDate}
                    options={[
                      { value: "self", label: "Myself", hint: "Team Lead work" },
                      ...teamWorkMembers.map((member) => ({
                        value: String(member.id),
                        label: member.name,
                        hint: member.position || member.employeeId,
                      })),
                    ]}
                  />
                </div>
              </div>

              {!loadingTeamWorkMembers && !teamWorkMembers.length && teamWorkTeamId && teamWorkDate && (
                <p className="tw-member-checklist-empty">No active team members are assigned for this date. You can still assign work to yourself if you are the scheduled or acting Team Lead.</p>
              )}

              <label>
                <span>Task title</span>
                <input
                  required
                  minLength={3}
                  maxLength={140}
                  value={teamWorkTitle}
                  onChange={(event) => setTeamWorkTitle(event.target.value)}
                  placeholder="e.g. Review the daily release checklist"
                />
              </label>
              <label>
                <span>Work details</span>
                <textarea
                  required
                  minLength={3}
                  maxLength={2000}
                  rows={3}
                  value={teamWorkDescription}
                  onChange={(event) => setTeamWorkDescription(event.target.value)}
                  placeholder="Describe the work to be completed on this date."
                />
              </label>
              <Button
                type="submit"
                disabled={
                  savingTeamWork ||
                  loadingTeamWorkMembers ||
                  !teamWorkTeamId ||
                  !teamWorkDate ||
                  !teamWorkAssigneeId ||
                  !teamWorkTitle.trim() ||
                  !teamWorkDescription.trim()
                }
                className="tw-submit-btn"
              >
                <UserRound size={16} /> {savingTeamWork ? "Assigning…" : "Assign daily work"}
              </Button>
            </form>
          </section>
        )}
        </div>

        {isManagement && (
          <section className="panel tw-individual-task-compose">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">INDIVIDUAL ASSIGNMENT</p>
                <h2>Assign work to an individual</h2>
                <p>Create a standalone task for one employee or intern.</p>
              </div>
              <span className="tw-compose-badge"><UserRound size={16} /></span>
            </div>
            {!members.length ? (
              <div className="tw-empty-members">
                <ClipboardList size={22} />
                <p>No active employees, interns, or team leads are available yet. Once staff join, you can assign individual work here.</p>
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
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="e.g. Finalize Q4 API documentation"
                  />
                </label>

                <div className="tw-field-group">
                  <span className="tw-field-label">Assign work to individual</span>
                  <CustomSelect
                    ariaLabel="Assign task to staff member"
                    required
                    searchable
                    searchPlaceholder="Search staff member..."
                    value={assigneeId}
                    onChange={setAssigneeId}
                    placeholder="Choose a staff member"
                    options={members.map((member) => {
                      const roleTag =
                        member.employmentType === "intern"
                          ? "Intern"
                          : member.role === "team_lead"
                            ? "Team Lead"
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

                {projects.length > 0 && (
                  <div className="tw-field-group">
                    <span className="tw-field-label">Project (optional)</span>
                    <CustomSelect
                      ariaLabel="Link task to project"
                      searchable={projects.length > 6}
                      value={taskProjectId}
                      onChange={setTaskProjectId}
                      placeholder="Standalone task (no project)"
                      options={[
                        { value: "", label: "Standalone task (no project)" },
                        ...projects.map((project) => ({
                          value: String(project.id),
                          label: project.title,
                          badge: project.status === "completed" ? "Completed" : "Ongoing",
                        })),
                      ]}
                    />
                  </div>
                )}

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
                    onChange={(event) => setDescription(event.target.value)}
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

        {!isManagement && (
        <section ref={taskBoardRef} className="team-task-list team-task-list-modern panel">
          <div className="panel-heading">
            <div>
              <h2>{canAssign ? "Team task board" : "Assigned to me"}</h2>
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
                    { id: "in_progress", label: isManagement ? "Active" : "In progress", count: inProgressCount },
                    { id: "pending", label: "Pending", count: pendingCount },
                    { id: "assigned", label: "Assigned", count: tasks.filter((t) => t.status === "assigned").length },
                    { id: "blocked", label: "Blocked", count: blockedCount },
                    { id: "completed", label: "Completed", count: completedCount },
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

              {projects.length > 0 && (
                <div className="tw-member-filter">
                  <CustomSelect
                    id="tw-project-filter"
                    ariaLabel="Filter tasks by project"
                    searchable={projects.length > 6}
                    value={projectFilter}
                    onChange={(next) => setProjectFilter(next || "all")}
                    options={[
                      { value: "all", label: "All projects" },
                      ...projects.map((proj) => ({
                        value: String(proj.id),
                        label: proj.title,
                        badge: `${proj.completedTasks}/${proj.totalTasks}`,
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
                      {task.projectTitle && (
                        <span className="task-project-badge" title={`Project: ${task.projectTitle}`}>
                          {task.projectTitle}
                        </span>
                      )}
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
                      <span className={`task-status status-${task.status}`}>
                        {taskNeedsReview(task) ? "Awaiting Team Lead feedback" : task.status.replace("_", " ")}
                      </span>
                    </div>
                  </div>

                  <div className="team-task-body">
                    <h3>{task.title}</h3>
                    <p>{task.description}</p>
                  </div>
                  {user.role === "employee" && task.tlReviewNote && (
                    <div className="team-task-feedback">
                      <strong>Team Lead feedback</strong>
                      <p>{task.tlReviewNote}</p>
                    </div>
                  )}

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
                              ]}
                            />
                          </div>
                        )}
                      {task.status !== "completed" && isAssignee && (
                        <Button
                          type="button"
                          variant="secondary"
                          className="task-submit-review-btn"
                          disabled={saving}
                          onClick={() => void updateStatus(task, "completed")}
                        >
                          Submit for review
                        </Button>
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
                  ? isManagement
                    ? "Create a team or assign an individual task to get started."
                    : "Assign the first daily task above to get started."
                  : "Tasks assigned to you will appear here."
                : "Try switching status, priority, or member filters."
            }
            icon={<ClipboardList size={22} />}
          />
        )}
        </section>
        )}
      </div>
      <section className="panel tw-employee-avg-chart-section" aria-label="Employee average task completion chart">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">COMPLETION ANALYTICS</p>
            <h2>Average task completion by employee</h2>
            <p>Live average completion percentage across assigned day-to-day tasks and submitted checkout progress.</p>
          </div>
          <span className="count-chip">
            {employeeCompletionAverages.length} {employeeCompletionAverages.length === 1 ? "member" : "members"}
          </span>
        </div>

        {employeeCompletionAverages.length > 0 ? (
          <div className="tw-emp-chart-wrap">
            <ResponsiveContainer width="100%" height={270}>
              <BarChart
                data={employeeCompletionAverages}
                margin={{ top: 14, right: 18, left: -8, bottom: 16 }}
                barCategoryGap="24%"
              >
                <defs>
                  <linearGradient id="twEmpAvgGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2563eb" />
                    <stop offset="100%" stopColor="#60a5fa" />
                  </linearGradient>
                  <linearGradient id="twEmpDoneGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#16a34a" />
                    <stop offset="100%" stopColor="#4ade80" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="shortName"
                  tick={{ fill: "#475569", fontSize: 12, fontWeight: 600 }}
                  axisLine={{ stroke: "#cbd5e1" }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: "#64748b", fontSize: 11.5 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: "rgba(37, 99, 235, 0.06)" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as (typeof employeeCompletionAverages)[number];
                    return (
                      <div className="tw-chart-tooltip">
                        <strong>{row.name}</strong>
                        <span>Avg completion: <b>{row.avgCompletionPercent}%</b></span>
                        <span>Tasks completed: <b>{row.completedTasks} / {row.totalTasks}</b></span>
                        {row.avgVerifiedScore !== null && (
                          <span>Verified score avg: <b>{row.avgVerifiedScore}%</b></span>
                        )}
                      </div>
                    );
                  }}
                />
                <Bar dataKey="avgCompletionPercent" radius={[8, 8, 2, 2]} maxBarSize={52}>
                  {employeeCompletionAverages.map((entry) => (
                    <Cell
                      key={entry.employeeId}
                      fill={entry.avgCompletionPercent >= 85 ? "url(#twEmpDoneGrad)" : "url(#twEmpAvgGrad)"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            title="No task completion data yet"
            detail="Once work is assigned to employees, their average task completion bar appears here."
            icon={<Award size={22} />}
          />
        )}
      </section>

      <section className="panel tw-daily-log-section" aria-label="Day to day work assignment table">
        <div className="tw-daily-log-head">
          <div>
            <p className="eyebrow">DAY-TO-DAY TRACKING &amp; VERIFICATION</p>
            <h2>Daily work assignments, summaries &amp; Team Lead scores</h2>
            <p>
              Track what was assigned each day, how much the employee completed, Team Lead reaction points, and verified dashboard scores.
            </p>
          </div>
          <div className="tw-daily-log-filters">
            <div className="tw-daily-date-pick">
              <CustomDatePicker
                value={logDateFilter}
                onChange={setLogDateFilter}
                todayDate={today}
                placeholder="Filter by date (all days)"
                ariaLabel="Filter daily work log by date"
              />
            </div>
            {logDateFilter && (
              <Button type="button" variant="secondary" onClick={() => setLogDateFilter("")}>
                All days
              </Button>
            )}
          </div>
        </div>

        {dailyLog.length > 0 ? (
          <div className="table-scroll">
            <table
              className={`tw-daily-log-table ${isManagement ? "is-management" : canAssign ? "is-team-lead" : "is-employee"}`}
            >
              <thead>
                <tr>
                  <th>Date &amp; Employee</th>
                  <th>Work Assigned</th>
                  <th>Completed by Employee</th>
                  <th>Employee Work Summary</th>
                  {user.role === "employee" && <th>Team Lead feedback</th>}
                  {canAssign && <th>Team Lead review</th>}
                  {isManagement && <th>Admin review</th>}
                  {canAssign && <th>Verified score</th>}
                </tr>
              </thead>
              <tbody>
                {dailyLog.map((entry) => {
                  const reactionMeta = REACTION_OPTIONS.find((r) => r.value === entry.tlReaction);
                  return (
                    <tr key={entry.taskId}>
                      <td>
                        <div className="tw-daily-emp-cell">
                          <span className="tw-daily-date-chip">{formatDate(entry.workDate)}</span>
                          <div className="employee-cell-with-avatar">
                            <UserAvatar user={{ name: entry.employeeName, photoUrl: entry.photoUrl }} className="tiny-avatar" />
                            <div>
                              <strong>{entry.employeeName}</strong>
                              <small>{shortEmployeeId(entry.employeeCode)} · {entry.teamName}</small>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="tw-daily-task-cell">
                          <strong>{entry.taskTitle}</strong>
                          <div className="tw-daily-task-tags">
                            <span className={`task-priority priority-${entry.priority}`}>{entry.priority}</span>
                            <span className={`task-status status-${entry.status}`}>{entry.status.replace("_", " ")}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="tw-daily-completion-cell">
                          <div className="tw-daily-completion-top">
                            <strong>{entry.employeeCompletionPercent}%</strong>
                            {entry.deliverableCount > 0 && <small>{entry.deliverableCount} file(s)</small>}
                          </div>
                          <div className="tw-daily-progress-bar" aria-hidden="true">
                            <div style={{ width: `${entry.employeeCompletionPercent}%` }} />
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="tw-daily-summary-cell" title={entry.employeeWorkSummary || entry.taskDescription}>
                          {entry.employeeWorkSummary ? (
                            <p>{entry.employeeWorkSummary}</p>
                          ) : (
                            <span className="muted-cell">No checkout summary submitted yet</span>
                          )}
                        </div>
                      </td>
                      {user.role === "employee" && <td>
                        {entry.tlReviewNote ? (
                          <p className="tw-review-note tw-employee-review-feedback">{entry.tlReviewNote}</p>
                        ) : (
                          <span className="muted-cell">Awaiting Team Lead feedback</span>
                        )}
                      </td>}
                      {canAssign && <td>
                        <div className="tw-daily-reaction-cell">
                          {entry.tlReaction ? (
                            <>
                              <div className="tw-reaction-badges">
                                <span className={`tw-reaction-pill is-${entry.tlReaction}`}>
                                  <Star size={12} /> {reactionMeta?.label || entry.tlReaction}
                                </span>
                                <strong className="tw-points-chip">{entry.tlPoints ?? 0}/10 pts</strong>
                              </div>
                              {entry.tlReviewNote && <small className="tw-review-note">{entry.tlReviewNote}</small>}
                            </>
                          ) : (
                            <span className="muted-cell">Awaiting Team Lead reaction</span>
                          )}
                          {user.role === "team_lead" && entry.employeeSubmittedAt &&
                            entry.employeeCode !== user.employeeId && !entry.tlReviewedAt ? (
                            <button
                              type="button"
                              className="tw-score-btn"
                              onClick={() => openReviewModal(entry)}
                            >
                              Review work
                            </button>
                          ) : user.role === "team_lead" && entry.employeeSubmittedAt &&
                            entry.employeeCode === user.employeeId ? (
                            <span className="muted-cell">Awaiting Admin review</span>
                          ) : !entry.employeeSubmittedAt ? (
                            <span className="muted-cell">Awaiting employee submission</span>
                          ) : null}
                        </div>
                      </td>}
                      {isManagement && <td>
                        <div className="tw-daily-reaction-cell">
                          {entry.adminReviewedAt ? (
                            <>
                              {entry.adminReaction && (
                                <span className={`tw-reaction-pill is-${entry.adminReaction}`}>
                                  {REACTION_OPTIONS.find((option) => option.value === entry.adminReaction)?.label || entry.adminReaction}
                                </span>
                              )}
                              <strong className="tw-points-chip">{entry.adminPoints ?? 0}/10 pts</strong>
                              {entry.adminReviewNote && <small className="tw-review-note">{entry.adminReviewNote}</small>}
                              {entry.adminReviewedByName && <small>Reviewed by {entry.adminReviewedByName}</small>}
                            </>
                          ) : <span className="muted-cell">Awaiting Admin review</span>}
                          {entry.employeeSubmittedAt && !entry.adminReviewedAt ? (
                            <button
                              type="button"
                              className="tw-score-btn"
                              onClick={() => openReviewModal(entry)}
                            >
                              Review work
                            </button>
                          ) : !entry.employeeSubmittedAt ? <span className="muted-cell">Awaiting employee submission</span> : null}
                        </div>
                      </td>}
                      {canAssign && <td>
                        {entry.verified && entry.verifiedScore !== null && entry.verifiedScore !== undefined ? (
                          <div className="tw-verified-cell">
                            <span className="tw-verified-pill">
                              <ShieldCheck size={13} /> Verified · {entry.verifiedScore}%
                            </span>
                            {entry.reviewedByName && <small>By {entry.reviewedByName}</small>}
                          </div>
                        ) : (
                          <span className="tw-pending-verify-pill">Pending verification</span>
                        )}
                      </td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No day-to-day work logs for this date"
            detail={logDateFilter ? "Select All days or another date to view assigned work records." : "Assigned tasks and daily checkout work summaries will appear here."}
            icon={<ClipboardList size={22} />}
          />
        )}
      </section>

      {user.role !== "team_lead" && (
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
      )}

      {isManagement && newProjectOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingProject) setNewProjectOpen(false);
          }}
        >
          <div className="modal-dialog tw-project-modal" role="dialog" aria-modal="true" aria-labelledby="new-project-title">
            <div className="modal-header">
              <div>
                <h2 id="new-project-title">Create New Project</h2>
                <p>Track delivery with linked tasks, or update the project status manually when it is delivered.</p>
              </div>
              <button
                type="button"
                className="checkout-close-btn"
                aria-label="Close create project dialog"
                disabled={savingProject}
                onClick={() => setNewProjectOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={createProject} className="team-task-form-modern">
              <label>
                <span>Project title</span>
                <input
                  required
                  minLength={2}
                  maxLength={140}
                  value={projectTitleInput}
                  onChange={(e) => setProjectTitleInput(e.target.value)}
                  placeholder="e.g. Client Portal v2 Launch"
                />
              </label>

              <div className="tw-form-row-two">
                <div className="tw-field-group">
                  <span className="tw-field-label">Team (optional)</span>
                  <CustomSelect
                    ariaLabel="Assign project to team"
                    searchable={teams.length > 6}
                    value={projectTeamInput}
                    onChange={setProjectTeamInput}
                    placeholder="Company-wide project"
                    options={[
                      { value: "", label: "Company-wide project" },
                      ...teams.map((team) => ({
                        value: String(team.id),
                        label: team.name,
                      })),
                    ]}
                  />
                </div>
                <div className="tw-field-group">
                  <span className="tw-field-label">Target date (optional)</span>
                  <CustomDatePicker
                    value={projectDueInput}
                    onChange={setProjectDueInput}
                    minDate={today}
                    todayDate={today}
                    placeholder="Select target date"
                    ariaLabel="Project target date"
                  />
                </div>
              </div>

              <label>
                <span>Project scope / description</span>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={projectDescInput}
                  onChange={(e) => setProjectDescInput(e.target.value)}
                  placeholder="Brief overview of goals and deliverables..."
                />
              </label>

              {tasks.filter((t) => !t.projectId).length > 0 && (
                <div className="tw-field-group">
                  <span className="tw-field-label">Link existing ungrouped tasks (optional)</span>
                  <div className="tw-link-tasks-list">
                    {tasks.filter((t) => !t.projectId).slice(0, 12).map((t) => {
                      const checked = selectedLinkTaskIds.includes(t.id);
                      return (
                        <label key={t.id} className="tw-link-task-option">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedLinkTaskIds((curr) =>
                                e.target.checked ? [...curr, t.id] : curr.filter((id) => id !== t.id)
                              )
                            }
                          />
                          <span>{t.title}</span>
                          <small>{t.assigneeName}</small>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <p className="tw-project-completion-note">
                Projects with linked tasks complete automatically when every task is marked completed. Projects without linked tasks can be marked completed from the project card when delivery is done.
              </p>

              <div className="checkout-modal-footer">
                <button
                  type="button"
                  className="checkout-btn-cancel"
                  disabled={savingProject}
                  onClick={() => setNewProjectOpen(false)}
                >
                  Cancel
                </button>
                <Button type="submit" disabled={savingProject || projectTitleInput.trim().length < 2}>
                  <FolderKanban size={15} /> {savingProject ? "Creating…" : "Create project"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {canAssign && reviewingItem && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingReview) setReviewingItem(null);
          }}
        >
          <div className="modal-dialog tw-review-modal" role="dialog" aria-modal="true" aria-labelledby="tw-review-title">
            <div className="modal-header">
              <div>
                <h2 id="tw-review-title">{isManagement ? "Admin work review" : "Team Lead work review"}</h2>
                <p>{reviewingItem.employeeName} · {reviewingItem.taskTitle}</p>
              </div>
              <button
                type="button"
                className="checkout-close-btn"
                aria-label="Close review dialog"
                disabled={savingReview}
                onClick={() => setReviewingItem(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={submitTaskReview} className="team-task-form-modern">
              <div className="tw-review-context">
                <span>Employee completion: <strong>{reviewingItem.employeeCompletionPercent}%</strong></span>
                <span>
                  Verified score:{" "}
                  {((isManagement ? reviewingItem.tlReviewedAt : reviewingItem.adminReviewedAt) &&
                    (isManagement ? reviewingItem.tlPoints : reviewingItem.adminPoints) !== null &&
                    (isManagement ? reviewingItem.tlPoints : reviewingItem.adminPoints) !== undefined) ? (
                    <strong>
                      {Math.round((reviewPoints + Number(isManagement ? reviewingItem.tlPoints : reviewingItem.adminPoints)) * 5)}%
                    </strong>
                  ) : (
                    <strong>Pending the {isManagement ? "Team Lead" : "Admin"} score</strong>
                  )}
                </span>
              </div>

              <div className="tw-field-group">
                <span className="tw-field-label">{isManagement ? "Review decision" : "Team Lead review decision"}</span>
                <div className="tw-reaction-selector">
                  {REACTION_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`tw-reaction-option is-${opt.value} ${reviewReaction === opt.value ? "is-selected" : ""}`}
                      onClick={() => setReviewReaction(opt.value)}
                    >
                      <strong>{opt.label}</strong>
                      <small>{opt.badge}</small>
                    </button>
                  ))}
                </div>
              </div>

              <div className="tw-field-group">
                <span className="tw-field-label">{isManagement ? "Admin points (0 – 10 pts)" : "Team Lead points (0 – 10 pts)"}</span>
                <div className="tw-points-picker">
                  {[2, 4, 6, 8, 9, 10].map((pts) => (
                    <button
                      key={pts}
                      type="button"
                      className={`tw-point-pill ${reviewPoints === pts ? "is-selected" : ""}`}
                      onClick={() => setReviewPoints(pts)}
                    >
                      {pts} pts
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={reviewPoints}
                    onChange={(e) => setReviewPoints(Math.max(0, Math.min(10, Number(e.target.value || 0))))}
                    aria-label="Points out of 10"
                    style={{ width: "74px" }}
                  />
                </div>
              </div>

              <label>
                <span>Feedback remark (required)</span>
                <textarea
                  rows={3}
                  maxLength={500}
                  required
                  value={reviewNoteInput}
                  onChange={(e) => setReviewNoteInput(e.target.value)}
                  placeholder="Share verification remarks or follow-up guidance..."
                />
              </label>

              <div className="checkout-modal-footer">
                <button
                  type="button"
                  className="checkout-btn-cancel"
                  disabled={savingReview}
                  onClick={() => setReviewingItem(null)}
                >
                  Cancel
                </button>
                <Button type="submit" disabled={savingReview}>
                  <ShieldCheck size={15} /> {savingReview ? "Verifying…" : "Verify & Save Score"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
