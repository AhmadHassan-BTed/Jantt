import {
  areTasksIdentical,
  canonicalFieldJson,
  compositeTimestampToMillis,
  readTimestamp,
  type ConflictRecord,
  type JanttData,
  type Task
} from "@jantt/core";

/**
 * Stale-copy guard for cloud room saves.
 *
 * A save may remove a task from the room only when the saved copy says so: it lists the task as
 * deleted (`meta.tombstones[id]`) or keeps it soft-deleted (`_deleted`). Every deletion made in the
 * app records one (chart, task views, the JSON editor through `stampLocalChanges`, Copilot). A copy
 * that simply lacks live tasks of the room is an older copy of the plan (another tab, a cached copy,
 * a restored version) and writing it would undo other people's work, so the save is refused and the
 * person is asked what to keep.
 *
 * Likewise a save may change a value of a task the room has only as an edit: every edit made in the
 * app stamps the fields it changes (`fieldTimestamps`, see `stampLocalChanges`) later than the value
 * it replaces. A copy that differs from the room with an older stamp, or none, holds an earlier
 * value, so writing it would undo a change already in the room (see `findOlderTaskValues`).
 *
 * And a save may bring back a task the room deleted only as an edit made after the deletion: a
 * copy that still has a task the room (or its base) tombstones or soft-deletes, with no stamp later
 * than the deletion, is a copy from before it (see `findRevivedTasks`).
 *
 * Likewise a save may delete a task the room has live only with a deletion made after the room's
 * version of it: a copy whose tombstone of the task is not later than that version (an edit, an
 * undo, a restore) is a copy from before it (see `findStaleDeletions`).
 *
 * "Later" here is the guard's own stamp order (`compareGuardStamps`), not the merge order of
 * `reconcilePlans`: a teammate whose clock runs more than an hour fast still makes newer values.
 *
 * Pure module (no Firebase imports) so the sync hook and tests can use it directly.
 */

export type StaleCopyReason =
  /** The copy lacks live tasks of the room and does not mark them as deleted, or deletes them with a
   * deletion from before the room's (or its base's) version of them. */
  | "drops-tasks"
  /** The copy still has tasks the room (or its base) deleted, without editing them since. */
  | "revives-tasks"
  /** The copy holds older values of tasks than the room (or its base): not edits made on top of it. */
  | "older-values"
  /** The copy has no merge base and was made from an older room revision than the room has now. */
  | "older-revision";

export interface StaleCopyDetails {
  reason: StaleCopyReason;
  /** The room's plan at the time of the refusal (decoded), when it was read. */
  cloud: JanttData | null;
  /** The room revision at the time of the refusal, 0 when unknown. */
  cloudRevision: number;
  /** Live room tasks the copy would have removed without marking them deleted. */
  droppedTaskIds: string[];
  /** Tasks whose values in the copy are older than the room's (reason "older-values"). */
  olderTaskIds?: string[];
  /** Tasks the room (or the copy's base) deleted that the copy would bring back (see `findRevivedTasks`). */
  revivedTaskIds?: string[];
  /** Notes the room deleted that a merge of the copy would bring back (see `findMergeOverwrites`). */
  revivedNoteIds?: string[];
}

function tasksCount(count: number): string {
  return `${count} task${count === 1 ? "" : "s"}`;
}

function notesCount(count: number): string {
  return `${count} note${count === 1 ? "" : "s"}`;
}

/** "2 tasks", "1 note", "1 task and 2 notes". */
function recordsCount(tasks: number, notes: number): string {
  if (notes === 0) return tasksCount(tasks);
  return tasks === 0 ? notesCount(notes) : `${tasksCount(tasks)} and ${notesCount(notes)}`;
}

export class StaleCopyError extends Error implements StaleCopyDetails {
  readonly code = "STALE_COPY";
  readonly reason: StaleCopyReason;
  readonly cloud: JanttData | null;
  readonly cloudRevision: number;
  readonly droppedTaskIds: string[];
  readonly olderTaskIds: string[];
  readonly revivedTaskIds: string[];
  readonly revivedNoteIds: string[];

