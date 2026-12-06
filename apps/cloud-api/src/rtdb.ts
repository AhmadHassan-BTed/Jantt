import { rtdbEtagOf } from "./etag";
import { HttpError, type FetchLike } from "./types";

export interface RtdbEtagResult<T> {
  value: T | null;
  etag: string | null;
}

export interface RtdbPutResult {
  ok: boolean;
  status: number;
  etag: string | null;
  /** On 412: the location's current value and ETag, as the database sent them with the refusal. */
  current?: RtdbEtagResult<unknown>;
}

/** A request given up after `timeoutMs` (504 RTDB_TIMEOUT); a write given up this way may still land. */
export interface RtdbRequestOptions {
  timeoutMs?: number;
}

export interface RtdbClient {
  get<T>(path: string, options?: RtdbRequestOptions): Promise<T | null>;
  getWithEtag<T>(path: string, options?: RtdbRequestOptions): Promise<RtdbEtagResult<T>>;
  put<T>(path: string, value: T, ifMatchEtag?: string | null, options?: RtdbRequestOptions): Promise<RtdbPutResult>;
  patch(path: string, updates: Record<string, unknown>, options?: RtdbRequestOptions): Promise<void>;
  delete(path: string): Promise<void>;
  /**
   * The value and ETag this process last read or wrote at `path`, without a request (null when it
   * keeps none). Only a basis for a conditional write: the If-Match makes a stale one fail with 412.
   */
  cached?<T>(path: string): RtdbEtagResult<T> | null;
  /**
   * Keeps `value` as what this process knows at `path`, under the ETag the database gives that value
   * (computed here, not asked for). Only for a value this process just wrote with print=silent: the
   * next read revalidates it with If-None-Match, so the database still decides (304 when the guess is
   * right, the full current value when it is not, as after any write this process did not make).
   */
  remember?(path: string, value: unknown): void;
  /**
   * `load()`'s answer, kept for `ttlMs` per database and `key` in this isolate (only when the room cache
   * is on). For small values that may be a little old, such as a user's handle for edit stamps.
   */
  memo?<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T>;
  /**
   * Runs `fn` after every earlier `fn` of the same `key` in this isolate has finished (a queue per key),
   * or after `QUEUE_WAIT_MS` of waiting on the one before (a request canceled mid-way never finishes);
   * `fn` learns whether it had to wait. Writes of one engine-owned room go one at a time through it.
   */
  exclusive?<T>(key: string, fn: (waited: boolean) => Promise<T>): Promise<T>;
  /** State this isolate keeps about engine-room locks (see plans.ts), one per database. */
  lockState?(): EngineLockState;
}

/** What this isolate knows about revision locks of engine-owned rooms ("<room>@<revision>" keys). */
export interface EngineLockState {
  /** When this isolate first found the room's lock held at that revision with no rows committed. */
  tornSince: Map<string, number>;
  /** Locks whose row write failed here without a timeout: no row write of theirs can still land. */
  failed: Set<string>;
}

const MAX_LOCK_STATE_ENTRIES = 10_000;
/** The longest a write waits in its room's queue for the one before it (see `exclusive`). */
export const QUEUE_WAIT_MS = 12_000;

/**
 * Errors of requests that certainly did not change the database: never sent (no access token), or
 * refused by it with a 4xx answer. Any other failure (a 5xx from a gateway, a reset connection, a
 * timeout) may belong to a write that was applied, or will be.
 */
const refusedRequests = new WeakSet<object>();

/** Whether `err` is from a request the database refused or never got, so it cannot land later. */
export function requestCannotLand(err: unknown): boolean {
  return typeof err === "object" && err !== null && refusedRequests.has(err);
}

function refused<E>(err: E): E {
  if (typeof err === "object" && err !== null) refusedRequests.add(err);
  return err;
}
const lockStates = new Map<string, EngineLockState>();
const queues = new Map<string, Promise<void>>();

const sharedMemos = new Map<string, { at: number; value: unknown }>();
const MAX_MEMO_ENTRIES = 10_000;

/** Room data paths are the only ones kept in memory (they are the large values). */
const CACHEABLE_PATH = /^rooms\/[^/]+\/data$/;
export const DEFAULT_ROOM_DATA_CACHE_BYTES = 32 * 1024 * 1024;

/** Memory a cached text takes: a JavaScript string can hold two bytes per UTF-16 unit. */
function memoryBytes(text: string): number {
  return text.length * 2;
}

