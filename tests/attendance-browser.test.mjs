
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer as createTcpServer } from "node:net";
import { spawn } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync } from "node:fs";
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

async function completeAuthenticatorChallenge(targetPage = page) {
  await targetPage.locator(".app-shell").waitFor({ state: "visible", timeout: 10000 });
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
      ADMIN_BOOTSTRAP_EMAIL: "",
      ADMIN_BOOTSTRAP_PASSWORD: "",
      RESEND_API_KEY: "",
      EMAILJS_SERVICE_ID: "",
      EMAILJS_TEMPLATE_ID: "",
      EMAILJS_PUBLIC_KEY: "",
      EMAILJS_PRIVATE_KEY: "",
      COMPANY_TIMEZONE: "Asia/Kolkata",
      TEST_CURRENT_DATE: "2026-11-04", // Wednesday, working day
      TEST_CURRENT_TIME: "08:30",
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
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });

  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await context.grantPermissions(["camera"], { origin: baseUrl });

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
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

test("Scenario 1 — Employee login and dashboard initial rendering", async () => {
  await page.goto(`${baseUrl}/employee/`);
  await page.waitForLoadState("networkidle");

  const title = await page.title();
  assert.ok(title.includes("MetaMinds"), `Expected title to include MetaMinds, got: ${title}`);

  // Fill in employee login form
  await page.click("#login-identifier");
  await page.fill("#login-identifier", "worker@metaminds.local");

  await page.click("#login-password");
  await page.fill("#login-password", "Employee@SecurePassword123!");

  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();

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

  await page.locator(".side-nav button:has-text('My team')").click();
  await page.getByRole("heading", { name: "My team", exact: true }).waitFor({ state: "visible" });
  const signedInUser = await page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).user);
  assert.equal(
    await page.getByRole("button", { name: /Restricted \/ former/ }).count(),
    0,
    `Employee restricted section should be hidden (role=${signedInUser?.role}).`,
  );
  await page.locator(".side-nav button:has-text('Dashboard')").click();
  await page.locator(".profile-panel").waitFor({ state: "visible" });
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
  assert.ok(modalTitle.includes("How would you like to end your session?"));
  assert.equal(await modal.locator("#checkout-opt-take_break").count(), 0, "Expected redundant Take a Break option removed from Check-Out modal.");
  assert.equal(await modal.getByText("Additional details").count(), 0, "Expected unnecessary Additional details toggle removed from Check-Out modal.");

  // Select "Other Reason" option card
  await page.click("label[for='checkout-opt-other']");

  // Verify explanation textarea appears
  const noteInput = page.locator("#checkout-other-reason");
  await noteInput.waitFor({ state: "visible" });

  // Try submitting without note
  const confirmBtn = modal.locator("button[type='submit']");
  await confirmBtn.click();

  const errorBanner = page.locator(".checkout-error-banner");
  await errorBanner.waitFor({ state: "visible" });
  let errorText = await errorBanner.innerText();
  assert.ok(errorText.includes("Please provide an explanation"), `Expected explanation prompt, got: ${errorText}`);

  // Try submitting < 3 characters
  await noteInput.fill("ab");
  await confirmBtn.click();
  await errorBanner.waitFor({ state: "visible" });
  errorText = await errorBanner.innerText();
  assert.ok(errorText.includes("at least 3 characters"), `Expected 3 characters requirement, got: ${errorText}`);

  // Provide valid explanation
  await noteInput.fill("Leaving early for an off-site client coordination meeting.");

  // Switch to Workday Complete and test mandatory daily work report validation
  await page.click("label[for='checkout-opt-workday_complete']");
  const summaryInput = page.locator("#daily-work-summary");
  await summaryInput.waitFor({ state: "visible" });

  await confirmBtn.click();
  await errorBanner.waitFor({ state: "visible" });
  errorText = await errorBanner.innerText();
  assert.ok(errorText.includes("Please provide a summary"), `Expected summary prompt, got: ${errorText}`);

  await summaryInput.fill("Too short text");
  await confirmBtn.click();
  await errorBanner.waitFor({ state: "visible" });
  errorText = await errorBanner.innerText();
  assert.ok(errorText.includes("at least 20 characters"), `Expected min 20 chars error, got: ${errorText}`);

  await capture("05_checkout_modal_validation.png");

  // Escape closes modal
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });

  // Re-open modal and submit valid daily work report
  await checkOutBtn.click();
  await modal.waitFor({ state: "visible" });
  await page.click("label[for='checkout-opt-workday_complete']");
  await page.locator("#daily-work-summary").fill(
    "Completed development and verification of employee attendance workflows and daily work reporting.",
  );
  await modal.locator("button[type='submit']").click();

  await modal.waitFor({ state: "hidden" });

  const completedIndicator = page.locator(".attendance-indicator.indicator-complete");
  await completedIndicator.waitFor({ state: "visible", timeout: 5000 });

  const completedBtn = page.locator(".attendance-actions button[title='Workday completed']:has-text('Completed')");
  await completedBtn.waitFor({ state: "visible" });
  assert.ok(await completedBtn.isDisabled(), "Completed button should be disabled.");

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

test("Scenario 6 — Unified Avg. Work Hours Completion (62% and Unconfigured Target) & No Redundant Report Card", async () => {
  // Verify employee analytics + Future Events side-by-side layout and full-section chart occupancy
  const sideGrid = page.locator(".employee-analytics-events-grid");
  await sideGrid.waitFor({ state: "visible" });
  const chartBox = await page.locator(".work-hours-lollipop-card").boundingBox();
  const eventsBox = await page.locator(".employee-analytics-events-grid > .fe-panel").boundingBox();
  assert.ok(chartBox && eventsBox, "Expected Avg. Work Hours and Future Events side-by-side boxes");
  assert.ok(eventsBox.x > chartBox.x, `Expected Future Events beside Avg. Work Hours; got chart.x=${chartBox.x}, events.x=${eventsBox.x}`);
  const svgMetrics = await page.locator(".lollipop-chart-wrapper svg.lollipop-svg").evaluate((el) => {
    const parent = (el.parentElement || el).getBoundingClientRect();
    const self = el.getBoundingClientRect();
    return { parentW: parent.width, svgW: self.width };
  });
  assert.ok(Math.abs(svgMetrics.parentW - svgMetrics.svgW) <= 4, `Expected SVG chart to occupy full wrapper width: ${JSON.stringify(svgMetrics)}`);

  // Redundant Attendance Report card is consolidated into Avg. Work Hours & Recent attendance
  assert.equal(await page.locator(".attendance-report-panel").count(), 0);

  const headingCopy = page.locator(".work-hours-lollipop-card .chart-heading-copy");
  const controlsRight = page.locator(".work-hours-lollipop-card .chart-controls-right");
  const headingBox = await headingCopy.boundingBox();
  const controlsBox = await controlsRight.boundingBox();
  assert.ok(headingBox && controlsBox, "Expected Avg. Work Hours heading and right-side controls boxes");
  assert.ok(controlsBox.x > headingBox.x, `Expected Check date/period controls to the right of Avg. Work Hours heading; got heading.x=${headingBox.x}, controls.x=${controlsBox.x}`);

  // Verify calendar popover opens without clipping behind sidebar
  await page.locator("button[aria-label='Check attendance for date']").click();
  const calPop = page.locator(".cal-popover");
  await calPop.waitFor({ state: "visible" });
  const sidebarBox = await page.locator("aside.sidebar").boundingBox();
  const calBox = await calPop.boundingBox();
  assert.ok(calBox && sidebarBox, "Expected calendar popover and sidebar bounding boxes");
  assert.ok(calBox.x >= sidebarBox.x + sidebarBox.width - 1, `Calendar clipped left of sidebar: cal.x=${calBox.x}, sidebarRight=${sidebarBox.x + sidebarBox.width}`);
  await page.locator("button[aria-label='Check attendance for date']").click();

  // With 296m worked and 480m target (8h), Avg. Work Hours shows 4h 56m and 62% target completion
  const chartHeader = await page.locator(".work-hours-lollipop-card .chart-heading-controls p").innerText();
  assert.ok(chartHeader.includes("4h 56m"), `Expected Avg. Work Hours header to display 4h 56m, got: ${chartHeader}`);
  assert.ok(chartHeader.includes("62%"), `Expected Avg. Work Hours header to display 62%, got: ${chartHeader}`);

  // Capture Screenshot 8
  await capture("08_attendance_report_62_percent.png");

  // Test unconfigured target state
  db.prepare("UPDATE company_settings SET value = 'false' WHERE key = 'attendance_policy_confirmed'").run();

  await page.reload();
  await page.waitForLoadState("networkidle");

  const unconfiguredHeader = await page.locator(".work-hours-lollipop-card .chart-heading-controls p").innerText();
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
  const checkOutBtn = page.locator(".attendance-actions button[title='Workday completed']:has-text('Completed')");
  // Today's attendance is completed, so check that the button has proper accessibility
  assert.ok(await checkOutBtn.isDisabled());

  // Test SVG chart keyboard focus
  const chartNodes = page.locator(".work-hours-lollipop-card .axis-node");
  const count = await chartNodes.count();
  assert.ok(count > 0, "Work hours lollipop chart should have interactive axis nodes.");

  const firstNode = chartNodes.first();
  await firstNode.focus();
  const ariaLabel = await firstNode.getAttribute("aria-label");
  assert.ok(ariaLabel && ariaLabel.length > 0, "Axis node should have descriptive aria-label.");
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
  const employeeInformation = page.locator(".profile-info-subcard");
  await employeeInformation.hover();
  assert.equal(await employeeInformation.evaluate((element) => getComputedStyle(element).transform), "none");
  assert.equal(await page.locator(".profile-edit-grid").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Upload image" }).count(), 0);

  // Enter edit mode first
  await page.getByRole("button", { name: /Edit Profile/i }).click();
  await page.locator(".profile-edit-grid").waitFor({ state: "visible" });
  await page.getByLabel("Phone (Editable)").fill("+91 98765 43210");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.locator(".profile-two-col-grid").getByText("+91 98765 43210").waitFor({ state: "visible" });

  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await page.getByRole("button", { name: /Edit Profile/i }).click();
  assert.equal(await page.getByRole("button", { name: "Upload image" }).count(), 1);
  assert.equal(
    (await page.getByRole("button", { name: "Take photo" }).count()) +
      (await page.getByRole("button", { name: "Retake photo" }).count()),
    1,
  );
  assert.equal(await page.getByRole("button", { name: /Remove photo/i }).count(), 0);
  await page.getByRole("button", { name: "Upload image" }).click();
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
  assert.equal(await page.getByRole("button", { name: /Remove photo/i }).count(), 0);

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

test("Scenario 14 — 4-step registration requires a camera headshot, collects 6 encrypted documents, and CEO can inspect & approve", async () => {
  await page.goto(`${baseUrl}/employee/`);
  await page.waitForLoadState("networkidle");
  if (await page.locator(".sidebar-logout").count()) {
    await page.locator(".sidebar-logout").click();
  }
  await page.locator("#login-identifier").click();
  await page.locator("#login-identifier").fill("ceo@metaminds.local");
  await page.locator("#login-password").click();
  await page.locator("#login-password").fill("Admin@SecurePassword123!");
  await page.locator("button[type='submit']").click();
  await completeAuthenticatorChallenge();
  await page.locator(".side-nav button:has-text('Applications')").first().click();
  await page.getByRole("button", { name: /Invite candidate/i }).click();
  await page.getByLabel("Candidate name").fill("Priya Nair");
  await page.getByLabel("Candidate email").fill("priya.nair@example.test");
  await page.getByRole("button", { name: "Create invitation" }).click();
  const inviteInput = page.getByLabel("Candidate invitation link");
  await inviteInput.waitFor({ state: "visible" });
  const invitationUrl = await inviteInput.inputValue();
  assert.match(invitationUrl, /[?&]invite=/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(invitationUrl);
  await page.getByRole("heading", { name: "Employee Application", exact: true }).waitFor({ state: "visible" });
  await page.locator(".notice-success").waitFor({ state: "visible" });
  const mobileLayout = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(mobileLayout.content <= mobileLayout.viewport, `Invitation registration page overflows mobile width: ${JSON.stringify(mobileLayout)}`);
  await page.setViewportSize({ width: 1440, height: 900 });

  assert.equal(await page.getByLabel(/Legal First Name/i).inputValue(), "Priya");
assert.equal(await page.getByLabel(/Legal Last Name/i).inputValue(), "Nair");
await page.getByLabel(/Contact Phone \/ Mobile Number/i).fill("+91 98765 12345");
  await page.getByLabel(/Door \/ House Number/i).fill("42");
  await page.getByLabel(/^Street/i).fill("Road No. 12");
  await page.getByLabel(/Area \/ Locality/i).fill("Banjara Hills");
  await page.getByLabel(/^City/i).fill("Hyderabad");
  await page.getByLabel(/^District/i).fill("Hyderabad");
  await page.getByLabel(/^State/i).fill("Telangana");
  await page.getByLabel(/^Pincode/i).fill("500034");
await page.getByLabel(/Emergency Contact Name/i).fill("Ramesh Nair");
await page.getByLabel(/Relationship/i).fill("Father");
await page.getByLabel(/Emergency Contact Phone/i).fill("+91 98765 12346");
await page.getByRole("button", { name: /Continue to Next Step/i }).click();
await page.locator(".form-error[role='alert']").waitFor({ state: "visible" });
assert.match(await page.locator(".form-error[role='alert']").innerText(), /capture your profile headshot/i);
await page.locator(".photo-upload-btn", { hasText: "Open camera" }).click();
await page.locator('video[aria-label="Live registration photo camera preview"]').waitFor({ state: "visible" });
assert.equal(await page.locator('input[type="file"][capture]').count(), 0);
await page.waitForFunction(() => {
  const video = document.querySelector('video[aria-label="Live registration photo camera preview"]');
  return video instanceof HTMLVideoElement && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
});
await page.getByRole("button", { name: "Capture photo" }).click();
await page.getByAltText("Applicant headshot preview").waitFor({ state: "visible" });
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
  assert.equal(await page.getByLabel(/Discussed Monthly Salary/i).count(), 0);
  await page.getByLabel(/Create Portal Password/i).fill("StrongBrowserPass!99");
  await page.getByLabel(/Confirm Portal Password/i).fill("StrongBrowserPass!99");
  await page.getByRole("button", { name: /Continue to Next Step/i }).click();

  await page.getByText(/Encrypted Onboarding Document Verification/i).waitFor({ state: "visible" });
  assert.equal(await page.locator(".doc-box").count(), 6);

  // Check privacy acknowledgement first without uploading docs -> must reject with missing doc error
  await page.locator(".consent-row input[type='checkbox']").check();
  await page.getByRole("button", { name: /Submit Application for HR Approval/i }).click();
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
  await page.locator("#doc-aadharFront").setInputFiles({ name: "aadhaar-front.png", mimeType: "image/png", buffer: pngBytes });
  await page.locator("#doc-aadharBack").setInputFiles({ name: "aadhaar-back.png", mimeType: "image/png", buffer: pngBytes });

  await page.getByText("Encrypted Onboarding Document Verification (6 / 6 Attached)").waitFor({ state: "visible" });
  await page.locator("input[type='checkbox']").check();
  await page.getByRole("button", { name: /Submit Application for HR Approval/i }).click();
  await page.getByRole("button", { name: /Return to Sign In/i }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: /Return to Sign In/i }).click();
  db.prepare("UPDATE employee_applications SET photo_url = ? WHERE email = ? COLLATE NOCASE")
    .run(`data:image/png;base64,${pngBytes.toString("base64")}`, "priya.nair@example.test");

  // Sign in as CEO and verify encrypted documents can be decrypted and viewed
  await page.click("#login-identifier");
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.click("#login-password");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".side-nav button:has-text('Applications')").first().click();
  const photoButton = page.getByRole("button", { name: "View Priya Nair's profile photo" });
  await photoButton.waitFor({ state: "visible" });
  await photoButton.click();
  const photoDialog = page.getByRole("dialog", { name: "Priya Nair profile photo" });
  await photoDialog.waitFor({ state: "visible" });
  assert.equal(await photoDialog.locator("img").getAttribute("draggable"), "false");
  assert.equal(await photoDialog.locator("a[download], button:has-text('Download')").count(), 0);
  await photoDialog.getByRole("button", { name: "Close profile photo" }).click();
  await photoDialog.waitFor({ state: "hidden" });
  await page.getByText("6 / 6 Attached").waitFor({ state: "visible" });
  const modalPhotoButton = page.locator(".modal-photo-image-button");
  await modalPhotoButton.click();
  await photoDialog.waitFor({ state: "visible" });
  await photoDialog.getByRole("button", { name: "Close profile photo" }).click();
  await photoDialog.waitFor({ state: "hidden" });

  // View decrypted PAN Front image
  const panCard = page.locator(".kyc-doc-card", { hasText: "PAN Card (Front)" });
  await panCard.getByRole("button", { name: "View" }).click();
  const inspectorImg = page.locator(".doc-inspector-img");
  await inspectorImg.waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const img = document.querySelector(".doc-inspector-img");
    return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
  });
  assert.match((await inspectorImg.getAttribute("src")) || "", /^data:image\/png;base64,/);
  assert.equal(await inspectorImg.getAttribute("draggable"), "false");
  assert.equal(await page.locator(".doc-inspector-card a[download], .doc-inspector-card button:has-text('Download')").count(), 0);
  const inspectorBox = await inspectorImg.boundingBox();
  assert.ok(inspectorBox && inspectorBox.width <= 460 && inspectorBox.height <= 290, `Expected compact view-only image box, got ${JSON.stringify(inspectorBox)}`);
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

  await page.locator(".side-nav button:has-text('People directory')").first().click();
  const approvedEmployeeRow = page.locator("table tbody tr.table-row-interactive", { hasText: "Priya Nair" });
  await approvedEmployeeRow.waitFor({ state: "visible" });
  await approvedEmployeeRow.locator("td").nth(1).click();
  const documentsButton = page.getByRole("button", { name: "Documents", exact: true });
  await documentsButton.waitFor({ state: "visible" });
  await documentsButton.click();
  const employeeDocButton = page.locator(".emp-doc-view-btn").first();
  await employeeDocButton.waitFor({ state: "visible" });
  await employeeDocButton.click();
  await page.locator(".emp-doc-inline-preview").waitFor({ state: "visible" });
  assert.equal((await employeeDocButton.innerText()).trim(), "Close");
  await page.locator(".emp-doc-close-btn").waitFor({ state: "visible" });
  await employeeDocButton.click();
  await page.locator(".emp-doc-inline-preview").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Close attendance detail" }).click();
});