  constructor(details: StaleCopyDetails) {
    const olderTaskIds = details.olderTaskIds ?? [];
    const revivedTaskIds = details.revivedTaskIds ?? [];
    const revivedNoteIds = details.revivedNoteIds ?? [];
    const revivedCount = revivedTaskIds.length + revivedNoteIds.length;
    super(
      details.reason === "drops-tasks"
        ? `Not saved: this copy is older than the cloud room and would remove ${tasksCount(details.droppedTaskIds.length)} for everyone.`
        : details.reason === "revives-tasks"
        ? `Not saved: this copy still has ${recordsCount(revivedTaskIds.length, revivedNoteIds.length)} deleted in the cloud room and would bring ${
            revivedCount === 1 ? "it" : "them"
          } back for everyone.`
        : details.reason === "older-values"
        ? `Not saved: this copy has older versions of ${tasksCount(olderTaskIds.length)} than the cloud room and would undo changes for everyone.`
        : "Not saved: this copy was made from an older version of the cloud room."
    );
    this.name = "StaleCopyError";
    this.reason = details.reason;
    this.cloud = details.cloud;
    this.cloudRevision = details.cloudRevision;
    this.droppedTaskIds = details.droppedTaskIds;
    this.olderTaskIds = olderTaskIds;
    this.revivedTaskIds = revivedTaskIds;
    this.revivedNoteIds = revivedNoteIds;
  }
}

export function isStaleCopyError(err: unknown): err is StaleCopyError {
  return (
    err instanceof StaleCopyError ||
    (Boolean(err) && typeof err === "object" && (err as { code?: unknown }).code === "STALE_COPY")
  );
}

function taskList(plan: JanttData | null | undefined): Task[] {
  return Array.isArray(plan?.tasks) ? plan!.tasks.filter((t): t is Task => Boolean(t) && typeof t === "object") : [];
}

type RecordKind = "task" | "note";

/**
 * The tombstone of `id` in `plan.meta.tombstones` for a record of `kind` (entity type "task", or
 * none given, for a task; "note" for a note), if any.
 */
function taskTombstone(plan: JanttData, id: string, kind: RecordKind = "task"): { deletedAt?: unknown } | undefined {
  const tombstones = plan.meta?.tombstones as Record<string, { entityType?: unknown; deletedAt?: unknown } | undefined> | undefined;
  if (!tombstones || typeof tombstones !== "object" || !Object.prototype.hasOwnProperty.call(tombstones, id)) return undefined;
  const tombstone = tombstones[id];
  const entityType = tombstone?.entityType;
  const matches = kind === "task" ? entityType === undefined || entityType === "task" : entityType === kind;
  return matches ? tombstone ?? {} : undefined;
}

function hasTaskTombstone(plan: JanttData, id: string): boolean {
  return taskTombstone(plan, id) !== undefined;
}

const EPOCH_TIMESTAMP = "1970-01-01T00:00:00.000Z";

function splitStamp(ts: string): [string, string] {
  const hash = ts.indexOf("#");
  return hash === -1 ? [ts, ""] : [ts.slice(0, hash), ts.slice(hash + 1)];
}

function codePointCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The guard's order of composite stamps ("<ISO>#<clientId>"): positive when `a` is later, negative
 * when `b` is, 0 when they are the same. Stamps compare by instant, then client id, then raw text,
 * as `compareCompositeTimestamps` does; a missing or unreadable stamp is the oldest.
 *
 * Unlike `compareCompositeTimestamps`, a stamp far ahead of this device's clock is not set aside.
 * The merges count a stamp more than `MAX_TIMESTAMP_SKEW_MS` (1 h) ahead as older than any other,
 * so a broken clock cannot win every merge. The guard must not: a teammate whose clock runs more
 * than an hour fast still made a newer value, and taking it for an older one would let a copy from
 * before it (stamped yesterday) overwrite it, or bring back a task it deleted. Every edit, deletion
 * and undo made in the app is stamped after what it replaces in this order (see
 * `stampLocalChanges`), so those still save.
 *
 * Known limit: a value another client stamped with its own clock on top of a fast stamp (not after
 * it) counts as older than that stamp, as it already does inside the 1 h window.
 */
