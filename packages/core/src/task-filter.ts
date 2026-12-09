import type { Person, Task, Team } from "./types";
import { getDatePart, getTodayISODate, isTaskOnDate, toEpochMinutes, toTaskEndEpochMinutes } from "./date-math";
import { getTaskDependencyRelations, type TaskIdLookup } from "./dependencies";
import { formatCustomFieldValue } from "./custom-fields";
import { PRIORITY_META_OPTIONS, getTaskPriorityMeta } from "./field-options";
import { WORKFLOW_STATUS_OPTIONS, getTaskStatusMeta } from "./status";
import { normalizeTagsList } from "./tags";
import { resolvePersonById, resolveTaskAssignee } from "./team-resolver";
import { isTaskDone, isTaskMatchingCategories, normalizeSelectedCategories } from "./utils";
import { resolveTaskStatus, type StatusRegistry } from "./custom-status";

/** Sentinel assignee key matching tasks with no assigned person. */
export const UNASSIGNED_PERSON_KEY = "__unassigned__";

/** Sentinel priority key matching tasks with no priority set. */
export const NO_PRIORITY_KEY = "__none__";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type TaskFlagKey =
  | "milestone"
  | "locked"
  | "urgent"
  | "has-baseline"
  | "has-dependencies"
  | "unassigned"
  | "critical";

export interface TaskFlagOption {
  id: TaskFlagKey;
  label: string;
  shortLabel: string;
  color: string;
}

export const TASK_FLAG_OPTIONS: ReadonlyArray<TaskFlagOption> = [
  { id: "milestone", label: "Milestones", shortLabel: "Milestone", color: "#EC4899" },
  { id: "locked", label: "Locked", shortLabel: "Locked", color: "#64748B" },
  { id: "urgent", label: "Urgent Alert", shortLabel: "Urgent", color: "#F43F5E" },
  { id: "has-baseline", label: "Has Baseline", shortLabel: "Baseline", color: "#8B5CF6" },
  { id: "has-dependencies", label: "Has Dependencies", shortLabel: "Linked", color: "#0EA5E9" },
  { id: "unassigned", label: "Unassigned", shortLabel: "Unassigned", color: "#94A3B8" },
  { id: "critical", label: "Critical Path", shortLabel: "Critical", color: "#EF4444" }
];

const VALID_TASK_FLAGS: ReadonlySet<string> = new Set<TaskFlagKey>(TASK_FLAG_OPTIONS.map((f) => f.id));

export interface CustomFieldRule {
  /** Field name under `task.fields[key]` (safe key; prototype keys are rejected). */
  key: string;
  /** Matched stringified values (empty array matches any task that defines this field). */
  values: string[];
}

export interface TaskAttributeFilter {
  statuses?: string[];
  priorities?: string[];
  flags?: TaskFlagKey[];
  tags?: string[];
  phases?: string[];
  customFields?: CustomFieldRule[];
}

export interface NormalizedTaskAttributeFilter {
  statuses: string[];
  priorities: string[];
  flags: TaskFlagKey[];
  tags: string[];
  phases: string[];
  customFields: CustomFieldRule[];
}

export type TaskDateScopeMode = "all" | "today" | "week" | "overdue" | "date" | "range";

export interface TaskDateScopeFilter {
  mode: TaskDateScopeMode;
  date?: string;
  rangeStart?: string;
  rangeEnd?: string;
}

export interface NormalizedTaskDateScopeFilter {
  mode: TaskDateScopeMode;
  date: string;
  rangeStart: string;
  rangeEnd: string;
}

export interface TaskExclusionConfig {
  categories?: string[];
  /** Person IDs, `"team:<teamId>"`, or `UNASSIGNED_PERSON_KEY`. */
  assignees?: string[];
  attributes?: TaskAttributeFilter;
  dateScope?: TaskDateScopeFilter;
}

export interface NormalizedTaskExclusions {
  categories: string[];
  assignees: string[];
  attributes: NormalizedTaskAttributeFilter;
  dateScope: NormalizedTaskDateScopeFilter;
}

export type TaskExclusionDimension =
  | "category"
  | "assignee"
  | "date"
  | "status"
  | "priority"
  | "flag"
  | "tag"
  | "phase"
  | "customField";

export interface TaskExclusionMatch {
  dimension: TaskExclusionDimension;
  label: string;
}

export const EMPTY_TASK_ATTRIBUTE_FILTER: NormalizedTaskAttributeFilter = {
  statuses: [],
  priorities: [],
  flags: [],
  tags: [],
  phases: [],
  customFields: []
};