test("Scenario 15 — CEO dashboard, work assigning, directory UI, and zero-gap attendance drawer", async () => {
  await page.locator(".side-nav button:has-text('Dashboard')").click();
  await page.getByRole("heading", { name: /Good / }).waitFor({ state: "visible" });

  // Payroll and People Intelligence navigation links are disabled/commented out
  assert.equal(await page.locator(".side-nav button:has-text('People Intelligence')").count(), 0);
  assert.equal(await page.locator(".side-nav button:has-text('Payroll')").count(), 0);

  assert.equal(await page.locator("button.stat-card-interactive", { hasText: "Late arrivals" }).count(), 0);

  // CEO Work Assigning
  await page.locator(".side-nav button:has-text('Team Work')").click();
  await page.getByRole("heading", { name: "Company Work", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("heading", { name: "Assign work to staff", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("heading", { name: "All team tasks", exact: true }).waitFor({ state: "visible" });

  // People Directory redesigned cards + EmployeeAttendanceDetail zero-gap topbar check
  const seededEmployee = db.prepare("SELECT id, full_name AS fullName FROM employees WHERE employee_id = ?").get("MM-2026-0001");
  assert.ok(seededEmployee);
  const longEmployeeName = "Yenuganti Naga Venkata Vijay Kumar";
  db.prepare("UPDATE employees SET full_name = ? WHERE id = ?").run(longEmployeeName, seededEmployee.id);
  try {
    await page.locator(".side-nav button:has-text('People directory')").click();
    await page.getByRole("heading", { name: "Create a team", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("heading", { name: "Assign access", exact: true }).waitFor({ state: "visible" });
    const longNameRow = page.locator("tbody tr.table-row-interactive", { hasText: longEmployeeName });
    const directoryName = longNameRow.locator(".directory-person > span");
    await directoryName.waitFor({ state: "visible" });
    const nameTooltip = directoryName.locator(".directory-person-tooltip");
    assert.equal((await nameTooltip.textContent())?.trim(), longEmployeeName);
    await directoryName.hover();
    await nameTooltip.waitFor({ state: "visible" });
    assert.equal(await directoryName.locator("strong").evaluate((element) => getComputedStyle(element).textOverflow), "ellipsis");
    const directoryAvatar = await longNameRow.locator(".directory-person-avatar").boundingBox();
    assert.ok(directoryAvatar && directoryAvatar.width >= 40 && directoryAvatar.height >= 40);
    const nameCell = await longNameRow.locator("td").nth(0).boundingBox();
    const positionCell = await longNameRow.locator("td").nth(3).boundingBox();
    assert.ok(nameCell && positionCell && nameCell.width > positionCell.width);
    const positionName = longNameRow.locator(".directory-position-name");
    await positionName.hover();
    assert.equal(
      await positionName.evaluate((element) => getComputedStyle(element, "::after").visibility),
      "visible",
    );
  } finally {
    db.prepare("UPDATE employees SET full_name = ? WHERE id = ?").run(seededEmployee.fullName, seededEmployee.id);
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.locator(".side-nav button:has-text('People directory')").click();
  }

  // Open an employee attendance detail panel by clicking ANY cell in the directory row (not only Name)
  await page.locator("tbody tr.table-row-interactive td").nth(1).click();
  try {
    const topbar = page.locator(".img4-topbar");
    await topbar.waitFor({ state: "visible" });
    const statusSelectBtn = page.locator(".att-status-select .mm-select-trigger");
    await statusSelectBtn.waitFor({ state: "visible" });
    const statusBox = await statusSelectBtn.boundingBox();
    assert.ok(statusBox && statusBox.height <= 40, `Expected single-pill compact All Status select height <= 40, got ${statusBox?.height}`);
    assert.equal(await page.locator(".att-filter-pill select").count(), 0);
    const scrollBody = page.locator(".img4-scroll-body");
    await scrollBody.evaluate((el) => { el.scrollTop = 450; });
    const topbarBox = await topbar.boundingBox();
    assert.ok(topbarBox && Math.abs(topbarBox.y) <= 1, `Expected img4-topbar to sit flush at y=0, got y=${topbarBox?.y}`);
  } finally {
    const closeBtn = page.getByRole("button", { name: "Close attendance detail" });
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click();
      await page.locator(".employee-attendance-backdrop").waitFor({ state: "hidden" });
    }
  }

  // Admin can view every approved employee's encrypted documents from People Directory without download or giant image lightbox
  await page.locator("tbody tr.table-row-interactive", { hasText: "Priya Nair" }).click();
  try {
    await page.locator(".img4-topbar").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Documents", exact: true }).click();
    await page.locator(".emp-docs-drawer").waitFor({ state: "visible" });
    await page.locator(".emp-doc-item").first().waitFor({ state: "visible", timeout: 10000 });
    assert.equal(await page.locator(".emp-doc-item").count(), 6);
    await page.locator(".emp-doc-item", { hasText: "PAN Card (Front)" }).getByRole("button", { name: "View" }).click();
    const inlineImg = page.locator(".emp-doc-inline-preview .doc-inspector-img");
    await inlineImg.waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const img = document.querySelector(".emp-doc-inline-preview .doc-inspector-img");
      return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
    });
    assert.match((await inlineImg.getAttribute("src")) || "", /^data:image\/png;base64,/);
    assert.equal(await inlineImg.getAttribute("draggable"), "false");
    assert.equal(await page.locator(".emp-docs-drawer a[download], .emp-docs-drawer button:has-text('Download')").count(), 0);
    const inlineBox = await inlineImg.boundingBox();
    assert.ok(inlineBox && inlineBox.width <= 460 && inlineBox.height <= 290, `Expected compact inline document preview, got ${JSON.stringify(inlineBox)}`);
  } finally {
    const closeBtn = page.getByRole("button", { name: "Close attendance detail" });
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click();
      await page.locator(".employee-attendance-backdrop").waitFor({ state: "hidden" });
    }
  }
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
  await page.waitForFunction(() => {
    const sidebar = document.querySelector("aside.sidebar");
    const button = document.querySelector(".sidebar-collapse-btn");
    return button?.getAttribute("aria-expanded") === "false"
      && sidebar !== null
      && Math.abs(sidebar.getBoundingClientRect().width - 78) < 0.1;
  }, null, { timeout: 3000 });
  const collapsedAsideBox = await sidebarAside.boundingBox();
  const collapsedBtnBox = await collapseBtn.boundingBox();
  assert.ok(collapsedAsideBox && collapsedBtnBox);
  assert.ok(
    Math.abs(collapsedBtnBox.x + collapsedBtnBox.width / 2 - (collapsedAsideBox.x + collapsedAsideBox.width)) <= 3,
    "Expected collapse button to remain centered on border line when collapsed"
  );
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => {
    const sidebar = document.querySelector("aside.sidebar");
    const button = document.querySelector(".sidebar-collapse-btn");
    return button?.getAttribute("aria-expanded") === "true"
      && sidebar !== null
      && Math.abs(sidebar.getBoundingClientRect().width - 268) < 0.1;
  }, null, { timeout: 3000 });

  const workerId = db.prepare("SELECT e.id FROM employees e JOIN users u ON u.id = e.user_id WHERE u.email = ?").get("worker@metaminds.local")?.id;
  const ceoUserId = db.prepare("SELECT id FROM users WHERE role = 'ceo' LIMIT 1").get()?.id;
  assert.ok(workerId && ceoUserId);
  const assignedTask = db.prepare(`
    INSERT INTO team_tasks(team_id, title, description, priority, status, due_date, assigned_to, created_by)
    VALUES (NULL, ?, ?, 'high', 'assigned', ?, ?, ?)
  `).run(
    "Prepare onboarding checklist",
    "Review the new employee onboarding steps.",
    "2026-11-20",
    workerId,
    ceoUserId,
  );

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
  await completeAuthenticatorChallenge();
  await page.waitForSelector(".profile-panel", { timeout: 10000 });
  await page.getByRole("heading", { name: "Assigned work", exact: true }).waitFor({ state: "visible" });
  await page.locator(".employee-assigned-work-item", { hasText: "Prepare onboarding checklist" }).waitFor({ state: "visible" });
  db.prepare("DELETE FROM team_tasks WHERE id = ?").run(Number(assignedTask.lastInsertRowid));

  // Recent attendance shows all 6 columns cleanly without horizontal clipping
  const ownBoard = page.locator(".attendance-board.attendance-board-own");
  await ownBoard.waitFor({ state: "visible" });
  assert.equal(await ownBoard.locator("[role='columnheader']:has-text('Staff member')").count(), 0);
  for (const col of ["Date", "Work timeline", "Check in", "Check out", "Duration", "Progress"]) {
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

test("Scenario 17 — Modern Topbar, live Bell Notifications, KPI card hovers, Company Work & Settings without mail controls", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".sidebar-logout").click();
  await page.click("#login-identifier");
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.click("#login-password");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.getByRole("heading", { name: /Good / }).waitFor({ state: "visible" });

  // Verify minimal Image-4-style Topbar: no search bar or noisy context capsules; quick actions + circular bell/avatar
  assert.equal(await page.locator(".topbar-search-wrap, .topbar-context-pills, .topbar-mail-chip").count(), 0);
  await page.locator(".topbar-pill-action:has-text('Add Employee')").waitFor({ state: "visible" });
  await page.locator(".topbar-avatar-btn").waitFor({ state: "visible" });

  // Verify clicking Add Employee in Topbar opens the invite popup cleanly near top-center, clears inputs after submit for easy next invite, and closes on backdrop click
  await page.locator(".topbar-pill-action:has-text('Add Employee')").click();
  await page.locator(".topbar-invite-modal").waitFor({ state: "visible" });
  await page.getByRole("heading", { name: "Invite an interviewed candidate" }).waitFor({ state: "visible" });
  const modalBox = await page.locator(".topbar-invite-modal").boundingBox();
  const eyebrowBox = await page.locator(".topbar-invite-modal .eyebrow").boundingBox();
  assert.ok(modalBox && eyebrowBox, "Expected invite modal and eyebrow to have visible bounding boxes.");
  assert.ok(eyebrowBox.y >= 16, `Expected topbar invite modal eyebrow fully visible below top viewport edge, got y=${eyebrowBox.y}`);
  await page.locator(".topbar-invite-modal input[placeholder=\"Candidate's legal name\"]").fill("Sequential One");
  await page.locator(".topbar-invite-modal input[type='email']").fill("sequential.one@example.test");
  await page.locator(".topbar-invite-modal button[type='submit']").click();
  await page.locator(".topbar-invite-modal .invite-link-result").waitFor({ state: "visible" });
  assert.equal(await page.locator(".topbar-invite-modal input[placeholder=\"Candidate's legal name\"]").inputValue(), "");
  assert.equal(await page.locator(".topbar-invite-modal input[type='email']").inputValue(), "");
  await page.locator(".topbar-invite-modal button[aria-label='Invite another candidate'], .topbar-invite-modal button:has-text('Invite another')").click();
  await page.locator(".topbar-invite-modal .invite-link-result").waitFor({ state: "hidden" });
  // Click anywhere outside the modal card on the overlay backdrop to close
  await page.mouse.click(20, 400);
  await page.locator(".topbar-invite-modal").waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: /Good / }).waitFor({ state: "visible" });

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

  // Email delivery remains server-configured and is not manageable in the portal.
  await page.locator(".sidebar-footer button:has-text('Settings'), .sidebar-footer .sidebar-action:has-text('Settings')").click();
  await page.locator(".settings-studio-shell").waitFor({ state: "visible" });
  assert.equal(await page.locator(".mail-config-surface, .settings-test-bar").count(), 0);
  assert.equal(await page.getByText("Mail Delivery", { exact: true }).count(), 0);
  assert.equal(await page.getByText("EmailJS Cloud Delivery Setup").count(), 0);
  const consentRow = page.locator(".settings-grid label.consent-row");
  const consentInputBox = await consentRow.locator("input[type='checkbox']").boundingBox();
  const consentTextBox = await consentRow.locator("span").boundingBox();
  assert.ok(consentInputBox && consentTextBox);
  assert.ok(
    consentInputBox.x < consentTextBox.x
      && Math.abs((consentInputBox.y + consentInputBox.height / 2) - (consentTextBox.y + consentTextBox.height / 2)) <= 8,
    `Expected settings consent checkbox inline with text, got input=${JSON.stringify(consentInputBox)}, text=${JSON.stringify(consentTextBox)}`,
  );
  const sidebarLogoStyle = await page.locator(".sidebar .brand-logo-img").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { objectFit: cs.objectFit, transform: cs.transform };
  });
  assert.equal(sidebarLogoStyle.objectFit, "contain");
  assert.equal(sidebarLogoStyle.transform, "none");
  await capture("20_settings_without_mail_controls.png");
});

test("Scenario 18 — Classic Login with moving background icons and Team Lead weighted side-by-side layout with real data", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".sidebar-logout").click();

  // 1. Verify simple centered Login UI with 12 continuously animated drifting background icons
  await page.locator(".simple-auth-shell .simple-auth-card").waitFor({ state: "visible" });
  const bgIconCount = await page.locator(".simple-auth-shell .auth-shell-backside-icons .shell-bg-icon").count();
  assert.equal(bgIconCount, 12, "Expected 12 moving background icons on Login screen");
  const animState = await page.locator(".simple-auth-shell .shell-icon-1").evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return { name: cs.animationName, iter: cs.animationIterationCount, state: cs.animationPlayState };
  });
  assert.notEqual(animState.name, "none");
  assert.equal(animState.iter, "infinite");
  assert.equal(animState.state, "running");
  await capture("21_login_simple_moving_icons.png");

  // 2. Seed a Team Lead user assigned to team 1 and verify Team attendance today + Future Events share one line without clipping
  const leadUserId = Number(
    db.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'team_lead', 1)")
      .run("lead@metaminds.local", hashPassword("Lead@SecurePassword123!")).lastInsertRowid,
  );
  const leadEmpId = Number(
    db.prepare(`
      INSERT INTO employees (user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date)
      VALUES (?, ?, ?, 'employee', ?, 1, 1, '2026-10-01')
    `).run(leadUserId, "MM-2026-0099", "Vikram Desai", "Engineering Lead").lastInsertRowid,
  );
  db.prepare("INSERT OR IGNORE INTO team_members(team_id, employee_id) VALUES (1, ?)").run(leadEmpId);
  db.prepare("INSERT OR IGNORE INTO team_members(team_id, employee_id) VALUES (1, 1)").run();

  await page.click("#login-identifier");
  await page.fill("#login-identifier", "lead@metaminds.local");
  await page.click("#login-password");
  await page.fill("#login-password", "Lead@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".employee-analytics-events-grid").waitFor({ state: "visible" });

  // Verify Employee-style 2-row personal UI in Team Lead: Today at work + YOUR PROFILE, and Avg. Work Hours + Future Events
  const todayCard = page.locator(".employee-grid .today-panel");
  const profileCard = page.locator(".employee-grid .profile-panel");
  await todayCard.waitFor({ state: "visible" });
  await profileCard.waitFor({ state: "visible" });
  const todayBox = await todayCard.boundingBox();
  const profileBox = await profileCard.boundingBox();
  assert.ok(todayBox && profileBox && Math.abs(todayBox.y - profileBox.y) <= 4 && todayBox.width > profileBox.width,
    `Expected Today at work beside YOUR PROFILE on Team Lead Overview: today=${JSON.stringify(todayBox)} profile=${JSON.stringify(profileBox)}`);

  const avgCard = page.locator(".employee-analytics-events-grid .work-hours-lollipop-card");
  const fePanel = page.locator(".employee-analytics-events-grid .fe-panel");
  await avgCard.waitFor({ state: "visible" });
  await fePanel.waitFor({ state: "visible" });
  const avgBox = await avgCard.boundingBox();
  const feBox = await fePanel.boundingBox();
  assert.ok(avgBox && feBox && Math.abs(avgBox.y - feBox.y) <= 4 && avgBox.width > feBox.width * 1.5,
    `Expected Avg. Work Hours prioritized beside Future Events on Team Lead Overview: avg=${JSON.stringify(avgBox)} fe=${JSON.stringify(feBox)}`);

  const employeeUser = db.prepare(`
    SELECT u.id, u.active, u.restricted_at AS restrictedAt
    FROM users u JOIN employees e ON e.user_id = u.id
    WHERE e.employee_id = ?
  `).get("MM-2026-0001");
  assert.ok(employeeUser);
  await page.locator(".side-nav button:has-text('My team')").click();
  await page.getByRole("heading", { name: "My team", exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: /Restricted \/ former/ }).count(), 0);

  try {
    db.prepare("UPDATE users SET active = 0, restricted_at = ? WHERE id = ?")
      .run(new Date().toISOString(), employeeUser.id);
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.locator(".side-nav button:has-text('My team')").click();
    await page.getByRole("heading", { name: "My team", exact: true }).waitFor({ state: "visible" });
    const teamEmployees = await page.evaluate(async () => (await (await fetch("/api/employees")).json()));
    assert.ok(
      teamEmployees.some((employee) => employee.employeeId === "MM-2026-0001" && employee.restrictedAt),
      "Team Lead directory API should include restricted people from their team.",
    );
    const restrictedSection = page.getByRole("button", { name: /Restricted \/ former/ });
    await restrictedSection.waitFor({ state: "visible" });
    await restrictedSection.click();
    const restrictedRow = page.locator("table tbody tr", { hasText: "Arjun Sharma" });
    await restrictedRow.locator(".status-restricted").waitFor({ state: "visible" });
    assert.equal(await restrictedRow.getByRole("button", { name: /Restrict login|Delete employee data/ }).count(), 0);
  } finally {
    db.prepare("UPDATE users SET active = ?, restricted_at = ? WHERE id = ?")
      .run(employeeUser.active, employeeUser.restrictedAt, employeeUser.id);
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.locator(".side-nav button:has-text('My team')").click();
    await page.getByRole("heading", { name: "My team", exact: true }).waitFor({ state: "visible" });
    assert.equal(await page.getByRole("button", { name: /Restricted \/ former/ }).count(), 0);
  }

  await page.locator(".side-nav button:has-text('Dashboard')").click();
  await page.locator(".overview-hero").waitFor({ state: "visible" });
  const teamBoard = page.locator(".attendance-board-panel .attendance-board");
  for (const col of ["Staff member", "Date", "Work timeline", "Check in", "Check out", "Duration", "Progress"]) {
    await teamBoard.locator(`[role='columnheader']:has-text('${col}')`).waitFor({ state: "visible" });
  }
  const boardMetrics = await teamBoard.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  assert.ok(boardMetrics.scrollWidth <= boardMetrics.clientWidth + 2, `Expected 7-col board unclipped: ${JSON.stringify(boardMetrics)}`);
  await capture("22_team_lead_side_by_side_real_data.png");
});

