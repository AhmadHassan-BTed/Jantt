import {
  DEFAULT_GAP_DAYS,
  auditScheduleIntegrity,
  calculateCriticalPath,
  calculatePlanHash,
  canonicalFieldJson,
  compositeTimestampToMillis,
  decodePlanFromRtdb,
  diffDays,
  encodePlanForRtdb,
  encodeRtdbKey,
  exportToCsv,
  generateRoomId,
  hasDependencyCycle,
  isValidISODate,
  reconcileTaskStatusAndProgress,
  resolveSchedule,
  sanitizePlanForJson,
  syncTaskProgressAndStatus,
  validate,
  RECORD_SYNC_KEYS,
  type CalendarPreset,
  type JanttData,
  type NoteItem,
  type Task,
  type ValidationError,
  type WorkingCalendar
} from "@jantt/core";
import { isSafeRtdbKey } from "./auth";
import { canonicalPlanHash, planManifest, type PlanManifest } from "./canonical";
import { rtdbEtagOf } from "./etag";
import { requestCannotLand, type RtdbClient, type RtdbEtagResult } from "./rtdb";
import {
  HttpError,
  type PublicProfile,
  type RoomMember,
  type RoomMemberRole,
  type RoomMetadata,
  type RoomTeam,
  type StoredUserProfile,
  type UserRoomPointer
} from "./types";

const ROOM_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,63}$/;
const TRUSTED_AVATAR_PREFIX = "https://avatars.githubusercontent.com/";
const MAX_TITLE_LENGTH = 200;
const MAX_NAME_LENGTH = 256;
const MAX_PLAN_TASKS = 5000;
const MAX_CAS_RETRIES = 8;
const MAX_META_CAS_RETRIES = 4;

/** Validation warning codes that represent malformed types/syntax rather than soft schedule advice. */
const BLOCKING_SYNTAX_WARNING_CODES = new Set<ValidationError["code"]>([
  "SCHEMA_MISMATCH",
  "INVALID_COLOR",
  "INVALID_CALENDAR"
]);

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function blockingWarningsOf(warnings: ValidationError[] | undefined, strict: boolean): ValidationError[] {
  if (!Array.isArray(warnings) || warnings.length === 0) return [];
  return strict ? warnings : warnings.filter((w) => BLOCKING_SYNTAX_WARNING_CODES.has(w.code));
}

export interface PlanValidationReport {
  valid: boolean;
  strictValid: boolean;
  summary: {
    taskCount: number;
    errorCount: number;
    warningCount: number;
  };
  errors: ValidationError[];
  warnings: ValidationError[];
}

/** Public dry-run entrance validation for Jantt JSON payloads (never writes to Firebase). */
export function validatePlanPayload(rawInput: unknown, options: { strict?: boolean } = {}): PlanValidationReport {
  const rawPlan =
    rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) && "plan" in rawInput && (rawInput as { plan?: unknown }).plan !== undefined
      ? (rawInput as { plan: unknown }).plan
      : rawInput;

  if (!rawPlan || typeof rawPlan !== "object" || Array.isArray(rawPlan)) {
    const err: ValidationError = {
      path: "$",
      code: "SCHEMA_MISMATCH",
      message: "Expected a Jantt plan JSON object containing at least a 'tasks' array.",
      suggestion: "Send a JanttData object (or wrap it as { \"plan\": { ... } })."
    };
    return {
      valid: false,
      strictValid: false,
      summary: { taskCount: 0, errorCount: 1, warningCount: 0 },
      errors: [err],
      warnings: []
    };
  }

  const sanitized = sanitizePlanForJson(rawPlan as JanttData);
  const result = validate(sanitized);
  const errors: ValidationError[] = [...result.errors];
  const warnings: ValidationError[] = [...(result.warnings || [])];
  const liveTasks = liveTasksOf(sanitized);

  if (liveTasks.length > MAX_PLAN_TASKS) {
    errors.push({
      path: "tasks",
      code: "SCHEMA_MISMATCH",
      message: `Plan has ${liveTasks.length} live tasks, exceeding the maximum of ${MAX_PLAN_TASKS} tasks per cloud plan.`,
      suggestion: `Split the plan into smaller cloud rooms with at most ${MAX_PLAN_TASKS} tasks each.`
    });
  }

  const syntaxBlockers = blockingWarningsOf(warnings, Boolean(options.strict));
  const combinedErrors = [...errors, ...syntaxBlockers];
  const remainingWarnings = warnings.filter((w) => !syntaxBlockers.includes(w));

  return {
    valid: combinedErrors.length === 0,
    strictValid: errors.length === 0 && warnings.length === 0,
    summary: {
      taskCount: liveTasks.length,
      errorCount: combinedErrors.length,
      warningCount: remainingWarnings.length
    },
    errors: combinedErrors,
    warnings: remainingWarnings
  };
}

export function isValidRoomId(value: unknown): value is string {
  return typeof value === "string" && ROOM_ID_PATTERN.test(value);
}

export function assertRoomId(roomId: string): string {
  const normalized = typeof roomId === "string" ? roomId.trim().toLowerCase() : "";
  if (!isValidRoomId(normalized)) {
    throw new HttpError(400, "INVALID_ROOM_ID", "Invalid cloud room ID.");
  }
  return normalized;
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function trustedAvatar(url: unknown): string | undefined {
  return typeof url === "string" && url.startsWith(TRUSTED_AVATAR_PREFIX) && url.length <= 1024 ? url : undefined;
}

function stripLegacySecret(meta: RoomMetadata): Omit<RoomMetadata, "secretKey"> {
  const { secretKey: _ignored, ...clean } = meta;
  return clean;
}

function liveTasksOf(plan: JanttData): Task[] {
  return Array.isArray(plan.tasks)
    ? plan.tasks.filter((t): t is Task => Boolean(t) && typeof t === "object" && !t._deleted)
    : [];
}

function tombstonesOf(plan: JanttData): Task[] {
  return Array.isArray(plan.tasks)
    ? plan.tasks.filter((t): t is Task => Boolean(t) && typeof t === "object" && Boolean(t._deleted))
    : [];
}

function stripDeletedItems(plan: JanttData): JanttData {
  const next: JanttData = {
    ...plan,
    tasks: liveTasksOf(plan)
  };
  if (Array.isArray(plan.notes)) {
    next.notes = plan.notes.filter((n) => Boolean(n) && typeof n === "object" && !n._deleted);
  }
  return next;
}

function gapDaysOf(plan: JanttData): number {
  const gap = plan.meta?.defaultGapDays;
  return typeof gap === "number" && Number.isFinite(gap) ? gap : DEFAULT_GAP_DAYS;
}

/**
 * Whether a task save resolves the dependency cascade: the caller's explicit choice, else the
 * plan's own setting (Strict mode, `meta.autoCascade: false`, never cascades), as in the web app.
 */
function cascadeEnabled(plan: JanttData, requested: boolean | undefined): boolean {
  return typeof requested === "boolean" ? requested : plan.meta?.autoCascade !== false;
}

function resolveScheduleOptionsOf(plan: JanttData) {
  return {
    defaultGapDays: gapDaysOf(plan),
    calendar: plan.meta?.calendar,
    useWorkingDays: plan.meta?.useWorkingDays,
    calendars: plan.calendars,
    people: plan.people
  };
}

function workingCalendarOf(plan: JanttData): WorkingCalendar | CalendarPreset | undefined {
  const meta = plan.meta && typeof plan.meta === "object" ? plan.meta : undefined;
  const ref: unknown = meta?.calendar;
  const useWorkingDays = typeof meta?.useWorkingDays === "boolean" ? meta.useWorkingDays : Boolean(ref);
  if (!useWorkingDays) return undefined;
  if (typeof ref === "string") {
    const calendars: unknown = plan.calendars;
    const named =
      calendars && typeof calendars === "object" && Object.hasOwn(calendars, ref)
        ? (calendars as Record<string, unknown>)[ref]
        : undefined;
    return named && typeof named === "object" ? (named as WorkingCalendar) : (ref as CalendarPreset);
  }
  return ref && typeof ref === "object" && !Array.isArray(ref) ? (ref as WorkingCalendar) : "standard";
}

function targetDateOf(rawArg: unknown, plan: JanttData): string | undefined {
  const fromArgs = rawArg !== undefined && rawArg !== null && rawArg !== "";
  const raw = fromArgs ? rawArg : plan.meta?.targetDate;
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" || !isValidISODate(raw.trim())) {
    throw new HttpError(400, "INVALID_DATE", `targetDate must be a valid YYYY-MM-DD date (got ${JSON.stringify(raw)}).`);
  }
  return raw.trim();
}

function formatValidationErrors(errors: ValidationError[]): string {
  return errors
    .map((e) => `[${e.code}] ${e.path}: ${e.message}${e.suggestion ? ` Fix: ${e.suggestion}` : ""}`)
    .join("; ");
}

function movedTaskIds(before: Task[], after: Task[], excludeId: string): string[] {
  const previous = new Map(before.map((t) => [t.id, t]));
  return after
    .filter((t) => {
      const old = previous.get(t.id);
      return t.id !== excludeId && old !== undefined && (old.start !== t.start || old.end !== t.end);
    })
    .map((t) => t.id);
}

function latestEnd(tasks: Task[]): string | null {
  let latest: string | null = null;
  for (const t of tasks) {
    if (isValidISODate(t.end) && (latest === null || t.end > latest)) latest = t.end;
  }
  return latest;
}

function safeDiffDays(from: unknown, to: unknown): number {
  return typeof from === "string" && typeof to === "string" && isValidISODate(from) && isValidISODate(to)
    ? diffDays(from, to)
    : 0;
}

function removeDepReference(dependsOn: Task["dependsOn"], removedTaskId: string): Task["dependsOn"] {
  if (!dependsOn) return dependsOn;
  const matchesId = (item: unknown): boolean => {
    if (typeof item === "string") {
      const id = item.split(":")[0]?.trim();
      return id === removedTaskId;
    }
    if (item && typeof item === "object" && "id" in item) {
      return (item as { id?: unknown }).id === removedTaskId;
    }
    return false;
  };
  if (Array.isArray(dependsOn)) {
    const filtered = dependsOn.filter((item) => !matchesId(item));
    return filtered.length > 0 ? filtered : undefined;
  }
  return matchesId(dependsOn) ? undefined : dependsOn;
}

/** A user's handle is read again after this long (it only names the editor in edit stamps). */
const USER_HANDLE_TTL_MS = 5 * 60 * 1000;

async function resolveUserHandle(uid: string, rtdb: RtdbClient): Promise<{
  username: string;
  displayName: string;
  photoURL?: string;
}> {
  const load = async () => {
    const [user, pub] = await Promise.all([
      rtdb.get<StoredUserProfile>(`users/${uid}`),
      rtdb.get<PublicProfile>(`public_profiles/${uid}`)
    ]);
    const username = user?.username || pub?.username || uid;
    const displayName = clip(user?.displayName || pub?.displayName || user?.displayUsername || username, MAX_NAME_LENGTH);
    const photoURL = trustedAvatar(user?.photoURL || pub?.photoURL);
    return { username, displayName, photoURL };
  };
  return rtdb.memo ? rtdb.memo(`handle/${uid}`, USER_HANDLE_TTL_MS, load) : load();
}

function resolveMemberRole(
  uid: string,
  meta: RoomMetadata,
  members: Record<string, RoomMember> | null
): RoomMemberRole | null {
  if (meta.ownerUid === uid) return "owner";
  const role = members?.[uid]?.role;
  if (role === "editor" || role === "viewer") return role;
  return null;
}