/**
 * The last known value (as the database's JSON text) and ETag of room data paths, least recently used
 * first out, bounded by the memory the texts take (two bytes per UTF-16 unit, whatever the alphabet).
 * Shared by every request of this isolate. A hit is never
 * served as current on its own: reads revalidate it with If-None-Match (304, no body) and writes send
 * it as If-Match (412 carries the current value).
 */
export class EtagCache {
  private readonly entries = new Map<string, { etag: string; text: string }>();
  /** Write queues and lock knowledge of this isolate (kept with its cache: one per isolate). */
  readonly queues = new Map<string, Promise<void>>();
  readonly lockStates = new Map<string, EngineLockState>();
  private bytes = 0;

  constructor(readonly maxBytes: number) {}

  get(key: string): { etag: string; text: string } | undefined {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
    }
    return hit;
  }

  set(key: string, etag: string, text: string): void {
    this.delete(key);
    if (memoryBytes(text) > this.maxBytes) return;
    this.entries.set(key, { etag, text });
    this.bytes += memoryBytes(text);
    for (const [oldest, entry] of this.entries) {
      if (this.bytes <= this.maxBytes) break;
      this.entries.delete(oldest);
      this.bytes -= memoryBytes(entry.text);
    }
  }

  delete(key: string): void {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.bytes -= memoryBytes(hit.text);
    }
  }

  /**
   * Drops every entry of `scope` at, under or above any of `paths`, in one pass: a path at or under a
   * room's data drops that one key; a path that cannot hold room data drops nothing; only a path above
   * room data (the root, "rooms", "rooms/<id>") scans the entries.
   */
  invalidateMany(scope: string, paths: string[]): void {
    let scan = false;
    for (const path of paths) {
      const data = /^(rooms\/[^/]+\/data)(?:\/|$)/.exec(path);
      if (data) this.delete(`${scope}|${data[1]}`);
      else if (path === "" || /^rooms(?:\/[^/]+)?$/.test(path)) scan = true;
    }
    if (scan) for (const path of paths) this.invalidate(scope, path);
  }

  /** Drops every entry of `scope` at, under or above `path` ("" = the whole database). */
  invalidate(scope: string, path: string): void {
    const prefix = `${scope}|`;
    for (const key of [...this.entries.keys()]) {
      if (!key.startsWith(prefix)) continue;
      const cachedPath = key.slice(prefix.length);
      if (!path || cachedPath === path || cachedPath.startsWith(`${path}/`) || path.startsWith(`${cachedPath}/`)) {
        this.delete(key);
      }
    }
  }

  get size(): number {
    return this.entries.size;
  }

  get totalBytes(): number {
    return this.bytes;
  }
}

const sharedCaches = new Map<number, EtagCache>();

/** The isolate's room data cache for `maxBytes` (null when 0 or less: caching off). */
export function sharedEtagCache(maxBytes: number): EtagCache | null {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return null;
  let cache = sharedCaches.get(maxBytes);
  if (!cache) {
    cache = new EtagCache(maxBytes);
    sharedCaches.set(maxBytes, cache);
  }
  return cache;
}

function normalizePath(path: string): string {
  return path.replace(/^\/+|\/+$/g, "");
}

const FORBIDDEN_SEGMENT_PATTERN = /^(?:\.|\.\.)$|[?#]/;

export function buildRtdbUrl(databaseUrl: string, path: string, query = ""): string {
  const base = databaseUrl.replace(/\/+$/, "");
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  const suffix = query ? `?${query}` : "";
  if (!trimmed) {
    return `${base}/.json${suffix}`;
  }
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (!segment || FORBIDDEN_SEGMENT_PATTERN.test(segment)) {
      throw new HttpError(400, "INVALID_PATH", "Invalid database path segment.");
    }
  }
  const encoded = segments.map((s) => encodeURIComponent(s)).join("/");
  return `${base}/${encoded}.json${suffix}`;
}

export class FirebaseRtdbClient implements RtdbClient {
  private readonly databaseUrl: string;
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchFn: FetchLike;
  private readonly cache: EtagCache | null;

  constructor(
    databaseUrl: string,
    getAccessToken: () => Promise<string>,
    fetchFn: FetchLike = (input, init) => fetch(input, init),
    cache: EtagCache | null = null
  ) {
    this.databaseUrl = databaseUrl.replace(/\/+$/, "");
    this.getAccessToken = getAccessToken;
    this.fetchFn = fetchFn;
    this.cache = cache;
  }