test("Scenario 19 — Updated Login, clean Heroes, zero-overflow Future Events form, Applications gap, CustomSelect dropdowns, and redesigned CEO/Team Lead Settings", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".sidebar-logout").click();

  // 1. Login form has no Register link, taller card height >= 520px, Sign-in button icon, and unified Poppins typography
  const loginCard = page.locator(".simple-auth-card");
  await loginCard.waitFor({ state: "visible" });
  const activeFontFamily = await page.evaluate(() => window.getComputedStyle(document.body).fontFamily);
  assert.match(activeFontFamily, /Poppins/i, `Expected unified Poppins font across project, got: ${activeFontFamily}`);
  assert.equal(await page.getByText("Register now").count(), 0);
  const loginCardBox = await loginCard.boundingBox();
  assert.ok(loginCardBox && loginCardBox.height >= 520, `Expected taller login card >= 520px, got ${loginCardBox?.height}`);
  assert.ok((await page.locator(".simple-auth-submit svg").count()) >= 1, "Expected icon inside Sign in button");
  await capture("23_login_v2_clean.png");

  // 2. CEO Overview: simplest hero without action buttons, distinct Future Events color, zero-overflow Add Event form
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".overview-hero").waitFor({ state: "visible" });
  assert.equal(await page.locator(".overview-hero button").count(), 0, "Expected OverviewHero without action buttons");

  const ceoFePanel = page.locator(".fe-panel");
  const feHeaderCheck = await ceoFePanel.evaluate((el) => {
    const title = el.querySelector(".fe-header h2")?.getBoundingClientRect();
    const addBtn = el.querySelector(".fe-add-btn")?.getBoundingClientRect();
    const viewBtn = el.querySelector(".fe-view-all-btn")?.getBoundingClientRect();
    const panelRect = el.getBoundingClientRect();
    return {
      titleHeight: title?.height ?? 0,
      addHeight: addBtn?.height ?? 0,
      viewHeight: viewBtn?.height ?? 0,
      addFits: (addBtn?.right ?? 0) <= panelRect.right - 10,
      viewFits: (viewBtn?.right ?? 0) <= panelRect.right - 10,
    };
  });
  assert.ok(
    feHeaderCheck.titleHeight <= 28 && feHeaderCheck.addHeight <= 36 && feHeaderCheck.viewHeight <= 36 && feHeaderCheck.addFits && feHeaderCheck.viewFits,
    `Expected single-line Future Events title and action pills inside card bounds: ${JSON.stringify(feHeaderCheck)}`
  );
  await ceoFePanel.locator(".fe-add-btn").click();
  await ceoFePanel.locator(".fe-add-form").waitFor({ state: "visible" });
  const feMetrics = await ceoFePanel.evaluate((el) => {
    const form = el.querySelector(".fe-add-form");
    const panelRect = el.getBoundingClientRect();
    const formRect = form.getBoundingClientRect();
    return {
      panelScrollWidth: el.scrollWidth,
      panelClientWidth: el.clientWidth,
      formRightOverflow: formRect.right - panelRect.right,
    };
  });
  assert.ok(feMetrics.formRightOverflow <= 1, `Expected Future Events form within panel bounds: ${JSON.stringify(feMetrics)}`);
  await capture("24_ceo_overview_v2.png");

  // 3. Applications page has clean vertical gap between Invite card and Candidate invitations table
  await page.locator(".side-nav button:has-text('Applications')").first().click();
  await page.getByRole("button", { name: "Invite candidate" }).click();
  const drawerBox = await page.locator(".apps-invite-drawer").boundingBox();
  const invitesCardBox = await page.locator(".apps-section-card").first().boundingBox();
  assert.ok(drawerBox && invitesCardBox);
  assert.ok(
    invitesCardBox.y - (drawerBox.y + drawerBox.height) >= 16,
    `Expected clean vertical gap between invite drawer and invitations table`
  );
  await capture("25_applications_v2.png");

  // 4. People Directory custom dropdowns
  await page.locator(".side-nav button:has-text('People directory')").click();
  const teamSelectTrigger = page.locator("#dir-assign-team");
  await teamSelectTrigger.waitFor({ state: "visible" });
  await teamSelectTrigger.click();
  await page.locator(".mm-select-popover").waitFor({ state: "visible" });
  await page.waitForTimeout(160);
  await capture("26_directory_custom_select.png");
  await page.keyboard.press("Escape");

  // 5. Redesigned CEO Settings Studio (Attendance, Holidays, EmailJS, Security) + Sticky Left Rail & Centered Card Icon Check
  await page.locator(".sidebar-footer button:has-text('Settings')").click();
  await page.locator(".settings-studio-shell").waitFor({ state: "visible" });
  await page.locator(".holiday-schedule-list .holiday-row-card").first().waitFor({ state: "visible" });
  const summaryIconAligned = await page.locator(".settings-summary-icon").first().evaluate((el) => {
    const iconBox = el.getBoundingClientRect();
    const svgBox = el.querySelector("svg").getBoundingClientRect();
    return {
      dx: Math.abs((svgBox.left + svgBox.width / 2) - (iconBox.left + iconBox.width / 2)),
      dy: Math.abs((svgBox.top + svgBox.height / 2) - (iconBox.top + iconBox.height / 2)),
    };
  });
  assert.ok(summaryIconAligned.dx <= 2 && summaryIconAligned.dy <= 2, JSON.stringify(summaryIconAligned));
  await page.evaluate(() => window.scrollTo(0, 620));
  await page.waitForTimeout(120);
  const railBox = await page.locator(".settings-rail").boundingBox();
  assert.ok(railBox && railBox.y >= 70 && railBox.y <= 115, `Expected sticky settings rail near y=88 after scroll, got y=${railBox?.y}`);
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.equal(await page.locator(".settings-rail-btn").filter({ hasText: "Mail Delivery" }).count(), 0);
  assert.equal(await page.locator(".mail-config-surface, .settings-test-bar").count(), 0);
  assert.equal(await page.getByText("EmailJS Cloud Delivery Setup").count(), 0);
  await capture("27_ceo_settings_studio.png");

  // 6. Switch to Team Lead and verify redesigned Team Lead Settings Studio + zero-overflow FE add form
  await page.locator(".sidebar-logout").click();
  await page.fill("#login-identifier", "lead@metaminds.local");
  await page.fill("#login-password", "Lead@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".employee-analytics-events-grid").waitFor({ state: "visible" });
  assert.equal(await page.locator(".overview-hero button").count(), 0, "Expected Team Lead hero without action buttons");

  const leadFePanel = page.locator(".employee-analytics-events-grid .fe-panel");
  await leadFePanel.locator(".fe-add-btn").click();
  const leadFeCheck = await leadFePanel.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const row = el.querySelector(".fe-time-grid");
    const rowRect = row.getBoundingClientRect();
    return {
      overflowRight: rowRect.right - rect.right,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    };
  });
  assert.ok(leadFeCheck.overflowRight <= 1 && leadFeCheck.scrollWidth <= leadFeCheck.clientWidth + 2, JSON.stringify(leadFeCheck));

  await page.locator(".sidebar-footer button:has-text('Settings')").click();
  await page.locator(".settings-studio-shell").waitFor({ state: "visible" });
  await page.getByRole("heading", { name: "Notifications & Workspace Preferences" }).waitFor({ state: "visible" });
  await capture("28_team_lead_settings_studio.png");
});

test("Scenario 20 — Camera-only registration without salary, strict emergency validation, edge notification popup, and per-login Authenticator", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  if (page.url() === "about:blank") await page.goto(`${baseUrl}/employee/`);
  if (await page.locator(".sidebar-logout").count()) {
    await page.locator(".sidebar-logout").click();
  }
  await page.locator("#login-identifier").waitFor({ state: "visible" });

  // Log in as CEO to verify invitation UI & create an invite without Upload photo or Salary
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".side-nav button:has-text('Applications')").first().click();
  await page.getByRole("button", { name: /Invite candidate/i }).click();
  await page.getByLabel("Candidate name").fill("Neha Kulkarni");
  await page.getByLabel("Candidate email").fill("neha.browser@example.test");
  await page.getByRole("button", { name: "Create invitation" }).click();
  await page.locator(".invite-link-result").waitFor({ state: "visible" });
  const inviteText = await page.locator(".invite-link-result strong").innerText();
  assert.ok(!/via EmailJS/i.test(inviteText), `Expected professional copy without EmailJS plumbing, got: ${inviteText}`);
  const inviteUrl = await page.getByLabel("Candidate invitation link").inputValue();
  await page.locator(".sidebar-logout").click();
  await page.locator("#login-identifier").waitFor({ state: "visible" });

  // Open invitation in registration view: verify Upload photograph is absent, Open camera exists, and Legal Name vs Emergency conflict blocks step 1
  await page.goto(inviteUrl);
  await page.getByRole("heading", { name: "Employee Application", exact: true }).waitFor({ state: "visible" });
  for (const width of [320, 375, 650]) {
    await page.setViewportSize({ width, height: 812 });
    const mobileStepper = await page.locator(".step-indicator").evaluate((stepper) => {
      const bounds = stepper.getBoundingClientRect();
      return Array.from(stepper.querySelectorAll(".step-number"), (marker) => {
        const rect = marker.getBoundingClientRect();
        return { left: rect.left, right: rect.right, stepperLeft: bounds.left, stepperRight: bounds.right };
      });
    });
    assert.equal(mobileStepper.length, 4);
    assert.ok(
      mobileStepper.every((item) => item.left >= item.stepperLeft - 1 && item.right <= item.stepperRight + 1),
      `Step markers overflow at ${width}px: ${JSON.stringify(mobileStepper)}`,
    );
    assert.match(await page.locator(".step-mobile-caption").innerText(), /STEP 01 \/ 04\s+Personal Profile/);
    assert.equal(await page.locator(".step-item[aria-current='step']").count(), 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await page.getByRole("button", { name: /Upload photograph/i }).count(), 0);
  await page.locator(".photo-upload-btn", { hasText: "Open camera" }).waitFor({ state: "visible" });
  await page.locator(".photo-upload-btn", { hasText: "Open camera" }).click();
  await page.locator('video[aria-label="Live registration photo camera preview"]').waitFor({ state: "visible" });
  assert.equal(await page.locator('input[type="file"][capture]').count(), 0);
  await page.waitForFunction(() => {
    const video = document.querySelector('video[aria-label="Live registration photo camera preview"]');
    return video instanceof HTMLVideoElement && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
  });
  await page.getByRole("button", { name: "Capture photo" }).click();
  await page.getByAltText("Applicant headshot preview").waitFor({ state: "visible" });

  await page.getByLabel(/Legal First Name/i).fill("Neha");
  await page.getByLabel(/Legal Last Name/i).fill("Kulkarni");
  await page.getByLabel(/Contact Phone \/ Mobile Number/i).fill("+91 98765 11111");
  await page.getByLabel(/Door \/ House Number/i).fill("45");
  await page.getByLabel(/^Street/i).fill("Jubilee Hills Road");
  await page.getByLabel(/Area \/ Locality/i).fill("Jubilee Hills");
  await page.getByLabel(/^City/i).fill("Hyderabad");
  await page.getByLabel(/^District/i).fill("Hyderabad");
  await page.getByLabel(/^State/i).fill("Telangana");
  await page.getByLabel(/^Pincode/i).fill("500033");
  await page.getByLabel(/Emergency Contact Name/i).fill("Neha Kulkarni");
  await page.getByLabel(/Relationship/i).fill("Self");
  await page.getByLabel(/Emergency Contact Phone/i).fill("+91 98765 22222");
  await page.getByRole("button", { name: /Continue to Next Step/i }).click();
  await page.getByText(/Emergency contact name must be different from your full name/i).waitFor({ state: "visible" });

  // Return to Login and test Office-Hours Authenticator for worker@metaminds.local + Edge Notification popup
  await page.getByRole("button", { name: "Back to sign in" }).click();
  await page.locator("#login-identifier").waitFor({ state: "visible" });

  // Seed an unread event notification for the worker and verify direct sign-in goes straight to dashboard.
  const workerUser = db.prepare("SELECT id, email FROM users WHERE email = 'worker@metaminds.local'").get();
  db.prepare("DELETE FROM notifications WHERE user_id = ?").run(workerUser.id);
  db.prepare("INSERT INTO notifications(user_id, category, title, message) VALUES (?, 'event', 'Townhall Sync', 'Scheduled today at 15:00.')")
    .run(workerUser.id);

  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-04", "x-test-time": "11:30" });
  await page.fill("#login-identifier", "worker@metaminds.local");
  await page.fill("#login-password", "Employee@SecurePassword123!");
  await page.click("button[type='submit']");

  // Verifies edge notification popup card, bell unread badge, and chime timestamp on dashboard directly (no MFA step)
  assert.equal(await page.locator("#mfa-totp-code").count(), 0);
  await page.locator(".notification-edge-card:has-text('Townhall Sync')").waitFor({ state: "visible" });
  await page.locator(".notification-badge-count").waitFor({ state: "visible" });
  const chimeTs = await page.evaluate(() => document.documentElement.dataset.lastNotificationChime || "");
  assert.ok(chimeTs.length > 0, "Expected Web Audio notification chime trigger timestamp");
  await capture("29_edge_notification_direct_login.png");

  // Re-login across different hours and days goes straight to dashboard without Authenticator prompts.
  await page.locator(".sidebar-logout").click();
  await page.locator("#login-identifier").waitFor({ state: "visible" });
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-05", "x-test-time": "10:30" });
  await page.fill("#login-identifier", "worker@metaminds.local");
  await page.fill("#login-password", "Employee@SecurePassword123!");
  await page.click("button[type='submit']");
  await page.getByRole("heading", { name: /Good / }).waitFor({ state: "visible" });
  assert.equal(await page.locator("#mfa-totp-code").count(), 0);
  await page.setExtraHTTPHeaders({});
  await page.locator(".sidebar-logout").click();
  await page.locator("#login-identifier").waitFor({ state: "visible" });
});

