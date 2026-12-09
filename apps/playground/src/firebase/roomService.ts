import {
  ref,
  get,
  update,
  onValue,
  runTransaction,
  increment,
  type Unsubscribe
} from "firebase/database";
import type { JanttData } from "@jantt/core";
import {
  calculatePlanHash,
  validate,
  purgeTombstones,
  readTimestamp,
  reconcilePlans,
  generateRoomId
} from "@jantt/core";
import { getTrustedAvatarUrl, isValidRoomId } from "../room-storage";
import { AppIssue, notice, type NoticeDetail } from "../notices";
import { auth, rtdb, isPermissionDeniedError } from "./firebaseConfig";
import {
  StaleCopyError,
  compareGuardStamps,
  findMergeOverwrites,
  findOlderTaskValues,
  findRevivedTasks,
  findStaleDeletions,
  findUntombstonedDrops,
  hasMergeOverwrites,
  isOlderCopy,
  withRoomOtherPartValues
} from "./stale-copy-guard";

export {
  StaleCopyError,
  isStaleCopyError,
  findOlderTaskValues,
  findRevivedTasks,
  findStaleDeletions,
  findUntombstonedDrops
} from "./stale-copy-guard";
export type { StaleCopyReason, StaleCopyDetails } from "./stale-copy-guard";
import {
  validateRoomMetadata,
  validateRoomMember,
  validateRoomTeam,
  validateUserProfile,
  normalizeUsername,
  encodePlanForRtdb,
  decodePlanFromRtdb,
  type UserProfile,
  type RoomMember,
  type RoomMemberRole,
  type RoomMetadata,
  type UserRoomPointer,
  type FullRoomPayload,
  type RoomTeam
} from "./dtos";

import { sanitizeRoomPlan } from "./room-plan-sanitize";
export { sanitizeRoomPlan } from "./room-plan-sanitize";

/** Field limits mirror database.rules.json (titles and team names 200, display names 256). */
const MAX_TITLE_LENGTH = 200;
const MAX_NAME_LENGTH = 256;
/** A save that has not settled by then is reported to the caller (usually: the client is offline). */
const SAVE_TIMEOUT_MS = 20000;
/** RTDB rejects keys containing `. # $ [ ] /` or ASCII control characters. */
const FORBIDDEN_KEY_CHARS = /[.#$[\]\/\u0000-\u001f\u007f]/;

function isSafeKey(key: unknown): key is string {
  return typeof key === "string" && key.length > 0 && key.length <= 128 && !FORBIDDEN_KEY_CHARS.test(key);
}

/**
 * Rejects anything but a well-formed room id (the format `generateRoomId` produces) before any
 * request is made, so ids taken from links can never address another RTDB path ("x/members/y").
 */
function assertRoomId(roomId: string): void {
  if (!isValidRoomId(roomId)) {
    // i18n: asserted by tests
    throw new AppIssue(notice("services.room.invalidRoomId"));
  }
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

async function readValue<T>(path: string): Promise<T | null> {
  const snap = await get(ref(rtdb, path));
  return snap.exists() ? (snap.val() as T) : null;
}

/**
 * Builds a member record without `undefined` fields (RTDB rejects them). Avatars other than
 * GitHub-hosted images are left out, as the rules reject them.
 */
function buildMember(
  user: Pick<UserProfile, "uid" | "username" | "displayName" | "photoURL">,
  role: RoomMemberRole,
  joinedAt: string,
  team?: { id: string; name: string }
): RoomMember {
  const member: RoomMember = {
    uid: user.uid,
    username: user.username,
    displayName: clip(user.displayName || user.username, MAX_NAME_LENGTH),
    role,
    joinedAt
  };
  const photoURL = getTrustedAvatarUrl(user.photoURL);
  if (photoURL) member.photoURL = photoURL;
  if (team) {
    member.teamId = team.id;
    member.teamName = clip(team.name, MAX_TITLE_LENGTH);
  }
  return member;
}

function buildSharedPointer(
  roomId: string,
  meta: RoomMetadata,
  role: RoomMemberRole,
  updatedAt: string
): UserRoomPointer {
  return {
    roomId,
    title: clip(meta.title || "", MAX_TITLE_LENGTH),
    ownerUid: meta.ownerUid,
    ownerUsername: meta.ownerUsername || "",
    role,
    createdAt: meta.createdAt || updatedAt,
    updatedAt
  };
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value as object).length === 0;
}

/**
 * Deep equality over JSON plan data that treats the values RTDB drops on write
 * (null, empty arrays, empty objects) as absent, so a round-tripped plan equals its source.
 */
function isSamePlanData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (isEmptyValue(a) && isEmptyValue(b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => isSamePlanData(item, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of Object.keys(left)) {
    if (!isSamePlanData(left[key], right[key])) return false;
  }
  for (const key of Object.keys(right)) {
    if (!(key in left) && !isEmptyValue(right[key])) return false;
  }
  return true;
}

function withTimeout<T>(promise: Promise<T>, ms: number, detail: NoticeDetail): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AppIssue(detail)), ms);
  });
  // The underlying work keeps running after a timeout; keep its late rejection from going unhandled.
  promise.catch(() => {});
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function warnListenerError(error: Error): void {
  console.warn("[roomService] Realtime listener cancelled:", error.message);
}

/** Rooms whose legacy edit key this session already asked the database to delete. */
const scrubbedLegacySecrets = new Set<string>();

/**
 * Rooms created by older builds keep an edit key in their world-readable meta. It grants nothing,
 * so it never leaves this module, and the owner's client deletes it (an owner-only write) the
 * first time it opens the room in a session.
 */
function withoutLegacySecret(roomId: string, meta: RoomMetadata): RoomMetadata {
  if (meta.secretKey === undefined) return meta;
  if (meta.ownerUid && meta.ownerUid === auth.currentUser?.uid && !scrubbedLegacySecrets.has(roomId)) {
    scrubbedLegacySecrets.add(roomId);
    update(ref(rtdb, `rooms/${roomId}/meta`), { secretKey: null }).catch((err) => {
      console.warn(`[roomService] Could not remove the legacy edit key of room "${roomId}":`, err);
    });
  }
  const { secretKey: _legacyKey, ...rest } = meta;
  return rest;
}

/** How long a room read keeps listening to the plan, so the live listener that follows reuses it. */
const ROOM_READ_HOLD_MS = 15000;

/**
 * Reads a value through a listener that stays attached for `holdMs` after the first answer. A
 * one-off read drops the value from the client cache at once, so opening the room right after it
 * (`listenToRoom`) would download the whole plan a second time; within the hold it is reused.
 */
function readValueHeld<T>(path: string, holdMs = ROOM_READ_HOLD_MS): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    let settled = false;
    let stop: Unsubscribe | null = null;
    let stopEarly = false;
    stop = onValue(
      ref(rtdb, path),
      (snap) => {
        if (settled) return;
        settled = true;
        resolve(snap.exists() ? (snap.val() as T) : null);
        setTimeout(() => stop?.(), holdMs);
      },
      (error) => {
        if (settled) return;
        settled = true;
        stopEarly = true;
        reject(error);
      }
    );
    // A cancelled listener is already detached; nothing to hold.
    if (stopEarly) stop = null;
  });
}

/**
 * Reads a room as separate meta/members/data reads (never the room root, which also holds
 * presence). A node without `meta` is not a room (e.g. a stray presence write) and yields null.
 */
