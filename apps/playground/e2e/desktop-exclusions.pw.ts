import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];

async function checkAccessibility(page: Page, selectors: string[]) {
  // @playwright/test and @axe-core/playwright can resolve separate playwright-core copies with incompatible ElementHandle d.ts types.
  let builder = new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]);
  for (const selector of selectors) {
    builder = builder.include(selector);
  }
  const result = await builder.analyze();
  expect(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((n) => n.target) }))).toEqual([]);
}

async function suppressDesktopPromo(page: Page, theme: "swiss-light" | "swiss-dark") {
  await page.addInitScript((t) => {
    localStorage.setItem("jantt_saved_theme", t);
    localStorage.setItem("jantt_app_beta_popup_seen_at", String(Date.now()));
    localStorage.setItem("jantt_app_banner_dismissed_at", String(Date.now()));
  }, theme);
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort()
  );
});

test("desktop Exclusions, Attribute filters, cross-view sync, Exclude > Include precedence, edit safety, and empty-state recovery", async ({
  page
}) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await suppressDesktopPromo(page, "swiss-light");
  await page.goto("/");

  const readRowIds = () =>
    page.locator(".jantt-label-row[data-row-id]").evaluateAll((els) => els.map((el) => el.getAttribute("data-row-id")!));

  const baselineIds = await readRowIds();
  expect(baselineIds).toContain("task-spec-schema");
  expect(baselineIds).toContain("task-gate-1");
  expect(baselineIds).toContain("task-core-services");
  expect(baselineIds.length).toBe(15);

  // 1. Exclusions popover -> 1-click "+ Category" auto-opens searchable picker -> exclude "Architecture & Specs" (4 tasks hidden by default)
  const exclBtn = page.locator("button.toolbar-exclusions-btn");
  await exclBtn.click();
  const exclDialog = page.getByRole("dialog", { name: "Exclusions" });
  await expect(exclDialog).toBeVisible();
  await exclDialog.getByRole("button", { name: "Add category exclusion" }).click();
  const exclCatMenu = page.getByRole("dialog", { name: "Exclude categories menu" });
  await expect(exclCatMenu).toBeVisible();
  await exclCatMenu.getByRole("textbox", { name: "Search categories to exclude" }).fill("Architecture");
  await exclCatMenu.locator('[aria-label="Exclude worksheet categories"] button', { hasText: "Architecture & Specs" }).click();
  await page.keyboard.press("Escape");
  await expect(exclCatMenu).toHaveCount(0);
  await expect(exclDialog.locator('[aria-label="Excluded categories"]')).toContainText("Architecture & Specs");
  await exclDialog.getByRole("button", { name: "Close exclusions" }).click();

  const exclChipSpecs = page.locator(".toolbar-filter-chip.is-exclusion", { hasText: "Exclude Category: Architecture & Specs" });
  await expect(exclChipSpecs).toBeVisible();
  const afterSpecsHide = await readRowIds();
  expect(afterSpecsHide.length).toBe(11);
  expect(afterSpecsHide).not.toContain("task-spec-schema");
  expect(afterSpecsHide).not.toContain("task-gate-1");
  await expect(page.locator(".jantt-label-row.jantt-task-dimmed")).toHaveCount(0);

  // 2. Open Exclusions popover and switch Excluded Tasks -> Dim in Context
  await expect(exclBtn).toContainText("Exclusions");
  await expect(exclBtn.locator(".toolbar-badge-count.is-exclude")).toHaveText("1");
  await exclBtn.click();
  await expect(exclDialog).toBeVisible();

  await exclDialog.locator('[aria-label="Excluded tasks display mode"] button', { hasText: "Dim in Context" }).click();
  await expect(page.locator(".jantt-label-row[data-row-id]")).toHaveCount(15);
  await expect(page.locator('.jantt-label-row[data-row-id="task-spec-schema"]')).toHaveClass(/jantt-task-dimmed/);
  await expect(page.locator('.jantt-label-row[data-row-id="task-core-services"]')).not.toHaveClass(/jantt-task-dimmed/);

  // Accessibility check while Exclusions popover is open in Swiss Light
  await checkAccessibility(page, [".view-toolbar", ".toolbar-exclusions-card"]);

  // Switch back to Hide and close Exclusions popover
  await exclDialog.locator('[aria-label="Excluded tasks display mode"] button', { hasText: /^Hide$/ }).click();
  await exclDialog.getByRole("button", { name: "Close exclusions" }).click();
  await expect(page.locator(".jantt-label-row[data-row-id]")).toHaveCount(11);

  // 3. Drag a visible task bar on Gantt while "Architecture & Specs" is hidden (handleGanttCommit) + Ctrl+Z + verify Specs tasks stay intact
  const coreBar = page.locator('.jantt-task-bar[data-task-id="task-core-services"]');
  await coreBar.scrollIntoViewIfNeeded();
  const box = await coreBar.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 45, box!.y + box!.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("Control+z");

  await exclChipSpecs.getByRole("button", { name: "Remove category exclusion: Architecture & Specs" }).click();
  const afterChipRemove = await readRowIds();
  expect(afterChipRemove.length).toBe(15);
  expect(afterChipRemove).toContain("task-spec-schema");
  expect(afterChipRemove).toContain("task-gate-1");

  // 4. Positive Attribute filter (Filters -> 1-click "+ Priority" verifies Low & auto-collapses on empty Escape -> "+ Status" -> Completed)
  const filtersBtn = page.getByRole("button", { name: /^Filters/i });
  await filtersBtn.click();
  const filterDialog = page.getByRole("dialog", { name: "Filter Settings" });
  await filterDialog.getByRole("button", { name: "Add priority filter" }).click();
  const prioMenu = page.getByRole("dialog", { name: "Filter by priority menu" });
  await expect(prioMenu.locator('[aria-label="Priorities list"]')).toContainText("Low");
  await page.keyboard.press("Escape");
  await expect(filterDialog.getByRole("button", { name: "Filter by priority" })).toHaveCount(0);

  await filterDialog.getByRole("button", { name: "Add status filter" }).click();
  const statusMenu = page.getByRole("dialog", { name: "Filter by status menu" });
  await statusMenu.locator('[aria-label="Statuses list"] button', { hasText: "Completed" }).click();
  await page.keyboard.press("Escape");
  await expect(filterDialog.locator('[aria-label="Selected statuses"]')).toContainText("Completed");

  await expect(page.locator(".jantt-label-row.jantt-task-dimmed")).toHaveCount(12);
  await filterDialog.locator('[aria-label="Non-matching tasks display mode"] button', { hasText: /^Hide$/ }).click();
  await filterDialog.getByRole("button", { name: "Close filters" }).click();
  // master-template has 3 completed tasks: task-spec-schema, task-spec-security, task-gate-1
  expect(await readRowIds()).toEqual(["task-spec-schema", "task-spec-security", "task-gate-1"]);

  // Exclude Milestones via "+ More -> Traits & Flags" -> task-gate-1 drops even though it matches Status=Completed
  await exclBtn.click();
  await exclDialog.getByRole("button", { name: "More exclusions" }).click();
  await page
    .getByRole("dialog", { name: "More exclusion fields menu" })
    .locator('[aria-label="More exclusion fields"] button', { hasText: "Traits & Flags" })
    .click();
  const exclFlagsMenu = page.getByRole("dialog", { name: "Exclude task traits and flags menu" });
  await exclFlagsMenu.locator('[aria-label="Exclude traits and flags list"] button', { hasText: "Milestones" }).click();
  await page.keyboard.press("Escape");

  // Toggle Status=Completed inside Exclusions briefly via "+ Status" to verify overlap warning banner appears
  await exclDialog.getByRole("button", { name: "Add status exclusion" }).click();
  const exclStatusMenu = page.getByRole("dialog", { name: "Exclude statuses menu" });
  await exclStatusMenu.locator('[aria-label="Exclude statuses list"] button', { hasText: "Completed" }).click();
  await expect(exclDialog.locator(".toolbar-conflict-hint")).toContainText("Exclusions take priority");
  await exclStatusMenu.locator('[aria-label="Exclude statuses list"] button', { hasText: "Completed" }).click();
  await page.keyboard.press("Escape");
  await exclDialog.getByRole("button", { name: "Close exclusions" }).click();

  expect(await readRowIds()).toEqual(["task-spec-schema", "task-spec-security"]);

  // 5. Verify Dim in Context Exclusions sync across Kanban, Tasks, Health & PM, and Canvas, then Hide & Empty states
  await exclBtn.click();
  await exclDialog.locator('[aria-label="Excluded tasks display mode"] button', { hasText: "Dim in Context" }).click();
  await exclDialog.getByRole("button", { name: "Close exclusions" }).click();

  await page.locator(".view-nav-tabs button", { hasText: "Kanban" }).click();
  await expect(page.locator(".kanban-card")).toHaveCount(3);
  await expect(page.locator(".kanban-card.kanban-card-dimmed")).toHaveCount(1);
  await expect(page.locator(".kanban-card.kanban-card-dimmed .task-dimmed-tag")).toContainText("Excluded:");

  await page.locator(".view-nav-tabs button", { hasText: "Tasks" }).click();
  await expect(page.locator(".tasks-todo-row, .today-task-card")).toHaveCount(3);
  await expect(page.locator(".tasks-todo-row.is-dimmed .task-dimmed-tag, .today-task-card.is-dimmed .task-dimmed-tag")).toHaveCount(1);

  await page.locator(".view-nav-tabs button", { hasText: "Health & PM" }).click();
  await expect(page.locator(".summary-table tbody tr")).toHaveCount(3);
  await expect(page.locator(".summary-table tbody tr.summary-row-dimmed")).toHaveCount(1);

  // Switch Exclusions back to Hide -> Kanban, Tasks, Health strictly drop to 2
  await exclBtn.click();
  await exclDialog.locator('[aria-label="Excluded tasks display mode"] button', { hasText: /^Hide$/ }).click();
  await exclDialog.getByRole("button", { name: "Close exclusions" }).click();
  await expect(page.locator(".summary-table tbody tr")).toHaveCount(2);

  await page.locator(".view-nav-tabs button", { hasText: "Kanban" }).click();
  await expect(page.locator(".kanban-card")).toHaveCount(2);

  // Exclude team=SecOps + team=Core Architecture while on Kanban via "+ More -> Custom Fields" -> Empty board overlay appears cleanly
  await exclBtn.click();
  await exclDialog.getByRole("button", { name: "More exclusions" }).click();
  await page
    .getByRole("dialog", { name: "More exclusion fields menu" })
    .locator('[aria-label="More exclusion fields"] button', { hasText: "Custom Fields" })
    .click();
  const cfSelect = exclDialog.locator('select[aria-label="Select custom field to exclude"]');
  await cfSelect.selectOption("team");
  await exclDialog.getByRole("button", { name: "Exclude team values" }).click();
  const cfValMenu = page.getByRole("dialog", { name: "Exclude team values menu" });
  await cfValMenu.locator('[aria-label="Exclude team values list"] button', { hasText: "SecOps" }).click();
  await cfValMenu.locator('[aria-label="Exclude team values list"] button', { hasText: "Core Architecture" }).click();
  await page.keyboard.press("Escape");
  await exclDialog.getByRole("button", { name: "Close exclusions" }).click();

  await expect(page.locator(".chart-empty-filter-overlay")).toContainText("No matching board cards");

  // Switch to Gantt -> empty timeline overlay shows Clear Exclusions -> restore all 3 completed tasks
  await page.locator(".view-nav-tabs button", { hasText: "Gantt" }).click();
  await expect(page.locator(".chart-empty-filter-overlay")).toBeVisible();
  await expect(page.locator(".chart-empty-filter-overlay")).toContainText("excluded");
  await page.locator(".chart-empty-filter-overlay button", { hasText: "Clear Exclusions" }).click();
  // Positive Status=Completed filter remains active -> all 3 completed tasks restored
  expect(await readRowIds()).toEqual(["task-spec-schema", "task-spec-security", "task-gate-1"]);

  // Clear all filters back to baseline
  await page.locator("button.toolbar-clear-all-btn").click();
  expect((await readRowIds()).length).toBe(15);

  // 5b. Critical Path top-level button opens Keep Visible / Hide Others option and isolates critical tasks cleanly
  await page.getByRole("button", { name: "Toggle Critical Path" }).click();
  const criticalDialog = page.getByRole("dialog", { name: "Critical Path Options" });
  await expect(criticalDialog).toBeVisible();
  await checkAccessibility(page, [".view-toolbar", ".toolbar-critical-popover"]);
  await criticalDialog.getByRole("button", { name: "Hide Others" }).click();
  const criticalOnlyRows = await readRowIds();
  expect(criticalOnlyRows.length).toBeGreaterThan(0);
  expect(criticalOnlyRows.length).toBeLessThan(15);
  await criticalDialog.getByRole("button", { name: "Keep Visible" }).click();
  expect((await readRowIds()).length).toBe(15);
  await criticalDialog.getByRole("button", { name: "Turn off Critical Path" }).click();
  await expect(criticalDialog).toHaveCount(0);

  // 6. Canvas view reflects Exclusions Dim & Hide empty recovery overlay
  await page.locator(".view-nav-tabs button", { hasText: "Canvas" }).click();
  await expect(page.locator('.canvas-view canvas[role="img"]')).toBeVisible();
  await exclBtn.click();
  await exclDialog.getByRole("button", { name: "Add category exclusion" }).click();
  const canvasExclMenu = page.getByRole("dialog", { name: "Exclude categories menu" });
  for (const catLabel of [
    "Architecture & Specs",
    "Core Engine & Services",
    "Frontend & Design System",
    "Security & Compliance",
    "Cloud & Infrastructure",
    "QA & Test Automation",
    "Deployment & Release"
  ]) {
    await canvasExclMenu.locator('[aria-label="Exclude worksheet categories"] button', { hasText: catLabel }).click();
  }
  await page.keyboard.press("Escape");
  await exclDialog.getByRole("button", { name: "Close exclusions" }).click();
  await expect(page.locator(".chart-empty-filter-overlay")).toBeVisible();
  await page.locator(".chart-empty-filter-overlay button", { hasText: "Clear Exclusions" }).click();
  await expect(page.locator('.canvas-view canvas[role="img"]')).toBeVisible();

  expect(errors).toEqual([]);
});

