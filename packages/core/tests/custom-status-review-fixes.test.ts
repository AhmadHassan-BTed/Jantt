import { describe, it, expect } from "vitest";
import { getStatusRegistry, normalizePlanStatuses, resolveTaskStatus } from "../src/custom-status";
import { syncTaskProgressAndStatus, isTaskDone } from "../src/utils";
import { executeScheduleWorkerRequest } from "../src/worker";

const statuses = [
  { id: "sent", label: "Sent", category: "done" },
  { id: "go", label: "Go", category: "active" }
];

describe("review B1: an unknown status never has its progress guessed", () => {
  it("a finished row moved to a custom done status without the registry keeps 100%", () => {
    const out = syncTaskProgressAndStatus({ status: "sent" }, { status: "completed", progress: 1 });
    expect(out).toEqual({ status: "sent" });
    expect(isTaskDone({ status: "sent", progress: 1 })).toBe(true);
  });
  it("a progress given with the unknown status is kept", () => {
    expect(syncTaskProgressAndStatus({ status: "sent", progress: 0.4 }, { status: "completed", progress: 1 })).toEqual({ status: "sent", progress: 0.4 });
  });
  it("with the registry a custom done status goes to 100%", () => {
    const reg = getStatusRegistry({ meta: { statuses } });
    expect(syncTaskProgressAndStatus({ status: "sent" }, { status: "in-progress", progress: 0.3 }, reg).progress).toBe(1);
  });
  it("built-ins are unchanged (canceled from 100% resets, blocked re-opens at 75%)", () => {
    expect(syncTaskProgressAndStatus({ status: "canceled" }, { status: "completed", progress: 1 }).progress).toBe(0);
    expect(syncTaskProgressAndStatus({ status: "blocked" }, { status: "completed", progress: 1 }).progress).toBe(0.75);
  });
});

describe("review M3: a ready status must be open", () => {
  it("drops auto when the ready status is done or closed (built-in or custom)", () => {
    const defs = normalizePlanStatuses([
      ...statuses,
      { id: "a1", label: "A1", category: "waiting", auto: { readyStatus: "completed" } },
      { id: "a2", label: "A2", category: "waiting", auto: { readyStatus: "canceled" } },
      { id: "a3", label: "A3", category: "waiting", auto: { readyStatus: "sent" } },
      { id: "a4", label: "A4", category: "waiting", auto: { readyStatus: "submitted" } },
      { id: "a5", label: "A5", category: "waiting", auto: { readyStatus: "go" } },
      { id: "a6", label: "A6", category: "waiting", auto: { readyStatus: "not-started" } }
    ]);
    expect(Object.fromEntries(defs.filter((d) => d.id.startsWith("a")).map((d) => [d.id, d.auto?.readyStatus ?? null]))).toEqual({
      a1: null, a2: null, a3: null, a4: null, a5: "go", a6: "not-started"
    });
  });
  it("so a row shown as done is also done for the engines", () => {
    const reg = getStatusRegistry({ meta: { statuses: [{ id: "aw", label: "Awaiting", category: "waiting", auto: { readyStatus: "completed", gates: ["g0"] } }] } });
    const tasks = new Map([["g0", { id: "g0", status: "completed" }]]);
    const r = resolveTaskStatus({ id: "g", status: "aw" }, reg, tasks);
    expect(r.id).toBe("aw");
    expect(r.automatic).toBe(false);
  });
});

describe("review M2: the worker reads the plan's statuses", () => {
  it("Monte Carlo through the worker treats a custom done status as done", () => {
    const plan = {
      meta: { statuses },
      categories: { c: { label: "C", color: "#38BDF8" } },
      tasks: [{ id: "t1", label: "T1", category: "c", start: "2026-01-01", end: "2026-01-10", status: "sent" }]
    };
    const withMeta = executeScheduleWorkerRequest({ id: 1, type: "RUN_MONTE_CARLO", payload: { input: plan, options: { iterations: 50, seed: 1 } } } as never) as { success: boolean; result: unknown };
    const bare = executeScheduleWorkerRequest({ id: 2, type: "RUN_MONTE_CARLO", payload: { input: plan.tasks, options: { iterations: 50, seed: 1 } } } as never) as { success: boolean; result: unknown };
    expect(withMeta.success).toBe(true);
    expect(bare.success).toBe(true);
    expect(JSON.stringify(withMeta.result)).not.toBe(JSON.stringify(bare.result));
  });
});
