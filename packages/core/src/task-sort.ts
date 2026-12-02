import type { Task } from "./types";
import { diffDays, MINUTES_PER_DAY, toEpochMinutes, toTaskEndEpochMinutes } from "./date-math";
import { getTaskDisplayName, isTaskDone } from "./utils";

export type TaskSortColumn = "wbs" | "days" | "progress";
export type TaskSortDirection = "asc" | "desc";

export interface TaskSortConfig {
  column: TaskSortColumn;
  direction: TaskSortDirection;
}

const VALID_SORT_COLUMNS: ReadonlySet<string> = new Set<TaskSortColumn>(["wbs", "days", "progress"]);
const LEADING_HIERARCHY_RE = /^\s*#?(\d+(?:\.\d+)*)(?=\s|$|[:)\]-])/;

/** Normalizes any untrusted/persisted task sort configuration, returning null when inactive or invalid. */
export function normalizeTaskSort(input: unknown): TaskSortConfig | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as { column?: unknown; direction?: unknown };
  if (typeof raw.column !== "string" || !VALID_SORT_COLUMNS.has(raw.column)) return null;
  if (raw.direction !== "asc" && raw.direction !== "desc") return null;
  return {
    column: raw.column as TaskSortColumn,
    direction: raw.direction
  };
}

/** 3-state click cycle for sortable columns: off -> asc -> desc -> off (switching columns starts at asc). */
export function toggleTaskSort(
  current: TaskSortConfig | null | undefined,
  column: TaskSortColumn
): TaskSortConfig | null {
  const normalized = normalizeTaskSort(current);
  if (!normalized || normalized.column !== column) {
    return { column, direction: "asc" };
  }
  if (normalized.direction === "asc") {
    return { column, direction: "desc" };
  }
  return null;
}

export function taskSortEquals(
  a: TaskSortConfig | null | undefined,
  b: TaskSortConfig | null | undefined
): boolean {
  const na = normalizeTaskSort(a);
  const nb = normalizeTaskSort(b);
  if (!na && !nb) return true;
  if (!na || !nb) return false;
  return na.column === nb.column && na.direction === nb.direction;
}

export function taskSortKey(sort: TaskSortConfig | null | undefined): string {
  const normalized = normalizeTaskSort(sort);
  return normalized ? `${normalized.column}:${normalized.direction}` : "none";
}

export function describeTaskSort(sort: TaskSortConfig | null | undefined): string | null {
  const normalized = normalizeTaskSort(sort);
  if (!normalized) return null;
  const arrow = normalized.direction === "asc" ? "▲" : "▼";
  if (normalized.column === "wbs") return `# Hierarchy ${arrow}`;
  if (normalized.column === "days") return `Days ${arrow}`;
  return `Prog ${arrow}`;
}

/**
 * Splits a hierarchical WBS/number string (e.g. "1.10.2a", "#2.0", "A-3.12") into comparable
 * numeric and lowercase text segments so 1.2 sorts before 1.10 and 2.0 sorts before 10.0.
 */
export function parseHierarchyTokens(raw: string): Array<number | string> {
  const cleaned = raw.trim().replace(/^#+\s*/, "");
  if (!cleaned) return [];
  const matches = cleaned.match(/\d+|[a-zA-Z]+/g);
  if (!matches) return [cleaned.toLowerCase()];
  return matches.map((part) => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()));
}

/**
 * Extracts a task's hierarchical key: explicit `task.wbs` first, falling back to a leading
 * numeric hierarchy prefix in its display label (e.g. "2.3 API Mesh" or "#4 Launch").
 */
export function extractTaskHierarchyKey(task: Task): string | null {
  if (task.wbs !== undefined && task.wbs !== null) {
    const raw = String(task.wbs).trim();
    if (raw) return raw;
  }
  const label = String(getTaskDisplayName(task) ?? "");
  const match = LEADING_HIERARCHY_RE.exec(label);
  return match ? match[1] : null;
}

/** Compares two parsed token tuples lexicographically with numeric segment ordering. */
export function compareHierarchyTokens(
  a: ReadonlyArray<number | string>,
  b: ReadonlyArray<number | string>
): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ta = a[i];
    const tb = b[i];
    if (ta === tb) continue;
    if (typeof ta === "number" && typeof tb === "number") {
      return ta - tb;
    }
    if (typeof ta === "number") return -1;
    if (typeof tb === "number") return 1;
    const cmp = ta.localeCompare(tb, undefined, { numeric: true, sensitivity: "base" });
    if (cmp !== 0) return cmp;
  }
  return a.length - b.length;
}

/**
 * Compares two WBS hierarchy strings or Tasks in ascending hierarchical order
 * (e.g. "1" < "1.0" < "1.1" < "1.2" < "1.10" < "2.0" < "10.0").
 * Missing WBS keys always sort after present keys.
 */