export const EMPTY_TASK_DATE_SCOPE: NormalizedTaskDateScopeFilter = {
  mode: "all",
  date: "",
  rangeStart: "",
  rangeEnd: ""
};

export const EMPTY_TASK_EXCLUSIONS: NormalizedTaskExclusions = {
  categories: [],
  assignees: [],
  attributes: EMPTY_TASK_ATTRIBUTE_FILTER,
  dateScope: EMPTY_TASK_DATE_SCOPE
};

function dedupeStrings(input: unknown, normalizeItem?: (s: string) => string): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== "string") continue;
    const raw = item.trim();
    if (!raw) continue;
    const value = normalizeItem ? normalizeItem(raw) : raw;
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function normalizePriorityKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === NO_PRIORITY_KEY) return NO_PRIORITY_KEY;
  const lower = trimmed.toLowerCase();
  if (lower === "none") return NO_PRIORITY_KEY;
  if (lower === "low" || lower === "medium" || lower === "high" || lower === "urgent") return lower;
  return trimmed;
}

function normalizeStatusKey(raw: string): string {
  return getTaskStatusMeta(raw.trim().toLowerCase()).id;
}

function normalizeCustomFieldRules(input: unknown): CustomFieldRule[] {
  if (!Array.isArray(input)) return [];
  const byKeyLower = new Map<string, { key: string; values: Map<string, string> }>();
  for (const entry of input) {
    if (!entry || typeof entry !== "object") continue;
    const rawKey = typeof (entry as { key?: unknown }).key === "string" ? (entry as { key: string }).key.trim() : "";
    if (!rawKey || UNSAFE_KEYS.has(rawKey)) continue;
    const lowerKey = rawKey.toLowerCase();
    let bucket = byKeyLower.get(lowerKey);
    if (!bucket) {
      bucket = { key: rawKey, values: new Map<string, string>() };
      byKeyLower.set(lowerKey, bucket);
    }
    const rawValues = (entry as { values?: unknown }).values;
    if (Array.isArray(rawValues)) {
      for (const v of rawValues) {
        const formatted = formatCustomFieldValue(v).trim();
        if (!formatted) continue;
        const lv = formatted.toLowerCase();
        if (!bucket.values.has(lv)) bucket.values.set(lv, formatted);
      }
    }
  }
  return Array.from(byKeyLower.values())
    .map((b) => ({
      key: b.key,
      values: Array.from(b.values.values()).sort((a, bVal) =>
        a.localeCompare(bVal, undefined, { numeric: true, sensitivity: "base" })
      )
    }))
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: "base" }));
}

export function normalizeTaskDateScope(input: unknown): NormalizedTaskDateScopeFilter {
  if (!input || typeof input !== "object") return { ...EMPTY_TASK_DATE_SCOPE };
  const raw = input as Partial<TaskDateScopeFilter>;
  const mode: TaskDateScopeMode =
    raw.mode === "today" ||
    raw.mode === "week" ||
    raw.mode === "overdue" ||
    raw.mode === "date" ||
    raw.mode === "range"
      ? raw.mode
      : "all";
  const cleanDate = (v: unknown) => (typeof v === "string" && ISO_DATE_RE.test(v.trim()) ? v.trim() : "");
  const date = cleanDate(raw.date);
  let rangeStart = cleanDate(raw.rangeStart);
  let rangeEnd = cleanDate(raw.rangeEnd);
  if (rangeStart && rangeEnd && rangeStart > rangeEnd) {
    const tmp = rangeStart;
    rangeStart = rangeEnd;
    rangeEnd = tmp;
  }
  return { mode, date, rangeStart, rangeEnd };
}

/** True when a date scope actually constrains tasks (e.g. `today`, `week`, `overdue`, or `date`/`range` with a value). */
export function isTaskDateScopeActive(scope: TaskDateScopeFilter | null | undefined): boolean {
  const n = normalizeTaskDateScope(scope);
  if (n.mode === "today" || n.mode === "week" || n.mode === "overdue") return true;
  if (n.mode === "date") return Boolean(n.date);
  if (n.mode === "range") return Boolean(n.rangeStart || n.rangeEnd);
  return false;
}

