import { describe, it, expect } from "vitest";
import type { JanttData } from "@jantt/core";
import { stampLocalChanges } from "./useEditorState";
import { findOlderTaskValues, findRevivedTasks, findStaleDeletions } from "../firebase/stale-copy-guard";

const basePlan = (tasks: JanttData["tasks"]): JanttData => ({
  categories: { eng: { label: "Engineering", color: "#0EA5E9" } },
  tasks
});

describe("stampLocalChanges status and progress sync", () => {
  const opts = {
    peerId: "peer-1",
    nowIso: "2026-11-29T12:00:00.000Z",
    syncStatusProgress: true
  };

  it("auto-adjusts new tasks with 100% progress and stale status to completed", () => {
    const next = stampLocalChanges(
      basePlan([]),
      basePlan([
        {
          id: "t1",
          label: "Ship release",
          category: "eng",
          start: "2026-12-01",
          end: "2026-12-02",
          status: "in-progress",
          progress: 1
        },
        {
          id: "t2",
          label: "Wait on vendor",
          category: "eng",
          start: "2026-12-03",
          end: "2026-12-04",
          status: "on-hold",
          progress: 0.3
        },
        {
          id: "t3",
          label: "Fix regression",
          category: "eng",
          start: "2026-12-05",
          end: "2026-12-06",
          status: "attention-needed",
          progress: 0.6
        }
      ]),
      opts
    );

    expect(next.tasks.find((t) => t.id === "t1")?.status).toBe("completed");
    expect(next.tasks.find((t) => t.id === "t1")?.progress).toBe(1);
    expect(next.tasks.find((t) => t.id === "t2")?.status).toBe("on-hold");
    expect(next.tasks.find((t) => t.id === "t2")?.progress).toBe(0.3);
    expect(next.tasks.find((t) => t.id === "t3")?.status).toBe("attention-needed");
    expect(next.tasks.find((t) => t.id === "t3")?.progress).toBe(0.6);
  });

  it("auto-adjusts existing tasks to completed when progress becomes 1.0 even alongside an older status", () => {
    const prev = basePlan([
      {
        id: "t1",
        label: "Existing task",
        category: "eng",
        start: "2026-12-01",
        end: "2026-12-05",
        status: "attention-needed",
        progress: 0.5
      }
    ]);

    const next = stampLocalChanges(
      prev,
      basePlan([
        {
          id: "t1",
          label: "Existing task",
          category: "eng",
          start: "2026-12-01",
          end: "2026-12-05",
          status: "attention-needed",
          progress: 1
        }
      ]),
      opts
    );

    expect(next.tasks[0].status).toBe("completed");
    expect(next.tasks[0].progress).toBe(1);
  });

  it("heals an already-mismatched 100% task when touched in JSON or UI edits", () => {
    const prev = basePlan([
      {
        id: "t1",
        label: "Old label",
        category: "eng",
        start: "2026-12-01",
        end: "2026-12-05",
        status: "in-progress",
        progress: 1
      }
    ]);

    const next = stampLocalChanges(
      prev,
      basePlan([
        {
          id: "t1",
          label: "Updated label",
          category: "eng",
          start: "2026-12-01",
          end: "2026-12-05",
          status: "in-progress",
          progress: 1
        }
      ]),
      opts
    );

    expect(next.tasks[0].status).toBe("completed");
    expect(next.tasks[0].progress).toBe(1);
  });
});


