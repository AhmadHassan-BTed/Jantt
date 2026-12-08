import { describe, it, expect } from "vitest";
import {
  formatResolvedStatusLabel,
  getLogicStatus,
  getStatusRegistry,
  makeStatusId,
  normalizePlanStatuses,
  resolveTaskStatus,
  rowsUsingStatus,
  statusesReferencing,
  toLogicTask,
  BUILTIN_STATUS_CATEGORY,
  MAX_CUSTOM_STATUSES
} from "../src/custom-status";
import { WORKFLOW_STATUS_OPTIONS } from "../src/status";

const OWNER_STATUSES = [
  { id: "apply-now", label: "Apply now", color: "#16A34A", category: "active" },
  { id: "waiting-ielts", label: "Waiting on IELTS", color: "#F59E0B", category: "waiting", auto: { readyStatus: "apply-now", gates: ["gate-ielts-result"] } },
  { id: "waiting-prof", label: "Waiting for professor", color: "#6366F1", category: "waiting" },
  { id: "applied", label: "Applied", color: "#2563EB", category: "done", base: "submitted" },
  { id: "later", label: "Later", color: "#94A3B8", category: "todo" },
  { id: "missed-closed", label: "Missed or closed", color: "#78716C", category: "closed" }
];

const tasksMap = (tasks: Array<Record<string, unknown>>) => new Map(tasks.map((t) => [t.id as string, t]));

describe("normalizePlanStatuses", () => {
  it("keeps valid entries in order and fills a missing base from the category", () => {
    const defs = normalizePlanStatuses(OWNER_STATUSES);
    expect(defs.map((d) => d.id)).toEqual(OWNER_STATUSES.map((s) => s.id));
    expect(defs[3].base).toBe("submitted");
    const reg = getStatusRegistry({ meta: { statuses: OWNER_STATUSES } });
    expect(reg.get("apply-now")?.base).toBe("in-progress");
    expect(reg.get("later")?.base).toBe("not-started");
    expect(reg.get("missed-closed")?.base).toBe("canceled");
    expect(reg.get("waiting-ielts")?.auto).toEqual({ readyStatus: "apply-now", gates: ["gate-ielts-result"] });
  });

  it("reads the index-keyed object the database returns for an array", () => {
    const asObject = { "1": OWNER_STATUSES[1], "0": OWNER_STATUSES[0], "10": OWNER_STATUSES[2] };
    expect(normalizePlanStatuses(asObject).map((d) => d.id)).toEqual(["apply-now", "waiting-ielts", "waiting-prof"]);
    expect(normalizePlanStatuses({ a: OWNER_STATUSES[0] })).toEqual([]);
  });

  it("drops bad, duplicate and reserved entries and repairs color and base", () => {
    const defs = normalizePlanStatuses([
      null,
      "x",
      { id: "completed", label: "Shadow", category: "done" },
      { id: "done", label: "Alias", category: "done" },
      { id: "Bad Id", label: "x", category: "todo" },
      { id: "ok", label: "  ", category: "todo" },
      { id: "nocat", label: "No cat", category: "finished" },
      { id: "ok", label: "Ok", color: "red;background:url(x)", category: "todo", base: "completed" },
      { id: "ok", label: "Dup", category: "todo" }
    ]);
    expect(defs).toEqual([{ id: "ok", label: "Ok", color: "#64748B", category: "todo" }]);
  });

  it("caps the number of statuses and the label length", () => {
    const many = Array.from({ length: MAX_CUSTOM_STATUSES + 5 }, (_, i) => ({ id: `s${i}`, label: "L".repeat(100), category: "todo" }));
    const defs = normalizePlanStatuses(many);
    expect(defs).toHaveLength(MAX_CUSTOM_STATUSES);
    expect(defs[0].label).toHaveLength(60);
  });

  it("turns an automatic status with a bad target into a plain one", () => {
    const defs = normalizePlanStatuses([
      { id: "a", label: "A", category: "waiting", auto: { readyStatus: "a" } },
      { id: "b", label: "B", category: "waiting", auto: { readyStatus: "nope" } },
      { id: "c", label: "C", category: "waiting", auto: { readyStatus: "d" } },
      { id: "d", label: "D", category: "waiting", auto: { readyStatus: "in-progress" } }
    ]);
    expect(defs.map((d) => [d.id, d.auto?.readyStatus ?? null])).toEqual([
      ["a", null],
      ["b", null],
      ["c", null],
      ["d", "in-progress"]
    ]);
  });

  it("is empty for old plans", () => {
    expect(normalizePlanStatuses(undefined)).toEqual([]);
    expect(getStatusRegistry({}).options).toHaveLength(WORKFLOW_STATUS_OPTIONS.length);
    expect(getStatusRegistry(null).custom).toEqual([]);
  });
});

