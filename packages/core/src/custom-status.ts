/**
 * Per-board custom statuses.
 *
 * A board may define its own statuses in `plan.meta.statuses` (an ordered list). Each one has an id,
 * a label, a color and a category (todo, active, waiting, done, closed), plus a `base`: the built-in
 * status whose meaning it carries for every engine (progress, filters, EVM, the validator, schedule
 * health, Coldimail's checks). So a board can say "Apply now" while the engines read "in-progress".
 *
 * A status may be automatic ("until ready"): a row set to it shows the status while any of its
 * predecessors (or the listed gate rows) is not done, naming the blocking row, and shows the
 * `readyStatus` once they are all done. Nothing is stored for the flip: it is computed on read, so
 * it can never go stale.
 *
 * Old data stays safe: a plan without `meta.statuses` behaves exactly as before; a status id that
 * no definition knows (a removed custom status, a typo) keeps its raw text and means "not-started".
 */
import { getTaskDependencyRelations, type DependencyRelation } from "./dependencies";
import { isDependencySatisfied } from "./schedule-health";
import { getTaskStatusMeta, WORKFLOW_STATUS_OPTIONS, type WorkflowStatus } from "./status";
import type { Task } from "./types";

export type StatusCategory = "todo" | "active" | "waiting" | "done" | "closed";

export const STATUS_CATEGORIES: ReadonlyArray<StatusCategory> = ["todo", "active", "waiting", "done", "closed"];

/** The category of every built-in status. */
export const BUILTIN_STATUS_CATEGORY: Readonly<Record<WorkflowStatus, StatusCategory>> = {
  "not-started": "todo",
  "in-progress": "active",
  "attention-needed": "active",
  waiting: "waiting",
  "on-hold": "waiting",
  blocked: "waiting",
  submitted: "done",
  completed: "done",
  skipped: "closed",
  canceled: "closed",
  aborted: "closed"
};

/** The built-in status a custom status means when it names no `base`. */
export const DEFAULT_BASE_FOR_CATEGORY: Readonly<Record<StatusCategory, WorkflowStatus>> = {
  todo: "not-started",
  active: "in-progress",
  waiting: "waiting",
  done: "completed",
  closed: "canceled"
};

/** Most custom statuses a board keeps (more are dropped on read). */
export const MAX_CUSTOM_STATUSES = 40;
export const MAX_STATUS_LABEL_LENGTH = 60;
const STATUS_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
export const DEFAULT_CUSTOM_STATUS_COLOR = "#64748B";

export interface CustomStatusAuto {
  /** Status shown once every gate is done. Must be another status id (built-in or custom, not automatic). */
  readyStatus: string;
  /** Rows that gate this status. Absent or empty: the row's own predecessors (`dependsOn`). */
  gates?: string[];
}

/** One custom status as stored in `plan.meta.statuses`. */
export interface CustomStatusDef {
  id: string;
  label: string;
  color: string;
  category: StatusCategory;
  /** Built-in status this one means for every engine; must belong to `category`. */
  base?: WorkflowStatus;
  /** Present when the status is automatic ("until ready"). */
  auto?: CustomStatusAuto;
}

export interface StatusOption {
  id: string;
  label: string;
  color: string;
  category: StatusCategory;
  base: WorkflowStatus;
  custom: boolean;
  auto?: CustomStatusAuto;
}

export interface StatusRegistry {
  /** Built-ins first (in their usual order), then the board's custom statuses in the board's order. */
  options: StatusOption[];
  /** Only the board's custom statuses, in order. */
  custom: StatusOption[];
  get(id: string | undefined | null): StatusOption | undefined;
}