describe("stampLocalChanges deletions", () => {
  const opts = { peerId: "peer-1", nowIso: "2026-12-04T10:00:00.000Z", syncStatusProgress: true };
  const task = (id: string) => ({ id, label: id, category: "eng", start: "2026-12-01", end: "2026-12-02" });

  it("records a tombstone for a task removed from the JSON", () => {
    const prev = basePlan([task("t1"), task("t2"), task("t3")]);
    const next = stampLocalChanges(prev, basePlan([task("t1"), task("t3")]), opts);
    expect(next.tasks.map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(next.meta?.tombstones).toEqual({
      t2: { deletedAt: "2026-12-04T10:00:00.000Z#peer-1", entityType: "task" }
    });
  });

  it("keeps existing tombstones and soft deletes, and adds none when nothing was removed", () => {
    const prev: JanttData = {
      ...basePlan([task("t1"), { ...task("t2"), _deleted: true }, task("t3")]),
      meta: { tombstones: { old: { deletedAt: "2026-01-01T00:00:00.000Z#x", entityType: "task" } } }
    };
    const kept = stampLocalChanges(prev, { ...prev, tasks: [prev.tasks[0], prev.tasks[2]] }, opts);
    // t2 was already soft-deleted: leaving it out of the JSON is not a new deletion.
    expect(kept.meta?.tombstones).toEqual(prev.meta?.tombstones);

    const explicit = {
      ...prev,
      tasks: [prev.tasks[0]],
      meta: { tombstones: { ...prev.meta!.tombstones, t3: { deletedAt: "2026-12-03T00:00:00.000Z#y" } } }
    };
    expect(stampLocalChanges(prev, explicit, opts).meta?.tombstones?.t3).toEqual({ deletedAt: "2026-12-03T00:00:00.000Z#y" });
  });
});

describe("stampLocalChanges field stamps", () => {
  const task = (extra: Record<string, unknown> = {}) =>
    ({ id: "t1", label: "Plan", category: "eng", start: "2026-12-01", end: "2026-12-02", ...extra }) as JanttData["tasks"][number];
  const opts = { peerId: "peer-1", nowIso: "2026-11-29T12:00:00.000Z", syncStatusProgress: false };

  it("stamps a changed field with this edit's time when that is later than the value it replaces", () => {
    const prev = basePlan([task({ fieldTimestamps: { label: "2026-11-29T11:00:00.000Z#peer-2" } })]);
    const next = stampLocalChanges(prev, basePlan([task({ label: "Renamed" })]), opts);
    expect(next.tasks[0].fieldTimestamps?.label).toBe("2026-11-29T12:00:00.000Z#peer-1");
  });

  it("stamps just after the replaced value when another device's clock was ahead, so the edit is never older", () => {
    const ahead = "2026-11-29T12:05:00.000Z#peer-2";
    const prev = basePlan([task({ fieldTimestamps: { label: ahead, start: ahead } })]);
    const next = stampLocalChanges(prev, basePlan([task({ label: "Renamed", fieldTimestamps: { label: ahead, start: ahead } })]), opts);
    expect(next.tasks[0].fieldTimestamps).toEqual({ label: "2026-11-29T12:05:00.001Z#peer-1", start: ahead });
    expect(next.tasks[0].updatedAt).toBe(opts.nowIso);
  });
});

describe("stampLocalChanges dates a deletion after the version of the task it removes", () => {
  const opts = { peerId: "peer-1", nowIso: "2026-11-29T12:00:00.000Z", syncStatusProgress: false };
  /** Last edited by a device whose clock is five minutes ahead of this one. */
  const ahead = "2026-11-29T12:05:00.000Z#peer-2";
  const task = (extra: Record<string, unknown> = {}) =>
    ({ id: "t1", label: "Plan", category: "eng", start: "2026-12-01", end: "2026-12-02", ...extra }) as JanttData["tasks"][number];
  const withTombstone = (deletedAt: string, extra: Record<string, unknown> = {}): JanttData => ({
    ...basePlan([]),
    meta: { tombstones: { t1: { deletedAt, entityType: "task", ...extra } } }
  });

  it("dates a chart deletion made on a clock behind the task's last edit just after that edit", () => {
    const prev = basePlan([task({ fieldTimestamps: { label: ahead } })]);
    const next = stampLocalChanges(prev, withTombstone("2026-11-29T12:00:00.000Z#peer-1"), opts);
    expect(next.meta?.tombstones?.t1).toEqual({ deletedAt: "2026-11-29T12:05:00.001Z#peer-1", entityType: "task" });
  });

  it("dates an older tombstone a copy carried in (Keep my changes) anew, and a JSON removal too", () => {
    const prev = basePlan([task({ updatedAt: "2026-11-29T11:00:00.000Z", updatedBy: "peer-2" })]);
    const carried = stampLocalChanges(prev, withTombstone("2026-11-29T10:00:00.000Z#peer-3", { deletedBy: "carol" }), opts);
    expect(carried.meta?.tombstones?.t1).toEqual({ deletedAt: "2026-11-29T12:00:00.000Z#peer-1", entityType: "task", deletedBy: "carol" });
    const removed = stampLocalChanges(basePlan([task({ fieldTimestamps: { label: ahead } })]), basePlan([]), opts);
    expect(removed.meta?.tombstones?.t1?.deletedAt).toBe("2026-11-29T12:05:00.001Z#peer-1");
  });

  it("keeps a tombstone already later than the task's last edit as it is", () => {
    const prev = basePlan([task({ fieldTimestamps: { label: "2026-11-29T11:00:00.000Z#peer-2" } })]);
    const tombstoned = withTombstone("2026-11-29T11:30:00.000Z#peer-1");
    expect(stampLocalChanges(prev, tombstoned, opts).meta?.tombstones?.t1?.deletedAt).toBe("2026-11-29T11:30:00.000Z#peer-1");
  });
});

describe("stampLocalChanges for a task brought back after a deletion", () => {
  const opts = { peerId: "peer-1", nowIso: "2026-11-29T12:00:00.000Z", syncStatusProgress: false };
  const task = (extra: Record<string, unknown> = {}) =>
    ({ id: "t1", label: "Plan", category: "eng", start: "2026-12-01", end: "2026-12-02", ...extra }) as JanttData["tasks"][number];
  /** Deleted by a device whose clock is five minutes ahead of this one. */
  const ahead = "2026-11-29T12:05:00.000Z#peer-2";

  it("stamps it after a tombstone made on a clock ahead of this one (undo, Version History restore)", () => {
    const prev: JanttData = { ...basePlan([]), meta: { tombstones: { t1: { deletedAt: ahead, entityType: "task" } } } };
    const next = stampLocalChanges(prev, basePlan([task({ fieldTimestamps: { label: "2026-11-01T00:00:00.000Z#peer-1" } })]), opts);
    for (const field of ["label", "category", "start", "end"]) {
      expect(next.tasks[0].fieldTimestamps?.[field]).toBe("2026-11-29T12:05:00.001Z#peer-1");
    }
  });

  it("stamps it after a soft delete made on a clock ahead of this one", () => {
    const prev = basePlan([task({ _deleted: true, deletedAt: "2026-11-29T12:05:00.000Z" })]);
    const next = stampLocalChanges(prev, basePlan([task()]), opts);
    expect(next.tasks[0].fieldTimestamps?._deleted).toBe("2026-11-29T12:05:00.001Z#peer-1");
  });

  it("stamps with this edit's time when the deletion is earlier, and ignores note tombstones", () => {
    const earlier = { tombstones: { t1: { deletedAt: "2026-11-29T11:00:00.000Z#peer-2", entityType: "task" } } };
    expect(stampLocalChanges({ ...basePlan([]), meta: earlier }, basePlan([task()]), opts).tasks[0].fieldTimestamps?.label).toBe(
      "2026-11-29T12:00:00.000Z#peer-1"
    );
    const note = { tombstones: { t1: { deletedAt: ahead, entityType: "note" } } };
    expect(stampLocalChanges({ ...basePlan([]), meta: note }, basePlan([task()]), opts).tasks[0].fieldTimestamps?.label).toBe(
      "2026-11-29T12:00:00.000Z#peer-1"
    );
  });
});

describe("stampLocalChanges on top of a teammate's clock more than an hour fast", () => {
  // The merges set aside stamps more than an hour ahead of the local clock, so these are relative to it.
  const nowIso = new Date().toISOString();
  const opts = { peerId: "peer-1", nowIso, syncStatusProgress: false };
  const fastIso = new Date(Date.parse(nowIso) + 90 * 60 * 1000).toISOString();
  const fast = `${fastIso}#peer-fast`;
  /** `ms` milliseconds after `stamp`, by this device. */
  const after = (stamp: string, ms = 1) => `${new Date(Date.parse(stamp.split("#")[0]) + ms).toISOString()}#peer-1`;
  const task = (extra: Record<string, unknown> = {}) =>
    ({ id: "t1", label: "Plan", category: "eng", start: "2026-12-01", end: "2026-12-02", ...extra }) as JanttData["tasks"][number];
  const withTombstone = (deletedAt: string): JanttData => ({ ...basePlan([]), meta: { tombstones: { t1: { deletedAt, entityType: "task" } } } });

  it("stamps an edit just after the value it replaces, and never moves a fast stamp back", () => {
    const prev = basePlan([task({ fieldTimestamps: { label: fast, start: fast } })]);
    // The edited copy carries an older stamp of `start` (from another tab): the fast one stays.
    const edited = basePlan([task({ label: "Renamed", fieldTimestamps: { label: fast, start: `${nowIso}#peer-2` } })]);
    const next = stampLocalChanges(prev, edited, opts);
    expect(next.tasks[0].fieldTimestamps).toEqual({ label: after(fast), start: fast });
    expect(findOlderTaskValues(next, prev)).toEqual([]);
  });

  it("dates a deletion just after a task last stamped past the skew limit", () => {
    const prev = basePlan([task({ fieldTimestamps: { label: fast } })]);
    // A chart deletion (`deleteTasks` dates it with this device's clock) and a JSON removal.
    const chart = stampLocalChanges(prev, withTombstone(`${nowIso}#peer-1`), opts);
    expect(chart.meta?.tombstones?.t1).toEqual({ deletedAt: after(fast), entityType: "task" });
    expect(stampLocalChanges(prev, basePlan([]), opts).meta?.tombstones?.t1?.deletedAt).toBe(after(fast));
    expect(findStaleDeletions(chart, prev)).toEqual([]);
    // Last changed through the API by a fast clock (`updatedAt` only).
    const apiEdited = basePlan([task({ updatedAt: fastIso, updatedBy: "@api" })]);
    expect(stampLocalChanges(apiEdited, basePlan([]), opts).meta?.tombstones?.t1?.deletedAt).toBe(after(fast));
  });

  it("stamps an undo of that deletion after its tombstone", () => {
    const prev = basePlan([task({ fieldTimestamps: { label: fast } })]);
    const deleted = stampLocalChanges(prev, withTombstone(`${nowIso}#peer-1`), opts);
    expect(deleted.meta?.tombstones?.t1?.deletedAt).toBe(after(fast));
    // Undo brings back the plan from before the deletion, without the tombstone.
    const undone = stampLocalChanges(deleted, prev, opts);
    for (const field of ["label", "category", "start", "end"]) {
      expect(undone.tasks[0].fieldTimestamps?.[field]).toBe(after(fast, 2));
    }
    expect(findRevivedTasks(undone, deleted)).toEqual([]);
  });
});