async function fetchRoom(roomId: string): Promise<FullRoomPayload | null> {
  assertRoomId(roomId);
  const [meta, members, data] = await Promise.all([
    readValue<RoomMetadata>(`rooms/${roomId}/meta`),
    readValue<Record<string, RoomMember>>(`rooms/${roomId}/members`),
    readValueHeld<JanttData>(`rooms/${roomId}/data`)
  ]);
  if (!meta) return null;
  return {
    meta: withoutLegacySecret(roomId, meta),
    members: members || {},
    data: (data ? decodePlanFromRtdb(data) : undefined) as JanttData
  };
}

/**
 * Creates a brand new Cloud Room and registers it atomically under user's owned rooms.
 * Rooms carry no shared secret: editor access is granted by the owner per member.
 */
export async function createRoom(
  user: UserProfile,
  title: string,
  initialData: JanttData
): Promise<FullRoomPayload> {
  const userValidation = validateUserProfile(user);
  if (!userValidation.valid) {
    throw new AppIssue(userValidation.error || notice("services.room.invalidUserProfile"));
  }

  const validation = validate(initialData);
  if (!validation.valid) {
    const issue = validation.errors[0];
    throw new AppIssue(notice("services.room.invalidPlanData", { message: issue ? notice(`editor.diagnostics.${issue.code}`) : notice("services.room.validationFailed") }));
  }

  const roomId = generateRoomId();
  const now = new Date().toISOString();
  const sanitizedData = sanitizeRoomPlan(initialData);
  const taskCount = sanitizedData.tasks?.length || 0;
  const noteCount = sanitizedData.notes?.length || 0;

  const meta: RoomMetadata = {
    roomId,
    title: clip(title.trim() || initialData.meta?.title?.trim() || "New Project Room", MAX_TITLE_LENGTH),
    ownerUid: user.uid,
    ownerUsername: user.username,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    contentHash: calculatePlanHash(sanitizedData),
    taskCount,
    noteCount,
    theme: "noir"
  };

  const metaValidation = validateRoomMetadata(meta);
  if (!metaValidation.valid) {
    throw new AppIssue(metaValidation.error || notice("services.room.invalidRoomMetadata"));
  }

  const ownerMember = buildMember(user, "owner", now);
  const ownerMemberValidation = validateRoomMember(ownerMember);
  if (!ownerMemberValidation.valid) {
    throw new AppIssue(ownerMemberValidation.error || notice("services.room.invalidOwnerMember"));
  }

  const ownerPointer: UserRoomPointer = {
    ...buildSharedPointer(roomId, meta, "owner", now),
    taskCount,
    noteCount
  };

  await update(ref(rtdb), {
    [`rooms/${roomId}/meta`]: meta,
    [`rooms/${roomId}/members/${user.uid}`]: ownerMember,
    [`rooms/${roomId}/data`]: encodePlanForRtdb(sanitizedData),
    [`user_rooms/${user.uid}/owned/${roomId}`]: ownerPointer
  });

  return {
    meta,
    members: { [user.uid]: ownerMember },
    data: sanitizedData
  };
}

/**
 * Shares an existing room with a teammate by their UserProfile (owner action).
 * Re-sharing with an existing member replaces their record and detaches it from any team.
 */
export async function shareRoomWithUser(
  roomId: string,
  targetUser: UserProfile,
  role: "editor" | "viewer" = "editor"
): Promise<RoomMember> {
  assertRoomId(roomId);
  if (!isSafeKey(targetUser?.uid)) {
    throw new AppIssue(notice("services.room.invalidUser"));
  }
  const meta = await readValue<RoomMetadata>(`rooms/${roomId}/meta`);
  if (!meta) {
    throw new AppIssue(notice("services.room.roomNotExist"));
  }
  if (targetUser.uid === meta.ownerUid) {
    throw new AppIssue(notice("services.room.ownerFullAccess"));
  }

  const now = new Date().toISOString();
  const newMember = buildMember(targetUser, role, now);
  const newMemberValidation = validateRoomMember(newMember);
  if (!newMemberValidation.valid) {
    throw new AppIssue(newMemberValidation.error || notice("services.room.invalidMemberData"));
  }

  await update(ref(rtdb), {
    [`rooms/${roomId}/members/${targetUser.uid}`]: newMember,
    [`rooms/${roomId}/banned/${targetUser.uid}`]: null,
    [`user_rooms/${targetUser.uid}/shared/${roomId}`]: buildSharedPointer(roomId, meta, role, now)
  });
  return newMember;
}

/**
 * Shares a room with a team in bulk (owner action).
 *
 * Only real accounts are enrolled: an entry is added when its uid owns its claimed username
 * (`usernames/<name>`). The owner and existing members keep their current records, so removing
 * the team later never removes individually invited people.
 */
export async function shareRoomWithTeam(
  roomId: string,
  team: { id: string; name: string; color?: string },
  membersToAdd: UserProfile[],
  role: "editor" | "viewer" = "editor"
): Promise<{ added: string[]; skipped: string[] }> {
  assertRoomId(roomId);
  // The rules key teams by their id (`teams/{id}.id === id`).
  if (!isSafeKey(team?.id) || !team.name?.trim()) {
    throw new AppIssue(notice("services.room.invalidTeam"));
  }

  const [meta, existingMembers] = await Promise.all([
    readValue<RoomMetadata>(`rooms/${roomId}/meta`),
    readValue<Record<string, RoomMember>>(`rooms/${roomId}/members`)
  ]);
  if (!meta) {
    throw new AppIssue(notice("services.room.roomNotExist"));
  }
  const members = existingMembers || {};

  const people = membersToAdd.filter((u): u is UserProfile => Boolean(u && isSafeKey(u.uid)));
  const alreadyIn = people.filter((u) => u.uid === meta.ownerUid || Boolean(members[u.uid]));
  const candidates = people
    .filter((u) => !alreadyIn.includes(u))
    .map((u) => ({ source: u, handle: normalizeUsername(u.username || "") }));
  const claimedBy = await Promise.all(
    candidates.map(({ handle }) =>
      // An unreadable claim counts as unverified: that person is reported in `skipped`.
      handle ? readValue<string>(`usernames/${handle}`).catch(() => null) : Promise.resolve(null)
    )
  );
  const verified = candidates.filter((_, i) => claimedBy[i] === candidates[i].source.uid);
  // Member records must carry the handle the account actually claimed.
  const resolved = verified.map(({ source, handle }) => ({ ...source, username: handle }));
  const verifiedSources = verified.map(({ source }) => source);
  const skipped = membersToAdd
    .filter((u) => !verifiedSources.includes(u) && !alreadyIn.includes(u))
    .map((u) => u?.username || u?.displayName || "unknown");

  if (resolved.length === 0 && alreadyIn.length === 0) {
    throw new AppIssue(notice("services.room.noTeamAccounts", { name: team.name }));
  }

  const now = new Date().toISOString();
  const listed = [...alreadyIn, ...resolved];
  const roomTeam: RoomTeam = {
    id: team.id,
    name: clip(team.name.trim(), MAX_TITLE_LENGTH),
    memberUids: listed.map((m) => m.uid),
    // Existing members are listed under the handle on their record; RTDB rejects undefined.
    memberUsernames: listed.map((m) => members[m.uid]?.username || m.username || ""),
    role,
    addedAt: now
  };
  if (team.color) roomTeam.color = team.color;

  const teamValidation = validateRoomTeam(roomTeam);
  if (!teamValidation.valid) {
    throw new AppIssue(teamValidation.error || notice("services.room.invalidRoomTeam"));
  }

  const updates: Record<string, unknown> = {
    [`rooms/${roomId}/teams/${team.id}`]: roomTeam
  };
  for (const user of resolved) {
    updates[`rooms/${roomId}/members/${user.uid}`] = buildMember(user, role, now, team);
    updates[`rooms/${roomId}/banned/${user.uid}`] = null;
    updates[`user_rooms/${user.uid}/shared/${roomId}`] = buildSharedPointer(roomId, meta, role, now);
  }

  await update(ref(rtdb), updates);
  return { added: resolved.map((u) => u.username), skipped };
}