const BUILTIN_IDS = new Set<string>(WORKFLOW_STATUS_OPTIONS.map((o) => o.id));
/** Ids that may not be used for a custom status: built-ins and the aliases the app reads. */
const RESERVED_IDS = new Set<string>([...BUILTIN_IDS, "done", "cancelled", "none"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isCategory(v: unknown): v is StatusCategory {
  return typeof v === "string" && (STATUS_CATEGORIES as ReadonlyArray<string>).includes(v);
}

/** Categories a ready status of an automatic status may have. */
export const READY_STATUS_CATEGORIES: ReadonlyArray<StatusCategory> = ["todo", "active", "waiting"];

/** True when `base` is a built-in status of `category`. */
export function isBaseInCategory(base: unknown, category: StatusCategory): base is WorkflowStatus {
  return typeof base === "string" && BUILTIN_IDS.has(base) && BUILTIN_STATUS_CATEGORY[base as WorkflowStatus] === category;
}

/** A status id made from a label ("Waiting on IELTS" -> "waiting-on-ielts"), unique among `taken`. */
export function makeStatusId(label: string, taken: Iterable<string> = []): string {
  const used = new Set([...taken, ...RESERVED_IDS]);
  const stem =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "status";
  const first = /^[a-z0-9]/.test(stem) ? stem : `s-${stem}`;
  if (!used.has(first)) return first;
  for (let i = 2; ; i++) {
    const candidate = `${first}-${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * The board's custom statuses, cleaned: accepts an array or the index-keyed object the database
 * returns for an array; drops entries without a valid id, label or category, ids taken by a
 * built-in or an earlier entry, and anything past MAX_CUSTOM_STATUSES. A bad color becomes the
 * default, a base outside the category becomes the category's default, and an automatic status
 * whose ready status is missing, automatic, or itself is kept as a plain status.
 */
export function normalizePlanStatuses(raw: unknown): CustomStatusDef[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (isRecord(raw)) {
    const keys = Object.keys(raw);
    if (keys.every((k) => /^\d+$/.test(k))) list = keys.sort((a, b) => Number(a) - Number(b)).map((k) => raw[k]);
  }
  const out: CustomStatusDef[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= MAX_CUSTOM_STATUSES) break;
    if (!isRecord(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const label = typeof item.label === "string" ? item.label.trim().slice(0, MAX_STATUS_LABEL_LENGTH) : "";
    if (!STATUS_ID_PATTERN.test(id) || RESERVED_IDS.has(id) || seen.has(id) || !label || !isCategory(item.category)) continue;
    const category = item.category;
    const color = typeof item.color === "string" && HEX_COLOR_PATTERN.test(item.color.trim()) ? item.color.trim() : DEFAULT_CUSTOM_STATUS_COLOR;
    const def: CustomStatusDef = { id, label, color, category };
    if (isBaseInCategory(item.base, category)) def.base = item.base;
    if (isRecord(item.auto) && typeof item.auto.readyStatus === "string" && item.auto.readyStatus.trim()) {
      const gates = Array.isArray(item.auto.gates)
        ? [...new Set(item.auto.gates.filter((g): g is string => typeof g === "string" && g.trim() !== "").map((g) => g.trim()))]
        : [];
      def.auto = { readyStatus: item.auto.readyStatus.trim(), ...(gates.length > 0 ? { gates } : {}) };
    }
    seen.add(id);
    out.push(def);
  }
  // Second pass: an automatic status must point at a known, non-automatic status other than itself.
  const byId = new Map(out.map((d) => [d.id, d]));
  for (const def of out) {
    if (!def.auto) continue;
    const target = def.auto.readyStatus;
    const targetDef = byId.get(target);
    // The ready status must be an open one (todo, active, waiting): a done or closed ready status
    // would show the row as finished while the engines, which read the stored status's base, do not.
    const targetCategory = BUILTIN_IDS.has(target) ? BUILTIN_STATUS_CATEGORY[target as WorkflowStatus] : targetDef?.category;
    const open = targetCategory === "todo" || targetCategory === "active" || targetCategory === "waiting";
    const ok = open && target !== def.id && (BUILTIN_IDS.has(target) || (targetDef !== undefined && !targetDef.auto));
    if (!ok) delete def.auto;
  }
  return out;
}

function builtinOption(id: WorkflowStatus): StatusOption {
  const meta = getTaskStatusMeta(id);
  return { id, label: meta.label, color: meta.color, category: BUILTIN_STATUS_CATEGORY[id], base: id, custom: false };
}

const BUILTIN_OPTIONS: StatusOption[] = WORKFLOW_STATUS_OPTIONS.map((o) => builtinOption(o.id));

const registryCache = new WeakMap<object, StatusRegistry>();

/**
 * The statuses a plan offers: the built-ins and the board's own. `plan` may be a whole plan, its
 * meta, or null. The result is cached per `meta.statuses` value, so calling it per row is cheap.
 */
export function getStatusRegistry(plan: { meta?: { statuses?: unknown } | null } | null | undefined): StatusRegistry {
  const raw = plan?.meta?.statuses;
  const key = typeof raw === "object" && raw !== null ? raw : null;
  if (key) {
    const hit = registryCache.get(key);
    if (hit) return hit;
  }
  const custom: StatusOption[] = normalizePlanStatuses(raw).map((d) => ({
    id: d.id,
    label: d.label,
    color: d.color,
    category: d.category,
    base: d.base ?? DEFAULT_BASE_FOR_CATEGORY[d.category],
    custom: true,
    ...(d.auto ? { auto: d.auto } : {})
  }));
  const byId = new Map<string, StatusOption>();
  for (const o of BUILTIN_OPTIONS) byId.set(o.id, o);
  for (const o of custom) byId.set(o.id, o);
  const registry: StatusRegistry = {
    options: [...BUILTIN_OPTIONS, ...custom],
    custom,
    get(id) {
      if (typeof id !== "string") return undefined;
      const raw = id.trim();
      const canonical = raw === "done" ? "completed" : raw === "cancelled" ? "canceled" : raw;
      return byId.get(canonical);
    }
  };
  if (key) registryCache.set(key, registry);
  return registry;
}

/**
 * The built-in status a stored status means for the engines: a built-in (or its alias) is itself,
 * a custom status is its base, an empty status is "not-started" and an unknown one "not-started".
 */
export function getLogicStatus(status: string | undefined | null, registry: StatusRegistry): WorkflowStatus {
  const opt = registry.get(status);
  return opt ? opt.base : "not-started";
}

/**
 * The task as the engines should see it: a custom status replaced by its base. Returns the same
 * object when nothing changes (built-in or empty status), so callers can map whole task lists cheaply.
 */
export function toLogicTask<T extends { status?: string | null }>(task: T, registry: StatusRegistry): T {
  const status = typeof task.status === "string" ? task.status : "";
  if (!status) return task;
  const opt = registry.get(status);
  if (opt && !opt.custom) return task;
  return { ...task, status: opt ? opt.base : "not-started" };
}

export interface ResolvedTaskStatus {
  /** Status id shown (for an automatic status that is ready: the ready status). */
  id: string;
  label: string;
  color: string;
  category: StatusCategory;
  base: WorkflowStatus;
  custom: boolean;
  /** The status stored on the row. */
  storedId: string;
  /** True when the stored status is automatic. */
  automatic: boolean;
  /** For an automatic status still waiting: the rows it waits on (id and label), in link order. */
  blockers: Array<{ id: string; label: string }>;
  /** False when the stored id is not a known status (shown as raw text, read as "not-started"). */
  known: boolean;
}

const GATE_LINK = (id: string): DependencyRelation => ({ id, type: "FS", lagDays: 0 });

type TaskLike = { id?: string; label?: string; name?: string; status?: string | null; progress?: number | null; dependsOn?: unknown };

/**
 * What a row's status is right now. An automatic status checks its gates (the listed gate rows, or
 * else the row's predecessors through the dependency engine) and shows the ready status once all
 * are done. A gate row that is missing or deleted counts as not done (it cannot be confirmed), and
 * a row with no gates at all stays in its waiting status.
 */
export function resolveTaskStatus(
  task: TaskLike,
  registry: StatusRegistry,
  tasksById: ReadonlyMap<string, TaskLike> | Record<string, TaskLike>
): ResolvedTaskStatus {
  const storedId = typeof task.status === "string" ? task.status.trim() : "";
  const lookup = (id: string): TaskLike | undefined =>
    tasksById instanceof Map ? tasksById.get(id) : (tasksById as Record<string, TaskLike>)[id];
  const opt = registry.get(storedId || "not-started");
  if (!opt) {
    const meta = getTaskStatusMeta(storedId);
    return {
      id: storedId,
      label: meta.label,
      color: meta.color,
      category: "todo",
      base: "not-started",
      custom: false,
      storedId,
      automatic: false,
      blockers: [],
      known: false
    };
  }
  const plain = (o: StatusOption, automatic: boolean, blockers: ResolvedTaskStatus["blockers"]): ResolvedTaskStatus => ({
    id: o.id,
    label: o.label,
    color: o.color,
    category: o.category,
    base: o.base,
    custom: o.custom,
    storedId,
    automatic,
    blockers,
    known: true
  });
  if (!opt.auto) return plain(opt, false, []);

  const blockers: ResolvedTaskStatus["blockers"] = [];
  const name = (t: TaskLike | undefined, id: string) => (t && (t.label || t.name)) || id;
  const asLogic = (t: TaskLike) => toLogicTask(t as { status?: string | null }, registry) as unknown as Task;
  let gateCount = 0;
  if (opt.auto.gates && opt.auto.gates.length > 0) {
    for (const id of opt.auto.gates) {
      gateCount++;
      const gate = lookup(id);
      const live = gate && !(gate as { _deleted?: unknown })._deleted ? gate : undefined;
      if (!live || !isDependencySatisfied(GATE_LINK(id), asLogic(live), "start")) {
        blockers.push({ id, label: name(live, id) });
      }
    }
  } else {
    for (const rel of getTaskDependencyRelations(task)) {
      gateCount++;
      const pred = lookup(rel.id);
      const live = pred && !(pred as { _deleted?: unknown })._deleted ? pred : undefined;
      if (!live || !isDependencySatisfied(rel, asLogic(live), "start")) {
        blockers.push({ id: rel.id, label: name(live, rel.id) });
      }
    }
  }
  if (gateCount === 0 || blockers.length > 0) return plain(opt, true, blockers);
  const ready = registry.get(opt.auto.readyStatus);
  return ready ? plain(ready, true, []) : plain(opt, true, []);
}

/** Display text of a resolved status: "Waiting on IELTS (IELTS result)" while it waits on rows. */
export function formatResolvedStatusLabel(resolved: ResolvedTaskStatus, maxNames = 2): string {
  if (resolved.blockers.length === 0) return resolved.label;
  const names = resolved.blockers.slice(0, maxNames).map((b) => b.label);
  const more = resolved.blockers.length - names.length;
  return `${resolved.label} (${names.join(", ")}${more > 0 ? ` +${more}` : ""})`;
}

/** Ids of every row that uses status `id` (so a status in use cannot be removed). */
export function rowsUsingStatus(tasks: ReadonlyArray<{ id?: string; status?: string | null; _deleted?: unknown }>, id: string): string[] {
  const out: string[] = [];
  for (const t of tasks) if (!t._deleted && typeof t.status === "string" && t.status.trim() === id && t.id) out.push(t.id);
  return out;
}

/** Ids of custom statuses other custom statuses use as their ready status (cannot be removed either). */
export function statusesReferencing(defs: ReadonlyArray<CustomStatusDef>, id: string): string[] {
  return defs.filter((d) => d.auto?.readyStatus === id).map((d) => d.id);
}