describe("registry and logic status", () => {
  const reg = getStatusRegistry({ meta: { statuses: OWNER_STATUSES } });

  it("lists built-ins first, then the board's statuses", () => {
    expect(reg.options.slice(0, WORKFLOW_STATUS_OPTIONS.length).map((o) => o.id)).toEqual(WORKFLOW_STATUS_OPTIONS.map((o) => o.id));
    expect(reg.custom.map((o) => o.id)).toEqual(OWNER_STATUSES.map((s) => s.id));
  });

  it("gives every built-in a category", () => {
    for (const o of WORKFLOW_STATUS_OPTIONS) expect(BUILTIN_STATUS_CATEGORY[o.id]).toBeDefined();
    expect(reg.get("done")?.id).toBe("completed");
    expect(reg.get("cancelled")?.id).toBe("canceled");
  });

  it("maps custom to base and unknown to not-started", () => {
    expect(getLogicStatus("applied", reg)).toBe("submitted");
    expect(getLogicStatus("in-progress", reg)).toBe("in-progress");
    expect(getLogicStatus("removed-status", reg)).toBe("not-started");
    expect(getLogicStatus(undefined, reg)).toBe("not-started");
  });

  it("toLogicTask returns the same object for built-ins and a copy for custom ones", () => {
    const builtin = { id: "x", status: "completed" };
    expect(toLogicTask(builtin, reg)).toBe(builtin);
    const custom = { id: "y", status: "apply-now", progress: 0.3 };
    const view = toLogicTask(custom, reg);
    expect(view).not.toBe(custom);
    expect(view).toEqual({ id: "y", status: "in-progress", progress: 0.3 });
    expect(custom.status).toBe("apply-now");
    expect(toLogicTask({ status: "gone" }, reg).status).toBe("not-started");
  });

  it("caches the registry per statuses value", () => {
    const plan = { meta: { statuses: OWNER_STATUSES } };
    expect(getStatusRegistry(plan)).toBe(getStatusRegistry(plan));
  });
});