/**
 * Removes an entire team from a room while protecting independent members and the room owner.
 * People who are also listed by another team keep their access through that team.
 */
export async function removeTeamFromRoom(
  roomId: string,
  teamId: string
): Promise<void> {
  assertRoomId(roomId);
  if (!isSafeKey(teamId)) {
    throw new AppIssue(notice("services.room.invalidTeam"));
  }
  const [teams, members, meta] = await Promise.all([
    readValue<Record<string, RoomTeam>>(`rooms/${roomId}/teams`),
    readValue<Record<string, RoomMember>>(`rooms/${roomId}/members`),
    readValue<RoomMetadata>(`rooms/${roomId}/meta`)
  ]);
  const team = teams?.[teamId];
  const otherTeams = Object.entries(teams || {})
    .filter(([id, t]) => id !== teamId && Array.isArray(t?.memberUids))
    .map(([id, t]) => ({ ...t, id }));
  const now = new Date().toISOString();

  const updates: Record<string, unknown> = {
    [`rooms/${roomId}/teams/${teamId}`]: null
  };

  if (team && Array.isArray(team.memberUids)) {
    for (const uid of team.memberUids) {
      // Never remove the owner, and only remove members whose access came from this team.
      if (!isSafeKey(uid) || uid === meta?.ownerUid || members?.[uid]?.teamId !== teamId) continue;
      const stillCovered = meta ? otherTeams.find((t) => t.memberUids.includes(uid)) : undefined;
      if (meta && stillCovered) {
        // Access now comes from the other team, so its role applies.
        const role = stillCovered.role === "editor" ? "editor" : "viewer";
        updates[`rooms/${roomId}/members/${uid}/teamId`] = stillCovered.id;
        updates[`rooms/${roomId}/members/${uid}/teamName`] = clip(stillCovered.name || stillCovered.id, MAX_TITLE_LENGTH);
        updates[`rooms/${roomId}/members/${uid}/role`] = role;
        updates[`user_rooms/${uid}/shared/${roomId}`] = buildSharedPointer(roomId, meta, role, now);
      } else {
        updates[`rooms/${roomId}/members/${uid}`] = null;
        updates[`user_rooms/${uid}/shared/${roomId}`] = null;
      }
    }
  }

  await update(ref(rtdb), updates);
}

/**
 * Removes a member from a room (owner action, or a member removing themselves).
 * When the owner removes someone, the person is also banned from re-adding themselves
 * through the room link; sharing with them again lifts the ban.
 */
export async function removeMemberFromRoom(
  roomId: string,
  targetUid: string
): Promise<void> {
  assertRoomId(roomId);
  if (!isSafeKey(targetUid)) {
    throw new AppIssue(notice("services.room.invalidMember"));
  }
  const ownerUid = await readValue<string>(`rooms/${roomId}/meta/ownerUid`);
  if (ownerUid && ownerUid === targetUid) {
    throw new AppIssue(notice("services.room.ownerCannotBeRemoved"));
  }
  const updates: Record<string, true | null> = {
    [`rooms/${roomId}/members/${targetUid}`]: null,
    [`user_rooms/${targetUid}/shared/${roomId}`]: null
  };
  if (ownerUid && ownerUid === auth.currentUser?.uid) {
    updates[`rooms/${roomId}/banned/${targetUid}`] = true;
  }
  await update(ref(rtdb), updates);
}

/**
 * Updates a member's role (editor vs viewer). Fails instead of creating a partial member
 * record when the person already left, and rewrites their full room pointer.
 */
export async function updateMemberRole(
  roomId: string,
  targetUid: string,
  newRole: "editor" | "viewer"
): Promise<void> {
  assertRoomId(roomId);
  if (!isSafeKey(targetUid)) {
    throw new AppIssue(notice("services.room.invalidMember"));
  }
  const [meta, member] = await Promise.all([
    readValue<RoomMetadata>(`rooms/${roomId}/meta`),
    readValue<RoomMember>(`rooms/${roomId}/members/${targetUid}`)
  ]);
  if (!meta) {
    throw new AppIssue(notice("services.room.roomNotExist"));
  }
  if (meta.ownerUid === targetUid) {
    throw new AppIssue(notice("services.room.ownerRoleLocked"));
  }
  if (!member) {
    throw new AppIssue(notice("services.room.memberNotFound"));
  }

  await update(ref(rtdb), {
    [`rooms/${roomId}/members/${targetUid}/role`]: newRole,
    [`user_rooms/${targetUid}/shared/${roomId}`]: buildSharedPointer(
      roomId,
      meta,
      newRole,
      new Date().toISOString()
    )
  });
}

/**
 * Allows a shared member to voluntarily leave a room.
 */
export async function leaveRoom(
  roomId: string,
  userUid: string
): Promise<void> {
  await removeMemberFromRoom(roomId, userUid);
}

/**
 * Completely deletes a room (Owner action), cascading removal across all members' indexes.
 * If the room is already gone, only the caller's stale pointers are pruned.
 */
export async function deleteRoom(
  roomId: string,
  ownerUid: string
): Promise<void> {
  assertRoomId(roomId);
  const [ownerOfRecord, members, teams] = await Promise.all([
    readValue<string>(`rooms/${roomId}/meta/ownerUid`),
    readValue<Record<string, RoomMember>>(`rooms/${roomId}/members`),
    readValue<Record<string, RoomTeam>>(`rooms/${roomId}/teams`)
  ]);

  const updates: Record<string, null> = {
    [`user_rooms/${ownerUid}/owned/${roomId}`]: null,
    [`user_rooms/${ownerUid}/shared/${roomId}`]: null
  };

  if (ownerOfRecord) {
    if (ownerOfRecord !== ownerUid) {
      throw new AppIssue(notice("services.room.onlyOwnerDelete"));
    }
    updates[`rooms/${roomId}`] = null;

    const memberUids = new Set(Object.keys(members || {}));
    for (const team of Object.values(teams || {})) {
      for (const uid of Array.isArray(team?.memberUids) ? team.memberUids : []) {
        memberUids.add(uid);
      }
    }
    for (const uid of memberUids) {
      if (uid !== ownerUid && isSafeKey(uid)) {
        updates[`user_rooms/${uid}/shared/${roomId}`] = null;
      }
    }
  }

  await update(ref(rtdb), updates);
}

