// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { JanttData } from "@jantt/core";
import { BoardStatusesEditor } from "../modals/BoardStatusesModal";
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

const STATUSES = [
  { id: "apply-now", label: "Apply now", color: "#16A34A", category: "active" },
  { id: "waiting-on-ielts", label: "Waiting on IELTS", color: "#F59E0B", category: "waiting", auto: { readyStatus: "apply-now", gates: ["t1"] } }
];

const plan = (ieltsStatus = "in-progress", statuses: unknown = STATUSES): JanttData =>
  ({
    meta: { title: "Uni", statuses },
    categories: { dev: { label: "Dev", color: "#3B82F6" } },
    tasks: [
      { id: "t1", label: "IELTS result", category: "dev", start: "2026-12-01", end: "2026-12-05", status: ieltsStatus },
      { id: "t2", label: "Apply to TU Delft", category: "dev", start: "2026-12-06", end: "2026-12-10", status: "waiting-on-ielts" },
      { id: "t3", label: "Plain row", category: "dev", start: "2026-12-06", end: "2026-12-10", status: "not-started" }
    ]
  }) as unknown as JanttData;

function setInputValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

const q = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T & Element>(selector) as unknown as T;
const button = (label: string) => q<HTMLButtonElement>(`button[aria-label="${label}"]`);
const statusIds = (p: JanttData) => ((p.meta?.statuses as Array<{ id: string }> | undefined) || []).map((s) => s.id);

/** The editor with its plan kept in state, like the app's plan commit. */
function renderEditor(initial: JanttData) {
  const commits: JanttData[] = [];
  function Harness() {
    const [current, setCurrent] = useState(initial);
    return (
      <BoardStatusesEditor
        plan={current}
        onCommit={(next) => {
          commits.push(next);
          setCurrent(next);
        }}
      />
    );
  }
  act(() => root.render(<Harness />));
  return { commits, last: () => commits[commits.length - 1] };
}

