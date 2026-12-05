import { describe, expect, it } from "vitest";
import { compareCompositeTimestamps, reconcilePlans, type JanttData, type Task } from "@jantt/core";
import {
  compareGuardStamps,
  findMergeOverwrites,
  findOlderTaskValues,
  findRevivedTasks,
  findStaleDeletions,
  hasMergeOverwrites,
  isOlderCopy,
  latestTaskStamp,
  withRoomOtherPartValues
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

describe("a merge's result checked against the room (findMergeOverwrites)", () => {
  const BASE_STAMP = "2026-01-01T10:00:00.000Z#peer-a";
  const base = planOf([task("t1", { label: "Base", fieldTimestamps: { label: BASE_STAMP } })]);
  const copyAt = (stamp: string) =>
    planOf([task("t1", { label: "Copy", fieldTimestamps: { label: stamp }, updatedAt: stamp.split("#")[0], updatedBy: "peer-x" })]);
  /** The room after an edit made through the API at `at`: value and updatedAt change, the field stamp stays. */
  const apiEdit = (at: string) => planOf([task("t1", { label: "API", fieldTimestamps: { label: BASE_STAMP }, updatedAt: at, updatedBy: "@bot" })]);
  const check = (copy: JanttData, room: JanttData) =>
    findMergeOverwrites(reconcilePlans(base, copy, room, { clientId: "@x" }).mergedData, copy, room, base);

  it("dates a value changed through the API by the task's updatedAt", () => {
    // The copy's edit (Jan 2) is older than the API edit (Jan 3): the merge takes it by field stamps.
    expect(check(copyAt("2026-01-02T10:00:00.000Z#peer-x"), apiEdit("2026-01-03T10:00:00.000Z")).older).toEqual(["t1"]);
    // Made after the API edit: the copy's value is the newer one.
    expect(hasMergeOverwrites(check(copyAt("2026-01-04T10:00:00.000Z#peer-x"), apiEdit("2026-01-03T10:00:00.000Z")))).toBe(false);
  });

  it("does not take a value the merge made, or one the copy left as it was, for the copy's", () => {
    // Recent dates: the merge drops deletion records older than 30 days.
    const minutesAgo = (min: number, who: string) => `${new Date(Date.now() - min * 60 * 1000).toISOString()}#${who}`;
    const linked = planOf([task("t1", { dependsOn: "t2", fieldTimestamps: { dependsOn: minutesAgo(2, "peer-b") } }), task("t2")]);
    const start = planOf([task("t1"), task("t2")]);
    // The copy deleted t2 after the room linked t1 to it: the merge removes the link.
    const copy = {
      ...planOf([task("t1")]),
      meta: { title: "Roadmap", tombstones: { t2: { deletedAt: minutesAgo(1, "peer-x"), entityType: "task" } } }
    } as JanttData;
    const merged = reconcilePlans(start, copy, linked, { clientId: "@x" }).mergedData;
    expect(merged.tasks.find((t) => t.id === "t1")?.dependsOn ?? null).toBeNull();
    expect(hasMergeOverwrites(findMergeOverwrites(merged, copy, linked, start))).toBe(false);
  });

  it("lists a note the room deleted since the base that a day-old edit brings back, not one the base had deleted", () => {
    const note = (content: string, updatedAt: string) => ({ id: "n1", title: "Note", content, updatedAt });
    const withNote = { ...planOf([task("t1")]), notes: [note("Base", "2026-01-01T10:00:00.000Z")] } as unknown as JanttData;
    const edited = { ...withNote, notes: [note("Copy", "2026-01-02T10:00:00.000Z")] } as unknown as JanttData;
    const deleted = {
      ...planOf([task("t1")], { tombstones: { n1: { deletedAt: "2026-01-03T10:00:00.000Z", entityType: "note" } } }),
      notes: []
    } as unknown as JanttData;
    const merged = reconcilePlans(withNote, edited, deleted, { clientId: "@x" }).mergedData;
    expect(findMergeOverwrites(merged, edited, deleted, withNote).revivedNotes).toEqual(["n1"]);
    // Edited after the deletion: kept.
    const later = { ...withNote, notes: [note("Copy", "2026-01-04T10:00:00.000Z")] } as unknown as JanttData;
    const keptLater = reconcilePlans(withNote, later, deleted, { clientId: "@x" }).mergedData;
    expect(findMergeOverwrites(keptLater, later, deleted, withNote).revivedNotes).toEqual([]);
    // The base had it deleted too: brought back by this device on purpose (an undo).
    const undone = { ...deleted, notes: [note("Base", "2026-01-01T10:00:00.000Z")] } as unknown as JanttData;
    const room = { ...deleted, tasks: [task("t1", { label: "Teammate" })] } as unknown as JanttData;
    const mergedUndo = reconcilePlans(deleted, undone, room, { clientId: "@x" }).mergedData;
    expect(findMergeOverwrites(mergedUndo, undone, room, deleted).revivedNotes).toEqual([]);
  });
});

describe("plan settings and other parts both sides changed (withRoomOtherPartValues)", () => {
  const plan = (parts: Record<string, unknown>, savedAt: string) =>
    ({ tasks: [], ...parts, meta: { title: "Board", scale: "week", ...(parts.meta as object), sync: { updatedAt: savedAt, clientId: "c" } } }) as unknown as JanttData;
  const base = plan(
    {
      categories: { dev: { label: "Dev", color: "#111111" }, qa: { label: "QA", color: "#222222" } },
      people: [{ id: "p1", name: "Ann", role: "dev" }],
      workdays: [1, 2, 3, 4, 5]
    },
    "2026-01-01T10:00:00.000Z"
  );
  // Saved after the room: the merge orders every both-changed part in the copy's favour.
  const copy = plan(
    {
      meta: { title: "Copy title" },
      categories: { dev: { label: "Dev", color: "#aaaaaa" }, qa: { label: "QA (copy)", color: "#222222" } },
      people: [{ id: "p1", name: "Ann", role: "lead" }],
      workdays: [1, 2, 3, 4]
    },
    "2026-01-03T10:00:00.000Z"
  );
  const room = plan(
    {
      meta: { title: "Room title" },
      categories: { dev: { label: "Dev", color: "#bbbbbb" } },
      people: [{ id: "p1", name: "Ann", role: "pm" }],
      workdays: [1, 2, 3, 4, 5, 6]
    },
    "2026-01-02T10:00:00.000Z"
  );

  it("keeps the room's value of each and reports the copy's as replaced", () => {
    const merge = reconcilePlans(base, copy, room, { clientId: "@x" });
    expect(merge.mergedData.meta?.title).toBe("Copy title");
    const { data, conflicts } = withRoomOtherPartValues(merge, room);
    expect(data.meta?.title).toBe("Room title");
    // A field of a category, and a category the room removed while the copy edited it.
    expect(data.categories).toEqual({ dev: { label: "Dev", color: "#bbbbbb" } });
    expect(data.people).toEqual([{ id: "p1", name: "Ann", role: "pm" }]);
    expect((data as unknown as Record<string, unknown>).workdays).toEqual([1, 2, 3, 4, 5, 6]);
    expect(conflicts.length).toBe(merge.conflicts.length);
    expect(conflicts.every((c) => c.resolution === "remote")).toBe(true);
    expect(conflicts.find((c) => c.entityId === "meta" && c.field === "title")?.resolvedValue).toBe("Room title");
  });

  it("keeps the room's value of a note field both edited without field stamps, not of a stamped one", () => {
    const note = (extra: Record<string, unknown>) => ({ id: "n1", title: "Note", content: "Text", ...extra });
    const notes = (n: Record<string, unknown>) => ({ ...planOf([]), notes: [n] }) as unknown as JanttData;
    const start = notes(note({ updatedAt: "2026-01-01T10:00:00.000Z" }));
    // The copy's note was edited last (its text), so the merge takes its title too.
    const copyNote = notes(note({ title: "Copy title", content: "Copy text", updatedAt: "2026-01-03T10:00:00.000Z" }));
    const roomNote = notes(note({ title: "Room title", updatedAt: "2026-01-02T10:00:00.000Z" }));
    const merge = reconcilePlans(start, copyNote, roomNote, { clientId: "@x" });
    expect((merge.mergedData.notes as Array<Record<string, unknown>>)[0].title).toBe("Copy title");
    const { data, conflicts } = withRoomOtherPartValues(merge, roomNote);
    const merged = (data.notes as Array<Record<string, unknown>>)[0];
    expect([merged.title, merged.content]).toEqual(["Room title", "Copy text"]);
    expect(conflicts.find((c) => c.type === "note" && c.field === "title")?.resolution).toBe("remote");
    // Stamped titles are ordered by their stamps, as the merge did.
    const stamped = (n: JanttData, at: string) =>
      notes({ ...(n.notes as Array<Record<string, unknown>>)[0], fieldTimestamps: { title: at } });
    const stampedCopy = stamped(copyNote, "2026-01-03T10:00:00.000Z#x");
    const stampedRoom = stamped(roomNote, "2026-01-02T10:00:00.000Z#r");
    const stampedMerge = reconcilePlans(start, stampedCopy, stampedRoom, { clientId: "@x" });
    expect(withRoomOtherPartValues(stampedMerge, stampedRoom).data).toBe(stampedMerge.mergedData);
  });

  it("leaves parts only one side changed, and a merge without such conflicts as it is", () => {
    const renamed = plan({ meta: { title: "Copy title" } }, "2026-01-03T10:00:00.000Z");
    const rescaled = plan({ meta: { scale: "month" } }, "2026-01-02T10:00:00.000Z");
    const start = plan({}, "2026-01-01T10:00:00.000Z");
    const merge = reconcilePlans(start, renamed, rescaled, { clientId: "@x" });
    const settled = withRoomOtherPartValues(merge, rescaled);
    expect(settled.data).toBe(merge.mergedData);
    expect(settled.data.meta?.title).toBe("Copy title");
    expect(settled.data.meta?.scale).toBe("month");
  });
});