/**
 * Opens a room for a signed-in user, enrolling them as a viewer if they are not a member yet.
 *
 * Editor access is granted only by the owner (`shareRoomWithUser` / `updateMemberRole`); the
 * database rules reject self-assigned editor roles, so invite keys no longer elevate access
 * (`_secretKey` is accepted for backward compatibility and ignored). When the rules refuse
 * self-enrollment the readable room is still returned, read-only.
 */
export async function joinRoomViaInvite(
  roomId: string,
  user: UserProfile,
  _secretKey?: string
): Promise<FullRoomPayload> {
  const room = await fetchRoom(roomId);
  if (!room) {
    throw new AppIssue(notice("services.room.roomDeleted", { id: roomId }));
  }

  const isOwner = room.meta.ownerUid === user.uid;
  if (!isOwner && !room.members[user.uid]) {
    const now = new Date().toISOString();
    const member = buildMember(user, "viewer", now);
    try {
      await update(ref(rtdb), {
        [`rooms/${roomId}/members/${user.uid}`]: member,
        [`user_rooms/${user.uid}/shared/${roomId}`]: buildSharedPointer(roomId, room.meta, "viewer", now)
      });
      room.members = { ...room.members, [user.uid]: member };
    } catch (err) {
      if (!isPermissionDeniedError(err)) throw err;
      console.warn(`[roomService] Room "${roomId}" does not accept self-enrollment; opening it read-only.`);
    }
  }

  return room;
}

/**
 * Fetches a full room payload by Room ID (accessible by any visitor with room link).
 * Read-only for everyone except the owner of a legacy room (see `withoutLegacySecret`).
 */
export async function getRoom(roomId: string): Promise<FullRoomPayload | null> {
  return fetchRoom(roomId);
}

/**
 * Renames a room (owner action) and returns the stored title. Room lists read titles from the
 * live room meta (`listenToUserRooms`), so only the meta title and the owner's own pointer are
 * written; members' pointers keep their old title only as an offline fallback.
 */
export async function renameRoom(
  roomId: string,
  title: string,
  user: Pick<UserProfile, "uid">
): Promise<string> {
  assertRoomId(roomId);
  const nextTitle = clip(typeof title === "string" ? title.trim() : "", MAX_TITLE_LENGTH);
  if (!nextTitle) {
    throw new AppIssue(notice("services.room.emptyName"));
  }
  const [ownerUid, pointer] = await Promise.all([
    readValue<string>(`rooms/${roomId}/meta/ownerUid`),
    readValue<UserRoomPointer>(`user_rooms/${user.uid}/owned/${roomId}`)
  ]);
  if (!ownerUid) {
    throw new Error(ROOM_GONE_MESSAGE);
  }
  if (ownerUid !== user.uid) {
    throw new AppIssue(notice("services.room.onlyOwnerRename"));
  }

  const updates: Record<string, string> = { [`rooms/${roomId}/meta/title`]: nextTitle };
  // Writing a title alone into a missing pointer would create a partial record the rules reject.
  if (pointer) updates[`user_rooms/${user.uid}/owned/${roomId}/title`] = nextTitle;
  await update(ref(rtdb), updates);
  return nextTitle;
}

/** Bumps the revision and refreshes the derived meta leaves after a data commit. */
async function stampRoomMeta(roomId: string, data: JanttData): Promise<number> {
  await update(ref(rtdb, `rooms/${roomId}/meta`), {
    revision: increment(1),
    contentHash: calculatePlanHash(data),
    updatedAt: new Date().toISOString(),
    taskCount: data.tasks?.length || 0,
    noteCount: data.notes?.length || 0
  });
  return (await readValue<number>(`rooms/${roomId}/meta/revision`)) || 1;
}

const EDIT_DENIED_MESSAGE = "Permission denied: You do not have edit access to this room.";
const ROOM_GONE_MESSAGE = "This room no longer exists. It may have been deleted by its owner.";
/** A permission denial (callers do not retry it): the rules refuse every client write to such a room. */
const ENGINE_OWNED_MESSAGE = "Permission denied: this room is updated automatically and is view only.";

/**
 * Fails fast, before any write, unless `uid` may edit the room: the owner is `meta.ownerUid`
 * and editors hold a member record with role "editor" (the same test the rules apply).
 * Reads are served from the live listener cache when the room is open.
 */
async function assertCanEdit(roomId: string, uid: string): Promise<void> {
  const [ownerUid, role, engineOwned] = await Promise.all([
    readValue<string>(`rooms/${roomId}/meta/ownerUid`),
    readValue<string>(`rooms/${roomId}/members/${uid}/role`),
    readValue<boolean>(`rooms/${roomId}/meta/engineOwned`)
  ]);
  if (!ownerUid) throw new Error(ROOM_GONE_MESSAGE);
  if (engineOwned === true) throw new Error(ENGINE_OWNED_MESSAGE);
  if (ownerUid !== uid && role !== "editor") throw new Error(EDIT_DENIED_MESSAGE);
}

async function readRevisionSafely(roomId: string): Promise<number> {
  try {
    return (await readValue<number>(`rooms/${roomId}/meta/revision`)) || 1;
  } catch {
    // The save itself succeeded; the revision only orders later saves, and 1 is its floor.
    return 1;
  }
}

/** Why the stale-copy guard refused a save: the room's plan, and the tasks (or notes) the copy would drop, revert or revive. */
interface Refusal {
  remote: JanttData;
  dropped: string[];
  older: string[];
  revived: string[];
  revivedNotes?: string[];
}

type DeletionRecord = { deletedAt: string; entityType?: string };
type RecordKind = "task" | "note";

/** Ids of the tasks, or the notes, of `plan`: live and soft-deleted alike. */
function recordIds(plan: JanttData, kind: RecordKind): Set<string> {
  const list: unknown = kind === "note" ? plan.notes : plan.tasks;
  const ids = new Set<string>();
  for (const item of Array.isArray(list) ? list : []) {
    const id = (item as { id?: unknown } | null)?.id;
    if (typeof id === "string") ids.add(id);
  }
  return ids;
}

/**
 * `copy` with the room's deletion records of the tasks and notes it does not have at all (neither
 * live nor soft-deleted): each tombstone of `remote` (`meta.tombstones`), and each soft-deleted
 * (`_deleted`) task or note of `remote` as a tombstone dated when it was deleted. Of two tombstones
 * of the same record the later deletion is kept, in the stale-copy guard's order
 * (`compareGuardStamps`, so a deletion stamped by a fast clock stays the later).
 *
 * Deletion records are not content (`calculatePlanHash` leaves them out), so a copy from before a
 * task existed looks just like the room and holds no deletion of it. Written as it is, it would
 * erase the room's tombstone, and a later older copy that still has the task would then bring it
 * back without the guard seeing it. Deletions the merges no longer keep (older than the retention
 * of `purgeTombstones`, or without a date) are not carried.
 */