describe("board statuses editor", () => {
  it("adds a plain status and an automatic one with a ready status and a gate row", () => {
    const { last } = renderEditor(plan("in-progress", [STATUSES[0]]));
    const form = q<HTMLFormElement>('form[aria-label="Add a status"]');
    const [nameInput] = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="text"]'));
    const [categorySelect] = Array.from(form.querySelectorAll<HTMLSelectElement>("select"));

    act(() => setInputValue(nameInput, "Parked"));
    act(() => setInputValue(categorySelect, "closed"));
    act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(last().meta?.statuses).toEqual([STATUSES[0], { id: "parked", label: "Parked", color: "#64748b", category: "closed" }]);

    act(() => setInputValue(nameInput, "Waiting on IELTS"));
    act(() => setInputValue(categorySelect, "waiting"));
    act(() => form.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    const readySelect = form.querySelector<HTMLFieldSetElement>("fieldset")!.querySelector<HTMLSelectElement>("select")!;
    expect(Array.from(readySelect.options).map((o) => o.value)).toContain("apply-now");
    // A closed (or done) status is never offered as the ready status.
    expect(Array.from(readySelect.options).map((o) => o.value)).not.toContain("parked");
    act(() => setInputValue(readySelect, "apply-now"));
    act(() => Array.from(form.querySelectorAll("button")).find((b) => b.textContent === "Add gate row")!.click());
    act(() => setInputValue(q<HTMLSelectElement>('select[aria-label="Gate row 1"]'), "t1"));
    act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());

    const added = (last().meta?.statuses as unknown as Array<Record<string, unknown>>)[2];
    expect(added).toEqual({ id: "waiting-on-ielts", label: "Waiting on IELTS", color: "#64748b", category: "waiting", auto: { readyStatus: "apply-now", gates: ["t1"] } });
    expect(container.textContent).toContain('Automatic: shows "Apply now" once IELTS result is done');
  });

  it("offers as base only the built-ins of the chosen category", () => {
    renderEditor(plan());
    const form = q<HTMLFormElement>('form[aria-label="Add a status"]');
    const [categorySelect, baseSelect] = Array.from(form.querySelectorAll<HTMLSelectElement>("select"));
    act(() => setInputValue(categorySelect, "done"));
    expect(Array.from(baseSelect.options).map((o) => o.value)).toEqual(["", "submitted", "completed"]);
  });

  it("renames, recolors and reorders", () => {
    const { last } = renderEditor(plan());
    const name = q<HTMLInputElement>('input[aria-label="Name of Apply now"]');
    act(() => {
      name.focus();
      setInputValue(name, "Apply today");
      name.blur();
    });
    expect((last().meta?.statuses as Array<{ label: string }>)[0].label).toBe("Apply today");

    act(() => setInputValue(q<HTMLInputElement>('input[aria-label="Color of Apply today"]'), "#123456"));
    expect((last().meta?.statuses as Array<{ color: string }>)[0].color).toBe("#123456");

    act(() => button("Move Apply today down").click());
    expect(statusIds(last())).toEqual(["waiting-on-ielts", "apply-now"]);
    expect(button("Move Waiting on IELTS up").disabled).toBe(true);
  });

  it("refuses to remove a status a row or another status uses, naming them, and removes an unused one", () => {
    const withUnused = [...STATUSES, { id: "parked", label: "Parked", color: "#64748B", category: "closed" }];
    const { commits, last } = renderEditor(plan("in-progress", withUnused));

    act(() => button("Remove Waiting on IELTS").click());
    expect(commits).toHaveLength(0);
    expect(q('[role="alert"]').textContent).toContain("Apply to TU Delft");

    act(() => button("Remove Apply now").click());
    expect(commits).toHaveLength(0);
    expect(q('[role="alert"]').textContent).toContain("ready status of Waiting on IELTS");

    act(() => button("Remove Parked").click());
    expect(statusIds(last())).toEqual(["apply-now", "waiting-on-ielts"]);
  });

  it("removing the last status removes meta.statuses (the board is as before)", () => {
    const { last } = renderEditor(plan("in-progress", [{ id: "parked", label: "Parked", color: "#64748B", category: "closed" }]));
    act(() => button("Remove Parked").click());
    expect(last().meta).not.toHaveProperty("statuses");
    expect(last().meta?.title).toBe("Uni");
  });
});

function renderTasks(p: JanttData, commit = vi.fn(), isViewer = false) {
  act(() =>
    root.render(
      <TasksView
        parsedData={p}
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
        isViewer={isViewer}
      />
    )
  );
  return commit;
}

function renderKanban(p: JanttData, commit = vi.fn()) {
  act(() =>
    root.render(
      <KanbanView
        parsedData={p}
        kanbanSortRules={[]}
        setKanbanSortRules={vi.fn()}
        kanbanMultiSort={(t) => t}
        dateFilterMode="all"
        dateFilterBehavior="dim"
        isTaskMatchingDateFilter={() => true}
        effectivePeople={[]}
        teams={[]}
        openTaskDetailSidebar={vi.fn()}
        handleChartCommit={commit}
      />
    )
  );
  return commit;
}

const trigger = (taskLabel: string) => q<HTMLButtonElement>(`button.jantt-status-trigger[aria-label="Status of ${taskLabel}"]`);

