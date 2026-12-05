import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  type ConflictRecord,
  type JanttData,
  type Person,
  type Task,
  type Team,
  type ValidationResult,
  META_SYNC_KEYS,
  calculatePlanHash,
  canonicalFieldJson,
  reconcilePlans,
  validate
} from "@jantt/core";
import { ref, get, onValue } from "firebase/database";
import type { SavedProject, ActiveView } from "../types";
import { updateStoredProjects, getPeerId } from "../utils";
import { commandBus } from "../services/bus";
import { stampAfter, stampLocalChanges } from "./useEditorState";
import {
  getStoredRoomSecret,
  removeRoomSecret,
  isValidRoomId,
  normalizeRoomId,
  readRoomDeepLink,
  hashHasRoomSecret,
  loadRoomBase,
  saveRoomBase,
  removeRoomBase,
  ROOM_BASE_FORMAT,
  type RoomDeepLink
} from "../room-storage";
import { rtdb, isPermissionDeniedError } from "../firebase/firebaseConfig";
import type { UserProfile, RoomPresence, FullRoomPayload } from "../firebase/types";
import { createRoom, joinRoomViaInvite, getRoom, saveRoomDataAtomic, listenToRoom } from "../firebase/roomService";
import {
  compareGuardStamps,
  findMergeOverwrites,
  hasMergeOverwrites,
  isCopyEdit,
  isOlderCopy,
  isStaleCopyError,
  withRoomOtherPartValues
} from "../firebase/stale-copy-guard";
import { trackRoomPresence, listenToRoomPresence } from "../firebase/presenceService";
import { ENABLE_GITHUB_VERIFICATION_GATE } from "../firebase/githubVerificationService";
import { computeTaskChanges } from "../services/ai/plan-differ";
import type { PlanDiff } from "../services/ai/types";

export type RoomSyncStatus = "idle" | "in-sync" | "syncing" | "merged" | "conflict" | "error" | "offline";

/** Outcome of the Sync button (`syncNow`). */
export type CloudCheckResult = "up-to-date" | "cloud-newer" | "local-changes" | "unavailable";

export interface CloudCheckState {
  /** "checking" while the cloud copy is being fetched; null before the first check. */
  result: CloudCheckResult | "checking" | null;
  message: string;
  /** When the result was set (ms since epoch), so a UI can show each result for a while. */
  at: number;
}

/** Shown by the Sync button for each outcome. */
export const CLOUD_CHECK_MESSAGES: Record<CloudCheckResult, string> = {
  "up-to-date": "Up to date",
  "cloud-newer": "Cloud is newer (updated)",
  "local-changes": "You have changes not in the cloud",
  unavailable: "Couldn't reach the cloud"
};

/**
 * Why this device's copy of a room is held back from the cloud until the person chooses:
 * - "older-copy": saving it would remove tasks of the room without them having been deleted here
 *   (an older copy of the plan, e.g. from another tab or a restored version);
 * - "both-changed": the cloud changed since this device last synced, and this device has changes;
 * - "unknown-base": a copy kept on this device whose starting point in the room is not known.
 */
export type StaleCopyReason = "older-copy" | "both-changed" | "unknown-base";

/** The stale-copy prompt: the tasks that differ, and why the copy was held back. */
export interface StaleCopyPrompt {
  roomId: string;
  reason: StaleCopyReason;
  /** Tasks only: from the room state this copy started from (or the cloud copy) to this copy. */
  diff: PlanDiff;
  /**
   * What `diff` was measured from: "start", the room state this copy started from (its merge
   * base); "cloud", the cloud copy as this device last received it (the start is unknown).
   */
  listedFrom: "start" | "cloud";
}

export type StaleCopyChoice = "cloud" | "mine" | "cancel";

type RoomRole = "collaborator" | "viewer";

interface UseRoomSyncOptions {
  inspectedTaskId?: string | null;
  customProjects: SavedProject[];
  setCustomProjects: React.Dispatch<React.SetStateAction<SavedProject[]>>;
  activeProjectId: string;
  setActiveProjectId: (id: string) => void;
  parsedData: JanttData | null;
  setParsedData: (data: JanttData | null) => void;
  setJsonText: (text: string) => void;
  setPeople: (people: Person[]) => void;
  setTeams: (teams: Team[]) => void;
  setValidationResult: (res: ValidationResult) => void;
  showToast: (msg: string, isErr?: boolean) => void;
  captureSnapshot: (projectId: string, data: JanttData, reason: string) => void;
  userProfile?: UserProfile | null;
  /** While true, room links in the URL wait so signed-in users open them with their account. */
  isLoadingAuth?: boolean;
  /** Opened only from explicit user actions (creating a room), never from background saves. */
  onRequireVerification?: () => void;
  /**
   * Whether the signed-in user counts as GitHub-verified: the profile flag or a live verification
   * check (`githubVerified || verificationStatus.isVerified`). Read only while the verification
   * gate is on; defaults to `userProfile.githubVerified`.
   */
  isCloudVerified?: boolean;
  /** @deprecated The URL's view/theme are owned by useSharing; accepted for call-site compatibility. */
  activeView?: ActiveView;
  /** @deprecated See `activeView`. */
  selectedThemeId?: string;
  /** @deprecated Rooms no longer override the viewer's theme. */
  setSelectedThemeId?: (themeId: string) => void;
}

/**
 * Sync bookkeeping of the active room. `base` is the last plan the room acknowledged (saved by us
 * or received from it); local edits are the difference between the editor and `base`.
 */
interface RoomSyncContext {
  roomId: string;
  /** The room's entry in the plan list (`room-<roomId>`). */
  projectId: string;
  /** Null while unknown: local edits from an earlier session whose base content was not kept. */
  base: JanttData | null;
  /**
   * `calculatePlanHash` of the acknowledged plan; known even when `base` is not. Null for a
   * cached copy saved without sync bookkeeping, until the room acknowledges a state.
   */
  baseHash: string | null;
  revision: number;
  /**
   * The other parts of the plan (not tasks: plan settings, categories, people, notes...) that this
   * device set by its own edits since `base`, with the value it set. Those parts carry no field
   * stamps, so a value that differs from `base` and is not listed here is not an edit of this
   * device (it came from an older copy of the plan): it is never pushed or merged.
   */
  own: OwnParts;
}

/**
 * A copy of the active room held back from the cloud until the person chooses in the stale-copy
 * prompt: nothing is pushed or merged for `ctx` meanwhile. `cloud` follows the room's snapshots.
 */
interface StaleHold {
  ctx: RoomSyncContext;
  cloud: JanttData;
  cloudHash: string;
  cloudRevision: number;
  reason: StaleCopyReason;
}

const HOLD_MESSAGE = "Not saved: your copy differs from the cloud copy. Choose what to keep.";
const HOLD_CANCELLED_MESSAGE = "Your changes are not in the cloud yet. Press Sync when you are ready to choose.";

const SAVE_DEBOUNCE_MS = 1200;
/** The Sync button reports the cloud as unreachable after this long. */
const SYNC_CHECK_TIMEOUT_MS = 15000;
const RETRY_MIN_MS = 3000;
const RETRY_MAX_MS = 60000;

/**
 * A tab hidden this long stops listening to its room (each change of a large plan by someone else
 * otherwise downloads the whole plan to every open tab, seen or not) and listens again, with one
 * download of the plan, when it is shown. Presence and pending saves are not affected. Mutable for
 * tests only.
 */
export const roomStreamTiming = { hiddenPauseMs: 5 * 60_000 };

function cloneData<T>(data: T): T {
  return typeof structuredClone === "function" ? structuredClone(data) : (JSON.parse(JSON.stringify(data)) as T);
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err || "Unknown error");
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

type TombstoneMap = NonNullable<NonNullable<JanttData["meta"]>["tombstones"]>;

/**
 * `tasksFrom`'s tasks and task deletions on top of every other part of `rest` (plan settings,
 * categories, people, teams, notes...), which stays `rest`'s. Of two tombstones of a task, the
 * later deletion is kept, ordered as the stale-copy guard orders stamps (a fast clock's stamp is
 * not capped, so an older deletion never replaces it).
 */
function withTasksOf(rest: JanttData, tasksFrom: JanttData): JanttData {
  const tombstones: TombstoneMap = { ...(rest.meta?.tombstones || {}) };
  for (const [id, record] of Object.entries(tasksFrom.meta?.tombstones || {})) {
    if (!record || (record.entityType !== undefined && record.entityType !== "task")) continue;
    const existing = tombstones[id];
    if (!existing || compareGuardStamps(record.deletedAt, existing.deletedAt) > 0) tombstones[id] = record;
  }
  const meta: NonNullable<JanttData["meta"]> = { ...(rest.meta || {}) };
  if (Object.keys(tombstones).length > 0) meta.tombstones = tombstones;
  else delete meta.tombstones;
  return { ...rest, meta, tasks: tasksFrom.tasks };
}

/** Whether two plans differ in anything but their tasks (compared as content, without sync bookkeeping). */
function otherPartsDiffer(a: JanttData, b: JanttData): boolean {
  return calculatePlanHash({ ...a, tasks: [] }) !== calculatePlanHash({ ...b, tasks: [] });
}

/** Other parts of a plan set by this device's own edits: part key -> `partHash` of the value it set. */
type OwnParts = Map<string, string>;

/** Part keys of plan settings: this prefix and the `meta` field ("meta.title"). */
const META_PART_PREFIX = "meta.";

/**
 * The other parts (not tasks) of plans, each compared and taken as a whole: every top-level key
 * but `tasks` and `meta` ("categories", "notes", "people"...), and every `meta` field but the
 * plan's sync bookkeeping ("meta.title"...).
 */
function otherPartKeys(...plans: JanttData[]): Set<string> {
  const keys = new Set<string>();
  for (const plan of plans) {
    for (const key of Object.keys(plan)) if (key !== "tasks" && key !== "meta") keys.add(key);
    for (const key of Object.keys(plan.meta || {})) if (!META_SYNC_KEYS.has(key)) keys.add(`${META_PART_PREFIX}${key}`);
  }
  return keys;
}

/** The record holding a part of `plan` (the plan, or its `meta`) and the part's key in it. */
function partSlot(plan: JanttData, key: string): [Record<string, unknown>, string] {
  return key.startsWith(META_PART_PREFIX)
    ? [(plan.meta || {}) as Record<string, unknown>, key.slice(META_PART_PREFIX.length)]
    : [plan as unknown as Record<string, unknown>, key];
}

/** Content hash of one other part of `plan`, compared as `otherPartsDiffer` does (no sync bookkeeping). */
function partHash(plan: JanttData, key: string): string {
  const [record, field] = partSlot(plan, key);
  const part = key.startsWith(META_PART_PREFIX) ? { tasks: [], meta: { [field]: record[field] } } : { tasks: [], [field]: record[field] };
  return calculatePlanHash(part as JanttData);
}

/**
 * Records the other parts that an edit of this device changed, with the value it set. A part the
 * edit changed from an older copy's value (one that differs from `base` and was not set here, not
 * yet put back to the base's) is not recorded: the edit would vouch for that copy's entries too.
 */
function recordOwnParts(own: OwnParts, before: JanttData, after: JanttData, base: JanttData | null): void {
  if (!otherPartsDiffer(before, after)) return;
  for (const key of otherPartKeys(before, after)) {
    const value = partHash(after, key);
    const prior = partHash(before, key);
    if (value === prior) continue;
    if (base && prior !== partHash(base, key) && own.get(key) !== prior) continue;
    own.set(key, value);
  }
}

