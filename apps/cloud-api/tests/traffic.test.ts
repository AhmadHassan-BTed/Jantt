/**
 * Database traffic of the real request handler and the real FirebaseRtdbClient, over a fake RTDB that
 * speaks the REST protocol the emulator speaks (ETag, If-Match with 412 carrying the current value,
 * If-None-Match with 304, print=silent, an echo on a conditional PUT). It counts the bytes the server
 * downloads from the database, per path.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { canonicalPlanHash, planManifest } from "../src/canonical";
import { sha256Hex } from "../src/crypto";
import { createCloudApiHandler } from "../src/index";
import { EtagCache, FirebaseRtdbClient, QUEUE_WAIT_MS } from "../src/rtdb";
import type { Env, FetchLike } from "../src/types";

const DB = "http://127.0.0.1:9400";
const API_KEY = "jnt_live_traffictesttraffictest00";
const OTHER_KEY = "jnt_live_otherkeyotherkeyotherkey0";
const UID = "uid-traffic";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/**
 * The emulator's ETag: the node hash of the database's sync protocol (written here on its own, from
 * the SDK's LeafNode/ChildrenNode hash, not from the server's code).
 */
function emulatorEtag(value: Json): string {
  const sha1 = (text: string) => createHash("sha1").update(text, "utf8").digest("base64");
  const intKey = (k: string) => (/^-?(0*)\d{1,10}$/.test(k) && Math.abs(Number(k)) <= 2147483647 ? Number(k) : null);
  const order = (a: string, b: string) => {
    const [x, y] = [intKey(a), intKey(b)];
    if (x !== null && y !== null) return x - y || a.length - b.length;
    if (x !== null) return -1;
    if (y !== null) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const hash = (v: Json | undefined): string => {
    if (v === null || v === undefined) return "";
    if (typeof v === "object") {
      const text = Object.entries(v)
        .sort((a, b) => order(a[0], b[0]))
        .map(([k, c]) => [k, hash(c)])
        .filter(([, h]) => h !== "")
        .map(([k, h]) => `:${k}:${h}`)
        .join("");
      return text ? sha1(text) : "";
    }
    if (typeof v === "number") {
      const b = Buffer.alloc(8);
      b.writeDoubleBE(v);
      return sha1(`number:${b.toString("hex")}`);
    }
    return sha1(`${typeof v}:${v}`);
  };
  return hash(value) || "null_etag";
}

class FakeRtdb {
  root: { [key: string]: Json } = {};
  downloads: { method: string; path: string; status: number; bytes: number }[] = [];
  /** Bodies sent up per request (method, path, bytes), as the database receives them. */
  uploads: { method: string; path: string; bytes: number; body: string }[] = [];
  /** ETags unlike the emulator's (as a database whose ETags the server cannot compute). */
  etagSalt = "";
  /**
   * Called (and awaited) before each request is applied: a throw stands for a write killed on the way,
   * a promise for a request held in the network.
   */
  beforeRequest: ((method: string, path: string, body: Json) => void | Promise<void>) | null = null;
  /**
   * When set, a request the server gives up (its AbortSignal, from its own timeouts) fails at once with
   * an AbortError, as a real fetch does. A request held in the network may still land afterwards.
   */
  honoursAbort = false;

  private segments(path: string): string[] {
    return path.split("/").filter(Boolean).map(decodeURIComponent);
  }

  read(path: string): Json {
    let node: Json = this.root;
    for (const seg of this.segments(path)) {
      if (!node || typeof node !== "object" || !Object.hasOwn(node, seg)) return null;
      node = (node as { [key: string]: Json })[seg];
    }
    return node ?? null;
  }

  /** As the database: an array is a node with index keys, so a write can reach one element. */
  write(path: string, value: Json): void {
    const segs = this.segments(path);
    if (segs.length === 0) {
      this.root = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as { [key: string]: Json };
      return;
    }
    let node = this.root as { [key: string]: Json };
    for (const seg of segs.slice(0, -1)) {
      if (!node[seg] || typeof node[seg] !== "object") node[seg] = {};
      node = node[seg] as { [key: string]: Json };
    }
    const leaf = segs[segs.length - 1];
    if (value === null) {
      delete node[leaf];
      // the database has no arrays, only index keys: a list whose last keys went is a shorter list
      if (Array.isArray(node)) while (node.length > 0 && node[node.length - 1] === undefined) node.pop();
    } else node[leaf] = JSON.parse(JSON.stringify(value));
  }

  async etagOf(path: string): Promise<string> {
    return emulatorEtag(this.read(path)) + this.etagSalt;
  }

  bytes(filter: (d: { method: string; path: string }) => boolean = () => true): number {
    return this.downloads.filter(filter).reduce((sum, d) => sum + d.bytes, 0);
  }

  fetch: FetchLike = (input, init) => {
    const served = this.serve(input, init);
    const signal = init?.signal;
    if (!this.honoursAbort || !signal) return served;
    return new Promise<Response>((resolve, reject) => {
      const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      served.then(resolve, reject);
    });
  };

  private serve: FetchLike = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname.replace(/\.json$/, "").replace(/^\/+/, "");
    const method = init?.method || "GET";
    const headers = new Headers(init?.headers);
    const silent = url.searchParams.get("print") === "silent";
    const ifMatch = headers.get("If-Match");
    const ifNoneMatch = headers.get("If-None-Match");
    const answer = (status: number, body: string | null, etag?: string) => {
      this.downloads.push({ method, path, status, bytes: body ? body.length : 0 });
      const h: Record<string, string> = {};
      if (etag) h.ETag = etag;
      return new Response(body, { status, headers: h });
    };
    if (silent && (ifMatch || ifNoneMatch)) return answer(400, '{"error":"mixing"}');
    if (method === "GET") {
      await this.beforeRequest?.(method, path, null);
      const etag = await this.etagOf(path);
      if (ifNoneMatch && ifNoneMatch === etag) return answer(304, null, etag);
      return answer(200, JSON.stringify(this.read(path)), headers.get("X-Firebase-ETag") ? etag : undefined);
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Json) : null;
    if (method !== "GET") this.uploads.push({ method, path, bytes: init?.body ? String(init.body).length : 0, body: String(init?.body ?? "") });
    await this.beforeRequest?.(method, path, body);
    if (method === "PUT") {
      if (ifMatch && ifMatch !== (await this.etagOf(path))) {
        return answer(412, JSON.stringify(this.read(path)), await this.etagOf(path));
      }
      this.write(path, body);
      return silent ? answer(204, null) : answer(200, JSON.stringify(this.read(path)), await this.etagOf(path));
    }
    if (method === "PATCH") {
      const keys = Object.keys((body || {}) as object).map((k) => k.replace(/^\/+|\/+$/g, ""));
      if (keys.some((a) => keys.some((b) => a !== b && b.startsWith(`${a}/`)))) {
        return answer(400, '{"error":"Invalid data; path is an ancestor of another path"}');
      }
      for (const [sub, value] of Object.entries((body || {}) as { [key: string]: Json })) {
        this.write(path ? `${path}/${sub}` : sub, value);
      }
      return silent ? answer(204, null) : answer(200, JSON.stringify(body));
    }
    if (method === "DELETE") {
      this.write(path, null);
      return silent ? answer(204, null) : answer(200, "null");
    }
    return answer(405, null);
  };
}

