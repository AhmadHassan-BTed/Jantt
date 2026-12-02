// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { JanttData } from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES } from "../constants";
import { UNCATEGORIZED_CATEGORY_FILTER, isTaskMatchingCategoryFilter, purgeProjectStorage } from "../utils";
import { storageService } from "../services/storage";
import { TaskQueryPipeline } from "../services/query";
import { ViewToolbar } from "../components/layout/ViewToolbar";
import { categoryFilterStorageKey, useWorksheetCategoryFilter } from "./useWorksheetCategoryFilter";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useWorksheetCategoryFilter (worksheet-scoped category dropdown)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("persists category filter independently per worksheet without cross-sheet leakage", () => {
    const planA: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        qa: { label: "QA", color: "#10B981" }
      },
      tasks: [
        { id: "a1", label: "Build", category: "eng", start: "2026-09-01", end: "2026-09-03" },
        { id: "a2", label: "Verify", category: "qa", start: "2026-09-04", end: "2026-09-05" }
      ]
    };
    const planB: JanttData = {
      categories: {
        mkt: { label: "Marketing", color: "#F59E0B" },
        ops: { label: "Operations", color: "#8B5CF6" }
      },
      tasks: [
        { id: "b1", label: "Launch", category: "mkt", start: "2026-09-01", end: "2026-09-03" }
      ]
    };

    const sheets: Record<string, JanttData> = { "sheet-a": planA, "sheet-b": planB };
    let currentHook!: ReturnType<typeof useWorksheetCategoryFilter>;

    function Harness({ projectId, overrideData }: { projectId: string; overrideData?: JanttData }) {
      const data = overrideData ?? sheets[projectId];
      currentHook = useWorksheetCategoryFilter(projectId, data);
      return null;
    }

    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Harness projectId="sheet-a" />));
    expect(currentHook.selectedCategoryFilter).toBe("all");
    expect(currentHook.categoryOptions.map((c) => `${c.key}:${c.count}`)).toEqual(["eng:1", "qa:1"]);

    // Filter Worksheet A to Engineering
    act(() => currentHook.setSelectedCategoryFilter("eng"));
    expect(currentHook.selectedCategoryFilter).toBe("eng");
    expect(currentHook.isCategoryFiltering).toBe(true);
    expect(storageService.getItem(categoryFilterStorageKey("sheet-a"))).toBe("eng");

    // Switch to Worksheet B -> unaffected ("all")
    act(() => root.render(<Harness projectId="sheet-b" />));
    expect(currentHook.selectedCategoryFilter).toBe("all");
    expect(currentHook.isCategoryFiltering).toBe(false);
    expect(currentHook.categoryOptions.map((c) => c.key)).toEqual(["mkt", "ops"]);

    // Filter Worksheet B to Marketing
    act(() => currentHook.setSelectedCategoryFilter("mkt"));
    expect(currentHook.selectedCategoryFilter).toBe("mkt");
    expect(storageService.getItem(categoryFilterStorageKey("sheet-b"))).toBe("mkt");

    // Switch back to Worksheet A -> restores "eng"
    act(() => root.render(<Harness projectId="sheet-a" />));
    expect(currentHook.selectedCategoryFilter).toBe("eng");

    // If Worksheet A loses the selected category, filter falls back cleanly to "all"
    const shrunkPlanA: JanttData = {
      categories: { qa: { label: "QA", color: "#10B981" } },
      tasks: [{ id: "a2", label: "Verify", category: "qa", start: "2026-09-04", end: "2026-09-05" }]
    };
    act(() => root.render(<Harness projectId="sheet-a" overrideData={shrunkPlanA} />));
    expect(currentHook.selectedCategoryFilter).toBe("all");

    // Purging a deleted worksheet cleans its stored category filter key
    purgeProjectStorage("sheet-b");
    expect(localStorage.getItem(`${PROJECT_SCOPED_KEY_PREFIXES.CATEGORY_FILTER}sheet-b`)).toBeNull();
    expect(localStorage.getItem(`${PROJECT_SCOPED_KEY_PREFIXES.CATEGORY_FILTER}sheet-a`)).toBe("eng");

    act(() => root.unmount());
  });

  it("renders a Category dropdown inside ViewToolbar Filters and manages active chip/reset", () => {
    const plan: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        design: { label: "Design", color: "#EC4899" }
      },
      tasks: [
        { id: "t1", label: "API", category: "eng", start: "2026-09-01", end: "2026-09-02" },
        { id: "t2", label: "Spec", category: "eng", start: "2026-09-03", end: "2026-09-04" },
        { id: "t3", label: "Mock", category: "design", start: "2026-09-05", end: "2026-09-06" }
      ]
    };

    const container = document.createElement("div");
    const root = createRoot(container);

    function ToolbarHarness() {
      const categoryFilter = useWorksheetCategoryFilter("sheet-ui", plan);
      const mockDateFilter: any = {
        dateFilterMode: "all",
        setDateFilterMode: vi.fn(),
        dateFilterRangeStart: "",
        setDateFilterRangeStart: vi.fn(),
        dateFilterRangeEnd: "",
        setDateFilterRangeEnd: vi.fn(),
        completedFilterMode: "show",
        setCompletedFilterMode: vi.fn(),
        dateFilterBehavior: "dim",
        setDateFilterBehavior: vi.fn(),
        dateFilterActiveSummary: null
      };
      const mockPeople: any = {
        selectedPersonFilter: "all",
        setSelectedPersonFilter: vi.fn(),
        effectivePeople: [],
        teams: []
      };
      return (
        <ViewToolbar
          activeView="gantt"
          taskCount={plan.tasks.length}
          dateFilter={mockDateFilter}
          people={mockPeople}
          categoryFilter={categoryFilter}
          tasks={plan.tasks}
        />
      );
    }

    act(() => root.render(<ToolbarHarness />));

    const filterBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Filters"]') ||
      Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Filters"))!;
    act(() => filterBtn.click());

    // 1-click "+ Category" inside Filters auto-opens searchable Category picker
    const addCatBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Add category filter"]')!;
    expect(addCatBtn).not.toBeNull();
    act(() => addCatBtn.click());
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Filter by category"]')).not.toBeNull();

    // Search narrows existing categories and never creates a new category on unknown text
    const searchInput = container.querySelector<HTMLInputElement>('input[aria-label="Search categories"]')!;
    expect(searchInput).not.toBeNull();
    const setInputValue = (el: HTMLInputElement, val: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    act(() => setInputValue(searchInput, "zzz-nonexistent"));
    expect(container.querySelector(".toolbar-picker-empty")?.textContent).toContain("No matching categories");
    expect(container.textContent).not.toContain("Create");

    act(() => setInputValue(searchInput, "eng"));
    const matchingRows = Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="Worksheet categories"] .toolbar-category-row'));
    expect(matchingRows.map((b) => b.textContent)).toEqual([expect.stringContaining("Engineering")]);

    // Pick Engineering from popup -> renders selected pill + toolbar chip
    act(() => matchingRows[0].click());
    expect(container.querySelector('[aria-label="Selected categories"]')?.textContent).toContain("Engineering");
    expect(container.textContent).toContain("Category: Engineering");

    // Clear via chip button
    const clearChipBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Remove category filter"]')!;
    act(() => clearChipBtn.click());
    expect(container.querySelector('[aria-label="Selected categories"]')).toBeNull();
    expect(container.textContent).not.toContain("Category: Engineering");

    act(() => root.unmount());
  });

  it("filters tasks by category and uncategorized sentinel across TaskQueryPipeline", () => {
    const pipeline = TaskQueryPipeline.createDefault();
    const tasks = [
      { id: "1", category: "eng", start: "2026-09-01", end: "2026-09-02" },
      { id: "2", category: "qa", start: "2026-09-01", end: "2026-09-02" },
      { id: "3", category: "", start: "2026-09-01", end: "2026-09-02" }
    ];

    expect(
      pipeline.filter(tasks, {
        dateFilterMode: "all",
        selectedPersonFilter: "all",
        selectedCategoryFilter: "eng",
        completedFilterMode: "show"
      }).map((t) => t.id)
    ).toEqual(["1"]);

    expect(
      pipeline.filter(tasks, {
        dateFilterMode: "all",
        selectedPersonFilter: "all",
        selectedCategoryFilter: UNCATEGORIZED_CATEGORY_FILTER,
        completedFilterMode: "show"
      }).map((t) => t.id)
    ).toEqual(["3"]);

    expect(isTaskMatchingCategoryFilter(tasks[0], "all")).toBe(true);
    expect(isTaskMatchingCategoryFilter(tasks[0], "qa")).toBe(false);
    expect(isTaskMatchingCategoryFilter(tasks[0], ["eng", "qa"])).toBe(true);
    expect(isTaskMatchingCategoryFilter(tasks[2], ["eng", "qa"])).toBe(false);
    expect(isTaskMatchingCategoryFilter(tasks[2], ["eng", UNCATEGORIZED_CATEGORY_FILTER])).toBe(true);
  });

  it("supports multi-select category filtering via quick toolbar Category popover and persists per worksheet", () => {
    const plan: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        design: { label: "Design", color: "#EC4899" },
        qa: { label: "QA", color: "#10B981" }
      },
      tasks: [
        { id: "t1", label: "API", category: "eng", start: "2026-09-01", end: "2026-09-02" },
        { id: "t2", label: "Mock", category: "design", start: "2026-09-03", end: "2026-09-04" },
        { id: "t3", label: "Test", category: "qa", start: "2026-09-05", end: "2026-09-06" }
      ]
    };

    const container = document.createElement("div");
    const root = createRoot(container);
    let latestFilter!: ReturnType<typeof useWorksheetCategoryFilter>;
    const setDateFilterBehavior = vi.fn();

    function Harness() {
      latestFilter = useWorksheetCategoryFilter("sheet-multi", plan);
      const mockDateFilter: any = {
        dateFilterMode: "all",
        setDateFilterMode: vi.fn(),
        dateFilterRangeStart: "",
        setDateFilterRangeStart: vi.fn(),
        dateFilterRangeEnd: "",
        setDateFilterRangeEnd: vi.fn(),
        completedFilterMode: "show",
        setCompletedFilterMode: vi.fn(),
        dateFilterBehavior: "dim",
        setDateFilterBehavior,
        dateFilterActiveSummary: null
      };
      const mockPeople: any = {
        selectedPersonFilter: "all",
        setSelectedPersonFilter: vi.fn(),
        effectivePeople: [],
        teams: []
      };
      return (
        <ViewToolbar
          activeView="gantt"
          taskCount={plan.tasks.length}
          dateFilter={mockDateFilter}
          people={mockPeople}
          categoryFilter={latestFilter}
          tasks={plan.tasks}
        />
      );
    }

    act(() => root.render(<Harness />));

    const filtersBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("Filters")
    )!;
    act(() => filtersBtn.click());

    const addCatBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Add category filter"]')!;
    expect(addCatBtn).not.toBeNull();
    act(() => addCatBtn.click());

    const popover = container.querySelector<HTMLElement>('[aria-label="Filter by category menu"]')!;
    expect(popover).not.toBeNull();

    const engRow = Array.from(popover.querySelectorAll<HTMLButtonElement>(".toolbar-category-row")).find((b) =>
      b.textContent?.includes("Engineering")
    )!;
    const qaRow = Array.from(popover.querySelectorAll<HTMLButtonElement>(".toolbar-category-row")).find((b) =>
      b.textContent?.includes("QA")
    )!;

    act(() => {
      engRow.click();
      qaRow.click();
    });

    expect(latestFilter.selectedCategories).toEqual(["eng", "qa"]);
    expect(storageService.getItem(categoryFilterStorageKey("sheet-multi"))).toEqual(["eng", "qa"]);
    expect(container.querySelector('[aria-label="Selected categories"]')?.textContent).toContain("Engineering");
    expect(container.querySelector('[aria-label="Selected categories"]')?.textContent).toContain("QA");
    expect(container.textContent).toContain("Category: Engineering");
    expect(container.textContent).toContain("Category: QA");

    // Flip non-matching behavior inside Filters popover
    const behaviorGroup = container.querySelector<HTMLElement>('[aria-label="Non-matching tasks display mode"]')!;
    const hideBtn = Array.from(behaviorGroup.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === "Hide")!;
    act(() => hideBtn.click());
    expect(setDateFilterBehavior).toHaveBeenCalledWith("hide");

    // Remove just Engineering via its selected pill
    const removeEng = container.querySelector<HTMLButtonElement>('button[aria-label="Remove Engineering"]')!;
    act(() => removeEng.click());
    expect(latestFilter.selectedCategories).toEqual(["qa"]);

    act(() => root.unmount());
  });
});
