import { beforeEach, describe, expect, it } from "vitest";
import { clearAuthCaches } from "../src/auth";
import { createCloudApiHandler } from "../src/index";
import type { RtdbClient, RtdbEtagResult, RtdbPutResult } from "../src/rtdb";
import { HttpError, type Env, type ExecutionContextLike } from "../src/types";

type JsonRecord = Record<string, unknown>;

function clone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function splitPath(path: string): string[] {
  return path
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
}

class MockRtdbClient implements RtdbClient {
  private root: JsonRecord = {};
  private etagCounter = 1;
  private pathEtags = new Map<string, string>();
  public forceNextPut412Path: string | null = null;

  seed(path: string, value: unknown): void {
    this.writeAt(path, value);
  }

  rawGet(path: string): unknown {
    return this.readAt(path);
  }

  private readAt(path: string): unknown {
    const segments = splitPath(path);
    let current: unknown = this.root;
    for (const seg of segments) {
      if (!current || typeof current !== "object" || !(seg in (current as JsonRecord))) {
        return null;
      }
      current = (current as JsonRecord)[seg];
    }
    return current === undefined ? null : clone(current);
  }

  private writeAt(path: string, value: unknown): void {
    const segments = splitPath(path);
    if (segments.length === 0) {
      this.root = (value && typeof value === "object" ? clone(value) : {}) as JsonRecord;
      return;
    }
    let current: JsonRecord = this.root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      if (!current[seg] || typeof current[seg] !== "object") {
        current[seg] = {};
      }
      current = current[seg] as JsonRecord;
    }
    const leaf = segments[segments.length - 1];
    if (value === null || value === undefined) {
      delete current[leaf];
    } else {
      current[leaf] = clone(value);
    }
    this.bumpEtag(path);
  }

  private bumpEtag(path: string): string {
    const tag = `etag-${++this.etagCounter}`;
    this.pathEtags.set(splitPath(path).join("/"), tag);
    return tag;
  }

  private currentEtag(path: string): string {
    const key = splitPath(path).join("/");
    let tag = this.pathEtags.get(key);
    if (!tag) {
      tag = `etag-${++this.etagCounter}`;
      this.pathEtags.set(key, tag);
    }
    return tag;
  }

  async get<T>(path: string): Promise<T | null> {
    return (this.readAt(path) as T | null) ?? null;
  }

  async getWithEtag<T>(path: string): Promise<RtdbEtagResult<T>> {
    return {
      value: (this.readAt(path) as T | null) ?? null,
      etag: this.currentEtag(path)
    };
  }

  async put<T>(path: string, value: T, ifMatchEtag?: string | null): Promise<RtdbPutResult> {
    const normalized = splitPath(path).join("/");
    if (this.forceNextPut412Path === normalized) {
      this.forceNextPut412Path = null;
      this.bumpEtag(path);
      return { ok: false, status: 412, etag: this.currentEtag(path) };
    }
    if (ifMatchEtag && ifMatchEtag !== this.currentEtag(path)) {
      return { ok: false, status: 412, etag: this.currentEtag(path) };
    }
    this.writeAt(path, value);
    return { ok: true, status: 200, etag: this.currentEtag(path) };
  }

  async patch(path: string, updates: Record<string, unknown>): Promise<void> {
    const base = splitPath(path).join("/");
    for (const [subPath, value] of Object.entries(updates)) {
      const fullPath = base ? `${base}/${subPath}` : subPath;
      this.writeAt(fullPath, value);
    }
  }

  async delete(path: string): Promise<void> {
    this.writeAt(path, null);
  }
}

const ADMIN_UID = "uid-admin";
const BOB_UID = "uid-bob";
const CAROL_UID = "uid-carol";
const NOW_MS = Date.parse("2026-11-28T10:00:00.000Z");