/**
 * Who asks for a write: an account uid (a call from inside this server), or an API key's account with
 * `engineKey` true when the key is one of the engine's own (ENGINE_API_KEY_IDS).
 */
export interface ApiCaller {
  uid: string;
  keyId?: string;
  engineKey?: boolean;
}
export type Caller = string | ApiCaller;

function uidOf(caller: Caller): string {
  return typeof caller === "string" ? caller : caller.uid;
}

/**
 * An engine-owned room (meta.engineOwned) is written only through the engine's own API keys: any other
 * key, the owner's included, gets 403 ENGINE_OWNED_ROOM, and nothing is saved. Reads stay allowed. A
 * caller given as a bare uid is this server's own code, not an API key.
 */
function assertEngineWriter(caller: Caller, roomId: string, engineOwned: boolean): void {
  if (engineOwned && typeof caller === "object" && caller.engineKey !== true) {
    throw new HttpError(
      403,
      "ENGINE_OWNED_ROOM",
      `Cloud plan '${roomId}' is kept by the Coldimail engine: only the engine's API key may change it. Reading it is allowed.`
    );
  }
}

async function loadAuthorizedRoomMeta(
  uid: string,
  roomId: string,
  rtdb: RtdbClient,
  requireEdit: boolean,
  caller?: Caller
): Promise<{ meta: Omit<RoomMetadata, "secretKey">; role: RoomMemberRole; members: Record<string, RoomMember> }> {
  const meta = await rtdb.get<RoomMetadata>(`rooms/${roomId}/meta`);
  if (!meta) {
    throw new HttpError(404, "ROOM_NOT_FOUND", `Cloud plan '${roomId}' was not found.`);
  }
  // The owner's role is in the meta: the members are read only for anyone else.
  const members = meta.ownerUid === uid ? null : await rtdb.get<Record<string, RoomMember>>(`rooms/${roomId}/members`);
  const role = resolveMemberRole(uid, meta, members);
  if (!role) {
    throw new HttpError(403, "FORBIDDEN", `You do not have access to cloud plan '${roomId}'.`);
  }
  if (requireEdit && role !== "owner" && role !== "editor") {
    throw new HttpError(403, "READ_ONLY", `Your role on cloud plan '${roomId}' is 'viewer' (read-only).`);
  }
  if (requireEdit && caller !== undefined) assertEngineWriter(caller, roomId, meta.engineOwned === true);
  return { meta: stripLegacySecret(meta), role, members: members || {} };
}

export interface CloudPlanSummary {
  roomId: string;
  title: string;
  role: RoomMemberRole;
  canEdit: boolean;
  canDelete: boolean;
  ownerUid: string;
  ownerUsername: string;
  revision: number;
  taskCount: number;
  noteCount: number;
  createdAt: string;
  updatedAt: string;
}

