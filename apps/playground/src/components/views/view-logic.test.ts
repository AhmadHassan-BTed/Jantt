import { describe, it, expect } from "vitest";
import { getStatusRegistry, type Task } from "@jantt/core";
import { buildBoardStatuses, withPlanStatuses } from "../../board-statuses";
import { applyTaskStatus, getKanbanColumn, getStatusValue } from "./KanbanView";
import { removeDependencyOn } from "./TasksView";
import { formatFloatLabel } from "./BudgetKpiView";
import { computePlannedValueSeries } from "./EvmSCurveChart";
import { formatMoney, getPlanCurrency } from "./EvmKpiCards";

const task = (overrides: Partial<Task>): Task => ({
  id: "T",
  category: "x",
  start: "2026-01-01",
  end: "2026-01-11",
  ...overrides
});

describe("Kanban / Tasks status helpers", () => {
  it("places every status in a column, including blocked, done and unknown values", () => {
    expect(getKanbanColumn(task({ status: "blocked" }))).toBe("blocked");
    expect(getKanbanColumn(task({ status: "done" }))).toBe("completed");
    expect(getKanbanColumn(task({ status: "in-progress", progress: 1 }))).toBe("completed");
    expect(getKanbanColumn(task({ status: "waiting" }))).toBe("waiting");
    expect(getKanbanColumn(task({ status: "on-hold" }))).toBe("on-hold");
    expect(getKanbanColumn(task({ status: "attention-needed" }))).toBe("attention-needed");
    expect(getKanbanColumn(task({ status: "skipped" }))).toBe("skipped");
    expect(getKanbanColumn(task({ status: "canceled" }))).toBe("canceled");
    expect(getKanbanColumn(task({ status: "cancelled" }))).toBe("canceled");
    expect(getKanbanColumn(task({ status: "aborted" }))).toBe("aborted");
    expect(getKanbanColumn(task({ status: "archived" }))).toBe("not-started");
    expect(getKanbanColumn(task({}))).toBe("not-started");
  });

  it("normalises select values but keeps unknown statuses visible", () => {
    expect(getStatusValue(task({ status: "done" }))).toBe("completed");
    expect(getStatusValue(task({ status: "in-progress", progress: 1 }))).toBe("completed");
    expect(getStatusValue(task({ status: "waiting" }))).toBe("waiting");
    expect(getStatusValue(task({ status: "on-hold" }))).toBe("on-hold");
    expect(getStatusValue(task({ status: "attention-needed" }))).toBe("attention-needed");
    expect(getStatusValue(task({ status: "skipped" }))).toBe("skipped");
    expect(getStatusValue(task({ status: "canceled" }))).toBe("canceled");
    expect(getStatusValue(task({ status: "cancelled" }))).toBe("canceled");
    expect(getStatusValue(task({ status: "aborted" }))).toBe("aborted");
    expect(getStatusValue(task({ status: "archived" }))).toBe("archived");
    expect(getStatusValue(task({ status: "" }))).toBe("not-started");
  });

  it("re-opening a completed task really re-opens it", () => {
    const done = task({ id: "A", status: "completed", progress: 1 });
    for (const status of ["in-progress", "waiting", "on-hold", "attention-needed", "submitted", "blocked", "skipped", "canceled", "aborted"]) {
      const [moved] = applyTaskStatus([done], "A", status);
      expect(moved.status).toBe(status);
      expect(moved.progress).toBeLessThan(1);
      expect(getKanbanColumn(moved)).toBe(status);
    }
    const [completed] = applyTaskStatus([task({ id: "A", progress: 0.2 })], "A", "completed");
    expect(completed.progress).toBe(1);
  });

  it("leaves other tasks untouched (same references)", () => {
    const other = task({ id: "B" });
    const [, sameOther] = applyTaskStatus([task({ id: "A" }), other], "A", "completed");
    expect(sameOther).toBe(other);
  });
});

