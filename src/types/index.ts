export type UserRole = "ceo" | "hr" | "team_lead" | "employee";

export type EmploymentType = "employee" | "intern";

export type User = {
  id: number;
  email: string;
  role: UserRole;
  employeeId: string | null;
  name: string;
  employmentType: EmploymentType | null;
  position: string | null;
  department: string | null;
  teamId?: number | null;
  team?: string | null;
  branch?: string | null;
  photoUrl?: string | null;
  mustChangePassword?: boolean;
};

export type ApplicationDocumentType =
  | "education10thDoc"
  | "educationInterDoc"
  | "educationHigherDoc"
  | "educationPgDoc"
  | "panFront"
  | "panBack"
  | "aadharFront"
  | "aadharBack"
  | "experienceLetter"
  | "paySlip"
  | "offerLetter";

export type InternProfile = {
  experienceLevel: "fresher" | "experienced";
  designation: string;
  reportingManager: string;
  companyName?: string;
  companyContact?: string;
  agreement: {
    fullName: string;
    email: string;
    mobile: string;
    position: string;
    department: string;
    startDate: string;
    reportingManager: string;
    workMode: string;
    legalName: string;
    readComplete: boolean;
    agreeTerms: boolean;
    trueInformation: boolean;
  };
};

export type ApplicationDocumentMeta = {
  id: number;
  docType: ApplicationDocumentType;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
};

export type Application = {
  id: number;
  reference: string;
  name: string;
  firstName?: string;
  lastName?: string;
  email: string;
  phone?: string;
  employmentType: string;
  position: string;
  department: string;
  proposedJoiningDate: string;
  discussedSalary?: string;
  education: string;
  status: string;
  rejectionReason?: string;
  correctionRequested?: boolean;
  correctionDocTypes?: ApplicationDocumentType[];
  createdAt: string;
  employeeRowId?: number | null;
  employeeId?: string | null;
  mobileAttendanceEnabled?: boolean;
  activationUrl?: string;
  photoUrl?: string | null;
  bloodGroup?: string | null;
  experienceLevel?: "fresher" | "experienced" | null;
  experienceYears?: number | null;
  experienceMonths?: number | null;
  internProfile?: InternProfile | null;
  internAgreementAcceptedAt?: string | null;
  internAgreementVersion?: string | null;
  internSignatureDataUrl?: string | null;
  documents?: ApplicationDocumentMeta[];
};

export type TeamProjectStatus = "ongoing" | "completed";

export type TeamProject = {
  id: number;
  title: string;
  description: string;
  teamId?: number | null;
  teamName: string;
  status: TeamProjectStatus;
  dueDate?: string | null;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  totalTasks: number;
  activeTasks: number;
  pendingTasks: number;
  completedTasks: number;
  progressPercent: number;
};

export type CheckoutReason = "workday_complete" | "leaving_early" | "other" | "automatic_timeout";

export type DailyWorkReport = {
  id: number;
  employeeId: number;
  attendanceRecordId: number;
  workDate: string;
  workSummary: string;
  projectReference?: string | null;
  blockers?: string | null;
  workCompletionLevel?: number | null;
  assignedTaskId?: number | null;
  assignedTaskTitle?: string | null;
  submittedAt: string;
  updatedAt?: string | null;
  employeeName?: string;
  companyEmployeeId?: string;
  photoUrl?: string | null;
  department?: string | null;
  workedMinutes?: number | null;
  checkoutReason?: CheckoutReason | null;
};

export type AttendanceSessionStatus = "active" | "on_break" | "completed";
export type AutoWorkReport = {
  attendanceRecordId: number;
  employeeRowId?: number;
  workDate: string;
  checkIn: string;
  checkOut: string;
  dueAt: string;
  status: "pending" | "overdue" | "submitted";
  submittedAt?: string | null;
  employeeName?: string;
  employeeCode?: string;
  photoUrl?: string | null;
  activeWorkMinutes?: number;
  breakMinutes?: number;
};

export type Attendance = {
  id?: number;
  employeeRowId?: number;
  date: string;
  name?: string;
  employeeId?: string;
  position?: string | null;
  role?: string | null;
  email?: string | null;
  photoUrl?: string | null;
  checkIn: string;
  checkOut: string | null;
  workedMinutes: number | null;
  check_in?: string;
  check_out?: string | null;
  breakMinutes?: number;
  break_minutes?: number;
  status?: AttendanceSessionStatus;
  activeBreakStart?: string | null;
  activeWorkMinutes?: number | null;
  elapsedSessionMinutes?: number | null;
  checkoutReason?: CheckoutReason | null;
  checkout_reason?: CheckoutReason | null;
  checkoutNote?: string | null;
  checkout_note?: string | null;
  workCompletionLevel?: number | null;
  progress?: { percentage: number | null; complete: boolean; overtimeMinutes: number } | null;
  exceptionStatus?: string | null;
};

export type AttendanceDayPolicy = {
  date: string;
  isWorkingDay: boolean;
  reason: "working_day" | "sunday" | "second_saturday" | "company_holiday";
  holidayName?: string | null;
  message: string;
};

