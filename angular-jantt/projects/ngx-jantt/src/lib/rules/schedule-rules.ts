import { resolveSchedule } from '@jantt/core';
import type { Task } from '@jantt/core';
import type { JanttLocale } from '../i18n/messages';
import type {
  PlanCheckOptions,
  PlanCheckResult,
  PlanErrorCode,
  PlanRule,
  PlanSupportStatus,
  PlanValidationIssue,
  ProjectLink,
  ProjectPlan,
  ProjectTask
} from '../contracts/project-plan';

export interface RuleMessages {
  unsupportedCalendar: string;
  unsupportedDefaultGap: (gap: unknown) => string;
  unsupportedTaskCalendar: (taskLabel: string) => string;
  unsupportedLinkType: (type: string, linkId: string, source: string, target: string) => string;
  unsupportedLinkLag: (lagDays: number, linkId: string) => string;
  unsupportedMetaTimestamp: (field: string, value: string) => string;
  unsupportedTaskTimestamp: (taskLabel: string, field: string, value: string) => string;
  invalidTaskId: string;
  duplicateTaskId: (taskId: string) => string;
  invalidTaskDate: (taskLabel: string, start: string, end: string) => string;
  invalidDateRange: (taskLabel: string, start: string, end: string) => string;
  invalidMetaEnd: (value: string) => string;
  duplicateOrMissingLinkId: (linkId: string) => string;
  selfDependency: (taskId: string) => string;
  missingPredecessor: (source: string, target: string) => string;
  missingLinkTarget: (target: string, linkId: string) => string;
  lockFlagChangeDenied: (taskLabel: string) => string;
  lockedTaskDateModified: (taskLabel: string, start: string, end: string) => string;
  lockedTaskDeleted: (taskLabel: string) => string;
  cycleDetected: (cycleLabels: string) => string;
  lockedTaskConflict: (succLabel: string, succStart: string, predLabel: string, predEnd: string) => string;
  dependencyViolated: (succLabel: string, succStart: string, predLabel: string, predEnd: string) => string;
  projectEndExceeded: (taskLabel: string, taskEnd: string, metaEnd: string) => string;
  invalidPlanChange: string;
  invalidDialogChange: string;
  taskMissingInConfirmed: (taskId: string) => string;
}

const RULE_MESSAGES_DE: RuleMessages = {
  unsupportedCalendar:
    'Abweichender Arbeitszeitkalender wird im Piloten nur im Lesemodus angezeigt.',
  unsupportedDefaultGap: (gap) =>
    `Abweichender Standardabstand (defaultGapDays = ${String(gap)}) wird im Piloten nur im Lesemodus unterstützt.`,
  unsupportedTaskCalendar: (taskLabel) =>
    `Aufgabe "${taskLabel}" nutzt einen eigenen Arbeitszeitkalender (nur Lesemodus).`,
  unsupportedLinkType: (type, linkId, source, target) =>
    `Beziehungstyp "${type}" in Link "${linkId}" (${source} → ${target}) wird im Piloten nur im Lesemodus unterstützt.`,
  unsupportedLinkLag: (lagDays, linkId) =>
    `Individueller Zeitversatz (${lagDays} Tage) in Link "${linkId}" wird im Piloten nur im Lesemodus unterstützt.`,
  unsupportedMetaTimestamp: (field, value) =>
    `Zeitangabe mit Uhrzeit in ${field} ("${value}") wird nur im Lesemodus angezeigt.`,
  unsupportedTaskTimestamp: (taskLabel, field, value) =>
    `Aufgabe "${taskLabel}" enthält eine Uhrzeit in ${field} ("${value}") und wird nur im Lesemodus angezeigt.`,
  invalidTaskId: 'Aufgabe ohne gültige ID gefunden.',
  duplicateTaskId: (taskId) => `Doppelte Aufgaben-ID "${taskId}".`,
  invalidTaskDate: (taskLabel, start, end) =>
    `Ungültiges Datum bei Aufgabe "${taskLabel}" (${start} bis ${end}).`,
  invalidDateRange: (taskLabel, start, end) =>
    `Enddatum (${end}) liegt vor Startdatum (${start}) bei Aufgabe "${taskLabel}".`,
  invalidMetaEnd: (value) => `Ungültiges Projektenddatum in meta.end: "${value}".`,
  duplicateOrMissingLinkId: (linkId) => `Doppelte oder fehlende Link-ID "${linkId}".`,
  selfDependency: (taskId) => `Aufgabe "${taskId}" darf nicht von sich selbst abhängen.`,
  missingPredecessor: (source, target) =>
    `Unbekannter Vorgänger "${source}" für Aufgabe "${target}".`,
  missingLinkTarget: (target, linkId) =>
    `Unbekannter Nachfolger "${target}" in Link "${linkId}".`,
  lockFlagChangeDenied: (taskLabel) =>
    `Sperrstatus der Aufgabe "${taskLabel}" darf ohne Berechtigung nicht geändert werden.`,
  lockedTaskDateModified: (taskLabel, start, end) =>
    `Gesperrte Aufgabe "${taskLabel}" darf zeitlich nicht verändert werden (${start}–${end}).`,
  lockedTaskDeleted: (taskLabel) =>
    `Gesperrte Aufgabe "${taskLabel}" darf nicht gelöscht werden.`,
  cycleDetected: (cycleLabels) => `Zyklische Abhängigkeit erkannt (${cycleLabels}).`,
  lockedTaskConflict: (succLabel, succStart, predLabel, predEnd) =>
    `Gesperrter Nachfolger "${succLabel}" (${succStart}) kann nicht nach "${predLabel}" (Ende ${predEnd}) verschoben werden.`,
  dependencyViolated: (succLabel, succStart, predLabel, predEnd) =>
    `Abhängigkeit verletzt: "${succLabel}" (${succStart}) beginnt nicht nach "${predLabel}" (${predEnd}).`,
  projectEndExceeded: (taskLabel, taskEnd, metaEnd) =>
    `Aufgabe "${taskLabel}" endet am ${taskEnd} und überschreitet das Projektende ${metaEnd}.`,
  invalidPlanChange: 'Ungültige Änderung am Projektplan.',
  invalidDialogChange: 'Ungültige Änderung im Dialog.',
  taskMissingInConfirmed: (taskId) =>
    `Aufgabe "${taskId}" existiert im bestätigten Plan nicht mehr.`
};