describe("Kanban / Tasks status helpers with a board's own statuses", () => {
  const statuses = [
    { id: "sent", label: "Sent", color: "#22C55E", category: "done", base: "submitted" },
    { id: "parked", label: "Parked", color: "#64748B", category: "closed" },
    { id: "go", label: "Go", color: "#16A34A", category: "active" },
    // A ready status is an open status (a done or closed one is dropped on read).
    { id: "wait-a", label: "Wait on A", color: "#F59E0B", category: "waiting", auto: { readyStatus: "go" } }
  ];
  const plan = (tasks: Task[]) => ({ meta: { title: "x", statuses }, tasks }) as unknown as Parameters<typeof buildBoardStatuses>[0];
  const registry = getStatusRegistry(plan([]));

  it("keeps a board status on the select, even on finished work, and sets progress from its base", () => {
    expect(getStatusValue(task({ status: "sent", progress: 1 }), registry)).toBe("sent");
    expect(getStatusValue(task({ status: "sent", progress: 1 }))).toBe("completed");
    const [sent] = applyTaskStatus([task({ id: "A", progress: 0.2 })], "A", "sent", registry);
    expect(sent.status).toBe("sent");
    expect(sent.progress).toBeGreaterThanOrEqual(0.75);
    expect(sent.progress).toBeLessThan(1);
    const [parked] = applyTaskStatus([task({ id: "A", progress: 1 })], "A", "parked", registry);
    expect(parked.status).toBe("parked");
    expect(parked.progress).toBe(0);
  });

  it("places a board status in its own column and an automatic one where it resolves", () => {
    const a = task({ id: "A", status: "in-progress" });
    const b = task({ id: "B", status: "wait-a", dependsOn: ["A"] });
    const waiting = buildBoardStatuses(plan([a, b]));
    expect(getKanbanColumn(task({ status: "parked" }), waiting)).toBe("parked");
    expect(getKanbanColumn(b, waiting)).toBe("wait-a");
    const ready = buildBoardStatuses(plan([{ ...a, status: "completed", progress: 1 }, b]));
    expect(getKanbanColumn(b, ready)).toBe("go");
    // Without the board's statuses, an unknown status still lands in To Do.
    expect(getKanbanColumn(task({ status: "parked" }))).toBe("not-started");
  });

  it("withPlanStatuses cleans the list and drops an empty one", () => {
    const base = plan([]) as unknown as Parameters<typeof withPlanStatuses>[0];
    const next = withPlanStatuses(base, [...statuses, { id: "Bad Id", label: "x", color: "#000", category: "todo" }] as never);
    expect((next.meta?.statuses as unknown[]).length).toBe(statuses.length);
    expect(withPlanStatuses(base, []).meta).not.toHaveProperty("statuses");
  });
});

describe("removeDependencyOn", () => {
  it("removes only links to the deleted task and preserves types and lags", () => {
    expect(removeDependencyOn(["X:SS+2d", { id: "Y", type: "FF", lag: 1 }, "Z"], "Z")).toEqual([
      "X:SS+2d",
      { id: "Y", type: "FF", lag: 1 }
    ]);
    expect(removeDependencyOn("X:SS+2d, Z", "Z")).toBe("X:SS+2d");
    expect(removeDependencyOn({ id: "Z", type: "SS" }, "Z")).toBeNull();
  });

  it("returns the same value when nothing references the deleted task", () => {
    const deps = ["X:SS+2d"];
    expect(removeDependencyOn(deps, "Z")).toBe(deps);
    expect(removeDependencyOn(undefined, "Z")).toBeUndefined();
    expect(removeDependencyOn(null, "Z")).toBeNull();
  });
});

describe("formatFloatLabel", () => {
  it("is driven by the float value, not the critical flag", () => {
    expect(formatFloatLabel(-5)).toBe("5d past target");
    expect(formatFloatLabel(0)).toBe("0d (Bottleneck)");
    expect(formatFloatLabel(4)).toBe("4d buffer");
  });
});

describe("computePlannedValueSeries", () => {
  it("ends exactly on the last finish with PV equal to the total budget", () => {
    const series = computePlannedValueSeries([
      task({ id: "A", start: "2026-01-01", end: "2026-01-11", estimatedCost: 1000 }),
      task({ id: "B", start: "2026-01-05", end: "2026-02-17", estimatedCost: 500 })
    ])!;
    const last = series.points[series.points.length - 1];
    expect(last.date).toBe("2026-02-17");
    expect(last.dayIndex).toBe(series.totalDays);
    expect(last.pv).toBe(1500);
    expect(series.bac).toBe(1500);
    expect(series.points[0].pv).toBe(0);
    for (let i = 1; i < series.points.length; i++) {
      expect(series.points[i].pv).toBeGreaterThanOrEqual(series.points[i - 1].pv);
      expect(series.points[i].dayIndex).toBeGreaterThan(series.points[i - 1].dayIndex);
    }
  });

  it("never invents a budget and tolerates malformed costs", () => {
    const series = computePlannedValueSeries([
      task({ id: "A" }),
      task({ id: "B", estimatedCost: "5,000" as unknown as number }),
      task({ id: "C", estimatedCost: Number.NaN })
    ])!;
    expect(series.bac).toBe(0);
    expect(series.points.every((p) => p.pv === 0)).toBe(true);
  });

  it("ignores deleted tasks and tasks without valid dates", () => {
    expect(computePlannedValueSeries([task({ _deleted: true }), task({ start: "nope" })])).toBeNull();
  });
});

describe("money formatting", () => {
  it("renders negatives and non-finite values sensibly", () => {
    // The sign leads (locale-dependent grouping), never "$-1,234".
    expect(formatMoney(-1234, "USD")).toMatch(/^[-−]/);
    expect(formatMoney(Number.NaN)).toBe("—");
    expect(formatMoney(50, "USD", true)).toContain("+");
  });

  it("reads a valid ISO currency from the plan and falls back to USD", () => {
    expect(getPlanCurrency({ meta: { title: "x", currency: "eur" } })).toBe("EUR");
    expect(getPlanCurrency({ meta: { title: "x", currency: "euros" } })).toBe("USD");
    expect(getPlanCurrency(null)).toBe("USD");
    expect(formatMoney(10, "EUR")).toMatch(/€/);
  });
});
