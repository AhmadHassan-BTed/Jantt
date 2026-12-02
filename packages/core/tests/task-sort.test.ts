// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  UNCATEGORIZED_CATEGORY_KEY,
  compareWbsHierarchy,
  describeTaskSort,
  renderJantt,
  sortTasks,
  toggleTaskSort,
  type JanttData,
  type Task,
  type ViewportOptions
} from "../src/index";

function task(partial: Partial<Task> & { id: string }): Task {
  return {
    category: "dev",
    start: "2026-10-01",
    end: "2026-10-05",
    label: partial.id,
    ...partial
  };
}

describe("Task sorting & hierarchical WBS comparator", () => {
  it("cycles sort states cleanly across off -> asc -> desc -> off and resets on column change", () => {
    expect(toggleTaskSort(null, "wbs")).toEqual({ column: "wbs", direction: "asc" });
    expect(toggleTaskSort({ column: "wbs", direction: "asc" }, "wbs")).toEqual({ column: "wbs", direction: "desc" });
    expect(toggleTaskSort({ column: "wbs", direction: "desc" }, "wbs")).toBeNull();
    expect(toggleTaskSort({ column: "wbs", direction: "desc" }, "days")).toEqual({ column: "days", direction: "asc" });
    expect(describeTaskSort({ column: "wbs", direction: "asc" })).toBe("# Hierarchy ▲");
    expect(describeTaskSort({ column: "days", direction: "desc" })).toBe("Days ▼");
    expect(describeTaskSort({ column: "progress", direction: "asc" })).toBe("Prog ▲");
  });

  it("sorts WBS hierarchy numerically (1.2 before 1.10, 2.0 before 10.0) and sinks unnumbered tasks", () => {
    const tasks = [
      task({ id: "t10", wbs: "10.0", label: "Release" }),
      task({ id: "t1-10", wbs: "1.10", label: "Subtask 10" }),
      task({ id: "unnumbered-b", label: "Unnumbered B" }),
      task({ id: "t2-0", wbs: "2.0", label: "Phase 2" }),
      task({ id: "t1-2", wbs: "1.2", label: "Subtask 2" }),
      task({ id: "t1", wbs: "1", label: "Root 1" }),
      task({ id: "t2-1", wbs: "2.1", label: "Phase 2.1" }),
      task({ id: "unnumbered-a", label: "Unnumbered A" }),
      task({ id: "t1-1", wbs: "1.1", label: "Subtask 1" })
    ];

    expect(compareWbsHierarchy("1.2", "1.10")).toBeLessThan(0);
    expect(compareWbsHierarchy("2.0", "10.0")).toBeLessThan(0);
    expect(compareWbsHierarchy("1", "1.1")).toBeLessThan(0);

    expect(sortTasks(tasks, { column: "wbs", direction: "asc" }).map((t) => t.id)).toEqual([
      "t1",
      "t1-1",
      "t1-2",
      "t1-10",
      "t2-0",
      "t2-1",
      "t10",
      "unnumbered-a",
      "unnumbered-b"
    ]);

    // Descending reverses numbered hierarchy while keeping unnumbered tasks at the bottom
    expect(sortTasks(tasks, { column: "wbs", direction: "desc" }).map((t) => t.id)).toEqual([
      "t10",
      "t2-1",
      "t2-0",
      "t1-10",
      "t1-2",
      "t1-1",
      "t1",
      "unnumbered-b",
      "unnumbered-a"
    ]);
  });

  it("sorts by duration (days) including milestones and explicit sub-day spans", () => {
    const tasks = [
      task({ id: "long", wbs: "1.0", start: "2026-10-01", end: "2026-10-10" }), // 10d
      task({ id: "mile", wbs: "2.0", start: "2026-10-02", end: "2026-10-02", milestone: true }), // 0m
      task({ id: "hours", wbs: "3.0", start: "2026-10-01T09:00", end: "2026-10-01T13:00" }), // 4h
      task({ id: "short", wbs: "4.0", start: "2026-10-01", end: "2026-10-02" }) // 2d
    ];

    expect(sortTasks(tasks, { column: "days", direction: "asc" }).map((t) => t.id)).toEqual([
      "mile",
      "hours",
      "short",
      "long"
    ]);
    expect(sortTasks(tasks, { column: "days", direction: "desc" }).map((t) => t.id)).toEqual([
      "long",
      "short",
      "hours",
      "mile"
    ]);
  });

  it("sorts by progress treating completed status as 100% and sinking unset or blank-string progress", () => {
    const tasks = [
      task({ id: "mid", wbs: "1.0", progress: 0.5 }),
      task({ id: "unset", wbs: "2.0", progress: null }),
      task({ id: "blank", wbs: "2.5", progress: "" as unknown as number }),
      task({ id: "done-status", wbs: "3.0", progress: 0.2, status: "completed" }),
      task({ id: "zero", wbs: "4.0", progress: 0 })
    ];

    expect(sortTasks(tasks, { column: "progress", direction: "asc" }).map((t) => t.id)).toEqual([
      "zero",
      "mid",
      "done-status",
      "unset",
      "blank"
    ]);
    expect(sortTasks(tasks, { column: "progress", direction: "desc" }).map((t) => t.id)).toEqual([
      "done-status",
      "mid",
      "zero",
      "unset",
      "blank"
    ]);
  });
});