export async function listAccountPlans(uid: string, rtdb: RtdbClient): Promise<CloudPlanSummary[]> {
  const index = await rtdb.get<{
    owned?: Record<string, UserRoomPointer>;
    shared?: Record<string, UserRoomPointer>;
  }>(`user_rooms/${uid}`);

  const candidates = new Map<string, { pointer: UserRoomPointer; fallbackRole: RoomMemberRole }>();
  for (const [roomId, pointer] of Object.entries(index?.owned || {})) {
    if (isValidRoomId(roomId) && pointer && typeof pointer === "object") {
      candidates.set(roomId, { pointer, fallbackRole: "owner" });
    }
  }
  for (const [roomId, pointer] of Object.entries(index?.shared || {})) {
    if (isValidRoomId(roomId) && pointer && typeof pointer === "object" && !candidates.has(roomId)) {
      candidates.set(roomId, {
        pointer,
        fallbackRole: pointer.role === "editor" ? "editor" : "viewer"
      });
    }
  }

  const results = await Promise.all(
    Array.from(candidates.entries()).map(async ([roomId, { pointer, fallbackRole }]) => {
      const [meta, member] = await Promise.all([
        rtdb.get<RoomMetadata>(`rooms/${roomId}/meta`),
        fallbackRole === "owner" ? Promise.resolve(null) : rtdb.get<RoomMember>(`rooms/${roomId}/members/${uid}`)
      ]);
      if (!meta) return null;
      const role: RoomMemberRole =
        meta.ownerUid === uid
          ? "owner"
          : member?.role === "editor"
            ? "editor"
            : member?.role === "viewer"
              ? "viewer"
              : fallbackRole;
      if (meta.ownerUid !== uid && !member) return null;

      return {
        roomId,
        title: meta.title || pointer.title || "Untitled room",
        role,
        canEdit: role === "owner" || role === "editor",
        canDelete: role === "owner",
        ownerUid: meta.ownerUid,
        ownerUsername: meta.ownerUsername || pointer.ownerUsername || "",
        revision: typeof meta.revision === "number" ? meta.revision : 1,
        taskCount: typeof meta.taskCount === "number" ? meta.taskCount : pointer.taskCount ?? 0,
        noteCount: typeof meta.noteCount === "number" ? meta.noteCount : pointer.noteCount ?? 0,
        createdAt: meta.createdAt || pointer.createdAt || "",
        updatedAt: meta.updatedAt || pointer.updatedAt || ""
      } satisfies CloudPlanSummary;
    })
  );

  return results
    .filter((item): item is CloudPlanSummary => item !== null)
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export async function getAccountPlan(
  uid: string,
  rawRoomId: string,
  rtdb: RtdbClient,
  options: { includeDeleted?: boolean } = {}
) {
  const roomId = assertRoomId(rawRoomId);
  const { meta, role } = await loadAuthorizedRoomMeta(uid, roomId, rtdb, false);
  // Revalidated against the database (If-None-Match) when this process holds the room: no body if unchanged.
  const { value: rawData } = await rtdb.getWithEtag<JanttData>(`rooms/${roomId}/data`);
  const decoded: JanttData = rawData ? sanitizePlanForJson(decodePlanFromRtdb(rawData)) : { tasks: [] };
  const plan = options.includeDeleted ? decoded : stripDeletedItems(decoded);

  return {
    roomId,
    role,
    canEdit: role === "owner" || role === "editor",
    canDelete: role === "owner",
    meta,
    plan
  };
}

export async function createAccountPlan(
  caller: Caller,
  input: { title?: unknown; plan?: unknown; strict?: unknown; manifest?: unknown },
  rtdb: RtdbClient,
  nowMs: number = Date.now()
) {
  const uid = uidOf(caller);
  const user = await resolveUserHandle(uid, rtdb);
  const rawPlan = input.plan;
  let initialPlan: JanttData;

  if (rawPlan === undefined || rawPlan === null) {
    const titleStr = typeof input.title === "string" && input.title.trim() ? input.title.trim() : "New Cloud Plan";
    initialPlan = {
      meta: { title: clip(titleStr, MAX_TITLE_LENGTH) },
      categories: { general: { label: "General", color: "#38BDF8" } },
      tasks: []
    };
  } else {
    if (typeof rawPlan !== "object" || Array.isArray(rawPlan)) {
      throw new HttpError(400, "INVALID_PLAN", "Field 'plan' must be a Jantt plan JSON object.");
    }
    initialPlan = rawPlan as JanttData;
  }

  const sanitized = sanitizePlanForJson(initialPlan);
  const report = validatePlanPayload(sanitized, { strict: input.strict === true });
  if (!report.valid) {
    throw new HttpError(
      400,
      "PLAN_VALIDATION_FAILED",
      `Plan validation failed: ${formatValidationErrors(report.errors)}`,
      report.errors
    );
  }

  // Only the engine's key may make a room the engine keeps (no other key could change it afterwards).
  if (isEngineOwnedPlan(sanitized)) assertEngineWriter(caller, "(new)", true);

  const roomId = generateRoomId();
  const now = new Date(nowMs).toISOString();
  const title = clip(
    (typeof input.title === "string" && input.title.trim()) || sanitized.meta?.title?.trim() || "New Cloud Plan",
    MAX_TITLE_LENGTH
  );
  const liveTasks = liveTasksOf(sanitized);
  const liveNotes = Array.isArray(sanitized.notes) ? sanitized.notes.filter((n) => n && !n._deleted) : [];

  const meta: RoomMetadata = {
    roomId,
    title,
    ownerUid: uid,
    ownerUsername: user.username,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    contentHash: calculatePlanHash(sanitized),
    taskCount: liveTasks.length,
    noteCount: liveNotes.length,
    theme: "noir",
    ...(isEngineOwnedPlan(sanitized) ? { engineOwned: true, dataRevision: 1 } : {})
  };

  const ownerMember: RoomMember = {
    uid,
    username: user.username,
    displayName: user.displayName,
    ...(user.photoURL ? { photoURL: user.photoURL } : {}),
    role: "owner",
    joinedAt: now
  };

  const ownerPointer: UserRoomPointer = {
    roomId,
    title,
    ownerUid: uid,
    ownerUsername: user.username,
    role: "owner",
    createdAt: now,
    updatedAt: now,
    taskCount: liveTasks.length,
    noteCount: liveNotes.length
  };

  const manifest = input.manifest === true ? await planManifest(sanitized) : null;
  const savedHash = manifest ? manifest.savedHash : await canonicalPlanHash(sanitized);
  const data = encodePlanForRtdb(sanitized);
  await rtdb.patch("", {
    [`rooms/${roomId}/meta`]: meta,
    [`rooms/${roomId}/members/${uid}`]: ownerMember,
    [`rooms/${roomId}/data`]: data,
    [`user_rooms/${uid}/owned/${roomId}`]: ownerPointer
  });
  if (meta.engineOwned) {
    // The engine writes its room next: it then starts from a 304, not a download of the room.
    rtdb.remember?.(`rooms/${roomId}/data`, data);
    noteOwnerPointer(roomId, uid);
  }

  return {
    roomId,
    role: "owner" as const,
    meta,
    savedHash,
    ...(manifest ? { manifest } : {}),
    plan: stripDeletedItems(sanitized)
  };
}

// ─── What an API write changed, dated as the app dates its own edits ───────────────────────────

/**
 * The instant of a change the API makes now: `now`, or just after `prior` when that is not earlier
 * (a device whose clock runs ahead dated the value the change replaces). A change is then never
 * ordered before the value it replaces (the app's `stampAfter` does the same for its edits).
 */
function instantAfter(now: string, prior: unknown): string {
  const priorMs = compositeTimestampToMillis(prior);
  return Number.isFinite(priorMs) && priorMs >= Date.parse(now) ? new Date(priorMs + 1).toISOString() : now;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** A record's content as stable JSON: every key but the sync bookkeeping, whatever the key order. */
function recordContentJson(record: object): string {
  const content: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) if (!RECORD_SYNC_KEYS.has(key)) content[key] = value;
  return stableJson(content);
}

/** The keys of two records whose values differ (sync bookkeeping and `id` aside). */
function changedKeys(before: Record<string, unknown> | undefined, after: Record<string, unknown>): string[] {
  const keys = new Set(Object.keys(after));
  if (before) Object.keys(before).forEach((key) => keys.add(key));
  return [...keys].filter(
    (key) =>
      key !== "id" &&
      !RECORD_SYNC_KEYS.has(key) &&
      (before ? canonicalFieldJson(key, before[key]) !== canonicalFieldJson(key, after[key]) : canonicalFieldJson(key, after[key]) !== "")
  );
}

/**
 * A live task as the API writes it, `before` its live version in the room (undefined for a new
 * task). Every field the write changed is stamped `<now>#<mention>` (after the stamp it replaces)
 * and the task's updatedAt/updatedBy are set, as the app stamps its own edits; fields it did not
 * change keep the room's stamps, whatever stamps the request carried. A task the write did not
 * change stays the room's record. Without this, a field changed by the API (or moved by its schedule
 * cascade) kept its old stamp, and a day-old edit of the same field waiting on a device won the
 * app's merge over it, silently.
 */
function stampApiTask(before: Task | undefined, after: Task, now: string, mention: string): Task {
  const changed = changedKeys(before as Record<string, unknown> | undefined, after as Record<string, unknown>);
  if (before && changed.length === 0) {
    // No field changed as the app reads it, so no stamp moves. A default written out or left out
    // (status "not-started", progress 0) reads the same to the app but not to a writer that checks
    // rows by fingerprint (the engine): such a row is written as sent, under the room's stamps.
    if (recordContentJson(before) === recordContentJson(after)) return before;
    const kept: Record<string, unknown> = { ...after };
    for (const key of ["fieldTimestamps", "updatedAt", "updatedBy"] as const) {
      if (before[key] === undefined) delete kept[key];
      else kept[key] = before[key];
    }
    return kept as unknown as Task;
  }
  const stamps: Record<string, string> = {};
  if (before && isRecord(before.fieldTimestamps)) {
    for (const [key, stamp] of Object.entries(before.fieldTimestamps)) {
      if (typeof stamp === "string" && stamp) stamps[key] = stamp;
    }
  }
  for (const key of changed) stamps[key] = `${instantAfter(now, stamps[key])}#${mention}`;
  return { ...after, fieldTimestamps: stamps, updatedAt: now, updatedBy: mention };
}

/**
 * `next` as the API writes it over `remote`, with what the write changed recorded as the app
 * records its own changes, so a copy of the plan waiting on a device (made before the write) never
 * overwrites them unnoticed:
 * - each live task changed or added is stamped (see `stampApiTask`);
 * - each live note changed or added gets `updatedAt` (the notes view dates notes so); an unchanged
 *   note stays the room's;
 * - each live task or note of the room the write left out (PUT of a plan, PATCH of the notes list)
 *   gets a deletion record in `meta.tombstones`, as a deletion in the app does: without one, a
 *   device's pending edit of it brought it back;
 * - deletion records of the room the request left out of `meta` are kept.
 */
export function recordApiChanges(remote: JanttData, next: JanttData, now: string, mention: string): JanttData {
  const roomTasks = new Map<string, Task>();
  const roomTaskIds = new Set<string>();
  for (const t of Array.isArray(remote.tasks) ? remote.tasks : []) {
    if (!isRecord(t) || typeof t.id !== "string") continue;
    roomTaskIds.add(t.id);
    if (!t._deleted) roomTasks.set(t.id, t);
  }
  const nextTaskIds = new Set<string>();
  const tasks = (Array.isArray(next.tasks) ? next.tasks : []).map((t) => {
    if (!isRecord(t) || typeof t.id !== "string") return t;
    nextTaskIds.add(t.id);
    if (t._deleted) return t;
    const before = roomTasks.get(t.id);
    // A record the room holds deleted is not brought back by this path's stamps.
    if (!before && roomTaskIds.has(t.id)) return t;
    return stampApiTask(before, t, now, mention);
  });

  const roomTombstones = isRecord(remote.meta?.tombstones) ? remote.meta!.tombstones! : {};
  const roomNotes = new Map<string, NoteItem>();
  const roomDeletedNoteIds = new Set<string>();
  for (const [id, record] of Object.entries(roomTombstones)) {
    if (isRecord(record) && record.entityType === "note") roomDeletedNoteIds.add(id);
  }
  for (const n of Array.isArray(remote.notes) ? remote.notes : []) {
    if (!isRecord(n) || typeof n.id !== "string") continue;
    if (n._deleted) roomDeletedNoteIds.add(n.id);
    else roomNotes.set(n.id, n);
  }
  const nextNoteIds = new Set<string>();
  const datedNotes = Array.isArray(next.notes)
    ? next.notes.map((n) => {
        if (!isRecord(n) || typeof n.id !== "string") return n;
        nextNoteIds.add(n.id);
        if (n._deleted) return n;
        const before = roomNotes.get(n.id);
        // A note the room holds deleted (a stale list sent back) is not dated after its deletion.
        if (!before && roomDeletedNoteIds.has(n.id)) return n;
        if (before && changedKeys(before as Record<string, unknown>, n as Record<string, unknown>).length === 0) return before;
        return { ...n, updatedAt: instantAfter(now, before?.updatedAt) };
      })
    : next.notes;
  // The list as sent when no note in it was changed or dated: untouched stored notes are then
  // re-sent as read, not sanitized and encoded again.
  const notes =
    Array.isArray(next.notes) && Array.isArray(datedNotes) && datedNotes.every((n, i) => n === next.notes![i]) ? next.notes : datedNotes;

  const nextTombstones = isRecord(next.meta?.tombstones) ? next.meta!.tombstones! : {};
  const tombstones: Record<string, { deletedAt: string; entityType?: string }> = { ...roomTombstones, ...nextTombstones };
  let recorded = Object.keys(tombstones).length !== Object.keys(nextTombstones).length;
  for (const [id, t] of roomTasks) {
    if (nextTaskIds.has(id) || Object.prototype.hasOwnProperty.call(nextTombstones, id)) continue;
    // Dated after the task's latest change, as the app dates a deletion.
    let deletedAt = now;
    for (const stamp of [t.updatedAt, ...Object.values(isRecord(t.fieldTimestamps) ? t.fieldTimestamps : {})]) {
      deletedAt = instantAfter(deletedAt, stamp);
    }
    tombstones[id] = { deletedAt: `${deletedAt}#${mention}`, entityType: "task" };
    recorded = true;
  }
  if (Array.isArray(next.notes)) {
    for (const [id, n] of roomNotes) {
      if (nextNoteIds.has(id) || Object.prototype.hasOwnProperty.call(nextTombstones, id)) continue;
      tombstones[id] = { deletedAt: instantAfter(now, n.updatedAt), entityType: "note" };
      recorded = true;
    }
  }

  const written: JanttData = { ...next, tasks };
  if (notes !== next.notes) written.notes = notes;
  if (recorded) written.meta = { ...(next.meta || {}), tombstones };
  return written;
}

interface CasMutationOutcome<TResult> {
  nextPlan: JanttData;
  nextTitle?: string;
  result: TResult;
  /**
   * True when the mutator already ran the full validator on this plan's live tasks and refused
   * every error, so the save does not validate the whole plan a second time.
   */
  validated?: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The room's data as read from the database: the decoded plan the mutator works on, plus the raw
 * (encoded) form, so the save re-sends unchanged parts exactly as read instead of decoding,
 * deep-copying and re-encoding the whole plan on every write.
 */
interface StoredPlan {
  raw: Record<string, unknown>;
  plan: JanttData;
  /** Decoded task object -> its raw form. A task the mutator leaves untouched keeps its object. */
  rawTaskOf: Map<object, unknown>;
}

/** The array, or the index-keyed object RTDB returns for a sparse array, as a dense list (as decodePlanFromRtdb does). */
function storedList(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value.filter((item) => item !== null && item !== undefined);
  if (!isPlainRecord(value)) return null;
  const indexes = Object.keys(value);
  if (indexes.length === 0 || !indexes.every((index) => /^\d+$/.test(index))) return null;
  return indexes.sort((a, b) => Number(a) - Number(b)).map((index) => value[index]);
}

/**
 * True when some key in the value would change when decoded from its RTDB form (an escaped
 * character, the encoded "$schema" or a "__proto__" key, which decoding drops). Such values are
 * rare, and checking keys is far cheaper than decoding, which copies every object.
 */
function needsKeyDecode(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    for (const item of value) if (needsKeyDecode(item)) return true;
    return false;
  }
  for (const key of Object.keys(value)) {
    if (key.includes("~") || key === "__schema" || key === "__proto__") return true;
    if (needsKeyDecode((value as Record<string, unknown>)[key])) return true;
  }
  return false;
}

function readStoredPlan(rawValue: unknown): StoredPlan {
  const raw = isPlainRecord(rawValue) ? rawValue : {};
  const rawTasks = storedList(raw.tasks);
  // Everything but the tasks is small: decode it in one go (this also restores notes, people, ...).
  const rest: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (key !== "tasks" && key !== "__proto__") rest[key] = raw[key];
  }
  rest.tasks = rawTasks ? [] : raw.tasks;
  const plan = decodePlanFromRtdb(rest) as unknown as JanttData;
  const rawTaskOf = new Map<object, unknown>();
  if (rawTasks) {
    // A task whose keys need no decoding is used as read: the mutators never modify a task in
    // place (they copy it), so the decoded and the raw form can be the same object.
    plan.tasks = rawTasks.map((rawTask) => {
      const task = (needsKeyDecode(rawTask) ? decodePlanFromRtdb([rawTask])[0] : rawTask) as Task;
      if (task && typeof task === "object") rawTaskOf.set(task, rawTask);
      return task;
    });
  }
  return { raw, plan, rawTaskOf };
}

/**
 * Sanitizes what the mutator changed or added (new or edited tasks, replaced top-level values),
 * which is where untrusted input enters, and keeps untouched stored parts as they are.
 */
function sanitizeChanges(stored: StoredPlan, next: JanttData): JanttData {
  const nextRecord = next as unknown as Record<string, unknown>;
  const storedRecord = stored.plan as unknown as Record<string, unknown>;
  const tasks = Array.isArray(next.tasks) ? next.tasks : null;
  const changedTaskIndexes: number[] = [];
  tasks?.forEach((task, i) => {
    if (!(task && typeof task === "object" && stored.rawTaskOf.has(task))) changedTaskIndexes.push(i);
  });

  // Only an object read from storage and handed back untouched counts as unchanged; scalars are
  // always re-sanitized (cheap), so a stored root identity key such as "uid" is still dropped.
  const isStoredObject = (key: string, value: unknown) =>
    typeof value === "object" && value !== null && value === storedRecord[key];
  const partial: Record<string, unknown> = {};
  for (const key of Object.keys(nextRecord)) {
    if (key === "__proto__" || (key === "tasks" && tasks)) continue;
    const value = nextRecord[key];
    if (value !== undefined && !isStoredObject(key, value)) partial[key] = value;
  }
  if (tasks) partial.tasks = changedTaskIndexes.map((i) => tasks[i]);
  const clean = sanitizePlanForJson(partial as unknown as JanttData) as unknown as Record<string, unknown>;

  const out: Record<string, unknown> = {};
  for (const key of Object.keys(nextRecord)) {
    if (key === "__proto__" || (key === "tasks" && tasks)) continue;
    const value = nextRecord[key];
    if (value === undefined) continue;
    if (isStoredObject(key, value)) out[key] = value;
    else if (Object.hasOwn(clean, key)) out[key] = clean[key];
  }
  if (tasks) {
    const cleanTasks = clean.tasks as unknown[];
    const merged: unknown[] = tasks.slice();
    changedTaskIndexes.forEach((taskIndex, j) => {
      merged[taskIndex] = cleanTasks[j];
    });
    out.tasks = merged;
  }
  return out as unknown as JanttData;
}

/** The RTDB form of the next plan: unchanged tasks and top-level values are re-sent as read. */
/** A plan the Coldimail engine owns (meta.engineOwned: true); its room's meta.engineOwned is set from it. */
function isEngineOwnedPlan(plan: JanttData): boolean {
  return (plan.meta as Record<string, unknown> | undefined)?.engineOwned === true;
}

