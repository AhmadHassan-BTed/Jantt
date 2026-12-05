import { describe, expect, it } from "vitest";
import { compareCompositeTimestamps, type JanttData, type Task } from "@jantt/core";
import {
  compareGuardStamps,
  findOlderTaskValues,
  findRevivedTasks,
  findStaleDeletions,
  isOlderCopy,
  latestTaskStamp
} from "./stale-copy-guard";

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

describe("a teammate whose clock runs more than an hour fast", () => {
  /** A stamp `min` minutes from now: past the merges' skew limit (1 h) when `min` is over 60. */
  const ahead = (min: number, who = "peer-fast") => `${new Date(Date.now() + min * 60 * 1000).toISOString()}#${who}`;
  const justAfter = (stamp: string, who = "peer-slow") => `${new Date(Date.parse(stamp.split("#")[0]) + 1).toISOString()}#${who}`;
  const FAST = ahead(90);
  const YESTERDAY = ahead(-24 * 60, "peer-a");
  const tombstoneOf = (deletedAt: string) => ({ tombstones: { t2: { deletedAt, entityType: "task" } } });

  it("orders stamps by instant without a skew limit, a missing or unreadable one first", () => {
    expect(compareGuardStamps(FAST, YESTERDAY)).toBeGreaterThan(0);
    expect(compareGuardStamps(YESTERDAY, FAST)).toBeLessThan(0);
    expect(compareGuardStamps(ahead(120), FAST)).toBeGreaterThan(0);
    expect(compareGuardStamps(FAST, FAST)).toBe(0);
    // Same instant: by client id.
    const at = "2026-01-01T12:00:00.000Z";
    expect(compareGuardStamps(`${at}#peer-b`, `${at}#peer-a`)).toBeGreaterThan(0);
    expect(compareGuardStamps("not a date#peer-x", YESTERDAY)).toBeLessThan(0);
    expect(compareGuardStamps(undefined, "not a date#peer-x")).toBeLessThan(0);
    expect(compareGuardStamps(YESTERDAY, undefined)).toBeGreaterThan(0);
    expect(compareGuardStamps(undefined, "")).toBe(0);
  });

  it("orders stamps inside the skew limit as the merges do", () => {
    const at = "2026-01-01T12:00:00.000Z";
    // The same instant written two ways (raw text decides), other clients, unreadable and missing.
    const stamps = [
      YESTERDAY,
      ahead(0, "peer-b"),
      ahead(30),
      ahead(59),
      `${at}#peer-a`,
      "2026-01-01T13:00:00+01:00#peer-a",
      `${at}#peer-b`,
      "not a date#x",
      undefined
    ];
    for (const a of stamps) {
      for (const b of stamps) {
        expect([a, b, Math.sign(compareGuardStamps(a, b))]).toEqual([a, b, Math.sign(compareCompositeTimestamps(a, b))]);
      }
    }
  });

  it("takes a task's latest stamp from updatedAt and its field stamps, a fast one included", () => {
    const fastIso = FAST.split("#")[0];
    const latestOf = (extra: Record<string, unknown> = {}) => latestTaskStamp(task("t1", extra) as unknown as Task);
    expect(latestOf({ updatedAt: YESTERDAY.split("#")[0], updatedBy: "peer-a", fieldTimestamps: { label: FAST, start: YESTERDAY } })).toBe(FAST);
    expect(latestOf({ updatedAt: fastIso, updatedBy: "@api", fieldTimestamps: { label: YESTERDAY } })).toBe(`${fastIso}#@api`);
    expect(latestOf()).toBe("1970-01-01T00:00:00.000Z");
  });

  it("detects an older copy's value, a task it revives and a deletion it repeats, against a fast stamp", () => {
    // The teammate edited t1 90 min ahead; the copy holds the value it replaced, stamped yesterday.
    const edited = planOf([task("t1", { label: "Fast edit", fieldTimestamps: { label: FAST } }), task("t2")]);
    const oldValue = planOf([task("t1", { label: "Old label", fieldTimestamps: { label: YESTERDAY } }), task("t2")]);
    expect(findOlderTaskValues(oldValue, edited)).toEqual(["t1"]);
    expect(isOlderCopy(oldValue, edited)).toBe(true);

    // The teammate deleted t2 (tombstone or soft delete); the copy still has it, stamped yesterday.
    const stillHasT2 = planOf([task("t1"), task("t2", { fieldTimestamps: { label: YESTERDAY } })]);
    const tombstoned = planOf([task("t1")], tombstoneOf(FAST));
    expect(findRevivedTasks(stillHasT2, tombstoned)).toEqual(["t2"]);
    expect(isOlderCopy(stillHasT2, tombstoned)).toBe(true);
    const softDeleted = planOf([task("t1"), task("t2", { _deleted: true, deletedAt: FAST.split("#")[0] })]);
    expect(findRevivedTasks(stillHasT2, softDeleted)).toEqual(["t2"]);
    // The later of a soft delete and a tombstone dates the deletion: here the fast soft delete.
    const both = planOf([task("t1"), task("t2", { _deleted: true, deletedAt: FAST.split("#")[0] })], tombstoneOf(YESTERDAY));
    expect(findRevivedTasks(planOf([task("t1"), task("t2", { fieldTimestamps: { label: ahead(0, "peer-b") } })]), both)).toEqual(["t2"]);

    // The teammate brought t2 back (or edited it) 90 min ahead; the copy deletes it with a tombstone of now.
    const broughtBack = planOf([task("t1"), task("t2", { fieldTimestamps: { label: FAST } })]);
    const deletesAgain = planOf([task("t1")], tombstoneOf(ahead(0, "peer-b")));
    expect(findStaleDeletions(deletesAgain, broughtBack)).toEqual(["t2"]);
    expect(isOlderCopy(deletesAgain, broughtBack)).toBe(true);
  });

  it("lets a copy stamped after the fast stamp save", () => {
    const edited = planOf([task("t1", { label: "Fast edit", fieldTimestamps: { label: FAST } }), task("t2")]);
    const editedAfter = planOf([task("t1", { label: "Mine", fieldTimestamps: { label: justAfter(FAST) } }), task("t2")]);
    expect(findOlderTaskValues(editedAfter, edited)).toEqual([]);
    expect(isOlderCopy(editedAfter, edited)).toBe(false);

    const tombstoned = planOf([task("t1")], tombstoneOf(FAST));
    const broughtBack = planOf([task("t1"), task("t2", { fieldTimestamps: { label: justAfter(FAST) } })]);
    expect(findRevivedTasks(broughtBack, tombstoned)).toEqual([]);
    expect(isOlderCopy(broughtBack, tombstoned)).toBe(false);

    const restored = planOf([task("t1"), task("t2", { fieldTimestamps: { label: FAST } })]);
    const deletedAfter = planOf([task("t1")], tombstoneOf(justAfter(FAST)));
    expect(findStaleDeletions(deletedAfter, restored)).toEqual([]);
    expect(isOlderCopy(deletedAfter, restored)).toBe(false);
  });

  it("keeps the checks inside the skew limit as they were", () => {
    const near = ahead(30);
    const edited = planOf([task("t1", { label: "Edit", fieldTimestamps: { label: near } }), task("t2")]);
    expect(findOlderTaskValues(planOf([task("t1", { fieldTimestamps: { label: YESTERDAY } }), task("t2")]), edited)).toEqual(["t1"]);
    expect(findOlderTaskValues(planOf([task("t1", { label: "Mine", fieldTimestamps: { label: justAfter(near) } }), task("t2")]), edited)).toEqual([]);
    const tombstoned = planOf([task("t1")], tombstoneOf(near));
    expect(findRevivedTasks(planOf([task("t1"), task("t2", { fieldTimestamps: { label: ahead(0, "peer-b") } })]), tombstoned)).toEqual(["t2"]);
    expect(findRevivedTasks(planOf([task("t1"), task("t2", { fieldTimestamps: { label: justAfter(near) } })]), tombstoned)).toEqual([]);
    const restored = planOf([task("t1"), task("t2", { fieldTimestamps: { label: near } })]);
    expect(findStaleDeletions(planOf([task("t1")], tombstoneOf(ahead(0, "peer-b"))), restored)).toEqual(["t2"]);
    expect(findStaleDeletions(planOf([task("t1")], tombstoneOf(justAfter(near))), restored)).toEqual([]);
  });
});