describe("Sortable Gantt column headers & core category filter DOM integration", () => {
  let host: HTMLDivElement | null = null;

  afterEach(() => {
    host?.remove();
    host = null;
  });

  it("renders # TASK & CATEGORY, DAYS, PROG headers, sorts rows on click, preserves focus, and filters categories", () => {
    host = document.createElement("div");
    host.style.width = "1000px";
    host.style.height = "500px";
    document.body.appendChild(host);

    const data: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        qa: { label: "QA", color: "#10B981" }
      },
      tasks: [
        { id: "t10", wbs: "10.0", label: "GA Launch", category: "qa", start: "2026-10-01", end: "2026-10-02", progress: 0.9 },
        { id: "t2", wbs: "2.0", label: "Core Build", category: "eng", start: "2026-10-01", end: "2026-10-10", progress: 0.2 },
        { id: "t1", wbs: "1.1", label: "Design Spec", category: "eng", start: "2026-10-01", end: "2026-10-05", progress: 0.5 },
        { id: "t0", label: "Misc Note", category: "", start: "2026-10-01", end: "2026-10-03", progress: null }
      ]
    };

    const broadcasts: ViewportOptions[] = [];
    const onViewportChange = vi.fn((vp: ViewportOptions) => broadcasts.push(vp));

    const instance = renderJantt(host, data, {
      showToolbar: false,
      onViewportChange,
      viewport: { dayWidth: 32, rowHeight: 40, rowHeightMode: "custom" }
    });

    const rowIds = () =>
      Array.from(host!.querySelectorAll<HTMLElement>(".jantt-label-row[data-row-id]")).map((el) => el.dataset.rowId!);
    const barOrderByY = () =>
      Array.from(host!.querySelectorAll<HTMLElement>(".jantt-task-bar[data-task-id]"))
        .sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
        .map((el) => el.dataset.taskId!);

    // Initial plan order
    expect(rowIds()).toEqual(["t10", "t2", "t1", "t0"]);

    // Header displays "# Task & Category", "Days", "Prog"
    const wbsBtn = host.querySelector<HTMLButtonElement>('[data-sort-col="wbs"]')!;
    const daysBtn = host.querySelector<HTMLButtonElement>('[data-sort-col="days"]')!;
    const progBtn = host.querySelector<HTMLButtonElement>('[data-sort-col="progress"]')!;
    expect(wbsBtn.textContent?.replace(/\s+/g, " ").trim()).toBe("# Task & Category");
    expect(daysBtn.textContent?.trim()).toBe("Days");
    expect(progBtn.textContent?.trim()).toBe("Prog");

    // 1. Click # TASK & CATEGORY -> hierarchical ascending (1.1, 2.0, 10.0, unnumbered) & retains focus
    wbsBtn.focus();
    wbsBtn.click();
    expect(rowIds()).toEqual(["t1", "t2", "t10", "t0"]);
    expect(barOrderByY()).toEqual(["t1", "t2", "t10", "t0"]);
    expect(document.activeElement?.getAttribute("data-sort-col")).toBe("wbs");
    expect(host.querySelector('[data-sort-col="wbs"]')?.getAttribute("data-sort-dir")).toBe("asc");
    expect(broadcasts[broadcasts.length - 1]?.taskSort).toEqual({ column: "wbs", direction: "asc" });

    // 2. Click # TASK & CATEGORY again -> descending (10.0, 2.0, 1.1, unnumbered)
    host.querySelector<HTMLButtonElement>('[data-sort-col="wbs"]')!.click();
    expect(rowIds()).toEqual(["t10", "t2", "t1", "t0"]);
    expect(host.querySelector('[data-sort-col="wbs"]')?.getAttribute("data-sort-dir")).toBe("desc");

    // 3. Click # TASK & CATEGORY a third time -> restores original plan order
    host.querySelector<HTMLButtonElement>('[data-sort-col="wbs"]')!.click();
    expect(rowIds()).toEqual(["t10", "t2", "t1", "t0"]);
    expect(instance.getTaskSort()).toBeNull();

    // 4. Click DAYS -> ascending duration (2d, 3d, 5d, 10d)
    host.querySelector<HTMLButtonElement>('[data-sort-col="days"]')!.click();
    expect(rowIds()).toEqual(["t10", "t0", "t1", "t2"]);

    // 5. Click PROG -> ascending progress (20%, 50%, 90%, unset)
    host.querySelector<HTMLButtonElement>('[data-sort-col="progress"]')!.click();
    expect(rowIds()).toEqual(["t2", "t1", "t10", "t0"]);

    // 6. Core category filtering (multi-select + uncategorized + reset)
    instance.filterByCategories(["eng"]);
    expect(rowIds()).toEqual(["t2", "t1"]);
    instance.filterByCategories(["eng", UNCATEGORIZED_CATEGORY_KEY]);
    expect(rowIds()).toEqual(["t2", "t1", "t0"]);
    instance.filterByCategories(null);
    expect(rowIds()).toEqual(["t2", "t1", "t10", "t0"]);

    instance.destroy();
  });

  it("wires standalone toolbar category select and clickable Category Auto-Color legend including uncategorized", () => {
    host = document.createElement("div");
    host.style.width = "1000px";
    host.style.height = "500px";
    document.body.appendChild(host);

    const data: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        qa: { label: "QA", color: "#10B981" }
      },
      tasks: [
        { id: "t1", label: "Build", category: "eng", start: "2026-10-01", end: "2026-10-05", progress: "" as unknown as number },
        { id: "t2", label: "Verify", category: "qa", start: "2026-10-02", end: "2026-10-06", progress: 0.5 },
        { id: "t3", label: "Adhoc", category: "", start: "2026-10-03", end: "2026-10-04", progress: 0 }
      ]
    };

    const instance = renderJantt(host, data, {
      showToolbar: true,
      viewport: {
        dayWidth: 32,
        rowHeight: 40,
        rowHeightMode: "custom",
        autoColor: { strategy: "category" }
      }
    });

    const rowIds = () =>
      Array.from(host!.querySelectorAll<HTMLElement>(".jantt-label-row[data-row-id]")).map((el) => el.dataset.rowId!);

    // Blank string progress displays "-" (not "0%")
    const t1Prog = host.querySelector<HTMLElement>('[data-row-id="t1"] .jantt-col-progress-pill');
    expect(t1Prog?.textContent).toBe("-");

    // Standalone toolbar select filters by category
    const catSelect = host.querySelector<HTMLSelectElement>(".jantt-category-select")!;
    expect(catSelect).not.toBeNull();
    expect(catSelect.hidden).toBe(false);
    catSelect.value = "eng";
    catSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(rowIds()).toEqual(["t1"]);

    // Clicking legend "General" (uncategorized) toggles UNCATEGORIZED_CATEGORY_KEY in multi-select
    const generalLegendBtn = host.querySelector<HTMLButtonElement>(
      `.jantt-autocolor-legend-item[data-legend-cat="${UNCATEGORIZED_CATEGORY_KEY}"]`
    )!;
    expect(generalLegendBtn).not.toBeNull();
    generalLegendBtn.click();
    expect(rowIds()).toEqual(["t1", "t3"]);
    expect(instance.getSelectedCategories()).toEqual(["eng", UNCATEGORIZED_CATEGORY_KEY]);

    // Show all clears category filter
    const showAllBtn = host.querySelector<HTMLButtonElement>(".jantt-autocolor-legend-clear")!;
    expect(showAllBtn).not.toBeNull();
    showAllBtn.click();
    expect(rowIds()).toEqual(["t1", "t2", "t3"]);

    instance.destroy();
  });
});