function plan(title: string, labels: string[], notesOf: (i: number) => number = () => 400) {
  return {
    meta: { title, coldimailBoard: "k1" } as Record<string, unknown>,
    categories: { a: { label: "A", color: "#112233" } },
    tasks: labels.map((label, i) => ({
      id: `cm-${i}`,
      label,
      category: "a",
      start: "2026-12-01",
      end: "2026-12-20",
      status: "in-progress",
      progress: 0.5,
      notes: "x".repeat(notesOf(i))
    })) as Array<Record<string, unknown>>
  };
}

/** A board the engine owns: the plan carries meta.engineOwned (its room is marked on create). */
function enginePlan(labels: string[], notesOf?: (i: number) => number) {
  const p = plan("Board", labels, notesOf);
  p.meta = { ...p.meta, engineOwned: true };
  return p;
}

describe("database traffic of the local server", () => {
  let db: FakeRtdb;
  let handler: ReturnType<typeof createCloudApiHandler>;
  let env: Env;
  let clockMs = 0;

  const call = async (method: string, path: string, body?: unknown, key: string = API_KEY) => {
    const res = await handler(
      new Request(`http://127.0.0.1:8787${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      }),
      env
    );
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const dataDownloads = (roomId: string, method?: string) =>
    db.downloads.filter((d) => d.path === `rooms/${roomId}/data` && (!method || d.method === method));

  beforeEach(async () => {
    db = new FakeRtdb();
    db.write(`api_keys/hashes/${await sha256Hex(API_KEY)}`, { uid: UID, keyId: "key_t", prefix: "p", createdAt: "2026-12-05" });
    // the same account's second key, not the engine's (the owner's own key, say)
    db.write(`api_keys/hashes/${await sha256Hex(OTHER_KEY)}`, { uid: UID, keyId: "key_other", prefix: "p", createdAt: "2026-12-05" });
    db.write(`api_entitlements/${UID}`, { uid: UID, enabled: true, tier: "admin", grantedAt: "x", grantedBy: "x", updatedAt: "x" });
    db.write(`users/${UID}`, { uid: UID, username: "traffic" });
    // a fresh cache per test (the shared isolate cache would carry rooms between tests)
    const cache = new EtagCache(8 * 1024 * 1024);
    clockMs = Date.parse("2026-12-05T15:00:00Z");
    handler = createCloudApiHandler({
      nowMs: () => clockMs,
      fetchFn: db.fetch,
      createRtdb: (e) => {
        // the real client, with this test's cache and the emulator token path
        return new FirebaseRtdbClient(e.FIREBASE_DATABASE_URL as string, async () => "owner", db.fetch, cache);
      }
    });
    env = { FIREBASE_DATABASE_URL: DB, ENGINE_API_KEY_IDS: "key_t" };
  });

  it("create downloads no room data and answers the canonical hash of what it saved", async () => {
    const desired = plan("Board", ["York", "UIUC", "Duke"]);
    const created = await call("POST", "/v1/plans", { title: "Board", plan: desired });
    expect(created.status).toBe(201);
    expect(created.json.savedHash).toBe(await canonicalPlanHash(desired));
    expect(dataDownloads(created.json.roomId)).toEqual([]);
    expect(db.downloads.filter((d) => d.method === "PATCH").every((d) => d.bytes === 0)).toBe(true);
  });

  it("a read the server already holds is revalidated with no body; a write after it reads nothing", async () => {
    const { json: created } = await call("POST", "/v1/plans", { title: "Board", plan: plan("Board", ["York", "UIUC"]) });
    const roomId: string = created.roomId;

    const first = await call("GET", `/v1/plans/${roomId}`);
    expect(first.status).toBe(200);
    const firstRead = dataDownloads(roomId, "GET");
    expect(firstRead).toHaveLength(1);
    expect(firstRead[0].status).toBe(200);
    expect(firstRead[0].bytes).toBeGreaterThan(800);

    const again = await call("GET", `/v1/plans/${roomId}`);
    expect(again.json.plan).toEqual(first.json.plan);
    const second = dataDownloads(roomId, "GET")[1];
    expect(second.status).toBe(304);
    expect(second.bytes).toBe(0);

    const before = db.downloads.length;
    const desired = plan("Board", ["York", "UIUC changed"]);
    const replaced = await call("PUT", `/v1/plans/${roomId}`, { plan: desired, expectedRevision: first.json.meta.revision });
    expect(replaced.status).toBe(200);
    expect(replaced.json.savedHash).toBe(await canonicalPlanHash(desired));
    const duringWrite = db.downloads.slice(before);
    expect(duringWrite.filter((d) => d.path === `rooms/${roomId}/data` && d.method === "GET")).toEqual([]);
    // the one room-sized download of a write is RTDB's echo of a conditional PUT
    expect(duringWrite.filter((d) => d.path === `rooms/${roomId}/data`).map((d) => d.method)).toEqual(["PUT"]);
  });

  it("a write against a room changed behind the server's back: one 412 with the current value, no read, nothing lost", async () => {
    const { json: created } = await call("POST", "/v1/plans", { title: "Board", plan: plan("Board", ["York", "UIUC"]) });
    const roomId: string = created.roomId;
    const read = await call("GET", `/v1/plans/${roomId}`);
    // an old browser tab writes straight into the database (not through the server)
    const raw = db.read(`rooms/${roomId}/data`) as { tasks: { label: string }[] };
    raw.tasks[1].label = "UIUC from a browser";
    db.write(`rooms/${roomId}/data`, raw as unknown as Json);

    const before = db.downloads.length;
    const desired = plan("Board", ["York", "UIUC engine"]);
    const replaced = await call("PUT", `/v1/plans/${roomId}`, { plan: desired, expectedRevision: read.json.meta.revision });
    expect(replaced.status).toBe(200);
    const writes = db.downloads.slice(before).filter((d) => d.path === `rooms/${roomId}/data`);
    expect(writes.map((d) => `${d.method} ${d.status}`)).toEqual(["PUT 412", "PUT 200"]);
    const stored = db.read(`rooms/${roomId}/data`) as { tasks: { label: string }[] };
    expect(stored.tasks.map((t) => t.label)).toEqual(["York", "UIUC engine"]);
  });

  it("a stale cached room still guards removals: a task added behind the server's back is not dropped", async () => {
    const { json: created } = await call("POST", "/v1/plans", { title: "Board", plan: plan("Board", ["York"]) });
    const roomId: string = created.roomId;
    await call("GET", `/v1/plans/${roomId}`);
    const raw = db.read(`rooms/${roomId}/data`) as { tasks: Json[] };
    raw.tasks.push({ id: "added-by-hand", label: "New", category: "a", start: "2026-12-01", end: "2026-12-02" });
    db.write(`rooms/${roomId}/data`, raw as unknown as Json);

    const replaced = await call("PUT", `/v1/plans/${roomId}`, { plan: plan("Board", ["York 2"]) });
    expect(replaced.status).toBe(409);
    expect(replaced.json.error.code).toBe("TASK_REMOVAL_BLOCKED");
    expect(replaced.json.error.details.droppedTaskIds).toEqual(["added-by-hand"]);
    const stored = db.read(`rooms/${roomId}/data`) as { tasks: { id: string }[] };
    expect(stored.tasks.map((t) => t.id)).toEqual(["cm-0", "added-by-hand"]);
  });

  it("deleting a room forgets it: a later read finds nothing", async () => {
    const { json: created } = await call("POST", "/v1/plans", { title: "Board", plan: plan("Board", ["York"]) });
    const roomId: string = created.roomId;
    await call("GET", `/v1/plans/${roomId}`);
    expect((await call("DELETE", `/v1/plans/${roomId}`)).status).toBe(200);
    expect((await call("GET", `/v1/plans/${roomId}`)).json.error.code).toBe("ROOM_NOT_FOUND");
  });

  // -- row writes (batch) and the manifest ------------------------------------------------------------
  const cachedRoom = async (labels: string[]) => {
    const { json: created } = await call("POST", "/v1/plans", { title: "Board", plan: plan("Board", labels) });
    const read = await call("GET", `/v1/plans/${created.roomId}`);
    return { roomId: created.roomId as string, revision: read.json.meta.revision as number };
  };

  it("a batch writes one row with no read before it and answers the fingerprints of what it saved", async () => {
    const { roomId, revision } = await cachedRoom(["York", "UIUC", "Duke"]);
    const desired = plan("Board", ["York", "UIUC changed", "Duke"]);
    const before = db.downloads.length;
    const body = { upserts: [desired.tasks[1]], expectedRevision: revision };
    const done = await call("POST", `/v1/plans/${roomId}/batch`, body);
    expect(done.status).toBe(200);
    expect(done.json.revision).toBe(revision + 1);
    expect(done.json.plan).toBeUndefined();
    expect(done.json.manifest).toEqual(await planManifest(desired));
    expect(done.json.savedHash).toBe(await canonicalPlanHash(desired));
    const data = db.downloads.slice(before).filter((d) => d.path === `rooms/${roomId}/data`);
    expect(data.map((d) => d.method)).toEqual(["PUT"]);
    expect(JSON.stringify(body).length).toBeLessThan(800);
  });

  it("a batch deletes only what it names, as tombstones, and keeps rows added behind its back", async () => {
    const { roomId, revision } = await cachedRoom(["York", "UIUC", "Duke"]);
    const raw = db.read(`rooms/${roomId}/data`) as { tasks: Json[] };
    raw.tasks.push({ id: "by-hand", label: "New", category: "a", start: "2026-12-01", end: "2026-12-02" });
    db.write(`rooms/${roomId}/data`, raw as unknown as Json);
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { deletes: ["cm-1"], expectedRevision: revision });
    expect(done.status).toBe(200);
    expect(done.json.manifest.order).toEqual(["cm-0", "cm-2", "by-hand"]);
    const stored = db.read(`rooms/${roomId}/data`) as { tasks: { id: string; _deleted?: boolean }[] };
    expect(stored.tasks.find((t) => t.id === "cm-1")?._deleted).toBe(true);
  });

  it("a batch puts back a row deleted straight in the database and applies the order", async () => {
    const { roomId } = await cachedRoom(["York", "UIUC", "Duke"]);
    const desired = plan("Board", ["York", "UIUC", "Duke"]);
    const raw = db.read(`rooms/${roomId}/data`) as { tasks: Json[] };
    raw.tasks.splice(1, 1);
    db.write(`rooms/${roomId}/data`, raw as unknown as Json);
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [desired.tasks[1]], order: ["cm-0", "cm-1", "cm-2"] });
    expect(done.json.manifest).toEqual(await planManifest(desired));
  });

  it("a batch against an old revision saves nothing", async () => {
    const { roomId, revision } = await cachedRoom(["York"]);
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [plan("B", ["x"]).tasks[0]], expectedRevision: revision - 1 });
    expect(done.status).toBe(409);
    expect(done.json.error.code).toBe("REVISION_MISMATCH");
    expect((db.read(`rooms/${roomId}/data`) as { tasks: { label: string }[] }).tasks[0].label).toBe("York");
  });

  it("a batch for another board's key saves nothing", async () => {
    const { roomId, revision } = await cachedRoom(["York"]);
    const task = plan("B", ["x"]).tasks[0];
    const wrong = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [task], expectedRevision: revision, expectedKey: "k2" });
    expect(wrong.status).toBe(409);
    expect(wrong.json.error.code).toBe("BOARD_KEY_MISMATCH");
    const right = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [task], expectedRevision: revision, expectedKey: "k1" });
    expect(right.status).toBe(200);
  });

  it("a batch naming an id twice, or a tombstone as an upsert, is refused", async () => {
    const { roomId } = await cachedRoom(["York"]);
    const task = plan("B", ["x"]).tasks[0];
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [task], deletes: [task.id] })).json.error.code).toBe("INVALID_BODY");
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [{ ...task, _deleted: true }] })).json.error.code).toBe("INVALID_TASK");
  });

  it("the manifest is a few hundred bytes, and an unchanged room costs no download from the database", async () => {
    const { roomId } = await cachedRoom(["York", "UIUC", "Duke"]);
    const before = db.downloads.length;
    const res = await handler(
      new Request(`http://127.0.0.1:8787/v1/plans/${roomId}/manifest`, { headers: { Authorization: `Bearer ${API_KEY}` } }),
      env
    );
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text).manifest).toEqual(await planManifest(plan("Board", ["York", "UIUC", "Duke"])));
    expect(text.length).toBeLessThan(1000);
    const data = db.downloads.slice(before).filter((d) => d.path === `rooms/${roomId}/data`);
    expect(data.map((d) => `${d.status} ${d.bytes}`)).toEqual(["304 0"]);
  });

  it("replace and create answer the manifest when asked", async () => {
    const desired = plan("Board", ["York"]);
    const created = await call("POST", "/v1/plans", { title: "Board", plan: desired, manifest: true });
    expect(created.json.manifest).toEqual(await planManifest(desired));
    const replaced = await call("PUT", `/v1/plans/${created.json.roomId}`, { plan: plan("Board", ["York 2"]), manifest: true });
    expect(replaced.json.manifest.rows["cm-0"]).toBe((await planManifest(plan("Board", ["York 2"]))).rows["cm-0"]);
  });

  it("a plan that carries meta.engineOwned marks its room engine-owned, and nothing clears it", async () => {
    const owned = { ...plan("Board", ["York"]), meta: { title: "Board", coldimailBoard: "k1", engineOwned: true } };
    const created = await call("POST", "/v1/plans", { title: "Board", plan: owned });
    const roomId = created.json.roomId as string;
    expect((db.read(`rooms/${roomId}/meta`) as Record<string, unknown>).engineOwned).toBe(true);
    // a replace whose plan lacks the flag leaves the room's flag set (the rules lock the room on it)
    const replaced = await call("PUT", `/v1/plans/${roomId}`, { plan: plan("Board", ["York"]) });
    expect(replaced.status).toBe(200);
    expect((db.read(`rooms/${roomId}/meta`) as Record<string, unknown>).engineOwned).toBe(true);

    // a room made before the engine owned it is marked by the first batch carrying the flag
    const plain = await call("POST", "/v1/plans", { title: "Plain", plan: plan("Plain", ["Duke"]) });
    const plainId = plain.json.roomId as string;
    expect((db.read(`rooms/${plainId}/meta`) as Record<string, unknown>).engineOwned).toBeUndefined();
    const batch = await call("POST", `/v1/plans/${plainId}/batch`, {
      meta: { title: "Plain", coldimailBoard: "k1", engineOwned: true },
      expectedRevision: 1
    });
    expect(batch.status).toBe(200);
    expect((db.read(`rooms/${plainId}/meta`) as Record<string, unknown>).engineOwned).toBe(true);
  });

  // -- engine-owned rooms: a revision lock, then one row-sized write ---------------------------------
  const engineRoom = async (labels: string[], notesOf?: (i: number) => number) => {
    const desired = enginePlan(labels, notesOf);
    const created = await call("POST", "/v1/plans", { title: "Board", plan: desired });
    expect(created.status).toBe(201);
    const roomId = created.json.roomId as string;
    const check = await call("GET", `/v1/plans/${roomId}/manifest`); // the server now holds the room
    return { roomId, revision: check.json.revision as number, desired };
  };
  const withRow = (p: ReturnType<typeof enginePlan>, index: number, changes: Record<string, unknown>) => ({
    ...p,
    tasks: p.tasks.map((t, i) => (i === index ? { ...t, ...changes } : t))
  });
  const storedHash = async (roomId: string) => canonicalPlanHash(db.read(`rooms/${roomId}/data`));
  const labels = (n: number) => Array.from({ length: n }, (_, i) => `University ${i}`);
  const writesSince = (u0: number) => db.uploads.slice(u0).filter((u) => !u.path.startsWith("user_api_keys"));

  it.each([
    ["a 17 KB board", 36, () => 400],
    ["a 450 KB board", 161, (i: number) => (i === 7 ? 400 : 2800)]
  ])("on %s one changed row costs one lock and one PATCH of that row, and the data is only revalidated", async (_name, count, notesOf) => {
    const { roomId, revision, desired } = await engineRoom(labels(count), notesOf);
    const size = JSON.stringify(db.read(`rooms/${roomId}/data`)).length;
    expect(size).toBeGreaterThan(count > 100 ? 440_000 : 16_000);
    const next = withRow(desired, 7, { status: "completed", progress: 1 });
    const d0 = db.downloads.length;
    const u0 = db.uploads.length;
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[7]], expectedRevision: revision, expectedKey: "k1" });
    expect(done.status).toBe(200);
    expect(done.json.revision).toBe(revision + 1);
    // fingerprints and the manifest as before: of what is saved
    expect(done.json.manifest).toEqual(await planManifest(next));
    expect(done.json.savedHash).toBe(await canonicalPlanHash(next));
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(next));

    const down = db.downloads.slice(d0);
    expect(down.filter((d) => d.path === `rooms/${roomId}/data`).map((d) => `${d.method} ${d.status} ${d.bytes}`)).toEqual(["GET 304 0"]);
    // the API key, the account's access, the room meta, the user handle and the lock's answer (a number)
    expect(down.reduce((sum, d) => sum + d.bytes, 0)).toBeLessThan(800);
    const writes = writesSince(u0);
    expect(writes.map((u) => `${u.method} ${u.path}`)).toEqual([`PUT rooms/${roomId}/meta/revision`, "PATCH "]);
    const patch = JSON.parse(writes[1].body) as Record<string, unknown>;
    expect(Object.keys(patch).sort()).toEqual(
      [
        `rooms/${roomId}/data/tasks/7`,
        `rooms/${roomId}/meta/contentHash`,
        `rooms/${roomId}/meta/dataRevision`,
        `rooms/${roomId}/meta/noteCount`,
        `rooms/${roomId}/meta/taskCount`,
        `rooms/${roomId}/meta/updatedAt`,
        `user_rooms/${UID}/owned/${roomId}/noteCount`,
        `user_rooms/${UID}/owned/${roomId}/taskCount`,
        `user_rooms/${UID}/owned/${roomId}/updatedAt`
      ].sort()
    );
    // The row as stored: the write also stamps the fields it changed (fieldTimestamps, updatedAt,
    // updatedBy), as every API write does since the stale-copy fix.
    const storedRow = db.read(`rooms/${roomId}/data/tasks/7`) as Record<string, unknown>;
    expect(Object.keys(storedRow.fieldTimestamps as Record<string, unknown>).sort()).toEqual(["progress", "status"]);
    expect(writes[1].bytes).toBeLessThan(JSON.stringify(storedRow).length + 700);
    const meta = db.read(`rooms/${roomId}/meta`) as Record<string, unknown>;
    expect(meta.revision).toBe(revision + 1);
    expect(meta.dataRevision).toBe(revision + 1);
    expect(meta.taskCount).toBe(count);

    // the next manifest check is a 304: the server kept the new data under the ETag it has
    const d1 = db.downloads.length;
    const check = await call("GET", `/v1/plans/${roomId}/manifest`);
    expect(check.json.manifest).toEqual(await planManifest(next));
    expect(db.downloads.slice(d1).filter((d) => d.path === `rooms/${roomId}/data`).map((d) => `${d.status} ${d.bytes}`)).toEqual(["304 0"]);
  });

  it("the first write after the engine creates its room downloads no room data (the server kept what it created)", async () => {
    const desired = enginePlan(labels(40), () => 2800);
    const created = await call("POST", "/v1/plans", { title: "Board", plan: desired });
    const roomId = created.json.roomId as string;
    const next = withRow(desired, 3, { status: "completed", progress: 1 });
    const d0 = db.downloads.length;
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[3]], expectedRevision: 1 });
    expect(done.status).toBe(200);
    expect(db.downloads.slice(d0).filter((d) => d.path.startsWith(`rooms/${roomId}/data`)).map((d) => `${d.status} ${d.bytes}`)).toEqual(["304 0"]);
    expect(db.downloads.slice(d0).some((d) => d.path.startsWith("user_rooms/"))).toBe(false);
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(next));
  });

  it("a write killed between the lock and the PATCH leaves the room as it was; the next check sees it and the next pass repairs it", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(20));
    const before = JSON.parse(JSON.stringify(db.read(`rooms/${roomId}`))) as { data: Json; meta: Record<string, Json> };
    const next = withRow(desired, 3, { label: "University 3, moved on", status: "completed", progress: 1 });
    db.beforeRequest = (method, path) => {
      if (method === "PATCH" && path === "") {
        db.beforeRequest = null;
        throw new TypeError("fetch failed: the process was killed"); // the lock landed, the row write never left
      }
    };
    const killed = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[3]], expectedRevision: revision, expectedKey: "k1" });
    expect(killed.status).toBe(500);

    // nothing half written: the data and every stamp as before, only the revision one higher
    const after = db.read(`rooms/${roomId}`) as { data: Json; meta: Record<string, Json> };
    expect(after.data).toEqual(before.data);
    expect(after.meta).toEqual({ ...before.meta, revision: revision + 1 });
    expect(after.meta.dataRevision).toBe(revision); // the lock is ahead of the rows: visible in the meta

    // the next manifest check shows the rows as stored: the change is missing, not hidden
    const check = await call("GET", `/v1/plans/${roomId}/manifest`);
    expect(check.json.revision).toBe(revision + 1);
    expect(check.json.manifest).toEqual(await planManifest(desired));
    expect(check.json.manifest.rows["cm-3"]).not.toBe((await planManifest(next)).rows["cm-3"]);

    // a cut connection may still have delivered the rows: the next pass is told to wait out the lease
    const repair = { upserts: [next.tasks[3]], expectedRevision: check.json.revision, expectedKey: "k1" };
    const early = await call("POST", `/v1/plans/${roomId}/batch`, repair);
    expect([early.status, early.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(desired));
    clockMs += 31_000;
    // then the writer's retry with its old revision is refused; with the checked one it is written
    const stale = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[3]], expectedRevision: revision, expectedKey: "k1" });
    expect(stale.json.error.code).toBe("REVISION_MISMATCH");
    const repaired = await call("POST", `/v1/plans/${roomId}/batch`, repair);
    expect(repaired.status).toBe(200);
    expect(repaired.json.revision).toBe(revision + 2);
    expect((db.read(`rooms/${roomId}/meta`) as Record<string, unknown>).dataRevision).toBe(revision + 2);
    expect(repaired.json.manifest).toEqual(await planManifest(next));
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(next));
    expect((await call("GET", `/v1/plans/${roomId}/manifest`)).json.manifest).toEqual(await planManifest(next));
  });

  // -- a row write still in flight: nobody writes on the rows it is about to replace -----------------
  const held = () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    return { gate, release };
  };
  const secondServer = (fetchFn: FetchLike = db.fetch, accessToken: () => Promise<string> = async () => "owner") => {
    const cache = new EtagCache(8 * 1024 * 1024);
    return createCloudApiHandler({
      nowMs: () => clockMs,
      fetchFn,
      createRtdb: (e) => new FirebaseRtdbClient(e.FIREBASE_DATABASE_URL as string, accessToken, fetchFn, cache)
    });
  };
  const isRowWrite = (input: Parameters<FetchLike>[0], init?: Parameters<FetchLike>[1]) =>
    init?.method === "PATCH" &&
    new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname === "/.json";
  const taskIds = (roomId: string) =>
    (db.read(`rooms/${roomId}/data/tasks`) as Array<{ id: string } | null>).filter(Boolean).map((t) => t!.id);
  const callOn = async (h: ReturnType<typeof createCloudApiHandler>, method: string, path: string, body?: unknown) => {
    const res = await h(
      new Request(`http://127.0.0.1:8787${path}`, {
        method,
        headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      }),
      env
    );
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };

  it("on one server, a write sent while another one's rows are in flight waits for them and keeps both", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(8));
    const { gate, release } = held();
    let holding = true;
    db.beforeRequest = async (method, path) => {
      if (holding && method === "PATCH" && path === "") {
        holding = false;
        await gate; // the first write's rows sit in the network
      }
    };
    const a = withRow(desired, 5, { label: "first write" });
    const first = call("POST", `/v1/plans/${roomId}/batch`, { upserts: [a.tasks[5]], expectedRevision: revision });
    await new Promise((r) => setTimeout(r, 30));
    // the engine, having seen no answer, sends a newer row (the retry of a timeout)
    const b = withRow(a, 5, { label: "second write" });
    const second = call("POST", `/v1/plans/${roomId}/batch`, { upserts: [b.tasks[5]] });
    await new Promise((r) => setTimeout(r, 30));
    release();
    const [one, two] = await Promise.all([first, second]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(two.json.revision).toBe(revision + 2);
    expect(two.json.manifest).toEqual(await planManifest(b));
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(b));
  });

  it("on another server, a write that finds rows in flight looks again, then writes on them; both kept", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(8));
    const { gate, release } = held();
    let holding = true;
    db.beforeRequest = async (method, path) => {
      if (holding && method === "PATCH" && path === "") {
        holding = false;
        await gate;
      }
    };
    const a = withRow(desired, 1, { label: "server A" });
    const first = call("POST", `/v1/plans/${roomId}/batch`, { upserts: [a.tasks[1]], expectedRevision: revision });
    await new Promise((r) => setTimeout(r, 30));
    expect(db.read(`rooms/${roomId}/meta/revision`)).toBe(revision + 1); // A holds the lock, rows not landed
    const b = withRow(a, 6, { label: "server B" });
    const second = callOn(secondServer(), "POST", `/v1/plans/${roomId}/batch`, { upserts: [b.tasks[6]] });
    setTimeout(release, 250); // A's rows land while B is looking again
    const [one, two] = await Promise.all([first, second]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(two.json.revision).toBe(revision + 2);
    expect(two.json.manifest).toEqual(await planManifest(b));
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(b));
  });

  it("a row write answered 5xx may still land: the next write waits for it instead of writing under it", async () => {
    // review round 2, finding 1: a gateway answers 503 while the database applies the rows later
    let late: Parameters<FetchLike> | null = null;
    let fail = false;
    const server = secondServer(async (input, init) => {
      if (fail && isRowWrite(input, init)) {
        fail = false;
        late = [input, init];
        return new Response('{"error":"Service Unavailable"}', { status: 503 });
      }
      return db.fetch(input, init);
    });
    const p = enginePlan(labels(5));
    const roomId = (await callOn(server, "POST", "/v1/plans", { title: "Board", plan: p })).json.roomId as string;
    fail = true;
    const a = await callOn(server, "POST", `/v1/plans/${roomId}/tasks`, { ...p.tasks[0], id: "new-a", label: "A" });
    expect(a.status).toBe(502);
    const b = await callOn(server, "POST", `/v1/plans/${roomId}/tasks`, { ...p.tasks[0], id: "new-b", label: "B" });
    expect([b.status, b.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
    await db.fetch(...late!); // A's rows land now
    const again = await callOn(server, "POST", `/v1/plans/${roomId}/tasks`, { ...p.tasks[0], id: "new-b", label: "B" });
    expect(again.status).toBe(201);
    expect(taskIds(roomId)).toEqual(["cm-0", "cm-1", "cm-2", "cm-3", "cm-4", "new-a", "new-b"]);
    const meta = db.read(`rooms/${roomId}/meta`) as Record<string, unknown>;
    expect(meta.dataRevision).toBe(meta.revision);
  });

  it("a row write the database refused (4xx) can never land: the next write on that server takes the lock over at once", async () => {
    let refuse = false;
    const server = secondServer(async (input, init) => {
      if (refuse && isRowWrite(input, init)) {
        refuse = false;
        return new Response('{"error":"Invalid data"}', { status: 400 });
      }
      return db.fetch(input, init);
    });
    const p = enginePlan(labels(5));
    const roomId = (await callOn(server, "POST", "/v1/plans", { title: "Board", plan: p })).json.roomId as string;
    refuse = true;
    expect((await callOn(server, "POST", `/v1/plans/${roomId}/tasks`, { ...p.tasks[0], id: "new-a", label: "A" })).status).toBe(502);
    const b = await callOn(server, "POST", `/v1/plans/${roomId}/tasks`, { ...p.tasks[0], id: "new-b", label: "B" });
    expect(b.status).toBe(201);
    expect(taskIds(roomId)).toEqual(["cm-0", "cm-1", "cm-2", "cm-3", "cm-4", "new-b"]);
  });

  it("the lease runs from when a server first sees the lock without rows, not from when a queued request began", async () => {
    // review round 2, finding 2: W1 began at t0 and waited in the queue; server 2 locked at t0+25 s
    const g0 = held(); // W0's rows on server 1
    const g1 = held(); // W1's meta read on server 1, until server 2 holds the lock
    const g2 = held(); // server 2's rows
    let hold0 = false;
    let holdMeta = false;
    const s1 = secondServer(async (input, init) => {
      const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname;
      if (hold0 && isRowWrite(input, init)) {
        hold0 = false;
        await g0.gate;
        const res = await db.fetch(input, init);
        holdMeta = true;
        return res;
      }
      if (holdMeta && (init?.method ?? "GET") === "GET" && /\/rooms\/[^/]+\/meta\.json$/.test(path)) {
        holdMeta = false;
        await g1.gate;
      }
      return db.fetch(input, init);
    });
    let hold2 = false;
    const s2 = secondServer(async (input, init) => {
      if (hold2 && isRowWrite(input, init)) {
        hold2 = false;
        g1.release(); // server 2 holds the lock; its rows are in the network
        await g2.gate;
      }
      return db.fetch(input, init);
    });
    const p = enginePlan(labels(6));
    const roomId = (await callOn(s1, "POST", "/v1/plans", { title: "Board", plan: p })).json.roomId as string;
    const t0 = clockMs;
    hold0 = true;
    const w0 = callOn(s1, "POST", `/v1/plans/${roomId}/batch`, { upserts: [{ ...p.tasks[1], label: "w0" }] });
    await new Promise((r) => setTimeout(r, 20));
    const w1 = callOn(s1, "POST", `/v1/plans/${roomId}/batch`, { upserts: [{ ...p.tasks[2], label: "w1" }] });
    await new Promise((r) => setTimeout(r, 20));
    clockMs = t0 + 25_000;
    hold2 = true;
    g0.release();
    expect((await w0).status).toBe(200);
    const fromS2 = callOn(s2, "POST", `/v1/plans/${roomId}/batch`, { upserts: [{ ...p.tasks[3], label: "server 2" }] });
    const r1 = await w1;
    expect([r1.status, r1.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
    clockMs = t0 + 30_000; // 5 s after server 2's lock: its rows may still come
    const w3 = await callOn(s1, "POST", `/v1/plans/${roomId}/batch`, { upserts: [{ ...p.tasks[3], label: "takeover" }] });
    expect([w3.status, w3.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
    g2.release();
    expect((await fromS2).status).toBe(200);
    const rows = db.read(`rooms/${roomId}/data/tasks`) as Array<{ label: string }>;
    expect(rows.slice(1, 4).map((t) => t.label)).toEqual(["w0", p.tasks[2].label, "server 2"]);
    const meta = db.read(`rooms/${roomId}/meta`) as Record<string, unknown>;
    expect(meta.dataRevision).toBe(meta.revision);
  });

  it(
    "a write whose turn never comes (the one before it was canceled mid-way) goes on after the queue wait",
    async () => {
      // review round 2, finding 3: a canceled request never releases the room's queue
      const { roomId, revision, desired } = await engineRoom(labels(8));
      db.beforeRequest = (method, path) => {
        if (method === "PATCH" && path === "") {
          db.beforeRequest = null;
          return new Promise<void>(() => {}); // never answers, never lands: the request is gone
        }
      };
      const a = withRow(desired, 1, { label: "canceled" });
      void call("POST", `/v1/plans/${roomId}/batch`, { upserts: [a.tasks[1]], expectedRevision: revision });
      await new Promise((r) => setTimeout(r, 30));
      const b = withRow(desired, 2, { label: "next" });
      const started = Date.now();
      const waited = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [b.tasks[2]] });
      expect(Date.now() - started).toBeGreaterThanOrEqual(QUEUE_WAIT_MS - 50);
      expect([waited.status, waited.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
      clockMs += 31_000;
      const taken = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [b.tasks[2]] });
      expect(taken.status).toBe(200);
      expect(taken.json.revision).toBe(revision + 2);
      expect(await storedHash(roomId)).toBe(await canonicalPlanHash(b));
    },
    QUEUE_WAIT_MS + 8_000
  );

  it("a lock whose rows never came (a server killed between them): 503 until the lease ends, then taken over", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(8));
    db.write(`rooms/${roomId}/meta/revision`, revision + 1); // another server locked, then died
    const next = withRow(desired, 2, { status: "completed", progress: 1 });
    const body = { upserts: [next.tasks[2]], expectedRevision: revision + 1 };
    const early = await call("POST", `/v1/plans/${roomId}/batch`, body);
    expect([early.status, early.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(desired));
    clockMs += 10_000;
    expect((await call("POST", `/v1/plans/${roomId}/batch`, body)).status).toBe(503);
    clockMs += 25_000; // 35 s since this server first saw the lock without rows
    const taken = await call("POST", `/v1/plans/${roomId}/batch`, body);
    expect(taken.status).toBe(200);
    expect(taken.json.revision).toBe(revision + 2);
    expect((db.read(`rooms/${roomId}/meta`) as Record<string, unknown>).dataRevision).toBe(revision + 2);
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(next));
  });

  // -- review round 3: rows of a lock that come late, and a delete that overtakes a live write -------
  const labelOf = (roomId: string, i: number) => (db.read(`rooms/${roomId}/data/tasks/${i}`) as { label: string }).label;

  it(
    "a row write whose access token comes late is never sent, so it cannot land on a lock taken over meanwhile",
    async () => {
      // review round 3, finding 1: the access token step had no timeout, and the row write's 10 s began after it
      db.honoursAbort = true;
      const token = held();
      let holdToken = false;
      const server = secondServer(db.fetch, async () => {
        if (holdToken) {
          holdToken = false;
          await token.gate; // the cached token just expired, and the refresh is slow
        }
        return "owner";
      });
      const p = enginePlan(labels(8));
      const roomId = (await callOn(server, "POST", "/v1/plans", { title: "Board", plan: p })).json.roomId as string;
      const revision = (await callOn(server, "GET", `/v1/plans/${roomId}/manifest`)).json.revision as number;
      let armed = true;
      db.beforeRequest = (method, path) => {
        if (armed && method === "PUT" && path === `rooms/${roomId}/meta/revision`) {
          armed = false;
          holdToken = true; // the next token asked for is the row write's, right after this lock
        }
      };
      const oldPass = withRow(p, 1, { label: "old pass", status: "completed", progress: 1 });
      const first = callOn(server, "POST", `/v1/plans/${roomId}/batch`, { upserts: [oldPass.tasks[1]], expectedRevision: revision, expectedKey: "k1" });
      await new Promise((r) => setTimeout(r, 50));
      expect(db.read(`rooms/${roomId}/meta/revision`)).toBe(revision + 1); // locked, its rows wait for the token

      // the engine's next pass (its own call timed out) waits in the room's queue, then sees the lock
      const newPass = withRow(p, 1, { label: "new pass" });
      const body = { upserts: [newPass.tasks[1]], expectedRevision: revision + 1, expectedKey: "k1" };
      let taken = await callOn(server, "POST", `/v1/plans/${roomId}/batch`, body);
      if (taken.status !== 200) {
        expect([taken.status, taken.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
        clockMs += 31_000;
        taken = await callOn(server, "POST", `/v1/plans/${roomId}/batch`, body);
      }
      expect(taken.status).toBe(200);
      expect(labelOf(roomId, 1)).toBe("new pass");

      // the token comes: the old pass's rows must not leave now, nor be reported saved
      token.release();
      const old = await first;
      expect(labelOf(roomId, 1)).toBe("new pass");
      expect([old.status, old.json.error?.code]).toEqual([504, "RTDB_TIMEOUT"]);
      const meta = db.read(`rooms/${roomId}/meta`) as Record<string, unknown>;
      expect(meta.dataRevision).toBe(meta.revision);
    },
    30_000
  );

  it(
    "a takeover writes the whole data: rows of the lock it took over that land meanwhile are replaced, and its answer is what is stored",
    async () => {
      // review round 3, finding 2: the takeover wrote a row diff, so rows landing between its read and its
      // write stayed under a commit marker that said everything was written
      db.honoursAbort = true;
      const { roomId, revision, desired } = await engineRoom(labels(8));
      const late = held();
      let holdRows = true;
      let landBeforeLock = false;
      db.beforeRequest = async (method, path) => {
        if (holdRows && method === "PATCH" && path === "") {
          holdRows = false;
          await late.gate; // the database got the rows but applies them late
        } else if (landBeforeLock && method === "PUT" && path === `rooms/${roomId}/meta/revision`) {
          landBeforeLock = false;
          late.release();
          await new Promise((r) => setTimeout(r, 0)); // applied now: after the takeover read the data, before its lock
        }
      };
      const oldPass = withRow(desired, 1, { label: "old pass", status: "completed", progress: 1 });
      const first = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [oldPass.tasks[1]], expectedRevision: revision, expectedKey: "k1" });
      expect([first.status, first.json.error?.code]).toEqual([504, "RTDB_TIMEOUT"]);

      // the engine's next pass: row 1 as stored (the change is undone in its plan), row 5 changed
      const check = await call("GET", `/v1/plans/${roomId}/manifest`);
      expect(check.json.revision).toBe(revision + 1);
      const newPass = withRow(desired, 5, { label: "new pass" });
      const body = { upserts: [newPass.tasks[5]], expectedRevision: revision + 1, expectedKey: "k1" };
      expect((await call("POST", `/v1/plans/${roomId}/batch`, body)).status).toBe(503);
      clockMs += 31_000;
      landBeforeLock = true;
      const taken = await call("POST", `/v1/plans/${roomId}/batch`, body);
      expect(taken.status).toBe(200);
      expect(taken.json.revision).toBe(revision + 2);
      expect(taken.json.manifest).toEqual(await planManifest(newPass));

      // what it answered is what is stored: the late row is replaced, not hidden under the commit marker
      expect((await call("GET", `/v1/plans/${roomId}/manifest`)).json.manifest).toEqual(taken.json.manifest);
      expect(labelOf(roomId, 1)).toBe(desired.tasks[1].label);
      expect(labelOf(roomId, 5)).toBe("new pass");
    },
    30_000
  );

  it(
    "a delete waits out rows in flight and takes the lock, so a write it overtook in the room queue puts nothing back",
    async () => {
      // review round 3, finding 3: after its 12 s in the queue the delete went on while a write was still live
      db.honoursAbort = true;
      const { roomId, desired } = await engineRoom(labels(8));
      const rows = held();
      let slowLock = true;
      let holdRows = true;
      db.beforeRequest = async (method, path, body) => {
        const keys = method === "PATCH" && path === "" && body && typeof body === "object" ? Object.keys(body) : [];
        if (slowLock && method === "PUT" && path === `rooms/${roomId}/meta/revision`) {
          slowLock = false;
          await new Promise((r) => setTimeout(r, 4_500)); // a slow database: under the lock's 5 s
        } else if (holdRows && keys.some((k) => k.startsWith(`rooms/${roomId}/data/tasks/`))) {
          holdRows = false;
          await rows.gate; // the row write is slow too, inside its 10 s
        } else if (keys.includes(`rooms/${roomId}`)) {
          setTimeout(rows.release, 50); // the write's rows reach the database just after the delete
        }
      };
      const changed = withRow(desired, 2, { label: "written", status: "completed", progress: 1 });
      const write = call("POST", `/v1/plans/${roomId}/batch`, { upserts: [changed.tasks[2]], expectedKey: "k1" });
      await new Promise((r) => setTimeout(r, 50));
      let deleted = await call("DELETE", `/v1/plans/${roomId}`);
      if (deleted.status !== 200) {
        // it waited the queue out while the write's rows were in flight: told to send again
        expect([deleted.status, deleted.json.error?.code]).toEqual([503, "ROOM_WRITE_PENDING"]);
        rows.release();
        expect((await write).status).toBe(200);
        deleted = await call("DELETE", `/v1/plans/${roomId}`);
      }
      expect(deleted.status).toBe(200);
      await write;
      // a deleted room stays deleted: no rows, stamps or owner pointer come back
      expect(db.read(`rooms/${roomId}`)).toBeNull();
      expect(db.read(`user_rooms/${UID}/owned/${roomId}`)).toBeNull();
    },
    QUEUE_WAIT_MS + 15_000
  );

  it("an engine room made before the commit marker takes the whole-room write once, then rows", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(6));
    db.write(`rooms/${roomId}/meta/dataRevision`, null); // as boards-io's server left its rooms
    const one = withRow(desired, 1, { status: "completed", progress: 1 });
    const u0 = db.uploads.length;
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [one.tasks[1]], expectedRevision: revision })).status).toBe(200);
    expect(writesSince(u0).map((u) => `${u.method} ${u.path}`)).toContain(`PUT rooms/${roomId}/data`);
    expect((db.read(`rooms/${roomId}/meta`) as Record<string, unknown>).dataRevision).toBe(revision + 1);
    const two = withRow(one, 2, { status: "completed", progress: 1 });
    const u1 = db.uploads.length;
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [two.tasks[2]], expectedRevision: revision + 1 })).status).toBe(200);
    expect(writesSince(u1).map((u) => `${u.method} ${u.path}`)).toEqual([`PUT rooms/${roomId}/meta/revision`, "PATCH "]);
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(two));
  });

  it("a write whose PATCH landed but whose answer was lost: the next check shows it saved", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(20));
    const next = withRow(desired, 5, { status: "completed", progress: 1 });
    db.beforeRequest = (method, path, body) => {
      if (method === "PATCH" && path === "") {
        db.beforeRequest = null;
        for (const [sub, value] of Object.entries(body as Record<string, Json>)) db.write(sub, value);
        throw new TypeError("fetch failed: the answer was lost");
      }
    };
    const lost = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[5]], expectedRevision: revision, expectedKey: "k1" });
    expect(lost.status).toBe(500);
    const check = await call("GET", `/v1/plans/${roomId}/manifest`);
    expect(check.json.revision).toBe(revision + 1);
    expect(check.json.manifest).toEqual(await planManifest(next));
  });

  it("a write the server did not make (a late row write, a hand edit) shows in the next read and the next answer", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(10));
    const next = withRow(desired, 1, { status: "completed", progress: 1 });
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[1]], expectedRevision: revision })).status).toBe(200);
    // straight into the database, no revision change: what a row write landing late would do
    db.write(`rooms/${roomId}/data/tasks/4/label`, "written late");
    const check = await call("GET", `/v1/plans/${roomId}/manifest`);
    const truth = withRow(next, 4, { label: "written late" });
    expect(check.json.manifest).toEqual(await planManifest(truth));
    // a write on top starts from the room as stored, and says so in its answer
    const more = withRow(truth, 6, { status: "completed", progress: 1 });
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [more.tasks[6]], expectedRevision: revision + 1 });
    expect(done.json.manifest).toEqual(await planManifest(more));
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(more));
  });

  it("another writer who took the lock first: one 412, a fresh read, and both changes kept", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(10));
    const next = withRow(desired, 7, { status: "completed", progress: 1 });
    db.beforeRequest = (method, path) => {
      if (method === "PUT" && path === `rooms/${roomId}/meta/revision`) {
        db.beforeRequest = null; // another server instance locks and commits its row first
        db.write(`rooms/${roomId}/meta/revision`, revision + 1);
        db.write(`rooms/${roomId}/data/tasks/2/label`, "the other writer's row");
        db.write(`rooms/${roomId}/meta/dataRevision`, revision + 1);
      }
    };
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[7]] });
    expect(done.status).toBe(200);
    expect(done.json.revision).toBe(revision + 2);
    const both = withRow(next, 2, { label: "the other writer's row" });
    expect(done.json.manifest).toEqual(await planManifest(both));
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(both));
  });

  it("with ETags this server cannot compute, writes still land and reads stay right (they only cost a full answer)", async () => {
    db.etagSalt = "-other-form";
    const { roomId, revision, desired } = await engineRoom(labels(12));
    const next = withRow(desired, 2, { status: "completed", progress: 1 });
    const u0 = db.uploads.length;
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [next.tasks[2]], expectedRevision: revision });
    expect(done.status).toBe(200);
    // the first lock is refused showing the same number and its real ETag; the second takes it
    expect(writesSince(u0).map((u) => `${u.method} ${u.path}`)).toEqual([
      `PUT rooms/${roomId}/meta/revision`,
      `PUT rooms/${roomId}/meta/revision`,
      "PATCH "
    ]);
    expect(db.read(`rooms/${roomId}/meta/revision`)).toBe(revision + 1);
    const check = await call("GET", `/v1/plans/${roomId}/manifest`);
    expect(check.json.manifest).toEqual(await planManifest(next));
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(next));
  });

  it("the plan's meta is written by its changed leaves: a new tombstone, not the whole meta", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(6));
    const meta1 = { ...desired.meta, tombstones: { old: { deletedAt: "2026-12-01T00:00:00.000Z", entityType: "task" } } };
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { meta: meta1, expectedRevision: revision })).status).toBe(200);
    const meta2 = { ...meta1, tombstones: { ...meta1.tombstones, gone: { deletedAt: "2026-12-05T00:00:00.000Z", entityType: "task" } } };
    const u0 = db.uploads.length;
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { meta: meta2, expectedRevision: revision + 1 })).status).toBe(200);
    const patch = JSON.parse(writesSince(u0)[1].body) as Record<string, unknown>;
    expect(Object.keys(patch).filter((k) => k.includes("/data/"))).toEqual([`rooms/${roomId}/data/meta/tombstones/gone`]);
    expect((db.read(`rooms/${roomId}/data/meta/tombstones`) as Record<string, unknown>).old).toBeDefined();
  });

  it("rows removed at the end, added, and reordered all land as stored by the whole-room path", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(8));
    const extra = plan("x", ["New A", "New B"]).tasks.map((t, i) => ({ ...t, id: `new-${i}` }));
    const added = await call("POST", `/v1/plans/${roomId}/batch`, {
      upserts: extra,
      deletes: ["cm-2"],
      order: ["new-1", "cm-0", "cm-1", "cm-3", "cm-4", "cm-5", "cm-6", "cm-7", "new-0"],
      expectedRevision: revision
    });
    expect(added.status).toBe(200);
    const stored = (db.read(`rooms/${roomId}/data`) as { tasks: Array<{ id: string; _deleted?: boolean }> }).tasks;
    expect(stored.filter((t) => !t._deleted).map((t) => t.id)).toEqual(["new-1", "cm-0", "cm-1", "cm-3", "cm-4", "cm-5", "cm-6", "cm-7", "new-0"]);
    expect(stored.find((t) => t.id === "cm-2")?._deleted).toBe(true);
    expect(added.json.manifest).toEqual((await call("GET", `/v1/plans/${roomId}/manifest`)).json.manifest);
    // a replace that drops rows (removal allowed) shortens the stored list, with no hole
    const replaced = await call("PUT", `/v1/plans/${roomId}`, { plan: enginePlan(labels(3)), allowTaskRemoval: true });
    expect(replaced.status).toBe(200);
    const list = (db.read(`rooms/${roomId}/data`) as { tasks: unknown[] }).tasks;
    expect(Array.isArray(list) && Object.keys(list).length === list.length && !list.includes(null)).toBe(true);
    expect((await call("GET", `/v1/plans/${roomId}`)).json.plan.tasks.map((t: { id: string }) => t.id)).toEqual(["cm-0", "cm-1", "cm-2"]);
    expect(await storedHash(roomId)).toBe(await canonicalPlanHash(enginePlan(labels(3))));
  });

  it("a room people edit keeps the whole-room compare-and-set (no revision lock)", async () => {
    const { roomId, revision } = await cachedRoom(["York", "UIUC"]);
    const u0 = db.uploads.length;
    const done = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [plan("Board", ["York", "UIUC 2"]).tasks[1]], expectedRevision: revision });
    expect(done.status).toBe(200);
    const writes = writesSince(u0).map((u) => `${u.method} ${u.path}`);
    expect(writes).toContain(`PUT rooms/${roomId}/data`);
    expect(writes).not.toContain(`PUT rooms/${roomId}/meta/revision`);
  });

  it("any key but the engine's gets 403 ENGINE_OWNED_ROOM on every write to an engine-owned room; reads stay allowed", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(4));
    const before = JSON.stringify(db.read(`rooms/${roomId}`));
    const task = { ...desired.tasks[1], label: "changed by another key" };
    const attempts: Array<[string, string, unknown]> = [
      ["POST", `/v1/plans/${roomId}/batch`, { upserts: [task], expectedRevision: revision }],
      ["PUT", `/v1/plans/${roomId}`, { plan: desired }],
      ["PATCH", `/v1/plans/${roomId}`, { title: "Renamed" }],
      ["DELETE", `/v1/plans/${roomId}`, undefined],
      ["POST", `/v1/plans/${roomId}/tasks`, { ...task, id: "new-one" }],
      ["PATCH", `/v1/plans/${roomId}/tasks/cm-1`, { label: "x" }],
      ["DELETE", `/v1/plans/${roomId}/tasks/cm-1`, undefined]
    ];
    for (const [method, path, body] of attempts) {
      const refused = await call(method, path, body, OTHER_KEY);
      expect([method, path, refused.status, refused.json.error?.code]).toEqual([method, path, 403, "ENGINE_OWNED_ROOM"]);
    }
    const mcp = await call(
      "POST",
      "/v1/mcp",
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "jantt_cloud_update_task", arguments: { roomId, taskId: "cm-1", patch: { label: "x" } } } },
      OTHER_KEY
    );
    expect(mcp.json.result.isError).toBe(true);
    expect(mcp.json.result.content[0].text).toContain("kept by the Coldimail engine");
    expect(JSON.stringify(db.read(`rooms/${roomId}`))).toBe(before);

    expect((await call("GET", `/v1/plans/${roomId}`, undefined, OTHER_KEY)).status).toBe(200);
    expect((await call("GET", `/v1/plans/${roomId}/manifest`, undefined, OTHER_KEY)).status).toBe(200);
    expect((await call("GET", "/v1/plans", undefined, OTHER_KEY)).json.plans.map((p: { roomId: string }) => p.roomId)).toContain(roomId);
    // the engine's own key still writes
    expect((await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [task], expectedRevision: revision })).status).toBe(200);
  });

  it("no other key may make a room engine-owned, by create or by a write carrying the flag", async () => {
    const created = await call("POST", "/v1/plans", { title: "Board", plan: enginePlan(labels(2)) }, OTHER_KEY);
    expect([created.status, created.json.error?.code]).toEqual([403, "ENGINE_OWNED_ROOM"]);
    const plain = await call("POST", "/v1/plans", { title: "Plain", plan: plan("Plain", ["Duke"]) }, OTHER_KEY);
    const roomId = plain.json.roomId as string;
    const marked = await call("POST", `/v1/plans/${roomId}/batch`, { meta: { title: "Plain", engineOwned: true } }, OTHER_KEY);
    expect([marked.status, marked.json.error?.code]).toEqual([403, "ENGINE_OWNED_ROOM"]);
    expect((db.read(`rooms/${roomId}/meta`) as Record<string, unknown>).engineOwned).toBeUndefined();
  });

  it("with no engine key configured, no key may change an engine-owned room", async () => {
    const { roomId, revision, desired } = await engineRoom(labels(3));
    env = { FIREBASE_DATABASE_URL: DB };
    const refused = await call("POST", `/v1/plans/${roomId}/batch`, { upserts: [desired.tasks[0]], expectedRevision: revision });
    expect([refused.status, refused.json.error?.code]).toEqual([403, "ENGINE_OWNED_ROOM"]);
  });

  it("the room cache counts the memory a text takes, two bytes per character in any alphabet", () => {
    const cache = new EtagCache(1000);
    cache.set("a", "e1", "x".repeat(400));
    expect(cache.totalBytes).toBe(800);
    cache.set("b", "e2", "ü".repeat(300)); // 600 bytes: the older entry goes
    expect(cache.size).toBe(1);
    expect(cache.get("a")).toBeUndefined();
    cache.set("c", "e3", "€".repeat(600)); // larger than the whole cache: not kept
    expect(cache.get("c")).toBeUndefined();
  });
});