export function normalizeTaskAttributeFilter(input: unknown): NormalizedTaskAttributeFilter {
  if (!input || typeof input !== "object") {
    return { statuses: [], priorities: [], flags: [], tags: [], phases: [], customFields: [] };
  }
  const raw = input as Partial<TaskAttributeFilter>;
  const flags: TaskFlagKey[] = [];
  if (Array.isArray(raw.flags)) {
    const seenFlags = new Set<string>();
    for (const f of raw.flags) {
      if (typeof f === "string" && VALID_TASK_FLAGS.has(f) && !seenFlags.has(f)) {
        seenFlags.add(f);
        flags.push(f as TaskFlagKey);
      }
    }
  }
  return {
    statuses: dedupeStrings(raw.statuses, normalizeStatusKey),
    priorities: dedupeStrings(raw.priorities, normalizePriorityKey),
    flags,
    tags: normalizeTagsList(raw.tags),
    phases: dedupeStrings(raw.phases),
    customFields: normalizeCustomFieldRules(raw.customFields)
  };
}

export function normalizeTaskExclusions(input: unknown): NormalizedTaskExclusions {
  if (!input || typeof input !== "object") {
    return {
      categories: [],
      assignees: [],
      attributes: normalizeTaskAttributeFilter(null),
      dateScope: { ...EMPTY_TASK_DATE_SCOPE }
    };
  }
  const raw = input as Partial<TaskExclusionConfig>;
  return {
    categories: normalizeSelectedCategories(raw.categories),
    assignees: dedupeStrings(raw.assignees).filter((v) => v !== "all" && !v.startsWith("sort:")),
    attributes: normalizeTaskAttributeFilter(raw.attributes),
    dateScope: normalizeTaskDateScope(raw.dateScope)
  };
}

export function taskAttributeFilterKey(input: TaskAttributeFilter | null | undefined): string {
  const n = normalizeTaskAttributeFilter(input);
  const sortCopy = (arr: readonly string[]) => [...arr].map((s) => s.toLowerCase()).sort().join(",");
  const cf = n.customFields
    .map((r) => `${r.key.toLowerCase()}=${r.values.map((v) => v.toLowerCase()).sort().join("|")}`)
    .sort()
    .join(";");
  return `s:${sortCopy(n.statuses)}|p:${sortCopy(n.priorities)}|f:${[...n.flags].sort().join(",")}|t:${sortCopy(n.tags)}|ph:${sortCopy(n.phases)}|cf:${cf}`;
}

export function taskAttributeFilterEquals(
  a: TaskAttributeFilter | null | undefined,
  b: TaskAttributeFilter | null | undefined
): boolean {
  return taskAttributeFilterKey(a) === taskAttributeFilterKey(b);
}

export function taskDateScopeKey(input: TaskDateScopeFilter | null | undefined): string {
  const n = normalizeTaskDateScope(input);
  return `${n.mode}:${n.date}:${n.rangeStart}:${n.rangeEnd}`;
}

export function taskExclusionsKey(input: TaskExclusionConfig | null | undefined): string {
  const n = normalizeTaskExclusions(input);
  const cats = [...n.categories].sort().join(",");
  const assignees = [...n.assignees].map((a) => a.toLowerCase()).sort().join(",");
  return `c:${cats}|a:${assignees}|attr:${taskAttributeFilterKey(n.attributes)}|d:${taskDateScopeKey(n.dateScope)}`;
}

export function taskExclusionsEquals(
  a: TaskExclusionConfig | null | undefined,
  b: TaskExclusionConfig | null | undefined
): boolean {
  return taskExclusionsKey(a) === taskExclusionsKey(b);
}

export function countActiveAttributeRules(input: TaskAttributeFilter | null | undefined): number {
  const n = normalizeTaskAttributeFilter(input);
  const cfCount = n.customFields.reduce((acc, r) => acc + Math.max(1, r.values.length), 0);
  return n.statuses.length + n.priorities.length + n.flags.length + n.tags.length + n.phases.length + cfCount;
}

export function hasActiveAttributeFilter(input: TaskAttributeFilter | null | undefined): boolean {
  return countActiveAttributeRules(input) > 0;
}

export function countActiveExclusionRules(input: TaskExclusionConfig | null | undefined): number {
  const n = normalizeTaskExclusions(input);
  return (
    n.categories.length +
    n.assignees.length +
    countActiveAttributeRules(n.attributes) +
    (isTaskDateScopeActive(n.dateScope) ? 1 : 0)
  );
}

export function hasActiveExclusions(input: TaskExclusionConfig | null | undefined): boolean {
  return countActiveExclusionRules(input) > 0;
}

function getCurrentWeekBounds(now: Date): { rangeStart: string; rangeEnd: string } {
  const dayOfWeek = now.getDay();
  const distanceToMonday = (dayOfWeek + 6) % 7;
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - distanceToMonday);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { rangeStart: fmt(mon), rangeEnd: fmt(sun) };
}

