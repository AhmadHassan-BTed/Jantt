// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeDayShadingConfig, normalizeTaskSort, type DayShadingConfig, type TaskSortConfig } from "@jantt/core";
import { ViewToolbar, type ViewportWithAutoColor } from "./ViewToolbar";
import { useWorksheetCategoryFilter } from "../../hooks/useWorksheetCategoryFilter";
import { useWorksheetAttributeFilter } from "../../hooks/useWorksheetAttributeFilter";
import { useWorksheetExclusions } from "../../hooks/useWorksheetExclusions";

function Harness({
  initialDayShading,
  initialTaskSort = null,
  onApplyTaskSortOrder
}: {
  initialDayShading?: DayShadingConfig;
  initialTaskSort?: TaskSortConfig | null;
  onApplyTaskSortOrder?: () => void;
}) {
  const [dayShading, setDayShadingState] = useState(() => normalizeDayShadingConfig(initialDayShading));
  const [taskSort, setTaskSortState] = useState<TaskSortConfig | null>(() => normalizeTaskSort(initialTaskSort));
  const [rowHeight, setRowHeight] = useState(46);
  const viewport = {
    selectedThemeId: "swiss-light",
    setSelectedThemeId: vi.fn(),
    applyPlanTheme: vi.fn(),
    activeTheme: { id: "swiss-light", name: "Swiss Light", label: "Swiss Light", mode: "light", className: "jantt-theme-light", description: "", vars: {} },
    currentScale: "week",
    setCurrentScale: vi.fn(),
    timeFormat: "12h",
    setTimeFormat: vi.fn(),
    syncTimeFormat: vi.fn(),
    currentDayWidth: 26,
    setCurrentDayWidth: vi.fn(),
    linkRouting: "curved",
    setLinkRouting: vi.fn(),
    rowHeightMode: "custom",
    setRowHeightMode: vi.fn(),
    rowHeight,
    setRowHeight,
    showCriticalPath: false,
    setShowCriticalPath: vi.fn(),
    showBaselines: false,
    setShowBaselines: vi.fn(),
    autoCascade: true,
    setAutoCascade: vi.fn(),
    dayShading,
    setDayShading: (next: DayShadingConfig | ((prev: typeof dayShading) => DayShadingConfig)) =>
      setDayShadingState((prev) => normalizeDayShadingConfig(typeof next === "function" ? next(prev) : next)),
    taskSort,
    setTaskSort: (next: TaskSortConfig | null | ((prev: TaskSortConfig | null) => TaskSortConfig | null)) =>
      setTaskSortState((prev) => normalizeTaskSort(typeof next === "function" ? next(prev) : next)),
    activeView: "gantt",
    setActiveView: vi.fn()
  } as unknown as ViewportWithAutoColor;

  return (
    <ViewToolbar
      activeView="gantt"
      taskCount={3}
      onApplyTaskSortOrder={onApplyTaskSortOrder}
      dateFilter={{
        dateFilterMode: "all",
        setDateFilterMode: vi.fn(),
        dateFilterValue: "",
        setDateFilterValue: vi.fn(),
        dateFilterRangeStart: "",
        setDateFilterRangeStart: vi.fn(),
        dateFilterRangeEnd: "",
        setDateFilterRangeEnd: vi.fn(),
        dateFilterBehavior: "dim",
        setDateFilterBehavior: vi.fn(),
        completedFilterMode: "show",
        setCompletedFilterMode: vi.fn(),
        dateFilterActiveDate: null,
        dateFilterActiveSummary: null,
        isTaskMatchingDateFilter: () => true,
        summaryKpiTasks: []
      } as any}
      people={{
        effectivePeople: [],
        teams: [],
        selectedPersonFilter: "all",
        setSelectedPersonFilter: vi.fn()
      } as any}
      viewport={viewport}
      onOpenAutoSave={vi.fn()}
      onImportJson={vi.fn()}
      onExportJson={vi.fn()}
      onExportCsv={vi.fn()}
    />
  );
}