function withRoomDeletions(copy: JanttData, remote: JanttData): JanttData {
  const held: Record<RecordKind, Set<string>> = { task: recordIds(copy, "task"), note: recordIds(copy, "note") };
  const carried: Record<string, DeletionRecord> = {};
  const offer = (id: string, record: DeletionRecord) => {
    const other = carried[id];
    if (!other || compareGuardStamps(record.deletedAt, other.deletedAt) > 0) carried[id] = record;
  };

  const roomTombstones = remote.meta?.tombstones as Record<string, unknown> | undefined;
  if (roomTombstones && typeof roomTombstones === "object") {
    for (const [id, record] of Object.entries(roomTombstones)) {
      if (!record || typeof record !== "object") continue;
      const { deletedAt, entityType } = record as { deletedAt?: unknown; entityType?: unknown };
      if (!readTimestamp(deletedAt) || held[entityType === "note" ? "note" : "task"].has(id)) continue;
      offer(id, record as DeletionRecord);
    }
  }
  for (const kind of ["task", "note"] as const) {
    const list: unknown = kind === "note" ? remote.notes : remote.tasks;
    for (const item of Array.isArray(list) ? (list as Array<Record<string, unknown> | null>) : []) {
      if (!item?._deleted || typeof item.id !== "string" || held[kind].has(item.id)) continue;
      const deletedAt = readTimestamp(item.deletedAt) ?? readTimestamp(item.updatedAt);
      if (deletedAt) offer(item.id, { deletedAt, entityType: kind });
    }
  }
  if (Object.keys(carried).length === 0) return copy;

  // The merges drop deletions past their retention; carrying them back would keep them forever.
  const kept = purgeTombstones({ meta: { tombstones: carried }, tasks: [] } as JanttData).meta?.tombstones ?? {};
  const own = (copy.meta?.tombstones ?? {}) as Record<string, DeletionRecord | undefined>;
  let tombstones: Record<string, DeletionRecord> | null = null;
  for (const [id, record] of Object.entries(kept)) {
    const mine = Object.prototype.hasOwnProperty.call(own, id) ? own[id] : undefined;
    if (mine && compareGuardStamps(mine.deletedAt, record.deletedAt) >= 0) continue;
    tombstones ??= { ...own } as Record<string, DeletionRecord>;
    tombstones[id] = record;
  }
  return tombstones ? { ...copy, meta: { ...(copy.meta || {}), tombstones } } : copy;
}

export interface SaveRoomDataOptions {
  /**
   * Room revision the saved copy was made from (the revision of `baseData`, or of the cached copy
   * when there is no base). Without a base, a copy made from an older revision than the room has
   * now is refused (StaleCopyError "older-revision"): nothing tells its edits from other people's.
   */
  baseRevision?: number;
}

/**
 * The raw value of `rooms/{id}/data` as this client's open room listeners last received it. Only an
 * open room has one; the partial save builds the saved plan from it.
 */
const liveRoomData = new Map<string, { listeners: number; raw: unknown; loaded: boolean }>();

/** More changed parts than this take the whole-plan save. */
const MAX_PARTIAL_PARTS = 16;

/**
 * The `data.meta` keys every editor commit restamps (see `withCommitMeta`). They are written as
 * their own leaves; an edit that changes any other meta key (tombstones, title, baselines, ...)
 * takes the whole-plan save, so a stale list there is never written without the merge.
 */
const COMMIT_META_KEYS = new Set(["revision", "updatedAt", "contentHash", "sync"]);

/** Task keys that are the edit's own bookkeeping, not values a stale copy could bring back. */
const TASK_BOOKKEEPING_KEYS = new Set(["id", "fieldTimestamps", "updatedAt", "updatedBy"]);

/**
 * Task keys that point at other tasks: the whole-plan merge cleans them against the room (links
 * to tasks deleted meanwhile are pruned), so an edit of them always takes the merge.
 */
const TASK_LINK_KEYS = new Set(["dependsOn"]);

interface PlanPart {
  /** Path under `rooms/{id}/data`, in stored (encoded) form. */
  path: string;
  /** "task" for one task, "meta" for one commit meta leaf (`sub` names it). */
  kind: "task" | "meta";
  sub?: string;
  /** The task's id (task parts). */
  id?: string;
  base: unknown;
  next: unknown;
}

/** A part sanitized exactly as the whole-plan save sanitizes it inside a plan. */
function sanitizePart(part: Pick<PlanPart, "kind" | "sub">, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (part.kind === "task") return sanitizeRoomPlan({ tasks: [value] } as unknown as JanttData).tasks[0];
  const plan = sanitizeRoomPlan({ tasks: [], meta: { [part.sub as string]: value } } as unknown as JanttData);
  return ((plan.meta ?? {}) as Record<string, unknown>)[part.sub as string];
}

/** A stored part, decoded and sanitized for comparison with the editor's plans. */
function readPart(part: Pick<PlanPart, "kind" | "sub">, raw: unknown): unknown {
  if (raw === null || raw === undefined) return undefined;
  const decoded = (decodePlanFromRtdb({ item: raw } as unknown as JanttData) as unknown as Record<string, unknown>).item;
  return sanitizePart(part, decoded);
}

function stampTime(stamp: unknown): number {
  if (typeof stamp !== "string") return Number.NaN;
  return Date.parse(stamp.split("#")[0]);
}

/**
 * Whether task `next` is task `base` changed only by an edit made on top of it in this editor:
 * every value that differs carries a field stamp later than the base's stamp for that field
 * (every edit in the app stamps the fields it changes, see `stampLocalChanges`), and a task
 * deleted in the base does not come back. A copy from another tab, from before an API change or
 * from before a deletion fails this (an older or equal stamp, or none), so it takes the
 * whole-plan save and its checks.
 */
function isFreshTaskEdit(base: Record<string, unknown>, next: Record<string, unknown>): boolean {
  if (base._deleted && !next._deleted) return false;
  const nextStamps = (next.fieldTimestamps ?? {}) as Record<string, unknown>;
  const baseStamps = (base.fieldTimestamps ?? {}) as Record<string, unknown>;
  // No field stamp goes back or goes away (a copy with older stamps would lose later edits in merges).
  for (const [key, stamp] of Object.entries(baseStamps)) {
    if (!(stampTime(nextStamps[key]) >= stampTime(stamp))) return false;
  }
  // Field stamps only: a task's `updatedAt` is filled in at save time when missing, so it is no clock.
  for (const key of new Set([...Object.keys(base), ...Object.keys(next)])) {
    if (TASK_BOOKKEEPING_KEYS.has(key) || isSamePlanData(base[key], next[key])) continue;
    if (TASK_LINK_KEYS.has(key)) return false;
    const mine = stampTime(nextStamps[key]);
    if (!Number.isFinite(mine)) return false;
    const theirs = stampTime(baseStamps[key]);
    if (Number.isFinite(theirs) && mine <= theirs) return false;
  }
  return true;
}

/**
 * The parts of the plan an edit changed, when it is an in-place edit of existing tasks plus the
 * commit's meta stamps: each changed task (by its position, which the edit did not move) and
 * each changed commit meta leaf. Null when the edit added, removed or reordered tasks, changed
 * any other plan value (notes, categories, other meta keys), changed a task without a fresh
 * stamp (`isFreshTaskEdit`), or changed too much: those take the whole-plan save.
 */
