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

test("desktop sortable Gantt headers (# TASK & CATEGORY, DAYS, PROG), date filter preservation, and Apply order + Ctrl+Z", async ({
  page
}) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await suppressDesktopPromo(page, "swiss-light");
  await page.goto("/");

  // 1. Verify all 3 sortable header buttons render cleanly without horizontal clipping or overlap
  const wbsBtn = page.locator('button.jantt-header-sort-btn[data-sort-col="wbs"]');
  const daysBtn = page.locator('button.jantt-header-sort-btn[data-sort-col="days"]');
  const progBtn = page.locator('button.jantt-header-sort-btn[data-sort-col="progress"]');
  await expect(wbsBtn).toBeVisible();
  await expect(daysBtn).toBeVisible();
  await expect(progBtn).toBeVisible();
  await expect(wbsBtn).toContainText("#");
  await expect(wbsBtn).toContainText(/Task & Category/i);
  await expect(daysBtn).toContainText(/Days/i);
  await expect(progBtn).toContainText(/Prog/i);

  const headerBoxes = await page.evaluate(() => {
    const get = (col: string) => {
      const el = document.querySelector<HTMLElement>(`button.jantt-header-sort-btn[data-sort-col="${col}"]`)!;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
    };
    return { wbs: get("wbs"), days: get("days"), prog: get("progress") };
  });
  expect(headerBoxes.wbs.right).toBeLessThanOrEqual(headerBoxes.days.left + 1);
  expect(headerBoxes.days.right).toBeLessThanOrEqual(headerBoxes.prog.left + 1);
  expect(headerBoxes.days.scrollWidth).toBeLessThanOrEqual(headerBoxes.days.clientWidth + 1);
  expect(headerBoxes.prog.scrollWidth).toBeLessThanOrEqual(headerBoxes.prog.clientWidth + 1);

  const readRowIds = () =>
    page.locator(".jantt-label-row[data-row-id]").evaluateAll((els) => els.map((el) => el.getAttribute("data-row-id")!));
  const readDurations = () =>
    page.locator(".jantt-label-row[data-row-id] .jantt-col-meta").evaluateAll((els) =>
      els.map((el) => {
        const txt = (el.textContent || "").trim();
        if (txt.endsWith("m")) return parseFloat(txt);
        if (txt.endsWith("h")) return parseFloat(txt) * 60;
        return (parseFloat(txt) || 0) * 1440;
      })
    );
  const readProgress = () =>
    page.locator(".jantt-label-row[data-row-id] .jantt-col-progress-pill").evaluateAll((els) =>
      els.map((el) => {
        const txt = (el.textContent || "").trim();
        return txt.endsWith("%") ? parseInt(txt, 10) : null;
      })
    );

  const originalOrder = await readRowIds();
  expect(originalOrder.length).toBeGreaterThan(5);

  // 2. Sort by DAYS: asc -> desc -> off, verifying bars move in vertical lockstep with rows
  await daysBtn.click();
  await expect(daysBtn).toHaveAttribute("data-sort-dir", "asc");
  await expect(page.locator(".toolbar-filter-chip.is-sort")).toContainText("Sorted: Days ▲");
  const ascDurations = await readDurations();
  for (let i = 1; i < ascDurations.length; i++) {
    expect(ascDurations[i]).toBeGreaterThanOrEqual(ascDurations[i - 1]);
  }
  // Verify rendered task bars / milestones share vertical order with label rows
  const barVerticalOrderMatches = await page.evaluate(() => {
    const rowIds = Array.from(document.querySelectorAll<HTMLElement>(".jantt-label-row[data-row-id]")).map(
      (el) => el.dataset.rowId!
    );
    const barPositions = rowIds.map((id) => {
      const el = document.querySelector<HTMLElement>(`.jantt-grid-container [data-task-id="${CSS.escape(id)}"]`);
      return el ? parseFloat(el.style.top) : NaN;
    });
    return barPositions.every((y, i) => Number.isFinite(y) && (i === 0 || y > barPositions[i - 1]));
  });
  expect(barVerticalOrderMatches).toBe(true);

  await daysBtn.click();
  await expect(daysBtn).toHaveAttribute("data-sort-dir", "desc");
  await expect(page.locator(".toolbar-filter-chip.is-sort")).toContainText("Sorted: Days ▼");
  const descDurations = await readDurations();
  for (let i = 1; i < descDurations.length; i++) {
    expect(descDurations[i]).toBeLessThanOrEqual(descDurations[i - 1]);
  }
  const descOrder = await readRowIds();

  await daysBtn.click();
  await expect(daysBtn).toHaveAttribute("data-sort-dir", "none");
  await expect(page.locator(".toolbar-filter-chip.is-sort")).toHaveCount(0);
  expect(await readRowIds()).toEqual(originalOrder);

  // 3. Sort by PROG: asc -> desc
  await progBtn.click();
  await expect(progBtn).toHaveAttribute("data-sort-dir", "asc");
  const ascProg = (await readProgress()).filter((v): v is number => v !== null);
  for (let i = 1; i < ascProg.length; i++) {
    expect(ascProg[i]).toBeGreaterThanOrEqual(ascProg[i - 1]);
  }
  await progBtn.click();
  await expect(progBtn).toHaveAttribute("data-sort-dir", "desc");
  const descProg = (await readProgress()).filter((v): v is number => v !== null);
  for (let i = 1; i < descProg.length; i++) {
    expect(descProg[i]).toBeLessThanOrEqual(descProg[i - 1]);
  }

  // 4. Sort by # TASK & CATEGORY: asc -> desc (reverses numbered hierarchy)
  await wbsBtn.click();
  await expect(wbsBtn).toHaveAttribute("data-sort-dir", "asc");
  const wbsAsc = await readRowIds();
  await wbsBtn.click();
  await expect(wbsBtn).toHaveAttribute("data-sort-dir", "desc");
  const wbsDesc = await readRowIds();
  expect(wbsDesc[0]).not.toBe(wbsAsc[0]);

  // 5. Regression: sorting MUST NOT wipe out an active "This Week" date filter
  await page.getByRole("button", { name: /^Filters/i }).click();
  await page.getByRole("button", { name: "This Week", exact: true }).click();
  await page.getByRole("button", { name: "Close filters" }).click();
  await expect(page.getByRole("button", { name: "Clear date filter" })).toBeVisible();

  await daysBtn.click();
  await expect(daysBtn).toHaveAttribute("data-sort-dir", "asc");
  await expect(page.getByRole("button", { name: "Clear date filter" })).toBeVisible();
  await page.getByRole("button", { name: "Clear date filter" }).click();

  // 6. Apply order commits row order into the plan, clears sort chip, and Ctrl+Z undoes it
  await daysBtn.click(); // desc
  await expect(daysBtn).toHaveAttribute("data-sort-dir", "desc");
  await page.getByRole("button", { name: "Apply order" }).click();
  await expect(page.locator(".toolbar-filter-chip.is-sort")).toHaveCount(0);
  await expect(daysBtn).toHaveAttribute("data-sort-dir", "none");
  expect(await readRowIds()).toEqual(descOrder);

  // Undo restores original order, and Redo re-applies the sorted order
  await page.keyboard.press("Control+z");
  await expect.poll(readRowIds).toEqual(originalOrder);
  await page.keyboard.press("Control+y");
  await expect.poll(readRowIds).toEqual(descOrder);
  await page.keyboard.press("Control+z");
  await expect.poll(readRowIds).toEqual(originalOrder);

  expect(errors).toEqual([]);
});