/** After a merge, this device's own parts hold the merged values (acknowledge drops those the room has). */
function carryOwnParts(own: OwnParts, merged: JanttData): void {
  for (const key of own.keys()) own.set(key, partHash(merged, key));
}

/**
 * `local` with every other part (not tasks) that differs from `base` and is not the value this
 * device set (`own`) put back to `base`'s value. Plan settings, categories, people and notes carry
 * no field stamps, so content alone cannot tell an edit from an older copy's value: provenance does.
 * Returns `local` itself when nothing was put back.
 */
function withOwnPartsOnly(local: JanttData, base: JanttData, own: OwnParts): JanttData {
  if (!otherPartsDiffer(local, base)) return local;
  let root: Record<string, unknown> | null = null;
  let meta: Record<string, unknown> | null = null;
  for (const key of otherPartKeys(local, base)) {
    const value = partHash(local, key);
    if (value === partHash(base, key) || own.get(key) === value) continue;
    const [source, field] = partSlot(base, key);
    let target: Record<string, unknown>;
    if (key.startsWith(META_PART_PREFIX)) target = meta ??= { ...(local.meta || {}) };
    else target = root ??= { ...(local as unknown as Record<string, unknown>) };
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      Object.defineProperty(target, field, { value: cloneData(source[field]), enumerable: true, writable: true, configurable: true });
    } else {
      delete target[field];
    }
  }
  if (!root && !meta) return local;
  const next = { ...(root ?? local) } as JanttData;
  if (meta) next.meta = meta as JanttData["meta"];
  return next;
}

/** Identity and sync bookkeeping of a task: never stamped as a value. */
const TASK_BOOKKEEPING_KEYS: ReadonlySet<string> = new Set(["id", "_deleted", "fieldTimestamps", "updatedAt", "updatedBy", "deletedAt"]);

/**
 * `merged`, this device's 3-way merge of `mine` (edited from `base`) into the room's `room`, with
 * each task value the merge made itself (tags or assignees both sides added, a link to a task
 * deleted on the other side removed) stamped as an edit of this device made now, after the room's
 * value it replaces. The merge stamps such a value with the later of both sides' stamps, often the
 * room's own: pushed with the room as its base, it would look like an older value than the room's
 * (see findOlderTaskValues), and the person would be asked about a plain concurrent edit. This
 * device's own edits keep their stamps (see isCopyEdit), and values taken from the room are the room's.
 */
function stampMergeMadeValues(merged: JanttData, mine: JanttData, room: JanttData, base: JanttData): JanttData {
  const index = (plan: JanttData) => {
    const map = new Map<string, Task>();
    for (const task of Array.isArray(plan.tasks) ? plan.tasks : []) {
      if (task && typeof task.id === "string") map.set(task.id, task);
    }
    return map;
  };
  const roomById = index(room);
  const mineById = index(mine);
  const baseById = index(base);
  const peerId = getPeerId();
  const now = `${new Date().toISOString()}#${peerId}`;
  let changed = false;
  const tasks = (Array.isArray(merged.tasks) ? merged.tasks : []).map((task) => {
    const roomTask = task && typeof task.id === "string" ? roomById.get(task.id) : undefined;
    if (!roomTask || task._deleted || roomTask._deleted) return task;
    let stamps: Record<string, string> | null = null;
    for (const key of new Set([...Object.keys(task), ...Object.keys(roomTask)])) {
      if (TASK_BOOKKEEPING_KEYS.has(key) || canonicalFieldJson(key, task[key]) === canonicalFieldJson(key, roomTask[key])) continue;
      if (isCopyEdit(key, task, mineById.get(task.id), baseById.get(task.id))) continue;
      const own = task.fieldTimestamps?.[key];
      const theirs = roomTask.fieldTimestamps?.[key];
      stamps ??= { ...(task.fieldTimestamps || {}) };
      stamps[key] = stampAfter(now, compareGuardStamps(own, theirs) >= 0 ? own : theirs, peerId);
    }
    if (!stamps) return task;
    changed = true;
    return { ...task, fieldTimestamps: stamps };
  });
  return changed ? { ...merged, tasks } : merged;
}

/** Version History reason for a stored copy whose other parts (not tasks) the cloud's replaced. */
const OTHER_PARTS_KEPT_SNAPSHOT = "Your copy before the cloud's plan settings, categories, people and notes were kept";
const OTHER_PARTS_KEPT_TOAST =
  "This device's copy had other plan settings, categories, people or notes than the cloud. The cloud's were kept; your copy is in Version History.";

function isVerifiedUser(user: UserProfile, isCloudVerified: boolean | undefined): boolean {
  return isCloudVerified ?? Boolean(user.githubVerified);
}

/** Conflicts of a merge in which this user's value was replaced by a teammate's. */
function lostLocalEdits(conflicts: ConflictRecord[] | undefined): ConflictRecord[] {
  return conflicts ? conflicts.filter((c) => c.resolution === "remote") : [];
}

/** Keeps the newest conflict per field, so repeated merges list each replaced edit once. */
function mergeConflictLists(older: ConflictRecord[], newer: ConflictRecord[]): ConflictRecord[] {
  const byField = new Map<string, ConflictRecord>();
  for (const c of [...older, ...newer]) {
    const key = `${c.type}|${c.entityId}|${c.field ?? ""}`;
    byField.delete(key);
    byField.set(key, c);
  }
  return Array.from(byField.values());
}

// Never written by a restore: identity, and keys that would reach the object prototype.
const UNRESTORABLE_FIELDS: ReadonlySet<string> = new Set(["id", "__proto__", "constructor", "prototype"]);

function withFieldValue<T extends object>(record: T, field: string, value: unknown): T {
  const next: Record<string, unknown> = { ...(record as Record<string, unknown>) };
  if (value === undefined) delete next[field];
  else next[field] = value;
  return next as T;
}

/**
 * Puts this user's replaced values back into `plan`: task, note and plan-settings fields whose
 * value is still the one the merge chose (a field edited again since is left alone). Deletions
 * and list entries are not restorable this way; their earlier version is in Version History.
 */
function restoreLocalValues(plan: JanttData, conflicts: ConflictRecord[]): { data: JanttData; restored: number } {
  // "task:<id>", "note:<id>" or "meta:" -> the replaced fields of that record.
  const fixes = new Map<string, ConflictRecord[]>();
  for (const c of conflicts) {
    if (c.resolution !== "remote" || typeof c.field !== "string" || UNRESTORABLE_FIELDS.has(c.field)) continue;
    const key =
      c.type === "task_field" ? `task:${c.entityId}` : c.type === "note" ? `note:${c.entityId}` : c.type === "meta" && c.entityId === "meta" ? "meta:" : null;
    if (key) fixes.set(key, [...(fixes.get(key) ?? []), c]);
  }

  let restored = 0;
  const apply = <T extends object>(record: T, list: ConflictRecord[] | undefined): T => {
    let next = record;
    for (const c of list ?? []) {
      const field = c.field as string;
      if (canonicalFieldJson(field, (next as Record<string, unknown>)[field]) !== canonicalFieldJson(field, c.resolvedValue)) continue;
      next = withFieldValue(next, field, c.localValue);
      restored++;
    }
    return next;
  };
  const applyToList = <T extends { id: string }>(prefix: string, list: T[] | undefined): T[] | undefined => {
    if (!Array.isArray(list)) return list;
    let changed = false;
    const next = list.map((item) => {
      const patched = item && typeof item === "object" ? apply(item, fixes.get(`${prefix}:${item.id}`)) : item;
      if (patched !== item) changed = true;
      return patched;
    });
    return changed ? next : list;
  };

  const tasks = applyToList("task", plan.tasks) ?? plan.tasks;
  const notes = applyToList("note", plan.notes);
  const meta = fixes.has("meta:") ? apply(plan.meta ?? {}, fixes.get("meta:")) : plan.meta;
  if (restored === 0) return { data: plan, restored };
  const data: JanttData = { ...plan, tasks };
  if (notes !== plan.notes) data.notes = notes;
  if (meta !== plan.meta) data.meta = meta;
  return { data, restored };
}

/**
 * Access as the database rules grant it: only `meta.ownerUid` is the owner, members with role
 * "editor" may edit, and any other member record is read-only.
 */
function deriveAccess(
  room: FullRoomPayload,
  user: UserProfile | null | undefined
): { isMember: boolean; role: RoomRole; engineLocked: boolean } {
  if (!user) return { isMember: false, role: "viewer", engineLocked: false };
  // Only the server writes an engine-owned room's plan (the rules refuse everyone else): view only,
  // so nothing is ever saved or retried from here, owner included. `engineLocked` marks an owner or
  // editor held to view only by that lock (they keep what editors see, such as task counts).
  const engineOwned = room.meta?.engineOwned === true;
  if (room.meta?.ownerUid === user.uid) return { isMember: true, role: engineOwned ? "viewer" : "collaborator", engineLocked: engineOwned };
  const member = room.members?.[user.uid];
  const editor = member?.role === "editor";
  return { isMember: Boolean(member), role: editor && !engineOwned ? "collaborator" : "viewer", engineLocked: editor && engineOwned };
}

function removeRoomParams(url: URL): boolean {
  let changed = false;
  for (const key of ["room", "cloud"]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  return changed;
}

/**
 * Owns the `room` / `cloud` URL parameters (view/theme belong to useSharing) and keeps legacy
 * credentials (`#key=`) out of the address bar and history.
 */
function syncRoomUrl(activeRoomId: string | null, keepRoomParam: boolean): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    if (activeRoomId) {
      if (url.searchParams.get("room") !== activeRoomId) {
        url.searchParams.set("room", activeRoomId);
        changed = true;
      }
      for (const key of ["cloud", "url", "data", "name", "plan"]) {
        if (url.searchParams.has(key)) {
          url.searchParams.delete(key);
          changed = true;
        }
      }
    } else if (!keepRoomParam) {
      changed = removeRoomParams(url) || changed;
    }
    if (hashHasRoomSecret(url.hash)) {
      url.hash = "";
      changed = true;
    }
    if (changed) window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    // intentionally ignored: the History API can be unavailable (sandboxed frames); the address
    // bar is cosmetic and the open room does not depend on it.
  }
}