export type PayTreatment = "full_paid" | "half_pay" | "unpaid";

export type Leave = {
  id: number;
  employeeRowId?: number;
  name?: string;
  employeeId?: string;
  photoUrl?: string | null;
  position?: string | null;
  department?: string | null;
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: string;
  workingDays?: number;
  payTreatment?: PayTreatment;
  policyMode?: "legacy" | "personal";
  reasonCategory?: string;
  exemptionDay?: number;
  requiresCeoApproval?: number;
  excessDays?: number;
  ceoDecisionNotes?: string;
  createdAt: string;
};

export type Dashboard = {
  role: string;
  today: string;
  mobileAttendanceEnabled?: boolean;
  settings: Record<string, string>;
  emailConfigured?: boolean;
  employees?: number;
  interns?: number;
  activePeople?: Array<{
    id: number;
    name: string;
    employeeId: string;
    email?: string | null;
    role: string;
    position?: string | null;
    employmentType: EmploymentType;
    photoUrl?: string | null;
    teamId?: number | null;
    team?: string | null;
    accountActive: number;
    workdayActivity: "active" | "on_break" | "checked_out" | "on_leave" | "not_checked_in";
    status: "active" | "inactive" | "leave" | "leave_pending" | "sick_leave" | "sick_leave_pending" | "casual_leave" | "casual_leave_pending" | "personal_leave" | "personal_leave_pending" | "annual_leave" | "annual_leave_pending" | "unpaid_leave" | "unpaid_leave_pending";
    statusLabel: string;
    leaveType?: string | null;
    leaveStatus?: string | null;
    todayCheckIn?: string | null;
    todayCheckOut?: string | null;
    todayCheckoutReason?: CheckoutReason | null;
    todayWorkedMinutes?: number | null;
    todayBreakMinutes?: number | null;
  }>;
  totalPeople?: number;
  present?: number;
  pendingApplications?: number;
  attendanceExceptions?: number;
  teamMembers?: number;
  emailQueue?: Array<{ status: string; count: number }>;
  attendanceTrend?: Array<{ date: string; present: number; averageMinutes: number | null; status?: string; checkIn?: string; checkOut?: string | null; breakMinutes?: number }>;
  attendanceReport?: Array<{ date: string; present: number; expected: number; approvedLeave: number; reviewRequired: number; attendancePercent: number | null; status?: string; workedMinutes?: number | null; holidayName?: string | null; breakMinutes?: number }>;
  departmentDistribution?: Array<{ name: string; count: number }>;
  recentApplications?: Array<{ reference: string; name: string; employmentType: string; status: string; createdAt: string }>;
  attendance?: Attendance | Attendance[] | null;
  personalAttendance?: Attendance | null;
  personalAttendanceTrend?: Array<{ date: string; present: number; averageMinutes: number | null; status?: string; checkIn?: string; checkOut?: string | null; breakMinutes?: number }>;
  personalAttendanceReport?: Array<{ date: string; present: number; expected: number; approvedLeave: number; reviewRequired: number; attendancePercent: number | null; status?: string; workedMinutes?: number | null; holidayName?: string | null; breakMinutes?: number }>;
  attendanceDayPolicy?: AttendanceDayPolicy;
  approvedLeaveToday?: boolean;
  attendanceAutomation?: {
    standardWorkMinutes: number;
    activeWorkMinutes?: number | null;
    elapsedSessionMinutes?: number | null;
  };
  pendingAutoReports?: AutoWorkReport[];
  pendingLeaves?: number;
  workScoreSummary?: {
    verifiedCount: number;
    totalReviewed: number;
    verifiedAverageScore: number | null;
    averagePoints: number | null;
    averageCompletionPercent: number | null;
  };
  leaveBalance?: {
    entitled: number;
    used: number;
    remaining: number;
  };
  leaveTypes?: Array<{ id: number; name: string; paid: number }>;
  leaves?: Leave[];
  exceptions?: Array<{ date: string; deadlineAt: string; status: string; name?: string }>;
  recentAttendance?: Attendance[];
};

export type PolicyResponse = {
  timezone: string;
  today: string;
  attendanceDayPolicy?: AttendanceDayPolicy;
  expectedWorkingMinutes: number | null;
};

export type Section =
  | "profile"
  | "overview"
  // | "intelligence" // Temporarily disabled across all portals
  | "team_work"
  | "applications"
  | "agreements"
  | "employees"
  | "attendance"
  | "leave"
  | "payroll"
  | "settings"
  | "audit";

export const sectionTitles: Record<Section, string> = {
  overview: "Dashboard",
  // intelligence: "People Intelligence",
  team_work: "Team Work",
  profile: "My Profile",
  applications: "Applications",
  agreements: "Agreements",
  employees: "People directory",
  attendance: "Attendance",
  leave: "Leave management",
  payroll: "Payroll",
  settings: "Company settings",
  audit: "Audit log",
};

export type ApplicationSubmission = {
  reference: string;
  email: string;
  fullName: string;
  position: string;
  emailQueued: boolean;
};

export type Toast = {
  text: string;
  kind: "success" | "error";
};

export type NotifyFn = (message: string, kind?: "success" | "error") => void;