describe("status pickers and views", () => {
  it("the picker lists the board's statuses after the built-ins and sets one with its base's progress", () => {
    const commit = renderTasks(plan());
    act(() => trigger("Plain row").click());
    const labels = Array.from(document.querySelectorAll(".jantt-status-option")).map((o) => o.textContent);
    expect(labels.slice(-2)).toEqual(["Apply now", "Waiting on IELTS (automatic)"]);
    expect(labels).toContain("Completed");

    const apply = Array.from(document.querySelectorAll<HTMLButtonElement>(".jantt-status-option")).find((o) => o.textContent === "Apply now")!;
    act(() => apply.click());
    const saved = (commit.mock.calls[0][0] as JanttData).tasks.find((t) => t.id === "t3")!;
    expect(saved.status).toBe("apply-now");
    expect(saved.progress).toBe(0.25); // as in-progress (the status's default base)
  });

  it("an automatic status shows the row it waits on, then its ready status once that row is done", () => {
    renderTasks(plan("in-progress"));
    expect(trigger("Apply to TU Delft").textContent).toBe("Waiting on IELTS (IELTS result)");
    renderTasks(plan("completed"));
    expect(trigger("Apply to TU Delft").textContent).toBe("Apply now");
    // Nothing is stored for the flip.
    expect(plan("completed").tasks[1].status).toBe("waiting-on-ielts");
  });

  it("Kanban has a column per board status and moves an automatic row with what it resolves to", () => {
    renderKanban(plan("in-progress"));
    expect(q("#kanban-col-apply-now .kanban-col-title").textContent).toBe("Apply now");
    expect(q("#kanban-col-waiting-on-ielts").textContent).toContain("Apply to TU Delft");
    expect(trigger("Apply to TU Delft").textContent).toBe("Waiting on IELTS (IELTS result)");

    renderKanban(plan("completed"));
    expect(q("#kanban-col-waiting-on-ielts").textContent).not.toContain("Apply to TU Delft");
    expect(q("#kanban-col-apply-now").textContent).toContain("Apply to TU Delft");
    expect(trigger("Apply to TU Delft").textContent).toBe("Apply now");
  });

  it("a board without custom statuses keeps the built-in columns and picker", () => {
    renderKanban(plan("in-progress", null));
    expect(q("#kanban-col-apply-now")).toBeNull();
    // An unknown stored status still falls back to To Do.
    expect(q("#kanban-col-not-started").textContent).toContain("Apply to TU Delft");
  });
});

describe("toolbar settings", () => {
  const toolbarProps = () => ({
    activeView: "tasks" as const,
    taskCount: 3,
    dateFilter: {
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
    } as any,
    people: { selectedPersonFilter: "all", setSelectedPersonFilter: vi.fn(), setShowPeopleModal: vi.fn(), teamGroups: [], unassignedCount: 0, hasActivePersonFilter: false } as any,
    viewport: {
      currentScale: "day",
      currentDayWidth: 32,
      timeFormat: "12h",
      linkRouting: "orthogonal",
      rowHeightMode: "custom",
      rowHeight: 46,
      setTimeFormat: vi.fn(),
      setCurrentDayWidth: vi.fn(),
      setRowHeight: vi.fn(),
      setRowHeightMode: vi.fn(),
      setLinkRouting: vi.fn(),
      setAutoCascade: vi.fn(),
      setShowBaselines: vi.fn()
    } as any
  });
  const openSettings = () => act(() => q<HTMLButtonElement>('button[title*="Chart Settings"]').click());
  const editButton = () => Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Edit board statuses");

  it("an editor opens the status editor from Settings and its edits go through the plan commit", () => {
    const onCommitPlan = vi.fn();
    act(() => root.render(<ViewToolbar {...toolbarProps()} plan={plan()} onCommitPlan={onCommitPlan} />));
    openSettings();
    expect(container.querySelector('[aria-label="This board\'s statuses"]')?.textContent).toContain("Waiting on IELTS");
    act(() => editButton()!.click());
    const remove = document.querySelector<HTMLButtonElement>('button[aria-label="Remove Apply now"]');
    expect(remove).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>('button[aria-label="Move Apply now down"]')!.click());
    expect(statusIds(onCommitPlan.mock.calls[0][0] as JanttData)).toEqual(["waiting-on-ielts", "apply-now"]);
  });

  it("a read-only member (viewer or engine-owned room) gets no editor", () => {
    act(() => root.render(<ViewToolbar {...toolbarProps()} plan={plan()} onCommitPlan={vi.fn()} readOnly />));
    openSettings();
    expect(editButton()).toBeUndefined();
    act(() => root.render(<ViewToolbar key="no-commit" {...toolbarProps()} plan={plan()} />));
    openSettings();
    expect(editButton()).toBeUndefined();
  });
});