test("Scenario 21 — Priority-sorted work board, Team Lead priority dropdown, CEO chart+events layout, vertical shift timeline, capsule shadow, and compact Leave", async () => {
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-04", "x-test-time": "19:00" });
  await page.goto(`${baseUrl}/employee/`);
  await page.locator("#login-identifier").waitFor({ state: "visible" });

  // 1. Verify CEO Overview places Future Events next to Attendance Analytics Chart with chart priority and edge scrollbar
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".ceo-analytics-events-grid").waitFor({ state: "visible" });

  const ceoGridMetrics = await page.locator(".ceo-analytics-events-grid").evaluate((grid) => {
    const chart = grid.querySelector(".attendance-analytics-panel")?.getBoundingClientRect();
    const fe = grid.querySelector(".fe-panel")?.getBoundingClientRect();
    const scrollRegion = grid.querySelector(".fe-scroll-region")?.getBoundingClientRect();
    return {
      sameRow: Boolean(chart && fe && Math.abs(chart.top - fe.top) <= 4),
      chartWidth: chart?.width ?? 0,
      feWidth: fe?.width ?? 0,
      scrollRightGap: fe && scrollRegion ? Math.abs(fe.right - scrollRegion.right) : 999,
    };
  });
  assert.ok(ceoGridMetrics.sameRow, `Expected AttendanceAnalyticsChart & FutureEvents on same row: ${JSON.stringify(ceoGridMetrics)}`);
  assert.ok(ceoGridMetrics.chartWidth > ceoGridMetrics.feWidth * 1.5, `Expected chart prioritized wider than Future Events: ${JSON.stringify(ceoGridMetrics)}`);
  assert.ok(ceoGridMetrics.scrollRightGap <= 6, `Expected Future Events scrollbar flush at section right edge: ${JSON.stringify(ceoGridMetrics)}`);

  // Verify vertical Shift Rhythm SVG chart in AttendanceTable uses height (>= 40px) and shows interactive bar hover tooltip
  const shiftRhythmBox = await page.locator(".shift-rhythm-svg").first().boundingBox();
  assert.ok(shiftRhythmBox && shiftRhythmBox.height >= 40, `Expected vertical ShiftRhythm SVG height >= 40px, got ${JSON.stringify(shiftRhythmBox)}`);
  assert.equal(await page.locator(".shift-rhythm-svg").first().locator("rect.shift-rhythm-bar").count(), 20);
  await page.locator(".shift-rhythm-svg .shift-rhythm-slot[data-slot-kind='work']").first().hover();
  const barTooltip = page.locator(".shift-bar-tooltip");
  await barTooltip.waitFor({ state: "visible" });
  assert.match(await barTooltip.innerText(), /Working|Active work/i);
  await capture("35_shift_bar_hover_tooltip.png");
  await page.mouse.move(10, 10);
  await barTooltip.waitFor({ state: "hidden" });
  await capture("33_ceo_chart_and_future_events.png");

  await page.locator(".sidebar-logout").click();
  await page.locator("#login-identifier").waitFor({ state: "visible" });

  // 2. Seed a distinct personal attendance record (8h 15m on 2026-11-03) for Team Lead and verify Team Lead Overview personal workday + Avg. Work Hours
  const leadEmp = db.prepare("SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = 'lead@metaminds.local')").get();
  if (leadEmp?.id) {
    db.prepare(`
      INSERT OR REPLACE INTO attendance_records (employee_id, attendance_date, check_in, check_out, worked_minutes, break_minutes, status, checkout_reason)
      VALUES (?, '2026-11-03', '2026-11-03T04:30:00.000Z', '2026-11-03T12:45:00.000Z', 495, 0, 'completed', 'workday_complete')
    `).run(leadEmp.id);
  }

  await page.fill("#login-identifier", "lead@metaminds.local");
  await page.fill("#login-password", "Lead@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".overview-hero").waitFor({ state: "visible" });
  assert.equal(await page.getByRole("heading", { name: "Team work-hours trend" }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Attendance exceptions" }).count(), 0);

  // Verify Employee-style Today at work + YOUR PROFILE and Avg. Work Hours + Future Events on Team Lead Overview
  await page.locator(".employee-grid").waitFor({ state: "visible" });
  await page.locator(".employee-analytics-events-grid").waitFor({ state: "visible" });
  const leadPersonalMetrics = await page.locator(".employee-analytics-events-grid").evaluate((grid) => {
    const chartCard = grid.querySelector(".work-hours-lollipop-card")?.getBoundingClientRect();
    const feCard = grid.querySelector(".fe-panel")?.getBoundingClientRect();
    return {
      sameRow: Boolean(chartCard && feCard && Math.abs(chartCard.top - feCard.top) <= 4),
      chartWidth: chartCard?.width ?? 0,
      feWidth: feCard?.width ?? 0,
    };
  });
  assert.ok(leadPersonalMetrics.sameRow && leadPersonalMetrics.chartWidth > leadPersonalMetrics.feWidth,
    `Expected Avg. Work Hours beside Future Events on Team Lead Overview: ${JSON.stringify(leadPersonalMetrics)}`);
  await page.locator(".employee-grid .profile-panel h2").waitFor({ state: "visible" });
  await page.locator(".employee-grid .attendance-actions button:has-text('Check in')").waitFor({ state: "visible" });

  // Verify Team Lead Avg. Work Hours Check date lookup resolves his own 8h 15m record on Nov 3
  await page.locator(".employee-analytics-events-grid button[aria-label='Check attendance for date']").click();
  await page.locator(".cal-day-cell.cal-day-current:not(:disabled) span").filter({ hasText: /^3$/ }).click();
  const leadLookupBar = page.locator(".employee-analytics-events-grid .chart-date-lookup-bar");
  await leadLookupBar.waitFor({ state: "visible" });
  const leadLookupText = await leadLookupBar.innerText();
  assert.ok(leadLookupText.includes("8h 15m"), `Expected Team Lead personal Nov 3 duration 8h 15m, got: ${leadLookupText}`);
  const noOverlap = await page.evaluate(() => {
    const chartCard = document.querySelector(".employee-analytics-events-grid .work-hours-lollipop-card")?.getBoundingClientRect();
    const lookup = document.querySelector(".employee-analytics-events-grid .chart-date-lookup-bar")?.getBoundingClientRect();
    const analytics = document.querySelector(".attendance-analytics-panel")?.getBoundingClientRect();
    return Boolean(chartCard && lookup && analytics && lookup.bottom <= chartCard.bottom && chartCard.bottom <= analytics.top - 10);
  });
  assert.ok(noOverlap, "Expected Chart date lookup bar to stay inside Avg. Work Hours card without overlapping cards below.");
  await capture("34_team_lead_personal_avg_hours.png");
  await page.locator(".employee-analytics-events-grid .chart-date-reset").click();
  await leadLookupBar.waitFor({ state: "hidden" });

  // Verify Capsule Topbar border-radius, radial gradient background, and multi-layered shadow
  const topbarStyle = await page.locator(".topbar.topbar-minimal").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { radius: parseFloat(cs.borderRadius), bg: cs.backgroundImage, shadow: cs.boxShadow };
  });
  assert.ok(topbarStyle.radius >= 100 && topbarStyle.bg.includes("radial-gradient"), `Expected capsule topbar with radial gradient: ${JSON.stringify(topbarStyle)}`);
  assert.ok(topbarStyle.shadow && topbarStyle.shadow !== "none" && topbarStyle.shadow.split("rgba").length >= 3, `Expected layered capsule shadow: ${topbarStyle.shadow}`);

  // 3. Verify Team Lead Work Board sorts Urgent before Low and uses Priority dropdown filter + Member dropdown filter
  await page.locator(".side-nav button:has-text('Team Work')").click();
  await page.locator("#tw-priority-filter").waitFor({ state: "visible" });

  // Assign a Low priority task first, then an Urgent task, and verify Urgent renders at top
  await page.getByPlaceholder("e.g. Finalize Q4 API documentation").fill("Low priority cleanup");
  await page.getByPlaceholder(/Outline requirements/i).fill("Clean minor CSS spacing notes.");
  await page.locator(".tw-priority-pill.is-low").click();
  await page.getByRole("button", { name: "Assign work" }).click();
  await page.getByText("Low priority cleanup").waitFor({ state: "visible" });

  await page.getByPlaceholder("e.g. Finalize Q4 API documentation").fill("Urgent production hotfix");
  await page.getByPlaceholder(/Outline requirements/i).fill("Patch auth session edge case immediately.");
  await page.locator(".tw-priority-pill.is-urgent").click();
  await page.getByRole("button", { name: "Assign work" }).click();
  await page.getByText("Urgent production hotfix").waitFor({ state: "visible" });

  const firstTaskTitle = await page.locator(".team-task-card .team-task-body h3").first().innerText();
  assert.equal(firstTaskTitle.trim(), "Urgent production hotfix");

  await page.locator("#tw-member-filter").waitFor({ state: "visible" });
  const prioTriggerBox = await page.locator("#tw-priority-filter").boundingBox();
  assert.ok(prioTriggerBox && prioTriggerBox.width <= 185, `Expected All priorities dropdown compactly sized <= 185px, got ${JSON.stringify(prioTriggerBox)}`);
  await page.locator("#tw-priority-filter").click();
  await page.locator(".mm-select-option:has-text('Urgent priority')").click();
  assert.equal(await page.locator(".team-task-card").count(), 1);
  await page.locator("#tw-priority-filter").click();
  await page.locator(".mm-select-option:has-text('All priorities')").click();
  await page.waitForTimeout(200);
  await capture("30_tasks_priority_and_filters.png");

  // 4. Switch to Employee portal: verify My Work priority sort, enlarged Profile Menu, & compact Leave & Calendar
  await page.locator(".sidebar-logout").click();
  await page.fill("#login-identifier", "worker@metaminds.local");
  await page.fill("#login-password", "Employee@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".overview-hero").waitFor({ state: "visible" });

  await page.locator(".profile-trigger").click();
  const menuBox = await page.locator(".profile-menu.profile-menu-modern").boundingBox();
  assert.ok(menuBox && menuBox.width >= 300, `Expected enlarged profile dropdown >= 300px wide, got ${JSON.stringify(menuBox)}`);
  await capture("31_profile_menu_enlarged.png");
  await page.keyboard.press("Escape").catch(() => {});
  await page.locator(".profile-trigger").click();

  await page.locator(".side-nav button:has-text('Team Work')").click();
  await page.locator(".team-task-card").first().waitFor({ state: "visible" });
  const empFirstTask = await page.locator(".team-task-card .team-task-body h3").first().innerText();
  assert.equal(empFirstTask.trim(), "Urgent production hotfix");

  await page.locator(".side-nav button:has-text('Leave & Calendar')").click();
  const requestBox = await page.locator(".hub-request-priority-card").boundingBox();
  const calBox = await page.locator(".hub-calendar-card.is-compact").boundingBox();
  assert.ok(requestBox && calBox && requestBox.width > calBox.width && requestBox.x < calBox.x,
    `Expected Request time off prioritized left & wider than compact calendar: req=${JSON.stringify(requestBox)} cal=${JSON.stringify(calBox)}`);
  await capture("32_leave_compact_calendar.png");

  // 5. Employee applies for leave -> CEO & Team Lead receive rich leave notification with employee name, profile image, & ID
  const leaveSubmitRes = await page.evaluate(async () => {
    const meRes = await fetch("/api/auth/me", { credentials: "include" });
    const meData = await meRes.json();
    const res = await fetch("/api/personal-leave", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": meData.csrfToken },
      body: JSON.stringify({
        reasonCategory: "family",
        details: "Attending sister engagement ceremony.",
        startDate: "2026-11-18",
        endDate: "2026-11-19",
      }),
    });
    return { status: res.status };
  });
  assert.equal(leaveSubmitRes.status, 201);

  await page.locator(".sidebar-logout").click();
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".overview-hero").waitFor({ state: "visible" });
  await page.locator(".notification-edge-card .notification-edge-avatar").first().waitFor({ state: "visible" });
  const edgeMetaText = await page.locator(".notification-edge-card .notification-actor-meta").first().innerText();
  assert.ok(edgeMetaText.includes("Arjun Sharma") && edgeMetaText.includes("MM-2026-0001"),
    `Expected employee name and ID in leave edge alert, got: ${edgeMetaText}`);

  await page.locator(".topbar-bell-btn").click();
  const leaveNotifItem = page.locator(".notification-item", { hasText: "Arjun Sharma" }).first();
  await leaveNotifItem.waitFor({ state: "visible" });
  await leaveNotifItem.locator("img.notification-actor-avatar").waitFor({ state: "visible" });
  assert.match(await leaveNotifItem.locator(".notification-actor-id").innerText(), /MM-2026-0001/);
  await capture("36_leave_notification_with_avatar_id.png");
  await page.setExtraHTTPHeaders({});
});

test("Scenario 22 — 5-minute pre-meeting alarm plays distinct sound and renders urgent meeting alert UI", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setExtraHTTPHeaders({});
  await page.keyboard.press("Escape").catch(() => {});
  const closePanelBtn = page.locator("button[aria-label='Close notifications']");
  if (await closePanelBtn.isVisible().catch(() => false)) {
    await closePanelBtn.click();
  }

  await page.locator(".overview-hero").waitFor({ state: "visible" });

  // Ensure CEO creates a meeting on 2026-11-04 at 08:45 (15m after 08:30 base test time -> not in 5m alarm window yet)
  const createEventRes = await page.evaluate(async () => {
    const meRes = await fetch("/api/auth/me", { credentials: "include" });
    const meData = await meRes.json();
    const res = await fetch("/api/events", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": meData.csrfToken },
      body: JSON.stringify({
        title: "Architecture Alignment Sync",
        description: "Review API deployment checklist",
        eventDate: "2026-11-04",
        startTime: "08:45",
        endTime: "09:15",
      }),
    });
    return { status: res.status, payload: await res.json() };
  });
  assert.equal(createEventRes.status, 201);
  assert.equal(createEventRes.payload.startingSoon, false);

  // Sign in as Employee (Arjun Sharma) at 08:30 -> sees normal event notification chime, not meeting alarm
  await page.locator(".sidebar-logout").click();
  await page.fill("#login-identifier", "worker@metaminds.local");
  await page.fill("#login-password", "Employee@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".overview-hero").waitFor({ state: "visible" });
  await page.waitForFunction(() => Boolean(document.documentElement.dataset.lastNotificationChime), null, { timeout: 6000 });
  const initialAlarmChime = await page.evaluate(() => document.documentElement.dataset.lastMeetingAlarmChime || "");
  assert.equal(initialAlarmChime, "", "Normal event scheduling 15m out must not trigger meeting alarm chime yet.");

  // Advance test clock to 08:40 (exact 5 minutes before 08:45) and trigger notification refresh
  await page.setExtraHTTPHeaders({ "x-test-date": "2026-11-04", "x-test-time": "08:40" });
  await page.evaluate(() => {
    window.dispatchEvent(new Event("metaminds:refresh-notifications"));
  });

  await page.waitForFunction(() => Boolean(document.documentElement.dataset.lastMeetingAlarmChime), null, { timeout: 8000 });
  const alarmDataset = await page.evaluate(() => ({
    alarmChime: document.documentElement.dataset.lastMeetingAlarmChime,
    alarmEventId: document.documentElement.dataset.lastMeetingAlarmEventId,
  }));
  assert.ok(alarmDataset.alarmChime, "Expected playMeetingAlarmSound() to record dataset.lastMeetingAlarmChime");
  assert.equal(alarmDataset.alarmEventId, String(createEventRes.payload.id));

  const alarmEdgeCard = page.locator(".notification-edge-card.is-meeting-alarm").first();
  await alarmEdgeCard.waitFor({ state: "visible", timeout: 8000 });
  const alarmEdgeText = await alarmEdgeCard.innerText();
  assert.ok(
    alarmEdgeText.includes("Architecture Alignment Sync") && /Meeting alarm/i.test(alarmEdgeText),
    `Expected meeting alarm popup content, got: ${alarmEdgeText}`,
  );
  await capture("37_meeting_5min_alarm_popup.png");

  // Open Bell panel and verify distinct meeting_alarm notification row
  await page.locator(".topbar-bell-btn").click();
  const alarmBellItem = page.locator(".notification-item.is-meeting-alarm", { hasText: "Architecture Alignment Sync" }).first();
  await alarmBellItem.waitFor({ state: "visible" });
  await page.setExtraHTTPHeaders({});
});

