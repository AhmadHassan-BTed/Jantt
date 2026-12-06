import type { JanttData } from "@jantt/core";
import { notice, type NoticeDetail } from "../../notices";

/**
 * Single source of truth for Cloud Room Models, DTOs, and Schema Validators.
 * Every shape here is enforced server-side by database.rules.json; the validators
 * below mirror those rules so the client fails fast with a readable error.
 */

export type RoomMemberRole = "owner" | "editor" | "viewer";

export interface RoomMember {
  uid: string; // must equal the member key
  username: string; // must be the handle claimed by `uid` in /usernames
  displayName: string;
  photoURL?: string; // new values: GitHub avatar host only (`getTrustedAvatarUrl`)
  role: RoomMemberRole; // "owner" is accepted only for meta.ownerUid
  joinedAt: string;
  teamId?: string;
  teamName?: string;
}

export interface RoomTeam {
  id: string; // must equal the team key
  name: string;
  color?: string;
  memberUids: string[];
  memberUsernames: string[];
  role: "editor" | "viewer";
  addedAt: string;
}

export interface RoomMetadata {
  roomId: string; // must equal the room key
  title: string;
  ownerUid: string; // immutable after creation
  ownerUsername: string;
  createdAt: string;
  updatedAt: string;
  revision: number; // advances by exactly one per stamp (`increment(1)`)
  contentHash: string;
  taskCount?: number;
  noteCount?: number;
  /**
   * Removed. Older builds stored a world-readable "edit key" here; it never granted access.
   * The rules accept only its deletion (by the owner), so it is typed `never`: nothing may
   * write it, and readers of legacy rooms must ignore it.
   */
  secretKey?: never;
  theme?: string;
  allowViewerForks?: boolean;
  /**
   * True on a room whose plan only the server writes (a board kept by an automated engine through
   * the cloud API). The rules refuse every client write to its data, owners and editors included,
   * and refuse removing or changing the flag; only the server's service account sets it. The web app
   * opens such a room view only.
   */
  engineOwned?: boolean;
}

export interface UserRoomPointer {
  roomId: string; // must equal the pointer key
  title: string;
  ownerUid: string; // must equal the room's meta.ownerUid
  ownerUsername: string; // must equal the room's meta.ownerUsername
  role: RoomMemberRole; // must equal the member's role in the room
  updatedAt: string;
  createdAt: string;
  taskCount?: number;
  noteCount?: number;
}

/** A room as the client loads it. Presence is read separately (presenceService), never with the room. */
export interface FullRoomPayload {
  meta: RoomMetadata;
  members: Record<string, RoomMember>;
  teams?: Record<string, RoomTeam>;
  /** Owner-written ban list: banned uids cannot self-join the room again. */
  banned?: Record<string, true>;
  data: JanttData;
}

/**
 * Validates room member role permissions.
 */
export function isValidRole(role: string): role is RoomMemberRole {
  return role === "owner" || role === "editor" || role === "viewer";
}

/**
 * Validates room metadata schema.
 */
export function validateRoomMetadata(meta: Partial<RoomMetadata>): { valid: boolean; error?: NoticeDetail } {
  if (meta.allowViewerForks !== undefined && typeof meta.allowViewerForks !== "boolean") {
    return { valid: false, error: notice("services.room.dto.invalidViewerCopy") };
  }
  if (meta.engineOwned !== undefined && typeof meta.engineOwned !== "boolean") {
    return { valid: false, error: notice("services.room.dto.invalidEngineOwned") };
  }
  if (!meta.roomId || typeof meta.roomId !== "string" || meta.roomId.trim().length === 0) {
    return { valid: false, error: notice("services.room.dto.invalidRoomId") };
  }
  if (!meta.title || typeof meta.title !== "string" || meta.title.trim().length === 0) {
    return { valid: false, error: notice("services.room.dto.invalidTitle") };
  }
  if (meta.title.length > 200) {
    return { valid: false, error: notice("services.room.dto.titleTooLong") };
  }
  if (!meta.ownerUid || typeof meta.ownerUid !== "string") {
    return { valid: false, error: notice("services.room.dto.missingOwner") };
  }
  if (typeof meta.revision !== "number" || !Number.isInteger(meta.revision) || meta.revision < 1) {
    return { valid: false, error: notice("services.room.dto.invalidRevision") };
  }
  return { valid: true };
}

/**
 * Validates a room member schema.
 */
export function validateRoomMember(member: Partial<RoomMember>): { valid: boolean; error?: NoticeDetail } {
  if (!member.uid || typeof member.uid !== "string") {
    return { valid: false, error: notice("services.room.dto.invalidMemberUid") };
  }
  if (!member.username || typeof member.username !== "string") {
    return { valid: false, error: notice("services.room.dto.memberNoUsername") };
  }
  if (!member.role || !isValidRole(member.role)) {
    return { valid: false, error: notice("services.room.dto.invalidMemberRole") };
  }
  return { valid: true };
}

/**
 * Validates a room team schema.
 */
export function validateRoomTeam(team: Partial<RoomTeam>): { valid: boolean; error?: NoticeDetail } {
  if (!team.id || typeof team.id !== "string") {
    return { valid: false, error: notice("services.room.dto.invalidTeamId") };
  }
  if (!team.name || typeof team.name !== "string" || team.name.trim().length === 0) {
    return { valid: false, error: notice("services.room.dto.missingTeamName") };
  }
  if (team.name.length > 200) {
    return { valid: false, error: notice("services.room.dto.teamNameTooLong") };
  }
  if (team.role !== "editor" && team.role !== "viewer") {
    return { valid: false, error: notice("services.room.dto.invalidTeamRole") };
  }
  if (!Array.isArray(team.memberUids)) {
    return { valid: false, error: notice("services.room.dto.teamUidsNotArray") };
  }
  return { valid: true };
}