export function compareGuardStamps(a: unknown, b: unknown): number {
  const tsA = readTimestamp(a);
  const tsB = readTimestamp(b);
  if (tsA === tsB) return 0;
  if (!tsB) return 1;
  if (!tsA) return -1;
  const msA = compositeTimestampToMillis(tsA);
  const msB = compositeTimestampToMillis(tsB);
  const readableA = Number.isFinite(msA);
  const readableB = Number.isFinite(msB);
  if (readableA !== readableB) return readableA ? 1 : -1;
  if (readableA && msA !== msB) return msA > msB ? 1 : -1;
  const [isoA, clientA] = splitStamp(tsA);
  const [isoB, clientB] = splitStamp(tsB);
  return codePointCompare(clientA, clientB) || codePointCompare(isoA, isoB);
}

/**
 * Latest stamp of a task in the guard's order (`compareGuardStamps`): its `updatedAt` (with
 * `updatedBy`) or any field stamp, whichever is later; the epoch when it has none. Core's
 * `getLatestTaskTimestamp`, without setting aside a stamp far ahead of this device's clock.
 */
export function latestTaskStamp(task: Task): string {
  const updatedAt = readTimestamp(task?.updatedAt);
  let latest = updatedAt ? `${updatedAt}#${typeof task.updatedBy === "string" ? task.updatedBy : ""}` : EPOCH_TIMESTAMP;
  const stamps = task?.fieldTimestamps as Record<string, unknown> | undefined;
  if (stamps && typeof stamps === "object") {
    for (const ts of Object.values(stamps)) {
      if (compareGuardStamps(ts, latest) > 0) latest = ts as string;
    }
  }
  return latest;
}

/**
 * Live tasks of `remote` that `copy` would drop without marking them deleted.
 *
 * With a `base` (the room state the copy was edited from), only tasks the base also had live
 * count: a task added to the room after the base is not the copy's to keep or drop (the 3-way
 * merge adds it). Without a base every live room task counts.
 */
export function findUntombstonedDrops(
  copy: JanttData,
  remote: JanttData,
  base?: JanttData | null
): string[] {
  const copyIds = new Set(taskList(copy).map((t) => t.id));
  const baseLive = base ? new Set(taskList(base).filter((t) => !t._deleted).map((t) => t.id)) : null;
  const dropped: string[] = [];
  for (const task of taskList(remote)) {
    if (task._deleted || typeof task.id !== "string") continue;
    if (copyIds.has(task.id)) continue; // kept, or kept soft-deleted (`_deleted`)
    if (hasTaskTombstone(copy, task.id)) continue; // deleted on purpose
    if (baseLive && !baseLive.has(task.id)) continue; // added to the room after this copy's base
    dropped.push(task.id);
  }
  return dropped;
}

/** Identity and sync bookkeeping of a task: never compared as content. */
const TASK_BOOKKEEPING_KEYS: ReadonlySet<string> = new Set(["id", "fieldTimestamps", "updatedAt", "updatedBy", "deletedAt"]);

function fieldStamp(task: Task, field: string): string | undefined {
  const stamps = task.fieldTimestamps as Record<string, unknown> | undefined;
  return stamps && typeof stamps === "object" ? readTimestamp(stamps[field]) : undefined;
}

function sameFieldValue(field: string, a: unknown, b: unknown): boolean {
  if (field === "_deleted") return Boolean(a) === Boolean(b);
  return canonicalFieldJson(field, a) === canonicalFieldJson(field, b);
}

/** Whether a field of `task` differs from `ref` without having been stamped after it. */
function hasOlderValue(task: Task, ref: Task): boolean {
  const keys = new Set([...Object.keys(task), ...Object.keys(ref)]);
  for (const key of keys) {
    if (TASK_BOOKKEEPING_KEYS.has(key)) continue;
    if (sameFieldValue(key, task[key], ref[key])) continue;
    const mine = fieldStamp(task, key);
    if (!mine) return true;
    const theirs = fieldStamp(ref, key);
    if (theirs && compareGuardStamps(mine, theirs) <= 0) return true;
  }
  return false;
}