test("Scenario 23 — People Status typography & scroll, zoomed logo, Leave Reject UI, and leave notification removal on review", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const closePanelBtn = page.locator("button[aria-label='Close notifications']");
  if (await closePanelBtn.isVisible().catch(() => false)) {
    await closePanelBtn.click();
  }

  // 1. Employee submits a 2-day pending leave request with rich details (2026-11-24 to 2026-11-25)
  const leaveRes = await page.evaluate(async () => {
    const meRes = await fetch("/api/auth/me", { credentials: "include" });
    const meData = await meRes.json();
    const res = await fetch("/api/personal-leave", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": meData.csrfToken },
      body: JSON.stringify({
        reasonCategory: "personal",
        details: "Attending technical certification interview",
        startDate: "2026-11-24",
        endDate: "2026-11-25",
      }),
    });
    return { status: res.status, payload: await res.json() };
  });
  assert.equal(leaveRes.status, 201);
  assert.equal(leaveRes.payload.status, "pending");

  // 2. CEO signs in -> sees zoomed logo, People Status scrollable containers, and rich leave notification
  await page.locator(".sidebar-logout").click();
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".people-status-panel").waitFor({ state: "visible" });

  const uiChecks = await page.evaluate(() => {
    const logoImg = document.querySelector(".brand-logo-img");
    const compactGroup = document.querySelector(".people-status-profiles-compact");
    const personStrong = document.querySelector(".people-status-copy strong");
    return {
      logoSrc: logoImg?.getAttribute("src") || "",
      logoObjectFit: logoImg ? getComputedStyle(logoImg).objectFit : "",
      logoTransform: logoImg ? getComputedStyle(logoImg).transform : "",
      compactOverflowY: compactGroup ? getComputedStyle(compactGroup).overflowY : "",
      compactMaxHeight: compactGroup ? parseFloat(getComputedStyle(compactGroup).maxHeight || "0") : 0,
      personFontSize: personStrong ? parseFloat(getComputedStyle(personStrong).fontSize || "0") : 0,
    };
  });
  assert.equal(uiChecks.logoSrc, "/Company_Logo.png");
  assert.equal(uiChecks.logoObjectFit, "contain");
  assert.equal(uiChecks.logoTransform, "none", "Expected Company_Logo.png to fit cleanly uncropped in its frame.");
  assert.equal(uiChecks.compactOverflowY, "auto");
  assert.ok(uiChecks.compactMaxHeight > 0 && uiChecks.compactMaxHeight <= 300);
  assert.ok(uiChecks.personFontSize >= 13.5, `Expected legible >= 13.5px name font, got ${uiChecks.personFontSize}`);
  await capture("39_ceo_people_status_and_zoomed_logo.png");

  // Open Bell -> verify rich employee leave notification with photo, ID badge, details & leave chips inside capsule card
  await page.locator(".topbar-bell-btn").click();
  const pendingLeaveNotif = page.locator(".notification-item.is-capsule", { hasText: "Attending technical certification interview" }).first();
  await pendingLeaveNotif.waitFor({ state: "visible" });
  await pendingLeaveNotif.locator("img.notification-actor-avatar").waitFor({ state: "visible" });
  assert.ok((await pendingLeaveNotif.locator(".notification-leave-chips").innerText()).includes("2026-11-24"));
  await capture("40_notifications_panel_capsule.png");
  await closePanelBtn.click();

  // 3. CEO opens Leave & Calendar, reviews side-by-side decisions, rejects -> notification removed
  await page.locator(".side-nav button:has-text('Leave & Calendar')").click();
  const targetRow = page.locator("tr", { hasText: "Attending technical certification interview" }).first();
  await targetRow.waitFor({ state: "visible" });
  const decisionButtons = targetRow.locator(".hub-management-actions > button");
  assert.equal(await decisionButtons.count(), 2);
  const approveBounds = await decisionButtons.nth(0).boundingBox();
  const rejectBounds = await decisionButtons.nth(1).boundingBox();
  assert.ok(approveBounds && rejectBounds);
  assert.ok(rejectBounds.x >= approveBounds.x + approveBounds.width - 1, "Expected Approve and Reject to be side by side.");
  assert.ok(Math.abs(rejectBounds.y - approveBounds.y) <= 1, "Expected Approve and Reject to share a row.");
  assert.equal(await targetRow.locator(".hub-reject-form").count(), 0, "Reject should not reveal a reason form.");
  await capture("38_leave_reject_ui_fixed.png");
  await targetRow.getByRole("button", { name: /^Reject$/i }).click();
  await targetRow.getByText(/rejected/i).waitFor({ state: "visible" });

  // Verify the notification for Arjun's reviewed leave was automatically removed from CEO's notifications
  await page.locator(".topbar-bell-btn").click();
  await page.waitForTimeout(250);
  const remainingCount = await page.locator(".notification-item", { hasText: "Attending technical certification interview" }).count();
  assert.equal(remainingCount, 0, "Expected employee leave notification to be removed after CEO reacted to the leave request.");
});

test("Scenario 24 — Self-scrolling sections chain wheel scroll to main window at top and bottom bounds", async () => {
  await page.setViewportSize({ width: 1440, height: 780 });
  const closePanelBtn = page.locator("button[aria-label='Close notifications']");
  if (await closePanelBtn.isVisible().catch(() => false)) {
    await closePanelBtn.click();
  }

  // Seed enough future events & attendance rows so Future Events and Today's attendance scroll internally
  await page.evaluate(async () => {
    const meRes = await fetch("/api/auth/me", { credentials: "include" });
    const meData = await meRes.json();
    for (let i = 1; i <= 6; i += 1) {
      await fetch("/api/events", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": meData.csrfToken },
        body: JSON.stringify({
          title: `Scroll Verification Session ${i}`,
          description: `Verifying smooth window scroll chaining after container bounds (${i}).`,
          eventDate: "2026-12-20",
          startTime: `1${i}:00`,
          endTime: `1${i}:45`,
        }),
      });
    }
  });

  await page.locator(".side-nav button:has-text('Dashboard')").click();
  await page.locator(".fe-scroll-region").waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const fe = document.querySelector(".fe-scroll-region");
    return Boolean(fe && fe.scrollHeight > fe.clientHeight + 20);
  }, null, { timeout: 6000 });

  // Confirm all inline self-scrolling containers allow scroll chaining ('auto') while page overflows
  const styles = await page.evaluate(() => {
    const selectors = [
      ".fe-scroll-region",
      ".attendance-board-scroll",
      ".overview-two-grid .department-list",
      ".overview-two-grid .recent-list",
      ".people-status-profiles-compact",
    ];
    return selectors.map((sel) => {
      const el = document.querySelector(sel);
      return {
        sel,
        exists: Boolean(el),
        overscrollY: el ? getComputedStyle(el).overscrollBehaviorY : null,
        scrollHeight: el ? el.scrollHeight : 0,
        clientHeight: el ? el.clientHeight : 0,
      };
    });
  });
  for (const item of styles) {
    assert.equal(item.exists, true, `Expected ${item.sel} on CEO Overview`);
    assert.equal(item.overscrollY, "auto", `Expected ${item.sel} overscroll-behavior-y to be auto, got ${item.overscrollY}`);
  }

  // Test real wheel chaining inside .fe-scroll-region: start at top, wheel down to bottom -> window scrolls down
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const fe = document.querySelector(".fe-scroll-region");
    if (fe) fe.scrollTop = 0;
  });
  await page.waitForTimeout(100);

  const box = await page.locator(".fe-scroll-region").boundingBox();
  assert.ok(box && box.height > 40, "Expected visible Future Events scroll container bounding box");
  const futureEventsWheelPoint = async () => page.locator(".fe-scroll-region").evaluate((region) => {
    const rect = region.getBoundingClientRect();
    for (let y = Math.max(1, rect.top + 8); y < Math.min(window.innerHeight, rect.bottom - 8); y += 12) {
      for (let x = Math.max(1, rect.left + 8); x < Math.min(window.innerWidth, rect.right - 8); x += 12) {
        const target = document.elementFromPoint(x, y);
        if (target && region.contains(target)) return { x, y };
      }
    }
    return null;
  });
  const firstWheelPoint = await futureEventsWheelPoint();
  assert.ok(firstWheelPoint, "Expected an unobstructed point inside Future Events");
  await page.mouse.move(firstWheelPoint.x, firstWheelPoint.y);

  for (let step = 0; step < 6; step += 1) {
    await page.mouse.wheel(0, 220);
    await page.waitForTimeout(45);
  }

  const afterDown = await page.evaluate(() => {
    const fe = document.querySelector(".fe-scroll-region");
    return {
      windowY: window.scrollY,
      feScrollTop: fe ? fe.scrollTop : 0,
      feMaxScroll: fe ? fe.scrollHeight - fe.clientHeight : 0,
    };
  });
  assert.ok(afterDown.feScrollTop >= afterDown.feMaxScroll - 4, `Expected Future Events to reach bottom (${JSON.stringify(afterDown)})`);
  assert.ok(afterDown.windowY > 40, `Expected wheel down past Future Events bottom to scroll window (${JSON.stringify(afterDown)})`);

  // Reposition cursor inside Future Events at the scrolled window position, wheel UP past top -> window scrolls back up
  const boxMid = await page.locator(".fe-scroll-region").boundingBox();
  assert.ok(boxMid, "Expected Future Events box while scrolled down");
  const secondWheelPoint = await futureEventsWheelPoint();
  assert.ok(secondWheelPoint, "Expected an unobstructed point inside Future Events while scrolled");
  await page.mouse.move(secondWheelPoint.x, secondWheelPoint.y);

  for (let step = 0; step < 5; step += 1) {
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(45);
  }

  const afterUp = await page.evaluate(() => {
    const fe = document.querySelector(".fe-scroll-region");
    return {
      windowY: window.scrollY,
      feScrollTop: fe ? fe.scrollTop : -1,
    };
  });
  assert.ok(afterUp.feScrollTop <= 2, `Expected Future Events to reach top (${JSON.stringify(afterUp)})`);
  assert.ok(afterUp.windowY < afterDown.windowY - 20, `Expected wheel up past Future Events top to scroll window back up (${JSON.stringify(afterUp)}, down=${JSON.stringify(afterDown)})`);

  // Verify redesigned People by department card on CEO Overview
  const deptCheck = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll(".overview-departments .department-row"));
    const firstBar = document.querySelector(".overview-departments .department-bar-track");
    const gaps = [];
    for (let i = 1; i < rows.length; i += 1) {
      gaps.push(rows[i].getBoundingClientRect().top - rows[i - 1].getBoundingClientRect().bottom);
    }
    return {
      rowCount: rows.length,
      hasBarTrack: Boolean(firstBar),
      maxRowGap: gaps.length ? Math.max(...gaps) : 0,
    };
  });
  assert.ok(deptCheck.rowCount >= 1 && deptCheck.hasBarTrack, `Expected redesigned department rows with proportion bar: ${JSON.stringify(deptCheck)}`);
  assert.ok(deptCheck.maxRowGap <= 24, `Expected compact spacing between department rows (<= 24px), got ${deptCheck.maxRowGap}`);

  // Also test wheel chaining over Today's attendance (.attendance-board-scroll)
  const attBox = await page.locator(".attendance-board-scroll").boundingBox();
  if (attBox && attBox.height > 20) {
    await page.evaluate(() => {
      const el = document.querySelector(".attendance-board-scroll");
      el?.scrollIntoView({ block: "center" });
    });
    await page.waitForTimeout(100);
    const startAttWinY = await page.evaluate(() => window.scrollY);
    const centeredAttBox = await page.locator(".attendance-board-scroll").boundingBox();
    assert.ok(centeredAttBox);
    await page.mouse.move(centeredAttBox.x + centeredAttBox.width / 2, centeredAttBox.y + centeredAttBox.height / 2);
    for (let step = 0; step < 8; step += 1) {
      await page.mouse.wheel(0, 220);
      await page.waitForTimeout(45);
    }
    const endAttWinY = await page.evaluate(() => window.scrollY);
    assert.ok(endAttWinY > startAttWinY + 20, `Expected wheel over Today's attendance to chain to window (${startAttWinY} -> ${endAttWinY})`);
  }
});

test("Scenario 25 — Active-only topbar stack with green animation, Team Lead allotted scoping, larger hero fonts, and uniform edge notifications", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const todayStr = "2026-11-04";

  // 0. Ensure nobody currently has an open check-in right now -> inactive staff must NOT render in topbar avatar stack
  db.prepare("DELETE FROM attendance_records WHERE attendance_date = ? AND check_out IS NULL").run(todayStr);
  await page.reload();
  await page.locator(".overview-hero").waitFor({ state: "visible" });
  assert.equal(await page.locator(".topbar-avatar-stack").count(), 0, "Expected inactive staff not to render in topbar avatar stack.");

  // Verify larger OverviewHero typography across CEO portal
  const ceoHeroFonts = await page.locator(".overview-hero").evaluate((el) => {
    const h1 = el.querySelector("h1");
    const desc = el.querySelector(".hero-desc");
    return {
      h1Size: h1 ? parseFloat(getComputedStyle(h1).fontSize || "0") : 0,
      descSize: desc ? parseFloat(getComputedStyle(desc).fontSize || "0") : 0,
    };
  });
  assert.ok(ceoHeroFonts.h1Size >= 24, `Expected larger hero heading >= 24px, got ${ceoHeroFonts.h1Size}`);
  assert.ok(ceoHeroFonts.descSize >= 14.5, `Expected larger hero description >= 14.5px, got ${ceoHeroFonts.descSize}`);

  // 1. Seed a secondary team and active open check-ins: 2 allotted members in Team 1 + Team Lead himself + 2 active members in Team 2
  const designDept = db.prepare("INSERT INTO departments(name) VALUES ('Operations QA')").run();
  const team2Id = Number(db.prepare("INSERT INTO teams(name, department_id) VALUES ('Operations Pod', ?)").run(designDept.lastInsertRowid).lastInsertRowid);

  function addActiveWorker(email, empCode, fullName, teamId) {
    const uid = Number(db.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'employee', 1)")
      .run(email, hashPassword("EmpTest@123!")).lastInsertRowid);
    const eid = Number(db.prepare(`
      INSERT INTO employees (user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date)
      VALUES (?, ?, ?, 'employee', 'Engineer', 1, ?, '2026-10-01')
    `).run(uid, empCode, fullName, teamId).lastInsertRowid);
    db.prepare("INSERT OR IGNORE INTO team_members(team_id, employee_id) VALUES (?, ?)").run(teamId, eid);
    db.prepare("INSERT OR REPLACE INTO attendance_records(employee_id, attendance_date, check_in, status) VALUES (?, ?, '2026-11-04T04:10:00.000Z', 'working')")
      .run(eid, todayStr);
    return { uid, eid };
  }

  addActiveWorker("team1.alpha@metaminds.local", "MM-2026-9501", "Aarav Active", 1);
  addActiveWorker("team1.beta@metaminds.local", "MM-2026-9502", "Bhavna Active", 1);
  addActiveWorker("team2.gamma@metaminds.local", "MM-2026-9503", "Chirag OtherTeam", team2Id);
  addActiveWorker("team2.delta@metaminds.local", "MM-2026-9504", "Divya OtherTeam", team2Id);

  // Also clock in Team Lead himself (Vikram Desai in Team 1) to verify Team Lead stack excludes self
  const leadEmp = db.prepare("SELECT e.id FROM employees e JOIN users u ON u.id = e.user_id WHERE u.email = 'lead@metaminds.local'").get();
  if (leadEmp) {
    db.prepare("INSERT OR REPLACE INTO attendance_records(employee_id, attendance_date, check_in, status) VALUES (?, ?, '2026-11-04T04:05:00.000Z', 'working')")
      .run(leadEmp.id, todayStr);
  }

  // Trigger two notifications of noticeably different message lengths for CEO to verify identical capsule widths
  db.prepare("INSERT INTO notifications(user_id, category, title, message) VALUES (1, 'leave', 'Short Leave', 'Casual leave · 2026-12-22 (1d)')").run();
  db.prepare("INSERT INTO notifications(user_id, category, title, message) VALUES (1, 'leave', 'Longer Personal Leave Request With Much Longer Description', 'Personal leave request · 2026-12-17 to 2026-12-20 (3 days)')").run();

  await page.reload();
  await page.locator(".topbar-avatar-stack").waitFor({ state: "visible" });

  // Verify CEO topbar shows 3 active previews + animated green pulse dot + compact 34px avatars
  const ceoStackInfo = await page.evaluate(() => {
    const stack = document.querySelector(".topbar-avatar-stack");
    const avatars = Array.from(document.querySelectorAll(".topbar-stack-avatar"));
    const dots = Array.from(document.querySelectorAll(".topbar-stack-active-dot"));
    const more = document.querySelector(".topbar-stack-more");
    const firstDotStyle = dots[0] ? getComputedStyle(dots[0]) : null;
    return {
      ariaLabel: stack?.getAttribute("aria-label") || "",
      avatarCount: avatars.length,
      dotCount: dots.length,
      moreText: more?.textContent?.trim() || "",
      avatarW: avatars[0] ? Math.round(avatars[0].getBoundingClientRect().width) : 0,
      moreH: more ? Math.round(more.getBoundingClientRect().height) : 0,
      dotBg: firstDotStyle?.backgroundColor || "",
      dotAnim: firstDotStyle?.animationName || "none",
      dotIter: firstDotStyle?.animationIterationCount || "",
    };
  });
  assert.equal(ceoStackInfo.avatarCount, 3);
  assert.equal(ceoStackInfo.dotCount, 3, "Expected animated green dot on every active stack avatar.");
  assert.equal(ceoStackInfo.moreText, "2+", "Expected 5 total active staff (3 shown + 2 overflow).");
  assert.ok(ceoStackInfo.avatarW > 0 && ceoStackInfo.avatarW <= 36, `Expected compact topbar avatar <= 36px, got ${ceoStackInfo.avatarW}`);
  assert.ok(ceoStackInfo.moreH > 0 && ceoStackInfo.moreH <= 36, `Expected compact overflow pill <= 36px, got ${ceoStackInfo.moreH}`);
  assert.notEqual(ceoStackInfo.dotAnim, "none", "Expected active green dot to be animated.");
  assert.equal(ceoStackInfo.dotIter, "infinite");

  // Verify stacked edge notification capsules have uniform fixed size regardless of message length
  await page.locator(".notification-edge-card").nth(1).waitFor({ state: "visible", timeout: 6000 });
  const edgeWidths = await page.locator(".notification-edge-card").evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().width))
  );
  assert.ok(edgeWidths.length >= 2, `Expected at least 2 edge notification capsules, got ${edgeWidths.length}`);
  assert.ok(Math.abs(edgeWidths[0] - edgeWidths[1]) <= 1, `Expected uniform capsule widths, got ${JSON.stringify(edgeWidths)}`);

  // 2. Switch to Team Lead portal -> verify stack ONLY shows his 2 active allotted Team 1 members (not Team 2, not self)
  await page.locator(".sidebar-logout").click();
  await page.fill("#login-identifier", "lead@metaminds.local");
  await page.fill("#login-password", "Lead@SecurePassword123!");
  await page.click("button[type='submit']");
  await completeAuthenticatorChallenge();
  await page.locator(".overview-hero").waitFor({ state: "visible" });
  await page.locator(".topbar-avatar-stack").waitFor({ state: "visible" });

  const leadCheck = await page.evaluate(() => {
    const stack = document.querySelector(".topbar-avatar-stack");
    const rings = Array.from(document.querySelectorAll(".topbar-stack-ring"));
    const h1 = document.querySelector(".overview-hero h1");
    return {
      ariaLabel: stack?.getAttribute("aria-label") || "",
      ringCount: rings.length,
      titles: rings.map((r) => r.getAttribute("title") || ""),
      hasMore: Boolean(document.querySelector(".topbar-stack-more")),
      heroH1Size: h1 ? parseFloat(getComputedStyle(h1).fontSize || "0") : 0,
    };
  });
  assert.equal(leadCheck.ringCount, 2, `Expected Team Lead to see only 2 allotted active members, got: ${JSON.stringify(leadCheck)}`);
  assert.equal(leadCheck.hasMore, false);
  assert.ok(leadCheck.titles.every((t) => !t.includes("OtherTeam") && !t.includes("Vikram")), `Unexpected non-allotted or self member in Team Lead stack: ${JSON.stringify(leadCheck)}`);
  assert.ok(leadCheck.heroH1Size >= 24, `Expected larger hero heading in Team Lead portal >= 24px, got ${leadCheck.heroH1Size}`);
});

