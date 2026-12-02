// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { JanttData, Task } from "@jantt/core";
import { KanbanView } from "./KanbanView";
import { TasksView } from "./TasksView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plan = (): JanttData => ({
  meta: { title: "Plan" },
  tasks: [
    { id: "A", label: "Alpha", category: "x", start: "2026-01-01", end: "2026-01-05", status: "not-started" },
    { id: "B", label: "Beta", category: "x", start: "2026-01-06", end: "2026-01-09", status: "blocked", dependsOn: ["A:SS+2d", "C"] },
    { id: "C", label: "Gamma", category: "x", start: "2026-01-06", end: "2026-01-09", status: "done" }
  ]
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const kanban = (props: Partial<React.ComponentProps<typeof KanbanView>> = {}) => (
  <KanbanView
    parsedData={plan()}
    kanbanSortRules={[{ field: "start", direction: "asc" }]}
    setKanbanSortRules={vi.fn()}
    kanbanMultiSort={(tasks: Task[]) => tasks}
    dateFilterMode="all"
    dateFilterBehavior="dim"
    isTaskMatchingDateFilter={() => true}
    effectivePeople={[]}
    teams={[]}
    openTaskDetailSidebar={vi.fn()}
    handleChartCommit={vi.fn()}
    {...props}
  />
);

const columnTitles = (colId: string) =>
  Array.from(container.querySelectorAll(`#kanban-col-${colId} .kanban-card-title`)).map((el) => el.textContent);

describe("KanbanView", () => {
  it("shows blocked and done tasks in their own columns", () => {
    act(() => root.render(kanban()));
    expect(columnTitles("not-started")).toEqual(["Alpha"]);
    expect(columnTitles("blocked")).toEqual(["Beta"]);
    expect(columnTitles("completed")).toEqual(["Gamma"]);
  });

  it("moves a card by drag and drop", () => {
    const commit = vi.fn();
    act(() => root.render(kanban({ handleChartCommit: commit })));
    const card = container.querySelector<HTMLElement>("#kanban-col-not-started .kanban-card")!;
    const target = container.querySelector<HTMLElement>("#kanban-col-in-progress")!;
    const dataTransfer = { setData: vi.fn(), getData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const fire = (el: HTMLElement, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
      el.dispatchEvent(event);
    };
    act(() => fire(card, "dragstart"));
    act(() => fire(target, "dragover"));
    act(() => fire(target, "drop"));
    expect(commit).toHaveBeenCalledTimes(1);
    const moved = (commit.mock.calls[0][0] as JanttData).tasks.find((t) => t.id === "A")!;
    expect(moved.status).toBe("in-progress");
  });

  it("finds tasks in other phone columns and opens the matching column", () => {
    act(() => root.render(kanban({ isMobile: true })));
    act(() => root.render(kanban({ isMobile: true, searchQuery: "Beta" })));
    expect(container.querySelectorAll(".kanban-card")).toHaveLength(1);
    expect(container.querySelector("#kanban-col-blocked .kanban-mobile-title")?.textContent).toBe("Beta");
  });

  it("starts quick capture in the chosen column", () => {
    const onQuickTask = vi.fn();
    act(() => root.render(kanban({ onQuickTask })));
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Quick task in Blocked"]')!.click());
    expect(onQuickTask).toHaveBeenCalledWith("blocked");
  });

  it("previews the same sorted drop position that gets committed", () => {
    const data = plan();
    const commit = vi.fn();
    const sort = (items: Task[]) => [...items].sort((a, b) => b.end.localeCompare(a.end));
    act(() => root.render(kanban({ parsedData: data, kanbanMultiSort: sort, handleChartCommit: commit })));
    const target = container.querySelector<HTMLElement>("#kanban-col-blocked")!;
    const card = container.querySelector<HTMLElement>("#kanban-col-not-started .kanban-card")!;
    const drag = (node: HTMLElement, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: { setData: vi.fn() } });
      act(() => { node.dispatchEvent(event); });
    };
    drag(card, "dragstart");
    drag(target, "dragover");
    const pending = Array.from(target.querySelectorAll(".kanban-card, .board-drop-slot"))
      .findIndex(el => el.classList.contains("board-drop-slot"));
    expect(pending).toBe(1);
    drag(target, "drop");
    act(() => root.render(kanban({ parsedData: commit.mock.calls[0][0], kanbanMultiSort: sort })));
    expect(columnTitles("blocked")[pending]).toBe("Alpha");
  });

  it("is read-only for viewers", () => {
    const commit = vi.fn();
    act(() => root.render(kanban({ handleChartCommit: commit, isViewer: true })));
    const card = container.querySelector<HTMLElement>(".kanban-card")!;
    expect(card.getAttribute("draggable")).toBe("false");
    container.querySelectorAll("button.kanban-status-select").forEach((s) => expect((s as HTMLButtonElement).disabled).toBe(true));
    expect(commit).not.toHaveBeenCalled();
  });

  it("renders colored status triggers and colored dropdown options on cards, plus task tags", () => {
    const commit = vi.fn();
    const data = plan();
    data.tasks[0] = { ...data.tasks[0], status: "in-progress", tags: ["Frontend", "UrgentFix"] };
    act(() => root.render(kanban({ parsedData: data, handleChartCommit: commit })));

    const alphaCard = container.querySelector<HTMLElement>("#kanban-col-in-progress .kanban-card")!;
    expect(Array.from(alphaCard.querySelectorAll(".task-tag-pill")).map((el) => el.textContent)).toEqual([
      "#Frontend",
      "#UrgentFix"
    ]);

    const statusBtn = alphaCard.querySelector<HTMLButtonElement>("button.kanban-status-select")!;
    expect(statusBtn.dataset.status).toBe("in-progress");
    expect(statusBtn.style.getPropertyValue("--status-accent")).toBe("#0EA5E9");

    act(() => statusBtn.click());
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>('.playground-status-menu [role="option"]'));
    expect(options).toHaveLength(11);
    expect(options.every((opt) => /^#[0-9A-Fa-f]{6}$/.test(opt.style.getPropertyValue("--status-accent")))).toBe(true);

    const completedOpt = options.find((opt) => opt.textContent?.includes("Completed"))!;
    expect(completedOpt.style.getPropertyValue("--status-accent")).toBe("#10B981");
    act(() => completedOpt.click());

    expect(commit).toHaveBeenCalledTimes(1);
    const updated = (commit.mock.calls[0][0] as JanttData).tasks.find((t) => t.id === "A")!;
    expect(updated.status).toBe("completed");
  });
});

