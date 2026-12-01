import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const SCREENSHOT_DIR = path.resolve(process.cwd(), "docs/qa-screenshots");

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("admin@walyalahd.local");
  await page.locator('input[type="password"]').fill("WalyAdmin#2026!");
  await page.locator('button[type="submit"]').click();
  await page.waitForURL("**/dashboard**", { timeout: 30_000 });
}

test.describe("Waly Al Ahd Enterprise Frontend Refactoring & Visual QA (§20–§21)", () => {
  test("1. Login, RTL/LTR Language Switching, Independent Scroll & 19-Domain Sidebar", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login");

    // Verify default Arabic RTL on login page
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "01-login-ar-rtl-1440x900.png"),
    });

    // Switch to English LTR on login page & verify pure LTR
    await page.getByTestId("login-locale-switcher").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "02-login-en-ltr-1440x900.png"),
    });

    // Switch back to Arabic RTL and sign in
    await page.getByTestId("login-locale-switcher").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    await signInAsAdmin(page);
    await expect(page.getByTestId("topbar")).toBeVisible();
    await expect(page.getByTestId("sidebar-scroll")).toBeVisible();
    await expect(page.getByTestId("main-scroll")).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);

    // Verify NO mixed "عربي / English" bilingual slash labels in main content!
    const bodyTextAr = await page.getByTestId("main-scroll").innerText();
    expect(bodyTextAr).not.toContain("لوحة القيادة التنفيذية والتشغيلية /");

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "03-dashboard-ar-rtl-1440x900.png"),
    });

    // Verify independent scroll hierarchy: main-scroll and sidebar-scroll are separate overflow containers, and window does NOT scroll
    const scrollIsolation = await page.evaluate(() => {
      const htmlOverflow = getComputedStyle(document.documentElement).overflow;
      const sidebar = document.querySelector('[data-testid="sidebar-scroll"]')!;
      const main = document.querySelector('[data-testid="main-scroll"]')!;
      const topbar = document.querySelector('[data-testid="topbar"]')!;
      const topBefore = topbar.getBoundingClientRect().top;
      main.scrollTop = 120;
      const topAfter = topbar.getBoundingClientRect().top;
      return {
        windowScrollY: window.scrollY,
        sidebarOverflowY: getComputedStyle(sidebar).overflowY,
        mainOverflowY: getComputedStyle(main).overflowY,
        topBefore,
        topAfter,
        htmlOverflow,
      };
    });
    expect(scrollIsolation.windowScrollY).toBe(0);
    expect(scrollIsolation.sidebarOverflowY).toBe("auto");
    expect(scrollIsolation.mainOverflowY).toBe("auto");
    expect(scrollIsolation.topBefore).toBe(scrollIsolation.topAfter);

    // Verify simplified 7-item flat primary navigation (§19)
    const navLinkCount = await page
      .locator('[data-testid="sidebar-scroll"] a')
      .count();
    expect(navLinkCount).toBe(7);

    // Switch to English LTR from topbar and verify LTR layout
    await page.getByTestId("locale-switcher").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "04-dashboard-en-ltr-1440x900.png"),
    });

    // Desktop icon-only sidebar collapse & expand
    await page.getByRole("button", { name: /Collapse sidebar/i }).click();
    await expect(page.getByTestId("desktop-sidebar")).toHaveClass(/w-16/);
    await page.getByRole("button", { name: /Expand sidebar/i }).click();
    await expect(page.getByTestId("desktop-sidebar")).toHaveClass(/w-64/);

    expect(pageErrors).toEqual([]);
  });

  test("2. Modal CRUD, Cancel/Validation, Drawers, Device 8-Section Details, Empty Import Wizard, Data Coverage, Visual Rule Builder & 12-Section Policy Editor", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1920, height: 1080 });
    await signInAsAdmin(page);

    // Ensure English LTR first for deterministic role labels, then we also verify Arabic RTL
    const dir = await page.locator("html").getAttribute("dir");
    if (dir !== "ltr") {
      await page.getByTestId("locale-switcher").click();
      await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    }

    // A. Organization & Branches Modal CRUD + Cancel
    await page.goto("/organization/info?tab=branches");
    await page.getByRole("button", { name: "Add Branch" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "05-branch-modal-en-1920x1080.png"),
    });
    // Cancel modal via Escape
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // B. Employees Directory + Add Employee Modal + Empty Import CSV Modal
    await page.goto("/employees");
    await page.getByRole("button", { name: "Import / Export CSV" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const csvTextarea = page.getByRole("dialog").locator("textarea");
    await expect(csvTextarea).toHaveValue("");
    await page.keyboard.press("Escape");

    const uniqueCode = `EMP-QA-${Date.now().toString().slice(-4)}`;
    await page.getByRole("button", { name: "Add Employee" }).click();
    const empDialog = page.getByRole("dialog");
    await expect(empDialog).toBeVisible();
    const empInputs = empDialog.locator("input");
    await empInputs.nth(0).fill(uniqueCode);
    // nth(1) is hireDate, nth(2) is Arabic Name, nth(3) is English Name
    await empInputs.nth(2).fill("أحمد محمود");
    await empInputs.nth(3).fill("Ahmed Mahmoud");
    await empDialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(empDialog).toHaveCount(0);
    await expect(page.getByText(uniqueCode)).toBeVisible();

    // C. Biometric Devices + 8 Authentic Device Detail Sections (§13)
    await page.goto("/biometric/devices");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    const firstDeviceLink = page.locator('table a[href^="/biometric/devices/"]').first();
    await expect(firstDeviceLink).toBeVisible();
    await firstDeviceLink.click();
    await page.waitForURL("**/biometric/devices/**");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    for (const tabLabel of [
      "Overview",
      "Configuration",
      "Device Rules",
      "Users & Mapping",
      "Transactions",
      "Commands",
      "Sync & Diagnostics",
      "Version & Audit History",
    ]) {
      await page.getByRole("tab", { name: new RegExp(tabLabel, "i") }).click();
    }
    await page.getByRole("tab", { name: /Overview/i }).click();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "06-device-details-en-1920x1080.png"),
    });

    // D. Simplified Multi-Device Attendance Import & Sync (§05) + Dedicated Data Coverage (§16)
    await page.goto("/sources");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Attendance Import & Sync" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Analyze Files" }),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "07-import-sync-multi-device-en-1920x1080.png"),
    });

    await page.goto("/sources/coverage");
    await expect(
      page.getByRole("heading", { name: "Data Coverage Management" }),
    ).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "08-data-coverage-en-1920x1080.png"),
    });

    // E. Employee-Centered Attendance Views (§20: Daily, Monthly Matrix, Employee Statements, Transactions, Review Queue)
    await page.goto("/attendance/daily");
    for (const tabName of [
      "Daily Attendance",
      "Monthly Matrix",
      "Employee Statements",
      "Attendance Transactions",
      "Records Requiring Review",
    ]) {
      await page.getByRole("tab", { name: new RegExp(tabName, "i") }).click();
    }

    // F. 12-Section Policy Editor & Form-Based Visual Rule Builder (§17)
    await page.goto("/workforce/policies");
    await page
      .getByRole("button", { name: "Create Attendance Policy" })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByRole("dialog").getByText("12. Duplicate & Rounding"),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "09-policy-12-sections-modal-en.png"),
    });
    await page.keyboard.press("Escape");

    await page.getByRole("tab", { name: /Rule Builder/i }).click();
    await expect(
      page.getByRole("button", { name: /Add Condition/i }).first(),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "10-visual-rule-builder-en.png"),
    });

    // G. Reports, Exceptions, Processing, Periods, Settings, Resources, Audit, Backups, Setup
    for (const route of [
      "/processing/exceptions",
      "/processing/recalculation?tab=simulator",
      "/processing/periods",
      "/reports",
      "/integrations/hospital-hr",
      "/admin/settings",
      "/admin/resources",
      "/admin/audit-logs",
      "/admin/backups",
      "/setup",
    ]) {
      await page.goto(route);
      await expect(page.locator("h1")).toBeVisible();
    }

    // H. Verify Zero Unintended Background Polling during 4s idle window (§19)
    await page.goto("/dashboard");
    await page.waitForTimeout(800);
    const idleRequests: string[] = [];
    const listener = (req: { url: () => string }) => {
      if (req.url().includes("/api/v1/")) idleRequests.push(req.url());
    };
    page.on("request", listener);
    await page.waitForTimeout(3500);
    page.off("request", listener);
    expect(idleRequests).toEqual([]);

    expect(pageErrors).toEqual([]);
  });

  test("3. Multi-Viewport Responsiveness (1366×768, 1024×768, 768×1024, 390×844 Mobile Drawer) in Arabic RTL", async ({
    page,
  }) => {
    await signInAsAdmin(page);

    // Ensure Arabic RTL
    const dir = await page.locator("html").getAttribute("dir");
    if (dir !== "rtl") {
      await page.getByTestId("locale-switcher").click();
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    }

    for (const vp of [
      { width: 1366, height: 768, tag: "1366x768" },
      { width: 1024, height: 768, tag: "1024x768" },
      { width: 768, height: 1024, tag: "768x1024" },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/employees");
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator(".animate-pulse")).toHaveCount(0);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `11-employees-ar-rtl-${vp.tag}.png`),
      });
    }

    // Mobile 390x844 Drawer & Modal Fit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard");
    await page.locator('header[data-testid="topbar"] button').first().click();
    await expect(page.getByTestId("mobile-sidebar")).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "12-mobile-drawer-ar-rtl-390x844.png"),
    });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mobile-sidebar")).toHaveCount(0);
  });

  test("4. Functional Completion & Legacy Migration Modules: Split-Screen Roster Board, Cell Editor, Employee Profile, Hospital HR Sync, 17-Stage Migration & 16-Step Guided Setup", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1600, height: 960 });
    await signInAsAdmin(page);

    // Ensure Arabic RTL first to capture Arabic RTL screenshots of all new modules
    const dir = await page.locator("html").getAttribute("dir");
    if (dir !== "rtl") {
      await page.getByTestId("locale-switcher").click();
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    }

    // 1. Getting Started Guide (AR RTL)
    await page.goto("/getting-started");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "13-getting-started-ar-rtl.png"),
    });

    // 2. 16-Step Guided Operational Workflow Setup Wizard (AR RTL)
    await page.goto("/setup");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "14-setup-16step-ar-rtl.png"),
    });

    // 3. Split-Screen Roster Board (Section A Scheduled + Section B Flexible + Cell Editor)
    await page.goto("/workforce/shifts?tab=rosterBoard");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "15-split-roster-ar-rtl.png"),
    });

    // Switch to English LTR to test interactive modals deterministically
    await page.getByTestId("locale-switcher").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    await expect(
      page.getByText(/Section A — Scheduled Roster Workforce/i),
    ).toBeVisible();
    await expect(
      page.getByText(/Section B — Flexible & Open Workforce/i),
    ).toBeVisible();

    // Open Bulk Tools modal and verify explicit Save Draft & Save and Apply actions (§15)
    await page.getByRole("button", { name: /Bulk Tools & Patterns/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: "Save Draft" }),
    ).toBeVisible();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: "Save and Apply" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 4. Employee Attendance Profile & 4-Mode Unified Configuration Modal (§14)
    await page.goto("/employees");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    const firstEmpProfile = page.locator('table a[href^="/employees/"]').first();
    await expect(firstEmpProfile).toBeVisible();
    await firstEmpProfile.click();
    await page.waitForURL("**/employees/**");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Change Mode & Policy/i }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Change Mode & Policy/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByRole("dialog").locator("option[value='FIXED_HOURS']"),
    ).toBeAttached();
    await page.keyboard.press("Escape");

    // Capture Arabic RTL screenshot of Multi-Device Attendance Import & Sync (استيراد ومزامنة البصمات)
    await page.getByTestId("locale-switcher").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.goto("/sources");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "17-import-sync-ar-rtl.png"),
    });
    await page.getByTestId("locale-switcher").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    // 5. Hospital HR Integration Center
    await page.goto("/integrations/hospital-hr");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await page
      .getByRole("button", { name: /Configure HMS Connection/i })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");

    // 6. 17-Stage Legacy Data Migration Center (EN LTR + AR RTL screenshot)
    await page.goto("/admin/migration");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await expect(
      page.getByText(/17-Stage Resumable Migration Pipeline/i),
    ).toBeVisible();

    // Switch back to Arabic RTL for final migration screenshot & zero-idle-traffic check
    await page.getByTestId("locale-switcher").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "16-migration-center-ar-rtl.png"),
    });

    // Confirm zero continuous background HR/migration polling during idle window
    await page.waitForTimeout(600);
    const bgSyncRequests: string[] = [];
    const listener = (req: { url: () => string }) => {
      if (
        req.url().includes("/api/v1/integrations") ||
        req.url().includes("/api/v1/migration")
      ) {
        bgSyncRequests.push(req.url());
      }
    };
    page.on("request", listener);
    await page.waitForTimeout(3000);
    page.off("request", listener);
    expect(bgSyncRequests).toEqual([]);

    expect(pageErrors).toEqual([]);
  });
});