test("Scenario 26 — Browser restart requires sign-in while attendance and break state persist", async () => {
  const empUid = Number(
    db.prepare("INSERT INTO users(email, password_hash, role, active, totp_confirmed, totp_verified_date) VALUES (?, ?, 'employee', 1, 1, '2026-11-04')")
      .run("close.safe@metaminds.local", hashPassword("CloseSafe@123!")).lastInsertRowid
  );
  const empRowId = Number(
    db.prepare(`
      INSERT INTO employees (user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date)
      VALUES (?, 'MM-2026-9601', 'Riya Continuity', 'employee', 'Software Engineer', 1, 1, '2026-10-01')
    `).run(empUid).lastInsertRowid
  );
  db.prepare("INSERT OR IGNORE INTO team_members(team_id, employee_id) VALUES (1, ?)").run(empRowId);

  let empCtx1;
  let empCtx2;
  let empCtx3;
  try {
    empCtx1 = await browser.newContext({
      extraHTTPHeaders: { "x-test-date": "2026-11-04", "x-test-time": "10:10" },
    });
    const empPage1 = await empCtx1.newPage();
    await empPage1.goto(`${baseUrl}/employee/`);
    await empPage1.fill("#login-identifier", "close.safe@metaminds.local");
    await empPage1.fill("#login-password", "CloseSafe@123!");
    await empPage1.click("button[type='submit']");
    await completeAuthenticatorChallenge(empPage1);
    await empPage1.locator(".today-panel").waitFor({ state: "visible" });

    // Employee checks in during office hours
    await empPage1.locator(".attendance-actions button:has-text('Check in')").click();
    await empPage1.locator(".attendance-indicator.indicator-active").waitFor({ state: "visible" });
    const initialCheckIn = await empPage1.locator(".time-row > div:nth-child(1) strong").innerText();
    assert.notEqual(initialCheckIn, "—");

    // Authentication cookies are browser-session-only and cannot restore login after closing the browser.
    const cookies = await empCtx1.cookies();
    const sessionCookie = cookies.find((c) => c.name === "mm_session");
    assert.ok(sessionCookie && sessionCookie.expires === -1,
      `Expected a session-only mm_session cookie, got: ${JSON.stringify(sessionCookie)}`);

    // Close the browser context completely.
    await empCtx1.close();
    empCtx1 = null;

    // While employee's browser is completely closed, confirm Team Lead still sees Riya active
    await page.reload();
    await page.locator(".topbar-avatar-stack").waitFor({ state: "visible" });
    await page.locator(".topbar-stack-ring[title*='Riya Continuity']").waitFor({ state: "visible", timeout: 10000 });
    const teamLeadHasRiya = await page.locator(".topbar-stack-ring[title*='Riya Continuity']").count();
    assert.equal(teamLeadHasRiya, 1, "Expected employee check-in to stay active on Team Lead topbar while browser is closed.");

    // Reopen a brand-new browser context and sign in again; attendance data remains available.
    empCtx2 = await browser.newContext({
      extraHTTPHeaders: { "x-test-date": "2026-11-04", "x-test-time": "14:20" },
    });
    const empPage2 = await empCtx2.newPage();
    await empPage2.goto(`${baseUrl}/employee/`);
    await empPage2.locator("#login-identifier").waitFor({ state: "visible" });
    await empPage2.fill("#login-identifier", "close.safe@metaminds.local");
    await empPage2.fill("#login-password", "CloseSafe@123!");
    await empPage2.click("button[type='submit']");
    await completeAuthenticatorChallenge(empPage2);
    await empPage2.locator(".attendance-indicator.indicator-active").waitFor({ state: "visible" });
    assert.equal(await empPage2.locator(".time-row > div:nth-child(1) strong").innerText(), initialCheckIn);
    assert.ok((await empPage2.locator(".today-panel").innerText()).includes("Check out"));

    // Pause on break, close browser again, reopen and verify break state also continues
    await empPage2.locator(".attendance-actions button:has-text('Take Break')").click();
    await empPage2.locator(".attendance-indicator.indicator-break").waitFor({ state: "visible" });
    await empCtx2.close();
    empCtx2 = null;

    empCtx3 = await browser.newContext({
      extraHTTPHeaders: { "x-test-date": "2026-11-04", "x-test-time": "17:45" },
    });
    const empPage3 = await empCtx3.newPage();
    await empPage3.goto(`${baseUrl}/employee/`);
    await empPage3.locator("#login-identifier").waitFor({ state: "visible" });
    await empPage3.fill("#login-identifier", "close.safe@metaminds.local");
    await empPage3.fill("#login-password", "CloseSafe@123!");
    await empPage3.click("button[type='submit']");
    await completeAuthenticatorChallenge(empPage3);
    await empPage3.locator(".attendance-indicator.indicator-break").waitFor({ state: "visible" });
    await empPage3.locator(".attendance-actions button:has-text('Resume Work')").click();
    await empPage3.locator(".attendance-indicator.indicator-active").waitFor({ state: "visible" });

    // Finally employee manually checks out cleanly
    await empPage3.locator(".attendance-actions button:has-text('Check out')").click();
    await empPage3.locator("#daily-work-summary").fill("Completed full workday after recovering seamlessly from accidental browser closure.");
    await empPage3.locator(".checkout-modal-card button[type='submit']").click();
    await empPage3.locator(".attendance-indicator.indicator-complete").waitFor({ state: "visible" });
  } finally {
    if (empCtx1) await empCtx1.close().catch(() => {});
    if (empCtx2) await empCtx2.close().catch(() => {});
    if (empCtx3) await empCtx3.close().catch(() => {});
  }
});

test("Scenario 27 — Logout returns to sign in without reloading the page", async () => {
  const logoutContext = await browser.newContext();
  try {
    const logoutPage = await logoutContext.newPage();
    await logoutPage.goto(`${baseUrl}/employee/`);
    await logoutPage.fill("#login-identifier", "worker@metaminds.local");
    await logoutPage.fill("#login-password", "Employee@SecurePassword123!");
    await logoutPage.click("button[type='submit']");
    await completeAuthenticatorChallenge(logoutPage);
    await logoutPage.locator(".today-panel").waitFor({ state: "visible" });
    await logoutPage.evaluate(() => {
      window.__metaMindsLogoutMarker = "same-document";
    });

    await logoutPage.locator(".sidebar-logout").click();
    await logoutPage.locator("#login-identifier").waitFor({ state: "visible" });
    assert.equal(
      await logoutPage.evaluate(() => window.__metaMindsLogoutMarker),
      "same-document",
      "Expected logout to return to sign in without reloading the document.",
    );
  } finally {
    await logoutContext.close();
  }
});

test("Scenario 28 — Marketing dark-mode enforcement, About 2024-2027 timeline scroll animation & Testimonials contrast", async () => {
  const siteContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    const sitePage = await siteContext.newPage();
    // 1. Dark Mode stays enforced even if localStorage had legacy "light", no theme toggle, Contact nav removed
    await sitePage.addInitScript(() => {
      window.localStorage.setItem("meta-minds-theme", "light");
    });
    await sitePage.goto(`${baseUrl}/MetaMinds/index.html?page=home`);
    const testimonialsHeading = sitePage.locator("h2:has-text('What Our Clients Say')");
    await testimonialsHeading.waitFor({ state: "visible" });
    await testimonialsHeading.scrollIntoViewIfNeeded();
    await sitePage.waitForTimeout(250);
    const contrast = await sitePage.evaluate(() => {
      const h2 = [...document.querySelectorAll("h2")].find((el) => el.textContent?.includes("What Our Clients Say"));
      const section = h2?.closest("section");
      const quote = section?.querySelector("p.italic");
      const name = section?.querySelector(".text-center.max-w-3xl p.font-semibold");
      const arrow = section?.querySelector('button[aria-label="Previous testimonial"], .site-testimonial-arrow');
      const arrowSvg = arrow?.querySelector("svg");
      return {
        isDarkClass: document.documentElement.classList.contains("dark"),
        themeToggleCount: document.querySelectorAll("[data-theme-toggle]").length,
        primaryContactNavCount: document.querySelectorAll(".site-primary-nav a[data-site-route='contact']").length,
        footerCompanyContactCount: document.querySelectorAll("#site-footer ul a[href='/contact'], #site-footer ul a[href*='page=contact']").length,
        quoteColor: quote ? getComputedStyle(quote).color : "",
        nameColor: name ? getComputedStyle(name).color : "",
        arrowColor: arrow ? getComputedStyle(arrow).color : "",
        arrowSvgColor: arrowSvg ? getComputedStyle(arrowSvg).color : "",
      };
    });
    assert.equal(contrast.isDarkClass, true, "Expected Dark Mode permanently active.");
    assert.equal(contrast.themeToggleCount, 0, "Expected light/dark theme toggle button removed.");
    assert.equal(contrast.primaryContactNavCount, 0, "Expected Contact link removed from primary navigation.");
    assert.equal(contrast.footerCompanyContactCount, 0, "Expected Contact link removed from Footer Company column.");
    assert.equal(contrast.quoteColor, "rgb(226, 232, 240)", `Expected dark-mode quote text contrast, got ${contrast.quoteColor}`);
    assert.equal(contrast.nameColor, "rgb(249, 250, 251)", `Expected light author name, got ${contrast.nameColor}`);
    assert.equal(contrast.arrowColor, "rgb(255, 255, 255)", `Expected white arrow button, got ${contrast.arrowColor}`);
    assert.equal(contrast.arrowSvgColor, "rgb(255, 255, 255)", `Expected white arrow SVG, got ${contrast.arrowSvgColor}`);
    mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await sitePage.screenshot({ path: join(SCREENSHOTS_DIR, "41_home_testimonials_dark_mode.png") });

    // Verify testimonial carousel controls & active indicator dot update smoothly
    assert.equal(
      await sitePage.locator('button[aria-label="Go to testimonial 1"]').getAttribute("aria-current"),
      "true",
      "Expected first testimonial indicator dot to be active initially.",
    );
    await sitePage.locator('button[aria-label="Next testimonial"]').click();
    await sitePage.waitForTimeout(200);
    const secondAuthor = await sitePage.locator(".text-center.max-w-3xl p.font-semibold").textContent();
    assert.notEqual(secondAuthor?.trim(), "David Thompson", "Expected Next arrow to switch to the second testimonial.");
    assert.equal(
      await sitePage.locator('button[aria-label="Go to testimonial 2"]').getAttribute("aria-current"),
      "true",
      "Expected second testimonial indicator dot to become active after clicking Next.",
    );
    await sitePage.locator('button[aria-label="Go to testimonial 4"]').click();
    await sitePage.waitForTimeout(150);
    assert.equal(
      await sitePage.locator('button[aria-label="Go to testimonial 4"]').getAttribute("aria-current"),
      "true",
      "Expected clicking dot 4 to switch to fourth testimonial.",
    );
    await sitePage.locator('button[aria-label="Previous testimonial"]').click();
    await sitePage.waitForTimeout(150);
    assert.equal(
      await sitePage.locator('button[aria-label="Go to testimonial 3"]').getAttribute("aria-current"),
      "true",
      "Expected Previous arrow to step back to the third testimonial.",
    );

    // Check clickable Footer contact links & smooth animated social tooltip with updated email
    const footerEmailHref = await sitePage.locator("#site-footer a[href='mailto:support@metamindspvtltd.in']").getAttribute("href");
    const footerMapsHref = await sitePage.locator("#site-footer a:has-text('Mangalagiri, AP')").getAttribute("href");
    assert.equal(footerEmailHref, "mailto:support@metamindspvtltd.in");
    assert.ok(footerMapsHref?.includes("google.com/maps") && footerMapsHref?.includes("Mangalagiri"), `Expected Maps URL on Mangalagiri link, got ${footerMapsHref}`);
    const linkedInBtn = sitePage.locator("#site-footer .site-social-link[data-social='linkedin']");
    await linkedInBtn.scrollIntoViewIfNeeded();
    await linkedInBtn.hover();
    await sitePage.waitForTimeout(320);
    const tooltipOpacity = await linkedInBtn.locator(".site-social-tooltip").evaluate((el) => getComputedStyle(el).opacity);
    assert.equal(tooltipOpacity, "1", "Expected animated footer social tooltip to fade in on hover.");
    await sitePage.screenshot({ path: join(SCREENSHOTS_DIR, "43_footer_contact_social_tooltip.png") });

    // 2. Navigate to About page and confirm 2024-2027 milestones + bidirectional scroll-driven timeline & tall hero
    await sitePage.goto(`${baseUrl}/MetaMinds/index.html?page=about`);
    await sitePage.locator("h1:has-text('Technology.')").waitFor({ state: "visible" });
    await sitePage.waitForFunction(() => document.querySelectorAll(".site-timeline-beam, .site-timeline-card, .site-value-card").length >= 10);

    const aboutHeroHeight = await sitePage.locator("section.site-page-hero").first().evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(aboutHeroHeight >= 450, `Expected enlarged About hero viewport height >= 450px, got ${aboutHeroHeight}`);
    const milestoneYears = await sitePage.locator(".site-timeline-year").allTextContents();
    assert.deepEqual(milestoneYears, ["2024", "2025", "2026", "2027"], "Expected About timeline milestones 2024-2027.");

    const initialActive = await sitePage.locator(".site-timeline-row.is-active-milestone").count();
    assert.equal(initialActive, 0, "Expected timeline cards to stay hidden before scroll beacon reaches them.");

    await sitePage.locator(".site-timeline-row").nth(1).scrollIntoViewIfNeeded();
    await sitePage.waitForTimeout(550);
    await sitePage.screenshot({ path: join(SCREENSHOTS_DIR, "42_about_timeline_scroll_motion.png") });
    const midBeamState = await sitePage.evaluate(() => {
      const line = document.querySelector(".site-about-line");
      const firstCard = document.querySelectorAll(".site-timeline-card")[0];
      const lastCard = document.querySelectorAll(".site-timeline-card")[3];
      return {
        progress: Number(line?.style.getPropertyValue("--timeline-progress") || "0"),
        activeMilestones: document.querySelectorAll(".site-timeline-row.is-active-milestone").length,
        firstCardOpacity: firstCard ? getComputedStyle(firstCard).opacity : "",
        lastCardOpacity: lastCard ? getComputedStyle(lastCard).opacity : "",
      };
    });
    assert.ok(midBeamState.progress > 0.15, `Expected timeline scroll beam progress > 0.15, got ${JSON.stringify(midBeamState)}`);
    assert.ok(midBeamState.activeMilestones >= 1 && midBeamState.activeMilestones < 4, `Expected sequential partial milestone activation at mid-scroll, got ${JSON.stringify(midBeamState)}`);
    assert.equal(midBeamState.firstCardOpacity, "1", "Expected reached milestone card to appear.");

    await sitePage.locator(".site-value-card").first().scrollIntoViewIfNeeded();
    await sitePage.waitForTimeout(550);
    const bottomActiveCount = await sitePage.locator(".site-timeline-row.is-active-milestone").count();
    assert.equal(bottomActiveCount, 4, "Expected all 4 milestones (2024-2027) to appear once scroll dot passes the timeline.");
    await sitePage.waitForFunction(() => document.querySelectorAll(".site-value-card.is-visible").length === 5);
    const valuesSvgCount = await sitePage.locator(".site-value-card svg").count();
    assert.equal(valuesSvgCount, 5, "Expected each of the 5 Values cards to display a themed SVG icon.");
    await sitePage.waitForTimeout(350);
    await sitePage.screenshot({ path: join(SCREENSHOTS_DIR, "44_about_values_icons.png") });

    // Scroll back up ("vice versa") and verify milestones hide cleanly as the dot retreats
    await sitePage.evaluate(() => window.scrollTo(0, 0));
    await sitePage.waitForTimeout(550);
    const resetActiveCount = await sitePage.locator(".site-timeline-row.is-active-milestone").count();
    assert.equal(resetActiveCount, 0, "Expected milestones to retract/disappear when scrolling back above the timeline.");
  } finally {
    await siteContext.close();
  }
});