  private cacheKey(path: string): string | null {
    const normalized = normalizePath(path);
    return this.cache && CACHEABLE_PATH.test(normalized) ? `${this.databaseUrl}|${normalized}` : null;
  }

  private async request(
    method: string,
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      allowStatus?: number[];
      query?: string;
      timeoutMs?: number;
    } = {}
  ): Promise<Response> {
    // The timeout covers the access token too: a request whose token comes too late is never sent (a
    // token refresh between an engine room's lock and its rows must not send the rows late).
    const startedAt = Date.now();
    let token: string;
    let tokenTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      token = options.timeoutMs
        ? await Promise.race([
            this.getAccessToken(),
            new Promise<never>((_, reject) => {
              tokenTimer = setTimeout(
                () => reject(new HttpError(504, "RTDB_TIMEOUT", `Firebase Realtime Database ${method} got no access token in ${options.timeoutMs} ms; not sent.`)),
                options.timeoutMs
              );
            })
          ])
        : await this.getAccessToken();
    } catch (err) {
      throw refused(err);
    } finally {
      if (tokenTimer !== undefined) clearTimeout(tokenTimer);
    }
    const timeoutMs = options.timeoutMs ? Math.max(1, options.timeoutMs - (Date.now() - startedAt)) : undefined;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    };
    let serialized: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      serialized = JSON.stringify(options.body);
    }

    const doFetch = this.fetchFn;
    const controller = timeoutMs ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    let response: Response;
    try {
      response = await doFetch(buildRtdbUrl(this.databaseUrl, path, options.query), {
        method,
        headers,
        body: serialized,
        ...(controller ? { signal: controller.signal } : {})
      });
    } catch (err) {
      if (controller?.signal.aborted) {
        throw new HttpError(504, "RTDB_TIMEOUT", `Firebase Realtime Database ${method} got no answer in ${options.timeoutMs} ms.`);
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (options.allowStatus?.includes(response.status)) {
      return response;
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      const err = new HttpError(
        502,
        "RTDB_ERROR",
        `Firebase Realtime Database ${method} failed (${response.status}).`,
        detail.slice(0, 200)
      );
      // A 4xx is the database's refusal (408, a request that timed out on the way, is not one).
      throw response.status >= 400 && response.status < 500 && response.status !== 408 ? refused(err) : err;
    }
    return response;
  }

  async get<T>(path: string, options: RtdbRequestOptions = {}): Promise<T | null> {
    const res = await this.request("GET", path, { timeoutMs: options.timeoutMs });
    const data = (await res.json()) as T | null;
    return data ?? null;
  }

  /**
   * A room data path this process holds is revalidated with If-None-Match: an unchanged room answers
   * 304 with no body and is served from memory; a changed one answers its new value, which is kept.
   */
  async getWithEtag<T>(path: string, options: RtdbRequestOptions = {}): Promise<RtdbEtagResult<T>> {
    const key = this.cacheKey(path);
    const hit = key ? this.cache?.get(key) : undefined;
    const headers: Record<string, string> = { "X-Firebase-ETag": "true" };
    if (hit) headers["If-None-Match"] = hit.etag;
    const res = await this.request("GET", path, { headers, allowStatus: hit ? [304] : [], timeoutMs: options.timeoutMs });
    if (hit && res.status === 304) {
      await res.body?.cancel?.();
      return { value: (JSON.parse(hit.text) as T | null) ?? null, etag: hit.etag };
    }
    const etag = res.headers.get("ETag") || res.headers.get("etag");
    const text = await res.text();
    if (key) {
      if (etag) this.cache?.set(key, etag, text);
      else this.cache?.delete(key);
    }
    return { value: (text ? (JSON.parse(text) as T | null) : null) ?? null, etag };
  }

  cached<T>(path: string): RtdbEtagResult<T> | null {
    const key = this.cacheKey(path);
    const hit = key ? this.cache?.get(key) : undefined;
    return hit ? { value: (JSON.parse(hit.text) as T | null) ?? null, etag: hit.etag } : null;
  }

  async memo<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    if (!this.cache) return load();
    const memoKey = `${this.databaseUrl}|${key}`;
    const hit = sharedMemos.get(memoKey);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
    const value = await load();
    if (sharedMemos.size >= MAX_MEMO_ENTRIES) sharedMemos.clear();
    sharedMemos.set(memoKey, { at: Date.now(), value });
    return value;
  }

  remember(path: string, value: unknown): void {
    const key = this.cacheKey(path);
    if (!key || !this.cache) return;
    const text = JSON.stringify(value ?? null);
    const etag = rtdbEtagOf(JSON.parse(text));
    if (etag) this.cache.set(key, etag, text);
    else this.cache.delete(key);
  }

  /**
   * A conditional PUT (If-Match) cannot be silent in RTDB, so it answers the saved value, which is
   * kept as the new known value; its 412 carries the current value, so a retry needs no read. An
   * unconditional PUT is sent with print=silent (no body comes back).
   */
  async put<T>(path: string, value: T, ifMatchEtag?: string | null, options: RtdbRequestOptions = {}): Promise<RtdbPutResult> {
    const key = this.cacheKey(path);
    if (!ifMatchEtag) {
      const res = await this.request("PUT", path, { body: value, query: "print=silent", timeoutMs: options.timeoutMs });
      await res.body?.cancel?.();
      if (key) this.cache?.delete(key);
      return { ok: true, status: res.status, etag: null };
    }
    const res = await this.request("PUT", path, {
      body: value,
      headers: { "If-Match": ifMatchEtag, "X-Firebase-ETag": "true" },
      allowStatus: [412],
      timeoutMs: options.timeoutMs
    });
    const etag = res.headers.get("ETag") || res.headers.get("etag");
    const text = await res.text().catch(() => "");
    if (key) {
      if (etag && text) this.cache?.set(key, etag, text);
      else this.cache?.delete(key);
    }
    if (res.status === 412) {
      let current: unknown = null;
      let readable = Boolean(etag && text);
      try {
        current = text ? JSON.parse(text) : null;
      } catch {
        readable = false;
        if (key) this.cache?.delete(key);
      }
      return readable
        ? { ok: false, status: 412, etag, current: { value: current ?? null, etag } }
        : { ok: false, status: 412, etag };
    }
    return { ok: true, status: res.status, etag };
  }

  async patch(path: string, updates: Record<string, unknown>, options: RtdbRequestOptions = {}): Promise<void> {
    const res = await this.request("PATCH", path, { body: updates, query: "print=silent", timeoutMs: options.timeoutMs });
    await res.body?.cancel?.();
    if (this.cache) {
      const base = normalizePath(path);
      const keys = Object.keys(updates);
      const fulls = keys.map((sub) => normalizePath(base ? `${base}/${sub}` : sub));
      this.cache.invalidateMany(this.databaseUrl, keys.length === 0 ? [base] : fulls);
    }
  }

  async exclusive<T>(key: string, fn: (waited: boolean) => Promise<T>): Promise<T> {
    const queueKey = `${this.cache ? "" : "nocache:"}${this.databaseUrl}|${key}`;
    const scoped = this.cache ? this.cache.queues : queues;
    const before = scoped.get(queueKey);
    let release!: () => void;
    const mine = new Promise<void>((resolve) => (release = resolve));
    // The wait is bounded: a request canceled while it ran (its client went away) never releases. A
    // write that goes on early is still safe (the room's lock and commit marker decide), only slower.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const turn = before
      ? Promise.race([before, new Promise<void>((resolve) => (timer = setTimeout(resolve, QUEUE_WAIT_MS)))])
      : Promise.resolve();
    const tail = turn.then(() => mine);
    scoped.set(queueKey, tail);
    await turn;
    if (timer !== undefined) clearTimeout(timer);
    try {
      return await fn(Boolean(before));
    } finally {
      release();
      if (scoped.get(queueKey) === tail) scoped.delete(queueKey);
    }
  }

  lockState(): EngineLockState {
    const states = this.cache ? this.cache.lockStates : lockStates;
    let state = states.get(this.databaseUrl);
    if (!state || state.tornSince.size + state.failed.size > MAX_LOCK_STATE_ENTRIES) {
      state = { tornSince: new Map(), failed: new Set() };
      states.set(this.databaseUrl, state);
    }
    return state;
  }

  async delete(path: string): Promise<void> {
    const res = await this.request("DELETE", path, { query: "print=silent" });
    await res.body?.cancel?.();
    this.cache?.invalidate(this.databaseUrl, normalizePath(path));
  }
}