export function useRoomSync(options: UseRoomSyncOptions) {
  const { customProjects, activeProjectId, parsedData, userProfile, isLoadingAuth = false } = options;

  const [showRoomModal, setShowRoomModal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<RoomSyncStatus>("idle");
  const [syncMessage, setSyncMessage] = useState<string>("");
  const [lastSyncTime, setLastSyncTime] = useState<Date>(() => new Date());
  const [onlineUsers, setOnlineUsers] = useState<RoomPresence[]>([]);
  const [isActiveRoomMember, setIsActiveRoomMember] = useState(false);
  /** Edits of this user that merges with teammates' changes replaced, until restored or dismissed. */
  const [syncConflicts, setSyncConflicts] = useState<ConflictRecord[]>([]);
  /** True while the tab has been hidden long enough to stop listening to the room (see roomStreamTiming). */
  const [streamPaused, setStreamPaused] = useState(false);
  /** The stale-copy prompt, while open. */
  const [staleCopyPrompt, setStaleCopyPrompt] = useState<StaleCopyPrompt | null>(null);
  /** Result of the last Sync button check. */
  const [cloudCheck, setCloudCheck] = useState<CloudCheckState>({ result: null, message: "", at: 0 });

  const activeProj = useMemo(
    () => customProjects.find((p) => p.id === activeProjectId),
    [customProjects, activeProjectId]
  );
  const activeRoomId = activeProj?.source === "room" && isValidRoomId(activeProj.roomId) ? activeProj.roomId : null;

  // Editing needs a signed-in account; the database rules decide whether it is an editor.
  const activeRoomRole: "collaborator" | "viewer" | "none" = activeRoomId
    ? activeProj?.role === "collaborator" && userProfile
      ? "collaborator"
      : "viewer"
    : "none";

  // An editor of this room who is currently signed out.
  const isPendingLoginEditor = Boolean(
    activeRoomId && activeProj?.role === "collaborator" && !userProfile && !isLoadingAuth
  );

  /** @deprecated Legacy local edit key; it grants nothing and is kept only for existing consumers. */
  const activeSecretKey = useMemo(
    () => (activeRoomId ? activeProj?.secretKey || getStoredRoomSecret(activeRoomId) : null),
    [activeRoomId, activeProj?.secretKey]
  );

  // Latest values for the long-lived callbacks below (listeners, timers, unload handlers).
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const customProjectsRef = useRef(customProjects);
  customProjectsRef.current = customProjects;
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const parsedDataRef = useRef(parsedData);
  parsedDataRef.current = parsedData;
  const userProfileRef = useRef(userProfile ?? null);
  userProfileRef.current = userProfile ?? null;
  const roleRef = useRef(activeRoomRole);
  roleRef.current = activeRoomRole;

  const ctxRef = useRef<RoomSyncContext | null>(null);
  const pendingSaveRef = useRef<{ ctx: RoomSyncContext; data: JanttData } | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryDelayRef = useRef(RETRY_MIN_MS);
  const inFlightRef = useRef(false);
  /** The latest save requested while one was in flight; run when it settles. */
  const rerunRef = useRef<{ ctx: RoomSyncContext; data: JanttData } | null>(null);
  const joinSeqRef = useRef(0);
  const stashedSnapshotRef = useRef<{ roomId: string; room: FullRoomPayload } | null>(null);
  const lastSnapshotRef = useRef<{ roomId: string; room: FullRoomPayload } | null>(null);
  const memberSeenRef = useRef<string | null>(null);
  const connectedRef = useRef<boolean | null>(null);
  const skipPushRef = useRef<JanttData | null>(null);
  /** The context of the save in flight, if any. */
  const inFlightCtxRef = useRef<RoomSyncContext | null>(null);
  /** Project id -> hash of the merge base currently stored for it (see room-storage), and its `own` as stored. */
  const storedBaseRef = useRef(new Map<string, { hash: string; own: string }>());
  /** `syncConflicts` and the room context they belong to. */
  const conflictsRef = useRef<{ ctx: RoomSyncContext | null; list: ConflictRecord[] }>({ ctx: null, list: [] });
  /** A copy held back from the cloud until the person chooses (see StaleHold). */
  const holdRef = useRef<StaleHold | null>(null);
  /** Settles when the save in flight does (Sync waits for it before reading the cloud). */
  const inFlightPromiseRef = useRef<Promise<void> | null>(null);
  /** Project id -> the room state (`etag`, `revision`) this tab's copy of the plan descends from. */
  const ackStateRef = useRef(new Map<string, { etag: string | null; revision: number }>());
  /** True while this hook records an undo step of its own (see emitUndoStep): no part is set by it. */
  const selfCommitRef = useRef(false);

  // The room link this page was opened with, read before any effect rewrites the URL.
  const deepLinkRef = useRef<RoomDeepLink | null | undefined>(undefined);
  if (deepLinkRef.current === undefined) {
    deepLinkRef.current = typeof window !== "undefined" ? readRoomDeepLink(window.location.search) : null;
  }

  const statusRef = useRef<RoomSyncStatus>("idle");
  const report = useCallback((status: RoomSyncStatus, message: string) => {
    statusRef.current = status;
    setSyncStatus(status);
    setSyncMessage(message);
    if (status === "in-sync" || status === "merged") setLastSyncTime(new Date());
  }, []);

  const isActiveCtx = useCallback((ctx: RoomSyncContext) => {
    if (ctxRef.current !== ctx) return false;
    const proj = customProjectsRef.current.find((p) => p.id === activeProjectIdRef.current);
    return proj?.source === "room" && proj.roomId === ctx.roomId;
  }, []);

  const getActiveProject = useCallback(
    () => customProjectsRef.current.find((p) => p.id === activeProjectIdRef.current),
    []
  );

  /**
   * Applies a project-list change in memory and, with `persist`, to the stored list
   * (read-modify-write, so plans saved by other tabs are kept).
   */
  const updateProjects = useCallback((mutate: (list: SavedProject[]) => SavedProject[], persist: boolean) => {
    if (persist) updateStoredProjects(mutate);
    customProjectsRef.current = mutate(customProjectsRef.current);
    optionsRef.current.setCustomProjects((prev) => mutate(prev));
  }, []);

  const patchRoomProject = useCallback(
    (roomId: string, patch: Partial<SavedProject>, persist: boolean) => {
      updateProjects(
        (list) => list.map((p) => (p.source === "room" && p.roomId === roomId ? { ...p, ...patch } : p)),
        persist
      );
    },
    [updateProjects]
  );

  const applyToEditor = useCallback((data: JanttData, skipPush: boolean) => {
    const o = optionsRef.current;
    // Read synchronously by pushes that may run before the next render.
    parsedDataRef.current = data;
    if (skipPush) skipPushRef.current = data;
    o.setParsedData(data);
    o.setJsonText(JSON.stringify(data, null, 2));
    o.setPeople(data.people || []);
    o.setTeams(data.teams || []);
    o.setValidationResult(validate(data));
  }, []);

  /**
   * Records a plan state the room acknowledged (saved by us or received from it) as the new
   * merge base. The project stores its hash in `etag` (with `revision`), written in the same
   * update as `projectData`: the plan this device keeps, which always contains that state. So
   * after a reload, edits that never reached the room are recognized and pushed or merged
   * instead of being overwritten by the room copy.
   */
  const acknowledge = useCallback(
    (ctx: RoomSyncContext, ackData: JanttData, hash: string, revision: number, projectData: JanttData) => {
      ctx.base = ackData;
      ctx.baseHash = hash;
      ctx.revision = Math.max(ctx.revision, revision);
      // A value of this device's that the room now holds, or that this copy no longer holds, must
      // never vouch for that value again: it would be an older one by then.
      for (const [key, value] of ctx.own) {
        if (partHash(ackData, key) === value || partHash(projectData, key) !== value) ctx.own.delete(key);
      }
      ackStateRef.current.set(ctx.projectId, { etag: hash, revision: ctx.revision });
      const now = new Date().toISOString();
      patchRoomProject(
        ctx.roomId,
        { data: projectData, updatedAt: now, revision: ctx.revision, etag: hash, lastSyncedAt: now, syncError: undefined },
        true
      );
      // A stored base of an older state no longer matches `etag`, nor one listing values this
      // device no longer vouches for: drop it.
      const stored = storedBaseRef.current.get(ctx.projectId);
      if (stored !== undefined && (stored.hash !== hash || stored.own !== JSON.stringify(Object.fromEntries(ctx.own)))) {
        storedBaseRef.current.delete(ctx.projectId);
        removeRoomBase(ctx.projectId);
      }
    },
    [patchRoomProject]
  );

  /**
   * Stores the merge base of edits that may outlive this page (tab hidden or closed, save failed
   * after leaving the room), with the other parts this device set since (`own`), so a reload
   * merges them 3-way. Best effort: without it a reload keeps only the copy's task edits, or asks
   * (see reconcileIncoming).
   *
   * Every tab of this browser stores the room's base under the same key, and the plan list keeps
   * whichever tab's copy was saved last: a base stored for the same room state keeps the parts the
   * other tab set too (this tab's value wins on a part both set). So the stored entry is read
   * each time, never assumed to be the one this tab wrote.
   */
  const persistBase = useCallback((ctx: RoomSyncContext) => {
    if (ctx.base === null || ctx.baseHash === null) return;
    const stored = loadRoomBase(ctx.projectId);
    const sameState = stored !== null && stored.format === ROOM_BASE_FORMAT && stored.hash === ctx.baseHash;
    const own = { ...(sameState ? stored.own : undefined), ...Object.fromEntries(ctx.own) };
    const ownJson = JSON.stringify(own);
    if (!sameState || JSON.stringify(stored.own ?? {}) !== ownJson) {
      const revision = sameState ? Math.max(ctx.revision, stored.revision) : ctx.revision;
      if (!saveRoomBase(ctx.projectId, { hash: ctx.baseHash, revision, data: ctx.base, format: ROOM_BASE_FORMAT, own })) return;
    }
    storedBaseRef.current.set(ctx.projectId, { hash: ctx.baseHash, own: ownJson });
  }, []);

  /** Lists edits of this user that a merge replaced, so they can be reviewed and restored. */
  const recordLostEdits = useCallback((ctx: RoomSyncContext, lost: ConflictRecord[]) => {
    if (lost.length === 0) return;
    const list = conflictsRef.current.ctx === ctx ? mergeConflictLists(conflictsRef.current.list, lost) : lost;
    conflictsRef.current = { ctx, list };
    setSyncConflicts(list);
  }, []);

  const clearLostEdits = useCallback(() => {
    if (conflictsRef.current.list.length === 0 && conflictsRef.current.ctx === null) return;
    conflictsRef.current = { ctx: null, list: [] };
    setSyncConflicts([]);
  }, []);

  /** Reports edits of this user that a merge replaced; their version is kept in Version History. */
  const announceLostEdits = useCallback(
    (ctx: RoomSyncContext, lost: ConflictRecord[], before: JanttData) => {
      const o = optionsRef.current;
      o.captureSnapshot(ctx.projectId, before, "Your version before a merge replaced some of your edits");
      recordLostEdits(ctx, lost);
      const replaced = `${plural(lost.length, "of your edits was", "of your edits were")} replaced by newer ones`;
      report("conflict", `Merged teammates' changes – ${replaced}`);
      o.showToast(`Merged teammates' changes: ${replaced}. Your previous version is in Version History.`);
    },
    [recordLostEdits, report]
  );

  const clientId = useCallback(() => {
    const username = userProfileRef.current?.username;
    return username ? `@${username}` : getPeerId();
  }, []);

  /**
   * `local` without the other parts this device did not set (see withOwnPartsOnly), measured from
   * `base`, the room state it descends from. A copy that had any goes to Version History and the
   * person is told; the caller puts the result in the editor.
   */
  const keepOwnParts = useCallback((ctx: RoomSyncContext, local: JanttData, base: JanttData): JanttData => {
    const kept = withOwnPartsOnly(local, base, ctx.own);
    if (kept !== local) {
      const o = optionsRef.current;
      o.captureSnapshot(ctx.projectId, local, OTHER_PARTS_KEPT_SNAPSHOT);
      o.showToast(OTHER_PARTS_KEPT_TOAST);
    }
    return kept;
  }, []);

  /** Records an undo step of this hook's own (a reset, Keep my changes): it sets no part of the plan. */
  const emitUndoStep = useCallback((commit: { before: JanttData; after: JanttData; standalone?: boolean }) => {
    selfCommitRef.current = true;
    try {
      commandBus.emit("LOCAL_COMMIT", commit);
    } finally {
      selfCommitRef.current = false;
    }
  }, []);

  const clearRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  // ─── Stale copies: held back until the person chooses ─────────────────────
  /** Whether the stale-copy prompt is open (read by snapshot handlers between renders). */
  const promptOpenRef = useRef(false);

  /** Releases a held copy (the person chose, the copies converged, or the room was left). */
  const releaseHold = useCallback(() => {
    holdRef.current = null;
    promptOpenRef.current = false;
    setStaleCopyPrompt(null);
  }, []);

  /** Opens (or refreshes) the stale-copy prompt for a held copy of the active room. */
  const openStalePrompt = useCallback((hold: StaleHold) => {
    const local = parsedDataRef.current;
    if (!local) return;
    // "Your changes": measured from the room state this copy started from, or from the cloud
    // copy when that is unknown. Tasks only, and only those that really differ (compared as the
    // sync engine does): plan settings, people and notes are not listed.
    const reference = hold.ctx.base ?? hold.cloud;
    promptOpenRef.current = true;
    setStaleCopyPrompt({
      roomId: hold.ctx.roomId,
      reason: hold.reason,
      diff: computeTaskChanges(reference, local),
      listedFrom: hold.ctx.base ? "start" : "cloud"
    });
  }, []);

  /**
   * Holds this device's copy of the active room back from the cloud (no push, no merge) and asks
   * the person what to keep. Viewers are never asked: they always show the cloud copy.
   */
  const holdStaleCopy = useCallback(
    (ctx: RoomSyncContext, cloud: JanttData, cloudRevision: number, reason: StaleCopyReason) => {
      if (!isActiveCtx(ctx)) return;
      if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
      if (rerunRef.current?.ctx === ctx) rerunRef.current = null;
      clearRetry();
      const cloudHash = calculatePlanHash(cloud);
      if (roleRef.current !== "collaborator") {
        releaseHold();
        const adopted = cloneData(cloud);
        applyToEditor(adopted, true);
        acknowledge(ctx, cloud, cloudHash, cloudRevision, adopted);
        report("in-sync", "Up to date");
        return;
      }
      const hold: StaleHold = { ctx, cloud, cloudHash, cloudRevision, reason };
      holdRef.current = hold;
      // Until the person chooses, the stored copy names no room state: after a reload (or when
      // the room is opened again) it is compared with the room and asked about again, never
      // merged or pushed as an edit of the state it claimed to start from.
      ackStateRef.current.set(ctx.projectId, { etag: null, revision: ctx.revision });
      storedBaseRef.current.delete(ctx.projectId);
      removeRoomBase(ctx.projectId);
      patchRoomProject(ctx.roomId, { etag: undefined }, true);
      openStalePrompt(hold);
      report("conflict", HOLD_MESSAGE);
    },
    [acknowledge, applyToEditor, clearRetry, isActiveCtx, openStalePrompt, patchRoomProject, releaseHold, report]
  );

  /** Re-evaluates the signed-in user's access from a room snapshot. */
  const applyAccess = useCallback(
    (ctx: RoomSyncContext, room: FullRoomPayload) => {
      const user = userProfileRef.current;
      const proj = getActiveProject();
      if (!user || !proj || proj.source !== "room" || proj.roomId !== ctx.roomId) {
        setIsActiveRoomMember(false);
        return;
      }
      const { isMember, role, engineLocked } = deriveAccess(room, user);
      setIsActiveRoomMember(isMember);
      // Kept with the project, as the role is: when the room opens again its views know the lock
      // from the first render (an engine-locked owner's role is "viewer", which hides counts).
      if (Boolean(proj.engineLocked) !== engineLocked) patchRoomProject(ctx.roomId, { engineLocked }, true);
      const lostMembership = !isMember && memberSeenRef.current === ctx.roomId;
      memberSeenRef.current = isMember ? ctx.roomId : null;
      if (proj.role === role && !lostMembership) return;

      const o = optionsRef.current;
      const previousRole = proj.role;
      const lostEditing = previousRole === "collaborator" && role === "viewer";
      if (lostEditing) {
        // Preserve edits before an in-flight merge. With no save in flight, reconcileIncoming snapshots the draft.
        const local = parsedDataRef.current;
        if (inFlightRef.current && local && ctx.baseHash !== null && calculatePlanHash(local) !== ctx.baseHash) {
          o.captureSnapshot(proj.id, local, "Unsaved edits before losing edit access");
        }
        if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
      }
      if (previousRole !== role) {
        patchRoomProject(ctx.roomId, { role }, true);
        // Read by the reconcile step that follows, before the next render recomputes it.
        roleRef.current = role;
      }

      if (lostEditing) {
        o.showToast(
          room.meta?.engineOwned === true
            ? "This room is updated automatically. It is view only."
            : isMember
            ? "Your access to this room changed to view only."
            : "Your edit access was removed. You can still view the shared plan.",
          true
        );
      } else if (role === "collaborator" && previousRole === "viewer") {
        o.showToast("You can now edit this room.");
      } else if (lostMembership) {
        o.showToast("You were removed from this room's members. You can still view it.", true);
      }
    },
    [getActiveProject, patchRoomProject]
  );

  const handleSnapshotRef = useRef<(roomId: string, room: FullRoomPayload | null) => void>(() => {});
  const runSaveRef = useRef<(ctx: RoomSyncContext, data: JanttData) => Promise<void>>(async () => {});

  const schedulePush = useCallback((ctx: RoomSyncContext, data: JanttData) => {
    pendingSaveRef.current = { ctx, data };
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const pending = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (pending) void runSaveRef.current(pending.ctx, pending.data);
    }, SAVE_DEBOUNCE_MS);
  }, []);

  /** Saves pending edits now (room switch, plan switch, tab hidden or closed). */
  const flushCloudSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) void runSaveRef.current(pending.ctx, pending.data);
  }, []);

  /** Retries saving the active room's edits immediately. */
  const retryCloudSave = useCallback(() => {
    clearRetry();
    const ctx = ctxRef.current;
    const local = parsedDataRef.current;
    if (ctx && local && roleRef.current === "collaborator") void runSaveRef.current(ctx, local);
  }, [clearRetry]);

  const scheduleRetry = useCallback(() => {
    clearRetry();
    const delay = retryDelayRef.current;
    retryDelayRef.current = Math.min(delay * 2, RETRY_MAX_MS);
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      retryCloudSave();
    }, delay);
  }, [clearRetry, retryCloudSave]);

  // ─── Outbound: push local edits ────────────────────────────────────────────
  runSaveRef.current = async (ctx: RoomSyncContext, requested: JanttData) => {
    const user = userProfileRef.current;
    if (!isValidRoomId(ctx.roomId)) return;
    const active = isActiveCtx(ctx);
    // Edits of a room left meanwhile that are not sent now stay in its cached copy: their merge
    // base is stored for when the room is opened again.
    const keepForLater = () => {
      if (!active) persistBase(ctx);
    };
    if (!user) {
      keepForLater();
      return;
    }
    if (active && roleRef.current !== "collaborator") return;
    if (holdRef.current?.ctx === ctx) {
      // Held back until the person chooses in the stale-copy prompt.
      if (active && statusRef.current !== "conflict") report("conflict", HOLD_MESSAGE);
      return;
    }
    if (ENABLE_GITHUB_VERIFICATION_GATE && !isVerifiedUser(user, optionsRef.current.isCloudVerified)) {
      if (active) report("error", "Verify your GitHub account to sync edits to this room.");
      keepForLater();
      return;
    }
    // Unknown base: the next room snapshot establishes it and pushes or merges these edits.
    const sentBase = ctx.base;
    if (sentBase === null) return;
    // Other parts of the plan that this device did not set are an older copy's: never pushed.
    const data = keepOwnParts(ctx, requested, sentBase);
    if (data !== requested && active && parsedDataRef.current === requested) applyToEditor(data, true);
    if (connectedRef.current === false) {
      if (active) report("offline", "Offline – your edits will sync when you reconnect.");
      keepForLater();
      return;
    }
    const sentHash = calculatePlanHash(data);
    if (sentHash === ctx.baseHash) {
      if (active && !inFlightRef.current) report("in-sync", "All changes saved");
      return;
    }
    if (inFlightRef.current) {
      rerunRef.current = { ctx, data };
      return;
    }

    inFlightRef.current = true;
    inFlightCtxRef.current = ctx;
    let settleInFlight: () => void = () => {};
    inFlightPromiseRef.current = new Promise<void>((resolve) => {
      settleInFlight = resolve;
    });
    if (active) report("syncing", "Saving to room…");
    try {
      const result = await saveRoomDataAtomic(ctx.roomId, data, user, sentBase, { baseRevision: ctx.revision });
      retryDelayRef.current = RETRY_MIN_MS;
      clearRetry();
      const committed = result.data;
      const committedHash = calculatePlanHash(committed);
      if (!isActiveCtx(ctx)) {
        // Saved after switching away.
        const cachedProject = customProjectsRef.current.find((p) => p.source === "room" && p.roomId === ctx.roomId);
        const cached = cachedProject?.data;
        const cachedHash = cached ? calculatePlanHash(cached) : null;
        if (!cached || cachedHash === sentHash || cachedHash === committedHash) {
          acknowledge(ctx, committed, committedHash, result.revision, committed);
        } else if (cachedProject?.etag === ctx.baseHash) {
          // The cached copy has edits made after this save was sent, on top of the state it
          // started from. It was not made from the commit (which may hold others' merged changes),
          // so it keeps the room state stored with it, plus that state as its merge base: reopening
          // the room merges it 3-way instead of uploading it as an edit of the commit.
          persistBase(ctx);
        }
        // Otherwise it is another tab's copy, stored with that tab's room state: left as it is.
        return;
      }

      const local = parsedDataRef.current ?? data;
      if (committedHash === sentHash) {
        acknowledge(ctx, committed, committedHash, result.revision, local);
        report("in-sync", "All changes saved");
        return;
      }
      // The room merged in teammates' edits made while we were saving: bring them into the editor.
      // Re-merging what was sent against the commit lists the sent edits the room replaced.
      // A plan setting or other part both changed keeps the room's value (see withRoomOtherPartValues).
      const lost = lostLocalEdits(
        withRoomOtherPartValues(reconcilePlans(sentBase, data, committed, { clientId: clientId() }), committed).conflicts
      );
      if (local === data || calculatePlanHash(local) === sentHash) {
        applyToEditor(cloneData(committed), true);
      } else {
        // Edits made while saving: other parts this device did not set since are not merged.
        const mine = keepOwnParts(ctx, local, data);
        const merge = withRoomOtherPartValues(reconcilePlans(data, mine, committed, { clientId: clientId() }), committed);
        lost.push(...lostLocalEdits(merge.conflicts));
        const merged = merge.data === committed ? cloneData(committed) : stampMergeMadeValues(merge.data, mine, committed, data);
        carryOwnParts(ctx.own, merged);
        applyToEditor(merged, false);
      }
      acknowledge(ctx, committed, committedHash, result.revision, parsedDataRef.current ?? committed);
      if (lost.length > 0) {
        announceLostEdits(ctx, lost, local);
      } else {
        report("merged", "Saved and merged teammates' changes");
      }
    } catch (err) {
      const message = errorMessage(err);
      patchRoomProject(ctx.roomId, { syncError: message }, false);
      if (isStaleCopyError(err) && isActiveCtx(ctx)) {
        // The room refused an older copy: nothing was written. Ask what to keep.
        const snap = lastSnapshotRef.current;
        const cloud = err.cloud ?? (snap && snap.roomId === ctx.roomId ? snap.room.data : null);
        if (cloud) holdStaleCopy(ctx, cloud, err.cloudRevision || ctx.revision, "older-copy");
        else report("error", message);
        return;
      }
      if (!isActiveCtx(ctx)) {
        // The room was left with these edits unsaved: they stay in the cached copy.
        persistBase(ctx);
        return;
      }
      if (isPermissionDeniedError(err) || /no longer exists/i.test(message)) {
        report("error", message);
        const snap = lastSnapshotRef.current;
        if (snap && snap.roomId === ctx.roomId) applyAccess(ctx, snap.room);
      } else {
        report("error", `${message} Retrying shortly…`);
        scheduleRetry();
      }
    } finally {
      inFlightRef.current = false;
      inFlightCtxRef.current = null;
      inFlightPromiseRef.current = null;
      settleInFlight();
      const stashed = stashedSnapshotRef.current;
      stashedSnapshotRef.current = null;
      if (stashed) handleSnapshotRef.current(stashed.roomId, stashed.room);
      const rerun = rerunRef.current;
      rerunRef.current = null;
      if (rerun) {
        // The open room saves the editor's newest content; a room left meanwhile, what was requested.
        const latest = isActiveCtx(rerun.ctx) ? parsedDataRef.current ?? rerun.data : rerun.data;
        void runSaveRef.current(rerun.ctx, latest);
      }
    }
  };

  // ─── Inbound: apply room snapshots ─────────────────────────────────────────
  const handleRoomGone = useCallback(
    async (ctx: RoomSyncContext) => {
      // Confirm before acting: never drop a plan because of a transient event.
      try {
        const snap = await get(ref(rtdb, `rooms/${ctx.roomId}/meta`));
        if (snap.exists()) return;
      } catch {
        // Unconfirmed (offline, refused): keep the room; the next snapshot decides again.
        return;
      }
      if (!isActiveCtx(ctx)) return;
      const proj = getActiveProject();
      if (!proj) return;
      const o = optionsRef.current;
      const local = parsedDataRef.current ?? proj.data;
      if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
      o.captureSnapshot(proj.id, local, "Cloud room deleted – kept as local plan");
      updateProjects(
        (list) =>
          list.map((p) =>
            p.id === proj.id
              ? {
                  ...p,
                  name: `${p.name} (room deleted)`,
                  data: local,
                  updatedAt: new Date().toISOString(),
                  source: "local" as const,
                  roomId: undefined,
                  secretKey: undefined,
                  role: undefined,
                  engineLocked: undefined,
                  etag: undefined,
                  revision: undefined,
                  lastSyncedAt: undefined,
                  syncError: undefined
                }
              : p
          ),
        true
      );
      removeRoomSecret(ctx.roomId);
      storedBaseRef.current.delete(ctx.projectId);
      removeRoomBase(ctx.projectId);
      ackStateRef.current.delete(ctx.projectId);
      clearLostEdits();
      releaseHold();
      o.showToast("This cloud room was deleted by its owner. Your copy was kept as a local plan.", true);
    },
    [clearLostEdits, getActiveProject, isActiveCtx, releaseHold, updateProjects]
  );

  const reconcileIncoming = useCallback(
    (ctx: RoomSyncContext, room: FullRoomPayload) => {
      const incoming = room.data;
      if (!incoming || typeof incoming !== "object") return;
      const revision = Number(room.meta?.revision) || 0;
      // listenToRoom stamps contentHash from the emitted data, so this costs nothing.
      const incomingHash = room.meta?.contentHash || calculatePlanHash(incoming);

      const local = parsedDataRef.current;
      if (!local) return;
      const canEdit = roleRef.current === "collaborator";

      const hold = holdRef.current;
      if (hold && hold.ctx === ctx) {
        if (!canEdit) {
          // Viewers always show the cloud copy: the normal path below adopts it.
          releaseHold();
        } else if (incomingHash === calculatePlanHash(local)) {
          // The room now holds exactly this copy: nothing left to choose.
          releaseHold();
          acknowledge(ctx, incoming, incomingHash, revision, local);
          report("in-sync", "Up to date");
          return;
        } else {
          // Still held: follow the cloud copy, leave the editor alone, push nothing.
          hold.cloud = incoming;
          hold.cloudHash = incomingHash;
          hold.cloudRevision = revision;
          if (promptOpenRef.current) openStalePrompt(hold);
          return;
        }
      }

      const sameBase = ctx.base !== null && incomingHash === ctx.baseHash;
      // Editor-only roster or metadata changes need no scan of a potentially large plan.
      if (sameBase && (canEdit || calculatePlanHash(local) === ctx.baseHash)) {
        // Members/meta-only change, or our own save echoing back.
        ctx.revision = Math.max(ctx.revision, revision);
        if (statusRef.current === "syncing" && !inFlightRef.current && !pendingSaveRef.current) {
          report("in-sync", "Up to date");
        }
        return;
      }

      const o = optionsRef.current;
      const localHash = calculatePlanHash(local);
      const hasUnsyncedEdits = localHash !== ctx.baseHash;

      if (incomingHash === localHash) {
        acknowledge(ctx, incoming, incomingHash, revision, local);
        if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
        report("in-sync", "Up to date");
        return;
      }

      if (!canEdit && hasUnsyncedEdits) {
        const proj = getActiveProject();
        if (proj?.role === "collaborator" && !userProfileRef.current) {
          // A signed-out editor: keep their unsaved edits until they sign in and they can be merged.
          report("error", "Sign in to sync your unsaved changes with the room.");
          return;
        }
        if (proj) o.captureSnapshot(proj.id, local, "Unsaved edits replaced by the cloud room version");
      }
      if (!canEdit || (ctx.base !== null && !hasUnsyncedEdits)) {
        // Nothing local to keep: take the room's version.
        if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
        const adopted = cloneData(incoming);
        applyToEditor(adopted, true);
        acknowledge(ctx, incoming, incomingHash, revision, adopted);
        report("in-sync", "Updated with teammates' changes");
        return;
      }

      const base = ctx.base;
      if (base === null) {
        if (ctx.baseHash !== null && incomingHash === ctx.baseHash) {
          if (isOlderCopy(local, incoming)) {
            // The copy names the room's current state but does not hold it: it lacks tasks it
            // never deleted, or has older values than the room without having edited them (a copy
            // stored with another tab's room state, or by an older version of the app). Uploading
            // it would undo work in the room. Ask the person.
            holdStaleCopy(ctx, incoming, revision, "older-copy");
            return;
          }
          // Edits from an earlier session on top of the very room state they were made from
          // (hash-checked, and stamped later than the values they replace). Only task values carry
          // stamps: without the room state stored with the copy (see persistBase), nothing shows
          // that its plan settings, categories, people or notes are edits rather than older values
          // (a copy stored with another tab's room state, or by an older version of the app). The
          // cloud's are kept, and the copy goes to Version History.
          let upload = local;
          if (otherPartsDiffer(local, incoming)) {
            upload = withTasksOf(incoming, local);
            o.captureSnapshot(ctx.projectId, local, OTHER_PARTS_KEPT_SNAPSHOT);
            applyToEditor(upload, true);
            o.showToast(OTHER_PARTS_KEPT_TOAST);
          }
          acknowledge(ctx, incoming, incomingHash, revision, upload);
          if (calculatePlanHash(upload) === incomingHash) {
            // Nothing left to upload: the push of the stored copy queued on open must not run.
            if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
            report("in-sync", "Up to date");
            return;
          }
          schedulePush(ctx, upload);
          report("syncing", "Uploading changes made while you were away…");
          return;
        }
        // A copy whose starting point in the room is unknown: kept without sync bookkeeping
        // (a revision alone cannot prove the room is unchanged, it can lag), or the room moved
        // on since. Nothing tells its edits from other people's changes: merging could undo
        // their work or bring back tasks they deleted, and taking the room's copy would drop
        // this device's edits. Ask the person.
        holdStaleCopy(ctx, incoming, revision, "unknown-base");
        return;
      }

      // Both sides changed: 3-way merge, unless this copy is older than its base (it lacks room
      // tasks it never deleted, or holds older values it never edited): the merge would take
      // those for deletions and edits, for everyone.
      if (isOlderCopy(local, incoming, base)) {
        holdStaleCopy(ctx, incoming, revision, "older-copy");
        return;
      }
      // Other parts this device did not set are an older copy's, not edits: never merged (the
      // merge keeps the room's, newer changes included). A plan setting or other part both changed
      // keeps the room's value: nothing orders the two (see withRoomOtherPartValues).
      const mine = withOwnPartsOnly(local, base, ctx.own);
      const result = withRoomOtherPartValues(reconcilePlans(base, mine, incoming, { clientId: clientId() }), incoming);
      if (hasMergeOverwrites(findMergeOverwrites(result.data, mine, incoming, base))) {
        // The merge would put older values over the room's newer ones, or bring back tasks or notes
        // deleted since (a fast clock, an edit made through the API, a day-old edit): ask, as the
        // room itself refuses such a save (see saveRoomDataAtomic).
        holdStaleCopy(ctx, incoming, revision, "older-copy");
        return;
      }
      if (mine !== local) {
        o.captureSnapshot(ctx.projectId, local, OTHER_PARTS_KEPT_SNAPSHOT);
        o.showToast(OTHER_PARTS_KEPT_TOAST);
      }
      const lost = lostLocalEdits(result.conflicts);
      const merged = result.data === incoming ? cloneData(incoming) : stampMergeMadeValues(result.data, mine, incoming, base);
      carryOwnParts(ctx.own, merged);
      applyToEditor(merged, false);
      acknowledge(ctx, incoming, incomingHash, revision, merged);
      schedulePush(ctx, merged);
      if (lost.length > 0) {
        announceLostEdits(ctx, lost, local);
      } else {
        report("merged", "Merged teammates' changes with yours");
      }
    },
    [
      acknowledge,
      announceLostEdits,
      applyToEditor,
      clientId,
      getActiveProject,
      holdStaleCopy,
      openStalePrompt,
      releaseHold,
      report,
      schedulePush
    ]
  );

  handleSnapshotRef.current = (roomId: string, room: FullRoomPayload | null) => {
    const ctx = ctxRef.current;
    if (!ctx || ctx.roomId !== roomId || !isActiveCtx(ctx)) return;
    if (room === null) {
      void handleRoomGone(ctx);
      return;
    }
    lastSnapshotRef.current = { roomId, room };
    const allow = room.meta?.allowViewerForks !== false;
    if ((getActiveProject()?.allowViewerForks !== false) !== allow) {
      patchRoomProject(roomId, { allowViewerForks: allow }, true);
    }
    applyAccess(ctx, room);
    if (inFlightRef.current) {
      // Applied once the save settles, so the base never moves under an in-flight merge.
      stashedSnapshotRef.current = { roomId, room };
      return;
    }
    reconcileIncoming(ctx, room);
  };

  // ─── Room activation ───────────────────────────────────────────────────────
  // Declared before the debounce effect: both run on the same commit when the room changes.
  useEffect(() => {
    if (!activeRoomId) {
      ctxRef.current = null;
      setIsActiveRoomMember(false);
      clearLostEdits();
      releaseHold();
      setCloudCheck({ result: null, message: "", at: 0 });
      report("idle", "");
      return;
    }
    const proj = customProjectsRef.current.find((p) => p.id === activeProjectIdRef.current);
    const projectId = proj?.id ?? `room-${activeRoomId}`;
    const data = proj?.data ?? parsedDataRef.current;
    // Without a stored hash (a copy saved by an older version or another code path) the
    // acknowledged state is unknown: the copy is never taken as the merge base.
    const ackHash = proj?.etag || null;
    const revision = proj?.revision ?? 0;
    const ctx: RoomSyncContext = { roomId: activeRoomId, projectId, base: null, baseHash: ackHash, revision, own: new Map() };
    if (data && ackHash) {
      if (calculatePlanHash(data) === ackHash) {
        ctx.base = cloneData(data);
        // Nothing pending: a base stored for older edits is stale.
        storedBaseRef.current.delete(projectId);
        removeRoomBase(projectId);
      } else {
        // Edits that never reached the room: merge them against the base stored with them. A base
        // stored by an earlier build does not list the other parts this device set (they may be
        // another tab's older values): it counts as missing, and the copy is checked against the
        // room without one (see reconcileIncoming).
        const stored = loadRoomBase(projectId);
        if (stored && stored.format !== ROOM_BASE_FORMAT) {
          removeRoomBase(projectId);
        } else if (stored && stored.hash === ackHash) {
          const own = stored.own ?? {};
          ctx.base = stored.data;
          ctx.revision = Math.max(revision, stored.revision);
          ctx.own = new Map(Object.entries(own));
          storedBaseRef.current.set(projectId, { hash: stored.hash, own: JSON.stringify(own) });
        }
      }
    }
    ctxRef.current = ctx;
    // The room state this tab's copy descends from, until the room acknowledges a newer one.
    ackStateRef.current.set(projectId, { etag: ctx.baseHash, revision: ctx.revision });
    lastSnapshotRef.current = null;
    stashedSnapshotRef.current = null;
    setIsActiveRoomMember(false);
    clearLostEdits();
    releaseHold();
    setCloudCheck({ result: null, message: "", at: 0 });
    report("syncing", "Connecting to room…");

    return () => {
      // Push edits made just before switching away; the save keeps targeting this room.
      flushCloudSave();
      clearRetry();
      retryDelayRef.current = RETRY_MIN_MS;
      if (ctxRef.current === ctx) ctxRef.current = null;
    };
  }, [activeRoomId, clearLostEdits, clearRetry, flushCloudSave, releaseHold, report]);

  // Debounced push of local edits. Other parts of the plan this device did not set (an older
  // copy's, see withOwnPartsOnly) go back to the base's as soon as they reach the editor, not
  // only at the push: an edit of the same part made meanwhile would vouch for them (see
  // recordOwnParts). This device's own edits are recorded when made, before this runs.
  useEffect(() => {
    if (!parsedData || activeRoomRole !== "collaborator") return;
    const ctx = ctxRef.current;
    if (!ctx || ctx.roomId !== activeRoomId) return;
    const fromRoom = skipPushRef.current === parsedData; // Data that just came from the room.
    let data = parsedData;
    // A held copy is left as it is: the person's choice in the prompt decides its other parts.
    if (ctx.base !== null && holdRef.current?.ctx !== ctx && parsedDataRef.current === parsedData) {
      data = keepOwnParts(ctx, parsedData, ctx.base);
      if (data !== parsedData) applyToEditor(data, true);
    }
    if (!fromRoom) schedulePush(ctx, data);
  }, [parsedData, activeRoomId, activeRoomRole, applyToEditor, keepOwnParts, schedulePush]);

  // Other parts of the plan set by this device's edits of the open room (see RoomSyncContext.own):
  // commits and other edits made in this tab, never loads, merges or this hook's undo steps.
  useEffect(() => {
    const record = ({ before, after }: { before: JanttData; after: JanttData }) => {
      const ctx = ctxRef.current;
      if (selfCommitRef.current || !ctx || !isActiveCtx(ctx)) return;
      recordOwnParts(ctx.own, before, after, ctx.base);
    };
    const offCommit = commandBus.on("LOCAL_COMMIT", record);
    const offEdit = commandBus.on("LOCAL_EDIT", record);
    return () => {
      offCommit();
      offEdit();
    };
  }, [isActiveCtx]);

  // A long-hidden tab stops listening to the room and listens again when shown.
  useEffect(() => {
    if (typeof document === "undefined") return;
    let timer: number | null = null;
    const clear = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const onVisibility = () => {
      clear();
      if (document.visibilityState !== "hidden") {
        setStreamPaused(false);
        return;
      }
      const pauseWhenIdle = () => {
        timer = null;
        if (document.visibilityState !== "hidden") return;
        // Never while edits wait to be saved: the save settles against the live room first.
        if (inFlightRef.current || pendingSaveRef.current || saveTimerRef.current !== null || retryTimerRef.current !== null) {
          timer = window.setTimeout(pauseWhenIdle, roomStreamTiming.hiddenPauseMs);
          return;
        }
        setStreamPaused(true);
      };
      timer = window.setTimeout(pauseWhenIdle, roomStreamTiming.hiddenPauseMs);
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "hidden") onVisibility();
    return () => {
      clear();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Live room stream.
  useEffect(() => {
    if (!activeRoomId || streamPaused) return;
    const roomId = activeRoomId;
    const unsubscribe = listenToRoom(
      roomId,
      (room) => handleSnapshotRef.current(roomId, room),
      (error) => {
        if (ctxRef.current?.roomId === roomId) report("error", `Live updates stopped: ${error.message}`);
      }
    );
    return () => unsubscribe();
  }, [activeRoomId, report, streamPaused]);

  // Connection state: hold saves while offline and push them on reconnect.
  useEffect(() => {
    if (!activeRoomId) return;
    let hasConnected = false;
    const unsubscribe = onValue(ref(rtdb, ".info/connected"), (snap) => {
      const connected = snap.val() === true;
      connectedRef.current = connected;
      if (connected) {
        // Reconnected, or edits were held back while starting offline: push them now. The live
        // listeners resync on their own, so a viewer (nothing to push) is simply back online.
        const wasOffline = statusRef.current === "offline";
        if (wasOffline) report("in-sync", "Back online");
        if (hasConnected || wasOffline) retryCloudSave();
        hasConnected = true;
      } else if (hasConnected) {
        report("offline", "Offline – your edits will sync when you reconnect.");
      }
    });
    return () => {
      unsubscribe();
      connectedRef.current = null;
    };
  }, [activeRoomId, report, retryCloudSave]);

  // Re-apply the latest snapshot when the signed-in account changes (sign-in, sign-out,
  // profile load): access is re-evaluated and edits held while signed out get merged.
  const userUid = userProfile?.uid ?? null;
  const streamPausedRef = useRef(streamPaused);
  streamPausedRef.current = streamPaused;
  useEffect(() => {
    // A paused hidden tab holds an old snapshot: it is applied again from the fresh one on resume.
    if (streamPausedRef.current) return;
    const ctx = ctxRef.current;
    const snap = lastSnapshotRef.current;
    if (ctx && snap && snap.roomId === ctx.roomId) handleSnapshotRef.current(snap.roomId, snap.room);
  }, [userUid]);

  // Flush on plan switch requests, when the tab is hidden or closed, and on unmount. A page that
  // goes away, or a room left (offline, or with a save that failed), may never see those edits
  // saved: their merge base is stored for the next load or the next time the room is opened.
  useEffect(() => {
    const flushAndKeepBase = () => {
      flushCloudSave();
      const ctx = ctxRef.current;
      const local = parsedDataRef.current;
      const held = Boolean(ctx) && holdRef.current?.ctx === ctx;
      if (ctx && !held && ctx.base !== null && local && calculatePlanHash(local) !== ctx.baseHash) persistBase(ctx);
      const inFlight = inFlightCtxRef.current;
      if (inFlight && inFlight !== ctx) persistBase(inFlight);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushAndKeepBase();
    };
    window.addEventListener("pagehide", flushAndKeepBase);
    document.addEventListener("visibilitychange", onVisibility);
    const unsubscribeFlush = commandBus.on("FLUSH_SAVE", flushAndKeepBase);
    return () => {
      window.removeEventListener("pagehide", flushAndKeepBase);
      document.removeEventListener("visibilitychange", onVisibility);
      unsubscribeFlush();
      flushAndKeepBase();
    };
  }, [flushCloudSave, persistBase]);

  // ─── Presence ──────────────────────────────────────────────────────────────
  const publishInspection = useRef<((taskId: string | null) => void) | null>(null);
  const presenceKey = userProfile
    ? [userProfile.uid, userProfile.username, userProfile.displayName, userProfile.photoURL || ""].join("|")
    : "";
  useEffect(() => {
    if (!activeRoomId || !presenceKey) return;
    return trackRoomPresence(activeRoomId, userProfileRef.current, (publish) => {
      publishInspection.current = publish;
      return () => { publishInspection.current = null; };
    });
  }, [activeRoomId, presenceKey]);
  useEffect(() => {
    publishInspection.current?.(options.inspectedTaskId ?? null);
  }, [activeRoomId, presenceKey, options.inspectedTaskId]);

  useEffect(() => {
    if (!activeRoomId) {
      setOnlineUsers([]);
      return;
    }
    const unsubscribe = listenToRoomPresence(activeRoomId, setOnlineUsers);
    return () => {
      unsubscribe();
      setOnlineUsers([]);
    };
  }, [activeRoomId]);

  // ─── URL ownership ─────────────────────────────────────────────────────────
  useEffect(() => {
    // Keep a pending ?room= link in place until it has been opened.
    syncRoomUrl(activeRoomId, Boolean(deepLinkRef.current));
  }, [activeRoomId]);

  // ─── Actions ───────────────────────────────────────────────────────────────
  /** Makes a room the active plan and loads it into the editor. */
  const activateRoom = useCallback(
    (payload: FullRoomPayload, roomId: string, role: RoomRole, engineLocked = false) => {
      // Persist (and push) the edits of the plan being left, as a plan switch does.
      commandBus.emit("FLUSH_SAVE", undefined);
      const now = new Date().toISOString();
      const id = `room-${roomId}`;
      const existing = customProjectsRef.current.find((p) => p.id === id && p.source === "room");
      // A cached copy may hold edits that were never saved: keep it and let the sync engine
      // push or merge it against the room.
      const data = existing?.data ?? payload.data;
      const project: SavedProject = existing
        ? {
            ...existing,
            name: payload.meta?.title || existing.name,
            allowViewerForks: payload.meta?.allowViewerForks !== false,
            // Signed out, the snapshot cannot tell editors apart: keep the known role and lock until sign-in.
            role: userProfileRef.current ? role : existing.role ?? role,
            engineLocked: userProfileRef.current ? engineLocked : existing.engineLocked
          }
        : {
            id,
            name: payload.meta?.title || roomId,
            allowViewerForks: payload.meta?.allowViewerForks !== false,
            updatedAt: payload.meta?.updatedAt || now,
            data,
            source: "room",
            roomId,
            role,
            engineLocked,
            revision: Number(payload.meta?.revision) || 0,
            etag: calculatePlanHash(payload.data),
            lastSyncedAt: now
          };
      updateProjects((list) => [project, ...list.filter((p) => p.id !== id)], true);
      // useProjectState persists and announces the active-plan change.
      activeProjectIdRef.current = id;
      optionsRef.current.setActiveProjectId(id);
      applyToEditor(data, true);
    },
    [applyToEditor, updateProjects]
  );

  const createRoomInternal = useCallback(
    async (title: string, data: JanttData | null): Promise<string | null> => {
      const o = optionsRef.current;
      if (!data) {
        o.showToast("There is no plan to share yet.", true);
        return null;
      }
      const user = userProfileRef.current;
      if (!user) {
        o.showToast("Sign in with GitHub to create a cloud room.", true);
        return null;
      }
      if (ENABLE_GITHUB_VERIFICATION_GATE && !isVerifiedUser(user, o.isCloudVerified)) {
        o.onRequireVerification?.();
        o.showToast("Verify your GitHub account to create cloud rooms.", true);
        return null;
      }
      joinSeqRef.current++; // A room opened meanwhile must not replace the new room.
      setIsProcessing(true);
      try {
        const payload = await createRoom(user, title, data);
        activateRoom(payload, payload.meta.roomId, "collaborator");
        o.showToast(`Cloud room "${payload.meta.title}" is live. Use Share to invite teammates.`);
        return payload.meta.roomId;
      } catch (err) {
        o.showToast(`Couldn't create the room: ${errorMessage(err)}`, true);
        return null;
      } finally {
        setIsProcessing(false);
      }
    },
    [activateRoom]
  );

  /** Creates a room from the current plan. Custom room ids are not supported (`roomId` is ignored). */
  const handleCreateRoom = useCallback(
    async (opts: { title: string; roomId?: string }): Promise<boolean> =>
      (await createRoomInternal(opts.title, parsedDataRef.current)) !== null,
    [createRoomInternal]
  );

  /** Creates a room from the active plan (or `dataOverride`) and returns its id. */
  const createRoomFromActive = useCallback(
    async (title?: string, dataOverride?: JanttData): Promise<string | null> => {
      const fallbackTitle = getActiveProject()?.name || "Shared Jantt Plan";
      return createRoomInternal(title || fallbackTitle, dataOverride || parsedDataRef.current);
    },
    [createRoomInternal, getActiveProject]
  );

  /**
   * Opens a room by id. Read-only: it does not add the user to the room's roster
   * (see `saveActiveRoomToMyRooms`). The role comes from the room's membership list.
   * `_secretKey` is accepted for backward compatibility and ignored.
   */
  const handleJoinRoom = useCallback(
    async (roomIdInput: string, _secretKey?: string): Promise<boolean> => {
      const o = optionsRef.current;
      const roomId = normalizeRoomId(roomIdInput);
      if (!roomId) {
        o.showToast("That room link or ID is not valid.", true);
        return false;
      }
      // Already open and live: reloading the cached copy would drop edits not yet autosaved.
      if (ctxRef.current?.roomId === roomId && getActiveProject()?.roomId === roomId) return true;
      const seq = ++joinSeqRef.current;
      setIsProcessing(true);
      try {
        const payload = await getRoom(roomId);
        // A later join (or room creation) superseded this one.
        if (seq !== joinSeqRef.current) return false;
        if (!payload?.meta || !payload.data) {
          throw new Error(`Room "${roomId}" was not found or has been deleted.`);
        }
        if (payload.meta.roomId && payload.meta.roomId !== roomId) {
          throw new Error("The room's data does not match its link.");
        }
        const { role, engineLocked } = deriveAccess(payload, userProfileRef.current);
        activateRoom(payload, roomId, role, engineLocked);
        o.showToast(`Opened room "${payload.meta.title || roomId}" (${role === "collaborator" ? "can edit" : "view only"}).`);
        return true;
      } catch (err) {
        if (seq === joinSeqRef.current) o.showToast(`Couldn't open the room: ${errorMessage(err)}`, true);
        return false;
      } finally {
        if (seq === joinSeqRef.current) setIsProcessing(false);
      }
    },
    [activateRoom, getActiveProject]
  );

  /** Adds the active room to the signed-in user's "Shared with me" list (joins as viewer). */
  const saveActiveRoomToMyRooms = useCallback(async (): Promise<boolean> => {
    const o = optionsRef.current;
    const user = userProfileRef.current;
    const ctx = ctxRef.current;
    if (!user) {
      o.showToast("Sign in with GitHub to save rooms to your account.", true);
      return false;
    }
    if (!ctx) return false;
    try {
      // joinRoomViaInvite returns the room read-only when the rules refuse the self-enrollment.
      const room = await joinRoomViaInvite(ctx.roomId, user);
      if (room.meta?.ownerUid !== user.uid && !room.members?.[user.uid]) {
        o.showToast("This room doesn't accept new members. You can still open it with its link.", true);
        return false;
      }
      o.showToast("Room saved to your rooms.");
      return true;
    } catch (err) {
      o.showToast(`Couldn't save the room: ${errorMessage(err)}`, true);
      return false;
    }
  }, []);

  /**
   * Reset for room plans: replaces the editor with the room's saved version (fetched from the
   * server, not the cached copy), discarding edits that have not reached the room. Undoable,
   * except for an older copy (held by the stale-copy prompt, or one that would be), which goes to
   * Version History instead.
   */
  const resetActiveRoomToServer = useCallback(async (): Promise<boolean> => {
    const o = optionsRef.current;
    const ctx = ctxRef.current;
    if (!ctx || !isActiveCtx(ctx)) return false;
    try {
      const payload = await getRoom(ctx.roomId);
      if (!isActiveCtx(ctx)) return false;
      if (!payload?.meta || !payload.data) throw new Error("The room was not found or has been deleted.");
      // The discarded edits must not be pushed any more.
      if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
      if (rerunRef.current?.ctx === ctx) rerunRef.current = null;
      const before = parsedDataRef.current;
      // The room state the discarded changes were made on, and whether they were held back as a
      // copy older than the cloud: read before the reset acknowledges the cloud copy.
      const startedFrom = ctx.base;
      const startedBaseHash = ctx.baseHash;
      const wasHeld = holdRef.current?.ctx === ctx;
      const ownBefore = new Map(ctx.own);
      const hash = calculatePlanHash(payload.data);
      const server = cloneData(payload.data);
      applyToEditor(server, true);
      acknowledge(ctx, payload.data, hash, Number(payload.meta.revision) || 0, server);
      clearLostEdits();
      releaseHold();
      report("in-sync", "Up to date");
      if (before && calculatePlanHash(before) !== hash) {
        if (wasHeld || !startedFrom || isOlderCopy(before, payload.data, startedFrom)) {
          // An older copy (held back by the stale-copy prompt, or one that would be), or one whose
          // starting room state is unknown: Ctrl+Z would put it back as fresh edits for everyone,
          // past the prompt, or revert others' changes with it. No undo step; the copy stays
          // recoverable in Version History.
          o.captureSnapshot(ctx.projectId, before, "Your copy before Reset loaded the cloud copy");
          o.showToast("Reset to the room's saved version. Your copy from this device is in Version History.");
        } else {
          // This device's changes among the discarded ones: other parts it did not set are an older
          // copy's, never brought back by Ctrl+Z (that copy stays in Version History).
          const mine = withOwnPartsOnly(before, startedFrom ?? server, ownBefore);
          if (mine !== before) o.captureSnapshot(ctx.projectId, before, "Your copy before Reset loaded the cloud copy");
          if (calculatePlanHash(mine) === startedBaseHash) {
            // No changes of this device were discarded, only teammates' changes came in: nothing to undo.
            o.showToast("Reset to the room's saved version.");
          } else {
            // Recorded like any local edit, so Ctrl+Z brings the discarded changes back: only those,
            // measured from the room state they were made on, so undo never reverts teammates'
            // changes that the reset brought in.
            emitUndoStep({ before: mine, after: startedFrom ?? server, standalone: true });
            o.showToast("Reset to the room's saved version. Press Ctrl+Z to undo.");
          }
        }
      } else {
        o.showToast("This plan already matches the room's saved version.");
      }
      return true;
    } catch (err) {
      if (isActiveCtx(ctx)) o.showToast(`Couldn't reload the room: ${errorMessage(err)}`, true);
      return false;
    }
  }, [acknowledge, applyToEditor, clearLostEdits, emitUndoStep, isActiveCtx, releaseHold, report]);

  /** Puts back this user's edits that merges replaced (`syncConflicts`). Undoable; returns the count. */
  const restoreSyncConflicts = useCallback((): number => {
    const o = optionsRef.current;
    const ctx = ctxRef.current;
    const current = parsedDataRef.current;
    const { ctx: owner, list } = conflictsRef.current;
    if (!ctx || owner !== ctx || !current || list.length === 0) {
      clearLostEdits();
      return 0;
    }
    if (roleRef.current !== "collaborator") {
      o.showToast("You can't edit this room right now. Your earlier version is in Version History.", true);
      return 0;
    }
    const { data, restored } = restoreLocalValues(current, list);
    clearLostEdits();
    if (restored === 0) {
      o.showToast(
        "These edits can't be restored automatically (they were changed again or removed). Your earlier version is in Version History.",
        true
      );
      return 0;
    }
    // Fresh field stamps, so the restored values win the next merge like any new edit.
    const next = stampLocalChanges(current, data, { peerId: getPeerId(), nowIso: new Date().toISOString(), syncStatusProgress: false });
    applyToEditor(next, false);
    commandBus.emit("LOCAL_COMMIT", { before: current, after: next });
    const notRestored = list.length - restored;
    o.showToast(
      `Restored ${plural(restored, "of your edits", "of your edits")}.${
        notRestored > 0 ? ` ${plural(notRestored, "other change", "other changes")} can only be recovered from Version History.` : ""
      }`
    );
    return restored;
  }, [applyToEditor, clearLostEdits]);

  /**
   * The Sync button: reads the room's cloud copy now (not the live listener's) and compares it
   * with this device's copy. Pending edits are pushed first, through the normal guarded save.
   * - "up-to-date": both are the same;
   * - "cloud-newer": the cloud changed and this device had no changes: the editor takes it
   *   (always the case for viewers, who are never asked);
   * - "local-changes": this device has changes not in the cloud. If the cloud is still the state
   *   they were made from they are uploaded now; otherwise (the cloud moved on, or the copy is
   *   older than the room) the stale-copy prompt asks what to keep.
   */
  const syncNow = useCallback(async (): Promise<CloudCheckResult> => {
    const ctx = ctxRef.current;
    const finish = (result: CloudCheckResult, message: string = CLOUD_CHECK_MESSAGES[result]) => {
      if (ctxRef.current === ctx) setCloudCheck({ result, message, at: Date.now() });
      return result;
    };
    if (!ctx || !isActiveCtx(ctx)) return finish("unavailable");
    if (connectedRef.current === false) {
      return finish("unavailable", `${CLOUD_CHECK_MESSAGES.unavailable}: you are offline. Your changes stay on this device.`);
    }
    setCloudCheck({ result: "checking", message: "Checking the cloud…", at: Date.now() });
    let timer: number | undefined;
    try {
      // Edits waiting for the debounce go out first; a save in flight settles before comparing,
      // so this device's own save is never mistaken for someone else's change.
      flushCloudSave();
      for (let i = 0; i < 5 && inFlightPromiseRef.current; i++) await inFlightPromiseRef.current;
      const payload = await Promise.race([
        getRoom(ctx.roomId),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error("the cloud did not answer in time")), SYNC_CHECK_TIMEOUT_MS);
        })
      ]);
      if (!isActiveCtx(ctx)) return finish("unavailable");
      if (!payload?.meta || !payload.data) throw new Error("The room was not found or has been deleted.");

      const cloud = payload.data;
      const cloudRevision = Number(payload.meta.revision) || 0;
      const cloudHash = calculatePlanHash(cloud);
      const local = parsedDataRef.current;
      const held = holdRef.current?.ctx === ctx;

      if (local && calculatePlanHash(local) === cloudHash) {
        if (held) releaseHold();
        acknowledge(ctx, cloud, cloudHash, cloudRevision, local);
        report("in-sync", "Up to date");
        return finish("up-to-date");
      }

      const canEdit = roleRef.current === "collaborator";
      const hasLocalChanges = Boolean(local) && (held || ctx.base === null || calculatePlanHash(local!) !== ctx.baseHash);
      if (!canEdit || !hasLocalChanges || !local) {
        // Viewers always show the cloud copy; an editor without changes takes it too.
        if (!canEdit && hasLocalChanges && local) {
          const proj = getActiveProject();
          if (proj?.role === "collaborator" && !userProfileRef.current) {
            // A signed-out editor: keep the unsaved edits until sign-in merges them.
            report("error", "Sign in to sync your unsaved changes with the room.");
            return finish("local-changes");
          }
          optionsRef.current.captureSnapshot(ctx.projectId, local, "Unsaved edits replaced by the cloud room version");
        }
        if (held) releaseHold();
        if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
        const adopted = cloneData(cloud);
        applyToEditor(adopted, true);
        acknowledge(ctx, cloud, cloudHash, cloudRevision, adopted);
        report("in-sync", "Updated from the cloud");
        return finish("cloud-newer");
      }

      const reason: StaleCopyReason | null = held
        ? holdRef.current!.reason
        : ctx.base === null
        ? "unknown-base"
        : isOlderCopy(local, cloud, ctx.base)
        ? "older-copy"
        : cloudHash !== ctx.baseHash
        ? "both-changed"
        : null;
      if (reason) {
        holdStaleCopy(ctx, cloud, cloudRevision, reason);
        return finish("local-changes");
      }

      // The cloud is still the state these edits were made from: upload them now.
      ctx.revision = Math.max(ctx.revision, cloudRevision);
      clearRetry();
      void runSaveRef.current(ctx, local);
      return finish("local-changes", `${CLOUD_CHECK_MESSAGES["local-changes"]}: saving them now`);
    } catch (err) {
      return finish("unavailable", `${CLOUD_CHECK_MESSAGES.unavailable}: ${errorMessage(err)}`);
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  }, [acknowledge, applyToEditor, clearRetry, flushCloudSave, getActiveProject, holdStaleCopy, isActiveCtx, releaseHold, report]);

  /**
   * The stale-copy prompt's choices:
   * - "cloud": discards this device's changes and loads the cloud copy (the discarded copy goes
   *   to Version History);
   * - "mine": applies this device's changes onto the latest cloud copy as new edits, through the
   *   stamped merge (never a blind overwrite): tasks it removed are recorded as deletions, other
   *   people's changes to anything else are kept. Of a copy held as older than the cloud or of
   *   unknown origin, only the task changes the prompt listed are applied; one undo step takes
   *   back this device's changes only;
   * - "cancel": closes the prompt and changes nothing; the copy stays held (not pushed) until
   *   the person syncs again.
   */
  const resolveStaleCopy = useCallback(
    (choice: StaleCopyChoice) => {
      const o = optionsRef.current;
      const hold = holdRef.current;
      const ctx = ctxRef.current;
      if (!hold || !ctx || hold.ctx !== ctx || !isActiveCtx(ctx)) {
        releaseHold();
        return;
      }
      if (choice === "cancel") {
        promptOpenRef.current = false;
        setStaleCopyPrompt(null);
        report("conflict", HOLD_CANCELLED_MESSAGE);
        return;
      }

      const local = parsedDataRef.current;
      if (pendingSaveRef.current?.ctx === ctx) pendingSaveRef.current = null;
      if (rerunRef.current?.ctx === ctx) rerunRef.current = null;
      const canEdit = roleRef.current === "collaborator";
      if (choice === "cloud" || !local || !canEdit) {
        if (local) o.captureSnapshot(ctx.projectId, local, "Your copy before you chose the cloud copy");
        releaseHold();
        const adopted = cloneData(hold.cloud);
        applyToEditor(adopted, true);
        acknowledge(ctx, hold.cloud, hold.cloudHash, hold.cloudRevision, adopted);
        clearLostEdits();
        report("in-sync", "Up to date");
        o.showToast(
          canEdit
            ? "Loaded the cloud copy. Your copy from this device is in Version History."
            : "You can only view this room, so it shows the cloud copy.",
          !canEdit
        );
        return;
      }

      // Keep my changes: stamp them as new edits against the state they were made from (the
      // cloud copy when unknown), then merge them onto the latest cloud copy.
      // The prompt lists task changes only. A copy held as older than the cloud, or of unknown
      // origin, may hold older plan settings, categories, people or notes, and nothing tells those
      // from edits (they carry no field stamps): they stay the cloud's, as the prompt says
      // ("Everything else in the cloud stays as it is"), and the copy goes to Version History.
      // Changes made on top of a known room state ("both-changed") merge like any edit, their
      // other parts only where this device set them (see withOwnPartsOnly).
      const tasksOnly = hold.reason !== "both-changed";
      const startedFrom = ctx.base ?? hold.cloud;
      const mine = stampLocalChanges(startedFrom, tasksOnly || !ctx.base ? local : keepOwnParts(ctx, local, ctx.base), {
        peerId: getPeerId(),
        nowIso: new Date().toISOString(),
        syncStatusProgress: false
      });
      const merge = reconcilePlans(ctx.base, tasksOnly ? withTasksOf(hold.cloud, mine) : mine, hold.cloud, {
        clientId: clientId()
      });
      // The person chose their changes: a task value both sides changed is theirs, whatever order
      // the merge gives the two stamps (a teammate's clock may run fast). They are applied as new
      // edits of the cloud copy, stamped after the cloud's values they replace, so the room does
      // not refuse them as older and ask again.
      const kept = restoreLocalValues(merge.mergedData, merge.conflicts.filter((c) => c.type === "task_field")).data;
      const merged = stampLocalChanges(hold.cloud, kept, { peerId: getPeerId(), nowIso: new Date().toISOString(), syncStatusProgress: false });
      const otherPartsLeft = tasksOnly && otherPartsDiffer(local, hold.cloud);
      if (otherPartsLeft) o.captureSnapshot(ctx.projectId, local, "Your copy before Keep my changes (only its task changes were applied)");
      releaseHold();
      carryOwnParts(ctx.own, merged);
      acknowledge(ctx, hold.cloud, hold.cloudHash, hold.cloudRevision, merged);
      applyToEditor(merged, true);
      // One undo step that takes back this device's changes only: recorded from the cloud copy they
      // were applied to, never from the held copy (that step would hold the teammates' changes the
      // merge brought in, and undoing it would revert their work for everyone).
      emitUndoStep({ before: hold.cloud, after: merged, standalone: true });
      report("syncing", "Saving your changes to the cloud…");
      if (otherPartsLeft) {
        o.showToast(
          "Saving your task changes. Other changes in your copy (plan settings, categories, people or notes) were not applied: your copy is in Version History."
        );
      }
      void runSaveRef.current(ctx, merged);
    },
    [acknowledge, applyToEditor, clearLostEdits, clientId, emitUndoStep, isActiveCtx, keepOwnParts, releaseHold, report]
  );

  /** The room state (`etag`, `revision`) this tab's copy of a room plan descends from, if known. */
  const getAcknowledgedState = useCallback(
    (projectId: string): { etag: string | null; revision: number } | null => ackStateRef.current.get(projectId) ?? null,
    []
  );

  /**
   * @deprecated Edit keys no longer grant access; editing rights come from the room owner.
   * Re-checks the current access and explains how to get edit rights.
   */
  const handleUnlockCollaborator = useCallback(
    async (_secretKey?: string): Promise<void> => {
      const o = optionsRef.current;
      if (!userProfileRef.current) {
        o.showToast("Sign in with GitHub to edit. The room owner grants edit access.", true);
        return;
      }
      const ctx = ctxRef.current;
      const snap = lastSnapshotRef.current;
      if (ctx && snap && snap.roomId === ctx.roomId) applyAccess(ctx, snap.room);
      if (roleRef.current !== "collaborator") {
        o.showToast("Ask the room owner to make you an Editor from their Share dialog.");
      }
    },
    [applyAccess]
  );

  // Open the room link this page was opened with, once auth has settled.
  useEffect(() => {
    if (isLoadingAuth) return;
    const link = deepLinkRef.current;
    if (!link) return;
    deepLinkRef.current = null;
    const activeRoom = getActiveProject()?.roomId ?? null;
    if (!link.roomId) {
      optionsRef.current.showToast("This room link is not valid.", true);
      syncRoomUrl(activeRoom, false);
      return;
    }
    if (activeRoom === link.roomId) return;
    void handleJoinRoom(link.roomId).then((ok) => {
      if (!ok) syncRoomUrl(getActiveProject()?.roomId ?? null, false);
    });
  }, [isLoadingAuth, getActiveProject, handleJoinRoom]);

  // In-page navigation to another room link (back/forward, hash links).
  useEffect(() => {
    const onPopState = () => {
      const link = readRoomDeepLink(window.location.search);
      if (!link?.roomId || link.roomId === getActiveProject()?.roomId) return;
      void handleJoinRoom(link.roomId);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [getActiveProject, handleJoinRoom]);

  return {
    showRoomModal,
    setShowRoomModal,
    isProcessing,
    syncStatus,
    syncMessage,
    lastSyncTime,
    activeRoomId,
    activeRoomRole,
    isPendingLoginEditor,
    /** True when the signed-in user is the owner or on the active room's member list. */
    isActiveRoomMember,
    /** True when the owner or an editor views an engine-owned room (view only for everyone). */
    isEngineLockedEditor: Boolean(activeRoomId && userProfile && activeProj?.engineLocked),
    activeSecretKey,
    onlineUsers,
    allowViewerForks: !activeRoomId || activeProj?.allowViewerForks !== false,
    handleCreateRoom,
    handleJoinRoom,
    handleUnlockCollaborator,
    createRoomFromActive,
    saveActiveRoomToMyRooms,
    retryCloudSave,
    flushCloudSave,
    /** Edits of this user that merges with teammates' changes replaced (newest last). */
    syncConflicts,
    restoreSyncConflicts,
    dismissSyncConflicts: clearLostEdits,
    resetActiveRoomToServer,
    /** The Sync button: compares with the cloud copy now (see `syncNow`). */
    syncNow,
    /** Result of the last Sync check, for the button. */
    cloudCheck,
    /** Open while this device's copy is held back from the cloud until the person chooses. */
    staleCopyPrompt,
    resolveStaleCopy,
    getAcknowledgedState
  };
}
