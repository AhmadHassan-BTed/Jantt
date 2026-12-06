// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi, onTestFinished } from "vitest";
import { buildAutoColorPlanContext, normalizeTaskExclusions, type JanttData, type Task } from "@jantt/core";
import { ViewRouter, type ViewRouterProps } from "./ViewRouter";
import { KanbanView } from "./KanbanView";
import { TasksView } from "./TasksView";
import { TimelineHeading } from "./TimelineHeading";
import { MoreTaskRows } from "./PhoneListPage";
import { MobileBottomNav } from "../layout/MobileBottomNav";
import { SearchableMultiSelectPicker } from "../layout/SearchableMultiSelectPicker";
import { AutoColorLegendBar } from "../common/AutoColorLegendBar";
import { CommandPalette } from "../common/CommandPalette";
import { buildPlanLists } from "../modals/PlanManagerModal";
import { VersionHistoryModal } from "../modals/VersionHistoryModal";
import type { ActiveView, SavedProject } from "../../types";
import type { UserRoomPointer } from "../../firebase/dtos/RoomDto";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * J15: a plan with `meta.hideCounts: true` shows view-only viewers (signed out, or a member with
 * the viewer role; the app passes both to the views as `isViewer`) no count of tasks. Editors and
 * owners, and every viewer of a plan without the switch, see counts.
 */