function changedParts(base: JanttData, next: JanttData): PlanPart[] | null {
  const parts: PlanPart[] = [];
  const left = base as unknown as Record<string, unknown>;
  const right = next as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (isSamePlanData(left[key], right[key])) continue;
    if (key === "meta") {
      const before = left.meta ?? {};
      const after = right.meta ?? {};
      if (typeof before !== "object" || typeof after !== "object") return null;
      const b = before as Record<string, unknown>;
      const a = after as Record<string, unknown>;
      for (const sub of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (isSamePlanData(b[sub], a[sub])) continue;
        if (!COMMIT_META_KEYS.has(sub) || isEmptyValue(a[sub])) return null;
        parts.push({ path: `meta/${sub}`, kind: "meta", sub, base: b[sub], next: a[sub] });
      }
      continue;
    }
    if (key !== "tasks") return null;
    const before = Array.isArray(left.tasks) ? (left.tasks as Array<Record<string, unknown>>) : [];
    const after = Array.isArray(right.tasks) ? (right.tasks as Array<Record<string, unknown>>) : [];
    if (before.length !== after.length) return null;
    for (let i = 0; i < after.length; i++) {
      if (!before[i] || !after[i] || typeof after[i].id !== "string" || before[i].id !== after[i].id) return null;
      if (isSamePlanData(before[i], after[i])) continue;
      if (!isFreshTaskEdit(before[i], after[i])) return null;
      parts.push({ path: `tasks/${i}`, kind: "task", id: after[i].id as string, base: before[i], next: after[i] });
    }
  }
  // One task per partial save: its compare-and-set is the whole edit, so a failed save writes
  // nothing of it (an edit of several tasks takes the merge, which writes all of it or nothing).
  if (parts.filter((p) => p.kind === "task").length > 1) return null;
  return parts.length <= MAX_PARTIAL_PARTS ? parts : null;
}

/**
 * Saves an edit by writing only the parts it changed, each with its own compare-and-set
 * transaction: a part is written only while the room still holds the base's value there (a task
 * that moved, or that a teammate or the API changed, aborts it). Other clients then receive only
 * the changed parts, and this client is sent back only those, not the whole plan. It takes one
 * task at most, written first (so a failed save writes nothing of the edit), then the commit's
 * meta stamps together.
 *
 * Returns the saved plan and whether any part was written (none when the room already held every
 * part, as on a retry). The plan is null when the edit needs the whole-plan save (a 3-way merge
 * with its stale-copy checks): no base, the room not open in this client, an edit `changedParts`
 * does not take, any part changed in the room since the base, or the room as held here no longer
 * holding the task at its index. Parts already written by then are the edit's own values, which
 * that merge keeps; `wrote` tells the caller the room's data changed even when the merge then
 * finds nothing left to write.
 */
async function savePartsAtomic(
  roomId: string,
  incoming: JanttData,
  base: JanttData | undefined
): Promise<{ data: JanttData | null; wrote: boolean }> {
  const notSaved = { data: null, wrote: false };
  const live = liveRoomData.get(roomId);
  if (!base || !live?.loaded || !live.raw || typeof live.raw !== "object") return notSaved;
  const parts = changedParts(base, incoming);
  if (!parts || parts.length === 0) return notSaved;
  // A second line behind the fresh-stamp test of changedParts: a copy the stale-copy checks
  // question against its base never takes this path. The whole-plan save runs the same checks
  // against the room inside its transaction and refuses or merges it there. (The base stands in
  // for the room: changedParts already requires the base's tasks, so the room adds no drops.)
  if (isOlderCopy(incoming, base, base)) return notSaved;

  const writePart = async (part: PlanPart) => {
    // Set inside the transaction callback (TypeScript cannot see that, hence the widened type).
    let state = "changed" as "write" | "same" | "changed";
    const next = sanitizePart(part, part.next);
    const base = sanitizePart(part, part.base);
    const result = await runTransaction(
      ref(rtdb, `rooms/${roomId}/data/${part.path}`),
      (raw: unknown) => {
        const current = readPart(part, raw);
        if (isSamePlanData(current, next)) {
          state = "same";
          return undefined;
        }
        if (current === undefined ? base !== undefined : !isSamePlanData(current, base)) {
          // Not loaded, moved, or changed in the room since the base: the whole-plan merge decides.
          state = "changed";
          return undefined;
        }
        state = "write";
        return encodePlanForRtdb(part.next as JanttData);
      },
      { applyLocally: false }
    );
    return { part, state, committed: result.committed, value: result.snapshot.val() as unknown };
  };
  const failed = (r: Awaited<ReturnType<typeof writePart>>) => r.state === "changed" || (r.state === "write" && !r.committed);
  // The task first: when it cannot be written, nothing is. The commit's meta stamps follow, all at
  // once; if one of them moved meanwhile, the merge then finds the room differing from this copy
  // only in those stamps.
  const taskPart = parts.find((p) => p.kind === "task");
  const results: Array<Awaited<ReturnType<typeof writePart>>> = [];
  if (taskPart) {
    const written = await writePart(taskPart);
    if (failed(written)) return notSaved;
    results.push(written);
  }
  results.push(...(await Promise.all(parts.filter((p) => p.kind === "meta").map(writePart))));
  const wrote = results.some((r) => r.state === "write" && r.committed);
  if (results.some(failed)) return { data: null, wrote };

  // The saved plan: the room as this client holds it, with the parts as written.
  const held = liveRoomData.get(roomId)?.raw ?? live.raw;
  if (!held || typeof held !== "object") return { data: null, wrote };
  const raw = structuredClone(held) as Record<string, unknown>;
  for (const { part, state, value } of results) {
    const stored = state === "write" ? value : encodePlanForRtdb(part.next as JanttData);
    const [key, index] = part.path.split("/");
    const holder = raw[key];
    if (part.kind === "task") {
      // The task must still be at its index in the room as held here (a reorder may have landed).
      const atIndex = holder && typeof holder === "object" ? (holder as Record<string, unknown>)[index] : undefined;
      if (!atIndex || typeof atIndex !== "object" || (atIndex as { id?: unknown }).id !== part.id) return { data: null, wrote };
    }
    if (holder && typeof holder === "object") (holder as Record<string, unknown>)[index] = stored;
    else if (key === "meta") raw.meta = { [index]: stored };
    else return { data: null, wrote };
  }
  return { data: decodePlanFromRtdb(raw as unknown as JanttData), wrote };
}

/**
 * Saves room data with a compare-and-set transaction on `rooms/{id}/data` only, merging
 * concurrent remote edits 3-way against `baseData`, then stamps the meta leaves
 * (revision, contentHash, updatedAt, counts). Edit access is checked up front and enforced
 * by the database rules; either refusal surfaces as "Permission denied".
 *
 * An edit of existing tasks or other top-level values of an open room is written part by part
 * (`savePartsAtomic`), so a save does not send the whole plan back and forth; anything else, and
 * any part a teammate changed meanwhile, takes the whole-plan transaction and its merge.
 *
 * Stale-copy guard: a copy that lacks live tasks of the room without marking them deleted
 * (`meta.tombstones` or `_deleted`), that holds older values of tasks than the room state it was
 * edited from (`baseData`, else the room) without stamping them as edits, that still has tasks
 * that state deleted without editing them since, or that deletes tasks with a deletion from before
 * that state's version of them, is an older copy of the plan, not an edit.
 * Writing it would undo other people's work (in the app or through the API), so nothing is written
 * and a `StaleCopyError` (with the room's current plan) is thrown for the caller to ask the person.
 * See `findUntombstonedDrops`, `findStaleDeletions`, `findOlderTaskValues` and `findRevivedTasks`.
 * When the room moved on since the base, the result of the 3-way merge is checked against the room
 * the same way, and refused the same way (the merge can pick an older value or an older edit over
 * the room's newer one, see `findMergeOverwrites`). Where the copy and the room both changed a
 * plan setting, category, person or other part without stamps, the room's value stays (see
 * `withRoomOtherPartValues`): nothing tells which is newer.
 *
 * What is written keeps the room's deletion records of tasks and notes it does not have at all
 * (see `withRoomDeletions`): a copy from before a task existed would otherwise erase them.
 *
 * Equality uses the full plan, not the lossy display hash, so edits to any field are kept.
 */
