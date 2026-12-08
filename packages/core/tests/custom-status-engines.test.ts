import { describe, it, expect } from "vitest";
import { getStatusRegistry } from "../src/custom-status";
import { isTaskDone, reconcileTaskStatusAndProgress, syncTaskProgressAndStatus } from "../src/utils";
import { calculateEVM } from "../src/evm";
import { auditScheduleIntegrity } from "../src/schedule-health";
import { calculateCriticalPath } from "../src/cpm";
import { runMonteCarloSimulation } from "../src/monte-carlo";
import { detectOverAllocations, levelResources } from "../src/resource-leveler";
import type { Task } from "../src/types";

const BOARD_STATUSES = [
  { id: "apply-now", label: "Apply now", color: "#16A34A", category: "active" },
  { id: "waiting-ielts", label: "Waiting on IELTS", color: "#F59E0B", category: "waiting", auto: { readyStatus: "apply-now" } },
  { id: "applied", label: "Applied", color: "#2563EB", category: "done", base: "submitted" },
  { id: "got-it", label: "Got it", color: "#10B981", category: "done" },
  { id: "later", label: "Later", color: "#94A3B8", category: "todo" },
  { id: "missed", label: "Missed", color: "#78716C", category: "closed" }
];
const registry = getStatusRegistry({ meta: { statuses: BOARD_STATUSES } });

describe("progress rules with custom statuses", () => {
  it("reconcile never rewrites a custom or unknown status to completed", () => {
    expect(reconcileTaskStatusAndProgress({ status: "apply-now", progress: 1 })).toEqual({});
    expect(reconcileTaskStatusAndProgress({ status: "typo-status", progress: 1 })).toEqual({});
    expect(reconcileTaskStatusAndProgress({ status: "later", progress: 1 }, registry)).toEqual({});
    expect(reconcileTaskStatusAndProgress({ status: "missed", progress: 1 }, registry)).toEqual({});
    expect(reconcileTaskStatusAndProgress({ status: "typo-status", progress: 1 }, registry)).toEqual({});
  });

  it("reconcile applies the base's progress rule with the registry", () => {
    expect(reconcileTaskStatusAndProgress({ status: "got-it", progress: 0.2 }, registry)).toEqual({ progress: 1 });
    expect(reconcileTaskStatusAndProgress({ status: "got-it", progress: 1 }, registry)).toEqual({});
    expect(reconcileTaskStatusAndProgress({ status: "applied", progress: 0.1 }, registry)).toEqual({ progress: 0.75 });
    expect(reconcileTaskStatusAndProgress({ status: "applied", progress: 1 }, registry)).toEqual({ progress: 0.99 });
    expect(reconcileTaskStatusAndProgress({ status: "applied", progress: 0.8 }, registry)).toEqual({});
    expect(reconcileTaskStatusAndProgress({ status: "apply-now", progress: 1 }, registry)).toEqual({ progress: 0.99 });
    expect(reconcileTaskStatusAndProgress({ status: " later ", progress: 0.3 }, registry)).toEqual({ status: "later" });
  });

  it("built-in statuses reconcile exactly as before", () => {
    expect(reconcileTaskStatusAndProgress({ status: "in-progress", progress: 1 }, registry)).toEqual({ status: "completed", progress: 1 });
    expect(reconcileTaskStatusAndProgress({ status: "on-hold", progress: 1 })).toEqual({ status: "completed", progress: 1 });
    expect(reconcileTaskStatusAndProgress({ progress: 0.4 })).toEqual({ status: "in-progress", progress: 0.4 });
  });

  it("sync: setting a custom status uses its base's rule and keeps the id", () => {
    expect(syncTaskProgressAndStatus({ status: "got-it" }, { progress: 0.3 }, registry)).toEqual({ status: "got-it", progress: 1 });
    expect(syncTaskProgressAndStatus({ status: "applied" }, { progress: 0.2 }, registry)).toEqual({ status: "applied", progress: 0.75 });
    expect(syncTaskProgressAndStatus({ status: "apply-now" }, { progress: 1 }, registry)).toEqual({ status: "apply-now", progress: 0.25 });
    expect(syncTaskProgressAndStatus({ status: "later" }, { progress: 0.6 }, registry)).toEqual({ status: "later", progress: 0 });
    expect(syncTaskProgressAndStatus({ status: "missed" }, { status: "completed", progress: 1 }, registry)).toEqual({ status: "missed", progress: 0 });
  });

  it("sync: a progress change never rewrites a custom or unknown status", () => {
    expect(syncTaskProgressAndStatus({ progress: 1 }, { status: "apply-now" })).toEqual({ progress: 1 });
    expect(syncTaskProgressAndStatus({ progress: 0 }, { status: "apply-now" })).toEqual({ progress: 0 });
    expect(syncTaskProgressAndStatus({ progress: 1 }, { status: "apply-now" }, registry)).toEqual({ progress: 0.99 });
    expect(syncTaskProgressAndStatus({ progress: 0.3 }, { status: "applied" }, registry)).toEqual({ progress: 0.75 });
    expect(syncTaskProgressAndStatus({ progress: 0.3 }, { status: "got-it" }, registry)).toEqual({ progress: 1 });
    expect(syncTaskProgressAndStatus({ progress: 0.4 }, { status: "later" }, registry)).toEqual({ progress: 0.4 });
    // Built-ins unchanged
    expect(syncTaskProgressAndStatus({ progress: 1 }, { status: "in-progress" }, registry)).toEqual({ status: "completed", progress: 1 });
  });

  it("isTaskDone reads a custom status with base completed as done only with the registry", () => {
    expect(isTaskDone({ status: "got-it" })).toBe(false);
    expect(isTaskDone({ status: "got-it" }, registry)).toBe(true);
    expect(isTaskDone({ status: "applied" }, registry)).toBe(false);
    expect(isTaskDone({ status: "apply-now", progress: 1 }, registry)).toBe(true);
    expect(isTaskDone({ status: "completed" }, registry)).toBe(true);
  });
});

