import { describe, it, expect } from "vitest";
import { getStatusRegistry } from "../src/custom-status";
import { isTaskDone, reconcileTaskStatusAndProgress, syncTaskProgressAndStatus } from "../src/utils";
import { calculateEVM } from "../src/evm";
import { auditScheduleIntegrity } from "../src/schedule-health";
import { calculateCriticalPath } from "../src/cpm";
import { runMonteCarloSimulation } from "../src/monte-carlo";
import { detectOverAllocations, levelResources } from "../src/resource-leveler";
import { buildAutoColorPlanContext } from "../src/auto-color";
import { validate } from "../src/validator";
import { cleanPlanForSharing, compressPlanToUrlPayload, decompressPlanFromUrlPayload } from "../src/share-coder";
import { collectPlanAttributes, compileTaskFilterEvaluator, getTaskFilterStatusId } from "../src/task-filter";
import type { JanttData, Task } from "../src/types";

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

describe("auto-color with custom statuses", () => {
  const plan = (tasks: Task[], statuses: unknown = BOARD_STATUSES): JanttData =>
    ({ meta: { statuses }, categories: {}, tasks }) as unknown as JanttData;

  it("colors custom statuses with the board's color and orders the legend after the built-ins", () => {
    const data = plan([
      { id: "a", category: "x", start: "2026-01-01", end: "2026-01-02", status: "later" },
      { id: "b", category: "x", start: "2026-01-01", end: "2026-01-02", status: "apply-now" },
      { id: "c", category: "x", start: "2026-01-01", end: "2026-01-02", status: "in-progress" },
      { id: "d", category: "x", start: "2026-01-01", end: "2026-01-02", status: "got-it" },
      { id: "e", category: "x", start: "2026-01-01", end: "2026-01-02", status: "gone-status" }
    ]);
    const ctx = buildAutoColorPlanContext(data, { strategy: "status", muteCompleted: true, soonDays: 7 });
    const b = ctx.resolve(data.tasks[1]);
    expect(b.fillColor).toBe("#16A34A");
    expect(b.legendId).toBe("status:apply-now");
    expect(b.legendLabel).toBe("Apply now");
    expect(ctx.resolve(data.tasks[3]).isMutedCompleted).toBe(true); // base completed
    expect(ctx.resolve(data.tasks[4]).legendLabel).toBe("gone-status"); // unknown keeps raw text
    expect(ctx.legend.map((l) => l.id)).toEqual([
      "status:in-progress",
      "status:apply-now",
      "status:later",
      "status:gone-status",
      "done:muted"
    ]);
  });

  it("an automatic status shows the resolved status and names the blocking row", () => {
    const gate = { id: "g", label: "IELTS result", category: "x", start: "2026-01-01", end: "2026-01-02", status: "in-progress" } as Task;
    const row = { id: "r", category: "x", start: "2026-01-03", end: "2026-01-04", status: "waiting-ielts", dependsOn: "g" } as Task;
    const waiting = buildAutoColorPlanContext(plan([gate, row]), { strategy: "status", muteCompleted: true, soonDays: 7 });
    expect(waiting.resolve(row).legendId).toBe("status:waiting-ielts");
    expect(waiting.resolve(row).reason).toBe("Status: Waiting on IELTS (IELTS result)");
    const doneGate = { ...gate, status: "completed" };
    const ready = buildAutoColorPlanContext(plan([doneGate, row]), { strategy: "status", muteCompleted: true, soonDays: 7 });
    expect(ready.resolve(row).legendId).toBe("status:apply-now");
    expect(ready.resolve(row).fillColor).toBe("#16A34A");
  });

  it("the dependency lens treats a custom done predecessor as done and a custom blocked base as blocked", () => {
    const statuses = [...BOARD_STATUSES, { id: "stuck", label: "Stuck", color: "#000000", category: "waiting", base: "blocked" }];
    const data = plan(
      [
        { id: "a", category: "x", start: "2026-01-01", end: "2026-01-02", status: "got-it" },
        { id: "b", category: "x", start: "2026-01-03", end: "2026-01-04", dependsOn: "a" },
        { id: "c", category: "x", start: "2026-03-03", end: "2026-03-04", status: "stuck" }
      ],
      statuses
    );
    const ctx = buildAutoColorPlanContext(data, { strategy: "dependency", muteCompleted: false, soonDays: 7 });
    expect(ctx.resolve(data.tasks[1]).reason).not.toMatch(/Waiting on/);
    expect(ctx.resolve(data.tasks[2]).legendId).toBe("dep:blocked");
  });

  it("a plan without statuses colors exactly as before", () => {
    const data = { categories: {}, tasks: [{ id: "a", category: "x", start: "2026-01-01", end: "2026-01-02", status: "weird" }] } as unknown as JanttData;
    const r = buildAutoColorPlanContext(data, { strategy: "status", muteCompleted: true, soonDays: 7 }).resolve(data.tasks[0]);
    expect(r).toMatchObject({ legendId: "status:weird", legendLabel: "weird", fillColor: "#64748B", reason: "Status: weird" });
  });
});