export async function saveRoomDataAtomic(
  roomId: string,
  updatedData: JanttData,
  user: UserProfile,
  baseData?: JanttData,
  options: SaveRoomDataOptions = {}
): Promise<{ success: boolean; revision: number; data: JanttData }> {
  assertRoomId(roomId);
  const incoming = sanitizeRoomPlan(updatedData);
  const base = baseData ? sanitizeRoomPlan(baseData) : undefined;
  const clientId = user.username
    ? `@${user.username}`
    : user.displayUsername
    ? `@${user.displayUsername}`
    : "collaborator";

  let nextData: JanttData = incoming;
  let unchanged = false;
  /** Set when the partial save wrote parts of the edit (see `savePartsAtomic`). */
  let wroteParts = false;
  /** Set when the guard refused the write: the room's plan, and the tasks the copy would drop, revert or revive. */
  let refused: Refusal | null = null;
  /** Tasks the copy holds older values of than its base (the base does not change between retries). */
  let olderThanBase: string[] | null = null;
  /** Tasks its base deleted that the copy still has, not edited since (the base does not change either). */
  let revivedFromBase: string[] | null = null;
  /** Tasks its base has that the copy deletes with a deletion from before the base's version of them. */
  let staleDeletionsFromBase: string[] | null = null;

  /** Transaction update: returns the encoded plan to write, or undefined when nothing changes. */
  const mergeIntoRemote = (raw: unknown) => {
    unchanged = false;
    refused = null;
    if (raw === null || raw === undefined) {
      // Nothing cached yet: propose the local copy. The server reruns this function with
      // its real value on a mismatch, and the rules reject writes to deleted rooms.
      nextData = incoming;
      return encodePlanForRtdb(incoming);
    }

    const remote = sanitizeRoomPlan(decodePlanFromRtdb(raw as JanttData));
    if (isSamePlanData(remote, incoming) || (base && isSamePlanData(incoming, base))) {
      // Already saved, or no local edits since the base: keep the server copy as is.
      unchanged = true;
      nextData = remote;
      return undefined;
    }

    // Checked on the copy itself, not on a merge result: a 3-way merge turns the copy's missing
    // tasks into deletions (with tombstones), which would hide an older copy from the check.
    // A deletion the copy holds counts only when it is later than the version of the task it
    // removes: a tombstone from before an edit or a restore in that state is an older copy's.
    const staleDeletions = base
      ? (staleDeletionsFromBase ??= findStaleDeletions(incoming, base))
      : findStaleDeletions(incoming, remote);
    const dropped = [...findUntombstonedDrops(incoming, remote, base), ...staleDeletions];
    // The copy's own changes are what differs from its base (the room itself without one). They
    // must be edits made on top of it: a value with an older stamp, or none, is an earlier value.
    const older = base ? (olderThanBase ??= findOlderTaskValues(incoming, base)) : findOlderTaskValues(incoming, remote);
    // A task that state deleted comes back only as an edit made after the deletion: the 3-way merge
    // keeps a task its base deleted and the copy has, and a verbatim write drops the tombstone.
    const revived = base ? (revivedFromBase ??= findRevivedTasks(incoming, base)) : findRevivedTasks(incoming, remote);
    if (dropped.length > 0 || older.length > 0 || revived.length > 0) {
      refused = { remote, dropped, older, revived };
      nextData = remote;
      return undefined; // aborts the transaction: nothing is written
    }

    const merging = Boolean(base) && !isSamePlanData(remote, base);
    const written = merging
      ? sanitizeRoomPlan(withRoomOtherPartValues(reconcilePlans(base, incoming, remote, { clientId }), remote).data)
      : incoming;
    nextData = withRoomDeletions(written, remote);
    if (merging) {
      // The checks above judge the copy against its base; the merge then decides in its own order
      // what both changed, so its result is checked against the room too (see findMergeOverwrites).
      const found = findMergeOverwrites(nextData, incoming, remote, base!);
      if (hasMergeOverwrites(found)) {
        refused = { remote, dropped: found.dropped, older: found.older, revived: found.revived, revivedNotes: found.revivedNotes };
        nextData = remote;
        return undefined; // aborts the transaction: nothing is written
      }
    }
    return encodePlanForRtdb(nextData);
  };

  const commit = assertCanEdit(roomId, user.uid)
    .then(async () => {
      if (!base && typeof options.baseRevision === "number") {
        // A blind write (no base to merge against) of a copy made from an older revision.
        const roomRevision = (await readValue<number>(`rooms/${roomId}/meta/revision`)) || 0;
        if (roomRevision > options.baseRevision) {
          const raw = await readValue<JanttData>(`rooms/${roomId}/data`);
          throw new StaleCopyError({
            reason: "older-revision",
            cloud: raw ? decodePlanFromRtdb(raw) : null,
            cloudRevision: roomRevision,
            droppedTaskIds: []
          });
        }
      }
      const partial = await savePartsAtomic(roomId, incoming, base);
      wroteParts = partial.wrote;
      if (partial.data && !partial.wrote) unchanged = true;
      if (partial.data) return { saved: partial.wrote ? partial.data : undefined };
      return { whole: await runTransaction(ref(rtdb, `rooms/${roomId}/data`), mergeIntoRemote, { applyLocally: false }) };
    })
    .then(async ({ saved, whole }: { saved?: JanttData; whole?: Awaited<ReturnType<typeof runTransaction>> }) => {
      const refusal = refused as Refusal | null;
      if (refusal) {
        const revivedNotes = refusal.revivedNotes ?? [];
        throw new StaleCopyError({
          reason:
            refusal.dropped.length > 0
              ? "drops-tasks"
              : refusal.revived.length > 0 || revivedNotes.length > 0
              ? "revives-tasks"
              : "older-values",
          cloud: refusal.remote,
          cloudRevision: await readRevisionSafely(roomId),
          droppedTaskIds: refusal.dropped,
          olderTaskIds: refusal.older,
          revivedTaskIds: refusal.revived,
          revivedNoteIds: revivedNotes
        });
      }
      // Parts the partial save wrote before it left the edit to the merge changed the room's data,
      // even when the merge then found the room already holding the whole copy: the meta is stamped.
      if (!saved && unchanged && !wroteParts) {
        return { success: true, revision: await readRevisionSafely(roomId), data: nextData };
      }
      if (!saved && !unchanged && !whole?.committed) {
        throw new AppIssue(notice("services.room.saveConflict"));
      }

      const committed = saved || unchanged ? null : whole!.snapshot.val();
      const data = saved ?? (committed ? decodePlanFromRtdb(committed as JanttData) : nextData);
      let revision = 1;
      try {
        revision = await stampRoomMeta(roomId, data);
      } catch (err) {
        // The plan itself is saved; stale meta only affects list previews.
        console.warn("[roomService] Saved room data but could not update room metadata:", err);
        revision = await readRevisionSafely(roomId);
      }
      return { success: true, revision, data };
    })
    .catch(async (err: unknown) => {
      if (err instanceof Error && err.message === ENGINE_OWNED_MESSAGE) throw err;
      if (isPermissionDeniedError(err)) {
        // When the follow-up read fails too, report the denial rather than guess a deletion.
        const stillExists = await readValue<string>(`rooms/${roomId}/meta/ownerUid`)
          .then(Boolean)
          .catch(() => true);
        throw new Error(stillExists ? EDIT_DENIED_MESSAGE : ROOM_GONE_MESSAGE);
      }
      if (err instanceof Error && err.message === "maxretry") {
        throw new AppIssue(notice("services.room.busy"));
      }
      throw err;
    });

  return withTimeout(
    commit,
    SAVE_TIMEOUT_MS,
    notice("services.room.saveTakingTooLong")
  );
}

