import type { JanttData, Task } from "@jantt/core";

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
 * Pure module (no Firebase imports) so the sync hook and tests can use it directly.
 */

export type StaleCopyReason =
  /** The copy lacks live tasks of the room and does not mark them as deleted. */
  | "drops-tasks"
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
}

export class StaleCopyError extends Error implements StaleCopyDetails {
  readonly code = "STALE_COPY";
  readonly reason: StaleCopyReason;
  readonly cloud: JanttData | null;
  readonly cloudRevision: number;
  readonly droppedTaskIds: string[];

  constructor(details: StaleCopyDetails) {
    super(
      details.reason === "drops-tasks"
        ? `Not saved: this copy is older than the cloud room and would remove ${details.droppedTaskIds.length} task${
            details.droppedTaskIds.length === 1 ? "" : "s"
          } for everyone.`
        : "Not saved: this copy was made from an older version of the cloud room."
    );
    this.name = "StaleCopyError";
    this.reason = details.reason;
    this.cloud = details.cloud;
    this.cloudRevision = details.cloudRevision;
    this.droppedTaskIds = details.droppedTaskIds;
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
