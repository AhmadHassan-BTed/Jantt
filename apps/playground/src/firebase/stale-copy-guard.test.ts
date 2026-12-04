import { describe, expect, it } from "vitest";
import type { JanttData } from "@jantt/core";
import { findRevivedTasks, findStaleDeletions, isOlderCopy } from "./stale-copy-guard";

const task = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, label: `Task ${id}`, start: "2026-01-05", end: "2026-01-09", ...extra });
const planOf = (tasks: Array<Record<string, unknown>>, meta: Record<string, unknown> = {}): JanttData =>
  ({ meta: { title: "Roadmap", ...meta }, tasks }) as unknown as JanttData;
const DELETED_AT = "2026-01-01T12:00:00.000Z#peer-carol";
const tombstoned = (entityType: string | undefined = "task", deletedAt: unknown = DELETED_AT) => ({
  tombstones: { t2: entityType === undefined ? { deletedAt } : { deletedAt, entityType } }
});

describe("findRevivedTasks", () => {
  it("lists a live task the reference tombstones, unless the copy edited it after the deletion", () => {
    const reference = planOf([task("t1")], tombstoned());
    expect(findRevivedTasks(planOf([task("t1"), task("t2")]), reference)).toEqual(["t2"]);
    // Stamped before the deletion: still a copy from before it.
    const before = task("t2", { fieldTimestamps: { label: "2026-01-01T11:00:00.000Z#peer-bob" } });
    expect(findRevivedTasks(planOf([task("t1"), before]), reference)).toEqual(["t2"]);
    // Stamped after it (undo, restore, Keep my changes), by a field stamp or by updatedAt.
    const after = task("t2", { fieldTimestamps: { label: "2026-01-01T12:00:00.001Z#peer-bob" } });
    expect(findRevivedTasks(planOf([task("t1"), after]), reference)).toEqual([]);
    const updated = task("t2", { updatedAt: "2026-01-01T13:00:00.000Z", updatedBy: "peer-bob" });
    expect(findRevivedTasks(planOf([task("t1"), updated]), reference)).toEqual([]);
  });

  it("counts tombstones without an entity type as task tombstones, and ignores note tombstones", () => {
    const copy = planOf([task("t1"), task("t2")]);
    expect(findRevivedTasks(copy, planOf([task("t1")], tombstoned(undefined)))).toEqual(["t2"]);
    expect(findRevivedTasks(copy, planOf([task("t1")], tombstoned("note")))).toEqual([]);
  });

  it("lists a live task the reference soft-deleted, dated by deletedAt, else updatedAt", () => {
    const at = (extra: Record<string, unknown>) => planOf([task("t1"), task("t2", { _deleted: true, ...extra })]);
    const editedAt = (ts: string) => planOf([task("t1"), task("t2", { fieldTimestamps: { _deleted: ts } })]);
    expect(findRevivedTasks(editedAt("2026-01-01T11:00:00.000Z#b"), at({ deletedAt: "2026-01-01T12:00:00.000Z" }))).toEqual(["t2"]);
    expect(findRevivedTasks(editedAt("2026-01-01T13:00:00.000Z#b"), at({ deletedAt: "2026-01-01T12:00:00.000Z" }))).toEqual([]);
    expect(findRevivedTasks(editedAt("2026-01-01T11:00:00.000Z#b"), at({ updatedAt: "2026-01-01T12:00:00.000Z" }))).toEqual(["t2"]);
  });

  it("dates an undated deletion by the reference's last save, else counts only an unstamped copy", () => {
    const stamped = planOf([task("t1"), task("t2", { fieldTimestamps: { label: "2026-01-01T11:00:00.000Z#b" } })]);
    const unstamped = planOf([task("t1"), task("t2")]);
    const savedLater = planOf([task("t1"), task("t2", { _deleted: true })], { updatedAt: "2026-01-01T12:00:00.000Z" });
    expect(findRevivedTasks(stamped, savedLater)).toEqual(["t2"]);
    const noClock = planOf([task("t1"), task("t2", { _deleted: true })]);
    expect(findRevivedTasks(stamped, noClock)).toEqual([]);
    expect(findRevivedTasks(unstamped, noClock)).toEqual(["t2"]);
    expect(findRevivedTasks(unstamped, planOf([task("t1")], tombstoned("task", undefined)))).toEqual(["t2"]);
  });

  it("ignores tasks the reference has live, never had, or that the copy deleted too", () => {
    const reference = planOf([task("t1"), task("t3")], tombstoned());
    expect(findRevivedTasks(planOf([task("t1"), task("t3"), task("t4")]), reference)).toEqual([]);
    expect(findRevivedTasks(planOf([task("t1"), task("t2", { _deleted: true })]), reference)).toEqual([]);
    // A tombstone next to a live copy of the task in the reference: the task is live there.
    const liveToo = planOf([task("t1"), task("t2")], tombstoned());
    expect(findRevivedTasks(planOf([task("t1"), task("t2")]), liveToo)).toEqual([]);
  });
});

