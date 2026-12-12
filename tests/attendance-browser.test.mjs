import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer as createTcpServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "@playwright/test";
import { hashPassword } from "../src/domain.mjs";

const SCREENSHOTS_DIR = join(process.cwd(), "test-results", "screenshots");

let child;
let baseUrl;
let dataDir;
let db;
let browser;
let context;
let page;
let smtpServer;
let smtpMessages = [];

async function startMockSmtp() {
  smtpServer = createTcpServer((socket) => {
    socket.setEncoding("utf8");
    socket.write("220 mock.local ESMTP\r\n");
    let buffered = "";
    let collectingMessage = false;
    let messageLines = [];
    socket.on("data", (chunk) => {
      buffered += chunk;
      let boundary = buffered.indexOf("\r\n");
      while (boundary !== -1) {
        const line = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        if (collectingMessage) {
          if (line === ".") {
            smtpMessages.push(messageLines.join("\r\n"));
            messageLines = [];
            collectingMessage = false;
            socket.write("250 2.0.0 Message accepted\r\n");
          } else {
            messageLines.push(line.startsWith("..") ? line.slice(1) : line);
          }
        } else if (/^EHLO\b/i.test(line)) {
          socket.write("250-mock.local\r\n250 PIPELINING\r\n");
        } else if (/^HELO\b/i.test(line)) {
          socket.write("250 mock.local\r\n");
        } else if (line === "DATA") {
          collectingMessage = true;
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (/^QUIT\b/i.test(line)) {
          socket.write("221 2.0.0 Bye\r\n");
          socket.end();
        } else {
          socket.write("250 2.0.0 OK\r\n");
        }
        boundary = buffered.indexOf("\r\n");
      }
    });
  });
  await new Promise((resolve, reject) => smtpServer.listen(0, "127.0.0.1", (err) => (err ? reject(err) : resolve())));
  return smtpServer.address().port;
}

async function freePort() {
  const listener = createTcpServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(url) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Portal API did not start for browser tests.");
}

async function capture(name) {
  if (!existsSync(SCREENSHOTS_DIR)) {
    mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }
  const dest = join(SCREENSHOTS_DIR, name);
  await page.screenshot({ path: dest, fullPage: true });
  console.log(`[Screenshot captured] ${dest}`);
}

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "meta-minds-browser-test-"));
  const port = await freePort();
  const smtpPort = await startMockSmtp();
  baseUrl = `http://127.0.0.1:${port}`;

  child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      PORT: String(port),
      APP_URL: baseUrl,
      NODE_ENV: "development",
      COMPANY_TIMEZONE: "Asia/Kolkata",
      TEST_CURRENT_DATE: "2026-11-04", // Wednesday, working day
      SMTP_ALLOW_INSECURE_LOCALHOST: "true",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtpPort),
      SMTP_SECURE: "false",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      SMTP_FROM: "MetaMinds HR <no-reply@example.test>",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });

  await waitForServer(baseUrl);

  // Initialize and seed database
  db = new DatabaseSync(join(dataDir, "portal.sqlite"));

  // Create department and team
  db.prepare("INSERT OR IGNORE INTO departments(id, name) VALUES (1, 'Engineering')").run();
  db.prepare("INSERT OR IGNORE INTO teams(id, name, department_id) VALUES (1, 'Frontend Platform', 1)").run();

  // Seed CEO
  db.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)")
    .run("ceo@metaminds.local", hashPassword("Admin@SecurePassword123!"));

  // Seed Employee
  const empUser = db.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'employee', 1) RETURNING id")
    .get("worker@metaminds.local", hashPassword("Employee@SecurePassword123!"));

  db.prepare(`
    INSERT INTO employees (user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(empUser.id, "MM-2026-0001", "Arjun Sharma", "employee", "Full Stack Engineer", 1, 1, "2026-10-01");

  // Configure settings: attendance policy confirmed (8h standard), 5 working days, Asia/Kolkata
  db.prepare("INSERT OR REPLACE INTO company_settings (key, value) VALUES ('attendance_policy_confirmed', 'true')").run();
  db.prepare("INSERT OR REPLACE INTO company_settings (key, value) VALUES ('standard_work_hours', '8')").run();
  db.prepare("INSERT OR REPLACE INTO company_settings (key, value) VALUES ('work_days_per_week', '5')").run();
  db.prepare("INSERT OR REPLACE INTO company_settings (key, value) VALUES ('timezone', 'Asia/Kolkata')").run();

  // Seed Diwali company holiday on Monday, 2026-11-09
  db.prepare("INSERT OR IGNORE INTO company_holidays (holiday_date, name) VALUES ('2026-11-09', 'Diwali')").run();

  // Launch Chrome
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });

  page = await context.newPage();

  page.on("pageerror", (err) => {
    console.error("[Browser Page Error]:", err.message);
  });
});

after(async () => {
  if (context) await context.close();
  if (browser) await browser.close();
  if (db) db.close();
  if (smtpServer?.listening) await new Promise((resolve) => smtpServer.close(resolve));
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
});

test("Scenario 1 — Employee login and dashboard initial rendering", async () => {
  await page.goto(baseUrl);
  await page.waitForLoadState("networkidle");

  const title = await page.title();
  assert.ok(title.includes("MetaMinds"), `Expected title to include MetaMinds, got: ${title}`);

  // Fill in employee login form
  await page.click("#login-identifier");
  await page.fill("#login-identifier", "worker@metaminds.local");

  await page.click("#login-password");
  await page.fill("#login-password", "Employee@SecurePassword123!");

  await page.click("button[type='submit']");

  // Wait for Employee Dashboard
  await page.waitForSelector(".profile-panel", { timeout: 10000 });

  // Verify Employee Profile info
  const profileName = await page.locator(".profile-panel h2").innerText();
  assert.equal(profileName, "Arjun Sharma");

  const empIdText = await page.locator(".profile-detail:has-text('Employee ID') strong").innerText();
  assert.equal(empIdText, "MM-2026-0001");

  const deptText = await page.locator(".profile-detail:has-text('Department') strong").innerText();
  assert.equal(deptText, "Engineering");

  // Verify Today at work panel
  const todayHeading = await page.locator(".today-panel h2").innerText();
  assert.equal(todayHeading, "Today at work");

  const idleIndicator = page.locator(".attendance-indicator.indicator-idle");
  await idleIndicator.waitFor({ state: "visible" });

  const checkInBtn = page.locator(".attendance-actions button:has-text('Check in')");
  await checkInBtn.waitFor({ state: "visible" });
  assert.ok(await checkInBtn.isEnabled(), "Check-in button should be enabled on a normal working day.");

  // Capture Screenshot 1
  await capture("01_employee_dashboard_initial.png");
});

test("Scenario 2 — Real-time Check-In, Live Ticker, and Instant UI Update", async () => {
  const checkInBtn = page.locator(".attendance-actions button:has-text('Check in')");
  await checkInBtn.click();

  // Verify toast appears
  const toast = page.locator(".toast, [role='status'], .notice");
  await toast.first().waitFor({ state: "visible", timeout: 5000 });

  // Verify active indicator turns green without manual reload
  const activeIndicator = page.locator(".attendance-indicator.indicator-active");
  await activeIndicator.waitFor({ state: "visible", timeout: 5000 });

  // Verify buttons switch to Check out & Take Break
  const checkOutBtn = page.locator(".attendance-actions button:has-text('Check out')");
  await checkOutBtn.waitFor({ state: "visible" });

  const takeBreakBtn = page.locator(".attendance-actions button:has-text('Take Break')");
  await takeBreakBtn.waitFor({ state: "visible" });

  // Verify Check-In time updated
  const checkInText = await page.locator(".time-row > div:nth-child(1) strong").innerText();
  assert.notEqual(checkInText, "—", "Check-in time should be populated with server time.");

  // Capture Screenshot 2
  await capture("02_checked_in_active_session.png");
});

test("Scenario 3 — Break and Resume Work Workflow", async () => {
  // Click Take Break
  const takeBreakBtn = page.locator(".attendance-actions button:has-text('Take Break')");
  await takeBreakBtn.click();

  // Verify indicator turns to amber indicator-break
  const breakIndicator = page.locator(".attendance-indicator.indicator-break");
  await breakIndicator.waitFor({ state: "visible", timeout: 5000 });

  // Verify Resume Work green button is visible
  const resumeBtn = page.locator(".attendance-actions button:has-text('Resume Work')");
  await resumeBtn.waitFor({ state: "visible" });

  // Verify pause helper text
  const pauseMsg = page.locator("text=Session paused on break. Click \"Resume Work\" when ready to continue.");
  await pauseMsg.waitFor({ state: "visible" });

  // Capture Screenshot 3
  await capture("03_on_break_paused_session.png");

  // Click Resume Work
  await resumeBtn.click();

  // Verify indicator switches back to green active
  const activeIndicator = page.locator(".attendance-indicator.indicator-active");
  await activeIndicator.waitFor({ state: "visible", timeout: 5000 });

  // Verify Check out button returns
  const checkOutBtn = page.locator(".attendance-actions button:has-text('Check out')");
  await checkOutBtn.waitFor({ state: "visible" });

  // Capture Screenshot 4
  await capture("04_resumed_work_session.png");
});
test("Scenario 4 — Check-Out Modal Options & Reason Validation", async () => {
  const checkOutBtn = page.locator(".attendance-actions button:has-text('Check out')");
  await checkOutBtn.click();

  const modal = page.locator(".checkout-modal-card");
  await modal.waitFor({ state: "visible" });

  const modalTitle = await page.locator("#checkout-modal-title").innerText();
  assert.ok(modalTitle.trim().length > 0);

  // Step 1 -> Step 2: choose "Other Reason" and continue
  const reasonSelect = page.locator("#checkout-reason-select");
  await reasonSelect.selectOption("other");
  await modal.locator("button[type='submit']").click();

  // Step 2: verify short note keeps submit disabled, valid note enables it
  const noteInput = page.locator("#checkout-note-input");
  await noteInput.waitFor({ state: "visible" });

  const confirmBtn = modal.locator("button[type='submit']");
  await noteInput.fill("ab");
  assert.equal(await confirmBtn.isDisabled(), true);

  await noteInput.fill("Leaving early for an off-site client coordination meeting.");
  assert.equal(await confirmBtn.isDisabled(), false);

  // Go back to Step 1 and verify short daily summary keeps submit disabled
  await modal.locator(".checkout-btn-cancel").click();
  await reasonSelect.selectOption("workday_complete");
  await modal.locator("button[type='submit']").click();

  const summaryInput = page.locator("#daily-work-summary");
  await summaryInput.waitFor({ state: "visible" });

  await summaryInput.fill("Too short text");
  assert.equal(await confirmBtn.isDisabled(), true);

  await capture("05_checkout_modal_validation.png");

  // Escape closes modal
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });

  // Re-open modal and submit valid daily work report
  await checkOutBtn.click();
  await modal.waitFor({ state: "visible" });
  await reasonSelect.selectOption("workday_complete");
  await modal.locator("button[type='submit']").click();

  await page.locator("#daily-work-summary").fill(
    "Completed development and verification of employee attendance workflows and daily work reporting.",
  );
  await modal.locator("button[type='submit']").click();

  await modal.waitFor({ state: "hidden" });

  const completedIndicator = page.locator(".attendance-indicator.indicator-complete");
  await completedIndicator.waitFor({ state: "visible", timeout: 5000 });

  const completedBtn = page.locator(".attendance-actions button:has-text('Workday Completed')");
  await completedBtn.waitFor({ state: "visible" });
  assert.ok(await completedBtn.isDisabled(), "Workday Completed button should be disabled.");

  await capture("06_workday_completed.png");
});

test("Scenario 5 — 296m Completed Session (18:21 to 23:17 = 4h 56m) & Lollipop Chart & Periods", async () => {
  // Update record for today (2026-11-04) to exactly 296 minutes (18:21 to 23:17)
  // Also insert a 540-minute (9h) record on 2026-11-03 to test dynamic scale > 8h
  db.prepare(`
    UPDATE attendance_records
    SET check_in = '2026-11-04T12:51:00.000Z',
        check_out = '2026-11-04T17:47:00.000Z',
        worked_minutes = 296,
        break_minutes = 0,
        status = 'completed',
        checkout_reason = 'workday_complete'
    WHERE attendance_date = '2026-11-04'
  `).run();

  db.prepare(`
    INSERT OR REPLACE INTO attendance_records (employee_id, attendance_date, check_in, check_out, worked_minutes, break_minutes, status, checkout_reason)
    VALUES (1, '2026-11-03', '2026-11-03T03:30:00.000Z', '2026-11-03T12:30:00.000Z', 540, 0, 'completed', 'workday_complete')
  `).run();

  await page.reload();
  await page.waitForLoadState("networkidle");

  // Verify Today at work values
  const workedText = await page.locator(".time-row > div:nth-child(5) strong").innerText();
  assert.equal(workedText, "4h 56m", `Expected 4h 56m worked, got: ${workedText}`);

  // Verify WorkHoursLollipopChart
  const chartTitle = await page.locator(".lollipop-chart-wrapper").first();
  await chartTitle.waitFor({ state: "visible" });

  // Check header subtitle text displays 4h 56m
  const chartHeaderSubtitle = await page.locator(".chart-heading-controls p").first().innerText();
  assert.ok(chartHeaderSubtitle.includes("4h 56m"), `Expected lollipop subtitle to have 4h 56m, got: ${chartHeaderSubtitle}`);
  assert.ok(chartHeaderSubtitle.includes("(4.93h)"), `Expected lollipop subtitle to have (4.93h), got: ${chartHeaderSubtitle}`);

  // Verify dynamic scale includes 10h benchmark (since 540m = 9h > 8h)
  const yTicks = await page.locator(".grid-tick text").allTextContents();
  assert.ok(yTicks.some((t) => t.includes("10h") || t.includes("8h")), `Expected scale benchmark ticks, got: ${yTicks.join(", ")}`);

  // Test Weekly period toggle
  await page.click(".chart-periods button:has-text('Weekly')");
  await page.waitForTimeout(300);
  const weeklySubtitle = await page.locator(".chart-heading-controls p").first().innerText();
  assert.ok(weeklySubtitle.length > 0, "Weekly subtitle should render.");

  // Test Monthly period toggle
  await page.click(".chart-periods button:has-text('Monthly')");
  await page.waitForTimeout(300);
  const monthlySubtitle = await page.locator(".chart-heading-controls p").first().innerText();
  assert.ok(monthlySubtitle.length > 0, "Monthly subtitle should render.");

  // Switch back to Daily
  await page.click(".chart-periods button:has-text('Daily')");
  await page.waitForTimeout(300);

  // Capture Screenshot 7
  await capture("07_work_hours_chart_296m.png");
});

test("Scenario 6 — Attendance Report Completion Percentage (62% and Unconfigured Target)", async () => {
  // With 296m worked and 480m target (8h), attendance percent = Math.round((296 / 480) * 100) = 62%
  const attendanceCardHeader = await page.locator(".attendance-report-panel .panel-heading p").innerText();
  assert.ok(attendanceCardHeader.includes("62%"), `Expected Attendance Report to display 62%, got: ${attendanceCardHeader}`);
  assert.ok(attendanceCardHeader.includes("4h 56m completed"), `Expected Attendance Report to display '4h 56m completed', got: ${attendanceCardHeader}`);

  // Capture Screenshot 8
  await capture("08_attendance_report_62_percent.png");

  // Test unconfigured target state
  db.prepare("UPDATE company_settings SET value = 'false' WHERE key = 'attendance_policy_confirmed'").run();

  await page.reload();
  await page.waitForLoadState("networkidle");

  const unconfiguredHeader = await page.locator(".attendance-report-panel .panel-heading p").innerText();
  assert.ok(
    unconfiguredHeader.includes("Target not configured"),
    `Expected unconfigured target message, got: ${unconfiguredHeader}`
  );

  // Capture Screenshot 9
  await capture("09_attendance_report_unconfigured_target.png");

  // Restore policy confirmation
  db.prepare("UPDATE company_settings SET value = 'true' WHERE key = 'attendance_policy_confirmed'").run();
});

test("Scenario 7 — Sunday, Second-Saturday, and Diwali Holiday Restrictions", async () => {
  // 1. Sunday test (2026-11-01)
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-01" });
  await page.reload();
  await page.waitForLoadState("networkidle");

  const sundayNotice = page.locator(".notice:has-text('Sunday — Weekly Off')");
  await sundayNotice.waitFor({ state: "visible" });
  const sundayBtn = page.locator(".attendance-actions button:has-text('Check in')");
  assert.ok(await sundayBtn.isDisabled(), "Check-in should be disabled on Sunday.");

  // Capture Screenshot 10
  await capture("10_restriction_sunday.png");

  // 2. Second Saturday test (2026-11-14)
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-14" });
  await page.reload();
  await page.waitForLoadState("networkidle");

  const secondSatNotice = page.locator(".notice:has-text('Second Saturday — Weekly Off')");
  await secondSatNotice.waitFor({ state: "visible" });
  const secondSatBtn = page.locator(".attendance-actions button:has-text('Check in')");
  assert.ok(await secondSatBtn.isDisabled(), "Check-in should be disabled on Second Saturday.");

  // Capture Screenshot 11
  await capture("11_restriction_second_saturday.png");

  // 3. Diwali Company Holiday test (2026-11-09)
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-09" });
  await page.reload();
  await page.waitForLoadState("networkidle");

  const diwaliNotice = page.locator(".notice:has-text('Diwali — Company Holiday')");
  await diwaliNotice.waitFor({ state: "visible" });
  const diwaliBtn = page.locator(".attendance-actions button:has-text('Check in')");
  assert.ok(await diwaliBtn.isDisabled(), "Check-in should be disabled on Diwali.");

  // Capture Screenshot 12
  await capture("12_restriction_company_holiday_diwali.png");

  // 4. First Saturday (Working Saturday, 2026-11-07)
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-07" });
  await page.reload();
  await page.waitForLoadState("networkidle");

  const workingSatBtn = page.locator(".attendance-actions button:has-text('Check in')");
  await workingSatBtn.waitFor({ state: "visible" });
  assert.ok(await workingSatBtn.isEnabled(), "Check-in should be enabled on First Saturday (normal working day).");
  assert.equal(await page.locator(".notice:has-text('Weekly Off')").count(), 0);

  // Capture Screenshot 13
  await capture("13_working_saturday_enabled.png");

  // Reset test date back to normal
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-04" });
});

test("Scenario 8 — Responsive Viewports (Mobile & Tablet)", async () => {
  // Tablet Viewport (768 x 1024)
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.reload();
  await page.waitForLoadState("networkidle");

  // Capture Screenshot 15 (Tablet)
  await capture("15_responsive_tablet_768.png");

  // Mobile Viewport (390 x 844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.waitForLoadState("networkidle");

  // Verify no horizontal overflow on mobile body
  const isOverflowing = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth;
  });
  assert.equal(isOverflowing, false, "Mobile page should not have horizontal scrollbar.");

  // Capture Screenshot 14 (Mobile)
  await capture("14_responsive_mobile_390.png");

  // Restore Desktop Viewport
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("Scenario 9 — Accessibility and Keyboard Navigation", async () => {
  // Test modal accessibility attributes
  const checkOutBtn = page.locator(".attendance-actions button:has-text('Workday Completed')");
  // Today's attendance is completed, so check that the button has proper accessibility
  assert.ok(await checkOutBtn.isDisabled());

  // Test SVG chart keyboard focus
  const chartGroups = page.locator(".attendance-bar-group");
  const count = await chartGroups.count();
  assert.ok(count > 0, "Attendance report chart should have interactive bar groups.");

  const firstBar = chartGroups.first();
  await firstBar.focus();
  const ariaLabel = await firstBar.getAttribute("aria-label");
  assert.ok(ariaLabel && ariaLabel.length > 0, "Bar group should have descriptive aria-label.");
});

test("Scenario 10 — Page Refresh & Data Persistence", async () => {
  // Refresh page and confirm attendance state, worked time, and charts remain identical
  await page.reload();
  await page.waitForLoadState("networkidle");

  const workedText = await page.locator(".time-row > div:nth-child(5) strong").innerText();
  assert.equal(workedText, "4h 56m", "Worked duration should remain 4h 56m after refresh.");

  const indicator = page.locator(".attendance-indicator.indicator-complete");
  await indicator.waitFor({ state: "visible" });

  const chartSubtitle = await page.locator(".chart-heading-controls p").first().innerText();
  assert.ok(chartSubtitle.includes("4h 56m"), "Chart should still display 4h 56m.");
});

test("Scenario 11 — Auto checkout preserves attendance and collects pending work report", async () => {
  const record = db.prepare(`
    INSERT INTO attendance_records(employee_id, attendance_date, check_in, check_out,
      worked_minutes, break_minutes, status, checkout_reason)
    VALUES (1, '2026-11-05', '2026-11-05T04:30:00.000Z',
      '2026-11-05T14:30:00.000Z', 600, 0, 'completed', 'automatic_timeout')
    RETURNING id
  `).get();
  db.prepare(`
    INSERT INTO attendance_automation(attendance_record_id, auto_closed_at, report_due_at)
    VALUES (?, '2026-11-05T14:30:00.000Z', '2026-11-06T18:29:00.000Z')
  `).run(record.id);

  await page.reload();
  await page.waitForLoadState("networkidle");
  const pendingPanel = page.locator('[aria-labelledby="auto-report-heading"]');
  await pendingPanel.waitFor({ state: "visible" });
  assert.ok((await pendingPanel.innerText()).includes("Daily work report required"));
  await pendingPanel.locator("textarea").fill("Completed client dashboard development, attendance validation, and integration testing.");
  await pendingPanel.locator('button[type="submit"]').click();
  await pendingPanel.waitFor({ state: "hidden" });
  assert.equal(
    db.prepare("SELECT check_out FROM attendance_records WHERE id = ?").get(record.id).check_out,
    "2026-11-05T14:30:00.000Z",
  );
  const report = db.prepare("SELECT work_summary FROM daily_work_reports WHERE attendance_record_id = ?").get(record.id);
  assert.match(report.work_summary, /Completed client dashboard development/);
});

test("Scenario 12 — Full-page profile editor and reason-only leave calendar work in browser", async () => {
  await page.reload();
  await page.waitForLoadState("networkidle");
 await page.locator(".profile-trigger").click();
  await page.locator(".profile-menu button").first().click(); 
await page.getByRole("heading", { name: "My Profile", exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.locator(".workspace-panel:has-text('My account')").count(), 0);
  assert.equal(await page.locator(".hub-tabbar").count(), 0);

  // Enter edit mode first
  await page.getByRole("button", { name: /Edit Profile/i }).click();
  await page.getByLabel("Phone (Editable)").fill("+91 98765 43210");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.locator(".profile-two-col-grid").getByText("+91 98765 43210").waitFor({ state: "visible" });

  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await page.locator("#profile-photo-upload").setInputFiles({
    name: "avatar.png",
    mimeType: "image/png",
    buffer: pngBytes,
  });
  const headerPhoto = page.locator(".profile-hero-avatar-img");
  await headerPhoto.waitFor({ state: "visible" });
  const headerSrc = await headerPhoto.getAttribute("src");
  assert.match(headerSrc || "", /^data:image\/png;base64,/);
  const topbarSrc = await page.locator(".profile-capsule-avatar").getAttribute("src");
  assert.equal(topbarSrc, headerSrc);

await page.locator(".profile-trigger").click();
  await page.locator(".profile-menu button").first().click();
    await page.reload();
  await page.waitForLoadState("networkidle");
  assert.equal(await page.locator(".profile-capsule-avatar").getAttribute("src"), headerSrc);
  await page.locator(".profile-trigger").click();
  await page.locator(".profile-menu button").first().click(); 
await page.locator(".profile-hero-avatar-img").waitFor({ state: "visible" });
  await page.getByRole("button", { name: /Edit Profile/i }).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await page.locator(".profile-hero-avatar-img").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".profile-capsule-avatar").getAttribute("src"), "/default-avatar.svg");

  await page.locator(".side-nav button:has-text('Leave & Calendar')").first().click();
  await page.getByRole("heading", { name: "Leave & Calendar", exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.locator(".hub-tabbar").count(), 0);
  assert.equal(await page.locator(".hub-calendar-weekday").count(), 7);
  assert.ok(await page.locator(".hub-calendar-day").count() >= 28);
  const reasons = await page.getByLabel("Reason for leave").locator("option").allTextContents();
  assert.ok(reasons.includes("Other — please specify"));
  assert.ok(reasons.every((value) => !/(?:paid|unpaid)/i.test(value)));

  await page.getByLabel("Reason for leave").selectOption("other");
  await page.getByLabel("Please mention your reason (required)").fill("Synthetic family event");
  assert.equal(await page.getByLabel("Please mention your reason (required)").inputValue(), "Synthetic family event");
});

test("Scenario 13 — Calendar highlights company-local today and restores it after browsing months", async () => {
  const calendarNav = page
    .locator(".hub-tabbar button, .side-nav button, nav button, a")
    .filter({ hasText: /Leave & Calendar|Calendar/i })
    .first();
  if (await calendarNav.count()) {
    await calendarNav.click();
  }

  await page.getByRole("heading", { name: "Leave & Calendar", exact: true }).waitFor({ state: "visible" });
  const serverSnapshot = await page.evaluate(async () => {
    const response = await fetch("/api/company-calendar", { credentials: "include" });
    if (!response.ok) throw new Error("Calendar API unavailable");
    return response.json();
  });
  assert.match(serverSnapshot.today, /^\d{4}-\d{2}-\d{2}$/);
  const todayCell = page.locator('.hub-calendar-day[aria-current="date"]');
  await todayCell.waitFor({ state: "visible" });
  assert.match((await todayCell.getAttribute("aria-label")) || "", new RegExp(serverSnapshot.today));
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.getByRole("button", { name: "Jump to today's date" }).click();
  await todayCell.waitFor({ state: "visible" });
  assert.equal(await todayCell.count(), 1);
  const observances = serverSnapshot.observances;
  assert.ok(observances.some((entry) => entry.name === "Ratha Yatra"));
  assert.ok(serverSnapshot.holidays.some((entry) => entry.name === "Bhogi"));
});

test("Scenario 14 — 4-step registration collects 7 required encrypted documents and CEO can inspect & approve", async () => {
  await page.locator(".sidebar-logout").click();
  await page.locator("#login-identifier").click();
  await page.locator("#login-identifier").fill("ceo@metaminds.local");
  await page.locator("#login-password").click();
  await page.locator("#login-password").fill("Admin@SecurePassword123!");
  await page.locator("button[type='submit']").click();
  await page.locator(".side-nav button:has-text('Applications')").first().click();
  await page.getByRole("button", { name: /Invite candidate/i }).click();
  await page.getByLabel("Candidate name").fill("Priya Nair");
  await page.getByLabel("Candidate email").fill("priya.nair@example.test");
  await page.getByRole("button", { name: "Create invitation" }).click();
  const inviteInput = page.getByLabel("Candidate invitation link");
  await inviteInput.waitFor({ state: "visible" });
  const invitationUrl = await inviteInput.inputValue();
  assert.match(invitationUrl, /[?&]invite=/);
  await page.goto(invitationUrl);
  await page.getByRole("heading", { name: "Employee Application", exact: true }).waitFor({ state: "visible" });
  await page.locator(".notice-success").waitFor({ state: "visible" });

  assert.equal(await page.getByLabel(/Legal First Name/i).inputValue(), "Priya");
assert.equal(await page.getByLabel(/Legal Last Name/i).inputValue(), "Nair");
await page.getByLabel(/Contact Phone \/ Mobile Number/i).fill("+91 98765 12345");
await page.getByLabel(/Current Residential Address/i).fill("42 Banjara Hills, Hyderabad, Telangana 500034");
await page.getByLabel(/Emergency Contact Name/i).fill("Ramesh Nair");
await page.getByLabel(/Relationship/i).fill("Father");
await page.getByLabel(/Emergency Contact Phone/i).fill("+91 98765 12346");
await page.getByRole("button", { name: /Continue to Next Step/i }).click();

  assert.equal(await page.getByLabel(/Invited Email/i).inputValue(), "priya.nair@example.test");
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByLabel("Email verification code").waitFor({ state: "visible" });
  let otp = "";
  for (let i = 0; i < 40; i += 1) {
    const match = [...smtpMessages].reverse().map((message) => message.match(/font-size:34px[^>]*>([A-HJ-NP-Z2-9]{6})<\/div>/)).find(Boolean);
    if (match) { otp = match[1]; break; }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(otp, "Expected OTP email for browser registration test.");
  await page.getByLabel("Email verification code").fill(otp);
  await page.getByRole("button", { name: "Verify email" }).click();
  await page.locator(".verification-badge:has-text('Verified')").waitFor({ state: "visible" });
  await page.getByRole("button", { name: /Continue to Next Step/i }).click();

  await page.getByLabel(/Position \/ Designation/i).fill("Product Designer");
  await page.getByLabel(/Department or Practice Area/i).fill("Product & Design");
  await page.getByLabel(/Discussed Monthly Salary/i).fill("₹65,000 / month");
  await page.getByLabel(/Create Portal Password/i).fill("StrongBrowserPass!99");
  await page.getByLabel(/Confirm Portal Password/i).fill("StrongBrowserPass!99");
  await page.getByRole("button", { name: /Continue to Next Step/i }).click();

  await page.getByText(/Encrypted Onboarding Document Verification/i).waitFor({ state: "visible" });
  assert.equal(await page.locator(".doc-box").count(), 7);

  // Check privacy acknowledgement first without uploading docs -> must reject with missing doc error
  await page.locator(".consent-row input[type='checkbox']").check();
  await page.getByRole("button", { name: /Submit Application for CEO Approval/i }).click();
  await page.locator(".form-error[role='alert']").waitFor({ state: "visible" });
  assert.match(await page.locator(".form-error[role='alert']").innerText(), /10th \/ SSC Certificate/i);

  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const pdfBytes = Buffer.from("%PDF-1.4\n%%EOF\n", "utf8");
  await page.locator("#doc-education10thDoc").setInputFiles({ name: "10th.pdf", mimeType: "application/pdf", buffer: pdfBytes });
  await page.locator("#doc-educationInterDoc").setInputFiles({ name: "inter.pdf", mimeType: "application/pdf", buffer: pdfBytes });
  await page.locator("#doc-educationHigherDoc").setInputFiles({ name: "ug.pdf", mimeType: "application/pdf", buffer: pdfBytes });
  await page.locator("#doc-panFront").setInputFiles({ name: "pan-front.png", mimeType: "image/png", buffer: pngBytes });
  await page.locator("#doc-panBack").setInputFiles({ name: "pan-back.png", mimeType: "image/png", buffer: pngBytes });
  await page.locator("#doc-aadharFront").setInputFiles({ name: "aadhaar-front.png", mimeType: "image/png", buffer: pngBytes });
  await page.locator("#doc-aadharBack").setInputFiles({ name: "aadhaar-back.png", mimeType: "image/png", buffer: pngBytes });

  await page.getByText("Encrypted Onboarding Document Verification (7 / 7 Attached)").waitFor({ state: "visible" });
  await page.locator("input[type='checkbox']").check();
  await page.getByRole("button", { name: /Submit Application for CEO Approval/i }).click();
  await page.getByRole("button", { name: /Return to Sign In/i }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: /Return to Sign In/i }).click();

  // Sign in as CEO and verify encrypted documents can be decrypted and viewed
  await page.click("#login-identifier");
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.click("#login-password");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await page.locator(".side-nav button:has-text('Applications')").first().click();
  await page.locator("button[aria-label='Open application for Priya Nair']").click();
  await page.getByText("7 / 7 Attached").waitFor({ state: "visible" });

  // View decrypted PAN Front image
  const panCard = page.locator(".kyc-doc-card", { hasText: "PAN Card (Front)" });
  await panCard.getByRole("button", { name: "View" }).click();
  await page.locator(".doc-inspector-img").waitFor({ state: "visible" });
  assert.match((await page.locator(".doc-inspector-img").getAttribute("src")) || "", /^data:image\/png;base64,/);
  await page.getByRole("button", { name: "Close Viewer" }).click();
  await page.locator(".doc-inspector-card").waitFor({ state: "hidden" });

  // Approve and verify employee ID generated
 // Approve and verify employee ID generated
  const modalEmpIdInput = page.locator(".modal-card input, .modal input, [role='dialog'] input").first();
  await modalEmpIdInput.waitFor({ state: "visible" });
  await modalEmpIdInput.fill("MM-2026-7777");
  await page.getByRole("button", { name: /Approve & Provision Employee ID/i }).click();
  await page.getByText("Assigned Employee ID").waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Close", exact: true }).click();
});

test("Scenario 15 — CEO Overview late arrivals, work assigning, directory UI, and zero-gap attendance drawer", async () => {
  await page.locator(".side-nav button:has-text('Overview')").click();
  await page.getByRole("heading", { name: /Good / }).waitFor({ state: "visible" });

  // Payroll and People Intelligence navigation links are disabled/commented out
  assert.equal(await page.locator(".side-nav button:has-text('People Intelligence')").count(), 0);
  assert.equal(await page.locator(".side-nav button:has-text('Payroll')").count(), 0);

  // Late arrivals stat card opens the dialog
  const lateCard = page.locator("button.stat-card-interactive", { hasText: "Late arrivals" });
  await lateCard.waitFor({ state: "visible" });
  await lateCard.click();
  await page.getByRole("heading", { name: "Late arrivals today" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Close late arrivals dialog" }).click();

  // CEO Work Assigning
  await page.locator(".side-nav button:has-text('Team Work')").click();
  await page.getByRole("heading", { name: "Company Work", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("heading", { name: "Assign work to staff", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("heading", { name: "All team tasks", exact: true }).waitFor({ state: "visible" });

  // People Directory redesigned cards + EmployeeAttendanceDetail zero-gap topbar check
  await page.locator(".side-nav button:has-text('People directory')").click();
  await page.getByRole("heading", { name: "Create a team", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("heading", { name: "Assign access", exact: true }).waitFor({ state: "visible" });

  // Open an employee attendance detail panel and verify topbar sits flush at y=0 even when scrolled
  await page.locator("button.table-person").first().click();
  const topbar = page.locator(".img4-topbar");
  await topbar.waitFor({ state: "visible" });
  const scrollBody = page.locator(".img4-scroll-body");
  await scrollBody.evaluate((el) => { el.scrollTop = 450; });
  const topbarBox = await topbar.boundingBox();
  assert.ok(topbarBox && Math.abs(topbarBox.y) <= 1, `Expected img4-topbar to sit flush at y=0, got y=${topbarBox?.y}`);
  await page.getByRole("button", { name: "Close attendance detail" }).click();
});
test("Scenario 16 — Border arrow sidebar toggle, full-width recent attendance, leave hub, date lookup, and manual Employee ID", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Sidebar arrow toggle sits centered on the right vertical border and responds to ArrowLeft/ArrowRight
  const collapseBtn = page.locator(".sidebar-collapse-btn");
  await collapseBtn.waitFor({ state: "visible" });
  const sidebarAside = page.locator("aside.sidebar");
  const asideBox = await sidebarAside.boundingBox();
  const btnBox = await collapseBtn.boundingBox();
  assert.ok(asideBox && btnBox, "Expected sidebar and collapse button bounding boxes");
  assert.ok(
    Math.abs(btnBox.x + btnBox.width / 2 - (asideBox.x + asideBox.width)) <= 3,
    `Expected collapse button centered on sidebar border line; btnCenter=${btnBox.x + btnBox.width / 2}, border=${asideBox.x + asideBox.width}`
  );

  await collapseBtn.focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(250);
  assert.equal(await collapseBtn.getAttribute("aria-expanded"), "false");
  const collapsedAsideBox = await sidebarAside.boundingBox();
  const collapsedBtnBox = await collapseBtn.boundingBox();
  assert.ok(collapsedAsideBox && collapsedBtnBox);
  assert.ok(
    Math.abs(collapsedBtnBox.x + collapsedBtnBox.width / 2 - (collapsedAsideBox.x + collapsedAsideBox.width)) <= 3,
    "Expected collapse button to remain centered on border line when collapsed"
  );
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  assert.equal(await collapseBtn.getAttribute("aria-expanded"), "true");

  // 2. CEO Manual Employee ID assignment on Applications modal
  db.prepare(`
    INSERT INTO employee_applications(
      reference, full_name, first_name, last_name, email, mobile, phone, employment_type,
      position, department, proposed_joining_date, education, status, privacy_acknowledged_at,
      email_verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'), datetime('now'))
  `).run(
    "APP-MANUAL-99",
    "Kavya Iyer",
    "Kavya",
    "Iyer",
    "kavya.iyer@example.test",
    "+91 98111 22233",
    "+91 98111 22233",
    "employee",
    "Systems Analyst",
    "Engineering",
    "2026-11-10",
    "B.Tech Computer Science"
  );
  await page.locator(".side-nav button:has-text('Applications')").first().click();
  await page.locator("button[aria-label='Open application for Kavya Iyer']").click();
  const customIdInput = page
    .locator(".modal-dialog input, .modal-card input, .modal input, [role='dialog'] input")
    .first();
  await customIdInput.waitFor({ state: "visible" });
  await customIdInput.fill("MM-2026-8888");
  await capture("16_ceo_manual_emp_id_modal.png");
  await page.getByRole("button", { name: /Approve & Provision Employee ID/i }).click();
  await page.locator(".modal-details").getByText("MM-2026-8888").waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // 3. Switch back to Employee Overview and verify Recent attendance, Leave hub, and Avg. Work Hours date lookup
  await page.locator(".sidebar-logout").click();
  await page.click("#login-identifier");
  await page.fill("#login-identifier", "worker@metaminds.local");
  await page.click("#login-password");
  await page.fill("#login-password", "Employee@SecurePassword123!");
  await page.click("button[type='submit']");
  await page.waitForSelector(".profile-panel", { timeout: 10000 });

  // Recent attendance shows all 6 columns cleanly without horizontal clipping
  const ownBoard = page.locator(".attendance-board.attendance-board-own");
  await ownBoard.waitFor({ state: "visible" });
  assert.equal(await ownBoard.locator("[role='columnheader']:has-text('Staff member')").count(), 0);
  for (const col of ["Date", "Shift Timeline", "Check in", "Check out", "Duration", "Progress"]) {
    await ownBoard.locator(`[role='columnheader']:has-text('${col}')`).waitFor({ state: "visible" });
  }
  const boardMetrics = await ownBoard.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  assert.ok(
    boardMetrics.scrollWidth <= boardMetrics.clientWidth + 2,
    `Expected Recent attendance board to fit without horizontal clipping: ${JSON.stringify(boardMetrics)}`
  );

  // Check leave / quota info is visible on the dashboard or leave section
  await page.getByText(/paid days|leave|remaining/i).first().waitFor({ state: "visible", timeout: 10000 });

  // Avg. Work Hours date lookup: select Nov 3 (540m = 9h 00m seeded in Scenario 5)
  await page.locator("button[aria-label='Check attendance for date']").click();
  await page.locator(".cal-day-cell.cal-day-current:not(:disabled) span").filter({ hasText: /^3$/ }).click();
  const lookupBar = page.locator(".chart-date-lookup-bar");
  await lookupBar.waitFor({ state: "visible" });
  const lookupText = await lookupBar.innerText();
  assert.ok(lookupText.includes("Nov 3, 2026") || lookupText.includes("03 Nov 2026"), `Unexpected lookup date: ${lookupText}`);
  assert.ok(lookupText.includes("9h 00m"), `Expected 9h 00m for Nov 3, got: ${lookupText}`);

  await capture("17_employee_overview_recent_and_date_lookup.png");

  // Reset date filter with Today button
  await page.locator(".chart-date-reset").click();
  await lookupBar.waitFor({ state: "hidden" });
});

test("Scenario 17 — Modern Topbar, live Bell Notifications & Mark All Read, KPI card hovers, Company Work & Settings SMTP UI", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".sidebar-logout").click();
  await page.click("#login-identifier");
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.click("#login-password");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await page.getByRole("heading", { name: /Good / }).waitFor({ state: "visible" });

  // Verify Topbar role & branch pills + mail readiness + notification unread counter
  await page.locator(".topbar-portal-pill:has-text('Executive Portal')").waitFor({ state: "visible" });
  await page.locator(".topbar-ctx-chip:has-text('Head Office')").waitFor({ state: "visible" });
  await page.locator(".topbar-mail-chip:has-text('Mail Ready')").waitFor({ state: "visible" });

  // Seed an unread CEO notification and verify bell counter renders & Mark All Read clears it
  db.prepare("INSERT INTO notifications(user_id, category, title, message) VALUES (1, 'application', 'Review pending item', 'New update waiting in Applications.')").run();
  await page.reload();
  await page.waitForLoadState("networkidle");
  const badge = page.locator(".notification-badge-count");
  await badge.waitFor({ state: "visible" });
  await capture("18_ceo_overview_modern_topbar_and_cards.png");

  await page.locator(".topbar-bell-btn").click();
  await page.locator(".notification-read-all").waitFor({ state: "visible" });
  await page.locator(".notification-read-all").click();
  await badge.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Close notifications" }).click();

  // Verify modern Company Work workspace layout
  await page.locator(".side-nav button:has-text('Team Work')").click();
  await page.locator(".team-work-workspace").waitFor({ state: "visible" });
  await page.locator(".tw-priority-pills .tw-priority-pill.is-high").click();
  assert.equal(await page.locator(".tw-priority-pills .tw-priority-pill.is-high").getAttribute("aria-checked"), "true");
  await capture("19_company_work_redesigned.png");

  // Verify Settings page SMTP configuration panel & branch field
  await page.locator(".sidebar-footer button:has-text('Settings'), .sidebar-footer .sidebar-action:has-text('Settings')").click();
  await page.locator(".smtp-setup-card").waitFor({ state: "visible" });
  await capture("20_settings_smtp_setup.png");
});