const RULE_MESSAGES_EN: RuleMessages = {
  unsupportedCalendar:
    'Custom working-time calendars are displayed in read-only mode in the pilot.',
  unsupportedDefaultGap: (gap) =>
    `Custom default gap (defaultGapDays = ${String(gap)}) is only supported in read-only mode.`,
  unsupportedTaskCalendar: (taskLabel) =>
    `Task "${taskLabel}" uses a custom working-time calendar (read-only mode).`,
  unsupportedLinkType: (type, linkId, source, target) =>
    `Link type "${type}" on link "${linkId}" (${source} → ${target}) is only supported in read-only mode.`,
  unsupportedLinkLag: (lagDays, linkId) =>
    `Custom lag (${lagDays} days) on link "${linkId}" is only supported in read-only mode.`,
  unsupportedMetaTimestamp: (field, value) =>
    `Timestamp with time of day in ${field} ("${value}") is displayed in read-only mode.`,
  unsupportedTaskTimestamp: (taskLabel, field, value) =>
    `Task "${taskLabel}" contains a time of day in ${field} ("${value}") and is displayed in read-only mode.`,
  invalidTaskId: 'Found a task without a valid ID.',
  duplicateTaskId: (taskId) => `Duplicate task ID "${taskId}".`,
  invalidTaskDate: (taskLabel, start, end) =>
    `Invalid date on task "${taskLabel}" (${start} to ${end}).`,
  invalidDateRange: (taskLabel, start, end) =>
    `End date (${end}) is before start date (${start}) on task "${taskLabel}".`,
  invalidMetaEnd: (value) => `Invalid project end date in meta.end: "${value}".`,
  duplicateOrMissingLinkId: (linkId) => `Duplicate or missing link ID "${linkId}".`,
  selfDependency: (taskId) => `Task "${taskId}" cannot depend on itself.`,
  missingPredecessor: (source, target) =>
    `Unknown predecessor "${source}" for task "${target}".`,
  missingLinkTarget: (target, linkId) =>
    `Unknown successor "${target}" in link "${linkId}".`,
  lockFlagChangeDenied: (taskLabel) =>
    `Lock status of task "${taskLabel}" cannot be changed without permission.`,
  lockedTaskDateModified: (taskLabel, start, end) =>
    `Locked task "${taskLabel}" dates cannot be modified (${start}–${end}).`,
  lockedTaskDeleted: (taskLabel) =>
    `Locked task "${taskLabel}" cannot be deleted.`,
  cycleDetected: (cycleLabels) => `Circular dependency detected (${cycleLabels}).`,
  lockedTaskConflict: (succLabel, succStart, predLabel, predEnd) =>
    `Locked successor "${succLabel}" (${succStart}) cannot be shifted after "${predLabel}" (ends ${predEnd}).`,
  dependencyViolated: (succLabel, succStart, predLabel, predEnd) =>
    `Dependency violated: "${succLabel}" (${succStart}) does not start after "${predLabel}" (${predEnd}).`,
  projectEndExceeded: (taskLabel, taskEnd, metaEnd) =>
    `Task "${taskLabel}" ends on ${taskEnd} and exceeds project end ${metaEnd}.`,
  invalidPlanChange: 'Invalid change to project plan.',
  invalidDialogChange: 'Invalid change in task dialog.',
  taskMissingInConfirmed: (taskId) =>
    `Task "${taskId}" no longer exists in the confirmed plan.`
};