function encodeForSave(stored: StoredPlan, next: JanttData): Record<string, unknown> {
  const storedRecord = stored.plan as unknown as Record<string, unknown>;
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next as unknown as Record<string, unknown>)) {
    if (value === undefined || key === "__proto__") continue;
    if (key === "tasks" && Array.isArray(value)) {
      body.tasks = value.map((task) => {
        const raw = task && typeof task === "object" ? stored.rawTaskOf.get(task) : undefined;
        return raw !== undefined ? raw : encodePlanForRtdb(task);
      });
      continue;
    }
    const rawKey = encodeRtdbKey(key);
    const unchanged = typeof value === "object" && value !== null && value === storedRecord[key];
    body[rawKey] = unchanged && Object.hasOwn(stored.raw, rawKey) ? stored.raw[rawKey] : encodePlanForRtdb(value);
  }
  return body;
}

/**
 * Cascade resolution returns a fresh copy of every task. A copy whose dates did not move is
 * content-equal to its input (only start/end are rewritten), so the input object is kept: the
 * save then sees the task as untouched and re-sends it as read.
 */
function keepUnmovedTasks(before: Task[], after: Task[]): Task[] {
  return after.map((task, i) => {
    const original = before[i];
    return original && task && original.id === task.id && original.start === task.start && original.end === task.end
      ? original
      : task;
  });
}

function liveNoteCountOf(plan: JanttData): number {
  return Array.isArray(plan.notes) ? plan.notes.filter((n) => n && !n._deleted).length : 0;
}

// ─── Engine-owned rooms: a revision lock, then one row-sized write ───────────────────────────────

/** JSON text with object keys sorted, so two values compare by content, whatever their key order. */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item === undefined ? null : item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

function sameJson(a: unknown, b: unknown): boolean {
  return a === b || stableJson(a) === stableJson(b);
}

/** An own property, never one inherited (a key such as "constructor" read from a plain object). */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** A plain array with no hole: then index i of the stored list is key i in the database. */
function isDenseList(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.every((item) => item !== null && item !== undefined);
}

/**
 * Adds to `out` the paths under `path` whose value differs between `before` and `after` (null for a
 * removed value), going `depth` levels into objects on both sides; deeper, a differing value is
 * written whole. Paths never overlap (a path and one of its children), as a multi-path PATCH needs.
 */
function diffInto(path: string, before: unknown, after: unknown, depth: number, out: Record<string, unknown>): void {
  if (before === after) return;
  if (depth > 0 && isPlainRecord(before) && isPlainRecord(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (key === "__proto__") continue;
      diffInto(`${path}/${key}`, own(before, key), own(after, key), depth - 1, out);
    }
    return;
  }
  if (!sameJson(before, after)) out[path] = after === undefined ? null : after;
}

/**
 * The multi-path update that turns the stored data `before` into `after` (both in their database
 * form): each changed task at its index (and null for indexes past the new end), each changed leaf
 * of the plan's meta down to its maps' entries (the stale-copy stamps and tombstones), and any other
 * changed top-level value whole. The stored shape stays the same array of tasks. When the stored
 * tasks are not a plain list (a sparse array) or the new list has a hole, the list is written whole.
 */
function storedDataUpdates(prefix: string, before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === "__proto__") continue;
    const was = own(before, key);
    const now = own(after, key);
    if (key === "tasks" && isDenseList(was) && isDenseList(now)) {
      for (let i = 0; i < now.length; i++) {
        if (i >= was.length || (now[i] !== was[i] && !sameJson(was[i], now[i]))) out[`${prefix}/tasks/${i}`] = now[i];
      }
      for (let i = now.length; i < was.length; i++) out[`${prefix}/tasks/${i}`] = null;
    } else if (key === "meta") {
      diffInto(`${prefix}/meta`, was, now, 2, out);
    } else {
      diffInto(`${prefix}/${key}`, was, now, 0, out);
    }
  }
  return out;
}

/** Owner room pointers this process has seen exist ("<room>/<owner>"), so a write does not read them again. */
const knownOwnerPointers = new Set<string>();
const MAX_KNOWN_OWNER_POINTERS = 10_000;

function noteOwnerPointer(roomId: string, ownerUid: string): void {
  if (knownOwnerPointers.size >= MAX_KNOWN_OWNER_POINTERS) knownOwnerPointers.clear();
  knownOwnerPointers.add(`${roomId}/${ownerUid}`);
}

async function ownerPointerExists(rtdb: RtdbClient, roomId: string, ownerUid: string): Promise<boolean> {
  if (knownOwnerPointers.has(`${roomId}/${ownerUid}`)) return true;
  const pointer = await rtdb.get<UserRoomPointer>(`user_rooms/${ownerUid}/owned/${roomId}`);
  if (!pointer) return false;
  noteOwnerPointer(roomId, ownerUid);
  return true;
}

/**
 * The write of an engine-owned room, sized to the change (the database rules let only the server write
 * such a room, and the API lets only the engine's keys ask for it):
 * 1. The lock: rooms/{id}/meta/revision goes from `revision` to revision + 1 by a conditional PUT whose
 *    If-Match is the ETag of that number (computed; a 412 that still shows the same number carries the
 *    database's own ETag, which is tried once). Its answer is the number, never the plan. Any other 412
 *    means another writer moved the lock: false, and the caller starts again from a fresh read.
 * 2. One silent multi-path PATCH, applied by the database whole or not at all: only the changed parts
 *    of the data (storedDataUpdates), the room meta stamps, and the owner's room pointer.
 *
 * A crash between 1 and 2 leaves the room exactly as it was, with the revision one higher: nothing is
 * half written and every stamp still describes the data. The writer got no answer, so its next pass
 * writes again; its old revision answers 409 REVISION_MISMATCH, and its manifest check reads the rows as
 * stored. This process replaces the data it keeps only after the PATCH succeeded, under the ETag that
 * value will have, and every read revalidates it with the database: a row write that landed late, or a
 * write by anyone else, shows in the next read and the next manifest, never hidden by this process.
 */
async function commitEngineRoomWrite(
  rtdb: RtdbClient,
  input: {
    roomId: string;
    revision: number;
    ownerUid: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    stamps: Record<string, unknown>;
    /**
     * A takeover of a lock whose rows never came: those rows may land at any time, also between the
     * read of the data and this write, so the whole data is written (what is answered is then stored).
     */
    whole?: boolean;
  }
): Promise<boolean> {
  const { roomId, revision } = input;
  const pointerExists = isSafeRtdbKey(input.ownerUid) && (await ownerPointerExists(rtdb, roomId, input.ownerUid));
  // Everything the PATCH carries is ready before the lock, so it leaves as soon as the lock is held.
  const updates = input.whole
    ? { [`rooms/${roomId}/data`]: input.after }
    : storedDataUpdates(`rooms/${roomId}/data`, input.before, input.after);
  for (const [key, value] of Object.entries(input.stamps)) updates[`rooms/${roomId}/meta/${key}`] = value;
  if (pointerExists) {
    const pointer = `user_rooms/${input.ownerUid}/owned/${roomId}`;
    updates[`${pointer}/updatedAt`] = input.stamps.updatedAt;
    updates[`${pointer}/taskCount`] = input.stamps.taskCount;
    updates[`${pointer}/noteCount`] = input.stamps.noteCount;
    if (input.stamps.title !== undefined) updates[`${pointer}/title`] = input.stamps.title;
  }

  // The commit marker: written with the rows, atomically, so the room shows whether they landed.
  updates[`rooms/${roomId}/meta/dataRevision`] = revision + 1;

  if (!(await takeRevisionLock(rtdb, roomId, revision))) return false;
  try {
    // Shorter than the lease, so a write that stalls is given up before anyone may take its lock over.
    await rtdb.patch("", updates, { timeoutMs: ROW_WRITE_TIMEOUT_MS });
  } catch (err) {
    // Only a write the database refused (4xx) or never got can no longer land: then the next writer here
    // need not wait for it. A 5xx, a reset connection or a timeout may still land: the lease applies.
    if (requestCannotLand(err)) rtdb.lockState?.().failed.add(`${roomId}@${revision + 1}`);
    throw err;
  }
  rtdb.remember?.(`rooms/${roomId}/data`, input.after);
  return true;
}

/**
 * Moves rooms/{id}/meta/revision from `revision` to revision + 1, conditionally (step 1 of
 * commitEngineRoomWrite): false when another writer moved it first.
 */
async function takeRevisionLock(rtdb: RtdbClient, roomId: string, revision: number): Promise<boolean> {
  let ifMatch = rtdbEtagOf(revision);
  for (let tries = 0; tries < 2; tries++) {
    const lock = await rtdb.put(`rooms/${roomId}/meta/revision`, revision + 1, ifMatch, { timeoutMs: LOCK_TIMEOUT_MS });
    if (lock.ok) return true;
    if (
      lock.status === 412 &&
      lock.current?.value === revision &&
      typeof lock.current.etag === "string" &&
      lock.current.etag !== ifMatch
    ) {
      ifMatch = lock.current.etag; // same number, the database names its ETag another way
      noteEtagFormMiss();
    } else {
      return false;
    }
  }
  return false;
}

/** A lock request that got no answer in this long is given up: its rows are never sent. */
const LOCK_TIMEOUT_MS = 5_000;
/** A row write that got no answer in this long is given up (and may still land: see the lease). */
const ROW_WRITE_TIMEOUT_MS = 10_000;
/** Reads of an engine room's meta and data while its write queue is held. */
const ENGINE_READ_TIMEOUT_MS = 15_000;
/**
 * A lock held this long with no rows committed is taken over. The time runs from when this isolate
 * first found the lock so, which is after it was taken; the lock's writer sends its rows within
 * LOCK_TIMEOUT_MS of taking it and gives them up ROW_WRITE_TIMEOUT_MS later, so rows can land after a
 * takeover only if the network held them for more than the rest of the lease (15 s).
 */
const ENGINE_LOCK_LEASE_MS = 30_000;

let leaseClock: () => number = () => Date.now();
/**
 * The clock the lease is read on: when a torn room is seen, not when its request began (a request that
 * waited in the room's queue began long before). The handler sets its own (tests set a fake one).
 */
export function setEngineLeaseClock(clock: () => number): void {
  leaseClock = clock;
}
/** While a room's lock is held with no rows committed, how often and how long a writer looks again. */
const TORN_POLLS = 3;
const TORN_POLL_MS = 200;

let etagFormMisses = 0;
/** Counted and logged, so a database whose ETags differ from the computed ones does not cost silently. */
function noteEtagFormMiss(): void {
  etagFormMisses++;
  if (etagFormMisses === 1 || etagFormMisses % 100 === 0) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "rtdb_etag_form_differs",
        misses: etagFormMisses,
        message: "The database's ETag for a revision is not the computed one: every engine-room write takes two lock requests and reads after it download the room."
      })
    );
  }
}

function rowsCommitted(meta: Omit<RoomMetadata, "secretKey">): boolean {
  return meta.dataRevision === meta.revision;
}

/**
 * The room's meta once no row write is pending under its lock. While the lock is ahead of the rows
 * (revision > dataRevision: a row write in flight, here or on another server, or one that died), look
 * again a few times; then answer 503 ROOM_WRITE_PENDING (the engine waits and sends again), unless this
 * isolate saw that write fail, or has seen the lock held without rows for longer than the lease: then
 * the caller takes the lock over (its rows are written on the data as stored, and commit the next
 * revision).
 */
