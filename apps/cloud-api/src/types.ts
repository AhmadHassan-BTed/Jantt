export type ApiAccessTier = "admin" | "granted" | "paid";

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface Env {
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_DATABASE_URL?: string;
  /** Full Firebase Service Account JSON (set via `wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON`). */
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  /** Alternative split secrets when not using FIREBASE_SERVICE_ACCOUNT_JSON. */
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  /** Comma-separated Firebase UIDs that always have admin + free unlimited API access. */
  ADMIN_UIDS?: string;
  /** Comma-separated allowed browser origins for Firebase-ID-token UI calls. */
  ALLOWED_ORIGINS?: string;
  /** Set to "true" in local `.dev.vars` to allow localhost/127.0.0.1 browser origins. */
  ALLOW_DEV_ORIGINS?: string;
  /** Maximum non-revoked API keys per user account (default: 10). */
  MAX_KEYS_PER_USER?: string;
  /**
   * Bytes of room data this isolate keeps with their ETags (default 32 MiB; "0" turns it off). Reads
   * revalidate them with If-None-Match and writes send them as If-Match, so they are never served stale.
   */
  ROOM_DATA_CACHE_BYTES?: string;
  /**
   * Comma-separated API key ids (keyId, not the key) of the Coldimail engine. Only these keys may
   * create or change an engine-owned room (meta.engineOwned); every other key gets 403
   * ENGINE_OWNED_ROOM there (reads stay allowed). Unset: no key may change such a room.
   */
  ENGINE_API_KEY_IDS?: string;
  /** Optional Cloudflare Workers Rate Limiting binding. */
  RATE_LIMITER?: RateLimiterBinding;
}

export interface ApiEntitlement {
  uid: string;
  enabled: boolean;
  tier: ApiAccessTier;
  grantedAt: string;
  grantedBy: string;
  updatedAt: string;
  note?: string;
}

export interface UserApiKeyMetadata {
  keyId: string;
  label: string;
  prefix: string;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export interface ApiKeyHashRecord {
  uid: string;
  keyId: string;
  prefix: string;
  createdAt: string;
  revokedAt?: string;
}

export interface PublicProfile {
  uid: string;
  username: string;
  displayUsername?: string;
  displayName: string;
  photoURL?: string;
  updatedAt?: string;
}

export interface StoredUserProfile {
  uid: string;
  username: string;
  displayUsername?: string;
  displayName?: string;
  photoURL?: string;
  githubUsername?: string;
}

export type RoomMemberRole = "owner" | "editor" | "viewer";

export interface RoomMetadata {
  roomId: string;
  title: string;
  ownerUid: string;
  ownerUsername: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  contentHash: string;
  taskCount?: number;
  noteCount?: number;
  theme?: string;
  allowViewerForks?: boolean;
  /**
   * Set (never cleared) by the API when a plan it saves carries meta.engineOwned: true (a board the
   * Coldimail engine owns). The database rules then let only the server write the room's data.
   */
  engineOwned?: boolean;
  /**
   * Engine-owned rooms only: the revision whose rows the data holds. The row write that follows a
   * revision lock sets it to the locked revision in the same atomic update, so revision > dataRevision
   * means a row write is in flight (or died) under the lock.
   */
  dataRevision?: number;
  secretKey?: unknown;
}

export interface RoomMember {
  uid: string;
  username: string;
  displayName: string;
  photoURL?: string;
  role: RoomMemberRole;
  joinedAt: string;
  teamId?: string;
  teamName?: string;
}

export interface RoomTeam {
  id: string;
  name: string;
  color?: string;
  memberUids: string[];
  memberUsernames: string[];
  role: "editor" | "viewer";
  addedAt: string;
}

export interface UserRoomPointer {
  roomId: string;
  title: string;
  ownerUid: string;
  ownerUsername: string;
  role: RoomMemberRole;
  createdAt: string;
  updatedAt: string;
  taskCount?: number;
  noteCount?: number;
}

export interface AccessState {
  uid: string;
  enabled: boolean;
  tier: ApiAccessTier | null;
  isAdmin: boolean;
  isConfigAdmin: boolean;
  entitlement: ApiEntitlement | null;
}

export interface AuthenticatedApiAccount extends AccessState {
  keyId: string;
  keyHash: string;
  /** The key is one of the engine's (ENGINE_API_KEY_IDS): it may change engine-owned rooms. */
  engineKey: boolean;
}

export interface AdminUserAccessSummary {
  uid: string;
  username: string;
  displayUsername?: string;
  displayName: string;
  photoURL?: string;
  entitlement: ApiEntitlement | null;
  isConfigAdmin: boolean;
  activeKeyCount: number;
  lastKeyUsedAt?: string;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface VerifiedFirebaseToken {
  uid: string;
  provider: string;
  email?: string;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