describe("ViewToolbar Chart Settings popover", () => {
  let host: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    host?.remove();
    root = null;
    host = null;
  });

  it("caps desktop popover height to the viewport with a scrollable body and exposes composable day shading controls", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(<Harness />);
    });

    const settingsBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Settings"));
    expect(settingsBtn).toBeTruthy();

    act(() => {
      settingsBtn!.click();
    });

    const card = host.querySelector<HTMLElement>(".toolbar-settings-card");
    expect(card).toBeTruthy();
    // Viewport-safe max-height CSS variable is computed on open
    expect(card!.style.getPropertyValue("--toolbar-popover-max-h")).toMatch(/^\d+px$/);
    // Header stays outside scrollable body
    const header = card!.querySelector(".toolbar-popover-header");
    const body = card!.querySelector(".toolbar-popover-body");
    expect(header).toBeTruthy();
    expect(body).toBeTruthy();
    expect(body!.contains(header!)).toBe(false);
    // Bottom sections (Baselines + Data & Persistence) live inside the scrollable body
    expect(body!.textContent).toContain("Show Baselines");
    expect(body!.textContent).toContain("Data & Persistence");

    // Composable Day Shading rules: Weekends starts active, combine with Odd Days + Month Ends + Friday
    expect(body!.textContent).toContain("Shading: Weekends (Sat, Sun)");

    const oddBtn = Array.from(body!.querySelectorAll("button")).find((b) => b.textContent === "Odd Days");
    const monthEndBtn = Array.from(body!.querySelectorAll("button")).find((b) => b.textContent === "Month Ends");
    const friBtn = body!.querySelector<HTMLButtonElement>('button[aria-label="Shade Friday"]');
    expect(oddBtn && monthEndBtn && friBtn).toBeTruthy();

    act(() => {
      oddBtn!.click();
      monthEndBtn!.click();
      friBtn!.click();
    });

    expect(body!.textContent).toContain("Shading: Weekends + Fri · Odd days · Month ends");

    // Master toggle turns shading off while keeping layout intact
    const masterToggle = body!.querySelector<HTMLButtonElement>('button[aria-label="Gray Out Days"]');
    act(() => {
      masterToggle!.click();
    });
    expect(masterToggle!.getAttribute("aria-checked")).toBe("false");
    expect(body!.textContent).toContain("Off");

    // Row Height has matching − / + nudge buttons aligned with Day Width
    const incRh = body!.querySelector<HTMLButtonElement>('button[aria-label="Increase row height"]');
    const decRh = body!.querySelector<HTMLButtonElement>('button[aria-label="Decrease row height"]');
    expect(incRh && decRh).toBeTruthy();
    expect(body!.textContent).toContain("46px");
    act(() => incRh!.click());
    expect(body!.textContent).toContain("48px");
    act(() => decRh!.click());
    expect(body!.textContent).toContain("46px");
  });

  it("renders active row sort chip with Apply order and clear actions", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const onApply = vi.fn();

    act(() => {
      root!.render(
        <Harness
          initialTaskSort={{ column: "wbs", direction: "asc" }}
          onApplyTaskSortOrder={onApply}
        />
      );
    });

    expect(host.textContent).toContain("Sorted: # Hierarchy ▲");
    const applyBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Apply order")!;
    expect(applyBtn).toBeTruthy();
    act(() => applyBtn.click());
    expect(onApply).toHaveBeenCalledTimes(1);

    const clearBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Clear row sort"]')!;
    act(() => clearBtn.click());
    expect(host.textContent).not.toContain("Sorted: # Hierarchy ▲");
  });

  it("does not render a duplicate calendar date chip when only assignee or completed filter is active", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <ViewToolbar
          activeView="gantt"
          taskCount={3}
          dateFilter={{
            dateFilterMode: "all",
            setDateFilterMode: vi.fn(),
            dateFilterValue: "",
            setDateFilterValue: vi.fn(),
            dateFilterRangeStart: "",
            setDateFilterRangeStart: vi.fn(),
            dateFilterRangeEnd: "",
            setDateFilterRangeEnd: vi.fn(),
            dateFilterBehavior: "dim",
            setDateFilterBehavior: vi.fn(),
            completedFilterMode: "filter",
            setCompletedFilterMode: vi.fn(),
            dateFilterActiveDate: null,
            matchingTasksCount: 2,
            // Matches useDateFilter returning a summary when completedFilterMode !== "show"
            dateFilterActiveSummary: { label: "Hide Completed", countText: "2 of 3 tasks active" },
            isTaskMatchingDateFilter: () => true,
            summaryKpiTasks: []
          } as any}
          people={{
            effectivePeople: [{ id: "alice", name: "Alice", initials: "AL", color: "#0EA5E9" }],
            teams: [],
            selectedPersonFilter: "alice",
            setSelectedPersonFilter: vi.fn()
          } as any}
        />
      );
    });

    // No spurious "Clear date filter" chip when dateFilterMode === "all"
    expect(host.querySelector('button[aria-label="Clear date filter"]')).toBeNull();
    // Person + Completed = 2 active filters (not inflated to 3)
    const badge = host.querySelector(".toolbar-badge-count");
    expect(badge?.textContent).toBe("2");
  });

  it("wires Exclusions button/popover, Category Include|Exclude mode switch, Attributes in Filters, and rose chips", () => {
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    const samplePlan = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        qa: { label: "QA", color: "#10B981" }
      },
      people: [{ id: "alice", name: "Alice" }],
      tasks: [
        {
          id: "t1",
          label: "Core Task",
          category: "eng",
          status: "in-progress" as const,
          priority: "urgent" as const,
          assignee: "alice",
          fields: { team: "Platform" },
          start: "2026-10-01",
          end: "2026-10-05"
        },
        {
          id: "t2",
          label: "QA Gate",
          category: "qa",
          status: "completed" as const,
          priority: "high" as const,
          milestone: true,
          fields: { team: "QA" },
          start: "2026-10-06",
          end: "2026-10-07"
        }
      ]
    };

    function ExclusionsHarness() {
      const cat = useWorksheetCategoryFilter("test-sheet", samplePlan);
      const attr = useWorksheetAttributeFilter("test-sheet", samplePlan);
      const excl = useWorksheetExclusions(
        "test-sheet",
        samplePlan,
        [{ id: "alice", name: "Alice", initials: "AL", avatarColor: "#0EA5E9" }] as any,
        [],
        attr.attributeSummary
      );
      return (
        <ViewToolbar
          activeView="gantt"
          taskCount={2}
          tasks={samplePlan.tasks}
          categoryFilter={cat}
          attributeFilter={attr}
          exclusions={excl}
          dateFilter={{
            dateFilterMode: "all",
            setDateFilterMode: vi.fn(),
            dateFilterValue: "",
            setDateFilterValue: vi.fn(),
            dateFilterRangeStart: "",
            setDateFilterRangeStart: vi.fn(),
            dateFilterRangeEnd: "",
            setDateFilterRangeEnd: vi.fn(),
            dateFilterBehavior: "dim",
            setDateFilterBehavior: vi.fn(),
            completedFilterMode: "show",
            setCompletedFilterMode: vi.fn(),
            dateFilterActiveDate: null,
            dateFilterActiveSummary: null,
            isTaskMatchingDateFilter: () => true,
            summaryKpiTasks: []
          } as any}
          people={{
            effectivePeople: [{ id: "alice", name: "Alice", initials: "AL", avatarColor: "#0EA5E9" }],
            teams: [],
            selectedPersonFilter: "all",
            setSelectedPersonFilter: vi.fn()
          } as any}
        />
      );
    }

    act(() => root!.render(<ExclusionsHarness />));

    // 1. Exclusions popover hides empty dropdowns by default; 1-click "+ Category" auto-opens searchable popup with Escape isolation
    const exclBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Exclusions"))!;
    act(() => exclBtn.click());
    expect(host.querySelector('button[aria-label="Exclude categories"]')).toBeNull();
    const addExclCatBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Add category exclusion"]')!;
    expect(addExclCatBtn).toBeTruthy();
    act(() => addExclCatBtn.click());

    const qaCatBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[aria-label="Exclude worksheet categories"] button'))
      .find((b) => b.textContent?.includes("QA"))!;
    act(() => qaCatBtn.click());

    // Selected excluded pill and rose exclusion chip appear immediately
    expect(host.querySelector('[aria-label="Excluded categories"]')?.textContent).toContain("QA");
    const exclChip = host.querySelector(".toolbar-filter-chip.is-exclusion");
    expect(exclChip?.textContent).toContain("Exclude Category: QA");

    // Escape closes only the inner Category popup, leaving Exclusions popover open and active Category card visible
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector('[aria-label="Exclude categories menu"]')).toBeNull();
    expect(host.querySelector('[role="dialog"][aria-label="Exclusions"]')).toBeTruthy();
    expect(host.querySelector('button[aria-label="Exclude categories"]')).toBeTruthy();

    // 2. Open Filters popover -> 1-click "+ Priority" auto-opens Priority dropdown -> Low present -> click Urgent
    const filtersBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.startsWith("Filters"))!;
    act(() => filtersBtn.click());
    expect(host.querySelector('button[aria-label="Filter by priority"]')).toBeNull();
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Add priority filter"]')!.click());
    const prioList = host.querySelector('[aria-label="Priorities list"]')!;
    expect(prioList).toBeTruthy();
    expect(prioList.textContent).toContain("Low");
    const urgentBtn = Array.from(prioList.querySelectorAll("button")).find((b) => b.textContent?.includes("Urgent"))!;
    act(() => urgentBtn.click());
    expect(host.querySelector('[aria-label="Selected priorities"]')?.textContent).toContain("Urgent");
    expect(host.textContent).toContain("Priority: Urgent");
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Filter by priority"]')!.click());

    // 3. Open Exclusions popover -> default mode is Hide; 1-click "+ Priority" -> add Urgent exclusion -> overlap warning appears
    act(() => exclBtn.click());
    expect(host.querySelector('[aria-label="Excluded tasks display mode"] button[aria-pressed="true"]')?.textContent).toContain("Hide");

    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Add priority exclusion"]')!.click());
    const exclPrioList = host.querySelector('[aria-label="Exclude priorities list"]')!;
    const exclUrgentBtn = Array.from(exclPrioList.querySelectorAll("button")).find((b) => b.textContent?.includes("Urgent"))!;
    act(() => exclUrgentBtn.click());
    const exclPrioTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="Exclude priorities"]')!;
    expect(exclPrioTrigger.classList.contains("has-conflict")).toBe(true);
    expect(host.querySelector(".toolbar-conflict-hint")?.textContent).toContain("Exclusions take priority");
    act(() => exclPrioTrigger.click());

    // Clear exclusions button wipes exclusion rules while leaving positive filters intact
    const clearExclBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Clear exclusions"))!;
    act(() => clearExclBtn.click());
    expect(host.querySelector(".toolbar-filter-chip.is-exclusion")).toBeNull();
    expect(host.textContent).toContain("Priority: Urgent");

    // 4. Custom field overlap conflict warning triggers via "+ More -> Custom Fields" in both Filters & Exclusions
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="More exclusions"]')!.click());
    const addExclCfBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[aria-label="More exclusion fields"] button'))
      .find((b) => b.textContent?.includes("Custom Fields"))!;
    act(() => addExclCfBtn.click());
    const cfSelectExcl = host.querySelector<HTMLSelectElement>('select[aria-label="Select custom field to exclude"]')!;
    expect(cfSelectExcl).toBeTruthy();
    const cfValTriggerExcl = host.querySelector<HTMLButtonElement>('button[aria-label="Exclude team values"]')!;
    act(() => cfValTriggerExcl.click());
    const qaValBtnExcl = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[aria-label="Exclude team values list"] button')
    ).find((b) => b.textContent?.includes("Platform"))!;
    act(() => qaValBtnExcl.click());
    act(() => cfValTriggerExcl.click());

    act(() => filtersBtn.click());
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="More filters"]')!.click());
    const addIncCfBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[aria-label="More filter fields"] button'))
      .find((b) => b.textContent?.includes("Custom Fields"))!;
    act(() => addIncCfBtn.click());
    const cfValTriggerInc = host.querySelector<HTMLButtonElement>('button[aria-label="Filter by team values"]')!;
    act(() => cfValTriggerInc.click());
    const qaValBtnInc = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[aria-label="Filter by team values list"] button')
    ).find((b) => b.textContent?.includes("Platform"))!;
    act(() => qaValBtnInc.click());
    expect(host.querySelector(".toolbar-conflict-hint")?.textContent).toContain("Exclusions take priority");
    expect(cfValTriggerInc.classList.contains("has-conflict")).toBe(true);
    act(() => cfValTriggerInc.click());

    // 5. Exclusions Specific Date & Overdue time presets
    act(() => exclBtn.click());
    const dateScopeGroup = host.querySelector('[aria-label="Exclude date presets"]')!;
    const dateBtn = Array.from(dateScopeGroup.querySelectorAll("button")).find((b) => b.textContent === "Date")!;
    act(() => dateBtn.click());
    expect(host.querySelector('input[aria-label="Exclude specific date"]')).toBeTruthy();
    const overdueBtn = Array.from(dateScopeGroup.querySelectorAll("button")).find((b) => b.textContent === "Overdue")!;
    act(() => overdueBtn.click());
    expect(host.textContent).toContain("Exclude Dates: Overdue");
  });

  it("keeps sort:assignee out of active filter badge counts and Clear all, and renders mobile Filter/Exclusions tabs", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const setSelectedPerson = vi.fn();

    act(() => {
      root!.render(
        <ViewToolbar
          isMobile
          activeView="summary"
          taskCount={2}
          dateFilter={{
            dateFilterMode: "all",
            setDateFilterMode: vi.fn(),
            dateFilterValue: "",
            setDateFilterValue: vi.fn(),
            dateFilterRangeStart: "",
            setDateFilterRangeStart: vi.fn(),
            dateFilterRangeEnd: "",
            setDateFilterRangeEnd: vi.fn(),
            dateFilterBehavior: "dim",
            setDateFilterBehavior: vi.fn(),
            completedFilterMode: "show",
            setCompletedFilterMode: vi.fn(),
            dateFilterActiveDate: null,
            dateFilterActiveSummary: null,
            isTaskMatchingDateFilter: () => true,
            summaryKpiTasks: []
          } as any}
          people={{
            effectivePeople: [],
            teams: [],
            selectedPersonFilter: "sort:assignee",
            setSelectedPersonFilter: setSelectedPerson
          } as any}
          exclusions={{
            exclusions: { categories: ["eng"], assignees: [], attributes: { statuses: [], priorities: [], flags: [], tags: [], phases: [], customFields: [] }, dateScope: { mode: "all", date: "", rangeStart: "", rangeEnd: "" } },
            exclusionBehavior: "hide",
            setExclusionBehavior: vi.fn(),
            isExclusionActive: true,
            activeExclusionCount: 1,
            setExclusions: vi.fn(),
            toggleExcludedCategory: vi.fn(),
            toggleExcludedAssignee: vi.fn(),
            toggleExcludedStatus: vi.fn(),
            toggleExcludedPriority: vi.fn(),
            toggleExcludedFlag: vi.fn(),
            toggleExcludedTag: vi.fn(),
            toggleExcludedPhase: vi.fn(),
            toggleExcludedCustomFieldValue: vi.fn(),
            toggleExcludedCustomFieldPresence: vi.fn(),
            removeExcludedCustomField: vi.fn(),
            setExcludedDateScope: vi.fn(),
            clearExcludedDateScope: vi.fn(),
            clearExclusions: vi.fn()
          }}
        />
      );
    });

    // Mobile Health & PM trigger highlights exclusion state & counts ONLY exclusion (not sort:assignee)
    const filterBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Filters"]')!;
    expect(filterBtn.classList.contains("is-exclusion-active")).toBe(true);
    expect(filterBtn.querySelector(".toolbar-badge-count")?.textContent).toBe("1");

    // Clicking Clear all clears exclusions WITHOUT resetting sort:assignee
    const clearAllBtn = host.querySelector<HTMLButtonElement>("button.toolbar-clear-all-btn")!;
    act(() => clearAllBtn.click());
    expect(setSelectedPerson).not.toHaveBeenCalled();

    // Opening mobile Filters exposes Include | Exclusions tablist
    act(() => filterBtn.click());
    const tablist = host.querySelector('[role="tablist"][aria-label="Filter mode"]')!;
    expect(tablist).toBeTruthy();
    const exclTab = Array.from(tablist.querySelectorAll("button")).find((b) => b.textContent?.includes("Exclusions"))!;
    act(() => exclTab.click());
    expect(host.querySelector('[aria-label="Excluded tasks display mode"]')).toBeTruthy();
  });

  it("handles Overdue filter parity, @username & team counts, bidirectional assignee/date overlap hints, dual category badges, and custom field overflow/search", () => {
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    const manyTags: Record<string, string>[] = [];
    for (let i = 1; i <= 20; i++) {
      manyTags.push({ env: `env-${i}` });
    }
    const richPlan = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        qa: { label: "QA", color: "#10B981" }
      },
      teams: [{ id: "platform", name: "Platform", color: "#6366F1" }],
      people: [{ id: "alice_id", name: "Alice Display", username: "alice", teamId: "platform" }],
      tasks: manyTags.map((fields, idx) => ({
        id: `t-${idx}`,
        label: `Task ${idx}`,
        category: idx % 2 === 0 ? "eng" : "qa",
        status: idx === 0 ? ("in-progress" as const) : ("not-started" as const),
        assignee: idx === 0 ? "@alice" : idx === 1 ? "Alice Display" : undefined,
        tags: idx === 0 ? ["api", "security"] : idx === 1 ? ["release"] : undefined,
        fields,
        start: "2020-01-01",
        end: "2020-01-05"
      }))
    };

    function ParityHarness() {
      const cat = useWorksheetCategoryFilter("parity-sheet", richPlan);
      const attr = useWorksheetAttributeFilter("parity-sheet", richPlan);
      const excl = useWorksheetExclusions(
        "parity-sheet",
        richPlan,
        [{ id: "alice_id", name: "Alice Display", username: "alice", teamId: "platform", initials: "AD", avatarColor: "#0EA5E9" }] as any,
        richPlan.teams,
        attr.attributeSummary
      );
      const [mode, setMode] = useState<"all" | "today" | "week" | "overdue" | "date" | "range">("overdue");
      const [personFilter, setPersonFilter] = useState("alice_id");
      return (
        <ViewToolbar
          activeView="gantt"
          taskCount={richPlan.tasks.length}
          tasks={richPlan.tasks}
          categoryFilter={cat}
          attributeFilter={attr}
          exclusions={excl}
          dateFilter={{
            dateFilterMode: mode,
            setDateFilterMode: setMode,
            dateFilterValue: "",
            setDateFilterValue: vi.fn(),
            dateFilterRangeStart: "",
            setDateFilterRangeStart: vi.fn(),
            dateFilterRangeEnd: "",
            setDateFilterRangeEnd: vi.fn(),
            dateFilterBehavior: "dim",
            setDateFilterBehavior: vi.fn(),
            completedFilterMode: "show",
            setCompletedFilterMode: vi.fn(),
            dateFilterActiveDate: null,
            dateFilterActiveSummary: null,
            isTaskMatchingDateFilter: () => true,
            matchingTasksCount: 5,
            summaryKpiTasks: []
          } as any}
          people={{
            effectivePeople: [{ id: "alice_id", name: "Alice Display", username: "alice", teamId: "platform", initials: "AD", avatarColor: "#0EA5E9" }],
            teams: richPlan.teams,
            selectedPersonFilter: personFilter,
            setSelectedPersonFilter: setPersonFilter
          } as any}
        />
      );
    }

    act(() => root!.render(<ParityHarness />));

    // Overdue positive filter chip renders count
    expect(host.textContent).toContain(`Overdue (5 of ${richPlan.tasks.length})`);

    // Filters popover: searchable Category & Tags pickers, accurate @username + team counts & Overdue
    const filtersBtn = Array.from(host!.querySelectorAll("button")).find((b) => b.textContent?.includes("Filters"))!;
    act(() => filtersBtn.click());
    expect(host!.querySelector("button.toolbar-category-btn")).toBeNull();

    const setReactInputValue = (el: HTMLInputElement, v: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    // 1-click "+ Category" inside Filters auto-opens searchable Category popup
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Add category filter"]')!.click());
    act(() => {
      Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="Worksheet categories"] button'))
        .find((b) => b.textContent?.includes("Engineering"))!
        .click();
    });
    const catPickerTrigger = host!.querySelector<HTMLButtonElement>('button[aria-label="Filter by category"]')!;
    expect(catPickerTrigger.textContent).toContain("Engineering");
    expect(host!.querySelector('[aria-label="Selected categories"]')?.textContent).toContain("Engineering");
    act(() => catPickerTrigger.click());

    // "+ More -> Tags" auto-opens searchable Tags picker (never creates, renders wrapping pills)
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="More filters"]')!.click());
    const addTagsBtn = Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="More filter fields"] button'))
      .find((b) => b.textContent?.includes("Tags"))!;
    act(() => addTagsBtn.click());
    const tagSearch = host!.querySelector<HTMLInputElement>('input[aria-label="Search tags"]')!;
    act(() => setReactInputValue(tagSearch, "zzz-no-tag"));
    expect(host!.querySelector(".toolbar-picker-empty")?.textContent).toContain("No matching tags");
    act(() => setReactInputValue(tagSearch, ""));
    const apiTagRow = Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="Tags list"] .toolbar-category-row')).find(
      (b) => b.textContent?.includes("#api")
    )!;
    const secTagRow = Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="Tags list"] .toolbar-category-row')).find(
      (b) => b.textContent?.includes("#security")
    )!;
    act(() => {
      apiTagRow.click();
      secTagRow.click();
    });
    expect(host!.querySelector('[aria-label="Selected tags"]')?.textContent).toContain("#api");
    expect(host!.querySelector('[aria-label="Selected tags"]')?.textContent).toContain("#security");
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Remove #api"]')!.click());
    expect(host!.querySelector('[aria-label="Selected tags"]')?.textContent).not.toContain("#api");
    expect(host!.querySelector('[aria-label="Selected tags"]')?.textContent).toContain("#security");
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Filter by tags"]')!.click());

    // 1-click "+ Status" & "+ More -> Traits & Flags" filter existing items cleanly and render wrapping pills
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Add status filter"]')!.click());
    const statusSearch = host!.querySelector<HTMLInputElement>('input[aria-label="Search statuses"]')!;
    act(() => setReactInputValue(statusSearch, "progress"));
    const inProgressOpt = Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="Statuses list"] button')).find(
      (b) => b.textContent?.includes("In Progress")
    )!;
    act(() => inProgressOpt.click());
    expect(host!.querySelector('[aria-label="Selected statuses"]')?.textContent).toContain("In Progress");
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Filter by status"]')!.click());

    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="More filters"]')!.click());
    const addFlagsBtn = Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="More filter fields"] button'))
      .find((b) => b.textContent?.includes("Traits & Flags"))!;
    act(() => addFlagsBtn.click());
    const milestoneFlagOpt = Array.from(
      host!.querySelectorAll<HTMLButtonElement>('[aria-label="Traits and flags list"] button')
    ).find((b) => b.textContent?.includes("Milestones"))!;
    act(() => milestoneFlagOpt.click());
    expect(host!.querySelector('[aria-label="Selected traits and flags"]')?.textContent).toContain("Milestones");
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="Filter by task traits and flags"]')!.click());

    // People filter card is auto-shown because personFilter="alice_id" is active
    const personSelect = host!.querySelector<HTMLSelectElement>('select[aria-label="Select assignee or team filter"]')!;
    const aliceOpt = Array.from(personSelect.options).find((o) => o.value === "alice_id")!;
    const platformOpt = Array.from(personSelect.options).find((o) => o.value === "team:platform")!;
    expect(aliceOpt.textContent).toContain("(2 tasks)");
    expect(platformOpt.textContent).toContain("(2 tasks)");

    // "+ More -> Custom Fields": searchable values picker (>18 values + empty search + click active rule tag to focus)
    act(() => host!.querySelector<HTMLButtonElement>('button[aria-label="More filters"]')!.click());
    const addCfBtn = Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="More filter fields"] button'))
      .find((b) => b.textContent?.includes("Custom Fields"))!;
    act(() => addCfBtn.click());
    const cfSelect = host!.querySelector<HTMLSelectElement>('select[aria-label="Select custom field to filter"]')!;
    act(() => {
      cfSelect.value = "env";
      cfSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const envValTrigger = host!.querySelector<HTMLButtonElement>('button[aria-label="Filter by env values"]')!;
    act(() => envValTrigger.click());
    const envList = host!.querySelector('[aria-label="Filter by env values list"]')!;
    expect(envList.textContent).toContain("env-20");

    // Pick env-20 so an active custom field rule tag renders, then click the tag's focus button
    const env20Btn = Array.from(envList.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("env-20")
    )!;
    act(() => env20Btn.click());
    const focusRuleBtn = host!.querySelector<HTMLButtonElement>(".toolbar-attr-cf-focus")!;
    expect(focusRuleBtn.textContent).toContain("env = env-20");
    act(() => focusRuleBtn.click());

    const valInput = host!.querySelector<HTMLInputElement>('input[aria-label="Search env values"]')!;
    act(() => setReactInputValue(valInput, "zzz-no-match"));
    expect(host!.querySelector(".toolbar-picker-empty")?.textContent).toContain("No matching values");
    act(() => envValTrigger.click());

    // Trigger team <-> member and date <-> date overlaps in Exclusions via 1-click "+ People" grouped picker
    const exclBtn = host!.querySelector<HTMLButtonElement>("button.toolbar-exclusions-btn")!;
    act(() => exclBtn.click());
    const exclDialog = host!.querySelector('[role="dialog"][aria-label="Exclusions"]')!;
    act(() => exclDialog.querySelector<HTMLButtonElement>('button[aria-label="Add people exclusion"]')!.click());
    const teamRow = Array.from(
      exclDialog.querySelectorAll<HTMLButtonElement>('[aria-label="Exclude people and teams list"] button')
    ).find((b) => b.textContent?.includes("Team: Platform"))!;
    act(() => teamRow.click());
    const exclPeopleTrigger = exclDialog.querySelector<HTMLButtonElement>('button[aria-label="Exclude people and teams"]')!;
    expect(exclPeopleTrigger.classList.contains("has-conflict")).toBe(true);
    expect(exclDialog.querySelector('[aria-label="Excluded people and teams"]')?.textContent).toContain("Team: Platform");
    act(() => exclPeopleTrigger.click());
    const overdueExclBtn = Array.from(exclDialog.querySelectorAll<HTMLButtonElement>('[aria-label="Exclude date presets"] button'))
      .find((b) => b.textContent === "Overdue")!;
    act(() => overdueExclBtn.click());
    expect(overdueExclBtn.classList.contains("has-conflict")).toBe(true);
    expect(exclDialog.textContent).toContain("Selected assignee/team is also in Filters");
    expect(exclDialog.textContent).toContain("Date scope overlaps active Filters");

    // Reopen Filters -> Assignee & Time Scope conflict hints are visible too, and Critical Path lives on the toolbar (not inside Filters)
    act(() => filtersBtn.click());
    const filterDialog = host!.querySelector('[role="dialog"][aria-label="Filter Settings"]')!;
    expect(filterDialog.textContent).toContain("Selected assignee/team is also excluded");
    expect(filterDialog.textContent).toContain("Date scope overlaps Exclusions");
    expect(filterDialog.querySelector('[aria-label="Toggle Critical Path"]')).toBeNull();
    expect(filterDialog.querySelector('[aria-label="Date presets"]')?.textContent).toContain("Date");

    const topCriticalBtn = host!.querySelector<HTMLButtonElement>('button.toolbar-critical-btn[aria-label="Toggle Critical Path"]');
    expect(topCriticalBtn).toBeNull(); // viewport was not passed in ParityHarness
  });
});
