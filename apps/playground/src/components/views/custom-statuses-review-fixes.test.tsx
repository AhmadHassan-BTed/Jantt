// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getStatusRegistry, isTaskDone, type JanttData, type Task } from "@jantt/core";
import { BoardStatusesEditor, readyStatusChoices } from "../modals/BoardStatusesModal";
import { TasksView } from "./TasksView";
import { stampLocalChanges } from "../../hooks/useEditorState";
import { attributeFilterStorageKey, useWorksheetAttributeFilter, pruneAttributeFilterAgainstSummary } from "../../hooks/useWorksheetAttributeFilter";
import { storageService } from "../../services/storage";
import { useWorksheetExclusions } from "../../hooks/useWorksheetExclusions";
import { useDateFilter } from "../../hooks/useDateFilter";
import { TaskQueryPipeline } from "../../services/query";
import { buildBoardStatuses, isRowDone } from "../../board-statuses";
import { levelFromWorkerMessage } from "../../workers/resource-leveling";
import { TaskRuleBuilder } from "../layout/TaskRuleBuilder";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  localStorage.clear();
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
  { id: "waiting-on-ielts", label: "Waiting on IELTS", color: "#F59E0B", category: "waiting", auto: { readyStatus: "apply-now", gates: ["t1"] } },
  { id: "sent", label: "Sent", color: "#0EA5E9", category: "done" },
  { id: "handed-in", label: "Handed in", color: "#8B5CF6", category: "done", base: "submitted" },
  { id: "unused", label: "Not used yet", color: "#EC4899", category: "todo" }
];

const plan = (ieltsStatus = "completed", extra: Partial<Task>[] = []): JanttData =>
  ({
    meta: { title: "Uni", statuses: STATUSES },
    categories: { dev: { label: "Dev", color: "#3B82F6" } },
    tasks: [
      { id: "t1", label: "IELTS result", category: "dev", start: "2026-12-01", end: "2026-12-05", status: ieltsStatus, progress: ieltsStatus === "completed" ? 1 : 0.25 },
      { id: "t2", label: "Apply to TU Delft", category: "dev", start: "2026-12-06", end: "2026-12-10", status: "waiting-on-ielts", progress: 0 },
      { id: "t3", label: "Plain row", category: "dev", start: "2026-12-06", end: "2026-12-10", status: "not-started", progress: 0 },
      ...extra
    ]
  }) as unknown as JanttData;

describe("B1: a commit keeps a custom done status at 100%", () => {
  it("completed@1 moved to a custom done status stays at progress 1 through stampLocalChanges", () => {
    const before = plan();
    const next = { ...before, tasks: before.tasks.map((t) => (t.id === "t1" ? { ...t, status: "sent" } : t)) };
    const stamped = stampLocalChanges(before, next, { peerId: "p", nowIso: "2026-12-09T10:00:00.000Z", syncStatusProgress: true });
    const row = stamped.tasks.find((t) => t.id === "t1")!;
    expect(row.status).toBe("sent");
    expect(row.progress).toBe(1);
    expect(isTaskDone(row, getStatusRegistry(stamped))).toBe(true);
  });

  it("a new row and a progress-only change on a custom status keep the status and its base's progress", () => {
    const before = plan();
    const added = { id: "t9", label: "New", start: "2026-12-01", end: "2026-12-02", status: "sent", progress: 1 } as Task;
    const next = { ...before, tasks: [...before.tasks.map((t) => (t.id === "t3" ? { ...t, status: "apply-now", progress: 0.4 } : t)), added] };
    const stamped = stampLocalChanges(before, next, { peerId: "p", nowIso: "2026-12-09T10:00:00.000Z", syncStatusProgress: true });
    expect(stamped.tasks.find((t) => t.id === "t9")).toMatchObject({ status: "sent", progress: 1 });
    expect(stamped.tasks.find((t) => t.id === "t3")).toMatchObject({ status: "apply-now", progress: 0.4 });
  });

  it("a row in a done-category status counts as done; plain rows as before", () => {
    const registry = getStatusRegistry(plan());
    expect(isRowDone({ id: "x", status: "handed-in", progress: 0.9 } as Task, registry)).toBe(true);
    expect(isRowDone({ id: "x", status: "sent", progress: 1 } as Task, registry)).toBe(true);
    expect(isRowDone({ id: "x", status: "apply-now", progress: 0.5 } as Task, registry)).toBe(false);
    expect(isRowDone({ id: "x", status: "completed" } as Task, registry)).toBe(true);
    expect(isRowDone({ id: "x", status: "in-progress", progress: 1 } as Task, registry)).toBe(true);
  });
});