test("Scenario 29 — Whole-project E2E sweep across Website routes, Contact API, Mobile drawer, Password Reset, and sidebar navigation", async () => {
  // 1. Desktop Marketing Website sweep with zero JS errors or local 4xx/5xx responses
  const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    const sitePage = await desktopContext.newPage();
    const pageErrors = [];
    const failedLocal = [];
    sitePage.on("pageerror", (err) => pageErrors.push(err.message));
    sitePage.on("response", (res) => {
      if (res.url().startsWith(baseUrl) && res.status() >= 400) {
        failedLocal.push(`${res.status()} ${res.url()}`);
      }
    });

    await sitePage.goto(`${baseUrl}/`);
    await sitePage.locator("h1:has-text('Digital Experiences')").waitFor({ state: "visible" });

    // Confirm dark mode active, hero background video is muted for immediate autoplay, and favicons exist
    const heroCheck = await sitePage.evaluate(() => {
      const video = document.querySelector("video.site-hero-video");
      const iconHrefs = [...document.querySelectorAll("link[rel*='icon']")].map((el) => el.getAttribute("href"));
      return {
        isDark: document.documentElement.classList.contains("dark"),
        videoMuted: video instanceof HTMLVideoElement ? video.muted : false,
        videoLoop: video instanceof HTMLVideoElement ? video.loop : false,
        heroAnimated: Boolean(document.querySelector(".site-hero-animate")),
        iconHrefs,
      };
    });
    assert.equal(heroCheck.isDark, true);
    assert.equal(heroCheck.videoMuted, true, "Expected muted autoplay background hero video on initial load.");
    assert.equal(heroCheck.videoLoop, true);
    assert.equal(heroCheck.heroAnimated, true);
    assert.ok(heroCheck.iconHrefs.includes("/MetaMinds/METAMINDS.png") && heroCheck.iconHrefs.includes("/favicon.ico"));

    // Verify Purpose section SVG ticks & right-to-left .site-purpose-left choreography (no .site-reveal conflict)
    await sitePage.locator(".site-purpose-section").scrollIntoViewIfNeeded();
    await sitePage.waitForFunction(() => document.querySelector(".site-purpose-section")?.classList.contains("is-visible"));
    await sitePage.waitForFunction(() => Number(getComputedStyle(document.querySelector(".site-purpose-left")).opacity) >= 0.99);
    const purposeState = await sitePage.evaluate(() => {
      const left = document.querySelector(".site-purpose-left");
      return {
        ticksCount: document.querySelectorAll(".site-purpose-section .site-tick-svg").length,
        leftOpacity: Number(getComputedStyle(left).opacity),
        leftHasRevealConflict: left?.classList.contains("site-reveal") ?? false,
        h2Color: getComputedStyle(document.querySelector(".site-purpose-section h2")).color,
      };
    });
    assert.equal(purposeState.ticksCount, 5);
    assert.ok(purposeState.leftOpacity >= 0.99);
    assert.equal(purposeState.leftHasRevealConflict, false);
    assert.equal(purposeState.h2Color, "rgb(255, 255, 255)", `Expected white dark-mode heading in Purpose section, got ${purposeState.h2Color}`);
    await sitePage.screenshot({ path: join(SCREENSHOTS_DIR, "48_home_purpose_dark.png") });

    // Verify Tech Ecosystem & Insights dark-mode styling + card hover wiring
    await sitePage.locator(".site-insight-card").first().scrollIntoViewIfNeeded();
    await sitePage.waitForTimeout(400);
    assert.equal(await sitePage.locator(".site-tech-card").count(), 4);
    assert.equal(await sitePage.locator(".site-insight-card").count(), 3);
    await sitePage.locator(".site-insight-card").first().hover();
    await sitePage.waitForTimeout(300);

    // Verify Portfolio cards keep caption/overlay separated cleanly at rest and on hover
    await sitePage.mouse.move(0, 0);
    const firstPortfolio = sitePage.locator(".site-portfolio-card").first();
    await firstPortfolio.scrollIntoViewIfNeeded();
    await sitePage.waitForFunction(() => {
      const card = document.querySelector(".site-portfolio-card");
      if (!card) return false;
      const overlay = Number(getComputedStyle(card.querySelector(".site-portfolio-overlay")).opacity);
      const caption = Number(getComputedStyle(card.querySelector(".site-portfolio-caption")).opacity);
      return overlay <= 0.01 && caption >= 0.99;
    });
    await firstPortfolio.hover();
    await sitePage.waitForFunction(() => {
      const card = document.querySelector(".site-portfolio-card");
      if (!card) return false;
      const overlay = Number(getComputedStyle(card.querySelector(".site-portfolio-overlay")).opacity);
      const caption = Number(getComputedStyle(card.querySelector(".site-portfolio-caption")).opacity);
      return overlay >= 0.99 && caption <= 0.01;
    });
    await sitePage.evaluate(() => window.scrollTo(0, 0));

    // Clicking a Home "What We Do" service card navigates cleanly to Services (enlarged hero height)
    await sitePage.locator(".group.relative.cursor-pointer h3:has-text('Web Development')").click();
    await sitePage.locator("h1:has-text('Technology Solutions')").waitFor({ state: "visible" });
    const servicesHeroHeight = await sitePage.locator("section.site-page-hero").first().evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(servicesHeroHeight >= 450, `Expected Services hero height >= 450px, got ${servicesHeroHeight}`);

    // Careers page: culture cards preserved, Open Positions removed, Job Application form validates & submits to /api/careers/apply
    await sitePage.locator("#site-header-inner a[data-site-route='careers']").click();
    await sitePage.locator("h1:has-text('Build Your Future')").waitFor({ state: "visible" });
    assert.equal(await sitePage.locator(".site-perk-card").count(), 5);
    assert.equal(await sitePage.locator(".site-job-card").count(), 0, "Expected Open Positions cards to be completely removed.");
    assert.equal(await sitePage.locator("h2:has-text('Open Positions')").count(), 0);
    await sitePage.locator("#careers-application-form").scrollIntoViewIfNeeded();
    await sitePage.locator("#careers-application-form button[type='submit']").click();
    await sitePage.locator("#career-error-name:has-text('Full name is required')").waitFor({ state: "visible" });
    await sitePage.locator("#careers-application-form input[name='name']").fill("Siddharth Verma");
    await sitePage.locator("#careers-application-form input[name='email']").fill("siddharth.verma@example.test");
    await sitePage.locator("#careers-application-form input[name='phone']").fill("+91 98765 22334");
    await sitePage.locator("#careers-application-form select[name='role']").selectOption("Full-Stack Developer");
    await sitePage.locator("#careers-application-form select[name='experience']").selectOption("2-4 years");
    await sitePage.locator("#careers-application-form select[name='workMode']").selectOption("Hybrid");
    await sitePage.locator("#careers-application-form select[name='availability']").selectOption("Immediate");
    await sitePage.locator("#careers-application-form input[name='location']").fill("Mangalagiri");
    await sitePage.locator("#careers-application-form input[name='skills']").fill("React, TypeScript, Node.js");
    await sitePage.locator("#careers-application-form input[name='portfolioUrl']").fill("https://github.com/siddharthverma");
    await sitePage.locator("#careers-application-form textarea[name='message']").fill("Full-stack engineer experienced with React, Node.js, SQLite, and cloud architecture.");
    await sitePage.locator("#careers-application-form button[type='submit']").click();
    await sitePage.locator(".site-dialog h3:has-text('Application Submitted Successfully!')").waitFor({ state: "visible" });
    await sitePage.locator(".site-dialog button[data-dialog-close]").first().click();
    await sitePage.locator("#site-main h3:has-text('Application Submitted!')").waitFor({ state: "visible" });

    // Contact page (via Let's Talk header button or direct URL): clickable email support@metamindspvtltd.in + submission
    await sitePage.locator("#site-header-inner a.site-contact-link[data-site-route='contact']").click();
    await sitePage.locator("h1:has-text('Great Together')").waitFor({ state: "visible" });

    // Contact page: clickable email/phone/Maps links + validation + real submission via /api/contact
    assert.equal(await sitePage.locator("#site-main a[href='mailto:support@metamindspvtltd.in']").count(), 1);
    assert.equal(await sitePage.locator("#site-main a[href='tel:+919494890262']").count(), 1);
    const contactMapsHref = await sitePage.locator("#site-main a:has-text('Mangalagiri, AP')").getAttribute("href");
    assert.ok(contactMapsHref?.includes("google.com/maps"));

    await sitePage.locator("#site-main button[type='submit']").click();
    await sitePage.locator("#contact-error-name:has-text('Full name is required')").waitFor({ state: "visible" });

    await sitePage.locator("#site-main input[name='name']").fill("Rohan Kulkarni");
    await sitePage.locator("#site-main input[name='email']").fill("rohan.kulkarni@example.test");
    await sitePage.locator("#site-main input[name='phone']").fill("+91 98765 44321");
    await sitePage.locator("#site-main input[name='company']").fill("Kulkarni Digital");
    await sitePage.locator("#site-main select[name='service']").selectOption("Cloud Solutions");
    await sitePage.locator("#site-main textarea[name='message']").fill("We need assistance migrating our workloads safely.");
    await sitePage.locator("#site-main button[type='submit']").click();
    await sitePage.locator(".site-dialog h3:has-text('Message Sent Successfully!')").waitFor({ state: "visible" });
    await sitePage.locator(".site-dialog button[data-dialog-close]").first().click();
    await sitePage.locator("#site-main h3:has-text('Message Sent!')").waitFor({ state: "visible" });

    // Employees & 404 routes render cleanly
    await sitePage.goto(`${baseUrl}/MetaMinds/index.html?page=employees`);
    await sitePage.locator("#site-main h1").waitFor({ state: "visible" });
    await sitePage.goto(`${baseUrl}/MetaMinds/index.html?page=not-found`);
    await sitePage.locator("#site-main h1").waitFor({ state: "visible" });

    assert.deepEqual(pageErrors, [], `Expected zero JS pageerrors across website routes, got ${pageErrors.join("; ")}`);
    assert.deepEqual(failedLocal, [], `Expected zero 4xx/5xx local website requests, got ${failedLocal.join("; ")}`);
  } finally {
    await desktopContext.close();
  }

  // 2. Mobile website sweep: hamburger drawer, Escape close, zero horizontal overflow
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const mobilePage = await mobileContext.newPage();
    for (const route of ["home", "about", "services", "careers", "contact"]) {
      const targetUrl = route === "home" ? `${baseUrl}/` : `${baseUrl}/MetaMinds/index.html?page=${route}`;
      await mobilePage.goto(targetUrl);
      await mobilePage.locator("#site-main h1").first().waitFor({ state: "visible" });
      const overflow = await mobilePage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(overflow.scrollWidth <= overflow.innerWidth + 1, `Horizontal overflow on mobile ${route}: ${JSON.stringify(overflow)}`);
    }
    await mobilePage.locator("[data-menu-toggle]").click();
    await mobilePage.locator("#site-mobile-menu.is-open").waitFor({ state: "visible" });
    await mobilePage.keyboard.press("Escape");
    await mobilePage.waitForFunction(() => !document.querySelector("#site-mobile-menu")?.classList.contains("is-open"));
  } finally {
    await mobileContext.close();
  }

  // 3. React Portal untested UI screens: Forgot Password?, sidebar profile, and disabled features verification
  const portalContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    const portalPage = await portalContext.newPage();
    await portalPage.goto(`${baseUrl}/employee/`);
    await portalPage.getByRole("button", { name: "Forgot password?" }).click();
    await portalPage.getByRole("heading", { name: /Reset your password/i }).waitFor({ state: "visible" });
    await portalPage.getByRole("button", { name: /Back to sign in/i }).click();
    await portalPage.getByRole("button", { name: "Sign in" }).waitFor({ state: "visible" });

    db.prepare("INSERT OR IGNORE INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)")
      .run("audit.ceo@metaminds.local", hashPassword("AuditCeo@2026!"));
    await portalPage.goto(`${baseUrl}/admin/`);
    await portalPage.fill("#login-identifier", "audit.ceo@metaminds.local");
    await portalPage.fill("#login-password", "AuditCeo@2026!");
    await portalPage.getByRole("button", { name: "Sign in" }).click();
    await completeAuthenticatorChallenge(portalPage);
    await portalPage.locator(".sidebar-user").waitFor({ state: "visible" });
    assert.equal(
      await portalPage.locator("nav a, nav button").filter({ hasText: /Audit/i }).count(),
      0,
      "Expected Audit Log to be removed from sidebar navigation.",
    );

    // Confirm commented-out Payroll & People Intelligence remain hidden from navigation
    const disabledNavCount = await portalPage.locator("nav a:has-text('Payroll'), nav button:has-text('Payroll'), nav a:has-text('People intelligence'), nav button:has-text('People intelligence')").count();
    assert.equal(disabledNavCount, 0, "Expected Payroll and People intelligence nav items to remain commented out / hidden.");
  } finally {
    await portalContext.close();
  }
});