async function settledEngineMeta(
  rtdb: RtdbClient,
  roomId: string,
  first: Omit<RoomMetadata, "secretKey">
): Promise<Omit<RoomMetadata, "secretKey">> {
  let meta = first;
  for (let poll = 0; poll < TORN_POLLS && !rowsCommitted(meta); poll++) {
    await sleepMs(TORN_POLL_MS);
    const latest = await rtdb.get<RoomMetadata>(`rooms/${roomId}/meta`, { timeoutMs: ENGINE_READ_TIMEOUT_MS });
    if (!latest) throw new HttpError(404, "ROOM_NOT_FOUND", `Cloud plan '${roomId}' was not found.`);
    meta = stripLegacySecret(latest);
  }
  if (rowsCommitted(meta)) return meta;
  const key = `${roomId}@${meta.revision}`;
  const state = rtdb.lockState?.();
  if (state?.failed.has(key)) return meta;
  const now = leaseClock();
  const since = state?.tornSince.get(key);
  if (state && since === undefined) state.tornSince.set(key, now);
  if (since === undefined || now - since < ENGINE_LOCK_LEASE_MS) {
    throw new HttpError(
      503,
      "ROOM_WRITE_PENDING",
      `Cloud plan '${roomId}' has a write in progress (revision ${meta.revision}). Nothing was saved; send it again shortly.`
    );
  }
  return meta;
}

async function mutatePlanWithCas<TResult>(
  caller: Caller,
  rawRoomId: string,
  rtdb: RtdbClient,
  mutator: (ctx: {
    remote: JanttData;
    meta: Omit<RoomMetadata, "secretKey">;
    role: RoomMemberRole;
    mention: string;
    now: string;
  }) => CasMutationOutcome<TResult>,
  nowMs: number = Date.now(),
  casOptions: { strict?: boolean; checkPlanSyntaxWarnings?: boolean; withManifest?: boolean } = {}
): Promise<{
  revision: number;
  meta: Omit<RoomMetadata, "secretKey">;
  plan: JanttData;
  savedHash: string;
  manifest: PlanManifest | null;
  result: TResult;
}> {
  const uid = uidOf(caller);
  const roomId = assertRoomId(rawRoomId);
  const [{ meta, role }, user] = await Promise.all([
    loadAuthorizedRoomMeta(uid, roomId, rtdb, true, caller),
    resolveUserHandle(uid, rtdb)
  ]);
  const mention = `@${user.username}`;
  const now = new Date(nowMs).toISOString();

  const dataPath = `rooms/${roomId}/data`;
  // A room the engine owns is written by rows under a revision lock (commitEngineRoomWrite). Its row
  // write is not conditional on the data, so its basis is always revalidated by the database first
  // (If-None-Match: 304 and no body when this process holds the room as stored). Every other room keeps
  // the whole-room compare-and-set below.
  // Known cut: engineRoom is decided once, from the first read. A request that read a plain room just
  // before its first engine write marks it engineOwned stays on the whole-room path for all its
  // attempts, and that path takes no queue or lock, so its PUT could land between another request's
  // lock and rows. It needs two engine requests on one room during that room's one conversion.
  const engineRoom = meta.engineOwned === true;
  // The room as this process last saw it, with its ETag: written against with If-Match, so a stale
  // copy costs a 412 (which carries the current value), never a lost update. No read before the write.
  let basis: RtdbEtagResult<Record<string, unknown>> | null = engineRoom
    ? null
    : (rtdb.cached?.<Record<string, unknown>>(dataPath) ?? null);

  // Writes of one engine-owned room go one at a time in this isolate: a write never reads rows that
  // another write here is still sending. One that waited reads the meta again.
  const attempts = async (waited: boolean) => {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
      if (attempt > 0) {
        await sleepMs(15 + Math.floor(Math.random() * 45));
      }
      const known = basis;
      basis = null;
      let rawRemote: Record<string, unknown> | null;
      let etag: string | null;
      let currentMeta: Omit<RoomMetadata, "secretKey">;
      if (engineRoom) {
        // The meta first, then the data. The lock is taken on the revision read here, and only once that
        // revision's rows are committed (settledEngineMeta): then the data read after it holds at least
        // those rows, and any later writer must move the lock first, which makes this write's lock fail.
        const latestMeta =
          attempt === 0 && !waited
            ? meta
            : await rtdb.get<RoomMetadata>(`rooms/${roomId}/meta`, { timeoutMs: ENGINE_READ_TIMEOUT_MS });
        if (!latestMeta) throw new HttpError(404, "ROOM_NOT_FOUND", `Cloud plan '${roomId}' was not found.`);
        currentMeta = stripLegacySecret(latestMeta);
        if (typeof currentMeta.dataRevision === "number") {
          currentMeta = await settledEngineMeta(rtdb, roomId, currentMeta);
        }
        ({ value: rawRemote, etag } = await rtdb.getWithEtag<Record<string, unknown>>(dataPath, {
          timeoutMs: ENGINE_READ_TIMEOUT_MS
        }));
      } else {
        const [read, latestMeta] = await Promise.all([
          known ? Promise.resolve(known) : rtdb.getWithEtag<Record<string, unknown>>(dataPath),
          attempt === 0 ? Promise.resolve(meta) : rtdb.get<RoomMetadata>(`rooms/${roomId}/meta`)
        ]);
        ({ value: rawRemote, etag } = read);
        currentMeta = latestMeta ? stripLegacySecret(latestMeta) : meta;
      }
      // The stored plan is not deep-copied or re-sanitized: it was sanitized when written, and
      // anything the mutator changes is sanitized below before it is validated and saved.
      const stored = readStoredPlan(rawRemote);

      const outcome = mutator({ remote: stored.plan, meta: currentMeta, role, mention, now });
      const sanitizedNext = sanitizeChanges(stored, recordApiChanges(stored.plan, outcome.nextPlan, now, mention));
      // A plan carrying meta.engineOwned makes its room the engine's: only the engine's key may do that.
      if (!engineRoom && isEngineOwnedPlan(sanitizedNext)) assertEngineWriter(caller, roomId, true);
      const liveCount = liveTasksOf(sanitizedNext).length;
      if (liveCount > MAX_PLAN_TASKS) {
        throw new HttpError(
          400,
          "PLAN_VALIDATION_FAILED",
          `Plan has ${liveCount} live tasks, exceeding the maximum of ${MAX_PLAN_TASKS} tasks per cloud plan.`
        );
      }
      if (!outcome.validated) {
        const validation = validate(sanitizedNext);
        const extraBlockers =
          casOptions.strict || casOptions.checkPlanSyntaxWarnings
            ? blockingWarningsOf(validation.warnings, Boolean(casOptions.strict))
            : [];
        const allErrors = [...validation.errors, ...extraBlockers];
        if (allErrors.length > 0) {
          throw new HttpError(
            400,
            "PLAN_VALIDATION_FAILED",
            `Plan update is invalid: ${formatValidationErrors(allErrors)}`,
            allErrors
          );
        }
      }

      const encoded = encodeForSave(stored, sanitizedNext);
      // Everything the meta needs is computed before the data write: a request killed on its CPU
      // limit then saves nothing, instead of leaving new data under the old revision and contentHash.
      const nextContentHash = calculatePlanHash(sanitizedNext);
      // The fingerprints of what is saved, from the value written: a writer checks its write by them.
      const manifest = casOptions.withManifest ? await planManifest(sanitizedNext) : null;
      const savedHash = manifest ? manifest.savedHash : await canonicalPlanHash(sanitizedNext);
      const liveNoteCount = liveNoteCountOf(sanitizedNext);

      // Rows under the lock once the room carries the commit marker; a room the engine owned before the
      // marker existed takes the whole-room write once, which sets it.
      if (engineRoom && typeof currentMeta.revision === "number" && typeof currentMeta.dataRevision === "number") {
        const title = outcome.nextTitle ? clip(outcome.nextTitle.trim(), MAX_TITLE_LENGTH) : currentMeta.title;
        const stamps: Record<string, unknown> = {
          updatedAt: now,
          contentHash: nextContentHash,
          taskCount: liveCount,
          noteCount: liveNoteCount,
          ...(title !== currentMeta.title ? { title } : {})
        };
        const written = await commitEngineRoomWrite(rtdb, {
          roomId,
          revision: currentMeta.revision,
          ownerUid: currentMeta.ownerUid,
          before: stored.raw,
          after: encoded,
          stamps,
          whole: !rowsCommitted(currentMeta)
        });
        if (!written) continue; // another writer took the revision: start again from a fresh read
        const updatedMeta: Omit<RoomMetadata, "secretKey"> = {
          ...currentMeta,
          title,
          revision: currentMeta.revision + 1,
          contentHash: nextContentHash,
          updatedAt: now,
          taskCount: liveCount,
          noteCount: liveNoteCount,
          engineOwned: true
        };
        return {
          revision: updatedMeta.revision,
          meta: updatedMeta,
          plan: stripDeletedItems(sanitizedNext),
          savedHash,
          manifest,
          result: outcome.result
        };
      }

      const putResult = await rtdb.put(dataPath, encoded, etag);
      if (!putResult.ok && putResult.status === 412) {
        // The refusal carries the current value and ETag: the next attempt starts from it, no read.
        basis = (putResult.current as RtdbEtagResult<Record<string, unknown>> | undefined) ?? null;
        continue;
      }

      const engineOwned = isEngineOwnedPlan(sanitizedNext);
      let committedMeta: Omit<RoomMetadata, "secretKey"> | null = null;
      for (let metaAttempt = 0; metaAttempt < MAX_META_CAS_RETRIES; metaAttempt++) {
        // A retry only re-reads the meta: the hash and counts describe the data this request just
        // wrote, so no plan is decoded or hashed after the data write.
        const { value: rawMeta, etag: metaEtag } = await rtdb.getWithEtag<RoomMetadata>(`rooms/${roomId}/meta`);
        const freshMeta = stripLegacySecret(rawMeta || currentMeta);
        const nextRevision = (typeof freshMeta.revision === "number" ? freshMeta.revision : 1) + 1;
        const nextTitle = outcome.nextTitle ? clip(outcome.nextTitle.trim(), MAX_TITLE_LENGTH) : freshMeta.title;

        const candidateMeta: Omit<RoomMetadata, "secretKey"> = {
          ...freshMeta,
          title: nextTitle,
          revision: nextRevision,
          contentHash: nextContentHash,
          updatedAt: now,
          taskCount: liveCount,
          noteCount: liveNoteCount,
          ...(engineOwned || freshMeta.engineOwned === true ? { engineOwned: true, dataRevision: nextRevision } : {})
        };

        const metaPut = await rtdb.put(`rooms/${roomId}/meta`, candidateMeta, metaEtag);
        if (metaPut.ok) {
          committedMeta = candidateMeta;
          break;
        }
        if (metaPut.status !== 412) break;
      }

      const updatedMeta: Omit<RoomMetadata, "secretKey"> = committedMeta ?? {
        ...currentMeta,
        title: outcome.nextTitle ? clip(outcome.nextTitle.trim(), MAX_TITLE_LENGTH) : currentMeta.title,
        revision: (typeof currentMeta.revision === "number" ? currentMeta.revision : 1) + 1,
        contentHash: nextContentHash,
        updatedAt: now,
        taskCount: liveCount,
        noteCount: liveNoteCount,
        ...(engineOwned || currentMeta.engineOwned === true ? { engineOwned: true } : {})
      };
      const marksRows = engineOwned || currentMeta.engineOwned === true;
      if (!committedMeta) {
        await rtdb.patch(`rooms/${roomId}/meta`, {
          revision: updatedMeta.revision,
          contentHash: updatedMeta.contentHash,
          updatedAt: updatedMeta.updatedAt,
          taskCount: updatedMeta.taskCount,
          noteCount: updatedMeta.noteCount,
          ...(updatedMeta.title !== currentMeta.title ? { title: updatedMeta.title } : {}),
          ...(engineOwned && currentMeta.engineOwned !== true ? { engineOwned: true } : {}),
          ...(marksRows ? { dataRevision: updatedMeta.revision } : {})
        });
      }

      const ownerPointer = await rtdb.get<UserRoomPointer>(`user_rooms/${updatedMeta.ownerUid}/owned/${roomId}`);
      if (ownerPointer) {
        await rtdb.patch(`user_rooms/${updatedMeta.ownerUid}/owned/${roomId}`, {
          title: updatedMeta.title,
          updatedAt: updatedMeta.updatedAt,
          taskCount: updatedMeta.taskCount,
          noteCount: updatedMeta.noteCount
        });
      }

      return {
        revision: updatedMeta.revision,
        meta: updatedMeta,
        plan: stripDeletedItems(sanitizedNext),
        savedHash,
        manifest,
        result: outcome.result
      };
    }

    throw new HttpError(409, "CONCURRENT_EDIT_CONFLICT", "Cloud plan was modified concurrently. Please retry.");
  };
  return engineRoom && rtdb.exclusive ? rtdb.exclusive(`room:${roomId}`, attempts) : attempts(false);
}