export function getRuleMessages(locale: JanttLocale = 'en'): RuleMessages {
  return locale === 'de' ? RULE_MESSAGES_DE : RULE_MESSAGES_EN;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE =
  /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;
const MS_PER_DAY = 86_400_000;

function deepClone<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  return structuredClone(value);
}

export function parseIsoEpochDay(dateStr: unknown): number | null {
  if (typeof dateStr !== 'string') return null;
  const match = ISO_DATE_RE.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const d = new Date(utcMs);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return Math.floor(utcMs / MS_PER_DAY);
}

export function formatIsoEpochDay(epochDay: number): string {
  const d = new Date(epochDay * MS_PER_DAY);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addCalendarDays(dateStr: string, days: number): string {
  const epoch = parseIsoEpochDay(dateStr);
  if (epoch === null) return dateStr;
  return formatIsoEpochDay(epoch + days);
}

export function isIsoDateTimeWithTime(dateStr: unknown): boolean {
  if (typeof dateStr !== 'string') return false;
  const match = ISO_DATETIME_RE.exec(dateStr.trim());
  if (!match) return false;
  if (parseIsoEpochDay(match[1]) === null) return false;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  const second = match[4] !== undefined ? Number(match[4]) : 0;
  return hour <= 23 && minute <= 59 && second <= 59;
}

/**
 * Inspects whether a plan uses only features supported for editing in v1:
 * FS links with lagDays === 0, whole calendar days (no time-of-day timestamps),
 * calendar days including weekends, and defaultGapDays === 1 (or omitted).
 */
export function inspectPlanSupport(
  plan: ProjectPlan,
  locale: JanttLocale = 'en'
): PlanSupportStatus {
  const msg = getRuleMessages(locale);
  const reasons: string[] = [];

  if (plan.meta?.calendar || plan.meta?.useWorkingDays === true) {
    reasons.push(msg.unsupportedCalendar);
  }

  if (
    plan.meta?.defaultGapDays !== undefined &&
    plan.meta.defaultGapDays !== 1
  ) {
    reasons.push(msg.unsupportedDefaultGap(plan.meta.defaultGapDays));
  }

  if (isIsoDateTimeWithTime(plan.meta?.start)) {
    reasons.push(msg.unsupportedMetaTimestamp('meta.start', String(plan.meta!.start)));
  }
  if (isIsoDateTimeWithTime(plan.meta?.end)) {
    reasons.push(msg.unsupportedMetaTimestamp('meta.end', String(plan.meta!.end)));
  }

  for (const task of plan.tasks ?? []) {
    const taskLabel = task.title || task.id;
    if (task['calendar'] || task['calendarId']) {
      reasons.push(msg.unsupportedTaskCalendar(taskLabel));
    }
    if (isIsoDateTimeWithTime(task.start)) {
      reasons.push(msg.unsupportedTaskTimestamp(taskLabel, 'start', task.start));
    }
    if (isIsoDateTimeWithTime(task.end)) {
      reasons.push(msg.unsupportedTaskTimestamp(taskLabel, 'end', task.end));
    }
  }

  for (const link of plan.links ?? []) {
    const type = (link.type || 'FS').toUpperCase();
    if (type !== 'FS') {
      reasons.push(msg.unsupportedLinkType(type, link.id, link.source, link.target));
    }
    if ((link.lagDays ?? 0) !== 0) {
      reasons.push(msg.unsupportedLinkLag(link.lagDays ?? 0, link.id));
    }
  }

  return {
    supported: reasons.length === 0,
    readOnlyReasons: reasons
  };
}

/** Binary min-heap keyed by original row index for O((V + E) log V) deterministic topo sort. */
class MinIndexHeap {
  private readonly items: Array<{ index: number; id: string }> = [];

  get size(): number {
    return this.items.length;
  }

  push(index: number, id: string): void {
    this.items.push({ index, id });
    this.siftUp(this.items.length - 1);
  }

  pop(): string | undefined {
    const n = this.items.length;
    if (n === 0) return undefined;
    const top = this.items[0].id;
    const last = this.items.pop()!;
    if (n > 1) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].index <= this.items[i].index) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[i];
      this.items[i] = tmp;
      i = parent;
    }
  }

  private siftDown(i: number): void {
    const n = this.items.length;
    while (true) {
      let smallest = i;
      const left = (i << 1) + 1;
      const right = left + 1;
      if (left < n && this.items[left].index < this.items[smallest].index) smallest = left;
      if (right < n && this.items[right].index < this.items[smallest].index) smallest = right;
      if (smallest === i) break;
      const tmp = this.items[i];
      this.items[i] = this.items[smallest];
      this.items[smallest] = tmp;
      i = smallest;
    }
  }
}

