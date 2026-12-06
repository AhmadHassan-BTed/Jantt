import { RECORD_SYNC_KEYS, canonicalFieldJson, diffDays, isValidISODate, type JanttData, type Task } from "@jantt/core";
import { notice, type NoticeDetail } from "../../notices";
import type { PlanDiff } from "./types";

function getTaskLabel(task: Task): string {
  return task.label || (task as any).name || task.id;
}

export function computePlanDiff(oldPlan: JanttData | null, newPlan: JanttData): PlanDiff {
  const oldTasks = (oldPlan?.tasks || []).filter((t) => !t._deleted);
  const newTasks = (newPlan.tasks || []).filter((t) => !t._deleted);

  const oldTaskMap = new Map<string, Task>(oldTasks.map((t) => [t.id, t]));
  const newTaskMap = new Map<string, Task>(newTasks.map((t) => [t.id, t]));

  const tasksAdded: string[] = [];
  const tasksRemoved: string[] = [];
  const tasksModified: PlanDiff["tasksModified"] = [];

  // Identify added & modified tasks
  for (const nextTask of newTasks) {
    const prevTask = oldTaskMap.get(nextTask.id);
    if (!prevTask) {
      tasksAdded.push(getTaskLabel(nextTask));
      continue;
    }

    const changedFields: string[] = [];
    const checkedKeys = new Set([...Object.keys(prevTask), ...Object.keys(nextTask)]);
    for (const stamp of ["updatedAt", "updatedBy", "fieldTimestamps"]) checkedKeys.delete(stamp);

    for (const key of checkedKeys) {
      const vOld = prevTask[key];
      const vNew = nextTask[key];
      if (JSON.stringify(vOld) !== JSON.stringify(vNew)) {
        changedFields.push(String(key));
      }
    }

    if (changedFields.length > 0) {
      tasksModified.push({
        id: nextTask.id,
        label: getTaskLabel(nextTask),
        changedFields,
        dateChanges: (["start", "end"] as const).filter(key => changedFields.includes(key)).map(key => {
          const from = prevTask[key], to = nextTask[key];
          const delta = isValidISODate(from) && isValidISODate(to) ? diffDays(from, to) : null;
          return notice("services.ai.diff.dateChange", { type: key === "start" ? notice("services.ai.diff.start") : notice("services.ai.diff.finish"), from, to, delta: delta === null ? "" : ` (${delta > 0 ? "+" : ""}${delta}d)` });
        })
      });
    }
  }

  // Identify removed tasks
  for (const prevTask of oldTasks) {
    if (!newTaskMap.has(prevTask.id)) {
      tasksRemoved.push(getTaskLabel(prevTask));
    }
  }

  // Meta diff
  const metaChanged: string[] = [];
  const beforeMeta = oldPlan?.meta || {}, afterMeta = newPlan.meta || {};
  const bookkeeping = new Set(["revision", "contentHash", "sync", "updatedAt", "tombstones"]);
  for (const key of new Set([...Object.keys(beforeMeta), ...Object.keys(afterMeta)])) {
    if (!bookkeeping.has(key) && JSON.stringify(beforeMeta[key]) !== JSON.stringify(afterMeta[key])) metaChanged.push(key);
  }

  const categoriesChanged = JSON.stringify(oldPlan?.categories || {}) !== JSON.stringify(newPlan.categories || {});
  const peopleChanged = JSON.stringify(oldPlan?.people || []) !== JSON.stringify(newPlan.people || []);
  const otherUpdates = ["teams", "documents", "calendars"].filter(key => JSON.stringify(oldPlan?.[key]) !== JSON.stringify(newPlan[key]));
  const notesChanged = JSON.stringify(oldPlan?.notes || []) !== JSON.stringify(newPlan.notes || []);

  // Summary generation
  const summaryParts: NoticeDetail[] = [];
  if (tasksAdded.length > 0) summaryParts.push(notice(tasksAdded.length === 1 ? "services.ai.diff.addedOne" : "services.ai.diff.added", { count: tasksAdded.length }));
  if (tasksModified.length > 0) summaryParts.push(notice(tasksModified.length === 1 ? "services.ai.diff.modifiedOne" : "services.ai.diff.modified", { count: tasksModified.length }));
  if (tasksRemoved.length > 0) summaryParts.push(notice(tasksRemoved.length === 1 ? "services.ai.diff.removedOne" : "services.ai.diff.removed", { count: tasksRemoved.length }));
  if (metaChanged.length > 0) summaryParts.push(notice("services.ai.diff.metaUpdated", { keys: metaChanged.join(", ") }));
  if (categoriesChanged) summaryParts.push(notice("services.ai.diff.categoriesUpdated"));
  if (peopleChanged) summaryParts.push(notice("services.ai.diff.peopleUpdated"));
  if (notesChanged) summaryParts.push(notice("services.ai.diff.notesUpdated"));

  for (const key of otherUpdates) summaryParts.push(notice("services.ai.diff.keyUpdated", { key }));
  const summary = summaryParts.length > 0 ? summaryParts : [notice("services.ai.diff.noDifferences")];

  return {
    tasksAdded,
    tasksRemoved,
    tasksModified,
    metaChanged,
    categoriesChanged,
    peopleChanged,
    notesChanged,
    summary
  };
}