test("desktop multi-select Category filter across views, dimming baselines, Auto-Color legend, and Swiss Noir contrast/a11y", async ({
  page
}) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await suppressDesktopPromo(page, "swiss-dark");
  await page.goto("/");

  const totalRows = await page.locator(".jantt-label-row[data-row-id]").count();
  expect(totalRows).toBeGreaterThan(5);

  // Enable baselines first so we verify baseline dimming in Dim mode
  await page.getByRole("button", { name: /^Settings/i }).click();
  const baselinesSwitch = page.getByRole("switch", { name: /Toggle Baselines/i });
  if ((await baselinesSwitch.getAttribute("aria-checked")) !== "true") {
    await baselinesSwitch.click();
  }
  await page.getByRole("button", { name: "Close settings" }).click();

  // 1. Open Filters -> 1-click "+ Category" auto-opens searchable Category popup -> search, multi-select, verify pills & Dim/Hide mode
  await page.getByRole("button", { name: /^Filters/i }).click();
  const filterDialog = page.getByRole("dialog", { name: "Filter Settings" });
  await expect(filterDialog).toBeVisible();

  await filterDialog.getByRole("button", { name: "Add category filter" }).click();
  const categoryBtn = filterDialog.getByRole("button", { name: "Filter by category" });
  const catDialog = page.getByRole("dialog", { name: "Filter by category menu" });
  await expect(catDialog).toBeVisible();

  // Search works strictly over existing categories (never creates a new category)
  const searchBox = catDialog.getByRole("textbox", { name: "Search categories" });
  await searchBox.fill("not-a-category-xyz");
  await expect(catDialog.locator(".toolbar-picker-empty")).toContainText("No matching categories");
  await searchBox.fill("");

  // Select first two categories (multi-select)
  const catRows = catDialog.locator(".toolbar-category-row");
  const firstCatRow = catRows.nth(1);
  const secondCatRow = catRows.nth(2);
  const firstCatName = (await firstCatRow.locator(".toolbar-category-row-label").textContent())!.trim();
  const secondCatName = (await secondCatRow.locator(".toolbar-category-row-label").textContent())!.trim();

  await firstCatRow.click();
  await expect(firstCatRow).toHaveAttribute("aria-pressed", "true");
  await expect(filterDialog.locator('[aria-label="Selected categories"]')).toContainText(firstCatName);
  await expect(page.locator(".toolbar-filter-chip", { hasText: `Category: ${firstCatName}` })).toBeVisible();

  // Verify non-matching rows AND baseline bars are dimmed in Dim mode
  const dimmedCount1 = await page.locator(".jantt-label-row.jantt-task-dimmed").count();
  expect(dimmedCount1).toBeGreaterThan(0);
  expect(dimmedCount1).toBeLessThan(totalRows);
  const totalBaselines = await page.locator(".jantt-baseline-bar").count();
  if (totalBaselines > 0) {
    const dimmedBaselines = await page.locator(".jantt-baseline-bar.jantt-task-dimmed").count();
    expect(dimmedBaselines).toBeGreaterThan(0);
  }

  // Select second category -> multi-select expands active set & shows badge "2" + wrapping pill
  await secondCatRow.click();
  await expect(secondCatRow).toHaveAttribute("aria-pressed", "true");
  await expect(categoryBtn.locator(".toolbar-badge-count")).toHaveText("2");
  await expect(filterDialog.locator('[aria-label="Selected categories"]')).toContainText(secondCatName);
  const dimmedCount2 = await page.locator(".jantt-label-row.jantt-task-dimmed").count();
  expect(dimmedCount2).toBeLessThan(dimmedCount1);

  // Check WCAG 2.1 AA on Filters & nested Category popup while open in Swiss Noir
  await checkAccessibility(page, ['[aria-label="Filter Settings"]', ".toolbar-picker-popup"]);

  // Escape closes ONLY nested Category popup while keeping Filter Settings open
  await page.keyboard.press("Escape");
  await expect(catDialog).toHaveCount(0);
  await expect(filterDialog).toBeVisible();

  // Switch to Hide mode inside Filter Settings -> row count strictly drops to matching tasks
  await filterDialog.locator('[aria-label="Non-matching tasks display mode"] button', { hasText: /^Hide$/ }).click();
  const hiddenModeRows = await page.locator(".jantt-label-row[data-row-id]").count();
  expect(hiddenModeRows).toBe(totalRows - dimmedCount2);
  await checkAccessibility(page, ['[aria-label="Filter Settings"]']);
  await filterDialog.getByRole("button", { name: "Close filters" }).click();

  // 2. Verify Tasks view subtitle reflects filtered count and respects active column sort
  await page.locator('button.jantt-header-sort-btn[data-sort-col="days"]').click();
  await page.getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(page.locator(".tasks-view-subtitle")).toContainText(`${hiddenModeRows} task`);
  await expect(page.locator(".tasks-view-subtitle")).toContainText(`of ${totalRows} matching active filters`);
  await expect(page.locator(".toolbar-filter-chip.is-sort")).toContainText("Sorted: Days ▲");

  // 3. Verify Swiss Noir Apply order hover contrast is never white-on-white
  const applyOrderBtn = page.getByRole("button", { name: "Apply order" });
  await applyOrderBtn.hover();
  const contrastCheck = await applyOrderBtn.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, bg: cs.backgroundColor };
  });
  expect(contrastCheck.color).not.toBe(contrastCheck.bg);

  // 4. Switch to Canvas, Kanban, Health & PM without errors
  for (const tabName of ["Canvas", "Kanban", "Health & PM", "Gantt"]) {
    await page.getByRole("button", { name: tabName, exact: true }).click();
  }

  // 5. Verify Auto-Color Category legend toggles category filter directly
  await page.getByRole("button", { name: /^Settings/i }).click();
  await page.getByRole("button", { name: "Category", exact: true }).click();
  await page.getByRole("button", { name: "Close settings" }).click();

  const legend = page.locator(".jantt-autocolor-legend");
  await expect(legend).toBeVisible();
  await legend.getByRole("button", { name: "Show all" }).click();
  await expect(page.locator(".jantt-label-row[data-row-id]")).toHaveCount(totalRows);

  // Click a category pill in the legend -> filters immediately
  const firstLegendPill = legend.locator("button.jantt-autocolor-legend-item.is-clickable").first();
  await firstLegendPill.click();
  await expect(firstLegendPill).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator(".jantt-label-row[data-row-id]").count()).toBeLessThan(totalRows);

  // Reset all filters & verify WCAG 2.1 AA accessibility across toolbar, sortable header, and Auto-Color legend in Swiss Noir
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.locator(".jantt-label-row[data-row-id]")).toHaveCount(totalRows);
  await checkAccessibility(page, [".view-toolbar", ".jantt-label-header", ".jantt-autocolor-legend"]);

  expect(errors).toEqual([]);
});