interface TopoResult {
  order: string[];
  cycleTaskIds: string[] | null;
}

function topologicalSortTasks(tasks: ProjectTask[], links: ProjectLink[]): TopoResult {
  const indexById = new Map<string, number>();
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  tasks.forEach((task, idx) => {
    indexById.set(task.id, idx);
    inDegree.set(task.id, 0);
    adj.set(task.id, []);
  });

  const seenEdges = new Set<string>();
  for (const link of links) {
    if (!indexById.has(link.source) || !indexById.has(link.target)) continue;
    const key = `${link.source}\u0000${link.target}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    adj.get(link.source)!.push(link.target);
    inDegree.set(link.target, (inDegree.get(link.target) ?? 0) + 1);
  }

  const heap = new MinIndexHeap();
  tasks.forEach((task, idx) => {
    if ((inDegree.get(task.id) ?? 0) === 0) {
      heap.push(idx, task.id);
    }
  });

  const order: string[] = [];
  const placed = new Set<string>();
  while (heap.size > 0) {
    const current = heap.pop()!;
    order.push(current);
    placed.add(current);
    for (const next of adj.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        heap.push(indexById.get(next) ?? 0, next);
      }
    }
  }

  if (order.length < tasks.length) {
    const remaining = tasks.filter((t) => !placed.has(t.id)).map((t) => t.id);
    return { order, cycleTaskIds: remaining };
  }

  return { order, cycleTaskIds: null };
}

/**
 * Resolves FS (lagDays === 0) schedule forward shifts using topological ordering
 * and bijective text-prefixed IDs around `@jantt/core`'s `resolveSchedule`, then
 * verifies every edge and restores original IDs and row order.
 * When `affectedTaskIds` is supplied, only tasks inside that set may be shifted;
 * untouched tasks outside it remain pinned at their current dates.
 * Never mutates the input plan.
 */
export function resolveProjectSchedule(
  plan: ProjectPlan,
  affectedTaskIds?: ReadonlySet<string>
): ProjectPlan {
  const cloned = deepClone(plan);
  if (affectedTaskIds !== undefined && affectedTaskIds.size === 0) {
    return cloned;
  }
  const tasks = cloned.tasks ?? [];
  const links = cloned.links ?? [];
  if (tasks.length === 0) {
    return cloned;
  }

  const byId = new Map<string, ProjectTask>();
  for (const t of tasks) {
    if (byId.has(t.id)) {
      return cloned;
    }
    byId.set(t.id, t);
  }

  const supportedLinks = links.filter(
    (l) =>
      byId.has(l.source) &&
      byId.has(l.target) &&
      l.source !== l.target &&
      (l.type || 'FS').toUpperCase() === 'FS' &&
      (l.lagDays ?? 0) === 0
  );

  const topo = topologicalSortTasks(tasks, supportedLinks);
  if (topo.cycleTaskIds !== null) {
    return cloned;
  }

  const isPinned = (id: string, task: ProjectTask): boolean =>
    Boolean(task.locked) || (affectedTaskIds !== undefined && !affectedTaskIds.has(id));

  const padWidth = Math.max(4, String(topo.order.length).length);
  const origToPrefixed = new Map<string, string>();
  const prefixedToOrig = new Map<string, string>();
  topo.order.forEach((origId, idx) => {
    const prefixed = `T_${String(idx).padStart(padWidth, '0')}`;
    origToPrefixed.set(origId, prefixed);
    prefixedToOrig.set(prefixed, origId);
  });

  const predsByTarget = new Map<string, string[]>();
  for (const link of supportedLinks) {
    const list = predsByTarget.get(link.target) ?? [];
    list.push(link.source);
    predsByTarget.set(link.target, list);
  }

  const prefixedTasks: Task[] = topo.order.map((origId) => {
    const t = byId.get(origId)!;
    const preds = predsByTarget.get(origId) ?? [];
    return {
      id: origToPrefixed.get(origId)!,
      label: t.title,
      category: t.category || 'general',
      start: t.start,
      end: t.end,
      locked: isPinned(origId, t),
      milestone: t.milestone,
      dependsOn: preds.map((p) => origToPrefixed.get(p)!)
    };
  });

  const coreResolved = resolveSchedule(prefixedTasks, 1);

  const resolvedDatesByOrigId = new Map<string, { start: string; end: string }>();
  for (const rt of coreResolved) {
    const origId = prefixedToOrig.get(rt.id);
    if (origId) {
      resolvedDatesByOrigId.set(origId, { start: rt.start, end: rt.end });
    }
  }

  // Post-verification of every edge + duration preservation (fallback pass if core diverges)
  let needsFallback = false;
  for (const origId of topo.order) {
    const origTask = byId.get(origId)!;
    const res = resolvedDatesByOrigId.get(origId);
    const origStart = parseIsoEpochDay(origTask.start);
    const origEnd = parseIsoEpochDay(origTask.end);
    if (!res || origStart === null || origEnd === null || origEnd < origStart) {
      continue;
    }
    const resStart = parseIsoEpochDay(res.start);
    const resEnd = parseIsoEpochDay(res.end);
    if (resStart === null || resEnd === null || resEnd - resStart !== origEnd - origStart) {
      needsFallback = true;
      break;
    }
    if (isPinned(origId, origTask) && (resStart !== origStart || resEnd !== origEnd)) {
      needsFallback = true;
      break;
    }
    if (!isPinned(origId, origTask)) {
      const preds = predsByTarget.get(origId) ?? [];
      let requiredStart = origStart;
      for (const predId of preds) {
        const predDates = resolvedDatesByOrigId.get(predId);
        const predEnd = predDates ? parseIsoEpochDay(predDates.end) : null;
        if (predEnd !== null && predEnd + 1 > requiredStart) {
          requiredStart = predEnd + 1;
        }
      }
      if (resStart !== requiredStart) {
        needsFallback = true;
        break;
      }
    }
  }

  if (needsFallback) {
    const exactDates = new Map<string, { start: number; end: number }>();
    for (const origId of topo.order) {
      const origTask = byId.get(origId)!;
      const origStart = parseIsoEpochDay(origTask.start);
      const origEnd = parseIsoEpochDay(origTask.end);
      if (origStart === null || origEnd === null || origEnd < origStart) {
        continue;
      }
      const duration = origEnd - origStart;
      if (isPinned(origId, origTask)) {
        exactDates.set(origId, { start: origStart, end: origEnd });
      } else {
        let minStart = origStart;
        for (const predId of predsByTarget.get(origId) ?? []) {
          const pred = exactDates.get(predId);
          if (pred && pred.end + 1 > minStart) {
            minStart = pred.end + 1;
          }
        }
        exactDates.set(origId, { start: minStart, end: minStart + duration });
      }
    }
    for (const [origId, range] of exactDates.entries()) {
      resolvedDatesByOrigId.set(origId, {
        start: formatIsoEpochDay(range.start),
        end: formatIsoEpochDay(range.end)
      });
    }
  }

  cloned.tasks = tasks.map((task) => {
    const updated = resolvedDatesByOrigId.get(task.id);
    if (!updated) return task;
    return {
      ...task,
      start: updated.start,
      end: updated.end
    };
  });

  return cloned;
}

function buildResult(
  plan: ProjectPlan,
  issues: PlanValidationIssue[],
  support: PlanSupportStatus
): PlanCheckResult {
  const first = issues[0];
  return {
    ok: issues.length === 0,
    plan,
    issues,
    reason: first?.message,
    code: first?.code,
    affectedTaskIds: first?.taskIds,
    affectedLinkIds: first?.linkIds,
    support
  };
}

/**
 * Validates (and optionally resolves) a `ProjectPlan` candidate against an optional confirmed plan
 * and optional host-supplied domain rule. Never mutates inputs.
 *
 * - Default (`autoResolve: true`): forward-shifts unlocked successors before checking links & `meta.end`,
 *   returning the resolved plan in `result.plan`.
 * - Strict snapshot validation (`autoResolve: false`): validates `candidate` dates as-is so violated
 *   dependencies are rejected immediately without auto-shifting.
 * - `rejectUnsupported: true`: rejects plans with unsupported link types, lagDays != 0, working calendars,
 *   or defaultGapDays != 1 with `UNSUPPORTED_FEATURE`.
 */
function computeAffectedTaskIds(
  tasks: ProjectTask[],
  links: ProjectLink[],
  taskById: ReadonlyMap<string, ProjectTask>,
  confirmedById: ReadonlyMap<string, ProjectTask>,
  confirmedFsLinkKeys: ReadonlySet<string>
): Set<string> {
  const dirtyRoots = new Set<string>();
  const dateChangedIds = new Set<string>();
  const outgoing = new Map<string, string[]>();

  for (const task of tasks) {
    const prev = confirmedById.get(task.id);
    if (!prev || task.start !== prev.start || task.end !== prev.end) {
      dirtyRoots.add(task.id);
      dateChangedIds.add(task.id);
    }
  }

  for (const link of links) {
    const type = (link.type || 'FS').toUpperCase();
    const lag = link.lagDays ?? 0;
    if (type !== 'FS' || lag !== 0) continue;

    const key = `${link.source}\u0000${link.target}`;
    if (!confirmedFsLinkKeys.has(key)) {
      dirtyRoots.add(link.target);
    }

    const list = outgoing.get(link.source) ?? [];
    list.push(link.target);
    outgoing.set(link.source, list);
  }

  const affected = new Set<string>();
  const queue = Array.from(dirtyRoots);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (affected.has(id)) continue;
    affected.add(id);
    // Stop cascading through locked tasks whose own dates did not change
    if (Boolean(taskById.get(id)?.locked) && !dateChangedIds.has(id)) {
      continue;
    }
    for (const nextId of outgoing.get(id) ?? []) {
      if (!affected.has(nextId)) {
        queue.push(nextId);
      }
    }
  }

  return affected;
}

export function checkProject(
  candidate: ProjectPlan,
  confirmed?: ProjectPlan,
  rule?: PlanRule,
  options?: PlanCheckOptions
): PlanCheckResult {
  const autoResolve = options?.autoResolve ?? true;
  const rejectUnsupported = options?.rejectUnsupported ?? true;
  const allowLockChanges = options?.allowLockChanges ?? false;
  const locale: JanttLocale = options?.locale ?? 'en';
  const msg = getRuleMessages(locale);

  const clonedCandidate = deepClone(candidate);
  const support = inspectPlanSupport(clonedCandidate, locale);
  const issues: PlanValidationIssue[] = [];

  if (rejectUnsupported && !support.supported) {
    issues.push({
      code: 'UNSUPPORTED_FEATURE',
      message: support.readOnlyReasons.join(' ')
    });
    return buildResult(clonedCandidate, issues, support);
  }

  const tasks = clonedCandidate.tasks ?? [];
  const links = clonedCandidate.links ?? [];

  // 1. Validate task IDs & dates
  const taskById = new Map<string, ProjectTask>();
  for (const task of tasks) {
    if (!task || typeof task.id !== 'string' || task.id.trim().length === 0) {
      issues.push({
        code: 'DUPLICATE_TASK_ID',
        message: msg.invalidTaskId
      });
      continue;
    }
    if (taskById.has(task.id)) {
      issues.push({
        code: 'DUPLICATE_TASK_ID',
        message: msg.duplicateTaskId(task.id),
        taskIds: [task.id]
      });
      continue;
    }
    taskById.set(task.id, task);

    const startDay = parseIsoEpochDay(task.start);
    const endDay = parseIsoEpochDay(task.end);
    if (startDay === null || endDay === null) {
      issues.push({
        code: 'INVALID_DATE',
        message: msg.invalidTaskDate(task.title || task.id, task.start, task.end),
        taskIds: [task.id]
      });
    } else if (endDay < startDay) {
      issues.push({
        code: 'INVALID_DATE_RANGE',
        message: msg.invalidDateRange(task.title || task.id, task.start, task.end),
        taskIds: [task.id]
      });
    }
  }

  // 2. Validate meta.end if present
  const metaEndStr = clonedCandidate.meta?.end;
  let metaEndDay: number | null = null;
  if (metaEndStr !== undefined && metaEndStr !== null && metaEndStr !== '') {
    metaEndDay = parseIsoEpochDay(metaEndStr);
    if (metaEndDay === null) {
      issues.push({
        code: 'INVALID_DATE',
        message: msg.invalidMetaEnd(String(metaEndStr))
      });
    }
  }

  // 3. Validate links
  const seenLinkIds = new Set<string>();
  for (const link of links) {
    if (!link.id || seenLinkIds.has(link.id)) {
      issues.push({
        code: 'DUPLICATE_LINK_ID',
        message: msg.duplicateOrMissingLinkId(link.id),
        linkIds: link.id ? [link.id] : undefined
      });
    } else {
      seenLinkIds.add(link.id);
    }

    if (link.source === link.target) {
      issues.push({
        code: 'SELF_DEPENDENCY',
        message: msg.selfDependency(link.source),
        taskIds: [link.source],
        linkIds: [link.id]
      });
    }
    if (!taskById.has(link.source)) {
      issues.push({
        code: 'MISSING_PREDECESSOR',
        message: msg.missingPredecessor(link.source, link.target),
        taskIds: [link.target],
        linkIds: [link.id]
      });
    }
    if (!taskById.has(link.target)) {
      issues.push({
        code: 'MISSING_LINK_TARGET',
        message: msg.missingLinkTarget(link.target, link.id),
        taskIds: [link.source],
        linkIds: [link.id]
      });
    }
  }

  // 4. Compare locked tasks, lock-flag changes, and locked deletions against confirmed plan
  let confirmedById: Map<string, ProjectTask> | undefined;
  let confirmedFsLinkKeys: Set<string> | undefined;
  if (confirmed) {
    confirmedById = new Map<string, ProjectTask>();
    for (const ct of confirmed.tasks ?? []) {
      confirmedById.set(ct.id, ct);
    }
    confirmedFsLinkKeys = new Set<string>();
    for (const cl of confirmed.links ?? []) {
      const type = (cl.type || 'FS').toUpperCase();
      const lag = cl.lagDays ?? 0;
      if (type === 'FS' && lag === 0) {
        confirmedFsLinkKeys.add(`${cl.source}\u0000${cl.target}`);
      }
    }
    for (const task of tasks) {
      const prev = confirmedById.get(task.id);
      if (prev) {
        if (!allowLockChanges && Boolean(prev.locked) !== Boolean(task.locked)) {
          issues.push({
            code: 'LOCKED_TASK_MODIFIED',
            message: msg.lockFlagChangeDenied(task.title || task.id),
            taskIds: [task.id]
          });
        }
        const datesFrozen = allowLockChanges
          ? Boolean(prev.locked) && Boolean(task.locked)
          : Boolean(prev.locked) || Boolean(task.locked);
        if (datesFrozen && (task.start !== prev.start || task.end !== prev.end)) {
          issues.push({
            code: 'LOCKED_TASK_MODIFIED',
            message: msg.lockedTaskDateModified(task.title || task.id, prev.start, prev.end),
            taskIds: [task.id]
          });
        }
      } else if (!allowLockChanges && Boolean(task.locked)) {
        issues.push({
          code: 'LOCKED_TASK_MODIFIED',
          message: msg.lockFlagChangeDenied(task.title || task.id),
          taskIds: [task.id]
        });
      }
    }
    for (const prev of confirmed.tasks ?? []) {
      if (prev.locked && !taskById.has(prev.id)) {
        issues.push({
          code: 'LOCKED_TASK_MODIFIED',
          message: msg.lockedTaskDeleted(prev.title || prev.id),
          taskIds: [prev.id]
        });
      }
    }
  }

  if (issues.length > 0) {
    return buildResult(clonedCandidate, issues, support);
  }

  // 5. Cycle detection across all links
  const topo = topologicalSortTasks(tasks, links);
  if (topo.cycleTaskIds !== null) {
    const cycleLabels = topo.cycleTaskIds
      .map((id) => taskById.get(id)?.title || id)
      .join(' → ');
    issues.push({
      code: 'CYCLE_DETECTED',
      message: msg.cycleDetected(cycleLabels),
      taskIds: topo.cycleTaskIds
    });
    return buildResult(clonedCandidate, issues, support);
  }

  // 6. Resolve schedule only for affected subgraph when `confirmed` is provided
  const affectedTaskIds =
    confirmedById && confirmedFsLinkKeys
      ? computeAffectedTaskIds(tasks, links, taskById, confirmedById, confirmedFsLinkKeys)
      : undefined;
  const checkedPlan = autoResolve
    ? resolveProjectSchedule(clonedCandidate, affectedTaskIds)
    : clonedCandidate;
  const resolvedById = new Map<string, ProjectTask>();
  for (const t of checkedPlan.tasks) {
    resolvedById.set(t.id, t);
  }

  // 7. Verify locked tasks & every FS lag-0 link (skip untouched pre-existing overlaps)
  for (const link of checkedPlan.links) {
    const type = (link.type || 'FS').toUpperCase();
    const lag = link.lagDays ?? 0;
    if (type !== 'FS' || lag !== 0) {
      continue;
    }
    const pred = resolvedById.get(link.source)!;
    const succ = resolvedById.get(link.target)!;
    const predEnd = parseIsoEpochDay(pred.end)!;
    const succStart = parseIsoEpochDay(succ.start)!;
    if (succStart <= predEnd) {
      if (confirmedById && affectedTaskIds !== undefined && !affectedTaskIds.has(succ.id)) {
        const prevPred = confirmedById.get(link.source);
        const prevSucc = confirmedById.get(link.target);
        const prevPredEnd = prevPred ? parseIsoEpochDay(prevPred.end) : null;
        const prevSuccStart = prevSucc ? parseIsoEpochDay(prevSucc.start) : null;
        if (prevPredEnd !== null && prevSuccStart !== null && prevSuccStart <= prevPredEnd) {
          continue;
        }
      }
      const code: PlanErrorCode = succ.locked ? 'LOCKED_TASK_CONFLICT' : 'DEPENDENCY_VIOLATED';
      const text = succ.locked
        ? msg.lockedTaskConflict(succ.title || succ.id, succ.start, pred.title || pred.id, pred.end)
        : msg.dependencyViolated(succ.title || succ.id, succ.start, pred.title || pred.id, pred.end);
      issues.push({
        code,
        message: text,
        taskIds: [pred.id, succ.id],
        linkIds: [link.id]
      });
    }
  }

  // 8. Check project boundary meta.end (allow unrelated edits & shortening of already-late tasks)
  const confirmedMetaEndDay =
    confirmed?.meta?.end ? parseIsoEpochDay(confirmed.meta.end) : null;
  if (metaEndDay !== null && metaEndStr) {
    for (const task of checkedPlan.tasks) {
      const taskEnd = parseIsoEpochDay(task.end);
      if (taskEnd !== null && taskEnd > metaEndDay) {
        const prev = confirmedById?.get(task.id);
        const prevEndDay = prev ? parseIsoEpochDay(prev.end) : null;
        const prevWasAlreadyLate =
          confirmedMetaEndDay !== null &&
          prevEndDay !== null &&
          prevEndDay > confirmedMetaEndDay;
        if (prevWasAlreadyLate && taskEnd <= prevEndDay) {
          continue;
        }
        issues.push({
          code: 'PROJECT_END_EXCEEDED',
          message: msg.projectEndExceeded(task.title || task.id, task.end, metaEndStr),
          taskIds: [task.id]
        });
      }
    }
  }

  // 9. Optional host domain rule
  if (issues.length === 0 && typeof rule === 'function') {
    const ruleMessage = rule(deepClone(checkedPlan), deepClone(confirmed ?? clonedCandidate));
    if (typeof ruleMessage === 'string' && ruleMessage.trim().length > 0) {
      issues.push({
        code: 'CUSTOM_RULE_REJECTED',
        message: ruleMessage.trim()
      });
    }
  }

  return buildResult(checkedPlan, issues, support);
}