function toPointerList(map: unknown, kind: "owned" | "shared"): UserRoomPointer[] {
  if (!map || typeof map !== "object") return [];
  const list: UserRoomPointer[] = [];
  for (const [roomId, raw] of Object.entries(map as Record<string, unknown>)) {
    // The key is the identity; pointer bodies are only display hints. Ids that could not be
    // opened (every room service call validates them) are not listed.
    if (!isValidRoomId(roomId) || !raw || typeof raw !== "object") continue;
    const pointer = raw as Partial<UserRoomPointer>;
    list.push({
      ...pointer,
      roomId,
      title: typeof pointer.title === "string" && pointer.title.trim() ? pointer.title : "Untitled room",
      ownerUid: typeof pointer.ownerUid === "string" ? pointer.ownerUid : "",
      ownerUsername: typeof pointer.ownerUsername === "string" ? pointer.ownerUsername : "",
      role: kind === "owned" ? "owner" : pointer.role === "editor" ? "editor" : "viewer",
      createdAt: typeof pointer.createdAt === "string" ? pointer.createdAt : "",
      updatedAt: typeof pointer.updatedAt === "string" ? pointer.updatedAt : ""
    });
  }
  return list;
}

/**
 * Listens to a user's owned and shared room lists in real time.
 *
 * Pointers are enriched with each room's live meta (title, updatedAt, counts), so lists stay
 * current after saves and renames; pointers whose room no longer exists are hidden.
 */
export function listenToUserRooms(
  uid: string,
  callback: (owned: UserRoomPointer[], shared: UserRoomPointer[]) => void,
  onError: (error: Error) => void = warnListenerError
): Unsubscribe {
  const metaListeners = new Map<string, Unsubscribe>();
  const metas = new Map<string, RoomMetadata | null>();
  let owned: UserRoomPointer[] = [];
  let shared: UserRoomPointer[] = [];
  let active = true;
  let scheduled = false;

  const enrich = (list: UserRoomPointer[]): UserRoomPointer[] => {
    const result: UserRoomPointer[] = [];
    for (const pointer of list) {
      const meta = metas.get(pointer.roomId);
      if (meta === null) continue; // room deleted
      result.push(
        meta
          ? {
              ...pointer,
              title: meta.title || pointer.title,
              ownerUsername: meta.ownerUsername || pointer.ownerUsername,
              updatedAt: meta.updatedAt || pointer.updatedAt,
              taskCount: meta.taskCount ?? pointer.taskCount,
              noteCount: meta.noteCount ?? pointer.noteCount
            }
          : pointer
      );
    }
    return result.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  };

  const flush = () => {
    scheduled = false;
    if (active) callback(enrich(owned), enrich(shared));
  };
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(flush);
    }
  };

  const unsubscribePointers = onValue(
    ref(rtdb, `user_rooms/${uid}`),
    (snapshot) => {
      const val = (snapshot.val() || {}) as { owned?: unknown; shared?: unknown };
      owned = toPointerList(val.owned, "owned");
      shared = toPointerList(val.shared, "shared");

      const wanted = new Set([...owned, ...shared].map((p) => p.roomId));
      for (const [roomId, stop] of metaListeners) {
        if (!wanted.has(roomId)) {
          stop();
          metaListeners.delete(roomId);
          metas.delete(roomId);
        }
      }
      for (const roomId of wanted) {
        if (metaListeners.has(roomId)) continue;
        metaListeners.set(
          roomId,
          onValue(
            ref(rtdb, `rooms/${roomId}/meta`),
            (metaSnap) => {
              metas.set(roomId, metaSnap.exists() ? (metaSnap.val() as RoomMetadata) : null);
              schedule();
            },
            // Unreadable meta (e.g. access revoked): keep showing the stored pointer.
            () => {}
          )
        );
      }
      schedule();
    },
    onError
  );

  return () => {
    active = false;
    unsubscribePointers();
    for (const stop of metaListeners.values()) stop();
    metaListeners.clear();
  };
}

/**
 * Listens to active room changes (metadata, members, and data) via real-time WebSockets.
 *
 * Subscribes to `meta`, `members` and `data` separately, so presence churn never re-sends or
 * re-decodes the plan. Emits once all three are loaded; `null` means the room was deleted.
 * The emitted `meta.contentHash` always describes the emitted `data`.
 */
export function listenToRoom(
  roomId: string,
  callback: (room: FullRoomPayload | null) => void,
  onError: (error: Error) => void = warnListenerError
): Unsubscribe {
  assertRoomId(roomId);
  let meta: RoomMetadata | null | undefined;
  let members: Record<string, RoomMember> | undefined;
  let data: JanttData | null | undefined;
  let dataHash = "";
  let active = true;
  let scheduled = false;
  let reportedMissing = false;

  const flush = () => {
    scheduled = false;
    if (!active || meta === undefined || members === undefined || data === undefined) return;
    if (meta === null) {
      if (!reportedMissing) {
        reportedMissing = true;
        callback(null);
      }
      return;
    }
    // A live room always has data and at least its owner as member; anything else is the
    // transient state of a deletion in progress, which resolves to `meta === null`.
    if (!data || Object.keys(members).length === 0) return;
    reportedMissing = false;
    callback({ meta: { ...meta, contentHash: dataHash }, members, data });
  };
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(flush);
    }
  };

  const live = liveRoomData.get(roomId) ?? { listeners: 0, raw: null, loaded: false };
  live.listeners += 1;
  liveRoomData.set(roomId, live);

  const unsubscribers = [
    onValue(
      ref(rtdb, `rooms/${roomId}/meta`),
      (snap) => {
        meta = snap.exists() ? withoutLegacySecret(roomId, snap.val() as RoomMetadata) : null;
        schedule();
      },
      onError
    ),
    onValue(
      ref(rtdb, `rooms/${roomId}/members`),
      (snap) => {
        members = (snap.val() as Record<string, RoomMember> | null) || {};
        schedule();
      },
      onError
    ),
    onValue(
      ref(rtdb, `rooms/${roomId}/data`),
      (snap) => {
        live.raw = snap.val();
        live.loaded = true;
        data = snap.exists() ? decodePlanFromRtdb(snap.val() as JanttData) : null;
        dataHash = data ? calculatePlanHash(data) : "";
        schedule();
      },
      onError
    )
  ];

  return () => {
    if (!active) return;
    active = false;
    for (const stop of unsubscribers) stop();
    live.listeners -= 1;
    if (live.listeners <= 0 && liveRoomData.get(roomId) === live) liveRoomData.delete(roomId);
  };
}