function collectTaskRawAssigneeTokens(task: Task): string[] {
  const tokens: string[] = [];
  const push = (val: unknown) => {
    if (typeof val === "string") {
      const clean = val.trim();
      if (clean) tokens.push(clean);
    } else if (typeof val === "number" && Number.isFinite(val)) {
      tokens.push(String(val));
    }
  };
  push(task.assignee);
  push(task.person);
  if (Array.isArray(task.assignees)) {
    for (const item of task.assignees) push(item);
  }
  return tokens;
}

function normalizeHandleToken(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

/**
 * Tests whether a task falls within an active date scope (returns false when scope is inactive/unbounded).
 */
export function isTaskInDateScope(
  task: Task,
  scope: TaskDateScopeFilter | null | undefined,
  now: Date = new Date(),
  statusRegistry?: StatusRegistry
): boolean {
  const n = normalizeTaskDateScope(scope);
  if (!isTaskDateScopeActive(n)) return false;
  if (!task.start && !task.end) return false;
  const taskStart = task.start || task.end;
  const taskEnd = task.end || task.start;

  if (n.mode === "today") {
    return isTaskOnDate(taskStart, taskEnd, getTodayISODate(now));
  }
  if (n.mode === "overdue") {
    return !isTaskDone(task, statusRegistry) && getDatePart(taskEnd) < getTodayISODate(now);
  }
  if (n.mode === "date") {
    return isTaskOnDate(taskStart, taskEnd, n.date);
  }
  const { rangeStart, rangeEnd } = n.mode === "week" ? getCurrentWeekBounds(now) : n;
  const lower = rangeStart ? toEpochMinutes(rangeStart) : -Infinity;
  const upper = rangeEnd ? toTaskEndEpochMinutes(rangeEnd) : Infinity;
  const start = toEpochMinutes(taskStart);
  const end = toTaskEndEpochMinutes(taskEnd);
  if (start === end) return start >= lower && start < upper;
  return start < end && start < upper && end > lower;
}

/** Tests whether a task matches ANY of the provided assignee/team/unassigned keys. */
export function isTaskMatchingAssignees(
  task: Task,
  assignees: readonly string[],
  people: readonly Person[] = [],
  teams: readonly Team[] = []
): boolean {
  if (!assignees || assignees.length === 0) return false;
  const tokens = collectTaskRawAssigneeTokens(task);
  const resolved = resolveTaskAssignee(task, people as Person[], teams as Team[]);
  const hasExplicitTeam = typeof task.teamId === "string" && task.teamId.trim() !== "";

  for (const entry of assignees) {
    if (entry === UNASSIGNED_PERSON_KEY) {
      if (tokens.length === 0 && !resolved.person && !resolved.team && !hasExplicitTeam) {
        return true;
      }
      continue;
    }
    if (entry.startsWith("team:")) {
      const teamId = entry.slice(5);
      const teamLower = teamId.toLowerCase();
      if (
        resolved.team?.id === teamId ||
        resolved.team?.id?.toLowerCase() === teamLower ||
        (hasExplicitTeam && task.teamId!.trim().toLowerCase() === teamLower)
      ) {
        return true;
      }
      for (const tok of tokens) {
        const p = resolvePersonById(people as Person[], tok);
        if (p?.teamId && p.teamId.trim().toLowerCase() === teamLower) return true;
      }
      continue;
    }

    const entryLower = entry.toLowerCase();
    const entryHandle = normalizeHandleToken(entry);
    const targetPerson = resolvePersonById(people as Person[], entry);

    if (
      resolved.person &&
      (resolved.person.id === entry ||
        resolved.person.id.toLowerCase() === entryLower ||
        resolved.person.name?.trim().toLowerCase() === entryLower ||
        (resolved.person.username && normalizeHandleToken(resolved.person.username) === entryHandle))
    ) {
      return true;
    }

    for (const tok of tokens) {
      const tokLower = tok.toLowerCase();
      if (tokLower === entryLower || normalizeHandleToken(tok) === entryHandle) return true;
      if (targetPerson) {
        if (
          tokLower === targetPerson.id.toLowerCase() ||
          (targetPerson.name && tokLower === targetPerson.name.trim().toLowerCase()) ||
          (targetPerson.username && normalizeHandleToken(tok) === normalizeHandleToken(targetPerson.username))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Tests whether a task satisfies a single structural flag/trait. */
export function matchesTaskFlag(
  task: Task,
  flag: TaskFlagKey,
  criticalTaskIds?: ReadonlySet<string> | null,
  knownTaskIds?: TaskIdLookup
): boolean {
  switch (flag) {
    case "milestone":
      return task.milestone === true;
    case "locked":
      return task.locked === true;
    case "urgent":
      return task.urgent === true;
    case "has-baseline":
      return Boolean(task.baseline?.start && task.baseline?.end);
    case "has-dependencies":
      return getTaskDependencyRelations(task, knownTaskIds).length > 0;
    case "unassigned":
      return (
        collectTaskRawAssigneeTokens(task).length === 0 &&
        (!task.teamId || !String(task.teamId).trim())
      );
    case "critical":
      return Boolean(criticalTaskIds ? criticalTaskIds.has(task.id) : task.critical === true);
    default:
      return false;
  }
}

function getTaskCustomFieldRawValue(task: Task, targetKey: string, targetKeyLower: string): unknown {
  if (!task.fields || typeof task.fields !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(task.fields, targetKey)) {
    return task.fields[targetKey];
  }
  for (const [k, v] of Object.entries(task.fields)) {
    if (!UNSAFE_KEYS.has(k) && k.trim().toLowerCase() === targetKeyLower) {
      return v;
    }
  }
  return undefined;
}

function matchesCustomFieldRule(
  task: Task,
  rule: { key: string; keyLower: string; valuesLower: Set<string> | null }
): boolean {
  const raw = getTaskCustomFieldRawValue(task, rule.key, rule.keyLower);
  if (raw === undefined || raw === null) return false;
  const formatted = formatCustomFieldValue(raw).trim();
  if (!formatted) return false;
  if (!rule.valuesLower) return true;
  return rule.valuesLower.has(formatted.toLowerCase());
}

export interface CompiledTaskFilterOptions {
  includeAttributes?: TaskAttributeFilter | null;
  exclusions?: TaskExclusionConfig | null;
  people?: readonly Person[];
  teams?: readonly Team[];
  criticalTaskIds?: ReadonlySet<string> | null;
  knownTaskIds?: TaskIdLookup;
  now?: Date;
  /**
   * The plan's statuses (`getStatusRegistry(plan)`): status filters then match a board's custom
   * status ids and what an automatic status resolves to, and "done" reads a custom status's base.
   */
  statusRegistry?: StatusRegistry;
  /** Live rows by id, so an automatic status can check its gate rows (needed with `statusRegistry`). */
  tasksById?: ReadonlyMap<string, Task>;
}

export interface CompiledTaskFilterEvaluator {
  hasIncludeAttributes: boolean;
  hasExclusions: boolean;
  matchesIncludeAttributes: (task: Task) => boolean;
  getExclusionMatch: (task: Task) => TaskExclusionMatch | null;
  isExcluded: (task: Task) => boolean;
  /** True when task satisfies includeAttributes AND is NOT excluded. */
  passes: (task: Task) => boolean;
}

interface CompiledAttributeSets {
  active: boolean;
  statuses: Set<string> | null;
  priorities: Set<string> | null;
  flags: TaskFlagKey[] | null;
  tagsLower: Set<string> | null;
  phasesLower: Set<string> | null;
  customFields: Array<{ key: string; keyLower: string; valuesLower: Set<string> | null }> | null;
}

function compileAttributeSets(filter: NormalizedTaskAttributeFilter): CompiledAttributeSets {
  const statuses = filter.statuses.length > 0 ? new Set(filter.statuses.map((s) => s.toLowerCase())) : null;
  const priorities = filter.priorities.length > 0 ? new Set(filter.priorities.map((p) => p.toLowerCase())) : null;
  const flags = filter.flags.length > 0 ? filter.flags : null;
  const tagsLower = filter.tags.length > 0 ? new Set(filter.tags.map((t) => t.toLowerCase())) : null;
  const phasesLower = filter.phases.length > 0 ? new Set(filter.phases.map((p) => p.toLowerCase())) : null;
  const customFields =
    filter.customFields.length > 0
      ? filter.customFields.map((r) => ({
          key: r.key,
          keyLower: r.key.toLowerCase(),
          valuesLower: r.values.length > 0 ? new Set(r.values.map((v) => v.toLowerCase())) : null
        }))
      : null;
  const active = Boolean(statuses || priorities || flags || tagsLower || phasesLower || customFields);
  return { active, statuses, priorities, flags, tagsLower, phasesLower, customFields };
}

/**
 * The status id a row counts under in status filters and counts. Without a registry: a done row
 * (status or 100% progress) is "completed", else its canonical status id (unknown ids as written).
 * With the plan's registry: a board's custom status counts under its own id (an automatic one
 * under what it resolves to now, given `tasksById`), and "done" reads a custom status's base.
 */
export function getTaskFilterStatusId(
  task: Task,
  registry?: StatusRegistry | null,
  tasksById?: ReadonlyMap<string, Task> | null
): string {
  if (!registry) return isTaskDone(task) ? "completed" : getTaskStatusMeta(task.status).id;
  const resolved = resolveTaskStatus(task, registry, tasksById ?? EMPTY_TASK_MAP);
  if (resolved.known && resolved.custom) return resolved.id;
  if (isTaskDone(task, registry)) return "completed";
  return resolved.known ? resolved.id : getTaskStatusMeta(task.status).id;
}

const EMPTY_TASK_MAP: ReadonlyMap<string, Task> = new Map();

function taskMatchesStatusSet(
  task: Task,
  statusesLower: Set<string>,
  registry?: StatusRegistry,
  tasksById?: ReadonlyMap<string, Task>
): boolean {
  return statusesLower.has(getTaskFilterStatusId(task, registry, tasksById).toLowerCase());
}

function taskMatchesPrioritySet(task: Task, prioritiesLower: Set<string>): boolean {
  const raw = typeof task.priority === "string" ? task.priority.trim() : "";
  const normalized = raw ? normalizePriorityKey(raw) : NO_PRIORITY_KEY;
  return prioritiesLower.has(normalized.toLowerCase());
}

function taskMatchesTagSet(task: Task, tagsLower: Set<string>): boolean {
  const tags = normalizeTagsList(task.tags);
  for (const tag of tags) {
    if (tagsLower.has(tag.toLowerCase())) return true;
  }
  return false;
}

function taskMatchesPhaseSet(task: Task, phasesLower: Set<string>): boolean {
  const phase = typeof task.phase === "string" ? task.phase.trim().toLowerCase() : "";
  return Boolean(phase && phasesLower.has(phase));
}

/**
 * Compiles positive attribute filters and negative exclusions into fast O(1)-per-task predicates.
 * - Include attributes: OR within each sub-dimension, AND across sub-dimensions.
 * - Exclusions: OR across ALL exclusion dimensions (any single match excludes the task), and
 *   exclusions ALWAYS take precedence over includes.
 */
export function compileTaskFilterEvaluator(options: CompiledTaskFilterOptions): CompiledTaskFilterEvaluator {
  const incAttr = compileAttributeSets(normalizeTaskAttributeFilter(options.includeAttributes));
  const excl = normalizeTaskExclusions(options.exclusions);
  const exclAttr = compileAttributeSets(excl.attributes);
  const hasExclCats = excl.categories.length > 0;
  const hasExclAssignees = excl.assignees.length > 0;
  const hasExclDate = isTaskDateScopeActive(excl.dateScope);
  const hasExclusions = hasExclCats || hasExclAssignees || hasExclDate || exclAttr.active;

  const people = options.people || [];
  const teams = options.teams || [];
  const criticalTaskIds = options.criticalTaskIds;
  const knownTaskIds = options.knownTaskIds;
  const now = options.now ?? new Date();
  const statusRegistry = options.statusRegistry;
  const tasksById = options.tasksById;

  const matchesIncludeAttributes = (task: Task): boolean => {
    if (!incAttr.active) return true;
    if (incAttr.statuses && !taskMatchesStatusSet(task, incAttr.statuses, statusRegistry, tasksById)) return false;
    if (incAttr.priorities && !taskMatchesPrioritySet(task, incAttr.priorities)) return false;
    if (incAttr.flags && !incAttr.flags.some((f) => matchesTaskFlag(task, f, criticalTaskIds, knownTaskIds))) {
      return false;
    }
    if (incAttr.tagsLower && !taskMatchesTagSet(task, incAttr.tagsLower)) return false;
    if (incAttr.phasesLower && !taskMatchesPhaseSet(task, incAttr.phasesLower)) return false;
    if (incAttr.customFields) {
      for (const rule of incAttr.customFields) {
        if (!matchesCustomFieldRule(task, rule)) return false;
      }
    }
    return true;
  };

  const getExclusionMatch = (task: Task): TaskExclusionMatch | null => {
    if (!hasExclusions) return null;
    if (hasExclCats && isTaskMatchingCategories(task, excl.categories)) {
      return { dimension: "category", label: "Excluded: Category" };
    }
    if (hasExclAssignees && isTaskMatchingAssignees(task, excl.assignees, people, teams)) {
      return { dimension: "assignee", label: "Excluded: Assignee" };
    }
    if (hasExclDate && isTaskInDateScope(task, excl.dateScope, now, statusRegistry)) {
      return { dimension: "date", label: "Excluded: Date" };
    }
    if (exclAttr.statuses && taskMatchesStatusSet(task, exclAttr.statuses, statusRegistry, tasksById)) {
      return { dimension: "status", label: "Excluded: Status" };
    }
    if (exclAttr.priorities && taskMatchesPrioritySet(task, exclAttr.priorities)) {
      return { dimension: "priority", label: "Excluded: Priority" };
    }
    if (exclAttr.flags && exclAttr.flags.some((f) => matchesTaskFlag(task, f, criticalTaskIds, knownTaskIds))) {
      return { dimension: "flag", label: "Excluded: Attribute" };
    }
    if (exclAttr.tagsLower && taskMatchesTagSet(task, exclAttr.tagsLower)) {
      return { dimension: "tag", label: "Excluded: Tag" };
    }
    if (exclAttr.phasesLower && taskMatchesPhaseSet(task, exclAttr.phasesLower)) {
      return { dimension: "phase", label: "Excluded: Phase" };
    }
    if (exclAttr.customFields) {
      for (const rule of exclAttr.customFields) {
        if (matchesCustomFieldRule(task, rule)) {
          return { dimension: "customField", label: `Excluded: ${rule.key}` };
        }
      }
    }
    return null;
  };

  const isExcluded = (task: Task): boolean => getExclusionMatch(task) !== null;
  const passes = (task: Task): boolean => matchesIncludeAttributes(task) && !isExcluded(task);

  return {
    hasIncludeAttributes: incAttr.active,
    hasExclusions,
    matchesIncludeAttributes,
    getExclusionMatch,
    isExcluded,
    passes
  };
}

export interface PlanStatusCountOption {
  id: string;
  label: string;
  color: string;
  count: number;
}

export interface PlanPriorityCountOption {
  id: string;
  label: string;
  color: string;
  count: number;
}

export interface PlanFlagCountOption extends TaskFlagOption {
  count: number;
}

export interface PlanTagCountOption {
  tag: string;
  count: number;
}

export interface PlanPhaseCountOption {
  phase: string;
  count: number;
}

export interface PlanCustomFieldCountOption {
  key: string;
  count: number;
  values: Array<{ value: string; count: number }>;
}

export interface PlanAttributeSummary {
  statuses: PlanStatusCountOption[];
  priorities: PlanPriorityCountOption[];
  flags: PlanFlagCountOption[];
  tags: PlanTagCountOption[];
  phases: PlanPhaseCountOption[];
  customFields: PlanCustomFieldCountOption[];
}

/**
 * Collects live task counts across all filterable attributes (Status, Priority, Flags, Tags,
 * Phases, and Custom Fields `task.fields`) for populating Include & Exclusion pickers.
 */
export function collectPlanAttributes(
  tasks: readonly Task[] | null | undefined,
  criticalTaskIds?: ReadonlySet<string> | null,
  statusRegistry?: StatusRegistry | null
): PlanAttributeSummary {
  const liveTasks = (tasks || []).filter((t) => t && !t._deleted);
  const knownIds = new Set(liveTasks.map((t) => t.id));
  const liveById = statusRegistry ? new Map(liveTasks.map((t) => [t.id, t] as const)) : null;
  const customStatusIds = new Set(statusRegistry ? statusRegistry.custom.map((o) => o.id) : []);

  const statusCounts = new Map<string, number>();
  const unknownStatuses = new Map<string, string>();
  const priorityCounts = new Map<string, number>();
  const unknownPriorities = new Map<string, string>();
  const flagCounts = new Map<TaskFlagKey, number>();
  const tagCounts = new Map<string, { tag: string; count: number }>();
  const phaseCounts = new Map<string, { phase: string; count: number }>();
  const cfCounts = new Map<
    string,
    { key: string; count: number; values: Map<string, { value: string; count: number }> }
  >();

  for (const task of liveTasks) {
    // Status (reconcile isTaskDone with completed)
    const statusMeta = getTaskStatusMeta(task.status);
    const effectiveStatusId = getTaskFilterStatusId(task, statusRegistry, liveById);
    statusCounts.set(effectiveStatusId, (statusCounts.get(effectiveStatusId) || 0) + 1);
    const listedElsewhere = statusRegistry ? customStatusIds.has(effectiveStatusId) || effectiveStatusId !== statusMeta.id : false;
    if (!statusMeta.isKnown && effectiveStatusId && !listedElsewhere) {
      unknownStatuses.set(effectiveStatusId, statusMeta.label);
    }

    // Priority
    const rawPriority = typeof task.priority === "string" ? task.priority.trim() : "";
    const prioId = rawPriority ? normalizePriorityKey(rawPriority) : NO_PRIORITY_KEY;
    priorityCounts.set(prioId, (priorityCounts.get(prioId) || 0) + 1);
    if (
      prioId !== NO_PRIORITY_KEY &&
      !PRIORITY_META_OPTIONS.some((o) => o.id === prioId) &&
      !unknownPriorities.has(prioId)
    ) {
      unknownPriorities.set(prioId, getTaskPriorityMeta(rawPriority).label);
    }

    // Flags
    for (const flag of TASK_FLAG_OPTIONS) {
      if (matchesTaskFlag(task, flag.id, criticalTaskIds, knownIds)) {
        flagCounts.set(flag.id, (flagCounts.get(flag.id) || 0) + 1);
      }
    }

    // Tags
    for (const tag of normalizeTagsList(task.tags)) {
      const lower = tag.toLowerCase();
      const prev = tagCounts.get(lower);
      if (prev) prev.count += 1;
      else tagCounts.set(lower, { tag, count: 1 });
    }

    // Phase
    if (typeof task.phase === "string" && task.phase.trim()) {
      const phase = task.phase.trim();
      const lower = phase.toLowerCase();
      const prev = phaseCounts.get(lower);
      if (prev) prev.count += 1;
      else phaseCounts.set(lower, { phase, count: 1 });
    }

    // Custom fields
    if (task.fields && typeof task.fields === "object") {
      const seenKeysForTask = new Set<string>();
      for (const [rawKey, rawVal] of Object.entries(task.fields)) {
        const key = rawKey.trim();
        if (!key || UNSAFE_KEYS.has(key)) continue;
        const formatted = formatCustomFieldValue(rawVal).trim();
        if (!formatted) continue;
        const lowerKey = key.toLowerCase();
        let bucket = cfCounts.get(lowerKey);
        if (!bucket) {
          bucket = { key, count: 0, values: new Map() };
          cfCounts.set(lowerKey, bucket);
        }
        if (!seenKeysForTask.has(lowerKey)) {
          seenKeysForTask.add(lowerKey);
          bucket.count += 1;
        }
        const lowerVal = formatted.toLowerCase();
        const valEntry = bucket.values.get(lowerVal);
        if (valEntry) valEntry.count += 1;
        else bucket.values.set(lowerVal, { value: formatted, count: 1 });
      }
    }
  }

  const statuses: PlanStatusCountOption[] = [
    ...WORKFLOW_STATUS_OPTIONS.map((opt) => ({
      id: opt.id,
      label: opt.label,
      color: opt.color,
      count: statusCounts.get(opt.id) || 0
    })),
    // The board's own statuses, in the board's order
    ...(statusRegistry ? statusRegistry.custom : []).map((opt) => ({
      id: opt.id,
      label: opt.label,
      color: opt.color,
      count: statusCounts.get(opt.id) || 0
    })),
    ...Array.from(unknownStatuses.entries()).map(([id, label]) => ({
      id,
      label,
      color: "#64748B",
      count: statusCounts.get(id) || 0
    }))
  ];

  // Priority order: urgent -> high -> medium -> low -> none -> any custom
  const priorityOrder = ["urgent", "high", "medium", "low", ""];
  const priorities: PlanPriorityCountOption[] = [
    ...priorityOrder.map((id) => {
      const meta = PRIORITY_META_OPTIONS.find((p) => p.id === id)!;
      const key = id || NO_PRIORITY_KEY;
      return {
        id: key,
        label: id === "urgent" ? "Urgent" : meta.label,
        color: meta.color,
        count: priorityCounts.get(key) || 0
      };
    }),
    ...Array.from(unknownPriorities.entries()).map(([id, label]) => ({
      id,
      label,
      color: "#64748B",
      count: priorityCounts.get(id) || 0
    }))
  ];

  const flags: PlanFlagCountOption[] = TASK_FLAG_OPTIONS.map((opt) => ({
    ...opt,
    count: flagCounts.get(opt.id) || 0
  }));

  const tags: PlanTagCountOption[] = Array.from(tagCounts.values()).sort((a, b) =>
    a.tag.localeCompare(b.tag, undefined, { numeric: true, sensitivity: "base" })
  );

  const phases: PlanPhaseCountOption[] = Array.from(phaseCounts.values()).sort((a, b) =>
    a.phase.localeCompare(b.phase, undefined, { numeric: true, sensitivity: "base" })
  );

  const customFields: PlanCustomFieldCountOption[] = Array.from(cfCounts.values())
    .map((b) => ({
      key: b.key,
      count: b.count,
      values: Array.from(b.values.values()).sort((a, c) =>
        a.value.localeCompare(c.value, undefined, { numeric: true, sensitivity: "base" })
      )
    }))
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: "base" }));

  return { statuses, priorities, flags, tags, phases, customFields };
}
