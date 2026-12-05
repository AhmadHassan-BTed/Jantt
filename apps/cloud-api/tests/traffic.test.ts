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
import { EtagCache, FirebaseRtdbClient } from "../src/rtdb";
import type { Env, FetchLike } from "../src/types";

const DB = "http://127.0.0.1:9400";
const API_KEY = "jnt_live_traffictesttraffictest00";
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
  /** Called before each request is applied; a throw stands for a write killed on the way. */
  beforeRequest: ((method: string, path: string, body: Json) => void) | null = null;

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
      if (Array.isArray(node) && Number(leaf) === node.length - 1) node.pop();
      else delete node[leaf];
    } else node[leaf] = JSON.parse(JSON.stringify(value));
  }

  async etagOf(path: string): Promise<string> {
    return emulatorEtag(this.read(path)) + this.etagSalt;
  }

  bytes(filter: (d: { method: string; path: string }) => boolean = () => true): number {
    return this.downloads.filter(filter).reduce((sum, d) => sum + d.bytes, 0);
  }

  fetch: FetchLike = async (input, init) => {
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
      this.beforeRequest?.(method, path, null);
      const etag = await this.etagOf(path);
      if (ifNoneMatch && ifNoneMatch === etag) return answer(304, null, etag);
      return answer(200, JSON.stringify(this.read(path)), headers.get("X-Firebase-ETag") ? etag : undefined);
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Json) : null;
    if (method !== "GET") this.uploads.push({ method, path, bytes: init?.body ? String(init.body).length : 0, body: String(init?.body ?? "") });
    this.beforeRequest?.(method, path, body);
    if (method === "PUT") {
      if (ifMatch && ifMatch !== (await this.etagOf(path))) {
        return answer(412, JSON.stringify(this.read(path)), await this.etagOf(path));
      }
      this.write(path, body);
      return silent ? answer(204, null) : answer(200, JSON.stringify(this.read(path)), await this.etagOf(path));
    }
    if (method === "PATCH") {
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

function plan(title: string, labels: string[]) {
  return {
    meta: { title, coldimailBoard: "k1" },
    categories: { a: { label: "A", color: "#112233" } },
    tasks: labels.map((label, i) => ({
      id: `cm-${i}`,
      label,
      category: "a",
      start: "2026-12-01",
      end: "2026-12-20",
      status: "in-progress",
      progress: 0.5,
      notes: "x".repeat(400)
    }))
  };
}

describe("database traffic of the local server", () => {
  let db: FakeRtdb;
  let handler: ReturnType<typeof createCloudApiHandler>;
  let env: Env;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await handler(
      new Request(`http://127.0.0.1:8787${path}`, {
        method,
        headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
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
    db.write(`api_entitlements/${UID}`, { uid: UID, enabled: true, tier: "admin", grantedAt: "x", grantedBy: "x", updatedAt: "x" });
    db.write(`users/${UID}`, { uid: UID, username: "traffic" });
    // a fresh cache per test (the shared isolate cache would carry rooms between tests)
    const cache = new EtagCache(8 * 1024 * 1024);
    handler = createCloudApiHandler({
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