const plan = (meta: Record<string, unknown> = { hideCounts: true }): JanttData => ({
  meta: { title: "Board", ...meta },
  categories: { x: { label: "Stage", color: "#3B82F6" } },
  people: [{ id: "p1", name: "Ana" }],
  tasks: [
    { id: "A", label: "Alpha", category: "x", start: "2026-01-01", end: "2026-01-05", status: "not-started", assignee: "p1" },
    { id: "B", label: "Beta", category: "x", start: "2026-01-06", end: "2026-01-09", status: "not-started", assignee: "p1" },
    { id: "C", label: "Gamma", category: "x", start: "2026-01-06", end: "2026-01-09", status: "completed" }
  ]
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

interface Scenario {
  data: JanttData;
  isViewer: boolean;
  activeView?: ActiveView;
  isMobile?: boolean;
  /** A member's own local filter settings (an active date and person filter). */
  memberFilters?: boolean;
  setActiveView?: (view: ActiveView) => void;
  /** The app's decision (an engine-locked owner or editor is view only and keeps the counts). */
  hideCounts?: boolean;
  /** The sheet's category color key is on and the worksheet category filter is wired in. */
  categoryLens?: boolean;
  /** The critical path is on and every non-critical task is hidden (Gantt). */
  criticalOnly?: boolean;
  /** The worksheet excludes Ana's two tasks (hidden). */
  excludeAna?: boolean;
  /** Ana belongs to the team "Core". */
  team?: boolean;
  /** The task search box text. */
  searchQuery?: string;
}

const routerProps = ({
  data, isViewer, activeView = "kanban", isMobile = false, memberFilters = false, setActiveView = vi.fn(), hideCounts,
  categoryLens = false, criticalOnly = false, excludeAna = false, team = false, searchQuery = ""
}: Scenario): ViewRouterProps => {
  const liveTasks = data.tasks.filter((t) => !t._deleted);
  const dateFilter = {
    dateFilterMode: memberFilters ? "week" : "all",
    dateFilterBehavior: "dim",
    completedFilterMode: "show",
    dateFilterActiveSummary: memberFilters ? { label: "This Week • Ana", countText: "2 of 3 tasks active" } : null,
    matchingTasksCount: memberFilters ? 2 : liveTasks.length,
    excludedTasksCount: excludeAna ? 2 : 0,
    dateFilterRangeStart: "",
    dateFilterRangeEnd: "",
    dateFilterValue: "",
    dateFilterActiveDate: null,
    summaryKpiTasks: liveTasks,
    isTaskMatchingDateFilter: () => true,
    setDateFilterMode: vi.fn(),
    setDateFilterBehavior: vi.fn(),
    setCompletedFilterMode: vi.fn(),
    setDateFilterRangeStart: vi.fn(),
    setDateFilterRangeEnd: vi.fn(),
    setDateFilterValue: vi.fn()
  };
  const viewport = {
    activeTheme: { id: "dark", label: "Dark", mode: "dark", vars: {}, className: "" },
    currentScale: "day",
    currentDayWidth: 36,
    timeFormat: "12h",
    linkRouting: "orthogonal",
    rowHeight: 40,
    rowHeightMode: "custom",
    showCriticalPath: criticalOnly,
    hideNonCriticalTasks: criticalOnly,
    showBaselines: false,
    autoCascade: true,
    setCurrentScale: vi.fn(),
    setCurrentDayWidth: vi.fn(),
    setTimeFormat: vi.fn(),
    setLinkRouting: vi.fn(),
    setRowHeight: vi.fn(),
    setRowHeightMode: vi.fn(),
    setShowCriticalPath: vi.fn(),
    setHideNonCriticalTasks: vi.fn(),
    setShowBaselines: vi.fn(),
    setAutoCascade: vi.fn(),
    ...(categoryLens ? { autoColor: { strategy: "category", muteCompleted: true }, setAutoColorStrategy: vi.fn() } : {})
  };
  const categoryFilter = {
    selectedCategories: [],
    setSelectedCategories: vi.fn(),
    toggleCategoryFilter: vi.fn(),
    clearCategoryFilter: vi.fn(),
    selectedCategoryFilter: "all",
    setSelectedCategoryFilter: vi.fn(),
    categoryOptions: [{ key: "x", label: "Stage", color: "#3B82F6", defined: true, count: liveTasks.length }],
    uncategorizedCount: 0,
    isCategoryFiltering: false,
    activeCategoryMeta: null,
    activeCategoriesMeta: []
  };
  const exclusions = {
    exclusions: normalizeTaskExclusions({ assignees: ["p1"] }),
    exclusionBehavior: "hide",
    setExclusionBehavior: vi.fn(),
    isExclusionActive: true,
    activeExclusionCount: 1,
    setExclusions: vi.fn(),
    toggleExcludedCategory: vi.fn(),
    toggleExcludedAssignee: vi.fn(),
    clearExclusions: vi.fn(),
    clearExcludedDateScope: vi.fn()
  };
  const people = {
    effectivePeople: [{ id: "p1", name: "Ana", initials: "A", ...(team ? { teamId: "t1" } : {}) }],
    teams: team ? [{ id: "t1", name: "Core" }] : [],
    selectedPersonFilter: memberFilters ? "p1" : "all",
    setSelectedPersonFilter: vi.fn()
  };
  const tasks = {
    handleAddNewTask: vi.fn(),
    tasksSearchQuery: searchQuery,
    setTasksSearchQuery: vi.fn(),
    tasksViewMode: "todo",
    setTasksViewMode: vi.fn(),
    kanbanSortRules: [{ field: "start", direction: "asc" }],
    setKanbanSortRules: vi.fn(),
    kanbanMultiSort: (list: Task[]) => list,
    summarySortConfig: { key: "start", direction: "asc" },
    setSummarySortConfig: vi.fn(),
    handleSummarySort: vi.fn(),
    sortedSummaryTasks: liveTasks
  };
  return {
    activeView,
    setActiveView,
    parsedData: data,
    // No Gantt engine in these tests: the timeline itself has no task counts (its core toolbar is
    // covered by packages/core/tests/hide-counts.test.ts).
    ganttDisplayData: null,
    handleGanttCommit: vi.fn(),
    viewport: viewport as unknown as ViewRouterProps["viewport"],
    dateFilter: dateFilter as unknown as ViewRouterProps["dateFilter"],
    categoryFilter: categoryLens ? (categoryFilter as unknown as ViewRouterProps["categoryFilter"]) : undefined,
    exclusions: excludeAna ? (exclusions as unknown as ViewRouterProps["exclusions"]) : undefined,
    tasks: tasks as unknown as ViewRouterProps["tasks"],
    people: people as unknown as ViewRouterProps["people"],
    taskDetail: { openTaskDetailSidebar: vi.fn() } as unknown as ViewRouterProps["taskDetail"],
    editor: { handleDownloadJson: vi.fn(), handleExportCsv: vi.fn() } as unknown as ViewRouterProps["editor"],
    autoSave: { setShowAutoSaveModal: vi.fn() } as unknown as ViewRouterProps["autoSave"],
    project: { activeProjectId: "p", fileInputRef: { current: null }, handleCreateLocalCopyFromData: vi.fn() } as unknown as ViewRouterProps["project"],
    isMobile,
    isViewer,
    hideCounts,
    onPromptFork: vi.fn()
  };
};

/** Renders the router and waits until the lazily loaded view shows `ready`. */
const renderRouter = async (scenario: Scenario, ready: string) => {
  await act(async () => {
    root.render(<ViewRouter {...routerProps(scenario)} />);
  });
  await act(async () => {
    await vi.waitFor(() => {
      if (container.querySelector('[role="alert"]')) return;
      if (!container.querySelector(ready)) throw new Error(`waiting for ${ready}`);
    }, { timeout: 20000 });
  });
  // A view that failed to render shows the boundary's alert instead: fail with its text.
  expect(container.querySelector('[role="alert"]')?.textContent ?? null).toBeNull();
};

const texts = (selector: string) => Array.from(container.querySelectorAll(selector)).map((el) => el.textContent ?? "");
const viewTabs = () => texts(".view-nav-tabs button");
const openFilters = () => {
  const trigger = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.includes("Filters"));
  expect(trigger).toBeTruthy();
  act(() => trigger!.click());
};
/** The Filters panel offers the people rule as a quick add until a person filter is active. */
const showPeopleRule = () => {
  const add = container.querySelector<HTMLButtonElement>('button[aria-label="Add people filter"]');
  if (add) act(() => add.click());
};
const assigneeOptions = () => texts('select[aria-label="Select assignee or team filter"] option');
const searchPlaceholder = () => container.querySelector<HTMLInputElement>(".toolbar-search-input")?.placeholder;

describe("hideCounts: view-only viewers see no task count", () => {
  it("signed-out viewer: Kanban headers, filter list and search show no number; no Health view", async () => {
    await renderRouter({ data: plan(), isViewer: true }, ".kanban-column");

    // Kanban column headers carry no totals (desktop header and the phone tab strip).
    expect(container.querySelectorAll(".kanban-col-count").length).toBe(0);
    expect(container.querySelectorAll(".mobile-kanban-tab-count").length).toBe(0);
    for (const header of texts(".kanban-col-header")) expect(header).not.toMatch(/\d/);
    for (const tab of texts(".mobile-kanban-tab")) expect(tab).not.toMatch(/\d/);
    expect(container.querySelector(".kanban-column")?.getAttribute("aria-label")).not.toMatch(/\d/);

    // The summary view (task totals, schedule-health card) is not offered.
    expect(viewTabs().some((t) => t.includes("Health"))).toBe(false);
    expect(viewTabs().some((t) => t.includes("Kanban"))).toBe(true);

    // Toolbar: no task total in the search box; the assignee filter list has no per-person counts.
    expect(searchPlaceholder()).toBe("Search tasks...");
    openFilters();
    showPeopleRule();
    expect(assigneeOptions().some((o) => o.startsWith("Ana"))).toBe(true);
    expect(assigneeOptions()).toContain("Unassigned");
    for (const option of assigneeOptions()) expect(option).not.toMatch(/\d/);
  });

  it("member viewer with own filters: no counts in the filter chip, headers or tabs; summary request opens the timeline", async () => {
    const setActiveView = vi.fn();
    await renderRouter({ data: plan(), isViewer: true, memberFilters: true }, ".kanban-column");
    expect(container.querySelectorAll(".kanban-col-count").length).toBe(0);
    for (const header of texts(".kanban-col-header")) expect(header).not.toMatch(/\d/);
    const chips = texts(".toolbar-filter-chip");
    expect(chips.some((c) => c.includes("This Week"))).toBe(true);
    for (const chip of chips) expect(chip).not.toMatch(/tasks active|\d+ of \d+/);
    openFilters();
    expect(assigneeOptions().some((o) => o.startsWith("Ana"))).toBe(true);
    for (const option of assigneeOptions()) expect(option).not.toMatch(/\d/);
    // Close the panel again: its Time Scope offers an "Overdue" scope, a word the dashboard also shows.
    openFilters();

    // Asking for the summary view (saved view, link, shortcut "5") does not show it. The
    // dashboard chunk is loaded first, so a regression would render it within the wait below.
    await import("./BudgetKpiView");
    await act(async () => {
      root.render(<ViewRouter {...routerProps({ data: plan(), isViewer: true, memberFilters: true, activeView: "summary", setActiveView })} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(setActiveView).toHaveBeenCalledWith("gantt");
    expect(container.textContent).not.toMatch(/All Tasks \(|Total Tasks in Plan|Overdue|Issues Detected|Project Health/);
    expect(container.querySelector(".summary-view-container, .summary-breakdown-card")).toBeNull();
  });

  it("phone viewer: no Kanban tab counts and no done/total heading on the timeline", async () => {
    await renderRouter({ data: plan(), isViewer: true, isMobile: true }, ".kanban-column");
    expect(container.querySelectorAll(".mobile-kanban-tab-count").length).toBe(0);
    for (const tab of texts(".mobile-kanban-tab")) expect(tab).not.toMatch(/\d/);

    await act(async () => {
      root.render(<ViewRouter {...routerProps({ data: plan(), isViewer: true, isMobile: true, activeView: "gantt" })} />);
    });
    const heading = container.querySelector(".phone-timeline-heading");
    expect(heading).not.toBeNull();
    expect(heading!.querySelector("button")).toBeNull();
    expect(heading!.textContent).not.toMatch(/complete/);
  });

  it("Tasks view: no totals in the header or the empty state, no leveling panel", async () => {
    await renderRouter({ data: plan(), isViewer: true, activeView: "tasks" }, ".tasks-view-container");
    expect(container.querySelector(".tasks-view-subtitle")).toBeNull();
    expect(container.textContent).not.toMatch(/Resource leveling/);
  });
});

describe("hideCounts: editors and plans without the switch keep their counts", () => {
  it("an editor of the same plan sees Kanban totals, the Health view and per-person counts", async () => {
    await renderRouter({ data: plan(), isViewer: false }, ".kanban-column");
    const totals = texts(".kanban-col-count");
    expect(totals.length).toBe(11);
    expect(totals[0]).toMatch(/^2/);
    expect(texts(".mobile-kanban-tab-count")[0]).toBe("2");
    expect(viewTabs().some((t) => t.includes("Health"))).toBe(true);
    expect(searchPlaceholder()).toBe("Search 3 tasks...");
    openFilters();
    showPeopleRule();
    expect(assigneeOptions()).toContain("Ana (2 tasks)");
  });

  it("an owner or editor of an engine-owned room (view only) still sees Kanban totals and the Health view", async () => {
    await renderRouter({ data: plan(), isViewer: true, hideCounts: false }, ".kanban-column");
    const totals = texts(".kanban-col-count");
    expect(totals.length).toBe(11);
    expect(totals[0]).toMatch(/^2/);
    expect(viewTabs().some((t) => t.includes("Health"))).toBe(true);
    expect(searchPlaceholder()).toBe("Search 3 tasks...");
  });

  it("an editor is offered the summary view with its totals", { timeout: 30000 }, async () => {
    const setActiveView = vi.fn();
    // The dashboard is a heavy lazy chunk: load it before rendering so the wait below is short.
    await import("./BudgetKpiView");
    await renderRouter({ data: plan(), isViewer: false, activeView: "summary", setActiveView }, ".summary-view-container");
    expect(setActiveView).not.toHaveBeenCalledWith("gantt");
    expect(container.textContent).toMatch(/All Tasks \(3\)/);
    expect(container.textContent).toMatch(/1 of 3 tasks completed/);
  });

  it("a viewer of a plan without the key sees today's counts", async () => {
    await renderRouter({ data: plan({}), isViewer: true }, ".kanban-column");
    expect(texts(".kanban-col-count").length).toBe(11);
    expect(texts(".mobile-kanban-tab-count")[0]).toBe("2");
    expect(viewTabs().some((t) => t.includes("Health"))).toBe(true);
    expect(searchPlaceholder()).toBe("Search 3 tasks...");
    openFilters();
    showPeopleRule();
    expect(assigneeOptions()).toContain("Ana (2 tasks)");
  });

  it("hideCounts: false behaves like no key", async () => {
    await renderRouter({ data: plan({ hideCounts: false }), isViewer: true }, ".kanban-column");
    expect(texts(".kanban-col-count").length).toBe(11);
    expect(viewTabs().some((t) => t.includes("Health"))).toBe(true);
  });
});

describe("hideCounts: building blocks", () => {
  const kanban = (hideCounts: boolean) => (
    <KanbanView
      parsedData={plan()}
      kanbanSortRules={[]}
      setKanbanSortRules={vi.fn()}
      kanbanMultiSort={(list: Task[]) => list}
      dateFilterMode="all"
      dateFilterBehavior="dim"
      isTaskMatchingDateFilter={() => true}
      effectivePeople={[]}
      teams={[]}
      openTaskDetailSidebar={vi.fn()}
      handleChartCommit={vi.fn()}
      isViewer
      hideCounts={hideCounts}
    />
  );

  it("KanbanView renders totals only without hideCounts", () => {
    act(() => root.render(kanban(true)));
    expect(container.querySelectorAll(".kanban-col-count, .mobile-kanban-tab-count").length).toBe(0);
    act(() => root.render(kanban(false)));
    expect(container.querySelectorAll(".kanban-col-count").length).toBe(11);
  });

  it("phone paging says 'Show more tasks' without 'N of M'", () => {
    act(() => root.render(<MoreTaskRows count={100} limit={48} onMore={vi.fn()} hideCount />));
    expect(container.textContent).toBe("Show more tasks");
    act(() => root.render(<MoreTaskRows count={100} limit={48} onMore={vi.fn()} />));
    expect(container.textContent).toContain("(48 of 100)");
  });

  it("TasksView empty state names no total", () => {
    act(() => root.render(
      <TasksView
        parsedData={plan()}
        dateFilterMode="all"
        dateFilterBehavior="dim"
        isTaskMatchingDateFilter={() => true}
        tasksSearchQuery="zzz-no-match"
        setTasksSearchQuery={vi.fn()}
        tasksViewMode="todo"
        setTasksViewMode={vi.fn()}
        selectedPersonFilter="all"
        setSelectedPersonFilter={vi.fn()}
        teams={[]}
        effectivePeople={[]}
        handleAddNewTask={vi.fn()}
        setDateFilterMode={vi.fn()}
        openTaskDetailSidebar={vi.fn()}
        handleChartCommit={vi.fn()}
        isViewer
        hideCounts
      />
    ));
    expect(container.textContent).toContain("No matching tasks");
    expect(container.textContent).not.toMatch(/None of the \d/);
    expect(container.querySelector(".tasks-mobile-stats, .tasks-view-subtitle")).toBeNull();
  });

  it("TimelineHeading shows done/total only without hideCounts", () => {
    act(() => root.render(<TimelineHeading data={plan()} onHealth={vi.fn()} hideCounts />));
    expect(container.textContent).not.toMatch(/\d+ \/ \d+/);
    act(() => root.render(<TimelineHeading data={plan()} onHealth={vi.fn()} />));
    expect(container.textContent).toMatch(/1 \/ 3/);
  });

  it("MobileBottomNav leaves out the Health tab when asked", () => {
    act(() => root.render(<MobileBottomNav activeView="kanban" setActiveView={vi.fn()} hideSummaryView />));
    expect(texts(".mobile-nav-tab-btn").some((t) => t.includes("Health"))).toBe(false);
    act(() => root.render(<MobileBottomNav activeView="kanban" setActiveView={vi.fn()} />));
    expect(texts(".mobile-nav-tab-btn").some((t) => t.includes("Health"))).toBe(true);
  });

  it("CommandPalette leaves out the Health view when asked", () => {
    // jsdom has no scrollIntoView; the palette scrolls its active row into view.
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn();
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original;
    });
    const palette = (hideSummaryView: boolean) => (
      <CommandPalette
        isOpen
        onClose={vi.fn()}
        parsedData={plan()}
        activeView="kanban"
        setActiveView={vi.fn()}
        selectedThemeId="dark"
        setSelectedThemeId={vi.fn()}
        showCriticalPath={false}
        onToggleCriticalPath={vi.fn()}
        showBaselines={false}
        onToggleBaselines={vi.fn()}
        hideSummaryView={hideSummaryView}
      />
    );
    act(() => root.render(palette(true)));
    expect(document.body.textContent).not.toContain("Health & EVM Analytics");
    expect(document.body.textContent).toContain("Kanban Board");
    act(() => root.render(palette(false)));
    expect(document.body.textContent).toContain("Health & EVM Analytics");
  });
});

describe("hideCounts: color key and filter pickers", () => {
  // The category key has two entries: Stage (its two open tasks) and the muted completed task.
  const legendCounts = () => texts(".jantt-autocolor-legend-count");
  const legendTitles = () =>
    Array.from(container.querySelectorAll(".jantt-autocolor-legend-item")).map((el) => el.getAttribute("title") ?? "");
  /** Opens the Filters panel and adds the category rule, whose picker opens by itself. */
  const openCategoryPicker = () => {
    openFilters();
    const add = container.querySelector<HTMLButtonElement>('button[aria-label="Add category filter"]');
    expect(add).toBeTruthy();
    act(() => add!.click());
    expect(container.querySelector(".toolbar-picker-popup")).not.toBeNull();
  };
  const pickerCounts = () => texts(".toolbar-picker-popup .toolbar-category-row-count");

  it("a viewer of a plan that hides counts sees the color key and the category picker without counts", async () => {
    await renderRouter({ data: plan(), isViewer: true, categoryLens: true }, ".jantt-autocolor-legend");
    expect(texts(".jantt-autocolor-legend-label")).toContain("Stage");
    expect(legendCounts()).toEqual([]);
    for (const title of legendTitles()) expect(title).not.toMatch(/\d/);

    openCategoryPicker();
    expect(texts(".toolbar-picker-popup .toolbar-category-row-label")).toEqual(["All Categories", "Stage"]);
    expect(pickerCounts()).toEqual([]);
  });

  it("an editor sees the color key and category picker counts", async () => {
    await renderRouter({ data: plan(), isViewer: false, categoryLens: true }, ".jantt-autocolor-legend");
    expect(legendCounts()).toEqual(["2", "1"]);
    expect(legendTitles()[0]).toBe("Filter by Stage (2)");
    openCategoryPicker();
    expect(pickerCounts()).toEqual(["3", "3"]);
  });

  it("an owner or editor of an engine-owned room (view only) keeps the color key and picker counts", async () => {
    await renderRouter({ data: plan(), isViewer: true, hideCounts: false, categoryLens: true }, ".jantt-autocolor-legend");
    expect(legendCounts()).toEqual(["2", "1"]);
    openCategoryPicker();
    expect(pickerCounts()).toEqual(["3", "3"]);
  });

  it("a viewer of a plan with hideCounts: false sees the counts", async () => {
    await renderRouter({ data: plan({ hideCounts: false }), isViewer: true, categoryLens: true }, ".jantt-autocolor-legend");
    expect(legendCounts()).toEqual(["2", "1"]);
    openCategoryPicker();
    expect(pickerCounts()).toEqual(["3", "3"]);
  });

  it("AutoColorLegendBar renders per-entry counts only without hideCounts", () => {
    const context = buildAutoColorPlanContext(plan(), { strategy: "category", muteCompleted: true });
    const bar = (hideCounts: boolean, onToggleCategory?: (key: string) => void) => (
      <AutoColorLegendBar context={context} dismissed={false} onDismiss={vi.fn()} onTurnOff={vi.fn()}
        onToggleCategory={onToggleCategory} hideCounts={hideCounts} />
    );
    for (const onToggleCategory of [undefined, vi.fn()]) {
      act(() => root.render(bar(true, onToggleCategory)));
      expect(texts(".jantt-autocolor-legend-label")).toContain("Stage");
      expect(legendCounts()).toEqual([]);
      for (const title of legendTitles()) expect(title).not.toMatch(/\d/);
      act(() => root.render(bar(false, onToggleCategory)));
      expect(legendCounts()).toEqual(["2", "1"]);
      expect(legendTitles()[0]).toMatch(/Stage \(2\)/);
    }
  });

  it("SearchableMultiSelectPicker renders row, reset-row and pill counts only without hideCounts", () => {
    const picker = (hideCounts: boolean) => (
      <SearchableMultiSelectPicker
        mode="include"
        options={[{ key: "x", label: "Stage", count: 3 }, { key: "y", label: "Review", count: 1 }]}
        selectedKeys={["x"]}
        onToggleKey={vi.fn()}
        placeholder="All Categories"
        pluralLabel="Categories"
        searchPlaceholder="Search categories..."
        resetRowLabel="All Categories"
        resetRowCount={4}
        triggerAriaLabel="Filter by category"
        searchAriaLabel="Search categories"
        listAriaLabel="Worksheet categories"
        selectedPillsAriaLabel="Selected categories"
        defaultOpen
        hideCounts={hideCounts}
      />
    );
    act(() => root.render(picker(true)));
    expect(texts(".toolbar-category-row-label")).toEqual(["All Categories", "Stage", "Review"]);
    expect(texts(".toolbar-category-row-count, .toolbar-category-pill-count")).toEqual([]);
    expect(texts(".toolbar-category-pill")).toEqual(["Stage"]);
    act(() => root.render(picker(false)));
    expect(texts(".toolbar-category-row-count")).toEqual(["4", "3", "1"]);
    expect(texts(".toolbar-category-pill-count")).toEqual(["3"]);
  });
});

describe("hideCounts: critical path, exclusions, teams and the empty board", () => {
  /** The cases that keep every count: an editor, an engine-locked owner or editor, a plan with the switch off. */
  const keepsCounts: Array<[string, Pick<Scenario, "data" | "isViewer" | "hideCounts">]> = [
    ["an editor", { data: plan(), isViewer: false }],
    ["an owner or editor of an engine-owned room (view only)", { data: plan(), isViewer: true, hideCounts: false }],
    ["a viewer of a plan with hideCounts: false", { data: plan({ hideCounts: false }), isViewer: true }]
  ];
  const click = (selector: string) => {
    const button = container.querySelector<HTMLButtonElement>(selector);
    expect(button).toBeTruthy();
    act(() => button!.click());
  };
  const criticalButton = () => container.querySelector<HTMLButtonElement>(".toolbar-critical-btn");
  const openCriticalOptions = () => {
    click('button[aria-label="Critical Path options"]');
    expect(container.querySelector(".toolbar-critical-popover")).not.toBeNull();
  };
  const criticalCaption = () => container.querySelector(".toolbar-critical-popover .toolbar-autocolor-caption")?.textContent;
  const exclusionSummary = () => container.querySelector(".toolbar-exclusion-summary-bar")?.textContent;

  it("critical path: a viewer of a plan that hides counts sees no count on the button, in its options or caption", async () => {
    await renderRouter({ data: plan(), isViewer: true, activeView: "gantt", criticalOnly: true }, ".toolbar-critical-btn");
    expect(texts(".toolbar-critical-count")).toEqual([]);
    expect(criticalButton()!.title).not.toMatch(/\d+ tasks?\)/);
    openCriticalOptions();
    expect(texts(".toolbar-critical-count")).toEqual([]);
    expect(criticalCaption()).toBe("Showing only the critical tasks determining project finish date.");
  });

  it.each(keepsCounts)("critical path: %s sees the count on the button, in its options and caption", async (_who, scenario) => {
    await renderRouter({ ...scenario, activeView: "gantt", criticalOnly: true }, ".toolbar-critical-btn");
    const [count] = texts(".toolbar-critical-btn .toolbar-critical-count");
    expect(Number(count)).toBeGreaterThan(0);
    expect(criticalButton()!.title).toContain(`(${count} task`);
    openCriticalOptions();
    expect(texts(".toolbar-critical-popover .toolbar-critical-count")).toEqual([count]);
    expect(criticalCaption()).toMatch(new RegExp(`^Showing only the ${count} critical tasks? `));
  });

  it("exclusions: a viewer of a plan that hides counts reads 'Hiding excluded tasks' with no per-person count", async () => {
    await renderRouter({ data: plan(), isViewer: true, activeView: "gantt", excludeAna: true }, ".toolbar-exclusions-btn");
    click(".toolbar-exclusions-btn");
    expect(exclusionSummary()).toBe("Hiding excluded tasks");
    expect(texts(".toolbar-exclusions-card .toolbar-category-pill")).toEqual(["Ana"]);
    expect(texts(".toolbar-exclusions-card .toolbar-category-pill-count")).toEqual([]);
  });

  it.each(keepsCounts)("exclusions: %s reads 'Hiding N of M tasks' and the per-person count", async (_who, scenario) => {
    await renderRouter({ ...scenario, activeView: "gantt", excludeAna: true }, ".toolbar-exclusions-btn");
    click(".toolbar-exclusions-btn");
    expect(exclusionSummary()).toBe("Hiding 2 of 3 tasks");
    expect(texts(".toolbar-exclusions-card .toolbar-category-pill-count")).toEqual(["2"]);
  });

  it("teams: a viewer of a plan that hides counts sees team options without counts", async () => {
    await renderRouter({ data: plan(), isViewer: true, team: true }, ".kanban-column");
    openFilters();
    showPeopleRule();
    expect(assigneeOptions()).toContain("Team: Core");
    for (const option of assigneeOptions()) expect(option).not.toMatch(/\d/);
  });

  it.each(keepsCounts)("teams: %s sees each team's task count", async (_who, scenario) => {
    await renderRouter({ ...scenario, team: true }, ".kanban-column");
    openFilters();
    showPeopleRule();
    expect(assigneeOptions()).toContain("Team: Core (2 tasks)");
  });

  it("empty board: a viewer of a plan that hides counts is told no task matches, without the total", async () => {
    await renderRouter({ data: plan(), isViewer: true, searchQuery: "zzz-no-match" }, ".chart-empty-filter-overlay");
    const overlay = container.querySelector(".chart-empty-filter-overlay")!.textContent;
    expect(overlay).toContain("No task matches the active filters, exclusions, or search.");
    expect(overlay).not.toMatch(/\d/);
  });

  it.each(keepsCounts)("empty board: %s is told how many tasks none of match", async (_who, scenario) => {
    await renderRouter({ ...scenario, searchQuery: "zzz-no-match" }, ".chart-empty-filter-overlay");
    expect(container.querySelector(".chart-empty-filter-overlay")!.textContent).toContain(
      "None of the 3 tasks match the active filters, exclusions, or search."
    );
  });
});

describe("hideCounts: dialogs", () => {
  const pointer = (over: Partial<UserRoomPointer>): UserRoomPointer => ({
    roomId: "r1", title: "Board", ownerUid: "o", ownerUsername: "owner", role: "viewer",
    updatedAt: "2026-12-01T00:00:00Z", createdAt: "2026-12-01T00:00:00Z", taskCount: 3, ...over
  });
  const cached = (over: Partial<SavedProject>): SavedProject => ({
    id: "room-r1", name: "Board", updatedAt: "2026-12-01T00:00:00Z", data: plan(), source: "room", roomId: "r1", ...over
  });

  it("plan manager: a viewer's room card hides its task count; an editor's and owner's do not", () => {
    const asViewer = buildPlanLists({
      customProjects: [cached({ role: "viewer" }), cached({ id: "room-r9", roomId: "r9", role: "viewer" })],
      ownedRooms: [],
      sharedRooms: [pointer({ role: "viewer" })],
      activeProjectId: "room-r1",
      isLoggedIn: true
    });
    // Member viewer (pointer) and a link-opened copy (signed in or not) both hide it.
    expect(asViewer.shared.map((item) => item.hideTaskCount)).toEqual([true, true]);
    const signedOut = buildPlanLists({
      customProjects: [cached({ role: "collaborator" })], ownedRooms: [], sharedRooms: [], activeProjectId: "room-r1", isLoggedIn: false
    });
    expect(signedOut.shared[0].hideTaskCount).toBe(true);

    const asEditor = buildPlanLists({
      customProjects: [cached({ role: "collaborator" })], ownedRooms: [], sharedRooms: [pointer({ role: "editor" })], activeProjectId: "room-r1", isLoggedIn: true
    });
    expect(asEditor.shared[0].hideTaskCount).toBe(false);
    const asOwner = buildPlanLists({
      customProjects: [cached({ role: "collaborator" })], ownedRooms: [pointer({ role: "owner" })], sharedRooms: [], activeProjectId: "room-r1", isLoggedIn: true
    });
    expect(asOwner.cloud[0].hideTaskCount).toBeFalsy();
    const withoutKey = buildPlanLists({
      customProjects: [cached({ role: "viewer", data: plan({}) })], ownedRooms: [], sharedRooms: [pointer({ role: "viewer" })], activeProjectId: "room-r1", isLoggedIn: true
    });
    expect(withoutKey.shared[0].hideTaskCount).toBe(false);
  });

  it("plan manager: an engine-locked owner's or editor's room copy keeps its task count, as in the views", () => {
    // Its role is "viewer" (the engine lock makes the room view only), yet it keeps an editor's counts.
    const lists = (isLoggedIn: boolean) => buildPlanLists({
      customProjects: [cached({ role: "viewer", engineLocked: true })], ownedRooms: [], sharedRooms: [], activeProjectId: "room-r1", isLoggedIn
    });
    expect(lists(true).shared[0].hideTaskCount).toBe(false);
    // Signed out, the copy is view-only for everyone (the views decide the same).
    expect(lists(false).shared[0].hideTaskCount).toBe(true);
  });

  it("version history: restore points show no task count when hidden", () => {
    const snapshots = [{ id: "s1", timestamp: "2026-12-01T00:00:00Z", reason: "Manual", taskCount: 3, contentHash: "abcdef0123", data: plan() }];
    const modal = (hideTaskCounts: boolean) => (
      <VersionHistoryModal showModal setShowModal={vi.fn()} snapshots={snapshots as never} currentProjectName="Board"
        onRestoreSnapshot={vi.fn()} onClearHistory={vi.fn()} hideTaskCounts={hideTaskCounts} />
    );
    act(() => root.render(modal(true)));
    expect(document.body.textContent).not.toMatch(/\d+ tasks?\b/);
    act(() => root.render(modal(false)));
    expect(document.body.textContent).toMatch(/3 tasks/);
  });
});