describe("task filter with custom statuses", () => {
  const gate = { id: "g", label: "IELTS result", category: "x", start: "2026-01-01", end: "2026-01-02", status: "in-progress" } as Task;
  const auto = { id: "r", category: "x", start: "2026-01-03", end: "2026-01-04", status: "waiting-ielts", dependsOn: "g" } as Task;
  const custom = { id: "c", category: "x", start: "2026-01-03", end: "2026-01-04", status: "apply-now" } as Task;
  const doneCustom = { id: "d", category: "x", start: "2026-01-03", end: "2026-01-04", status: "got-it" } as Task;
  const unknown = { id: "u", category: "x", start: "2026-01-03", end: "2026-01-04", status: "gone-status" } as Task;

  it("matches custom ids and the resolved automatic status", () => {
    const tasks = [gate, auto, custom, doneCustom, unknown];
    const tasksById = new Map(tasks.map((t) => [t.id, t] as const));
    const ev = (statuses: string[]) =>
      compileTaskFilterEvaluator({ includeAttributes: { statuses }, statusRegistry: registry, tasksById });
    expect(tasks.filter((t) => ev(["apply-now"]).passes(t)).map((t) => t.id)).toEqual(["c"]);
    expect(tasks.filter((t) => ev(["waiting-ielts"]).passes(t)).map((t) => t.id)).toEqual(["r"]);
    expect(tasks.filter((t) => ev(["got-it"]).passes(t)).map((t) => t.id)).toEqual(["d"]);
    expect(tasks.filter((t) => ev(["gone-status"]).passes(t)).map((t) => t.id)).toEqual(["u"]);

    const readyMap = new Map(tasksById);
    readyMap.set("g", { ...gate, status: "completed" });
    expect(getTaskFilterStatusId(auto, registry, readyMap)).toBe("apply-now");
    const readyEv = compileTaskFilterEvaluator({ includeAttributes: { statuses: ["apply-now"] }, statusRegistry: registry, tasksById: readyMap });
    expect(readyEv.passes(auto)).toBe(true);
  });

  it("without a registry, filters behave as before", () => {
    expect(getTaskFilterStatusId(custom)).toBe("apply-now");
    expect(getTaskFilterStatusId({ ...custom, progress: 1 })).toBe("completed");
    expect(getTaskFilterStatusId({ ...gate, status: "done" })).toBe("completed");
    expect(getTaskFilterStatusId({ ...gate, status: "done" }, registry)).toBe("completed");
  });

  it("the overdue date scope reads a custom done status as done", () => {
    const now = new Date("2026-02-01T12:00:00");
    const ev = (statusRegistry?: typeof registry) =>
      compileTaskFilterEvaluator({ exclusions: { dateScope: { mode: "overdue" } }, now, statusRegistry });
    expect(ev().isExcluded(doneCustom)).toBe(true);
    expect(ev(registry).isExcluded(doneCustom)).toBe(false);
  });

  it("status counts list custom statuses after the built-ins in board order", () => {
    const summary = collectPlanAttributes([gate, auto, custom, doneCustom, unknown, { ...unknown, id: "u2", progress: 1 }], null, registry);
    const ids = summary.statuses.map((s) => s.id);
    expect(ids.slice(0, 11)).toEqual([
      "not-started", "in-progress", "waiting", "on-hold", "attention-needed", "blocked", "submitted", "completed", "skipped", "canceled", "aborted"
    ]);
    expect(ids.slice(11)).toEqual(["apply-now", "waiting-ielts", "applied", "got-it", "later", "missed", "gone-status"]);
    const count = (id: string) => summary.statuses.find((s) => s.id === id)!.count;
    expect(count("apply-now")).toBe(1);
    expect(count("waiting-ielts")).toBe(1);
    expect(count("got-it")).toBe(1);
    expect(count("completed")).toBe(1);
    expect(summary.statuses.find((s) => s.id === "apply-now")!.label).toBe("Apply now");
  });

  it("status counts without a registry are unchanged", () => {
    const summary = collectPlanAttributes([gate, custom]);
    expect(summary.statuses.slice(11)).toEqual([{ id: "apply-now", label: "apply-now", color: "#64748B", count: 1 }]);
  });
});