test("desktop Exclusions & Attributes in Swiss Noir dark theme pass WCAG 2.1 AA contrast", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await suppressDesktopPromo(page, "swiss-dark");
  await page.goto("/");

  // Positive filter + overlapping Negative exclusion to exercise chips, Clear all, conflict banner, summary bar, & pills
  const filtersBtn = page.getByRole("button", { name: /^Filters/i });
  await filtersBtn.click();
  const filterDialog = page.getByRole("dialog", { name: "Filter Settings" });
  await filterDialog.getByRole("button", { name: "Add status filter" }).click();
  await page
    .getByRole("dialog", { name: "Filter by status menu" })
    .locator('[aria-label="Statuses list"] button', { hasText: "Completed" })
    .click();
  await page.keyboard.press("Escape");
  await filterDialog.getByRole("button", { name: "Close filters" }).click();

  const exclBtn = page.locator("button.toolbar-exclusions-btn");
  await exclBtn.click();
  const exclDialog = page.getByRole("dialog", { name: "Exclusions" });
  await exclDialog.getByRole("button", { name: "Add category exclusion" }).click();
  const darkCatMenu = page.getByRole("dialog", { name: "Exclude categories menu" });
  await darkCatMenu.locator('[aria-label="Exclude worksheet categories"] button', { hasText: "Architecture & Specs" }).click();
  await checkAccessibility(page, [".view-toolbar", ".toolbar-exclusions-card", ".toolbar-picker-popup"]);
  await page.keyboard.press("Escape");
  await exclDialog.getByRole("button", { name: "Add status exclusion" }).click();
  await page
    .getByRole("dialog", { name: "Exclude statuses menu" })
    .locator('[aria-label="Exclude statuses list"] button', { hasText: "Completed" })
    .click();
  await page.keyboard.press("Escape");

  await expect(exclDialog.locator(".toolbar-conflict-hint")).toBeVisible();
  await checkAccessibility(page, [".view-toolbar", ".toolbar-exclusions-card"]);

  expect(errors).toEqual([]);
});