const MAX_LISTED_TASK_IDS = 10;
const MAX_REPORTED_TASK_IDS = 200;

/**
 * Ids of the stored plan's live tasks that a replacement drops without marking them deleted: the
 * replacement has no task with that id (live or `_deleted`) and no `meta.tombstones` entry for it.
 */
function droppedLiveTaskIds(remote: JanttData, incoming: JanttData): string[] {
  const present = new Set<string>();
  for (const task of Array.isArray(incoming.tasks) ? incoming.tasks : []) {
    if (task && typeof task === "object" && typeof task.id === "string") present.add(task.id);
  }
  const tombstones: unknown = incoming.meta && typeof incoming.meta === "object" ? incoming.meta.tombstones : undefined;
  const marked = isPlainRecord(tombstones) ? tombstones : {};
  return liveTasksOf(remote)
    .map((task) => task.id)
    .filter((id) => typeof id === "string" && !present.has(id) && !Object.hasOwn(marked, id));
}

function taskRemovalRefusal(dropped: string[]): HttpError {
  const listed = dropped.slice(0, MAX_LISTED_TASK_IDS).map((id) => `'${id}'`).join(", ");
  const more = dropped.length > MAX_LISTED_TASK_IDS ? ` and ${dropped.length - MAX_LISTED_TASK_IDS} more` : "";
  return new HttpError(
    409,
    "TASK_REMOVAL_BLOCKED",
    `Replacing the plan would remove ${dropped.length} live task(s) that the new plan neither contains nor marks deleted: ${listed}${more}. ` +
      "Nothing was saved. If your copy is older than the cloud plan, fetch the plan again and apply your change to that copy. " +
      "To remove these tasks on purpose, delete them with jantt_cloud_delete_task (DELETE /v1/plans/{roomId}/tasks/{taskId}), " +
      "or send the replacement again with allowTaskRemoval: true.",
    { droppedTaskIds: dropped.slice(0, MAX_REPORTED_TASK_IDS), droppedTaskCount: dropped.length }
  );
}

export async function replaceAccountPlan(
  caller: Caller,
  rawRoomId: string,
  input: {
    plan?: unknown;
    title?: unknown;
    expectedRevision?: unknown;
    strict?: unknown;
    allowTaskRemoval?: unknown;
    manifest?: unknown;
  },
  rtdb: RtdbClient,
  nowMs: number = Date.now()
) {
  if (!input.plan || typeof input.plan !== "object" || Array.isArray(input.plan)) {
    throw new HttpError(400, "INVALID_PLAN", "Body must include a 'plan' Jantt JSON object.");
  }
  const incoming = input.plan as JanttData;

  const committed = await mutatePlanWithCas(
    caller,
    rawRoomId,
    rtdb,
    ({ remote, meta }) => {
      if (typeof input.expectedRevision === "number" && meta.revision !== input.expectedRevision) {
        throw new HttpError(
          409,
          "REVISION_MISMATCH",
          `Expected revision ${input.expectedRevision}, but current cloud revision is ${meta.revision}.`
        );
      }
      // A replacement built from an old copy silently drops every task added since. Removing live
      // tasks therefore takes an explicit opt-out (or delete_task, which leaves a tombstone).
      if (input.allowTaskRemoval !== true) {
        const dropped = droppedLiveTaskIds(remote, incoming);
        if (dropped.length > 0) throw taskRemovalRefusal(dropped);
      }
      const incomingIds = new Set(Array.isArray(incoming.tasks) ? incoming.tasks.map((t) => t?.id).filter(Boolean) : []);
      const preservedTombstones = tombstonesOf(remote).filter((t) => !incomingIds.has(t.id));
      const nextPlan: JanttData = {
        ...incoming,
        tasks: [...(Array.isArray(incoming.tasks) ? incoming.tasks : []), ...preservedTombstones]
      };
      const nextTitle =
        typeof input.title === "string" && input.title.trim()
          ? input.title.trim()
          : incoming.meta?.title?.trim() || undefined;
      return { nextPlan, nextTitle, result: null };
    },
    nowMs,
    { strict: input.strict === true, checkPlanSyntaxWarnings: true, withManifest: input.manifest === true }
  );

  return {
    roomId: assertRoomId(rawRoomId),
    revision: committed.revision,
    meta: committed.meta,
    savedHash: committed.savedHash,
    ...(committed.manifest ? { manifest: committed.manifest } : {}),
    plan: committed.plan
  };
}

const MAX_BATCH_ITEMS = 1000;

/** The room is the board of `key`: data.meta.coldimailBoard equals it, or (no meta key) every category
 * id ends with "-<key>" (a writer's fallback for a server that dropped the meta key). */
function carriesBoardKey(plan: JanttData, key: string): boolean {
  const found = (plan.meta as Record<string, unknown> | undefined)?.coldimailBoard;
  if (typeof found === "string" && found) return found === key;
  const ids = plan.categories && typeof plan.categories === "object" ? Object.keys(plan.categories) : [];
  return ids.length > 0 && ids.every((id) => id.endsWith(`-${key}`));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_BATCH_ITEMS || !value.every((item) => typeof item === "string" && item)) {
    throw new HttpError(400, "INVALID_BODY", `Field '${field}' must be a list of task ids.`);
  }
  return value as string[];
}

/**
 * One atomic, conditional change of a plan by rows (POST /v1/plans/{roomId}/batch; MCP twin
 * jantt_cloud_update_tasks): `upserts` replace a task of the same id whole (a tombstone of that id
 * comes back to life) or add it; `deletes` leave a tombstone for each live id; `order` lists the live
 * ids in the order wanted (live tasks it does not name follow in their order; unknown ids are
 * ignored); `meta` and `categories`, when given, replace the plan's. Nothing is removed that is not
 * named. All of it or none is saved, in one CAS write, refused with 409 REVISION_MISMATCH when
 * `expectedRevision` is not the room's revision. The answer carries the new revision and the manifest
 * of what was saved (each row's fingerprint), not the plan. It goes through the one write path of every
 * API write (mutatePlanWithCas), so it is sanitized, validated and stamped as they are; fingerprints
 * leave out every stamp and sync key (canonical TASK_KEYS only).
 */
export async function batchUpdateAccountPlan(
  caller: Caller,
  rawRoomId: string,
  input: {
    upserts?: unknown;
    deletes?: unknown;
    order?: unknown;
    meta?: unknown;
    categories?: unknown;
    expectedRevision?: unknown;
    expectedKey?: unknown;
    strict?: unknown;
  },
  rtdb: RtdbClient,
  nowMs: number = Date.now()
) {
  if (input.expectedKey !== undefined && (typeof input.expectedKey !== "string" || !input.expectedKey)) {
    throw new HttpError(400, "INVALID_BODY", "Field 'expectedKey' must be a non-empty string.");
  }
  const upserts = input.upserts ?? [];
  if (!Array.isArray(upserts) || upserts.length > MAX_BATCH_ITEMS) {
    throw new HttpError(400, "INVALID_BODY", "Field 'upserts' must be a list of tasks.");
  }
  for (const task of upserts) {
    if (!isPlainObject(task) || typeof task.id !== "string" || !task.id || task._deleted) {
      throw new HttpError(400, "INVALID_TASK", "Every upsert must be a live task object with a string 'id'.");
    }
  }
  const deletes = stringList(input.deletes, "deletes") ?? [];
  const order = stringList(input.order, "order");
  if (input.meta !== undefined && !isPlainObject(input.meta)) {
    throw new HttpError(400, "INVALID_BODY", "Field 'meta' must be an object.");
  }
  if (input.categories !== undefined && !isPlainObject(input.categories)) {
    throw new HttpError(400, "INVALID_BODY", "Field 'categories' must be an object.");
  }
  if (input.expectedRevision !== undefined && typeof input.expectedRevision !== "number") {
    throw new HttpError(400, "INVALID_BODY", "Field 'expectedRevision' must be a number.");
  }
  const upsertIds = new Set((upserts as Task[]).map((task) => task.id));
  if (upsertIds.size !== upserts.length || deletes.some((id) => upsertIds.has(id))) {
    throw new HttpError(400, "INVALID_BODY", "A task id may appear once, in 'upserts' or in 'deletes'.");
  }

  const committed = await mutatePlanWithCas(
    caller,
    rawRoomId,
    rtdb,
    ({ remote, meta, now, mention }) => {
      if (typeof input.expectedRevision === "number" && meta.revision !== input.expectedRevision) {
        throw new HttpError(
          409,
          "REVISION_MISMATCH",
          `Expected revision ${input.expectedRevision}, but current cloud revision is ${meta.revision}.`
        );
      }
      if (typeof input.expectedKey === "string" && !carriesBoardKey(remote, input.expectedKey)) {
        throw new HttpError(409, "BOARD_KEY_MISMATCH", "This room does not carry the expected board key. Nothing was saved.");
      }
      const tasks: Task[] = Array.isArray(remote.tasks) ? [...remote.tasks] : [];
      const at = new Map<string, number>();
      tasks.forEach((task, index) => {
        if (task && typeof task.id === "string" && !at.has(task.id)) at.set(task.id, index);
      });
      for (const task of upserts as Task[]) {
        const index = at.get(task.id);
        if (index === undefined) {
          at.set(task.id, tasks.length);
          tasks.push({ ...task });
        } else {
          tasks[index] = { ...task };
        }
      }
      for (const id of deletes) {
        const index = at.get(id);
        if (index !== undefined && tasks[index] && !tasks[index]._deleted) {
          // the same tombstone as DELETE /v1/plans/{roomId}/tasks/{taskId} leaves
          tasks[index] = { ...tasks[index], _deleted: true, updatedAt: now, updatedBy: mention };
        }
      }
      let nextTasks = tasks;
      if (order) {
        const rank = new Map(order.map((id, index) => [id, index] as const));
        const named = tasks.filter((task) => task && !task._deleted && rank.has(task.id));
        named.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
        const others = tasks.filter((task) => !(task && !task._deleted && rank.has(task.id)));
        nextTasks = [...named, ...others];
      }
      const nextPlan: JanttData = {
        ...remote,
        ...(input.meta !== undefined ? { meta: input.meta as JanttData["meta"] } : {}),
        ...(input.categories !== undefined ? { categories: input.categories as JanttData["categories"] } : {}),
        tasks: nextTasks
      };
      const metaTitle = isPlainObject(input.meta) && typeof input.meta.title === "string" ? input.meta.title.trim() : "";
      return { nextPlan, nextTitle: metaTitle || undefined, result: null };
    },
    nowMs,
    { strict: input.strict === true, checkPlanSyntaxWarnings: true, withManifest: true }
  );

  return {
    roomId: assertRoomId(rawRoomId),
    revision: committed.revision,
    savedHash: committed.savedHash,
    manifest: committed.manifest
  };
}