/**
 * Tasks of `copy` that hold older values than `reference` (the room, or the room state the copy
 * was edited from): a field differs and the copy did not stamp it after the reference did (in the
 * guard's order, `compareGuardStamps`, so a value a fast-clock teammate stamped stays the newer).
 *
 * Every edit made in the app stamps the fields it changes later than the value it replaces
 * (`fieldTimestamps`, see `stampLocalChanges`; restores, undo and "Keep my changes" go through it
 * too). A differing value with an older stamp, or none, is an earlier value: from a copy kept by
 * another tab or an older version of the app, or one from before a change made through the API
 * (which changes values and `updatedAt` but keeps the field stamps, so the room's stamp is then the
 * same as the older copy's). That includes a task deleted in the room (`_deleted`) and live in the
 * copy. Tasks deleted on both sides, and tasks only one side has, are not compared (see
 * `findUntombstonedDrops` and `findRevivedTasks` for those).
 */
export function findOlderTaskValues(copy: JanttData, reference: JanttData): string[] {
  const refById = new Map<string, Task>();
  for (const task of taskList(reference)) {
    if (typeof task.id === "string") refById.set(task.id, task);
  }
  const older: string[] = [];
  for (const task of taskList(copy)) {
    const ref = refById.get(task.id);
    if (!ref || ref === task || (task._deleted && ref._deleted)) continue;
    if (areTasksIdentical(task, ref)) continue;
    if (hasOlderValue(task, ref)) older.push(task.id);
  }
  return older;
}

/** The plan's last save time (`meta.sync.updatedAt`, else `meta.updatedAt`), as `reconcilePlans` reads it. */
function planClock(plan: JanttData): string | undefined {
  const meta = plan.meta as Record<string, unknown> | undefined;
  const sync = meta && typeof meta.sync === "object" && meta.sync !== null ? (meta.sync as Record<string, unknown>) : undefined;
  const at = readTimestamp(sync?.updatedAt) ?? readTimestamp(meta?.updatedAt);
  return at ? `${at}#${typeof sync?.clientId === "string" ? sync.clientId : ""}` : undefined;
}

/**
 * When `reference` deleted the task (or, with `kind` "note", the note) `id` (`refTask` is its copy
 * of the record, if any): the later
 * (`compareGuardStamps`) of its tombstone's `deletedAt` and its soft-deleted copy's `deletedAt`
 * (else `updatedAt`). A deletion without a readable date happened no later than the plan's last
 * save (the epoch when unknown, so only an unstamped copy counts as older). Undefined when the
 * reference has the task live, or holds no deletion of it.
 */
function deletionInReference(
  reference: JanttData,
  id: string,
  refTask: Task | undefined,
  kind: RecordKind = "task"
): string | undefined {
  if (refTask && !refTask._deleted) return undefined;
  const tombstone = taskTombstone(reference, id, kind);
  if (!refTask && !tombstone) return undefined;
  const stone = readTimestamp(tombstone?.deletedAt);
  const soft = refTask ? readTimestamp(refTask.deletedAt) ?? readTimestamp(refTask.updatedAt) : undefined;
  const dated = compareGuardStamps(soft, stone) >= 0 ? soft : stone;
  return dated ?? planClock(reference) ?? EPOCH_TIMESTAMP;
}

/**
 * Tasks live in `copy` that `reference` (the room, or the room state the copy was edited from)
 * deleted, by a tombstone in `meta.tombstones` or a soft-deleted copy (`_deleted`), and that the
 * copy did not edit after the deletion: its latest stamp (`latestTaskStamp`) is not later than the
 * deletion's time (`compareGuardStamps`). The rule `reconcilePlans` uses ("only edits made after the
 * deletion revive it"), without setting aside a deletion a fast-clock teammate stamped more than an
 * hour ahead. Such a copy is from before the deletion: saving it would bring the task back for
 * everyone and drop its tombstone. Undo of a deletion, a Version History restore and "Keep my
 * changes" stamp the task anew (after the deletion, see `stampLocalChanges`), so they still save.
 */