describe("validator and share links with custom statuses", () => {
  const base = (extra: Record<string, unknown>, status = "apply-now") => ({
    meta: { title: "Board", ...extra },
    categories: { x: { label: "X", color: "#3B82F6" } },
    tasks: [{ id: "a", category: "x", start: "2026-01-01", end: "2026-01-02", status }]
  });

  it("accepts custom status ids defined in meta.statuses without warnings", () => {
    const result = validate(base({ statuses: BOARD_STATUSES }));
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it("warns (never errors) on a status defined nowhere", () => {
    const result = validate(base({}, "gone-status"));
    expect(result.valid).toBe(true);
    expect(result.warnings?.map((w) => [w.code, w.path])).toEqual([["UNKNOWN_STATUS", "tasks[0].status"]]);
    expect(validate(base({}, "done")).warnings).toEqual([]);
    expect(validate(base({}, "in-progress")).warnings).toEqual([]);
  });

  it("warns on bad meta.statuses entries and keeps the plan valid", () => {
    const result = validate(
      base({
        statuses: [
          { id: "apply-now", label: "Apply now", color: "red;x", category: "active", base: "completed" },
          { id: "apply-now", label: "Dup", category: "active" },
          { id: "completed", label: "Shadow", category: "done" },
          { id: "auto-bad", label: "Auto", category: "waiting", auto: { readyStatus: "auto-bad" } }
        ]
      })
    );
    expect(result.valid).toBe(true);
    expect(result.warnings?.map((w) => [w.code, w.path])).toEqual([
      ["INVALID_COLOR", "meta.statuses[0].color"],
      ["SCHEMA_MISMATCH", "meta.statuses[0].base"],
      ["SCHEMA_MISMATCH", "meta.statuses[1]"],
      ["SCHEMA_MISMATCH", "meta.statuses[2]"],
      ["SCHEMA_MISMATCH", "meta.statuses[3].auto"]
    ]);
    expect(validate(base({ statuses: "nope" }, "in-progress")).warnings?.map((w) => w.path)).toEqual(["meta.statuses"]);
  });

  it("share links keep meta.statuses and custom status values", () => {
    const plan = base({ statuses: BOARD_STATUSES }) as unknown as JanttData;
    const cleaned = cleanPlanForSharing(plan);
    expect(cleaned.meta?.statuses).toEqual(BOARD_STATUSES);
    expect(cleaned.tasks[0].status).toBe("apply-now");
    const decoded = decompressPlanFromUrlPayload(compressPlanToUrlPayload(plan));
    expect(decoded?.meta?.statuses).toEqual(BOARD_STATUSES);
    expect(decoded?.tasks[0].status).toBe("apply-now");
  });
});