const tasksView = (props: Partial<React.ComponentProps<typeof TasksView>> = {}) => (
  <TasksView
    parsedData={plan()}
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
    handleChartCommit={vi.fn()}
    {...props}
  />
);

describe("TasksView", () => {
  it("offers the blocked status with colored triggers instead of showing blocked tasks as To Do", () => {
    act(() => root.render(tasksView()));
    const triggers = Array.from(container.querySelectorAll<HTMLButtonElement>("button.kanban-status-select"));
    expect(triggers.map((s) => s.dataset.status)).toEqual(["not-started", "blocked", "completed"]);
    expect(triggers.map((s) => s.style.getPropertyValue("--status-accent"))).toEqual(["#64748B", "#F43F5E", "#10B981"]);
  });

  it("soft-deletes after confirmation and only prunes links to the deleted task", () => {
    const commit = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const data = plan();
    act(() => root.render(tasksView({ parsedData: data, handleChartCommit: commit })));
    const deleteGamma = container.querySelector<HTMLButtonElement>('button[aria-label="Delete task Gamma"]')!;
    act(() => deleteGamma.click());
    const committed = commit.mock.calls[0][0] as JanttData;
    const byId = new Map(committed.tasks.map((t) => [t.id, t]));
    expect(byId.get("C")?._deleted).toBe(true);
    expect(byId.get("B")?.dependsOn).toBe("A:SS+2d");
    // Untouched tasks keep their identity: no re-scheduling, no sync timestamp churn.
    expect(byId.get("A")).toBe(data.tasks[0]);
    expect(committed.meta?.tombstones?.C?.entityType).toBe("task");
    confirmSpy.mockRestore();
  });

  it("does nothing when the delete is not confirmed", () => {
    const commit = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    act(() => root.render(tasksView({ handleChartCommit: commit })));
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Delete task Alpha"]')!.click());
    expect(commit).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("changes several selected tasks in one guarded commit", () => {
    const commit = vi.fn();
    const data = plan();
    act(() => root.render(tasksView({ parsedData: data, handleChartCommit: commit })));
    const button = (text: string) => Array.from(container.querySelectorAll("button")).find(el => el.textContent === text)!;
    act(() => button("Select tasks").click());
    act(() => container.querySelector<HTMLInputElement>('input[aria-label="Select Alpha"]')!.click());
    act(() => container.querySelector<HTMLInputElement>('input[aria-label="Select Beta"]')!.click());
    const change = (select: HTMLSelectElement, value: string) => act(() => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    change(container.querySelector<HTMLSelectElement>('[aria-label="Bulk action"]')!, "status");
    act(() => {
      container.querySelector<HTMLButtonElement>('[role="dialog"] button.task-action-status-select')!.click();
    });
    const completedOption = Array.from(document.querySelectorAll<HTMLButtonElement>('.playground-status-menu [role="option"]')).find(
      (opt) => opt.textContent?.includes("Completed")
    )!;
    expect(completedOption.style.getPropertyValue("--status-accent")).toBe("#10B981");
    act(() => completedOption.click());
    act(() => button("Apply changes").click());
    expect(commit).toHaveBeenCalledTimes(1);
    const result: JanttData = commit.mock.calls[0][0];
    expect(result.tasks.slice(0, 2).map(task => [task.status, task.progress])).toEqual([["completed", 1], ["completed", 1]]);
    expect(result.tasks[2]).toBe(data.tasks[2]);
  });

  it("selects all filtered phone tasks including rows beyond the first page", () => {
    const data = plan();
    data.tasks = Array.from({ length: 100 }, (_, index) => ({ ...data.tasks[0], id: String(index) }));
    const commit = vi.fn();
    act(() => root.render(tasksView({ parsedData: data, handleChartCommit: commit, isMobile: true })));
    expect(container.querySelectorAll(".phone-task-line")).toHaveLength(48);
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Select tasks"]')!.click());
    act(() => Array.from(container.querySelectorAll("button")).find(el => el.textContent === "Select all")!.click());
    expect(container.querySelector(".checklist-selection-bar span")?.textContent).toBe("100 selected");
    act(() => container.querySelector<HTMLButtonElement>(".load-task-page")!.click());
    expect(container.querySelectorAll(".phone-task-line")).toHaveLength(96);
  });

  it("hides mutating controls for viewers", () => {
    act(() => root.render(tasksView({ isViewer: true })));
    expect(container.querySelector('button[aria-label^="Delete task"]')).toBeNull();
    container.querySelectorAll("button.kanban-status-select").forEach((s) => expect((s as HTMLButtonElement).disabled).toBe(true));
    container.querySelectorAll<HTMLButtonElement>(".tasks-checkbox-btn").forEach((b) => expect(b.disabled).toBe(true));
  });

  it("supports searchable colored Category and Assignee creation in bulk actions", () => {
    const commit = vi.fn();
    const data: JanttData = {
      ...plan(),
      categories: { x: { label: "Engineering", color: "#3B82F6" } }
    };
    act(() => root.render(tasksView({ parsedData: data, handleChartCommit: commit })));
    const button = (text: string) => Array.from(container.querySelectorAll("button")).find(el => el.textContent === text)!;
    const change = (select: HTMLSelectElement, value: string) => act(() => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    act(() => button("Select tasks").click());
    act(() => container.querySelector<HTMLInputElement>('input[aria-label="Select Alpha"]')!.click());
    change(container.querySelector<HTMLSelectElement>('[aria-label="Bulk action"]')!, "category");

    const catInput = document.querySelector<HTMLInputElement>('[role="dialog"] input[aria-label="Bulk task category"]')!;
    act(() => {
      catInput.focus();
      catInput.click();
    });
    const catOption = document.querySelector<HTMLButtonElement>('.playground-combo-menu [role="option"]')!;
    expect(catOption.style.getPropertyValue("--status-accent")).toBe("#3B82F6");

    // Type a brand-new category and keep it in the field without clicking "+ New"
    const setReactInputValue = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    act(() => setReactInputValue(catInput, "Security"));
    act(() => button("Apply changes").click());

    expect(commit).toHaveBeenCalledTimes(1);
    const updated: JanttData = commit.mock.calls[0][0];
    expect(updated.tasks.find((t) => t.id === "A")?.category).toBe("Security");
    expect(updated.categories?.Security?.label).toBe("Security");
    expect(updated.categories?.Security?.color).toMatch(/^#/);

    // Also test bulk Assignee combobox (lists members + accepts typing a new assignee)
    act(() => {
      root.render(
        tasksView({
          parsedData: updated,
          effectivePeople: [{ id: "p1", name: "Alice", color: "#10B981" }],
          handleChartCommit: commit
        })
      );
    });
    change(container.querySelector<HTMLSelectElement>('[aria-label="Bulk action"]')!, "assignee");
    const assigneeInput = document.querySelector<HTMLInputElement>('[role="dialog"] input[aria-label="Bulk task assignee"]')!;
    act(() => {
      assigneeInput.focus();
      assigneeInput.click();
    });
    expect(Array.from(document.querySelectorAll('.playground-combo-menu [role="option"]')).map((o) => o.textContent)).toContain(
      "Alice"
    );
    act(() => setReactInputValue(assigneeInput, "Priya Nair"));
    act(() => button("Apply changes").click());
    expect(commit).toHaveBeenCalledTimes(2);
    const withAssignee: JanttData = commit.mock.calls[1][0];
    expect(withAssignee.tasks.find((t) => t.id === "A")?.assignee).toBe("Priya Nair");
  });

  it("filters and dims tasks by category in TasksView and KanbanView", () => {
    const multiCatData: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        des: { label: "Design", color: "#EC4899" }
      },
      tasks: [
        { id: "A", label: "Build API", category: "eng", start: "2026-01-01", end: "2026-01-03", status: "not-started" },
        { id: "B", label: "Style Card", category: "des", start: "2026-01-04", end: "2026-01-05", status: "not-started" }
      ]
    };

    // TasksView: hide non-matching category
    act(() =>
      root.render(
        tasksView({
          parsedData: multiCatData,
          dateFilterBehavior: "hide",
          selectedCategoryFilter: "eng"
        })
      )
    );
    expect(container.textContent).toContain("Build API");
    expect(container.textContent).not.toContain("Style Card");

    // TasksView: dim non-matching category
    act(() =>
      root.render(
        tasksView({
          parsedData: multiCatData,
          dateFilterBehavior: "dim",
          selectedCategoryFilter: "eng"
        })
      )
    );
    const dimmedRows = container.querySelectorAll(".tasks-todo-row.is-dimmed");
    expect(dimmedRows).toHaveLength(1);
    expect(dimmedRows[0].textContent).toContain("Style Card");

    // KanbanView: hide non-matching category
    act(() =>
      root.render(
        kanban({
          parsedData: multiCatData,
          dateFilterBehavior: "hide",
          selectedCategoryFilter: "des"
        })
      )
    );
    expect(container.textContent).toContain("Style Card");
    expect(container.textContent).not.toContain("Build API");

    // KanbanView: Exclusions Dim shows .kanban-card-dimmed + "Excluded: Category"
    act(() =>
      root.render(
        kanban({
          parsedData: multiCatData,
          exclusions: { categories: ["eng"] },
          exclusionBehavior: "dim"
        })
      )
    );
    const dimmedCards = container.querySelectorAll(".kanban-card.kanban-card-dimmed");
    expect(dimmedCards).toHaveLength(1);
    expect(dimmedCards[0].textContent).toContain("Build API");
    expect(dimmedCards[0].textContent).toContain("Excluded: Category");

    // KanbanView: all tasks excluded in Hide mode -> renders recovery empty overlay with Clear Exclusions
    const clearExcl = vi.fn();
    act(() =>
      root.render(
        kanban({
          parsedData: multiCatData,
          exclusions: { categories: ["eng", "des"] },
          exclusionBehavior: "hide",
          onClearExclusions: clearExcl
        })
      )
    );
    expect(container.textContent).toContain("No matching board cards");
    const clearExclBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Clear Exclusions")!;
    act(() => clearExclBtn.click());
    expect(clearExcl).toHaveBeenCalledTimes(1);

    // TasksView: Exclusions Dim & Clear Exclusions recovery
    act(() =>
      root.render(
        tasksView({
          parsedData: multiCatData,
          exclusions: { categories: ["des"] },
          exclusionBehavior: "dim"
        })
      )
    );
    const exclRows = container.querySelectorAll(".tasks-todo-row.is-dimmed");
    expect(exclRows).toHaveLength(1);
    expect(exclRows[0].textContent).toContain("Excluded: Category");
  });
});