describe("engines read a custom status as its base", () => {
  const fixed = (d: number) => ({ optimistic: d, mostLikely: d, pessimistic: d });

  it("EVM counts a custom done status as completed only with the registry", () => {
    const tasks: Task[] = [
      { id: "a", category: "dev", start: "2026-01-01", end: "2026-01-10", status: "got-it" },
      { id: "b", category: "dev", start: "2026-01-01", end: "2026-01-10", status: "later" }
    ];
    const plain = calculateEVM(tasks, { statusDate: "2026-01-05" });
    expect(plain.taskCountCompleted).toBe(0);
    const withReg = calculateEVM(tasks, { statusDate: "2026-01-05", statusRegistry: registry });
    expect(withReg.taskCountCompleted).toBe(1);
    expect(withReg.taskCountNotStarted).toBe(1);
  });

  it("schedule health sees a custom done predecessor as done (no out-of-sequence issue)", () => {
    const tasks: Task[] = [
      { id: "a", category: "dev", start: "2026-01-01", end: "2026-01-10", status: "got-it" },
      { id: "b", category: "dev", start: "2026-01-12", end: "2026-01-20", status: "apply-now", dependsOn: "a" }
    ];
    const cpm = calculateCriticalPath(tasks);
    expect(auditScheduleIntegrity(tasks, cpm).outOfSequenceCount).toBe(0); // b reads not started
    const custom = [tasks[0], { ...tasks[1], progress: 0.3 }];
    expect(auditScheduleIntegrity(custom, cpm).outOfSequenceCount).toBe(1);
    expect(auditScheduleIntegrity(custom, cpm, { statusRegistry: registry }).outOfSequenceCount).toBe(0);
  });

  it("Monte Carlo anchors a row whose custom status means in-progress", () => {
    const plan: Task[] = [
      { id: "a", category: "dev", start: "2026-01-01", end: "2026-01-11", pert: fixed(15) } as Task,
      { id: "b", category: "dev", start: "2026-01-13", end: "2026-01-23", dependsOn: "a", status: "apply-now", pert: fixed(10) } as Task
    ];
    expect(runMonteCarloSimulation(plan, { iterations: 100, seed: 1, defaultGapDays: 2 }).percentiles.P50.durationDays).toBe(27);
    expect(
      runMonteCarloSimulation(plan, { iterations: 100, seed: 1, defaultGapDays: 2, statusRegistry: registry }).percentiles.P50.durationDays
    ).toBe(22);
  });

  it("the resource leveler drops a custom done row's load and keeps the stored status", () => {
    const tasks: Task[] = [
      { id: "t1", category: "dev", assignee: "alice", start: "2026-11-01", end: "2026-11-05", status: "got-it" },
      { id: "t2", category: "dev", assignee: "alice", start: "2026-11-02", end: "2026-11-06", status: "apply-now" }
    ];
    expect(detectOverAllocations(tasks).length).toBeGreaterThan(0);
    expect(detectOverAllocations(tasks, { statusRegistry: registry })).toHaveLength(0);
    const leveled = levelResources(tasks, { statusRegistry: registry });
    expect(leveled.tasks.map((t) => t.status)).toEqual(["got-it", "apply-now"]);
  });
});