export function findRevivedTasks(copy: JanttData, reference: JanttData): string[] {
  const refById = new Map<string, Task>();
  for (const task of taskList(reference)) {
    if (typeof task.id === "string") refById.set(task.id, task);
  }
  const revived: string[] = [];
  for (const task of taskList(copy)) {
    if (task._deleted || typeof task.id !== "string") continue;
    const ref = refById.get(task.id);
    if (ref === task) continue;
    const deletedAt = deletionInReference(reference, task.id, ref);
    if (deletedAt === undefined) continue;
    if (compareGuardStamps(latestTaskStamp(task), deletedAt) > 0) continue; // edited after the deletion
    revived.push(task.id);
  }
  return revived;
}

/**
 * Tasks live in `reference` (the room, or the room state the copy was edited from) that `copy`
 * removed with a tombstone (`meta.tombstones`) not later than the reference's version of the task
 * (its latest stamp, `latestTaskStamp`, in the order `compareGuardStamps`, so a fast-clock
 * teammate's edit or undo stays the later). The reference edited or brought back the task after
 * that deletion (an edit, an undo, a Version History restore, "Keep my changes"), so the copy is
 * from before that: saving it would delete the task again for everyone. The mirror of
 * `findRevivedTasks`, and the rule `reconcilePlans` uses without a base. Every deletion made in the
 * app is stamped after the version of the task it removes (see `stampLocalChanges`), so it still
 * saves. A tombstone without a date counts as a deletion made on purpose.
 */
export function findStaleDeletions(copy: JanttData, reference: JanttData): string[] {
  const copyIds = new Set(taskList(copy).map((t) => t.id));
  const stale: string[] = [];
  for (const task of taskList(reference)) {
    if (task._deleted || typeof task.id !== "string" || copyIds.has(task.id)) continue;
    const deletedAt = readTimestamp(taskTombstone(copy, task.id)?.deletedAt);
    if (deletedAt === undefined) continue; // no tombstone (see findUntombstonedDrops), or an undated one
    if (compareGuardStamps(deletedAt, latestTaskStamp(task)) <= 0) stale.push(task.id);
  }
  return stale;
}

/**
 * Whether saving `copy` over the room plan `remote` would undo work already in the room: it drops
 * live tasks it never deleted, holds older values of tasks than the room state it was edited from
 * (`base`, the room itself when unknown), still has tasks that state deleted, or deletes tasks with
 * a deletion from before that state's version of them.
 */
export function isOlderCopy(copy: JanttData, remote: JanttData, base?: JanttData | null): boolean {
  const reference = base ?? remote;
  return (
    findUntombstonedDrops(copy, remote, base).length > 0 ||
    findStaleDeletions(copy, reference).length > 0 ||
    findOlderTaskValues(copy, reference).length > 0 ||
    findRevivedTasks(copy, reference).length > 0
  );
}

// ─── The result of a 3-way merge, checked against the room ──────────────────

function recordsById(list: unknown): Map<string, Task> {
  const map = new Map<string, Task>();
  for (const item of Array.isArray(list) ? list : []) {
    if (item && typeof item === "object" && typeof (item as Task).id === "string") map.set((item as Task).id, item as Task);
  }
  return map;
}

/** "<updatedAt>#<updatedBy>" of a task, or undefined without a readable `updatedAt`. */
function recordClock(task: Task): string | undefined {
  const at = readTimestamp(task.updatedAt);
  return at ? `${at}#${typeof task.updatedBy === "string" ? task.updatedBy : ""}` : undefined;
}

/**
 * `room` with each value of the tasks `only` that changed since `base` without a new field stamp
 * dated by the task's own clock (`updatedAt`, when later). The API changes values and `updatedAt` but keeps the
 * field stamps (plans.ts PATCH), so such a value still carries the base's stamp: compared by field
 * stamps alone, an edit made a day before it would count as the newer one.
 */