/**
 * The room's manifest (GET /v1/plans/{roomId}/manifest): revision, the plan's canonical hash, the meta,
 * the categories' fingerprint and each live row's fingerprint in order; a few KB, never the plan. The
 * data is revalidated with If-None-Match when this process holds the room, so an unchanged room costs
 * no download from the database.
 */
export async function getPlanManifest(uid: string, rawRoomId: string, rtdb: RtdbClient) {
  const roomId = assertRoomId(rawRoomId);
  const { meta } = await loadAuthorizedRoomMeta(uid, roomId, rtdb, false);
  const { value: rawData } = await rtdb.getWithEtag<JanttData>(`rooms/${roomId}/data`);
  const decoded: JanttData = rawData ? sanitizePlanForJson(decodePlanFromRtdb(rawData)) : { tasks: [] };
  return { roomId, revision: meta.revision, manifest: await planManifest(decoded) };
}

export async function patchAccountPlan(
  caller: Caller,
  rawRoomId: string,
  patch: Record<string, unknown>,
  rtdb: RtdbClient,
  nowMs: number = Date.now()
) {
  const committed = await mutatePlanWithCas(
    caller,
    rawRoomId,
    rtdb,
    ({ remote }) => {
      const nextPlan: JanttData = { ...remote };
      let nextTitle: string | undefined;

      if (typeof patch.title === "string" && patch.title.trim()) {
        nextTitle = patch.title.trim();
        nextPlan.meta = { ...(nextPlan.meta || {}), title: clip(nextTitle, MAX_TITLE_LENGTH) };
      }
      if (patch.meta && typeof patch.meta === "object" && !Array.isArray(patch.meta)) {
        nextPlan.meta = { ...(nextPlan.meta || {}), ...(patch.meta as Record<string, unknown>) };
        if (typeof nextPlan.meta.title === "string" && nextPlan.meta.title.trim() && !nextTitle) {
          nextTitle = nextPlan.meta.title.trim();
        }
      }
      if (patch.categories && typeof patch.categories === "object" && !Array.isArray(patch.categories)) {
        nextPlan.categories = patch.categories as JanttData["categories"];
      }
      if (Array.isArray(patch.people)) {
        nextPlan.people = patch.people as JanttData["people"];
      }
      if (Array.isArray(patch.teams)) {
        nextPlan.teams = patch.teams as JanttData["teams"];
      }
      if (Array.isArray(patch.notes)) {
        nextPlan.notes = patch.notes as JanttData["notes"];
      }
      if (patch.calendars && typeof patch.calendars === "object" && !Array.isArray(patch.calendars)) {
        nextPlan.calendars = patch.calendars as JanttData["calendars"];
      }
      return { nextPlan, nextTitle, result: null };
    },
    nowMs,
    { strict: patch.strict === true, checkPlanSyntaxWarnings: true }
  );

  return {
    roomId: assertRoomId(rawRoomId),
    revision: committed.revision,
    meta: committed.meta,
    savedHash: committed.savedHash,
    // The tasks were re-sent as stored, not copied through the sanitizer, so the response is.
    plan: sanitizePlanForJson(committed.plan)
  };
}

export async function deleteAccountPlan(caller: Caller, rawRoomId: string, rtdb: RtdbClient) {
  const uid = uidOf(caller);
  const roomId = assertRoomId(rawRoomId);
  const [meta, members, teams] = await Promise.all([
    rtdb.get<RoomMetadata>(`rooms/${roomId}/meta`),
    rtdb.get<Record<string, RoomMember>>(`rooms/${roomId}/members`),
    rtdb.get<Record<string, RoomTeam>>(`rooms/${roomId}/teams`)
  ]);

  if (!meta) {
    throw new HttpError(404, "ROOM_NOT_FOUND", `Cloud plan '${roomId}' was not found.`);
  }
  if (meta.ownerUid !== uid) {
    throw new HttpError(403, "OWNER_REQUIRED", "Only the room owner can delete this cloud plan.");
  }
  assertEngineWriter(caller, roomId, meta.engineOwned === true);
  knownOwnerPointers.delete(`${roomId}/${uid}`);

  const updates: Record<string, null> = {
    [`rooms/${roomId}`]: null,
    [`user_rooms/${uid}/owned/${roomId}`]: null,
    [`user_rooms/${uid}/shared/${roomId}`]: null
  };

  const memberUids = new Set(Object.keys(members || {}));
  for (const team of Object.values(teams || {})) {
    for (const memberUid of Array.isArray(team?.memberUids) ? team.memberUids : []) {
      memberUids.add(memberUid);
    }
  }
  for (const memberUid of memberUids) {
    if (memberUid !== uid && isSafeRtdbKey(memberUid)) {
      updates[`user_rooms/${memberUid}/shared/${roomId}`] = null;
    }
  }

  // An engine room is deleted in its write queue, so no write of this isolate puts parts of it back.
  // The queue wait is bounded, so the delete also waits out rows in flight under the lock (as a write
  // does) and then takes the lock itself: a write that has not locked yet then fails its lock.
  if (meta.engineOwned === true && rtdb.exclusive) {
    await rtdb.exclusive(`room:${roomId}`, async () => {
      const latest = await rtdb.get<RoomMetadata>(`rooms/${roomId}/meta`, { timeoutMs: ENGINE_READ_TIMEOUT_MS });
      if (!latest) throw new HttpError(404, "ROOM_NOT_FOUND", `Cloud plan '${roomId}' was not found.`);
      if (typeof latest.dataRevision === "number" && typeof latest.revision === "number") {
        const settled = await settledEngineMeta(rtdb, roomId, stripLegacySecret(latest));
        if (!(await takeRevisionLock(rtdb, roomId, settled.revision))) {
          throw new HttpError(409, "CONCURRENT_EDIT_CONFLICT", "Cloud plan was modified concurrently. Please retry.");
        }
      }
      await rtdb.patch("", updates);
    });
  } else await rtdb.patch("", updates);
  return { deleted: true, roomId };
}

export async function listPlanTasks(
  uid: string,
  rawRoomId: string,
  filters: { category?: string; assignee?: string; status?: string },
  rtdb: RtdbClient
) {
  const { roomId, role, meta, plan } = await getAccountPlan(uid, rawRoomId, rtdb);
  let tasks = liveTasksOf(plan);

  if (filters.category) {
    const target = filters.category.trim().toLowerCase();
    tasks = tasks.filter((t) => String(t.category || "").toLowerCase() === target);
  }
  if (filters.assignee) {
    const target = filters.assignee.trim().toLowerCase().replace(/^@/, "");
    tasks = tasks.filter((t) => String(t.assignee || "").toLowerCase().replace(/^@/, "") === target);
  }
  if (filters.status) {
    const target = filters.status.trim().toLowerCase();
    tasks = tasks.filter((t) => String(t.status || "").toLowerCase() === target);
  }

  return {
    roomId,
    role,
    revision: meta.revision,
    total: tasks.length,
    tasks
  };
}

/**
 * Validates a task change against the whole plan in one validator run. Errors on the changed task,
 * and blocking syntax warnings on it, are refused as INVALID_TASK; an error anywhere else still
 * refuses the save, as a validation of the whole plan would. The validator already reports every
 * dependency cycle, so the separate cycle checks run only when the change touched dependsOn or the
 * validator found a cycle.
 */
function assertTaskChangeValid(
  remote: JanttData,
  activeBefore: Task[],
  candidateActive: Task[],
  taskId: string,
  dependsOnChanged: boolean,
  text: { invalid: string; cycle: string; cycleSuggestion: string }
): void {
  const validation = validate({ ...remote, tasks: candidateActive });
  const errors = [
    ...validation.errors.filter((e) => e.taskId === taskId),
    ...blockingWarningsOf(validation.warnings, false).filter((w) => w.taskId === taskId)
  ];
  const candidateHasCycle =
    validation.errors.some((e) => e.code === "CIRCULAR_DEPENDENCY") ||
    (dependsOnChanged && hasDependencyCycle(candidateActive));
  if (
    candidateHasCycle &&
    !errors.some((e) => e.code === "CIRCULAR_DEPENDENCY") &&
    !hasDependencyCycle(activeBefore)
  ) {
    errors.push({
      path: "task.dependsOn",
      taskId,
      code: "CIRCULAR_DEPENDENCY",
      message: text.cycle,
      suggestion: text.cycleSuggestion
    });
  }
  if (errors.length > 0) {
    throw new HttpError(400, "INVALID_TASK", `${text.invalid}: ${formatValidationErrors(errors)}`, errors);
  }
  if (validation.errors.length > 0) {
    throw new HttpError(
      400,
      "PLAN_VALIDATION_FAILED",
      `Plan update is invalid: ${formatValidationErrors(validation.errors)}`,
      validation.errors
    );
  }
}

/** The saved (sanitized) copy of a task, for the response. */
function savedTask(plan: JanttData, taskId: string, fallback: Task): Task {
  return liveTasksOf(plan).find((t) => t.id === taskId) ?? fallback;
}

export async function addPlanTask(
  caller: Caller,
  rawRoomId: string,
  taskInput: unknown,
  rtdb: RtdbClient,
  options: { resolveCascade?: boolean } = {},
  nowMs: number = Date.now()
) {
  if (!taskInput || typeof taskInput !== "object" || Array.isArray(taskInput)) {
    throw new HttpError(400, "INVALID_TASK", "Task payload must be a JSON object with id, category, start, and end.");
  }
  const rawTask = taskInput as Task;
  if (typeof rawTask.id !== "string" || !rawTask.id.trim()) {
    throw new HttpError(400, "INVALID_TASK", "task.id must be a non-empty string.");
  }

  const cleanTaskId = rawTask.id.trim();

  const committed = await mutatePlanWithCas(
    caller,
    rawRoomId,
    rtdb,
    ({ remote, mention, now }) => {
      const allTasks = Array.isArray(remote.tasks) ? remote.tasks : [];
      const existing = allTasks.find((t) => t && t.id === cleanTaskId);
      if (existing) {
        throw new HttpError(
          409,
          "TASK_ALREADY_EXISTS",
          existing._deleted
            ? `Task id '${cleanTaskId}' belongs to a deleted task tombstone kept for sync. Choose a new unique id.`
            : `Task id '${cleanTaskId}' already exists in this plan. Use PATCH to update it.`
        );
      }

      const {
        resolveCascade: _ignoreResolveCascade,
        _deleted: _ignoreDeleted,
        deletedAt: _ignoreDeletedAt,
        ...cleanTaskInput
      } = rawTask as Task & { resolveCascade?: unknown };

      const rawNewTask: Task = {
        ...cleanTaskInput,
        id: cleanTaskId,
        updatedAt: now,
        updatedBy: mention
      };
      const syncedNew =
        rawNewTask.progress !== undefined
          ? reconcileTaskStatusAndProgress(rawNewTask)
          : rawNewTask.status
            ? syncTaskProgressAndStatus({ status: rawNewTask.status }, rawNewTask)
            : {};
      const newTask: Task =
        Object.keys(syncedNew).length > 0 ? { ...rawNewTask, ...syncedNew } : rawNewTask;

      const activeBefore = liveTasksOf(remote);
      const tombstones = tombstonesOf(remote);
      const candidateActive = [...activeBefore, newTask];
      assertTaskChangeValid(remote, activeBefore, candidateActive, newTask.id, newTask.dependsOn !== undefined, {
        invalid: `Task '${newTask.id}' is invalid`,
        cycle: `Adding task '${newTask.id}' would create a circular dependency.`,
        cycleSuggestion: "Remove the dependsOn link that cycles back to this task."
      });

      const resolvedActive = cascadeEnabled(remote, options.resolveCascade)
        ? keepUnmovedTasks(candidateActive, resolveSchedule(candidateActive, resolveScheduleOptionsOf(remote)))
        : candidateActive;
      const placed = resolvedActive.find((t) => t.id === newTask.id) ?? newTask;

      return {
        nextPlan: { ...remote, tasks: [...resolvedActive, ...tombstones] },
        validated: true,
        result: {
          task: placed,
          adjustedByDependencies: placed.start !== newTask.start || placed.end !== newTask.end,
          movedTaskIds: movedTaskIds(activeBefore, resolvedActive, newTask.id)
        }
      };
    },
    nowMs
  );

  return {
    roomId: assertRoomId(rawRoomId),
    revision: committed.revision,
    ...committed.result,
    task: savedTask(committed.plan, cleanTaskId, committed.result.task)
  };
}