describe("Jantt Cloud API Worker", () => {
  let rtdb: MockRtdbClient;
  let env: Env;
  let handler: ReturnType<typeof createCloudApiHandler>;
  let backgroundTasks: Promise<unknown>[];
  let ctx: ExecutionContextLike;

  beforeEach(() => {
    clearAuthCaches();
    rtdb = new MockRtdbClient();
    backgroundTasks = [];
    ctx = {
      waitUntil(promise) {
        backgroundTasks.push(promise);
      }
    };
    env = {
      FIREBASE_PROJECT_ID: "jantt-cloud",
      FIREBASE_DATABASE_URL: "https://jantt-cloud-default-rtdb.firebaseio.com",
      ADMIN_UIDS: ADMIN_UID,
      ALLOWED_ORIGINS: "https://ahmadhassan-bted.github.io",
      ALLOW_DEV_ORIGINS: "false",
      MAX_KEYS_PER_USER: "5"
    };

    // Seed user profiles
    rtdb.seed(`users/${ADMIN_UID}`, {
      uid: ADMIN_UID,
      username: "ahmad",
      displayUsername: "Ahmad",
      displayName: "Ahmad Hassan",
      photoURL: "https://avatars.githubusercontent.com/u/1?v=4"
    });
    rtdb.seed(`public_profiles/${ADMIN_UID}`, {
      uid: ADMIN_UID,
      username: "ahmad",
      displayUsername: "Ahmad",
      displayName: "Ahmad Hassan",
      photoURL: "https://avatars.githubusercontent.com/u/1?v=4"
    });
    rtdb.seed(`users/${BOB_UID}`, {
      uid: BOB_UID,
      username: "bob",
      displayUsername: "Bob",
      displayName: "Bob Builder"
    });
    rtdb.seed(`public_profiles/${BOB_UID}`, {
      uid: BOB_UID,
      username: "bob",
      displayUsername: "Bob",
      displayName: "Bob Builder"
    });
    rtdb.seed(`users/${CAROL_UID}`, {
      uid: CAROL_UID,
      username: "carol",
      displayUsername: "Carol",
      displayName: "Carol Viewer"
    });
    rtdb.seed(`public_profiles/${CAROL_UID}`, {
      uid: CAROL_UID,
      username: "carol",
      displayUsername: "Carol",
      displayName: "Carol Viewer"
    });

    handler = createCloudApiHandler({
      createRtdb: () => rtdb,
      nowMs: () => NOW_MS,
      verifyIdToken: async (token) => {
        if (token === "fb-admin") return { uid: ADMIN_UID, provider: "github.com" };
        if (token === "fb-bob") return { uid: BOB_UID, provider: "github.com" };
        if (token === "fb-carol") return { uid: CAROL_UID, provider: "github.com" };
        throw new HttpError(401, "INVALID_ID_TOKEN", "Invalid mock Firebase token.");
      }
    });
  });

  async function call(
    method: string,
    path: string,
    options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
  ) {
    const headers: Record<string, string> = { ...(options.headers || {}) };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const req = new Request(`https://jantt-cloud-api.example.workers.dev${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
    const res = await handler(req, env, ctx);
    await Promise.all(backgroundTasks.splice(0));
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, json, text };
  }

  it("serves health and OpenAPI spec publicly", async () => {
    const health = await call("GET", "/health");
    expect(health.status).toBe(200);
    expect(health.json.service).toBe("jantt-cloud-api");

    const spec = await call("GET", "/v1/openapi.json");
    expect(spec.status).toBe(200);
    expect(spec.json.openapi).toBe("3.1.0");
    expect(spec.json.paths["/v1/plans"]).toBeDefined();
    expect(spec.json.paths["/v1/mcp"]).toBeDefined();
  });

  it("blocks disallowed browser origins on UI routes", async () => {
    const blocked = await call("GET", "/v1/account/access", {
      token: "fb-admin",
      headers: { Origin: "https://evil.example.com" }
    });
    expect(blocked.status).toBe(403);

    const allowed = await call("GET", "/v1/account/access", {
      token: "fb-admin",
      headers: { Origin: "https://ahmadhassan-bted.github.io" }
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("https://ahmadhassan-bted.github.io");
  });

  it("gives config admin free unlimited access and enforces admin-granted entitlements for other users", async () => {
    // Admin is auto-enabled without any RTDB entitlement row
    const adminAccess = await call("GET", "/v1/account/access", { token: "fb-admin" });
    expect(adminAccess.status).toBe(200);
    expect(adminAccess.json.enabled).toBe(true);
    expect(adminAccess.json.isAdmin).toBe(true);
    expect(adminAccess.json.tier).toBe("admin");

    // Bob starts locked out and cannot create keys or access admin routes
    const bobAccessBefore = await call("GET", "/v1/account/access", { token: "fb-bob" });
    expect(bobAccessBefore.status).toBe(200);
    expect(bobAccessBefore.json.enabled).toBe(false);
    expect(bobAccessBefore.json.isAdmin).toBe(false);

    const bobKeyDenied = await call("POST", "/v1/keys", { token: "fb-bob", body: { label: "Cursor" } });
    expect(bobKeyDenied.status).toBe(403);
    expect(bobKeyDenied.json.error.code).toBe("API_ACCESS_NOT_GRANTED");

    const bobAdminDenied = await call("GET", "/v1/admin/entitlements", { token: "fb-bob" });
    expect(bobAdminDenied.status).toBe(403);
    expect(bobAdminDenied.json.error.code).toBe("ADMIN_REQUIRED");

    // Admin searches Bob and grants access
    const search = await call("GET", "/v1/admin/users?q=bob", { token: "fb-admin" });
    expect(search.status).toBe(200);
    expect(search.json.users).toHaveLength(1);
    expect(search.json.users[0].uid).toBe(BOB_UID);

    const grant = await call("PUT", `/v1/admin/entitlements/${BOB_UID}`, {
      token: "fb-admin",
      body: { enabled: true, tier: "granted", note: "Beta user" }
    });
    expect(grant.status).toBe(200);
    expect(grant.json.entitlement.enabled).toBe(true);

    // Bob generates an API key; raw key is NEVER stored in RTDB
    const createdKey = await call("POST", "/v1/keys", { token: "fb-bob", body: { label: "Claude Desktop" } });
    expect(createdKey.status).toBe(201);
    expect(createdKey.json.apiKey).toMatch(/^jnt_live_/);
    const rawKey: string = createdKey.json.apiKey;
    expect(JSON.stringify(rtdb.rawGet(""))).not.toContain(rawKey);

    // Bob's key works on /v1/plans
    const plansRes = await call("GET", "/v1/plans", { token: rawKey });
    expect(plansRes.status).toBe(200);
    expect(plansRes.json.plans).toEqual([]);

    // Admin revokes Bob's entitlement + keys -> key immediately stops working
    const revoke = await call("DELETE", `/v1/admin/entitlements/${BOB_UID}?revokeKeys=true`, { token: "fb-admin" });
    expect(revoke.status).toBe(200);
    expect(revoke.json.revokedKeysCount).toBe(1);

    const afterRevoke = await call("GET", "/v1/plans", { token: rawKey });
    expect(afterRevoke.status).toBe(401);
  });

  it("runs full account-scoped REST plan & task lifecycle with cascades, tombstones, roles, and CAS retry", async () => {
    // Admin creates own API key
    const adminKeyRes = await call("POST", "/v1/keys", { token: "fb-admin", body: { label: "Admin CLI" } });
    const adminKey: string = adminKeyRes.json.apiKey;

    // Grant Carol and create her key too (she will be a viewer / non-member)
    await call("PUT", `/v1/admin/entitlements/${CAROL_UID}`, {
      token: "fb-admin",
      body: { enabled: true, tier: "granted" }
    });
    const carolKeyRes = await call("POST", "/v1/keys", { token: "fb-carol", body: { label: "Carol Agent" } });
    const carolKey: string = carolKeyRes.json.apiKey;

    // 1. Admin creates a cloud plan via API
    const createRes = await call("POST", "/v1/plans", {
      token: adminKey,
      body: {
        title: "Q4 Launch",
        plan: {
          meta: { title: "Q4 Launch", defaultGapDays: 0 },
          categories: {
            eng: { label: "Engineering", color: "#38BDF8" },
            ops: { label: "Ops", color: "#22C55E" }
          },
          tasks: [
            { id: "t1", label: "Design API", category: "eng", start: "2026-12-01", end: "2026-12-05", assignee: "@ahmad" }
          ]
        }
      }
    });
    expect(createRes.status).toBe(201);
    const roomId: string = createRes.json.roomId;
    expect(roomId).toBeTruthy();

    // Carol cannot read a room she isn't a member of
    const carolOutsider = await call("GET", `/v1/plans/${roomId}`, { token: carolKey });
    expect(carolOutsider.status).toBe(403);

    // Share room with Carol as viewer
    rtdb.seed(`rooms/${roomId}/members/${CAROL_UID}`, {
      uid: CAROL_UID,
      username: "carol",
      displayName: "Carol Viewer",
      role: "viewer",
      joinedAt: new Date(NOW_MS).toISOString()
    });
    rtdb.seed(`user_rooms/${CAROL_UID}/shared/${roomId}`, {
      roomId,
      title: "Q4 Launch",
      ownerUid: ADMIN_UID,
      ownerUsername: "ahmad",
      role: "viewer",
      createdAt: new Date(NOW_MS).toISOString(),
      updatedAt: new Date(NOW_MS).toISOString()
    });

    // Carol can list and read, but cannot add/edit/delete
    const carolList = await call("GET", "/v1/plans", { token: carolKey });
    expect(carolList.status).toBe(200);
    expect(carolList.json.plans).toHaveLength(1);
    expect(carolList.json.plans[0].role).toBe("viewer");
    expect(carolList.json.plans[0].canEdit).toBe(false);

    const carolWriteDenied = await call("POST", `/v1/plans/${roomId}/tasks`, {
      token: carolKey,
      body: { id: "t2", label: "Hack", category: "eng", start: "2026-12-06", end: "2026-12-08" }
    });
    expect(carolWriteDenied.status).toBe(403);
    expect(carolWriteDenied.json.error.code).toBe("READ_ONLY");

    // 2. Admin adds dependent task (dates overlap predecessor -> dependency cascade pushes it!)
    // Also simulate one 412 ETag conflict to verify CAS retry succeeds transparently!
    rtdb.forceNextPut412Path = `rooms/${roomId}/data`;
    const addTaskRes = await call("POST", `/v1/plans/${roomId}/tasks`, {
      token: adminKey,
      body: {
        id: "t2",
        label: "Build Worker",
        category: "eng",
        start: "2026-12-02",
        end: "2026-12-04",
        dependsOn: "t1",
        assignee: "@ahmad"
      }
    });
    expect(addTaskRes.status).toBe(201);
    expect(addTaskRes.json.revision).toBe(2);
    expect(addTaskRes.json.adjustedByDependencies).toBe(true);
    expect(addTaskRes.json.task.start).toBe("2026-12-05");

    // 3. Admin reschedules t1 later -> t2 cascades automatically
    const patchTaskRes = await call("PATCH", `/v1/plans/${roomId}/tasks/t1`, {
      token: adminKey,
      body: { start: "2026-12-05", end: "2026-12-10", progress: 0.5 }
    });
    expect(patchTaskRes.status).toBe(200);
    expect(patchTaskRes.json.movedTaskIds).toContain("t2");
    expect(patchTaskRes.json.task.progress).toBe(0.5);

    // 4. Inspect, audit, and export CSV
    const inspectRes = await call("GET", `/v1/plans/${roomId}/inspect`, { token: adminKey });
    expect(inspectRes.status).toBe(200);
    expect(inspectRes.json.summary.totalTasks).toBe(2);
    expect(inspectRes.json.summary.criticalTaskIds).toEqual(expect.arrayContaining(["t1", "t2"]));

    const auditRes = await call("GET", `/v1/plans/${roomId}/audit`, { token: adminKey });
    expect(auditRes.status).toBe(200);
    expect(typeof auditRes.json.integrityScore).toBe("number");

    const csvRes = await call("GET", `/v1/plans/${roomId}/export.csv`, { token: adminKey });
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain("Design API");
    expect(csvRes.text).toContain("Build Worker");

    // 5. Delete t1 -> soft-delete tombstone saved in RTDB, hidden from live tasks, t2's dependsOn cleaned!
    const deleteTaskRes = await call("DELETE", `/v1/plans/${roomId}/tasks/t1`, { token: adminKey });
    expect(deleteTaskRes.status).toBe(200);
    expect(deleteTaskRes.json.deletedTaskId).toBe("t1");

    const liveTasksRes = await call("GET", `/v1/plans/${roomId}/tasks`, { token: adminKey });
    expect(liveTasksRes.status).toBe(200);
    expect(liveTasksRes.json.tasks).toHaveLength(1);
    expect(liveTasksRes.json.tasks[0].id).toBe("t2");
    expect(liveTasksRes.json.tasks[0].dependsOn).toBeUndefined();

    // Tombstone is preserved when reading with includeDeleted=true
    const withTombstones = await call("GET", `/v1/plans/${roomId}?includeDeleted=true`, { token: adminKey });
    expect(withTombstones.json.plan.tasks.some((t: any) => t.id === "t1" && t._deleted === true)).toBe(true);

    // 6. Delete room cascades removal of Carol's shared pointer too
    const deleteRoomRes = await call("DELETE", `/v1/plans/${roomId}`, { token: adminKey });
    expect(deleteRoomRes.status).toBe(200);
    expect(rtdb.rawGet(`rooms/${roomId}`)).toBeNull();
    expect(rtdb.rawGet(`user_rooms/${CAROL_UID}/shared/${roomId}`)).toBeNull();
  });

  it("dates what each write changes as the app does: field stamps, cascaded dates, removed notes and tasks", async () => {
    const adminKey: string = (await call("POST", "/v1/keys", { token: "fb-admin", body: { label: "Bot" } })).json.apiKey;
    const created = await call("POST", "/v1/plans", {
      token: adminKey,
      body: {
        title: "Stamps",
        plan: {
          meta: { title: "Stamps", defaultGapDays: 0 },
          categories: { eng: { label: "Engineering", color: "#38BDF8" } },
          tasks: [
            { id: "t1", label: "One", category: "eng", start: "2026-12-01", end: "2026-12-05" },
            { id: "t2", label: "Two", category: "eng", start: "2026-12-06", end: "2026-12-08", dependsOn: "t1" },
            { id: "t3", label: "Three", category: "eng", start: "2026-12-01", end: "2026-12-02" }
          ],
          notes: [
            { id: "n1", title: "Kept", content: "a", updatedAt: "2026-11-01T00:00:00.000Z" },
            { id: "n2", title: "Removed", content: "b", updatedAt: "2026-11-01T00:00:00.000Z" }
          ]
        }
      }
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    const roomId: string = created.json.roomId;
    const now = new Date(NOW_MS).toISOString();
    const stamp = `${now}#@ahmad`;
    const plan = async () => {
      const res = await call("GET", `/v1/plans/${roomId}?includeDeleted=true`, { token: adminKey });
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      return res.json.plan;
    };
    const taskOf = (p: any, id: string) => p.tasks.find((t: any) => t.id === id);

    // An app edit stamped t3's label earlier; a device's clock 2 h fast stamped t1's label.
    const seeded = await plan();
    const fast = `${new Date(NOW_MS + 2 * 3600_000).toISOString()}#peer-fast`;
    seeded.tasks = seeded.tasks.map((t: any) =>
      t.id === "t3"
        ? { ...t, fieldTimestamps: { ...t.fieldTimestamps, label: "2026-11-20T00:00:00.000Z#peer-a" } }
        : t.id === "t1"
        ? { ...t, fieldTimestamps: { ...t.fieldTimestamps, label: fast } }
        : t
    );
    rtdb.seed(`rooms/${roomId}/data`, seeded);

    // PATCH of t1's label and end: both stamped now (the label after the fast stamp it replaces),
    // and t2, moved by the cascade, has its dates stamped too.
    const patched = await call("PATCH", `/v1/plans/${roomId}/tasks/t1`, { token: adminKey, body: { label: "One!", end: "2026-12-09" } });
    expect(patched.status).toBe(200);
    expect(patched.json.movedTaskIds).toContain("t2");
    let p = await plan();
    expect(taskOf(p, "t1").fieldTimestamps.end).toBe(stamp);
    expect(taskOf(p, "t1").fieldTimestamps.label).toBe(`${new Date(NOW_MS + 2 * 3600_000 + 1).toISOString()}#@ahmad`);
    expect(taskOf(p, "t2").fieldTimestamps.start).toBe(stamp);
    expect(taskOf(p, "t2").fieldTimestamps.end).toBe(stamp);
    expect([taskOf(p, "t2").updatedAt, taskOf(p, "t2").updatedBy]).toEqual([now, "@ahmad"]);
    // Untouched: t3 keeps the app's stamp.
    expect(taskOf(p, "t3").fieldTimestamps.label).toBe("2026-11-20T00:00:00.000Z#peer-a");

    // PATCH of the notes list without n2, n1 unchanged: n2 gets a deletion record, n1 stays as it was.
    const live = p.notes.filter((n: any) => n.id === "n1");
    const notesPatched = await call("PATCH", `/v1/plans/${roomId}`, { token: adminKey, body: { notes: live } });
    expect(notesPatched.status).toBe(200);
    p = await plan();
    expect(p.meta.tombstones.n2).toEqual({ deletedAt: now, entityType: "note" });
    expect(p.notes.find((n: any) => n.id === "n1").updatedAt).toBe("2026-11-01T00:00:00.000Z");
    // A stale list sent back with n2: the write does not date n2 after its deletion.
    const stale = await call("PATCH", `/v1/plans/${roomId}`, {
      token: adminKey,
      body: { notes: [...live, { id: "n2", title: "Removed", content: "b", updatedAt: "2026-11-01T00:00:00.000Z" }] }
    });
    expect(stale.status).toBe(200);
    expect((await plan()).notes.find((n: any) => n.id === "n2").updatedAt).toBe("2026-11-01T00:00:00.000Z");
    await call("PATCH", `/v1/plans/${roomId}`, { token: adminKey, body: { notes: live } });

    // PUT of the plan without t3 and without any stamps or deletion records: t3 gets a deletion
    // record, n2's is kept, and the tasks the request did not change keep the room's stamps.
    const strip = ({ fieldTimestamps: _f, updatedAt: _u, updatedBy: _b, ...rest }: any) => rest;
    const put = await call("PUT", `/v1/plans/${roomId}`, {
      token: adminKey,
      body: {
        plan: {
          meta: { title: "Stamps", defaultGapDays: 0 },
          categories: p.categories,
          tasks: p.tasks.filter((t: any) => t.id !== "t3").map(strip),
          notes: p.notes
        }
      }
    });
    expect(put.status).toBe(200);
    const after = await plan();
    expect(after.meta.tombstones.t3).toEqual({ deletedAt: stamp, entityType: "task" });
    expect(after.meta.tombstones.n2).toEqual({ deletedAt: now, entityType: "note" });
    expect(taskOf(after, "t1").fieldTimestamps).toEqual(taskOf(p, "t1").fieldTimestamps);
    expect(taskOf(after, "t2").updatedAt).toBe(now);
  });

  it("handles Streamable HTTP MCP JSON-RPC 2.0 end-to-end across cloud plan tools", async () => {
    const keyRes = await call("POST", "/v1/keys", { token: "fb-admin", body: { label: "MCP Agent" } });
    const apiKey: string = keyRes.json.apiKey;

    const init = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }
    });
    expect(init.status).toBe(200);
    expect(init.json.result.serverInfo.name).toBe("jantt-cloud-mcp");
    expect(init.json.result.protocolVersion).toBe("2025-06-18");

    // Notification returns 202 with empty body
    const notif = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", method: "notifications/initialized" }
    });
    expect(notif.status).toBe(202);

    // tools/list returns all 13 cloud tools
    const listTools = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 2, method: "tools/list" }
    });
    expect(listTools.status).toBe(200);
    expect(listTools.json.result.tools).toHaveLength(13);

    // Create a cloud plan via MCP
    const create = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "jantt_cloud_create_plan",
          arguments: { title: "AI Roadmap" }
        }
      }
    });
    expect(create.status).toBe(200);
    expect(create.json.result.isError).toBeUndefined();
    const created = JSON.parse(create.json.result.content[0].text);
    const roomId: string = created.roomId;

    // Add a task via MCP
    const addTask = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "jantt_cloud_add_task",
          arguments: {
            roomId,
            task: { id: "ai-1", label: "Ship MCP", category: "general", start: "2026-12-01", end: "2026-12-03" }
          }
        }
      }
    });
    expect(addTask.status).toBe(200);
    expect(addTask.json.result.isError).toBeUndefined();

    // Update task via MCP
    const updTask = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "jantt_cloud_update_task",
          arguments: { roomId, taskId: "ai-1", patch: { progress: 1, status: "done" } }
        }
      }
    });
    expect(updTask.status).toBe(200);
    expect(JSON.parse(updTask.json.result.content[0].text).task.progress).toBe(1);

    // List plans via MCP shows the new plan
    const listPlans = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "jantt_cloud_list_plans", arguments: {} }
      }
    });
    const plansPayload = JSON.parse(listPlans.json.result.content[0].text);
    expect(plansPayload.plans).toHaveLength(1);
    expect(plansPayload.plans[0].roomId).toBe(roomId);
    expect(plansPayload.plans[0].taskCount).toBe(1);

    // Invalid tool call surfaces as isError: true for model self-correction
    const badCall = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "jantt_cloud_delete_task", arguments: { roomId, taskId: "nonexistent" } }
      }
    });
    expect(badCall.status).toBe(200);
    expect(badCall.json.result.isError).toBe(true);
    expect(badCall.json.result.content[0].text).toContain("nonexistent");
  });

  it("strips control/tombstone fields on flat POST /tasks, honors working calendars, and cleans typed dependsOn formats", async () => {
    const keyRes = await call("POST", "/v1/keys", { token: "fb-admin", body: { label: "Calendar & Edge Agent" } });
    const apiKey: string = keyRes.json.apiKey;

    // Working-calendar plan: 2026-12-04 is Friday; next working day is Monday 2026-12-07
    const created = await call("POST", "/v1/plans", {
      token: apiKey,
      body: {
        title: "Working Calendar Plan",
        plan: {
          meta: { title: "Working Calendar Plan", useWorkingDays: true, calendar: "standard", defaultGapDays: 1 },
          categories: { dev: { label: "Dev", color: "#38BDF8" } },
          tasks: [{ id: "w1", label: "Friday Work", category: "dev", start: "2026-12-03", end: "2026-12-04" }]
        }
      }
    });
    expect(created.status).toBe(201);
    const roomId: string = created.json.roomId;

    // 1. Working-calendar cascade skips Saturday & Sunday
    const w2 = await call("POST", `/v1/plans/${roomId}/tasks`, {
      token: apiKey,
      body: { id: "w2", label: "Monday Follow-up", category: "dev", start: "2026-12-04", end: "2026-12-05", dependsOn: "w1" }
    });
    expect(w2.status).toBe(201);
    expect(w2.json.task.start).toBe("2026-12-07");

    // 2. Flat POST /tasks with resolveCascade: false and _deleted: true must NOT leak onto stored Task
    const flat = await call("POST", `/v1/plans/${roomId}/tasks`, {
      token: apiKey,
      body: {
        id: "w3",
        label: "Manual Uncascaded",
        category: "dev",
        start: "2026-12-04",
        end: "2026-12-05",
        dependsOn: "w1",
        resolveCascade: false,
        _deleted: true
      }
    });
    expect(flat.status).toBe(201);
    expect(flat.json.task.start).toBe("2026-12-04");
    expect("resolveCascade" in flat.json.task).toBe(false);
    expect("_deleted" in flat.json.task).toBe(false);

    // 3. Multi-format dependsOn cleanup on delete + PATCH extended Task fields & null clearing
    const multi = await call("POST", `/v1/plans/${roomId}/tasks`, {
      token: apiKey,
      body: {
        id: "w4",
        label: "Typed Deps",
        category: "dev",
        start: "2026-12-10",
        end: "2026-12-12",
        dependsOn: ["w1:SS+2d", { id: "w1", type: "FS", lag: 1 }, "w3"]
      }
    });
    expect(multi.status).toBe(201);

    const del = await call("DELETE", `/v1/plans/${roomId}/tasks/w1`, { token: apiKey });
    expect(del.status).toBe(200);

    const listAfterDel = await call("GET", `/v1/plans/${roomId}/tasks`, { token: apiKey });
    const w4After = listAfterDel.json.tasks.find((t: any) => t.id === "w4");
    expect(w4After.dependsOn).toEqual(["w3"]);

    const patched = await call("PATCH", `/v1/plans/${roomId}/tasks/w4`, {
      token: apiKey,
      body: { gapDays: 2, urgent: true, wbs: "1.2", phase: "Launch", dependsOn: null }
    });
    expect(patched.status).toBe(200);
    expect(patched.json.task.gapDays).toBe(2);
    expect(patched.json.task.urgent).toBe(true);
    expect(patched.json.task.wbs).toBe("1.2");
    expect(patched.json.task.phase).toBe("Launch");
    expect(patched.json.task.dependsOn).toBeUndefined();
  });

  it("serves public help, cheatsheet, system prompt, JSON schema, templates, and enforces dry-run & strict entrance checks", async () => {
    const helpJson = await call("GET", "/v1/help");
    expect(helpJson.status).toBe(200);
    expect(helpJson.json.guidesAndDiscovery.cheatsheet).toContain("/v1/cheatsheet");
    expect(helpJson.json.mcpCapabilities.tools).toHaveLength(13);

    const helpMd = await call("GET", "/v1/help?format=markdown");
    expect(helpMd.status).toBe(200);
    expect(helpMd.text).toContain("Jantt Cloud Agent API");

    const csMd = await call("GET", "/v1/cheatsheet");
    expect(csMd.status).toBe(200);
    expect(csMd.headers.get("Content-Type")).toContain("text/markdown");
    expect(csMd.text).toContain("Jantt JSON Cheatsheet");

    const csJson = await call("GET", "/v1/cheatsheet?format=json");
    expect(csJson.status).toBe(200);
    expect(csJson.json.content).toContain("progress");

    const promptModify = await call("GET", "/v1/prompt?mode=modify");
    expect(promptModify.status).toBe(200);
    expect(promptModify.text).toContain("MODIFYING AN EXISTING CLOUD PLAN");
    expect(promptModify.text).toContain("[FORBIDDEN]");

    const promptCreate = await call("GET", "/v1/prompt?mode=create&format=json");
    expect(promptCreate.status).toBe(200);
    expect(promptCreate.json.mode).toBe("create");
    expect(promptCreate.json.content).toContain("CREATING A NEW CLOUD PLAN");

    const schema = await call("GET", "/v1/schema");
    expect(schema.status).toBe(200);
    expect(schema.headers.get("Content-Type")).toContain("application/schema+json");
    expect(schema.json.properties?.tasks).toBeDefined();

    const starter = await call("GET", "/v1/template");
    expect(starter.status).toBe(200);
    expect(Array.isArray(starter.json.tasks)).toBe(true);

    const master = await call("GET", "/v1/template?kind=master");
    expect(master.status).toBe(200);
    expect(master.json.tasks.length).toBeGreaterThan(starter.json.tasks.length);

    // Dry-run validate valid starter template -> valid + strictValid
    const valOk = await call("POST", "/v1/validate", { body: { plan: starter.json } });
    expect(valOk.status).toBe(200);
    expect(valOk.json.valid).toBe(true);
    expect(valOk.json.strictValid).toBe(true);

    // Dry-run validate rejects bad scalar syntax (milestone string, bad color, non-numeric cost)
    const valBadSyntax = await call("POST", "/v1/validate", {
      body: {
        plan: {
          categories: { dev: { label: "Dev", color: "#38BDF8" } },
          tasks: [
            {
              id: "bad-1",
              label: 12345,
              category: "dev",
              start: "2026-12-01",
              end: "2026-12-02",
              milestone: "yes",
              estimatedCost: "five hundred",
              color: "javascript:alert(1)"
            }
          ]
        }
      }
    });
    expect(valBadSyntax.status).toBe(200);
    expect(valBadSyntax.json.valid).toBe(false);
    expect(valBadSyntax.json.errors.length).toBeGreaterThanOrEqual(4);

    // Soft warning (milestone spanning 2 days) allowed when strict=false, blocked when strict=true
    const milestoneWarnPlan = {
      categories: { dev: { label: "Dev", color: "#38BDF8" } },
      tasks: [{ id: "m1", label: "Gate", category: "dev", start: "2026-12-01", end: "2026-12-03", milestone: true }]
    };
    const valSoft = await call("POST", "/v1/validate", { body: { plan: milestoneWarnPlan } });
    expect(valSoft.json.valid).toBe(true);
    expect(valSoft.json.strictValid).toBe(false);
    expect(valSoft.json.warnings.some((w: any) => w.code === "MILESTONE_HAS_DURATION")).toBe(true);

    const valStrict = await call("POST", "/v1/validate?strict=true", { body: { plan: milestoneWarnPlan } });
    expect(valStrict.json.valid).toBe(false);

    // Entrance gate on live writes also blocks malformed scalar types on POST /plans & POST /tasks
    const keyRes = await call("POST", "/v1/keys", { token: "fb-admin", body: { label: "Strict Gate Key" } });
    const apiKey: string = keyRes.json.apiKey;

    const badCreate = await call("POST", "/v1/plans", {
      token: apiKey,
      body: {
        title: "Bad Plan",
        plan: {
          categories: { dev: { label: "Dev", color: "not-a-color" } },
          tasks: [{ id: "t1", label: "Ok", category: "dev", start: "2026-12-01", end: "2026-12-02" }]
        }
      }
    });
    expect(badCreate.status).toBe(400);
    expect(badCreate.json.error.code).toBe("PLAN_VALIDATION_FAILED");

    const goodRoom = await call("POST", "/v1/plans", { token: apiKey, body: { title: "Good Room" } });
    expect(goodRoom.status).toBe(201);

    const badTask = await call("POST", `/v1/plans/${goodRoom.json.roomId}/tasks`, {
      token: apiKey,
      body: {
        id: "t-bad",
        label: 999,
        category: "general",
        start: "2026-12-01",
        end: "2026-12-02",
        milestone: "yes",
        color: "not-a-css-color"
      }
    });
    expect(badTask.status).toBe(400);
    expect(badTask.json.error.code).toBe("INVALID_TASK");
  });

  it("exposes MCP guide tool, validate tool, resources, prompts, and initialize instructions", async () => {
    const keyRes = await call("POST", "/v1/keys", { token: "fb-admin", body: { label: "MCP Guides Agent" } });
    const apiKey: string = keyRes.json.apiKey;

    const init = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }
    });
    expect(init.status).toBe(200);
    expect(init.json.result.capabilities.resources).toBeDefined();
    expect(init.json.result.capabilities.prompts).toBeDefined();
    expect(init.json.result.instructions).toContain("jantt://cheatsheet");

    const resList = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 2, method: "resources/list" }
    });
    expect(resList.json.result.resources).toHaveLength(5);

    const resRead = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "jantt://system-prompt" } }
    });
    expect(resRead.json.result.contents[0].text).toContain("STRICT SYNTAX & NEGATIVE CONSTRAINTS");

    const promptList = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 4, method: "prompts/list" }
    });
    expect(promptList.json.result.prompts).toHaveLength(2);

    const promptGet = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 5, method: "prompts/get", params: { name: "jantt_modify_plan", arguments: { roomId: "room_123" } } }
    });
    expect(promptGet.json.result.messages[0].content.text).toContain("room_123");

    const guideTool = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "jantt_cloud_get_guide", arguments: { topic: "cheatsheet" } } }
    });
    expect(guideTool.json.result.isError).toBeUndefined();
    expect(guideTool.json.result.content[0].text).toContain("Jantt JSON Cheatsheet");

    const validateTool = await call("POST", "/v1/mcp", {
      token: apiKey,
      body: {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "jantt_cloud_validate_plan",
          arguments: {
            plan: {
              categories: { general: { label: "General", color: "#38BDF8" } },
              tasks: [{ id: "t1", label: "Valid", category: "general", start: "2026-12-01", end: "2026-12-02" }]
            },
            strict: true
          }
        }
      }
    });
    expect(validateTool.json.result.isError).toBeUndefined();
    expect(JSON.parse(validateTool.json.result.content[0].text).strictValid).toBe(true);
  });

  it("supports on-hold / attention-needed statuses and auto-adjusts status to completed at 100% progress", async () => {
    const keyRes = await call("POST", "/v1/keys", { token: "fb-admin", body: { label: "Status Sync Agent" } });
    const apiKey: string = keyRes.json.apiKey;

    const room = await call("POST", "/v1/plans", { token: apiKey, body: { title: "Status Sync Room" } });
    expect(room.status).toBe(201);
    const roomId: string = room.json.roomId;

    // 1. Adding a task with progress: 1 and stale status auto-adjusts to completed
    const created100 = await call("POST", `/v1/plans/${roomId}/tasks`, {
      token: apiKey,
      body: {
        id: "t-done",
        label: "Already Done",
        category: "general",
        start: "2026-12-01",
        end: "2026-12-03",
        status: "in-progress",
        progress: 1
      }
    });
    expect(created100.status).toBe(201);
    expect(created100.json.task.status).toBe("completed");
    expect(created100.json.task.progress).toBe(1);

    // 2. Adding an attention-needed task preserves its status
    const createdAttn = await call("POST", `/v1/plans/${roomId}/tasks`, {
      token: apiKey,
      body: {
        id: "t-attn",
        label: "Needs Attention",
        category: "general",
        start: "2026-12-01",
        end: "2026-12-04",
        status: "attention-needed",
        progress: 0.4
      }
    });
    expect(createdAttn.status).toBe(201);
    expect(createdAttn.json.task.status).toBe("attention-needed");
    expect(createdAttn.json.task.progress).toBe(0.4);

    // 3. Updating progress to 1.0 auto-adjusts status to completed
    const promoted = await call("PATCH", `/v1/plans/${roomId}/tasks/t-attn`, {
      token: apiKey,
      body: { progress: 1 }
    });
    expect(promoted.status).toBe(200);
    expect(promoted.json.task.status).toBe("completed");
    expect(promoted.json.task.progress).toBe(1);

    // 4. Moving a 100% completed task to on-hold re-opens progress below 100%
    const held = await call("PATCH", `/v1/plans/${roomId}/tasks/t-attn`, {
      token: apiKey,
      body: { status: "on-hold" }
    });
    expect(held.status).toBe(200);
    expect(held.json.task.status).toBe("on-hold");
    expect(held.json.task.progress).toBe(0.75);

    const cheatsheet = await call("GET", "/v1/cheatsheet?format=json");
    expect(cheatsheet.json.content).toContain("attention-needed");
    expect(cheatsheet.json.content).toContain("on-hold");
    expect(cheatsheet.json.content).toContain("waiting");
    expect(cheatsheet.json.content).toContain("skipped");
    expect(cheatsheet.json.content).toContain("canceled");
    expect(cheatsheet.json.content).toContain("aborted");
  });
});
