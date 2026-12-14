import { resolve } from "node:path";

if (process.env.NODE_ENV === "production") {
  throw new Error("Demo accounts cannot be created when NODE_ENV=production.");
}

const demoDataDir = resolve(process.cwd(), ".meta-minds-demo");
process.env.DATA_DIR = demoDataDir;
process.env.NODE_ENV = "development";

const [{ db }, {
  countWorkingDays,
  evaluateAttendanceDayPolicy,
  hashPassword,
  localDateTimeToUtc,
  workedMinutes,
}] = await Promise.all([
  import("../src/database.mjs"),
  import("../src/domain.mjs"),
]);

const TIMEZONE = "Asia/Kolkata";

function currentDateAndTimeInZone(zone = TIMEZONE) {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const hh = parts.hour === "24" ? "00" : parts.hour;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hh}:${parts.minute}`,
  };
}

function addDaysIso(dateStr, offset) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
}

function addMonthsIso(dateStr, monthOffset) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + monthOffset, d));
  return target.toISOString().slice(0, 10);
}

function formatHHMM(totalMinutes) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function seededUnit(seedA, seedB, salt = 0) {
  let x = ((seedA * 374761393) ^ (seedB * 668265263) ^ (salt * 1442695041)) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

const MALE_PORTRAIT_URLS = [
  "https://plus.unsplash.com/premium_photo-1682092603230-1ce7cf8ca451?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://plus.unsplash.com/premium_photo-1682089892133-556bde898f2c?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://plus.unsplash.com/premium_photo-1682430700877-d85b273bc253?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1491528323818-fdd1faba62cc?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
];

const FEMALE_PORTRAIT_URLS = [
  "https://plus.unsplash.com/premium_photo-1683140908202-a8741a87045a?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://plus.unsplash.com/premium_photo-1682092039530-584ae1d9da7f?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://plus.unsplash.com/premium_photo-1682089806994-abcccbaa953a?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1650603697731-a0d2d386a055?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
  "https://images.unsplash.com/photo-1438761681033-6461ffad8d80?auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
];

let maleAvatarCursor = 0;
let femaleAvatarCursor = 0;

function pickProfilePhotoUrl(profile) {
  if (profile.feminine) {
    const url = FEMALE_PORTRAIT_URLS[femaleAvatarCursor % FEMALE_PORTRAIT_URLS.length];
    femaleAvatarCursor += 1;
    return url;
  }
  const url = MALE_PORTRAIT_URLS[maleAvatarCursor % MALE_PORTRAIT_URLS.length];
  maleAvatarCursor += 1;
  return url;
}

const preservedTables = new Set([
  "schema_migrations",
  "company_settings",
  "company_holidays",
  "calendar_observances",
  "attendance_automation_policy",
]);

db.exec("PRAGMA foreign_keys=OFF");
try {
  db.exec("BEGIN IMMEDIATE");
  try {
    const tables = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type='table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name
    `).all();
    for (const { name } of tables) {
      if (!preservedTables.has(name)) db.prepare(`DELETE FROM "${name}"`).run();
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").get()) {
      db.exec("DELETE FROM sqlite_sequence");
    }
    db.exec("COMMIT");
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {}
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
} finally {
  db.exec("PRAGMA foreign_keys=ON");
}

const { date: today, time: nowTime } = currentDateAndTimeInZone(TIMEZONE);
const currentYear = Number(today.slice(0, 4));
const historyStartDate = addMonthsIso(today, -6);

const EMP_DEMO_PASSWORD = process.env.DEMO_EMPLOYEE_PASSWORD || "EmpDemo@1234";

const leadershipLogins = [
  { role: "ceo", label: "CEO Admin", email: "ceo@demo.local", password: "CeoDemo@1234" },
];