function renderTasks(p: JanttData, commit = vi.fn(), attributeFilter: unknown = null) {
  act(() =>
    root.render(
      <TasksView
        parsedData={p}
        dateFilterMode="all"
        dateFilterBehavior="hide"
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
        attributeFilter={attributeFilter as never}
      />
    )
  );
  return commit;
}

const toggleFor = (title: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="Mark ${title} as in progress"], button[aria-label="Mark ${title} as completed"]`);

describe("B1: the Tasks done toggle", () => {
  it("shows a custom done row as done and re-opens it to in progress, never rewriting it to completed", () => {
    const p = plan("completed", [{ id: "t4", label: "Letter", category: "dev", start: "2026-12-01", end: "2026-12-02", status: "sent", progress: 1 }]);
    const commit = renderTasks(p);
    const toggle = toggleFor("Letter");
    expect(toggle?.getAttribute("aria-label")).toBe("Mark Letter as in progress");
    act(() => toggle!.click());
    const saved = (commit.mock.calls[0][0] as JanttData).tasks.find((t) => t.id === "t4")!;
    expect(saved.status).toBe("in-progress");
    expect(saved.progress).toBeLessThan(1);
  });

  it("an open row is marked completed as before", () => {
    const commit = renderTasks(plan());
    act(() => toggleFor("Plain row")!.click());
    expect((commit.mock.calls[0][0] as JanttData).tasks.find((t) => t.id === "t3")!.status).toBe("completed");
  });
});

describe("M1: filters and the status summary know the board's statuses", () => {
  it("Tasks: a status filter matches an automatic row under what it resolves to (as the Gantt does)", () => {
    renderTasks(plan("completed"), vi.fn(), { statuses: ["apply-now"] });
    expect(container.textContent).toContain("Apply to TU Delft");
    expect(container.textContent).not.toContain("Plain row");
    renderTasks(plan("in-progress"), vi.fn(), { statuses: ["apply-now"] });
    expect(container.textContent).not.toContain("Apply to TU Delft");
  });

  it("the attribute summary lists custom statuses with label and color, also unused ones, and keeps their filter", () => {
    let controls: ReturnType<typeof useWorksheetAttributeFilter> | null = null;
    let excl: ReturnType<typeof useWorksheetExclusions> | null = null;
    storageService.setItem(attributeFilterStorageKey("proj"), { statuses: ["unused", "apply-now"] });
    function Harness() {
      controls = useWorksheetAttributeFilter("proj", plan());
      excl = useWorksheetExclusions("proj", plan());
      return null;
    }
    act(() => root.render(<Harness />));
    const unused = controls!.attributeSummary.statuses.find((s) => s.id === "unused");
    expect(unused).toMatchObject({ label: "Not used yet", color: "#EC4899", count: 0 });
    expect(controls!.attributeSummary.statuses.find((s) => s.id === "apply-now")).toMatchObject({ label: "Apply now", color: "#16A34A" });
    expect(controls!.attributeSummary.statuses.some((s) => s.id === "waiting-on-ielts" && s.color === "#64748B" && s.label === "waiting-on-ielts")).toBe(false);
    const pruned = pruneAttributeFilterAgainstSummary(
      { statuses: ["unused", "apply-now"], priorities: [], flags: [], tags: [], phases: [], customFields: [] },
      controls!.attributeSummary
    );
    expect(pruned.statuses).toEqual(["unused", "apply-now"]);
    // The saved filter survives load (statuses are never pruned against the summary).
    expect(controls!.attributeFilter.statuses).toEqual(["unused", "apply-now"]);
    expect(excl).not.toBeNull();
  });

  it("the rule builder's status picker shows a board status by its label and a built-in translated", () => {
    function Harness() {
      const controls = useWorksheetAttributeFilter("proj", plan());
      const noop = () => {};
      return (
        <TaskRuleBuilder
          mode="include"
          activeCount={2}
          onClearAll={noop}
          attributes={{
            value: { ...controls.attributeFilter, statuses: ["apply-now", "not-started"] },
            summary: controls.attributeSummary,
            onToggleStatus: noop,
            onTogglePriority: noop,
            onToggleFlag: noop,
            onToggleTag: noop,
            onTogglePhase: noop,
            onToggleCustomFieldValue: noop,
            onToggleCustomFieldPresence: noop,
            onRemoveCustomField: noop,
            onClear: noop
          }}
        />
      );
    }
    act(() => root.render(<Harness />));
    const pills = Array.from(container.querySelectorAll(".toolbar-picker-selected-pills span")).map((el) => el.textContent);
    expect(pills).toContain("Apply now");
    expect(pills).toContain("To Do");
    expect(container.textContent).not.toContain("apply-now");
  });

  it("useDateFilter: a status exclusion and the completed filter read custom statuses", () => {
    let api: ReturnType<typeof useDateFilter> | null = null;
    const p = plan("completed", [{ id: "t4", label: "Letter", start: "2026-12-01", end: "2026-12-02", status: "handed-in", progress: 0.9 }]);
    function Harness() {
      api = useDateFilter({
        initialMode: "all",
        initialCompletedMode: "filter",
        parsedData: p,
        activeView: "tasks",
        selectedPersonFilter: "all",
        effectivePeople: [],
        teams: [],
        exclusions: { attributes: { statuses: ["apply-now"] } }
      } as never);
      return null;
    }
    act(() => root.render(<Harness />));
    const byId = (id: string) => p.tasks.find((t) => t.id === id)!;
    expect(api!.isTaskHidden(byId("t4"))).toBe(true); // done category
    expect(api!.isTaskExcluded(byId("t2"))).toBe(true); // resolved to apply-now
    expect(api!.isTaskExcluded(byId("t3"))).toBe(false);
  });

  it("the query pipeline stages take the registry and live rows from the context", () => {
    const p = plan("completed", [{ id: "t4", label: "Letter", start: "2026-12-01", end: "2026-12-02", status: "sent", progress: 0.5 }]);
    const { registry, tasksById } = buildBoardStatuses(p);
    const pipeline = TaskQueryPipeline.createDefault();
    const base = { dateFilterMode: "all", selectedPersonFilter: "all", completedFilterMode: "show", statusRegistry: registry, tasksById } as const;
    expect(pipeline.filter(p.tasks, { ...base, attributeFilter: { statuses: ["apply-now"] } }).map((t) => t.id)).toEqual(["t2"]);
    expect(pipeline.filter(p.tasks, { ...base, exclusions: { attributes: { statuses: ["apply-now"] } } }).map((t) => t.id)).toEqual(["t1", "t3", "t4"]);
    expect(pipeline.filter(p.tasks, { ...base, completedFilterMode: "filter" }).map((t) => t.id)).toEqual(["t2", "t3"]);
  });
});

describe("M2: the resource-leveling worker reads the board's statuses", () => {
  it("builds the registry from the message's meta.statuses, so a custom in-progress row is pinned", () => {
    const tasks = [
      { id: "a", label: "A", assignee: "ann", start: "2026-12-07", end: "2026-12-11", status: "apply-now", progress: 0, priority: "low" },
      { id: "b", label: "B", assignee: "ann", start: "2026-12-07", end: "2026-12-11", status: "not-started", progress: 0, priority: "critical" }
    ] as unknown as Task[];
    const withStatuses = levelFromWorkerMessage({ tasks, options: {}, statuses: STATUSES });
    const moved = (r: typeof withStatuses) => r.tasks.filter((t) => t.start !== tasks.find((o) => o.id === t.id)!.start).map((t) => t.id);
    expect(moved(withStatuses)).toEqual(["b"]);
    expect(withStatuses.tasks.find((t) => t.id === "a")!.status).toBe("apply-now");
    // Without the statuses, "apply-now" reads as not started and the low-priority row is deferred.
    expect(moved(levelFromWorkerMessage({ tasks, options: {} }))).toEqual(["a"]);
  });
});

describe("M3: the ready status of an automatic status is an open status", () => {
  it("offers no done or closed status, built-in or the board's own, and no automatic one", () => {
    const ids = readyStatusChoices(STATUSES as never).map((c) => c.id);
    for (const id of ["completed", "submitted", "skipped", "canceled", "aborted", "sent", "handed-in", "waiting-on-ielts"]) {
      expect(ids).not.toContain(id);
    }
    expect(ids).toEqual(expect.arrayContaining(["not-started", "in-progress", "waiting", "on-hold", "blocked", "apply-now", "unused"]));
  });

  it("the editor's ready-status picker lists only those", () => {
    function Harness() {
      const [current, setCurrent] = useState(plan());
      return <BoardStatusesEditor plan={current} onCommit={setCurrent} />;
    }
    act(() => root.render(<Harness />));
    const form = container.querySelector<HTMLFormElement>('form[aria-label="Add a status"]')!;
    const auto = form.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (auto && !auto.checked) act(() => auto.click());
    const ready = form.querySelector<HTMLSelectElement>(".board-statuses-auto label select");
    expect(ready).toBeTruthy();
    const values = Array.from(ready!.options).map((o) => o.value);
    expect(values).not.toContain("completed");
    expect(values).not.toContain("sent");
    expect(values).toContain("apply-now");
  });
});