describe("resolveTaskStatus: automatic until ready", () => {
  const reg = getStatusRegistry({ meta: { statuses: OWNER_STATUSES } });

  it("waits on the gate row and names it", () => {
    const tasks = [
      { id: "gate-ielts-result", label: "IELTS result", status: "in-progress" },
      { id: "app-x", label: "Apply X", status: "waiting-ielts" }
    ];
    const r = resolveTaskStatus(tasks[1], reg, tasksMap(tasks));
    expect(r.id).toBe("waiting-ielts");
    expect(r.automatic).toBe(true);
    expect(r.blockers).toEqual([{ id: "gate-ielts-result", label: "IELTS result" }]);
    expect(formatResolvedStatusLabel(r)).toBe("Waiting on IELTS (IELTS result)");
  });

  it("turns to Apply now by itself when the gate is completed (or 100%)", () => {
    for (const gate of [{ status: "completed" }, { status: "done" }, { status: "in-progress", progress: 1 }]) {
      const tasks = [{ id: "gate-ielts-result", label: "IELTS result", ...gate }, { id: "app-x", status: "waiting-ielts" }];
      const r = resolveTaskStatus(tasks[1], reg, tasksMap(tasks));
      expect(r.id).toBe("apply-now");
      expect(r.label).toBe("Apply now");
      expect(r.base).toBe("in-progress");
      expect(r.storedId).toBe("waiting-ielts");
      expect(r.blockers).toEqual([]);
    }
  });

  it("a gate with a custom done status counts as done", () => {
    const tasks = [{ id: "gate-ielts-result", status: "applied-done" }, { id: "app-x", status: "waiting-ielts" }];
    const reg2 = getStatusRegistry({ meta: { statuses: [...OWNER_STATUSES, { id: "applied-done", label: "Got it", category: "done" }] } });
    expect(resolveTaskStatus(tasks[1], reg2, tasksMap(tasks)).id).toBe("apply-now");
  });

  it("a missing or deleted gate keeps it waiting", () => {
    expect(resolveTaskStatus({ id: "a", status: "waiting-ielts" }, reg, new Map()).blockers).toEqual([
      { id: "gate-ielts-result", label: "gate-ielts-result" }
    ]);
    const tasks = [{ id: "gate-ielts-result", status: "completed", _deleted: true }];
    expect(resolveTaskStatus({ id: "a", status: "waiting-ielts" }, reg, tasksMap(tasks)).id).toBe("waiting-ielts");
  });

  it("without gates uses the row's predecessors through the dependency engine", () => {
    const statuses = [
      { id: "go", label: "Go", category: "active" },
      { id: "hold", label: "Hold", category: "waiting", auto: { readyStatus: "go" } }
    ];
    const r2 = getStatusRegistry({ meta: { statuses } });
    const tasks = [
      { id: "p1", label: "P1", status: "completed" },
      { id: "p2", label: "P2", status: "in-progress" },
      { id: "row", status: "hold", dependsOn: "p1, p2" }
    ];
    const r = resolveTaskStatus(tasks[2], r2, tasksMap(tasks));
    expect(r.id).toBe("hold");
    expect(r.blockers.map((b) => b.id)).toEqual(["p2"]);
    tasks[1].status = "completed";
    expect(resolveTaskStatus(tasks[2], r2, tasksMap(tasks)).id).toBe("go");
    // SS link: started is enough
    const ss = [{ id: "p", status: "in-progress" }, { id: "row", status: "hold", dependsOn: "p:SS" }];
    expect(resolveTaskStatus(ss[1], r2, tasksMap(ss)).id).toBe("go");
    // no predecessors at all: stays waiting
    expect(resolveTaskStatus({ id: "solo", status: "hold" }, r2, new Map()).id).toBe("hold");
  });

  it("accepts a plain object as the task lookup", () => {
    const r = resolveTaskStatus({ id: "a", status: "waiting-ielts" }, reg, { "gate-ielts-result": { id: "gate-ielts-result", status: "completed" } });
    expect(r.id).toBe("apply-now");
  });

  it("unknown stored status falls back safely", () => {
    const r = resolveTaskStatus({ id: "a", status: "deleted-status" }, reg, new Map());
    expect(r).toMatchObject({ id: "deleted-status", label: "deleted-status", known: false, base: "not-started", category: "todo" });
    expect(resolveTaskStatus({ id: "a" }, reg, new Map())).toMatchObject({ id: "not-started", known: true });
  });

  it("formats several blockers with a count", () => {
    const r = { label: "W", blockers: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }] } as never;
    expect(formatResolvedStatusLabel(r)).toBe("W (A, B +1)");
  });
});

describe("helpers", () => {
  it("makes ids from labels, unique and never a built-in", () => {
    expect(makeStatusId("Waiting on IELTS")).toBe("waiting-on-ielts");
    expect(makeStatusId("Completed")).toBe("completed-2");
    expect(makeStatusId("Apply now", ["apply-now"])).toBe("apply-now-2");
    expect(makeStatusId("!!!")).toBe("status");
  });

  it("finds rows and statuses using a status", () => {
    const tasks = [{ id: "a", status: "later" }, { id: "b", status: "later", _deleted: true }, { id: "c", status: "x" }];
    expect(rowsUsingStatus(tasks, "later")).toEqual(["a"]);
    expect(statusesReferencing(normalizePlanStatuses(OWNER_STATUSES), "apply-now")).toEqual(["waiting-ielts"]);
  });
});