const PATCHABLE_TASK_FIELDS = [
  "label",
  "name",
  "category",
  "start",
  "end",
  "progress",
  "dependsOn",
  "gapDays",
  "minGapDays",
  "assignee",
  "teamId",
  "calendar",
  "calendarId",
  "wbs",
  "phase",
  "status",
  "priority",
  "urgent",
  "milestone",
  "locked",
  "pert",
  "estimatedCost",
  "actualCost",
  "color",
  "notes",
  "description",
  "tags",
  "baseline",
  "fields"
] as const;

export async function updatePlanTask(
  caller: Caller,
  rawRoomId: string,
  taskId: string,
  patch: Record<string, unknown>,
  rtdb: RtdbClient,
  options: { resolveCascade?: boolean } = {},
  nowMs: number = Date.now()
) {
  const cleanId = taskId.trim();
  if (!cleanId) {
    throw new HttpError(400, "INVALID_TASK_ID", "Missing taskId.");
  }

  const committed = await mutatePlanWithCas(
    caller,
    rawRoomId,
    rtdb,
    ({ remote, mention, now }) => {
      const activeBefore = liveTasksOf(remote);
      const tombstones = tombstonesOf(remote);
      const target = activeBefore.find((t) => t.id === cleanId);
      if (!target) {
        throw new HttpError(404, "TASK_NOT_FOUND", `No live task with id '${cleanId}' exists in this plan.`);
      }

      const updatedTask: Record<string, unknown> = { ...target };
      let scheduleChanged = false;
      for (const field of PATCHABLE_TASK_FIELDS) {
        if (field in patch) {
          if (patch[field] === null) {
            delete updatedTask[field];
          } else {
            updatedTask[field] = patch[field];
          }
          if (
            field === "start" ||
            field === "end" ||
            field === "dependsOn" ||
            field === "gapDays" ||
            field === "minGapDays" ||
            field === "calendar" ||
            field === "calendarId"
          ) {
            scheduleChanged = true;
          }
        }
      }
      const hasStatusPatch = "status" in patch && patch.status !== null;
      const hasProgressPatch = "progress" in patch && patch.progress !== null;
      if (hasStatusPatch && hasProgressPatch) {
        Object.assign(updatedTask, reconcileTaskStatusAndProgress(updatedTask as unknown as Task));
      } else if (hasStatusPatch || hasProgressPatch) {
        const statusPatch: Partial<Task> = {};
        if (hasStatusPatch) statusPatch.status = patch.status as string;
        if (hasProgressPatch) statusPatch.progress = patch.progress as number;
        Object.assign(updatedTask, syncTaskProgressAndStatus(statusPatch, target));
      } else if (
        typeof updatedTask.progress === "number" &&
        updatedTask.progress >= 1 &&
        updatedTask.status !== "completed" &&
        updatedTask.status !== "done"
      ) {
        Object.assign(updatedTask, reconcileTaskStatusAndProgress(updatedTask as unknown as Task));
      }
      updatedTask.updatedAt = now;
      updatedTask.updatedBy = mention;

      const candidateActive = activeBefore.map((t) => (t.id === cleanId ? (updatedTask as unknown as Task) : t));
      assertTaskChangeValid(remote, activeBefore, candidateActive, cleanId, "dependsOn" in patch, {
        invalid: `Task update for '${cleanId}' is invalid`,
        cycle: `Updating task '${cleanId}' creates a circular dependency.`,
        cycleSuggestion: "Remove the cyclic dependsOn reference."
      });

      const shouldResolve = scheduleChanged && cascadeEnabled(remote, options.resolveCascade);
      const resolvedActive = shouldResolve
        ? keepUnmovedTasks(candidateActive, resolveSchedule(candidateActive, resolveScheduleOptionsOf(remote)))
        : candidateActive;
      const applied = resolvedActive.find((t) => t.id === cleanId) ?? (updatedTask as unknown as Task);

      return {
        nextPlan: { ...remote, tasks: [...resolvedActive, ...tombstones] },
        validated: true,
        result: {
          task: applied,
          adjustedByDependencies: applied.start !== updatedTask.start || applied.end !== updatedTask.end,
          movedTaskIds: movedTaskIds(activeBefore, resolvedActive, cleanId)
        }
      };
    },
    nowMs
  );

  return {
    roomId: assertRoomId(rawRoomId),
    revision: committed.revision,
    ...committed.result,
    task: savedTask(committed.plan, cleanId, committed.result.task)
  };
}

export async function deletePlanTask(
  caller: Caller,
  rawRoomId: string,
  taskId: string,
  rtdb: RtdbClient,
  options: { cleanupDependencies?: boolean } = {},
  nowMs: number = Date.now()
) {
  const cleanId = taskId.trim();
  if (!cleanId) {
    throw new HttpError(400, "INVALID_TASK_ID", "Missing taskId.");
  }

  const committed = await mutatePlanWithCas(
    caller,
    rawRoomId,
    rtdb,
    ({ remote, mention, now }) => {
      const activeBefore = liveTasksOf(remote);
      const tombstones = tombstonesOf(remote);
      const target = activeBefore.find((t) => t.id === cleanId);
      if (!target) {
        throw new HttpError(404, "TASK_NOT_FOUND", `No live task with id '${cleanId}' exists in this plan.`);
      }

      const cleanupDeps = options.cleanupDependencies !== false;
      const remainingActive = activeBefore
        .filter((t) => t.id !== cleanId)
        .map((t) => {
          if (!cleanupDeps || !t.dependsOn) return t;
          const nextDep = removeDepReference(t.dependsOn, cleanId);
          if (nextDep === t.dependsOn) return t;
          const copy: Task = { ...t, updatedAt: now, updatedBy: mention };
          if (nextDep === undefined) delete copy.dependsOn;
          else copy.dependsOn = nextDep;
          return copy;
        });

      const deletedTombstone: Task = {
        ...target,
        _deleted: true,
        updatedAt: now,
        updatedBy: mention
      };

      return {
        nextPlan: { ...remote, tasks: [...remainingActive, ...tombstones, deletedTombstone] },
        result: { deletedTaskId: cleanId }
      };
    },
    nowMs
  );

  return {
    roomId: assertRoomId(rawRoomId),
    revision: committed.revision,
    deleted: true,
    ...committed.result
  };
}

export async function inspectAccountPlan(
  uid: string,
  rawRoomId: string,
  targetDateArg: unknown,
  rtdb: RtdbClient
) {
  const { roomId, role, meta, plan } = await getAccountPlan(uid, rawRoomId, rtdb);
  const validation = validate(plan);
  const tasks = liveTasksOf(plan);
  const targetDate = targetDateOf(targetDateArg, plan);
  const critical = calculateCriticalPath(tasks, {
    defaultGapDays: gapDaysOf(plan),
    targetDate,
    calendar: plan.meta?.calendar,
    useWorkingDays: plan.meta?.useWorkingDays,
    calendars: plan.calendars,
    people: plan.people
  });

  let startDate: string | null = null;
  const workload = new Map<string, { assignee: string; taskCount: number; totalDays: number }>();
  for (const t of tasks) {
    if (isValidISODate(t.start) && (startDate === null || t.start < startDate)) startDate = t.start;
    const assignee = typeof t.assignee === "string" && t.assignee.trim() ? t.assignee : "Unassigned";
    const entry = workload.get(assignee) ?? { assignee, taskCount: 0, totalDays: 0 };
    entry.taskCount += 1;
    entry.totalDays += Math.max(safeDiffDays(t.start, t.end), 0);
    workload.set(assignee, entry);
  }
  const finishDate = latestEnd(tasks);

  return {
    roomId,
    role,
    revision: meta.revision,
    valid: validation.valid,
    validationErrors: validation.errors,
    summary: {
      title: meta.title || plan.meta?.title || "Untitled Project",
      totalTasks: tasks.length,
      startDate,
      finishDate,
      durationDays: startDate && finishDate ? diffDays(startDate, finishDate) : null,
      criticalPathLength: critical.criticalTaskIds.size,
      criticalTaskIds: Array.from(critical.criticalTaskIds),
      projectEarlyFinish: critical.projectEarlyFinish,
      targetDate: targetDate ?? null,
      projectTotalFloatDays: critical.projectTotalFloat,
      categories: Object.keys(plan.categories || {}),
      workload: Array.from(workload.values()).sort((a, b) => b.taskCount - a.taskCount || b.totalDays - a.totalDays)
    }
  };
}

export async function auditAccountPlan(
  uid: string,
  rawRoomId: string,
  targetDateArg: unknown,
  rtdb: RtdbClient
) {
  const { roomId, role, meta, plan } = await getAccountPlan(uid, rawRoomId, rtdb);
  const validation = validate(plan);
  const tasks = liveTasksOf(plan);
  const targetDate = targetDateOf(targetDateArg, plan);
  const critical = calculateCriticalPath(tasks, {
    defaultGapDays: gapDaysOf(plan),
    targetDate,
    calendar: plan.meta?.calendar,
    useWorkingDays: plan.meta?.useWorkingDays,
    calendars: plan.calendars,
    people: plan.people
  });
  const calendar = workingCalendarOf(plan);
  const health = auditScheduleIntegrity(tasks, critical, { calendar });

  return {
    roomId,
    role,
    revision: meta.revision,
    valid: validation.valid,
    validationErrors: validation.errors,
    integrityScore: health.healthScore,
    grade: health.grade,
    summary: health.summary,
    targetDate: targetDate ?? null,
    workingDays: calendar !== undefined,
    checks: health.checks,
    issues: health.issues,
    metrics: {
      missingLogic: health.missingLogicCount,
      negativeFloat: health.negativeFloatCount,
      negativeFloatChecked: Boolean(targetDate),
      highFloat: health.highFloatCount,
      totalTasks: health.totalTasksChecked
    }
  };
}

export async function exportAccountPlanCsv(uid: string, rawRoomId: string, rtdb: RtdbClient): Promise<string> {
  const { plan } = await getAccountPlan(uid, rawRoomId, rtdb);
  return exportToCsv({ ...plan, tasks: liveTasksOf(plan) });
}