test("Scenario 30 — Invitation revoke, restricted-user cleanup choices, and session revocation work in browser", async () => {
  const adminContext = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const candidateContext = await browser.newContext({ viewport: { width: 1280, height: 780 } });
  try {
    const adminPage = await adminContext.newPage();
    await adminPage.goto(`${baseUrl}/admin/`);
    await adminPage.fill("#login-identifier", "ceo@metaminds.local");
    await adminPage.fill("#login-password", "Admin@SecurePassword123!");
    await adminPage.getByRole("button", { name: "Sign in" }).click();
    await completeAuthenticatorChallenge(adminPage);

    // 1. Applications: Create invitation -> Revoke -> Verify link invalid -> Delete -> Removed from UI & DB
    await adminPage.locator(".side-nav button:has-text('Applications')").click();
    await adminPage.getByRole("button", { name: "Invite candidate" }).click();
    await adminPage.locator(".apps-invite-drawer input[placeholder=\"Candidate's legal name\"]").fill("Revoke Delete Flow");
    await adminPage.locator(".apps-invite-drawer input[type='email']").fill("revoke.delete.ui@example.test");
    await adminPage.locator(".apps-invite-drawer button[type='submit']").click();
    await adminPage.locator(".apps-invite-drawer .invite-link-result input[readonly]").waitFor({ state: "visible" });
    const inviteUrl = await adminPage.locator(".apps-invite-drawer .invite-link-result input[readonly]").inputValue();

    const inviteRow = adminPage.locator("table tbody tr", { hasText: "revoke.delete.ui@example.test" });
    await inviteRow.waitFor({ state: "visible" });
    const revokeInviteButton = inviteRow.getByRole("button", { name: "Revoke invitation for Revoke Delete Flow" });
    assert.equal(await revokeInviteButton.innerText(), "");
    assert.equal(await revokeInviteButton.locator("svg").getAttribute("width"), "18");
    await revokeInviteButton.click();
    await inviteRow.locator(".status-revoked").waitFor({ state: "visible" });
    const deleteInviteButton = inviteRow.locator(".invite-delete-button");
    await deleteInviteButton.waitFor({ state: "visible" });
    assert.equal(await deleteInviteButton.innerText(), "");
    assert.equal(await deleteInviteButton.getAttribute("title"), "Delete invitation for Revoke Delete Flow");
    assert.equal(await deleteInviteButton.locator("svg").getAttribute("width"), "18");
    assert.equal(await deleteInviteButton.evaluate((button) => getComputedStyle(button).borderTopWidth), "0px");

    // Opening revoked invitation link in candidate browser must fail clearly
    const candPage = await candidateContext.newPage();
    await candPage.goto(inviteUrl);
    await candPage.getByRole("heading", { name: "Registration link expired or revoked" }).waitFor({ state: "visible" });
    await candPage.getByText(/contact HR for a new invitation/i).waitFor({ state: "visible" });
    assert.equal(await candPage.locator("form").count(), 0);
    assert.equal(await candPage.locator(".step-indicator").count(), 0);

    // Clicking Delete removes the row from UI and SQLite permanently
    await deleteInviteButton.click();
    await inviteRow.waitFor({ state: "hidden" });
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM application_invitations WHERE email = ?").get("revoke.delete.ui@example.test").count,
      0,
    );

    // 2. Rejected applications: Permanently remove the application, uploaded documents, and linked invitation
    const adminId = db.prepare("SELECT id FROM users WHERE email = 'ceo@metaminds.local'").get().id;
    const rejectedEmail = "rejected.delete.ui@example.test";
    const rejectedReference = "TEST-REJECTED-DELETE";
    const rejectedInvitationId = db.prepare(`
      INSERT INTO application_invitations(email, full_name, token_hash, invited_by, expires_at, revoked_at)
      VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id
    `).get(
      rejectedEmail,
      "Rejected Delete Applicant",
      "rejected-delete-token-hash",
      adminId,
      new Date(Date.now() + 60_000).toISOString(),
      new Date().toISOString(),
    ).id;
    const rejectedApplicationId = db.prepare(`
      INSERT INTO employee_applications (
        reference, full_name, email, mobile, employment_type, position, department,
        proposed_joining_date, privacy_acknowledged_at, status, reviewed_by, reviewed_at, invitation_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'rejected', ?, ?, ?)
      RETURNING id
    `).get(
      rejectedReference,
      "Rejected Delete Applicant",
      rejectedEmail,
      "9876543210",
      "employee",
      "Software Engineer",
      "Engineering",
      "2026-10-01",
      new Date().toISOString(),
      adminId,
      new Date().toISOString(),
      rejectedInvitationId,
    ).id;
    db.prepare(`
      INSERT INTO application_documents (
        application_id, private_storage_key, original_name, mime_type,
        size_bytes, doc_type, encrypted_content
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      rejectedApplicationId,
      "test-rejected-delete-document",
      "identity.jpg",
      "image/jpeg",
      24,
      "aadhar_front",
      "synthetic-encrypted-rejected-document",
    );
    db.prepare(`
      INSERT INTO application_verifications(session_hash, full_name, email, invitation_id)
      VALUES (?, ?, ?, ?)
    `).run("rejected-delete-verification", "Rejected Delete Applicant", rejectedEmail, rejectedInvitationId);
    db.prepare(`
      INSERT INTO notifications(user_id, category, title, message)
      VALUES (?, 'application', 'New registration application', ?)
    `).run(adminId, `Application ${rejectedReference} from Rejected Delete Applicant is ready for review.`);

    await adminPage.getByRole("tab", { name: "Rejected" }).click();
    const rejectedRow = adminPage.locator("table tbody tr", { hasText: rejectedEmail });
    await rejectedRow.waitFor({ state: "visible" });
    await rejectedRow.getByRole("button", { name: "Delete rejected application for Rejected Delete Applicant" }).click();
    await rejectedRow.getByRole("button", { name: "Confirm delete application for Rejected Delete Applicant" }).click();
    await rejectedRow.waitFor({ state: "hidden" });
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM employee_applications WHERE id = ?").get(rejectedApplicationId).count,
      0,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM application_documents WHERE application_id = ?").get(rejectedApplicationId).count,
      0,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM application_invitations WHERE id = ?").get(rejectedInvitationId).count,
      0,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM application_verifications WHERE session_hash = ?")
        .get("rejected-delete-verification").count,
      0,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE instr(message, ?) > 0")
        .get(rejectedReference).count,
      0,
    );

    // 3. People Directory: confirm restriction and expose cleanup choices without restore controls
    await adminPage.locator(".side-nav button:has-text('People directory')").click();
    const empRow = adminPage.locator("table tbody tr", { hasText: "Arjun Sharma" });
    await empRow.waitFor({ state: "visible" });
    await candPage.goto(`${baseUrl}/employee/`);
    await candPage.fill("#login-identifier", "worker@metaminds.local");
    await candPage.fill("#login-password", "Employee@SecurePassword123!");
    await candPage.getByRole("button", { name: "Sign in" }).click();
    await candPage.getByRole("button", { name: "Log Out" }).waitFor({ state: "visible" });

    await empRow.getByRole("button", { name: "Restrict login for Arjun Sharma" }).click();
    const restrictionDialog = adminPage.getByRole("dialog", { name: "Restrict Arjun Sharma?" });
    await restrictionDialog.waitFor({ state: "visible" });
    await restrictionDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await restrictionDialog.waitFor({ state: "hidden" });
    await empRow.locator(".status-active").waitFor({ state: "visible" });
    await empRow.getByRole("button", { name: "Restrict login for Arjun Sharma" }).click();
    await restrictionDialog.getByRole("button", { name: "Confirm restrict login for Arjun Sharma" }).click();
    await empRow.locator(".status-restricted").waitFor({ state: "visible" });
    await candPage.getByRole("button", { name: "Sign in" }).waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await candPage.getByRole("button", { name: "Log Out" }).count(), 0);
    assert.equal(await empRow.getByRole("button", { name: /Restore login access/ }).count(), 0);
    await empRow.getByRole("button", { name: "Delete employee data for Arjun Sharma" }).waitFor({ state: "visible" });
    await adminPage.getByRole("button", { name: /Current employees/ }).click();
    await empRow.waitFor({ state: "hidden" });
    await adminPage.getByRole("button", { name: /Restricted \/ former/ }).click();
    await empRow.locator(".status-restricted").waitFor({ state: "visible" });

    // A restricted employee cannot sign in again.
    await candPage.fill("#login-identifier", "worker@metaminds.local");
    await candPage.fill("#login-password", "Employee@SecurePassword123!");
    await candPage.getByRole("button", { name: "Sign in" }).click();
    await candPage.getByText(/portal login access has been restricted/i).waitFor({ state: "visible" });

    // Polite restriction email recorded
    assert.ok(
      db.prepare("SELECT subject FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get("worker@metaminds.local")?.subject.includes("Portal Access Restricted"),
      "Expected polite restriction email in outbox for Arjun Sharma.",
    );

    const employeeRecord = db.prepare(`
      SELECT id, user_id AS userId
      FROM employees
      WHERE full_name = ?
    `).get("Arjun Sharma");
    assert.ok(employeeRecord, "Expected Arjun Sharma's employee record to remain in the database.");
    const attendanceCountBeforeArchive = db.prepare("SELECT COUNT(*) AS count FROM attendance_records").get().count;
    db.prepare(`
      INSERT INTO employee_self_profiles (
        employee_id, phone, address, emergency_name, emergency_relationship, emergency_phone
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(employee_id) DO UPDATE SET
        phone = excluded.phone,
        address = excluded.address,
        emergency_name = excluded.emergency_name,
        emergency_relationship = excluded.emergency_relationship,
        emergency_phone = excluded.emergency_phone
    `).run(employeeRecord.id, "9876543210", "Private test address", "Test Contact", "Sibling", "9876543200");
    db.prepare("INSERT INTO employee_skills(employee_id, skill) VALUES (?, ?)").run(employeeRecord.id, "Archive test skill");
    const applicationId = db.prepare(`
      INSERT INTO employee_applications (
        reference, full_name, email, mobile, employment_type, position, department,
        proposed_joining_date, privacy_acknowledged_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved')
      RETURNING id
    `).get(
      "TEST-ARCHIVE-ARJUN",
      "Arjun Sharma",
      "worker@metaminds.local",
      "9876543210",
      "employee",
      "Full Stack Engineer",
      "Engineering",
      "2026-10-01",
      new Date().toISOString(),
    ).id;
    db.prepare("UPDATE employee_applications SET aadhar_front = ? WHERE id = ?")
      .run("legacy-encrypted-kyc-document", applicationId);
    db.prepare(`
      INSERT INTO application_documents (
        application_id, private_storage_key, original_name, mime_type,
        size_bytes, doc_type, encrypted_content
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      applicationId,
      "test-archive-kyc-document",
      "aadhaar-front.jpg",
      "image/jpeg",
      32,
      "aadhar_front",
      "synthetic-encrypted-document",
    );
    await empRow.getByRole("button", { name: "Delete employee data for Arjun Sharma" }).click();
    const cleanupDialog = adminPage.getByRole("dialog", { name: "Remove data for Arjun Sharma?" });
    await cleanupDialog.waitFor({ state: "visible" });
    await cleanupDialog.getByRole("button", { name: /Remove documents only/ }).click();
    await cleanupDialog.waitFor({ state: "hidden" });
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM employee_applications WHERE id = ?").get(applicationId).count,
      1,
      "Removing documents only must retain the employee application/profile.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM application_documents WHERE application_id = ?").get(applicationId).count,
      0,
      "Removing documents only must clear uploaded encrypted documents.",
    );
    assert.equal(
      db.prepare("SELECT aadhar_front FROM employee_applications WHERE id = ?").get(applicationId).aadhar_front,
      null,
      "Removing documents only must clear legacy document fields.",
    );
    assert.equal(
      db.prepare("SELECT email FROM users WHERE id = ?").get(employeeRecord.userId).email,
      "worker@metaminds.local",
      "Removing documents only must keep the restricted employee identity.",
    );

    db.prepare("UPDATE employee_applications SET aadhar_front = ? WHERE id = ?")
      .run("legacy-encrypted-kyc-document-again", applicationId);
    db.prepare(`
      INSERT INTO application_documents (
        application_id, private_storage_key, original_name, mime_type,
        size_bytes, doc_type, encrypted_content
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      applicationId,
      "test-archive-kyc-document-again",
      "aadhaar-front.jpg",
      "image/jpeg",
      32,
      "aadhar_front",
      "synthetic-encrypted-document",
    );
    await empRow.getByRole("button", { name: "Delete employee data for Arjun Sharma" }).click();
    const wholeDataDialog = adminPage.getByRole("dialog", { name: "Remove data for Arjun Sharma?" });
    await wholeDataDialog.waitFor({ state: "visible" });
    await wholeDataDialog.getByRole("button", { name: /Remove profile and documents/ }).click();
    const archivedEmpRow = adminPage.locator("table tbody tr", { hasText: "MM-2026-0001" });
    await archivedEmpRow.locator(".status-archived").waitFor({ state: "visible" });
    assert.equal(await archivedEmpRow.getByRole("button", { name: /Return .* restricted/ }).count(), 0);
    const archivedEmployee = db.prepare(`
      SELECT full_name, first_name, last_name, position, department_id, team_id,
             photo_url, phone, discussed_salary, education, work_mode, archived_at
      FROM employees
      WHERE id = ?
    `).get(employeeRecord.id);
    assert.equal(archivedEmployee.archived_at ? true : false, true, "Expected the anonymized employee reference to be archived.");
    assert.equal(archivedEmployee.full_name, "Former Employee");
    assert.equal(archivedEmployee.first_name, "");
    assert.equal(archivedEmployee.last_name, "");
    assert.equal(archivedEmployee.position, "Archived");
    assert.equal(archivedEmployee.department_id, null);
    assert.equal(archivedEmployee.team_id, null);
    assert.equal(archivedEmployee.photo_url, null);
    assert.equal(archivedEmployee.phone, "");
    assert.equal(archivedEmployee.discussed_salary, "");
    assert.equal(archivedEmployee.education, "");
    assert.equal(archivedEmployee.work_mode, "");
    const anonymizedEmail = `former-employee-${employeeRecord.userId}@redacted.invalid`;
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM users WHERE email = ?").get("worker@metaminds.local").count,
      0,
      "Archiving must remove the employee's original email from the active database.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM users WHERE id = ? AND email = ? AND password_hash IS NULL")
        .get(employeeRecord.userId, anonymizedEmail).count,
      1,
      "Archiving must retain a non-login tombstone user without the original identity or credentials.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM application_documents WHERE application_id = ?").get(applicationId).count,
      0,
      "Archiving must remove encrypted KYC document records.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM employee_applications WHERE id = ?").get(applicationId).count,
      0,
      "Archiving must remove the identity-bearing application record, including legacy KYC fields.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM employee_self_profiles WHERE employee_id = ?").get(employeeRecord.id).count,
      0,
      "Archiving must remove personal contact details from the active database.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM employee_skills WHERE employee_id = ?").get(employeeRecord.id).count,
      0,
      "Archiving must remove profile skills from the active database.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM attendance_records").get().count,
      attendanceCountBeforeArchive,
      "Archiving must preserve the employee's operational attendance history.",
    );
    const archiveDb = new DatabaseSync(join(dataDir, "employee-profile-archive.sqlite"));
    try {
      const snapshot = archiveDb.prepare(`
        SELECT encrypted_profile FROM employee_profile_snapshots WHERE employee_row_id = ?
      `).get(employeeRecord.id);
      assert.ok(snapshot, "Archiving must write an employee profile snapshot to the separate archive database.");
      assert.equal(
        snapshot.encrypted_profile.includes("Arjun Sharma"),
        false,
        "The separate employee profile snapshot must not store profile details as plaintext.",
      );
    } finally {
      archiveDb.close();
    }

    const restoredProfile = await adminPage.evaluate(async (id) => {
      const sessionResponse = await fetch("/api/auth/me");
      const session = await sessionResponse.json();
      const response = await fetch(`/api/employees/${id}/unarchive`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken },
        body: "{}",
      });
      return { status: response.status, payload: await response.json() };
    }, employeeRecord.id);
    assert.equal(restoredProfile.status, 200);
    assert.equal(restoredProfile.payload.name, "Arjun Sharma");
    assert.equal(
      db.prepare("SELECT email FROM users WHERE id = ?").get(employeeRecord.userId).email,
      "worker@metaminds.local",
      "The retained encrypted archive must still permit controlled restoration.",
    );
    assert.equal(
      db.prepare("SELECT address FROM employee_self_profiles WHERE employee_id = ?").get(employeeRecord.id).address,
      "Private test address",
      "Restoration must recover the encrypted contact profile.",
    );
    assert.equal(
      db.prepare("SELECT skill FROM employee_skills WHERE employee_id = ?").get(employeeRecord.id).skill,
      "Archive test skill",
      "Restoration must recover profile skills.",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM employee_applications WHERE id = ?").get(applicationId).count,
      0,
      "Restoration must not recover deleted application or KYC records.",
    );
  } finally {
    await adminContext.close();
    await candidateContext.close();
  }
});

test("Scenario 31 — Employee agreement submission stays pending until CEO signs and approves", async () => {
  await context.clearCookies();
  await page.goto(`${baseUrl}/employee/`);
  await page.locator("#login-identifier").waitFor({ state: "visible" });
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await completeAuthenticatorChallenge();

  const dashboardColumns = await page.locator(".stats-grid").evaluate((element) =>
    getComputedStyle(element).gridTemplateColumns.split(" ").length,
  );
  assert.equal(dashboardColumns, 4, "The four CEO dashboard metrics should fit the available row.");
  assert.equal(
    await page.locator(".sidebar .sidebar-user .user-meta strong").evaluate((element) =>
      getComputedStyle(element).color,
    ),
    "rgb(248, 250, 252)",
    "Sidebar profile text should have sufficient contrast on the dark navigation.",
  );

  const agreementEmployeeName = "Agreement Flow Employee";
  const agreementEmployeeEmail = "agreement-flow@metaminds.local";
  const agreementEmployeePassword = "Agreement@SecurePassword123!";
  const agreementEmployeeUserId = db.prepare(`
    INSERT INTO users(email, password_hash, role, active)
    VALUES (?, ?, 'employee', 1)
    RETURNING id
  `).get(agreementEmployeeEmail, hashPassword(agreementEmployeePassword)).id;
  const employeeId = db.prepare(`
    INSERT INTO employees (
      user_id, employee_id, full_name, employment_type, position,
      department_id, team_id, proposed_joining_date
    ) VALUES (?, ?, ?, 'employee', 'Software Engineer', 1, 1, '2026-10-01')
    RETURNING id
  `).get(agreementEmployeeUserId, "MM-AGREEMENT-0001", agreementEmployeeName).id;
  const pdfDataUrl = `data:application/pdf;base64,${Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64")}`;
  const csrf = await page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).csrfToken);
  const templatesResponse = await page.evaluate(async ({ csrfToken, pdf }) => {
    const response = await fetch("/api/company-agreements/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify({
        templates: [
          { employmentType: "employee", originalName: "employee-agreement.pdf", dataUrl: pdf },
          { employmentType: "intern", originalName: "intern-agreement.pdf", dataUrl: pdf },
        ],
      }),
    });
    return { status: response.status, payload: await response.json() };
  }, { csrfToken: csrf, pdf: pdfDataUrl });
  assert.equal(templatesResponse.status, 201);
  const assignmentResponse = await page.evaluate(async ({ csrfToken, id }) => {
    const response = await fetch("/api/company-agreements/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify({ employeeId: id }),
    });
    return { status: response.status, payload: await response.json() };
  }, { csrfToken: csrf, id: employeeId });
  assert.equal(assignmentResponse.status, 201, JSON.stringify(assignmentResponse.payload));

  await page.locator(".side-nav button:has-text('Agreements')").click();
  await page.getByRole("heading", { name: "Agreement status by team member" }).waitFor({ state: "visible" });
  await capture("agreement-admin-workspace.png");
  assert.equal(
    await page.locator(".agreement-workspace-grid").evaluate((element) =>
      getComputedStyle(element).gridTemplateColumns.split(" ").length,
    ),
    2,
    "Agreement list and preview should use the available desktop window.",
  );

  await context.clearCookies();
  await page.goto(`${baseUrl}/employee/`);
  await page.locator("#login-identifier").waitFor({ state: "visible" });
  await page.fill("#login-identifier", agreementEmployeeEmail);
  await page.fill("#login-password", agreementEmployeePassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await completeAuthenticatorChallenge();
  await page.getByRole("button", { name: `Open ${agreementEmployeeName}'s profile` }).click();
  await page.getByRole("heading", { name: "Company Agreements" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Review agreement" }).click();
  await page.getByRole("heading", { name: "EMPLOYEE EMPLOYMENT AGREEMENT", exact: true }).waitFor({ state: "visible" });
  await page.getByLabel("Residential Address").fill("100 Browser Test Road");
  await page.locator(".agreement-consent-row input").nth(0).check();
  await page.locator(".agreement-consent-row input").nth(1).check();
  await page.getByLabel("Upload signature image").setInputFiles({
    name: "employee-signature.png",
    mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
  });
  await page.getByRole("button", { name: "Submit agreement" }).click();
  await page.getByRole("button", { name: "Pending approval" }).waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: "Pending approval" }).isDisabled(), true);

  await context.clearCookies();
  await page.goto(`${baseUrl}/employee/`);
  await page.locator("#login-identifier").waitFor({ state: "visible" });
  await page.fill("#login-identifier", "ceo@metaminds.local");
  await page.fill("#login-password", "Admin@SecurePassword123!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await completeAuthenticatorChallenge();
  await page.locator(".side-nav button:has-text('Agreements')").click();
  await page.getByRole("button", { name: "Review and approve" }).click();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "agreement-admin-signoff-viewport.png") });
  await capture("agreement-admin-signoff.png");
  await page.getByLabel("Authorized Signatory", { exact: true }).fill("Vijay Meta");
  await page.getByLabel("Designation", { exact: true }).last().fill("Director");
  await page.getByLabel("Upload authorized signatory signature").setInputFiles({
    name: "company-signature.png",
    mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
  });
  await page.getByRole("button", { name: "Approve & send to employee" }).click();
  await page.getByText("Approved", { exact: true }).first().waitFor({ state: "visible" });

  await context.clearCookies();
  await page.goto(`${baseUrl}/employee/`);
  await page.locator("#login-identifier").waitFor({ state: "visible" });
  await page.fill("#login-identifier", agreementEmployeeEmail);
  await page.fill("#login-password", agreementEmployeePassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await completeAuthenticatorChallenge();
  await page.getByRole("button", { name: `Open ${agreementEmployeeName}'s profile` }).click();
  await page.getByRole("button", { name: "View approved agreement" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "View approved agreement" }).click();
  await page.getByRole("heading", { name: "Approved employment agreement" }).waitFor({ state: "visible" });
  await page.getByText("Vijay Meta · Director").waitFor({ state: "visible" });
});