function withUnstampedChangesDated(room: JanttData, base: JanttData, only: ReadonlySet<string>): JanttData {
  const baseById = recordsById(base.tasks);
  let changed = false;
  const tasks = (Array.isArray(room.tasks) ? room.tasks : []).map((task) => {
    const before = task && typeof task.id === "string" && only.has(task.id) ? baseById.get(task.id) : undefined;
    const clock = before && !task._deleted ? recordClock(task) : undefined;
    if (!before || !clock) return task;
    let stamps: Record<string, string> | null = null;
    for (const key of new Set([...Object.keys(task), ...Object.keys(before)])) {
      if (TASK_BOOKKEEPING_KEYS.has(key) || sameFieldValue(key, task[key], before[key])) continue;
      const stamp = fieldStamp(task, key);
      if (stamp !== fieldStamp(before, key) || compareGuardStamps(clock, stamp) <= 0) continue;
      stamps ??= { ...((task.fieldTimestamps as Record<string, string> | undefined) || {}) };
      stamps[key] = clock;
    }
    if (!stamps) return task;
    changed = true;
    return { ...task, fieldTimestamps: stamps };
  });
  return changed ? { ...room, tasks } : room;
}

/**
 * Whether `merged[key]` is the copy's own edit: the copy's value, changed since its `base`. A value
 * the copy left as it was is not; nor is one the merge made itself (tags or assignees both sides
 * added, a link to a task deleted on the other side removed), which is neither side's.
 */
export function isCopyEdit(key: string, merged: Task, copy: Task | undefined, base: Task | undefined): boolean {
  return Boolean(copy) && sameFieldValue(key, merged[key], copy![key]) && !(base && sameFieldValue(key, copy![key], base[key]));
}

/**
 * The room's tasks, each with the values `merged` (a 3-way merge of `copy`, edited from `base`, into
 * `room`) holds from the copy's own edits in place of the room's, stamped as the copy stamped them:
 * what the merge would write over the room on the copy's behalf, for `findOlderTaskValues` to judge
 * against the room. Values that are not the copy's edits (see `isCopyEdit`) stay the room's here,
 * so they are never taken for older values.
 */
function copyValuesOverRoom(merged: JanttData, copy: JanttData, room: JanttData, base: JanttData): JanttData {
  const result = recordsById(merged.tasks);
  const copyById = recordsById(copy.tasks);
  const baseById = recordsById(base.tasks);
  const tasks = (Array.isArray(room.tasks) ? room.tasks : []).map((roomTask) => {
    const written = roomTask && result.get(roomTask.id);
    const mine = roomTask && copyById.get(roomTask.id);
    if (!written || !mine) return roomTask;
    const before = baseById.get(roomTask.id);
    let view: Task | null = null;
    for (const key of new Set([...Object.keys(written), ...Object.keys(roomTask)])) {
      if (TASK_BOOKKEEPING_KEYS.has(key)) continue;
      if (sameFieldValue(key, written[key], roomTask[key]) || !isCopyEdit(key, written, mine, before)) continue;
      view ??= { ...roomTask, fieldTimestamps: { ...(roomTask.fieldTimestamps || {}) } };
      if (written[key] === undefined) delete view[key];
      else view[key] = written[key];
      const stamp = mine.fieldTimestamps?.[key];
      if (stamp) view.fieldTimestamps![key] = stamp;
      else delete view.fieldTimestamps![key];
    }
    return view ?? roomTask;
  });
  return { ...room, tasks };
}

/**
 * Notes live in `merged` that `room` deleted (a "note" tombstone or a soft-deleted copy) while the
 * copy's `base` still had them live, and that were not edited after the deletion (their latest
 * stamp, `latestTaskStamp`: `updatedAt` or a field stamp). With a base, `reconcilePlans` keeps a
 * note edited on one side over a deletion on the other however old the edit, so a day-old edit
 * would bring back a note deleted an hour ago. A note the base already had deleted was brought back
 * by this device on purpose (an undo), not by an older copy.
 */
function findRevivedNotes(merged: JanttData, room: JanttData, base: JanttData): string[] {
  const roomById = recordsById(room.notes);
  const baseById = recordsById(base.notes);
  const revived: string[] = [];
  for (const note of recordsById(merged.notes).values()) {
    if (note._deleted) continue;
    const before = baseById.get(note.id);
    if (!before || before._deleted) continue;
    const deletedAt = deletionInReference(room, note.id, roomById.get(note.id), "note");
    if (deletedAt === undefined || compareGuardStamps(latestTaskStamp(note), deletedAt) > 0) continue;
    revived.push(note.id);
  }
  return revived;
}