describe("findStaleDeletions", () => {
  const RESTORED_AT = "2026-01-01T13:00:00.000Z#peer-bob";
  /** The reference after t2 was brought back (or edited) at RESTORED_AT. */
  const restored = planOf([task("t1"), task("t2", { fieldTimestamps: { label: RESTORED_AT } })]);

  it("lists a task the copy deletes with a tombstone not later than the reference's version of it", () => {
    expect(findStaleDeletions(planOf([task("t1")], tombstoned()), restored)).toEqual(["t2"]);
    expect(findStaleDeletions(planOf([task("t1")], tombstoned("task", RESTORED_AT)), restored)).toEqual(["t2"]);
    // Dated by updatedAt when the reference's task has no field stamps (an edit through the API).
    const apiEdit = planOf([task("t1"), task("t2", { updatedAt: "2026-01-01T13:00:00.000Z", updatedBy: "@api" })]);
    expect(findStaleDeletions(planOf([task("t1")], tombstoned()), apiEdit)).toEqual(["t2"]);
  });

  it("ignores a deletion made after that version, an undated one, and tasks it does not delete", () => {
    expect(findStaleDeletions(planOf([task("t1")], tombstoned("task", "2026-01-01T13:00:00.001Z#peer-carol")), restored)).toEqual([]);
    expect(findStaleDeletions(planOf([task("t1")], { tombstones: { t2: { entityType: "task" } } }), restored)).toEqual([]);
    // An unstamped task in the reference: any dated deletion is later.
    expect(findStaleDeletions(planOf([task("t1")], tombstoned()), planOf([task("t1"), task("t2")]))).toEqual([]);
    // Kept (or soft-deleted) in the copy, dropped without a tombstone, or a note tombstone.
    expect(findStaleDeletions(planOf([task("t1"), task("t2")], tombstoned()), restored)).toEqual([]);
    expect(findStaleDeletions(planOf([task("t1")]), restored)).toEqual([]);
    expect(findStaleDeletions(planOf([task("t1")], tombstoned("note")), restored)).toEqual([]);
    // Deleted in the reference too.
    const softDeleted = planOf([task("t1"), task("t2", { _deleted: true, fieldTimestamps: { label: RESTORED_AT } })]);
    expect(findStaleDeletions(planOf([task("t1")], tombstoned()), softDeleted)).toEqual([]);
  });

  it("makes isOlderCopy true, checked against the copy's base when there is one", () => {
    const copy = planOf([task("t1")], tombstoned());
    expect(isOlderCopy(copy, restored)).toBe(true);
    expect(isOlderCopy(copy, planOf([task("t1"), task("t2")]), restored)).toBe(true);
    // Restored in the room after the copy's base: the merge keeps the restored task.
    expect(isOlderCopy(copy, restored, planOf([task("t1"), task("t2")]))).toBe(false);
  });
});

describe("isOlderCopy", () => {
  it("is true for a copy that still has a task its base, or the room without one, deleted", () => {
    const deleted = planOf([task("t1")], tombstoned());
    const copy = planOf([task("t1"), task("t2")]);
    expect(isOlderCopy(copy, deleted)).toBe(true);
    expect(isOlderCopy(copy, planOf([task("t1"), task("t2")]), deleted)).toBe(true);
    // Deleted in the room after the copy's base: the merge applies the deletion.
    expect(isOlderCopy(copy, deleted, planOf([task("t1"), task("t2")]))).toBe(false);
  });
});
