import { useMemo } from "react";
import {
  formatResolvedStatusLabel,
  getStatusRegistry,
  isTaskDone,
  normalizePlanStatuses,
  resolveTaskStatus,
  type CustomStatusDef,
  type JanttData,
  type ResolvedTaskStatus,
  type StatusRegistry,
  type Task
} from "@jantt/core";

/**
 * A board's statuses as the views need them: the registry (built-ins, then the board's own) and
 * the live rows by id, so an automatic status can be resolved per row ("Waiting on IELTS
 * (IELTS result)", then "Apply now" once that row is done). Nothing here is stored.
 */
export interface BoardStatuses {
  registry: StatusRegistry;
  tasksById: ReadonlyMap<string, Task>;
}

export function buildBoardStatuses(plan: JanttData | null | undefined): BoardStatuses {
  const tasksById = new Map<string, Task>();
  for (const t of plan?.tasks || []) if (t && typeof t.id === "string") tasksById.set(t.id, t);
  return { registry: getStatusRegistry(plan ?? null), tasksById };
}

/** Memoized {@link buildBoardStatuses}: recomputed when the plan's statuses or rows change. */
export function useBoardStatuses(plan: JanttData | null | undefined): BoardStatuses {
  const statuses = plan?.meta?.statuses;
  const tasks = plan?.tasks;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => buildBoardStatuses(plan), [statuses, tasks]);
}

/**
 * True when a row counts as finished on this board: the core rule (completed, 100%) or a status of
 * the board's own whose category is done (a "Sent" status stays done, never rewritten to completed).
 */
export function isRowDone(task: Task | null | undefined, registry: StatusRegistry): boolean {
  if (!task) return false;
  if (isTaskDone(task, registry)) return true;
  const raw = typeof task.status === "string" ? task.status.trim() : "";
  const opt = raw ? registry.get(raw) : undefined;
  return Boolean(opt?.custom && opt.category === "done");
}

/** What a row's status shows now, with the label to display (blocking rows named). */
export function describeTaskStatus(task: Task, statuses: BoardStatuses): { resolved: ResolvedTaskStatus; label: string; title: string } {
  const resolved = resolveTaskStatus(task, statuses.registry, statuses.tasksById);
  const label = formatResolvedStatusLabel(resolved);
  let title = label;
  if (resolved.automatic) {
    const stored = statuses.registry.get(resolved.storedId);
    title =
      resolved.blockers.length > 0
        ? `${label}: automatic, waiting on ${resolved.blockers.map((b) => b.label).join(", ")}`
        : resolved.id !== resolved.storedId
          ? `${label}: automatic (${stored?.label ?? resolved.storedId}), every gate is done`
          : `${label}: automatic, no rows gate it yet`;
  }
  return { resolved, label, title };
}

/**
 * `plan` with its custom statuses set to `defs` (cleaned as every reader cleans them). An empty
 * list removes `meta.statuses`, so a board without custom statuses stays exactly as before.
 */
export function withPlanStatuses(plan: JanttData, defs: ReadonlyArray<CustomStatusDef>): JanttData {
  const cleaned = normalizePlanStatuses(defs.map((d) => ({ ...d })));
  const meta = { ...(plan.meta || {}) } as NonNullable<JanttData["meta"]>;
  if (cleaned.length > 0) meta.statuses = cleaned;
  else delete meta.statuses;
  return { ...plan, meta };
}