const staffProfiles = [
  // 2 Team Leads (each leads 1 department team, with full 6-month employee record + team lead login)
  {
    role: "team_lead",
    label: "Team Lead 1",
    email: "lead@demo.local",
    password: "LeadDemo@1234",
    employeeId: `MM-${currentYear}-0101`,
    firstName: "Vikramaditya",
    lastName: "Rao",
    fullName: "Vikramaditya Rao",
    employmentType: "employee",
    position: "Engineering Lead",
    department: "Engineering",
    team: "Core Platform",
    workMode: "hybrid",
    education: "M.Tech Computer Science",
    phone: "+91 98490 11201",
    address: "Plot 42, Madhapur Hi-Tech City, Hyderabad, Telangana 500081",
    emergencyName: "Srinivas Rao",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99001",
    joinedMonthsAgo: 11,
    skills: ["System Architecture", "Node.js", "TypeScript", "SQLite", "API Security"],
    projects: ["MetaMinds Platform v2", "Core API & Auth"],
    feminine: false,
  },
  {
    role: "team_lead",
    label: "Team Lead 2",
    email: "lead2@demo.local",
    password: "LeadTwoDemo@1234",
    employeeId: `MM-${currentYear}-0102`,
    firstName: "Meera",
    lastName: "Krishnamurthy",
    fullName: "Meera Krishnamurthy",
    employmentType: "employee",
    position: "Product & Design Lead",
    department: "Product & Design",
    team: "Product Experience",
    workMode: "hybrid",
    education: "B.Des Interaction Design",
    phone: "+91 98490 11202",
    address: "18th Main, Indiranagar HAL 2nd Stage, Bengaluru, Karnataka 560038",
    emergencyName: "Lakshmi Krishnamurthy",
    emergencyRelationship: "Mother",
    emergencyPhone: "+91 98490 99002",
    joinedMonthsAgo: 10,
    skills: ["Design Systems", "Product Strategy", "Figma", "Accessibility", "UX Audits"],
    projects: ["Design System Refresh", "Employee Portal UX"],
    feminine: true,
  },

  // 13 Employee Members (7 in Core Platform under Team Lead 1, 6 in Product Experience under Team Lead 2)
  {
    role: "employee",
    label: "Employee 1",
    email: "arjun.sharma@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0103`,
    firstName: "Arjun",
    lastName: "Sharma",
    fullName: "Arjun Sharma",
    employmentType: "employee",
    position: "Senior Software Engineer",
    department: "Engineering",
    team: "Core Platform",
    workMode: "hybrid",
    education: "B.Tech Information Technology",
    phone: "+91 98490 11203",
    address: "Flat 402, Kondapur Botanical Enclave, Hyderabad, Telangana 500084",
    emergencyName: "Rajesh Sharma",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99003",
    joinedMonthsAgo: 9,
    skills: ["React", "TypeScript", "PostgreSQL", "Performance"],
    projects: ["Attendance Analytics Engine", "MetaMinds Platform v2"],
    feminine: false,
  },
  {
    role: "employee",
    label: "Employee 2",
    email: "priya.nair@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0104`,
    firstName: "Priya",
    lastName: "Nair",
    fullName: "Priya Nair",
    employmentType: "employee",
    position: "Frontend Engineer",
    department: "Engineering",
    team: "Core Platform",
    workMode: "hybrid",
    education: "B.E. Computer Science",
    phone: "+91 98490 11204",
    address: "Villa 14, Panampilly Nagar, Kochi, Kerala 682036",
    emergencyName: "Suresh Nair",
    emergencyRelationship: "Brother",
    emergencyPhone: "+91 98490 99004",
    joinedMonthsAgo: 9,
    skills: ["React", "CSS Grid", "Accessibility", "Vite"],
    projects: ["Work Hours Visualization", "Responsive Mobile Shell"],
    feminine: true,
  },
  {
    role: "employee",
    label: "Employee 3",
    email: "karthik.reddy@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0105`,
    firstName: "Karthik",
    lastName: "Reddy",
    fullName: "Karthik Reddy",
    employmentType: "employee",
    position: "Backend Developer",
    department: "Engineering",
    team: "Core Platform",
    workMode: "onsite",
    education: "B.Tech Computer Science",
    phone: "+91 98490 11205",
    address: "Road No. 12, Banjara Hills, Hyderabad, Telangana 500034",
    emergencyName: "Padma Reddy",
    emergencyRelationship: "Mother",
    emergencyPhone: "+91 98490 99005",
    joinedMonthsAgo: 8,
    skills: ["Node.js", "SQLite", "EmailJS", "TOTP Security"],
    projects: ["Authenticator & MFA", "Email Delivery Pipeline"],
    feminine: false,
  },
  {
    role: "employee",
    label: "Employee 4",
    email: "sneha.kulkarni@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0106`,
    firstName: "Sneha",
    lastName: "Kulkarni",
    fullName: "Sneha Kulkarni",
    employmentType: "employee",
    position: "QA Automation Engineer",
    department: "Quality & DevOps",
    team: "Core Platform",
    workMode: "hybrid",
    education: "B.E. Electronics & Telecom",
    phone: "+91 98490 11206",
    address: "21 Kothrud Paud Road, Pune, Maharashtra 411038",
    emergencyName: "Anil Kulkarni",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99006",
    joinedMonthsAgo: 8,
    skills: ["Playwright", "E2E Testing", "API Contract QA", "Regression Suites"],
    projects: ["Playwright Portal Suite", "Calendar Policy QA"],
    feminine: true,
  },
  {
    role: "employee",
    label: "Employee 5",
    email: "rohan.deshmukh@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0107`,
    firstName: "Rohan",
    lastName: "Deshmukh",
    fullName: "Rohan Deshmukh",
    employmentType: "employee",
    position: "DevOps Engineer",
    department: "Quality & DevOps",
    team: "Core Platform",
    workMode: "remote",
    education: "B.Tech Cloud Systems",
    phone: "+91 98490 11207",
    address: "Sector 7, Viman Nagar, Pune, Maharashtra 411014",
    emergencyName: "Manisha Deshmukh",
    emergencyRelationship: "Spouse",
    emergencyPhone: "+91 98490 99007",
    joinedMonthsAgo: 7,
    skills: ["CI/CD", "Linux", "Backups", "Monitoring"],
    projects: ["Zero-Downtime Releases", "Backup Automation"],
    feminine: false,
  },
  {
    role: "employee",
    label: "Employee 6",
    email: "divya.menon@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0108`,
    firstName: "Divya",
    lastName: "Menon",
    fullName: "Divya Menon",
    employmentType: "employee",
    position: "Cloud Platform Engineer",
    department: "Engineering",
    team: "Core Platform",
    workMode: "hybrid",
    education: "M.Sc Software Systems",
    phone: "+91 98490 11208",
    address: "29 Jubilee Hills Checkpost Road, Hyderabad, Telangana 500033",
    emergencyName: "Govind Menon",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99008",
    joinedMonthsAgo: 7,
    skills: ["Distributed Systems", "Encryption", "SQLite WAL", "Node.js"],
    projects: ["Encrypted Document Vault", "Audit Log Hardening"],
    feminine: true,
  },
  {
    role: "employee",
    label: "Employee 7 (Intern)",
    email: "aditya.verma@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0109`,
    firstName: "Aditya",
    lastName: "Verma",
    fullName: "Aditya Verma",
    employmentType: "intern",
    position: "Software Engineering Intern",
    department: "Engineering",
    team: "Core Platform",
    workMode: "onsite",
    education: "B.Tech Final Year CS",
    phone: "+91 98490 11209",
    address: "110 Gachibowli Telecom Nagar, Hyderabad, Telangana 500032",
    emergencyName: "Sunita Verma",
    emergencyRelationship: "Mother",
    emergencyPhone: "+91 98490 99009",
    joinedMonthsAgo: 7,
    skills: ["TypeScript", "React", "Unit Testing"],
    projects: ["Notification Sound Service", "Help Center Content"],
    feminine: false,
  },
  {
    role: "employee",
    label: "Employee 8",
    email: "ananya.iyer@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0110`,
    firstName: "Ananya",
    lastName: "Iyer",
    fullName: "Ananya Iyer",
    employmentType: "employee",
    position: "Senior Product Designer",
    department: "Product & Design",
    team: "Product Experience",
    workMode: "hybrid",
    education: "M.Des Visual Communication",
    phone: "+91 98490 11210",
    address: "4th Block, Jayanagar, Bengaluru, Karnataka 560011",
    emergencyName: "Raghavan Iyer",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99010",
    joinedMonthsAgo: 9,
    skills: ["Figma", "Poppins Typography", "Component Tokens", "Prototyping"],
    projects: ["MetaMinds UI System", "Topbar Minimal Redesign"],
    feminine: true,
  },
  {
    role: "employee",
    label: "Employee 9",
    email: "siddharth.joshi@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0111`,
    firstName: "Siddharth",
    lastName: "Joshi",
    fullName: "Siddharth Joshi",
    employmentType: "employee",
    position: "UI/UX Engineer",
    department: "Product & Design",
    team: "Product Experience",
    workMode: "hybrid",
    education: "B.Tech Computer Engineering",
    phone: "+91 98490 11211",
    address: "Flat 9B, Koramangala 4th Block, Bengaluru, Karnataka 560034",
    emergencyName: "Deepak Joshi",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99011",
    joinedMonthsAgo: 8,
    skills: ["CSS Architecture", "SVG Charts", "React", "Motion Design"],
    projects: ["Planned Absences Timeline", "Lollipop Chart Responsive"],
    feminine: false,
  },
  {
    role: "employee",
    label: "Employee 10",
    email: "kavya.rajagopal@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0112`,
    firstName: "Kavya",
    lastName: "Rajagopal",
    fullName: "Kavya Rajagopal",
    employmentType: "employee",
    position: "Product Analyst",
    department: "Product & Design",
    team: "Product Experience",
    workMode: "onsite",
    education: "MBA Business Analytics",
    phone: "+91 98490 11212",
    address: "17 Besant Nagar 2nd Avenue, Chennai, Tamil Nadu 600090",
    emergencyName: "Narayanan Rajagopal",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99012",
    joinedMonthsAgo: 8,
    skills: ["Product Metrics", "SQL", "Attendance Analytics", "Reporting"],
    projects: ["Workforce KPI Benchmark", "Leave Utilization Study"],
    feminine: true,
  },
  {
    role: "employee",
    label: "Employee 11",
    email: "nikhil.kapoor@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0113`,
    firstName: "Nikhil",
    lastName: "Kapoor",
    fullName: "Nikhil Kapoor",
    employmentType: "employee",
    position: "Data Visualization Specialist",
    department: "Engineering",
    team: "Product Experience",
    workMode: "remote",
    education: "B.S. Data Science",
    phone: "+91 98490 11213",
    address: "DLF Phase 4, Gurugram, Haryana 122009",
    emergencyName: "Alka Kapoor",
    emergencyRelationship: "Mother",
    emergencyPhone: "+91 98490 99013",
    joinedMonthsAgo: 7,
    skills: ["Recharts", "SVG Data Viz", "Analytics Pipelines", "TypeScript"],
    projects: ["Workforce Attendance Trends", "Daily Work Hours Chart"],
    feminine: false,
  },
  {
    role: "employee",
    label: "Employee 12",
    email: "pooja.hegde@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0114`,
    firstName: "Pooja",
    lastName: "Hegde",
    fullName: "Pooja Hegde",
    employmentType: "employee",
    position: "UX Researcher",
    department: "Product & Design",
    team: "Product Experience",
    workMode: "hybrid",
    education: "M.A. Human-Centered Design",
    phone: "+91 98490 11214",
    address: "12 Sadashivanagar, Bengaluru, Karnataka 560080",
    emergencyName: "Prakash Hegde",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99014",
    joinedMonthsAgo: 7,
    skills: ["User Interviews", "Usability Testing", "Onboarding Flows"],
    projects: ["4-Step Onboarding Study", "Authenticator UX Feedback"],
    feminine: true,
  },
  {
    role: "employee",
    label: "Employee 13 (Intern)",
    email: "tanvi.chatterjee@demo.local",
    password: EMP_DEMO_PASSWORD,
    employeeId: `MM-${currentYear}-0115`,
    firstName: "Tanvi",
    lastName: "Chatterjee",
    fullName: "Tanvi Chatterjee",
    employmentType: "intern",
    position: "Product Design Intern",
    department: "Product & Design",
    team: "Product Experience",
    workMode: "hybrid",
    education: "B.Des Visual Design",
    phone: "+91 98490 11215",
    address: "Salt Lake Sector 3, Kolkata, West Bengal 700106",
    emergencyName: "Subrata Chatterjee",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98490 99015",
    joinedMonthsAgo: 7,
    skills: ["UI Kits", "Figma", "Iconography", "Illustration"],
    projects: ["Custom Select Controls", "Future Events Cards"],
    feminine: true,
  },
];