/** What a merge would write over the room on a copy's behalf that undoes newer work in the room. */
export interface MergeOverwrites {
  /** Live room tasks the merge drops without a deletion, or deletes with one from before the room's version of them. */
  dropped: string[];
  /** Tasks whose newer room values the merge replaces with older values of the copy. */
  older: string[];
  /** Tasks the room deleted that the merge brings back, not edited since the deletion. */
  revived: string[];
  /** Notes the room deleted since the copy's base that the merge brings back, not edited since. */
  revivedNotes: string[];
}

export function hasMergeOverwrites(found: MergeOverwrites): boolean {
  return found.dropped.length + found.older.length + found.revived.length + found.revivedNotes.length > 0;
}

/**
 * Checks `merged`, the result of a 3-way merge of `copy` (edited from `base`) into `room`, against
 * the room. The guard's checks judge the copy against its base; the merge then decides what both
 * changed in its own order: it counts a stamp more than an hour ahead as the oldest (a teammate
 * whose clock runs fast), takes a value changed through the API for one as old as its base (the
 * API keeps field stamps), and keeps a task or note edited on one side over a deletion on the
 * other, however old the edit. So what it writes over the room is checked against the room too:
 * a value older than the room's, a task or note brought back, or a deletion from before the room's
 * version of a task. Every edit made in the app is stamped after what it replaces (see
 * `stampLocalChanges`), so it passes.
 */
export function findMergeOverwrites(merged: JanttData, copy: JanttData, room: JanttData, base: JanttData): MergeOverwrites {
  const written = copyValuesOverRoom(merged, copy, room, base);
  const touched = new Set<string>();
  written.tasks.forEach((task, i) => {
    if (task !== room.tasks[i] && task && typeof task.id === "string") touched.add(task.id);
  });
  return {
    dropped: [...findUntombstonedDrops(merged, room), ...findStaleDeletions(merged, room)],
    older: touched.size === 0 ? [] : findOlderTaskValues(written, withUnstampedChangesDated(room, base, touched)),
    revived: findRevivedTasks(merged, room),
    revivedNotes: findRevivedNotes(merged, room, base)
  };
}

