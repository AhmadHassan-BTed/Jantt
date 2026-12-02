// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildAutoColorPlanContext, type AutoColorConfig, type JanttData } from "@jantt/core";
import { QuickCapture } from "../modals/QuickCapture";
import { AutoColorLegendBar } from "../common/AutoColorLegendBar";
import { KanbanView } from "./KanbanView";
import { TasksView } from "./TasksView";
import { ViewToolbar } from "../layout/ViewToolbar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const basePlan = (): JanttData => ({
  meta: { title: "UI Plan" },
  categories: {
    dev: { label: "Dev", color: "#3B82F6" }
  },
  tasks: [
    {
      id: "t1",
      label: "Custom Overdue",
      category: "dev",
      start: "2020-01-01",
      end: "2020-01-05",
      status: "blocked",
      color: "#FF5733"
    },
    {
      id: "t2",
      label: "Future Uncolored",
      category: "dev",
      start: "2099-01-01",
      end: "2099-01-05",
      status: "in-progress"
    }
  ]
});

function setReactInputValue(el: HTMLInputElement, val: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Task Custom Color & Worksheet Auto-Color UI", () => {
  it("QuickCapture lets user select a custom color swatch and passes it to onCreate", () => {
    const onCreate = vi.fn();
    const onClose = vi.fn();
    act(() => root.render(<QuickCapture milestone={false} defaultColor="#3B82F6" onClose={onClose} onCreate={onCreate} />));

    const titleInput = document.querySelector<HTMLInputElement>('form.quick-capture-form input[required]:not([type="date"])')!;
    act(() => setReactInputValue(titleInput, "Release Prep"));

    const roseSwatch = document.querySelector<HTMLButtonElement>('button.jantt-color-swatch[aria-label="Rose"]')!;
    act(() => roseSwatch.click());

    const submitBtn = document.querySelector<HTMLButtonElement>('form.quick-capture-form button[type="submit"]')!;
    act(() => submitBtn.click());

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      title: "Release Prep",
      milestone: false,
      color: "#F43F5E"
    });
  });

  it("supports bulk 'Set color' and non-destructive Auto-Color accent switching across TasksView and KanbanView", () => {
    const commit = vi.fn();
    const plan = basePlan();

    // 1. TasksView Manual -> Auto-Color -> Manual restoration
    const renderTasks = (autoColor?: AutoColorConfig) =>
      act(() =>
        root.render(
          <TasksView
            parsedData={plan}
            autoColor={autoColor}
            dateFilterMode="all"
            dateFilterBehavior="dim"
            isTaskMatchingDateFilter={() => true}
            tasksSearchQuery=""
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
            handleChartCommit={commit}
          />
        )
      );

    renderTasks({ strategy: "off", muteCompleted: true });
    const row1Manual = container.querySelector<HTMLElement>('.tasks-todo-row[aria-label="Custom Overdue"]')!;
    expect(row1Manual.style.borderLeftColor).toContain("255, 87, 51");

    renderTasks({ strategy: "time", muteCompleted: true });
    const row1Time = container.querySelector<HTMLElement>('.tasks-todo-row[aria-label="Custom Overdue"]')!;
    expect(row1Time.style.borderLeftColor).toContain("239, 68, 68"); // overdue #EF4444
    expect(plan.tasks[0].color).toBe("#FF5733"); // untouched

    renderTasks({ strategy: "off", muteCompleted: true });
    expect(container.querySelector<HTMLElement>('.tasks-todo-row[aria-label="Custom Overdue"]')!.style.borderLeftColor).toContain("255, 87, 51");

    // 2. Bulk Set color action via ChecklistActionDialog in TasksView
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Select tasks"], .checklist-selection-bar button')!.click());
    const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"][aria-label^="Select "]');
    act(() => checkboxes[1].click());
    const bulkSelect = container.querySelector<HTMLSelectElement>('select[aria-label="Bulk action"]')!;
    act(() => {
      bulkSelect.value = "color";
      bulkSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const tealSwatch = document.querySelector<HTMLButtonElement>('[role="dialog"] button.jantt-color-swatch[aria-label="Teal"]')!;
    act(() => tealSwatch.click());
    act(() => document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click());

    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0].tasks.find((t: any) => t.id === "t2")?.color).toBe("#14B8A6");

    // 3. KanbanView status lens vs manual restoration
    act(() =>
      root.render(
        <KanbanView
          parsedData={plan}
          autoColor={{ strategy: "status", muteCompleted: true }}
          kanbanSortRules={[]}
          setKanbanSortRules={vi.fn()}
          kanbanMultiSort={(t) => t}
          dateFilterMode="all"
          dateFilterBehavior="dim"
          isTaskMatchingDateFilter={() => true}
          effectivePeople={[]}
          teams={[]}
          openTaskDetailSidebar={vi.fn()}
          handleChartCommit={vi.fn()}
        />
      )
    );
    const card1 = container.querySelector<HTMLElement>('#kanban-col-blocked .kanban-card')!;
    expect(card1.style.borderLeftColor).toContain("244, 63, 94"); // blocked #F43F5E
  });

  it("ViewToolbar Chart Settings switches worksheet Auto-Color and AutoColorLegendBar turns it off", () => {
    const setAutoColorStrategy = vi.fn();
    const setAutoColorMuteCompleted = vi.fn();
    const plan = basePlan();
    const ctx = buildAutoColorPlanContext(plan, { strategy: "category", muteCompleted: true });

    const mockDateFilter: any = {
      dateFilterMode: "all",
      setDateFilterMode: vi.fn(),
      dateFilterValue: "",
      setDateFilterValue: vi.fn(),
      completedFilterMode: "show",
      setCompletedFilterMode: vi.fn(),
      dateFilterBehavior: "dim",
      setDateFilterBehavior: vi.fn(),
      totalActiveFiltersCount: 0,
      clearAllFilters: vi.fn()
    };
    const mockPeople: any = {
      selectedPersonFilter: "all",
      setSelectedPersonFilter: vi.fn(),
      setShowPeopleModal: vi.fn(),
      teamGroups: [],
      unassignedCount: 0,
      hasActivePersonFilter: false
    };
    const mockViewport: any = {
      currentScale: "day",
      currentDayWidth: 32,
      timeFormat: "12h",
      linkRouting: "orthogonal",
      rowHeightMode: "custom",
      rowHeight: 46,
      showCriticalPath: false,
      showBaselines: false,
      autoCascade: true,
      setTimeFormat: vi.fn(),
      setCurrentDayWidth: vi.fn(),
      setRowHeight: vi.fn(),
      setRowHeightMode: vi.fn(),
      setLinkRouting: vi.fn(),
      setAutoCascade: vi.fn(),
      setShowBaselines: vi.fn(),
      autoColor: { strategy: "category", muteCompleted: true, soonDays: 7 },
      setAutoColorStrategy,
      setAutoColorMuteCompleted
    };

    const onDismiss = vi.fn();
    const onTurnOff = vi.fn();

    act(() =>
      root.render(
        <div>
          <ViewToolbar
            activeView="tasks"
            taskCount={2}
            dateFilter={mockDateFilter}
            people={mockPeople}
            viewport={mockViewport}
          />
          <AutoColorLegendBar context={ctx} dismissed={false} onDismiss={onDismiss} onTurnOff={onTurnOff} />
        </div>
      )
    );

    // Settings trigger shows active indicator and opens worksheet Task Coloring buttons
    const settingsBtn = container.querySelector<HTMLButtonElement>('button[title*="Chart Settings"]')!;
    expect(settingsBtn.querySelector('[aria-label="Auto-Color active"]')).not.toBeNull();
    act(() => settingsBtn.click());

    const depsBtn = Array.from(container.querySelectorAll<HTMLButtonElement>(".toolbar-autocolor-grid button")).find(
      (b) => b.textContent === "Dependencies"
    )!;
    act(() => depsBtn.click());
    expect(setAutoColorStrategy).toHaveBeenCalledWith("dependency");

    const muteSwitch = container.querySelector<HTMLButtonElement>('button[aria-label="Keep Done tasks muted"]')!;
    act(() => muteSwitch.click());
    expect(setAutoColorMuteCompleted).toHaveBeenCalledWith(false);

    // Legend Turn off button
    const turnOffBtn = container.querySelector<HTMLButtonElement>(".jantt-autocolor-legend-off")!;
    act(() => turnOffBtn.click());
    expect(onTurnOff).toHaveBeenCalledTimes(1);
  });
});

