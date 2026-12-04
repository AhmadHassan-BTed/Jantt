import {
  areTasksIdentical,
  canonicalFieldJson,
  compareCompositeTimestamps,
  readTimestamp,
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
 * Pure module (no Firebase imports) so the sync hook and tests can use it directly.
 */

export type StaleCopyReason =
  /** The copy lacks live tasks of the room and does not mark them as deleted. */
  | "drops-tasks"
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
}

function tasksCount(count: number): string {
  return `${count} task${count === 1 ? "" : "s"}`;
}

export class StaleCopyError extends Error implements StaleCopyDetails {
  readonly code = "STALE_COPY";
  readonly reason: StaleCopyReason;
  readonly cloud: JanttData | null;
  readonly cloudRevision: number;
  readonly droppedTaskIds: string[];
  readonly olderTaskIds: string[];

  constructor(details: StaleCopyDetails) {
    const olderTaskIds = details.olderTaskIds ?? [];
    super(
      details.reason === "drops-tasks"
        ? `Not saved: this copy is older than the cloud room and would remove ${tasksCount(details.droppedTaskIds.length)} for everyone.`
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

function hasTaskTombstone(plan: JanttData, id: string): boolean {
  const tombstones = plan.meta?.tombstones as Record<string, { entityType?: unknown } | undefined> | undefined;
  if (!tombstones || typeof tombstones !== "object" || !Object.prototype.hasOwnProperty.call(tombstones, id)) return false;
  const entityType = tombstones[id]?.entityType;
  return entityType === undefined || entityType === "task";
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
    if (theirs && compareCompositeTimestamps(mine, theirs) <= 0) return true;
  }
  return false;
}

/**
 * Tasks of `copy` that hold older values than `reference` (the room, or the room state the copy
 * was edited from): a field differs and the copy did not stamp it after the reference did.
 *
 * Every edit made in the app stamps the fields it changes later than the value it replaces
 * (`fieldTimestamps`, see `stampLocalChanges`; restores, undo and "Keep my changes" go through it
 * too). A differing value with an older stamp, or none, is an earlier value: from a copy kept by
 * another tab or an older version of the app, or one from before a change made through the API
 * (which changes values and `updatedAt` but keeps the field stamps, so the room's stamp is then the
 * same as the older copy's). That includes a task deleted in the room (`_deleted`) and live in the
 * copy. Tasks deleted on both sides, and tasks only one side has, are not compared (see
 * `findUntombstonedDrops` for those).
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

/**
 * Whether saving `copy` over the room plan `remote` would undo work already in the room: it drops
 * live tasks it never deleted, or holds older values of tasks than the room state it was edited
 * from (`base`, the room itself when unknown).
 */
export function isOlderCopy(copy: JanttData, remote: JanttData, base?: JanttData | null): boolean {
  return findUntombstonedDrops(copy, remote, base).length > 0 || findOlderTaskValues(copy, base ?? remote).length > 0;
}