export function compareWbsHierarchy(
  a: Task | string | null | undefined,
  b: Task | string | null | undefined
): number {
  const ka = typeof a === "object" && a !== null ? extractTaskHierarchyKey(a) : (typeof a === "string" ? a.trim() || null : null);
  const kb = typeof b === "object" && b !== null ? extractTaskHierarchyKey(b) : (typeof b === "string" ? b.trim() || null : null);
  if (ka && !kb) return -1;
  if (!ka && kb) return 1;
  if (ka && kb) {
    const cmp = compareHierarchyTokens(parseHierarchyTokens(ka), parseHierarchyTokens(kb));
    if (cmp !== 0) return cmp;
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    const la = String(getTaskDisplayName(a) ?? "");
    const lb = String(getTaskDisplayName(b) ?? "");
    return la.localeCompare(lb, undefined, { numeric: true, sensitivity: "base" });
  }
  return 0;
}

/**
 * Computes a task's duration in minutes using the exact same logic as `layout.ts` so sorting by
 * the `DAYS` column always matches the displayed duration value 1:1.
 */
export function computeTaskDurationMinutes(task: Task): number {
  if (task.milestone === true) return 0;
  const startMin = toEpochMinutes(task.start);
  const endMin = toTaskEndEpochMinutes(task.end);
  if (Number.isFinite(startMin) && Number.isFinite(endMin)) {
    return Math.max(0, endMin - startMin);
  }
  const rawDiff = diffDays(task.start, task.end);
  return (Math.max(0, rawDiff) + 1) * MINUTES_PER_DAY;
}

/**
 * Returns effective progress in [0, 1] matching the `PROG` column (completed tasks = 1),
 * or `null` when unset/non-numeric (displayed as `-`).
 */
export function getEffectiveTaskProgress(task: Task): number | null {
  if (isTaskDone(task)) return 1;
  const raw: unknown = task.progress;
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.min(1, Math.max(0, num));
}

/**
 * Stable non-mutating sort of tasks according to `sort`.
 * - `"wbs"`: true hierarchical numeric WBS ordering (tasks without hierarchy keys sink to the bottom
 *   when other tasks have keys; plans with no keys sort naturally by display label).
 * - `"days"`: numeric duration ordering matching the `DAYS` column.
 * - `"progress"`: numeric progress ordering matching the `PROG` column (unset `-` tasks sink to bottom).
 */
export function sortTasks<T extends Task>(
  tasks: readonly T[],
  sort: TaskSortConfig | null | undefined
): T[] {
  const normalized = normalizeTaskSort(sort);
  if (!normalized || tasks.length <= 1) return [...tasks];

  const dir = normalized.direction === "asc" ? 1 : -1;
  const indexed = tasks.map((task, idx) => ({
    task,
    idx,
    wbsKey: extractTaskHierarchyKey(task),
    wbsTokens: null as Array<number | string> | null,
    label: String(getTaskDisplayName(task) ?? ""),
    durationMin: normalized.column === "days" ? computeTaskDurationMinutes(task) : 0,
    progress: normalized.column === "progress" ? getEffectiveTaskProgress(task) : null
  }));
  for (const item of indexed) {
    if (item.wbsKey) item.wbsTokens = parseHierarchyTokens(item.wbsKey);
  }

  const compareTieBreak = (a: (typeof indexed)[number], b: (typeof indexed)[number]): number => {
    if (a.wbsTokens && !b.wbsTokens) return -1;
    if (!a.wbsTokens && b.wbsTokens) return 1;
    if (a.wbsTokens && b.wbsTokens) {
      const cmp = compareHierarchyTokens(a.wbsTokens, b.wbsTokens);
      if (cmp !== 0) return cmp;
    }
    return a.idx - b.idx;
  };

  indexed.sort((a, b) => {
    if (normalized.column === "wbs") {
      // Missing hierarchy numbers sink to the bottom in both asc and desc when some tasks have numbers
      if (a.wbsTokens && !b.wbsTokens) return -1;
      if (!a.wbsTokens && b.wbsTokens) return 1;
      if (a.wbsTokens && b.wbsTokens) {
        const cmp = compareHierarchyTokens(a.wbsTokens, b.wbsTokens);
        if (cmp !== 0) return cmp * dir;
      }
      const labelCmp = a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
      if (labelCmp !== 0) return labelCmp * dir;
      return a.idx - b.idx;
    }

    if (normalized.column === "days") {
      if (a.durationMin !== b.durationMin) {
        return (a.durationMin - b.durationMin) * dir;
      }
      return compareTieBreak(a, b);
    }

    // column === "progress"
    if (a.progress === null && b.progress !== null) return 1;
    if (a.progress !== null && b.progress === null) return -1;
    if (a.progress !== null && b.progress !== null && a.progress !== b.progress) {
      return (a.progress - b.progress) * dir;
    }
    return compareTieBreak(a, b);
  });

  return indexed.map((item) => item.task);
}