const workReportTemplates = [
  "Implemented API route validation updates, reviewed pull requests, and verified database migrations.",
  "Completed component UI refinement, verified responsive breakpoints, and resolved edge-case layout alignment.",
  "Authored integration checks, investigated session behavior, and documented edge cases with the team lead.",
  "Refactored dashboard state updates, optimized analytics query performance, and tested portal roles.",
  "Conducted sprint walkthrough, refined Figma tokens, and synced upcoming milestone deliverables.",
  "Reviewed production readiness checklist, validated email notification delivery flow, and closed assigned sub-tasks.",
];

const earlyCheckoutNotes = [
  "Scheduled evening dental appointment after wrapping sprint tasks.",
  "Attending family commitment; all assigned daily deliverables completed.",
  "Leaving early for scheduled medical consultation; updates shared in Team Work.",
];

const holidaysRows = db.prepare("SELECT holiday_date, name FROM company_holidays").all();
const holidaysMap = new Map(holidaysRows.map((row) => [row.holiday_date, row.name || "Company Holiday"]));
const holidaysSet = new Set(holidaysRows.map((row) => row.holiday_date));

const userRows = [];
const employeeRecords = [];

try {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [key, value] of [
      ["timezone", TIMEZONE],
      ["scheduled_start", "10:00"],
      ["scheduled_end", "18:00"],
      ["late_grace_minutes", "15"],
      ["expected_working_minutes", "480"],
      ["attendance_policy_confirmed", "true"],
      ["annual_paid_leave_days", "18"],
      ["company_branch", "Head Office"],
    ]) {
      db.prepare("INSERT OR REPLACE INTO company_settings(key, value) VALUES (?, ?)").run(key, value);
    }
    db.prepare("DELETE FROM company_settings WHERE key = 'mail_provider' AND value = 'demo'").run();
    for (const [key, value] of [
      ["emailjs_from_name", "MetaMinds Pvt. Ltd."],
      ["emailjs_from_email", "vijaykumaryenuganti1@gmail.com"],
      ["ceo_notification_email", "vijaykumaryenuganti1@gmail.com"],
    ]) {
      db.prepare("INSERT OR IGNORE INTO company_settings(key, value) VALUES (?, ?)").run(key, value);
    }

    for (const leaveType of [
      ["Sick leave", 0],
      ["Casual leave", 1],
      ["Personal leave request", 0],
      ["Annual leave", 1],
      ["Unpaid leave", 0],
    ]) {
      db.prepare("INSERT OR IGNORE INTO leave_types(name, paid, active) VALUES (?, ?, 1)")
        .run(leaveType[0], leaveType[1]);
    }
    const leaveTypesByName = new Map(
      db.prepare("SELECT id, name FROM leave_types").all().map((row) => [row.name, row.id]),
    );

    const insertDept = db.prepare("INSERT OR IGNORE INTO departments(name) VALUES (?)");
    for (const deptName of ["Engineering", "Product & Design", "Quality & DevOps"]) {
      insertDept.run(deptName);
    }
    const deptsByName = new Map(
      db.prepare("SELECT id, name FROM departments").all().map((row) => [row.name, row.id]),
    );

    const insertTeam = db.prepare("INSERT INTO teams(name, department_id) VALUES (?, ?)");
    insertTeam.run("Core Platform", deptsByName.get("Engineering"));
    insertTeam.run("Product Experience", deptsByName.get("Product & Design"));
    const teamsByName = new Map(
      db.prepare("SELECT id, name FROM teams").all().map((row) => [row.name, row.id]),
    );

    // 1. Insert CEO account
    const ceoRes = db.prepare(`
      INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)
    `).run(leadershipLogins[0].email, hashPassword(leadershipLogins[0].password));
    const ceoUserId = Number(ceoRes.lastInsertRowid);
    userRows.push({ ...leadershipLogins[0], userId: ceoUserId });

    // 2. Insert 2 Team Leads + 13 Employees with full profiles, teams, contacts, skills
    const insertUser = db.prepare(`
      INSERT INTO users(email, password_hash, role, active, totp_confirmed)
      VALUES (?, ?, ?, 1, 0)
    `);
    const insertEmployee = db.prepare(`
      INSERT INTO employees(
        user_id, employee_id, full_name, first_name, last_name, phone,
        education, work_mode, employment_type, position,
        department_id, team_id, proposed_joining_date, photo_url
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertTeamMember = db.prepare("INSERT INTO team_members(team_id, employee_id) VALUES (?, ?)");
    const insertSelfProfile = db.prepare(`
      INSERT INTO employee_self_profiles(employee_id, phone, address, emergency_name, emergency_relationship, emergency_phone)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertEmergencyContact = db.prepare(`
      INSERT INTO employee_emergency_contacts(employee_id, name, relationship, phone)
      VALUES (?, ?, ?, ?)
    `);
    const insertSkill = db.prepare("INSERT OR IGNORE INTO employee_skills(employee_id, skill) VALUES (?, ?)");

    for (let idx = 0; idx < staffProfiles.length; idx += 1) {
      const profile = staffProfiles[idx];
      const userId = Number(insertUser.run(profile.email, hashPassword(profile.password), profile.role).lastInsertRowid);
      const teamId = teamsByName.get(profile.team);
      const departmentId = deptsByName.get(profile.department);
      const joiningDate = addMonthsIso(today, -profile.joinedMonthsAgo);
      const photoUrl = pickProfilePhotoUrl(profile);

      const empRowId = Number(
        insertEmployee.run(
          userId,
          profile.employeeId,
          profile.fullName,
          profile.firstName,
          profile.lastName,
          profile.phone,
          profile.education,
          profile.workMode,
          profile.employmentType,
          profile.position,
          departmentId,
          teamId,
          joiningDate,
          photoUrl,
        ).lastInsertRowid,
      );

      insertTeamMember.run(teamId, empRowId);
      insertSelfProfile.run(
        empRowId,
        profile.phone,
        profile.address,
        profile.emergencyName,
        profile.emergencyRelationship,
        profile.emergencyPhone,
      );
      insertEmergencyContact.run(
        empRowId,
        profile.emergencyName,
        profile.emergencyRelationship,
        profile.emergencyPhone,
      );
      for (const skill of profile.skills) {
        insertSkill.run(empRowId, skill);
      }

      employeeRecords.push({
        ...profile,
        userId,
        employeeRowId: empRowId,
        teamId,
        departmentId,
        joiningDate,
        photoUrl,
      });
    }

    db.prepare(`
      INSERT INTO employee_id_year_sequences(year, next_value) VALUES (?, 116)
      ON CONFLICT(year) DO UPDATE SET next_value = MAX(next_value, excluded.next_value)
    `).run(currentYear);

    // 3. Approved historical onboarding applications (shows populated Recent Applications panel)
    const insertApp = db.prepare(`
      INSERT INTO employee_applications(
        reference, full_name, email, mobile, employment_type, position, department,
        proposed_joining_date, education, privacy_acknowledged_at, status,
        reviewed_by, reviewed_at, email_verified_at, phone_verified_at,
        first_name, last_name, phone, work_mode, address,
        emergency_name, emergency_relationship, emergency_phone, photo_url, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const recentOnboarded = employeeRecords.slice(4, 9);
    for (let i = 0; i < recentOnboarded.length; i += 1) {
      const emp = recentOnboarded[i];
      const reviewIso = `${addDaysIso(emp.joiningDate, -5)}T11:30:00.000Z`;
      insertApp.run(
        `MM-APP-${currentYear}-0${i + 1}`,
        emp.fullName,
        emp.email,
        emp.phone,
        emp.employmentType,
        emp.position,
        emp.department,
        emp.joiningDate,
        emp.education,
        reviewIso,
        ceoUserId,
        reviewIso,
        reviewIso,
        reviewIso,
        emp.firstName,
        emp.lastName,
        emp.phone,
        emp.workMode,
        emp.address,
        emp.emergencyName,
        emp.emergencyRelationship,
        emp.emergencyPhone,
        emp.photoUrl,
        reviewIso,
      );
    }

    // 4. Leave requests over the 6-month window (historical approved/rejected + near-today & upcoming pending/approved)
    const teamLead1UserId = employeeRecords[0].userId;
    const teamLead2UserId = employeeRecords[1].userId;
    const approvedLeaveDayLookup = new Map(); // employeeRowId -> Set(YYYY-MM-DD)
    for (const emp of employeeRecords) approvedLeaveDayLookup.set(emp.employeeRowId, new Set());

    const findNearestWorkingDate = (approxDate, maxAdvance = 10) => {
      for (let d = 0; d <= maxAdvance; d += 1) {
        const candidate = addDaysIso(approxDate, d);
        if (evaluateAttendanceDayPolicy(candidate, holidaysMap).isWorkingDay) return candidate;
      }
      return approxDate;
    };

    const insertLeave = db.prepare(`
      INSERT INTO leave_requests(
        employee_id, leave_type_id, start_date, end_date, reason, status,
        reviewed_by, reviewed_at, created_at, working_days_count, pay_treatment,
        requires_ceo_approval, excess_days, ceo_decision_notes, policy_mode, reason_category, exemption_day
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertLeaveApproval = db.prepare(`
      INSERT INTO leave_approvals(leave_request_id, reviewer_user_id, decision, reason, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    const seedLeaveItem = ({
      emp,
      typeName,
      startOffsetDays,
      spanWorkingDays = 1,
      status = "approved",
      reason,
      policyMode = "legacy",
      reasonCategory = null,
      exemptionDay = 0,
      payTreatment = "full_paid",
    }) => {
      const startDate = findNearestWorkingDate(addDaysIso(today, startOffsetDays));
      let endDate = startDate;
      let added = 1;
      while (added < spanWorkingDays) {
        endDate = addDaysIso(endDate, 1);
        if (evaluateAttendanceDayPolicy(endDate, holidaysMap).isWorkingDay) added += 1;
      }
      const workingDays = countWorkingDays(startDate, endDate, holidaysSet);
      if (workingDays < 1) return;

      // Avoid double-seeding overlapping leave for the same employee
      for (let cursor = startDate; cursor <= endDate; cursor = addDaysIso(cursor, 1)) {
        if (approvedLeaveDayLookup.get(emp.employeeRowId).has(cursor)) return;
      }

      const reviewerId = policyMode === "personal" || emp.role === "team_lead"
        ? ceoUserId
        : (emp.team === "Core Platform" ? teamLead1UserId : teamLead2UserId);
      const reviewedAt = status === "pending" ? null : `${addDaysIso(startDate, -2)}T09:15:00.000Z`;
      const createdAt = `${addDaysIso(startDate, -4)}T06:45:00.000Z`;

      const leaveId = Number(
        insertLeave.run(
          emp.employeeRowId,
          leaveTypesByName.get(typeName),
          startDate,
          endDate,
          reason,
          status,
          status === "pending" ? null : reviewerId,
          reviewedAt,
          createdAt,
          workingDays,
          policyMode === "personal" ? null : payTreatment,
          policyMode === "personal" && !exemptionDay ? 1 : 0,
          0,
          status === "approved" && reviewedAt ? "Approved as scheduled." : (status === "rejected" ? "Sprint deadline overlap." : null),
          policyMode,
          reasonCategory,
          exemptionDay,
        ).lastInsertRowid,
      );

      if (status !== "pending") {
        insertLeaveApproval.run(leaveId, reviewerId, status, status === "rejected" ? "Critical release coverage required." : null, reviewedAt);
      }
      if (status === "approved") {
        for (let cursor = startDate; cursor <= endDate; cursor = addDaysIso(cursor, 1)) {
          if (evaluateAttendanceDayPolicy(cursor, holidaysMap).isWorkingDay) {
            approvedLeaveDayLookup.get(emp.employeeRowId).add(cursor);
          }
        }
      }
      return {
        leaveId,
        emp,
        typeName,
        startDate,
        endDate,
        workingDays,
        status,
        reason,
        policyMode,
        reasonCategory,
        exemptionDay,
      };
    };

    // Historical 6-month leaves spread across staff
    const leaveSeeds = [
      { idx: 2, typeName: "Sick leave", offset: -162, span: 1, status: "approved", reason: "Seasonal viral recovery rest day", payTreatment: "unpaid" },
      { idx: 4, typeName: "Casual leave", offset: -149, span: 2, status: "approved", reason: "Family wedding travel out of town", payTreatment: "full_paid" },
      { idx: 7, typeName: "Annual leave", offset: -134, span: 3, status: "approved", reason: "Planned annual family vacation", payTreatment: "full_paid" },
      { idx: 9, typeName: "Personal leave request", offset: -120, span: 1, status: "approved", reason: "Personal work: Bank & passport renewal", policyMode: "personal", reasonCategory: "personal", exemptionDay: 1 },
      { idx: 5, typeName: "Sick leave", offset: -108, span: 1, status: "approved", reason: "Migraine and medical rest", payTreatment: "unpaid" },
      { idx: 11, typeName: "Casual leave", offset: -95, span: 2, status: "approved", reason: "Attending sister graduation ceremony", payTreatment: "full_paid" },
      { idx: 3, typeName: "Annual leave", offset: -82, span: 2, status: "approved", reason: "Hill station break with family", payTreatment: "full_paid" },
      { idx: 13, typeName: "Casual leave", offset: -71, span: 1, status: "rejected", reason: "Short travel break", payTreatment: "full_paid" },
      { idx: 6, typeName: "Sick leave", offset: -58, span: 2, status: "approved", reason: "High fever rest", payTreatment: "unpaid" },
      { idx: 10, typeName: "Personal leave request", offset: -47, span: 1, status: "approved", reason: "Festival / occasion: Family Puja", policyMode: "personal", reasonCategory: "festival", exemptionDay: 1 },
      { idx: 0, typeName: "Casual leave", offset: -36, span: 1, status: "approved", reason: "Home registration paperwork", payTreatment: "full_paid" },
      { idx: 12, typeName: "Annual leave", offset: -26, span: 2, status: "approved", reason: "Extended hometown visit", payTreatment: "full_paid" },
      { idx: 8, typeName: "Personal leave request", offset: -14, span: 1, status: "approved", reason: "Personal work: University exam submission", policyMode: "personal", reasonCategory: "personal", exemptionDay: 1 },
      // Recent / active Planned Absences window leaves
      { idx: 5, typeName: "Sick leave", offset: -4, span: 2, status: "approved", reason: "Medical recovery rest", payTreatment: "unpaid" },
      { idx: 11, typeName: "Annual leave", offset: -2, span: 2, status: "approved", reason: "Planned family trip", payTreatment: "full_paid" },
      // Pending upcoming leaves for CEO & Team Leads to review
      { idx: 3, typeName: "Personal leave request", offset: 3, span: 2, status: "pending", reason: "Travel: Outstation wedding ceremony", policyMode: "personal", reasonCategory: "travel", exemptionDay: 0 },
      { idx: 9, typeName: "Personal leave request", offset: 5, span: 1, status: "pending", reason: "Medical / health: Specialist checkup", policyMode: "personal", reasonCategory: "medical", exemptionDay: 0 },
      { idx: 6, typeName: "Casual leave", offset: 8, span: 1, status: "pending", reason: "Home relocation support day", payTreatment: "full_paid" },
      { idx: 14, typeName: "Annual leave", offset: 4, span: 2, status: "approved", reason: "Semester break travel", payTreatment: "full_paid" },
    ];
    const seededPendingLeaves = [];
    for (const seed of leaveSeeds) {
      const emp = employeeRecords[seed.idx];
      if (!emp) continue;
      const seeded = seedLeaveItem({
        emp,
        typeName: seed.typeName,
        startOffsetDays: seed.offset,
        spanWorkingDays: seed.span,
        status: seed.status,
        reason: seed.reason,
        policyMode: seed.policyMode || "legacy",
        reasonCategory: seed.reasonCategory || null,
        exemptionDay: seed.exemptionDay || 0,
        payTreatment: seed.payTreatment || "full_paid",
      });
      if (seeded && seeded.status === "pending") {
        seededPendingLeaves.push(seeded);
      }
    }

    // 5. 6 months of working-day attendance + breaks + daily work reports
    const insertAttendance = db.prepare(`
      INSERT INTO attendance_records(
        employee_id, attendance_date, check_in, check_out, worked_minutes,
        checkout_reason, checkout_note, break_minutes, status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertBreak = db.prepare(`
      INSERT INTO attendance_breaks(attendance_record_id, break_start, break_end)
      VALUES (?, ?, ?)
    `);
    const insertReport = db.prepare(`
      INSERT INTO daily_work_reports(
        employee_id, attendance_record_id, work_date, work_summary, project_reference, blockers, submitted_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const todayPolicy = evaluateAttendanceDayPolicy(today, holidaysMap);
    const workingDates = [];
    for (let cursor = historyStartDate; cursor <= today; cursor = addDaysIso(cursor, 1)) {
      if (evaluateAttendanceDayPolicy(cursor, holidaysMap).isWorkingDay) {
        workingDates.push(cursor);
      }
    }

    let attendanceRowCount = 0;
    let breakRowCount = 0;
    let reportRowCount = 0;

    for (let dayIdx = 0; dayIdx < workingDates.length; dayIdx += 1) {
      const dateStr = workingDates[dayIdx];
      const isToday = dateStr === today && todayPolicy.isWorkingDay;
      const daysFromEnd = workingDates.length - 1 - dayIdx;

      for (let empIdx = 0; empIdx < employeeRecords.length; empIdx += 1) {
        const emp = employeeRecords[empIdx];
        if (dateStr < emp.joiningDate) continue;
        if (approvedLeaveDayLookup.get(emp.employeeRowId).has(dateStr)) continue;

        const rAbsent = seededUnit(empIdx + 1, dayIdx + 1, 1);
        const rLate = seededUnit(empIdx + 1, dayIdx + 1, 2);
        const rEarly = seededUnit(empIdx + 1, dayIdx + 1, 3);
        const rBreak = seededUnit(empIdx + 1, dayIdx + 1, 4);
        const rReport = seededUnit(empIdx + 1, dayIdx + 1, 5);

        if (!isToday && rAbsent < 0.035) {
          // Occasional realistic unscheduled absence on past working days (~3.5%)
          continue;
        }

        if (isToday) {
          // Current day realistic state if today is a working day
          const nowMin = Number(nowTime.slice(0, 2)) * 60 + Number(nowTime.slice(3, 5));
          if (nowMin < 10 * 60) continue; // before shift start
          if (empIdx === 12) continue; // 1 staff absent today

          const isLateToday = empIdx === 4 || empIdx === 8 || empIdx === 10;
          const rawCheckInMin = isLateToday
            ? Math.min(nowMin - 5, 10 * 60 + 24 + (empIdx % 3) * 11)
            : 9 * 60 + 46 + (empIdx % 25);
          if (rawCheckInMin >= nowMin) continue;

          const checkInIso = localDateTimeToUtc(dateStr, formatHHMM(rawCheckInMin), TIMEZONE).toISOString();
          const lunchFinished = nowMin >= 14 * 60 + 15;
          const currentlyOnBreak = !lunchFinished && nowMin >= 13 * 60 + 20 && (empIdx === 3 || empIdx === 9);
          const breakDur = lunchFinished ? 30 + (empIdx % 10) : 0;

          if (nowMin >= 18 * 60 + 30) {
            const checkOutMin = Math.min(nowMin - 2, 18 * 60 + 5 + (empIdx % 35));
            const checkOutIso = localDateTimeToUtc(dateStr, formatHHMM(checkOutMin), TIMEZONE).toISOString();
            const worked = workedMinutes(checkInIso, checkOutIso, breakDur);
            const recId = Number(
              insertAttendance.run(
                emp.employeeRowId,
                dateStr,
                checkInIso,
                checkOutIso,
                worked,
                "workday_complete",
                null,
                breakDur,
                "completed",
              ).lastInsertRowid,
            );
            attendanceRowCount += 1;
            const bStart = localDateTimeToUtc(dateStr, "13:15", TIMEZONE).toISOString();
            const bEnd = localDateTimeToUtc(dateStr, formatHHMM(13 * 60 + 15 + breakDur), TIMEZONE).toISOString();
            insertBreak.run(recId, bStart, bEnd);
            breakRowCount += 1;
            insertReport.run(
              emp.employeeRowId,
              recId,
              dateStr,
              workReportTemplates[(dayIdx + empIdx) % workReportTemplates.length],
              emp.projects[dayIdx % emp.projects.length],
              "",
              checkOutIso,
            );
            reportRowCount += 1;
          } else {
            const recId = Number(
              insertAttendance.run(
                emp.employeeRowId,
                dateStr,
                checkInIso,
                null,
                null,
                null,
                null,
                breakDur,
                currentlyOnBreak ? "on_break" : "active",
              ).lastInsertRowid,
            );
            attendanceRowCount += 1;
            if (lunchFinished) {
              const bStart = localDateTimeToUtc(dateStr, "13:15", TIMEZONE).toISOString();
              const bEnd = localDateTimeToUtc(dateStr, formatHHMM(13 * 60 + 15 + breakDur), TIMEZONE).toISOString();
              insertBreak.run(recId, bStart, bEnd);
              breakRowCount += 1;
            } else if (currentlyOnBreak) {
              const bStart = localDateTimeToUtc(dateStr, "13:15", TIMEZONE).toISOString();
              insertBreak.run(recId, bStart, null);
              breakRowCount += 1;
            }
          }
          continue;
        }

        // Historical working day
        const isLate = rLate < 0.13;
        const isEarly = !isLate && rEarly < 0.05;
        const checkInMin = isLate
          ? 10 * 60 + 21 + Math.floor(rLate * 35)
          : 9 * 60 + 44 + Math.floor(rLate * 28);
        const breakMin = 25 + Math.floor(rBreak * 21); // 25..45 min break
        const checkOutMin = isEarly
          ? 16 * 60 + 10 + Math.floor(rEarly * 55)
          : (isLate ? 18 * 60 + 25 + Math.floor(rBreak * 40) : 18 * 60 + 2 + Math.floor(rBreak * 48));

        const checkInIso = localDateTimeToUtc(dateStr, formatHHMM(checkInMin), TIMEZONE).toISOString();
        const checkOutIso = localDateTimeToUtc(dateStr, formatHHMM(checkOutMin), TIMEZONE).toISOString();
        const worked = workedMinutes(checkInIso, checkOutIso, breakMin);
        const reason = isEarly ? "leaving_early" : "workday_complete";
        const note = isEarly ? earlyCheckoutNotes[(dayIdx + empIdx) % earlyCheckoutNotes.length] : null;

        const recId = Number(
          insertAttendance.run(
            emp.employeeRowId,
            dateStr,
            checkInIso,
            checkOutIso,
            worked,
            reason,
            note,
            breakMin,
            "completed",
          ).lastInsertRowid,
        );
        attendanceRowCount += 1;

        const breakStartMin = 13 * 60 + 10 + (empIdx % 4) * 5;
        insertBreak.run(
          recId,
          localDateTimeToUtc(dateStr, formatHHMM(breakStartMin), TIMEZONE).toISOString(),
          localDateTimeToUtc(dateStr, formatHHMM(breakStartMin + breakMin), TIMEZONE).toISOString(),
        );
        breakRowCount += 1;

        if (!isEarly && (daysFromEnd < 10 || rReport < 0.6)) {
          insertReport.run(
            emp.employeeRowId,
            recId,
            dateStr,
            workReportTemplates[(dayIdx + empIdx) % workReportTemplates.length],
            emp.projects[(dayIdx + empIdx) % emp.projects.length],
            (dayIdx + empIdx) % 17 === 0 ? "Waiting on staging environment sign-off." : "",
            checkOutIso,
          );
          reportRowCount += 1;
        }
      }
    }

    // 6. 6 months of Team Work tasks (historical completed + active sprint + upcoming) + sample deliverables
    const insertTask = db.prepare(`
      INSERT INTO team_tasks(
        team_id, title, description, priority, status, due_date,
        assigned_to, created_by, created_at, updated_at, completed_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertSubmission = db.prepare(`
      INSERT INTO team_task_submissions(
        task_id, submitted_by, relative_path, file_name, mime_type, size_bytes, data_url, note, created_at
      )
      VALUES (?, ?, ?, ?, 'text/plain', ?, ?, ?, ?)
    `);

    const taskSeeds = [
      { idx: 2, by: teamLead1UserId, title: "Stabilize SQLite WAL backup rotation", desc: "Add checksum verification for nightly workspace snapshots.", priority: "high", status: "completed", dueOffset: -140 },
      { idx: 3, by: teamLead1UserId, title: "Implement responsive topbar & navigation tokens", desc: "Ensure desktop, tablet, and mobile header bars pass zero-overflow rules.", priority: "normal", status: "completed", dueOffset: -115 },
      { idx: 4, by: teamLead1UserId, title: "EmailJS & SMTP fallback mail delivery flow", desc: "Integrate dual-provider configuration in Company Settings and outbox worker.", priority: "urgent", status: "completed", dueOffset: -90 },
      { idx: 5, by: teamLead1UserId, title: "Expand Playwright attendance day policy tests", desc: "Cover Sunday, Second Saturday, and configured Indian holidays.", priority: "high", status: "completed", dueOffset: -64 },
      { idx: 6, by: ceoUserId, title: "Zero-downtime release checklist automation", desc: "Automate pre-flight port checks and process cleanup on Windows and Linux.", priority: "normal", status: "completed", dueOffset: -35 },
      { idx: 7, by: teamLead1UserId, title: "Harden encrypted KYC document retrieval", desc: "Verify AEAD authentication tags on CEO application document viewer.", priority: "high", status: "completed", dueOffset: -18 },
      { idx: 8, by: teamLead1UserId, title: "Configure web audio notification cues", desc: "Trigger chime alert on new task assignments and company events.", priority: "normal", status: "completed", dueOffset: -8 },
      { idx: 9, by: teamLead2UserId, title: "Audit Poppins typography scale across portals", desc: "Harmonize heading weights across Overview, Directory, and Settings.", priority: "normal", status: "completed", dueOffset: -125 },
      { idx: 10, by: teamLead2UserId, title: "Build interactive Planned Absences timeline grid", desc: "Render approved leaves and weekend overlays with keyboard scrolling.", priority: "high", status: "completed", dueOffset: -74 },
      { idx: 11, by: ceoUserId, title: "Prepare 6-month workforce attendance benchmark", desc: "Summarize late-arrival trend after 10:15 AM grace policy rollout.", priority: "normal", status: "completed", dueOffset: -42 },
      { idx: 12, by: teamLead2UserId, title: "Upgrade Avg. Work Hours lollipop SVG scaling", desc: "Add ResizeObserver edge-to-edge fit with tooltip positioning.", priority: "high", status: "completed", dueOffset: -10 },
      { idx: 13, by: teamLead2UserId, title: "Conduct 4-step registration usability walkthrough", desc: "Collect onboarding friction notes for Aadhaar & PAN document upload.", priority: "normal", status: "completed", dueOffset: -28 },
      { idx: 14, by: teamLead2UserId, title: "Design role-tailored minimal topbar icon set", desc: "Craft consistent circular notification, status pill, and stack styles.", priority: "normal", status: "completed", dueOffset: -5 },
      // Active & upcoming tasks
      { idx: 2, by: teamLead1UserId, title: "Optimize 6-month attendance analytics caching", desc: "Profile SQL aggregates for 100+ employees and verify millisecond response.", priority: "high", status: "in_progress", dueOffset: 3 },
      { idx: 3, by: teamLead1UserId, title: "Verify mobile 390px chart header stacking", desc: "Audit flex column spacing across all Overview cards on narrow screens.", priority: "normal", status: "in_progress", dueOffset: 2 },
      { idx: 4, by: ceoUserId, title: "Configure production TOTP Authenticator audit alerts", desc: "Log office-hours MFA verification compliance and expiry metrics.", priority: "urgent", status: "assigned", dueOffset: 4 },
      { idx: 5, by: teamLead1UserId, title: "Automate leave overlap boundary regression tests", desc: "Test exemption day eligibility across holiday bridges.", priority: "normal", status: "assigned", dueOffset: 6 },
      { idx: 6, by: teamLead1UserId, title: "Review staging TLS certificate renewal pipeline", desc: "Coordinate SMTP & app origin checks before quarterly rotation.", priority: "high", status: "blocked", dueOffset: 5 },
      { idx: 9, by: teamLead2UserId, title: "Finalize Q1 Design System component specs", desc: "Publish updated card elevation and Focus-Visible tokens for devs.", priority: "high", status: "in_progress", dueOffset: 3 },
      { idx: 10, by: teamLead2UserId, title: "Polish Team Lead Settings navigation sticky layout", desc: "Ensure left menu scrolls smoothly beside workspace preferences.", priority: "normal", status: "assigned", dueOffset: 7 },
      { idx: 12, by: ceoUserId, title: "Monthly executive attendance & punctuality digest", desc: "Compile December punctuality & work-hours breakdown for leadership review.", priority: "normal", status: "assigned", dueOffset: 9 },
    ];

    for (const item of taskSeeds) {
      const emp = employeeRecords[item.idx];
      const dueDate = addDaysIso(today, item.dueOffset);
      const createdAt = `${addDaysIso(dueDate, -7)}T05:30:00.000Z`;
      const completedAt = item.status === "completed" ? `${addDaysIso(dueDate, -1)}T12:15:00.000Z` : null;
      const updatedAt = completedAt || `${today}T08:00:00.000Z`;
      const taskId = Number(
        insertTask.run(
          emp.teamId,
          item.title,
          item.desc,
          item.priority,
          item.status,
          dueDate,
          emp.employeeRowId,
          item.by,
          createdAt,
          updatedAt,
          completedAt,
        ).lastInsertRowid,
      );
      if (item.status === "completed") {
        const noteText = `Deliverable summary for ${item.title} verified on ${dueDate}.`;
        const b64 = Buffer.from(noteText, "utf8").toString("base64");
        insertSubmission.run(
          taskId,
          emp.employeeRowId,
          "notes/deliverable-summary.txt",
          "deliverable-summary.txt",
          Buffer.byteLength(noteText, "utf8"),
          `data:text/plain;base64,${b64}`,
          "Completed and verified against acceptance criteria.",
          completedAt,
        );
      }
    }

    // 7. Company & Team Events (past 6 months + upcoming Future Events)
    const insertEvent = db.prepare(`
      INSERT INTO company_events(title, description, event_date, start_time, end_time, audience, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const team1Audience = `team:${teamsByName.get("Core Platform")}`;
    const team2Audience = `team:${teamsByName.get("Product Experience")}`;
    const eventSeeds = [
      { title: "Q3 Architecture & Security Review", desc: "Quarterly platform walkthrough with Engineering & CEO.", offset: -92, start: "15:00", end: "16:30", audience: "all", by: ceoUserId },
      { title: "Core Platform API Performance Retro", desc: "Latency audit for dashboard & analytics endpoints.", offset: -45, start: "11:00", end: "12:00", audience: team1Audience, by: teamLead1UserId },
      { title: "Product Experience Design Critique", desc: "Review portal UX flows across desktop & mobile breakpoints.", offset: -19, start: "16:00", end: "17:00", audience: team2Audience, by: teamLead2UserId },
      // Upcoming events
      { title: "Sprint Showcase & Product Demo Day", desc: "End-of-year demo across Core Platform and Product Experience teams.", offset: 2, start: "16:00", end: "17:30", audience: "all", by: ceoUserId },
      { title: "Core Platform Architecture Sync", desc: "Review Q1 infrastructure & TOTP rollout priorities.", offset: 4, start: "11:30", end: "12:30", audience: team1Audience, by: teamLead1UserId },
      { title: "Product Design System Workshop", desc: "Align UI component spacing, charts, and accessibility guidelines.", offset: 6, start: "15:00", end: "16:00", audience: team2Audience, by: teamLead2UserId },
      { title: "Annual Townhall & 2027 Roadmap", desc: "Company milestones, team recognition, and holiday calendar preview.", offset: 14, start: "14:00", end: "15:30", audience: "all", by: ceoUserId },
    ];
    for (const ev of eventSeeds) {
      const eventDate = findNearestWorkingDate(addDaysIso(today, ev.offset));
      insertEvent.run(ev.title, ev.desc, eventDate, ev.start, ev.end, ev.audience, ev.by, `${today}T06:00:00.000Z`);
    }

    // 8. Notifications & Audit log records
    const insertNotif = db.prepare(`
      INSERT INTO notifications(user_id, category, title, message, read_at, actor_employee_id, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const pending of seededPendingLeaves) {
      const dateText = pending.startDate === pending.endDate
        ? pending.startDate
        : `${pending.startDate} to ${pending.endDate}`;
      const dayUnit = pending.workingDays === 1 ? "working day" : "working days";
      const leaveMeta = JSON.stringify({
        leaveRequestId: pending.leaveId,
        startDate: pending.startDate,
        endDate: pending.endDate,
        workingDays: pending.workingDays,
        reasonCategory: pending.reasonCategory,
        reasonLabel: pending.typeName,
        details: pending.reason,
        exemption: false,
      });
      const leadUserId = pending.emp.team === "Core Platform" ? teamLead1UserId : teamLead2UserId;
      const msg = `${pending.emp.fullName} (${pending.emp.employeeId}) requested ${pending.typeName} for ${dateText} (${pending.workingDays} ${dayUnit}) — ${pending.reason}.`;
      insertNotif.run(
        ceoUserId,
        "leave",
        pending.policyMode === "personal" ? "Personal leave awaiting CEO approval" : "Leave request awaiting review",
        msg,
        null,
        pending.emp.employeeRowId,
        leaveMeta,
      );
      if (leadUserId && leadUserId !== pending.emp.userId) {
        insertNotif.run(
          leadUserId,
          "leave",
          "Team leave request submitted",
          msg,
          null,
          pending.emp.employeeRowId,
          leaveMeta,
        );
      }
    }
    insertNotif.run(ceoUserId, "event", "Upcoming company demo day", "Sprint Showcase & Product Demo Day is scheduled with all active teams.", null, null, null);
    insertNotif.run(teamLead1UserId, "task", "Task status updated", "Arjun Sharma moved 'Optimize 6-month attendance analytics caching' to In Progress.", `${today}T07:30:00.000Z`, employeeRecords[2]?.employeeRowId ?? null, null);

    for (let idx = 2; idx < employeeRecords.length; idx += 1) {
      const emp = employeeRecords[idx];
      insertNotif.run(
        emp.userId,
        "event",
        "Upcoming Sprint Showcase & Demo Day",
        "All team members are invited to Sprint Showcase & Product Demo Day (16:00–17:30).",
        idx % 2 === 0 ? `${today}T07:00:00.000Z` : null,
        ceoUserId ? null : null,
        null,
      );
    }

    const insertAudit = db.prepare(`
      INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertAudit.run(ceoUserId, "policy.updated", "company_settings", "attendance_policy", `${addDaysIso(today, -180)}T05:00:00.000Z`);
    insertAudit.run(ceoUserId, "team.created", "team", String(teamsByName.get("Core Platform")), `${addDaysIso(today, -180)}T05:10:00.000Z`);
    insertAudit.run(ceoUserId, "team.created", "team", String(teamsByName.get("Product Experience")), `${addDaysIso(today, -180)}T05:12:00.000Z`);
    for (const emp of employeeRecords.slice(0, 6)) {
      insertAudit.run(ceoUserId, "team.member_assigned", "employee", String(emp.employeeRowId), `${addDaysIso(emp.joiningDate, 0)}T06:00:00.000Z`);
    }
    insertAudit.run(teamLead1UserId, "team_task.created", "team_task", "14", `${addDaysIso(today, -4)}T09:00:00.000Z`);
    insertAudit.run(teamLead2UserId, "team_task.created", "team_task", "19", `${addDaysIso(today, -3)}T10:15:00.000Z`);
    insertAudit.run(ceoUserId, "event.created", "company_event", "4", `${today}T06:00:00.000Z`);

    db.exec("COMMIT");
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {}

    console.log(`Seeded 6 months of demo data in: ${demoDataDir}`);
    console.log(`Window: ${historyStartDate} -> ${today} (${workingDates.length} working days)`);
    console.log(`Totals -> Staff profiles: ${employeeRecords.length} (2 Team Leads + 13 Employees) | Attendance: ${attendanceRowCount} | Breaks: ${breakRowCount} | Daily Reports: ${reportRowCount}`);
    console.log("\n=== LEADERSHIP & DEMO LOGIN CREDENTIALS ===");
    console.log(`CEO Admin   : ceo@demo.local | CeoDemo@1234`);
    for (const lead of employeeRecords.filter((e) => e.role === "team_lead")) {
      console.log(`${lead.label.padEnd(12)}: ${lead.email.padEnd(28)} (${lead.employeeId}) | ${lead.password} | ${lead.fullName} [${lead.team}]`);
    }
    console.log(`\n=== 13 DEMO EMPLOYEE CREDENTIALS (Shared Password: ${EMP_DEMO_PASSWORD}) ===`);
    for (const emp of employeeRecords.filter((e) => e.role === "employee")) {
      console.log(`${emp.employeeId} | ${emp.email.padEnd(28)} | ${emp.password} | ${emp.fullName} (${emp.position}, ${emp.team})`);
    }
    console.log("These demo credentials are local-only. Never use or deploy them in production.");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
} finally {
  db.close();
}