/** "Added 2 tasks • Modified 1 task", or the empty-diff sentence, from the task groups only. */
export function summarizeTaskChanges(diff: Pick<PlanDiff, "tasksAdded" | "tasksModified" | "tasksRemoved">): NoticeDetail[] {
  const parts: NoticeDetail[] = [];
  if (diff.tasksAdded.length > 0) parts.push(notice(diff.tasksAdded.length === 1 ? "services.ai.diff.addedOne" : "services.ai.diff.added", { count: diff.tasksAdded.length }));
  if (diff.tasksModified.length > 0) parts.push(notice(diff.tasksModified.length === 1 ? "services.ai.diff.modifiedOne" : "services.ai.diff.modified", { count: diff.tasksModified.length }));
  if (diff.tasksRemoved.length > 0) parts.push(notice(diff.tasksRemoved.length === 1 ? "services.ai.diff.removedOne" : "services.ai.diff.removed", { count: diff.tasksRemoved.length }));
  return parts.length > 0 ? parts : [notice("services.ai.diff.noTaskDifferences")];
}

/**
 * The task part of a plan diff (added, removed, changed tasks with their fields and date
 * changes) without plan settings, categories, people or notes: what the stale-copy and restore
 * dialogs list.
 */
export function onlyTaskChanges(diff: PlanDiff): PlanDiff {
  return {
    tasksAdded: diff.tasksAdded,
    tasksRemoved: diff.tasksRemoved,
    tasksModified: diff.tasksModified,
    metaChanged: [],
    categoriesChanged: false,
    peopleChanged: false,
    notesChanged: false,
    summary: summarizeTaskChanges(diff)
  };
}

/**
 * The tasks that really differ from `oldPlan` to `newPlan` (added, removed, changed with their
 * fields and date changes), compared as the sync engine compares them (`canonicalFieldJson`): a
 * null, empty or default value equals a missing one, `dependsOn` compares by its links, and sync
 * bookkeeping never counts. A plan decoded from the cloud drops null and empty values that an
 * editor copy keeps, so a plain comparison would list tasks that do not differ. What the
 * stale-copy and Version History dialogs list.
 */
export function computeTaskChanges(oldPlan: JanttData | null, newPlan: JanttData): PlanDiff {
  const diff = computePlanDiff(oldPlan, newPlan);
  const oldById = new Map<string, Task>((oldPlan?.tasks || []).filter((t) => t && !t._deleted).map((t) => [t.id, t]));
  const newById = new Map<string, Task>((newPlan.tasks || []).filter((t) => t && !t._deleted).map((t) => [t.id, t]));
  const tasksModified: PlanDiff["tasksModified"] = [];
  for (const entry of diff.tasksModified) {
    const prev = oldById.get(entry.id);
    const next = newById.get(entry.id);
    const changedFields =
      prev && next
        ? entry.changedFields.filter(
            (key) => !RECORD_SYNC_KEYS.has(key) && canonicalFieldJson(key, prev[key]) !== canonicalFieldJson(key, next[key])
          )
        : entry.changedFields;
    if (changedFields.length === 0) continue;
    if (changedFields.length === entry.changedFields.length) {
      tasksModified.push(entry);
      continue;
    }
    const dateTypeKeys = new Set<string>();
    if (changedFields.includes("start")) dateTypeKeys.add("services.ai.diff.start");
    if (changedFields.includes("end")) dateTypeKeys.add("services.ai.diff.finish");
    tasksModified.push({
      ...entry,
      changedFields,
      dateChanges: (entry.dateChanges || []).filter((line) => {
        const typeParam = line.params?.type;
        return Boolean(typeParam && typeof typeParam === "object" && !Array.isArray(typeParam) && dateTypeKeys.has(typeParam.key));
      })
    });
  }
  return onlyTaskChanges({ ...diff, tasksModified });
}