const KEYED_LIST_PARTS: ReadonlySet<string> = new Set(["people", "teams", "documents"]);
const KEYED_MAP_PARTS: ReadonlySet<string> = new Set(["categories", "calendars"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneValue<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** Sets an own key (never the prototype, whatever its name), or removes it for `undefined`. */
function putKey(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined) delete target[key];
  else Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function entryOf(container: unknown, id: string, isList: boolean): unknown {
  if (isList) return Array.isArray(container) ? container.find((item) => isPlainRecord(item) && item.id === id) : undefined;
  return isPlainRecord(container) && Object.prototype.hasOwnProperty.call(container, id) ? container[id] : undefined;
}

/** `container` (an id-keyed list or map) with the entry `id` replaced by `entry`, or removed for `undefined`. */
function withEntry(container: unknown, id: string, entry: unknown, isList: boolean): unknown {
  if (isList) {
    const list = Array.isArray(container) ? container : [];
    const at = list.findIndex((item) => isPlainRecord(item) && item.id === id);
    if (at === -1) return entry === undefined ? list : [...list, entry];
    return entry === undefined ? list.filter((_, i) => i !== at) : list.map((item, i) => (i === at ? entry : item));
  }
  const map = { ...(isPlainRecord(container) ? container : {}) };
  putKey(map, id, entry);
  return map;
}

/**
 * Whether `conflict` is a field of a note that both the merge result and the room hold live and
 * that carries no field stamp on either side (the merge ordered it by the notes' `updatedAt`).
 */
function isUnstampedNoteField(conflict: ConflictRecord, merged: JanttData, room: JanttData): boolean {
  if (conflict.type !== "note" || typeof conflict.field !== "string") return false;
  const mergedNote = entryOf(merged.notes, conflict.entityId, true);
  const roomNote = entryOf(room.notes, conflict.entityId, true);
  if (!isPlainRecord(mergedNote) || !isPlainRecord(roomNote) || mergedNote._deleted || roomNote._deleted) return false;
  const stamped = (note: Record<string, unknown>) =>
    isPlainRecord(note.fieldTimestamps) && readTimestamp(note.fieldTimestamps[conflict.field as string]) !== undefined;
  return !stamped(mergedNote) && !stamped(roomNote);
}

/**
 * Plan settings, categories, people, teams, documents and calendars carry no stamps of their own.
 * When a copy and the room both changed one since the copy's base, `reconcilePlans` takes the value
 * of the plan saved last (`meta.sync.updatedAt`), which says nothing about when that value changed
 * (a board renamed yesterday and saved with a task edit today counts as renamed today), and sets
 * aside a teammate's save stamped more than an hour ahead. Nothing orders the two values, so the
 * room's stays: `merge`'s plan with the room's value back wherever it took the copy's (its "meta"
 * conflicts resolved "local"), and its conflicts with those resolved "remote", so this device
 * lists them among its edits that newer ones replaced (Version History and a toast).
 *
 * Notes edited in the app carry no field stamps either (only `updatedAt`, the note's last edit): a
 * note field both changed is ordered by those, with the same flaw (a title edited yesterday and a
 * text edited today count as today). The room's value of such a field stays too. A note field
 * that carries a stamp on either side was ordered by it and is left as the merge decided.
 */
export function withRoomOtherPartValues(
  merge: { mergedData: JanttData; conflicts: ConflictRecord[] },
  room: JanttData
): { data: JanttData; conflicts: ConflictRecord[] } {
  const roomRecord = room as unknown as Record<string, unknown>;
  let data: Record<string, unknown> | null = null;
  const conflicts: ConflictRecord[] = [];
  for (const conflict of merge.conflicts) {
    if (conflict.resolution !== "local" || (conflict.type !== "meta" && !isUnstampedNoteField(conflict, merge.mergedData, room))) {
      conflicts.push(conflict);
      continue;
    }
    const target: Record<string, unknown> = (data ??= { ...(merge.mergedData as unknown as Record<string, unknown>) });
    const slash = conflict.entityId.indexOf("/");
    const part = slash > 0 ? conflict.entityId.slice(0, slash) : conflict.entityId;
    let value: unknown;
    if (conflict.type === "note") {
      // A field of a note both sides edited (see isUnstampedNoteField).
      const field = conflict.field as string;
      const roomNote = entryOf(room.notes, conflict.entityId, true) as Record<string, unknown>;
      const current = entryOf(target.notes, conflict.entityId, true) as Record<string, unknown>;
      value = roomNote[field];
      const next = { ...current };
      putKey(next, field, cloneValue(value));
      target.notes = withEntry(target.notes, conflict.entityId, next, true);
    } else if (conflict.entityId === "meta" && typeof conflict.field === "string") {
      // A plan setting.
      value = isPlainRecord(room.meta) ? room.meta[conflict.field] : undefined;
      const meta = { ...(isPlainRecord(target.meta) ? target.meta : {}) };
      putKey(meta, conflict.field, cloneValue(value));
      target.meta = meta;
    } else if (slash > 0 && (KEYED_LIST_PARTS.has(part) || KEYED_MAP_PARTS.has(part))) {
      // An entry of an id-keyed part (a category, a person...): one of its fields, or the whole entry.
      const id = conflict.entityId.slice(slash + 1);
      const isList = KEYED_LIST_PARTS.has(part);
      const roomEntry = entryOf(roomRecord[part], id, isList);
      const current = entryOf(target[part], id, isList);
      let next: unknown;
      if (typeof conflict.field === "string" && isPlainRecord(roomEntry) && isPlainRecord(current)) {
        value = roomEntry[conflict.field];
        next = { ...current };
        putKey(next as Record<string, unknown>, conflict.field, cloneValue(value));
      } else {
        value = roomEntry;
        next = cloneValue(roomEntry);
      }
      target[part] = withEntry(target[part], id, next, isList);
    } else if (conflict.field === conflict.entityId) {
      // A whole top-level part.
      value = roomRecord[part];
      putKey(target, part, cloneValue(value));
    } else {
      conflicts.push(conflict);
      continue;
    }
    conflicts.push({ ...conflict, resolution: "remote", resolvedValue: value === undefined ? null : value });
  }
  return data ? { data: data as unknown as JanttData, conflicts } : { data: merge.mergedData, conflicts };
}
