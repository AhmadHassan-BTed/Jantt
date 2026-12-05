// @vitest-environment jsdom
/**
 * Database download per case, measured on the Realtime Database emulator through a byte-counting
 * proxy. The clients are the real web app's sync code (useRoomSync with the real roomService and
 * presenceService, the Firebase JS SDK, one Firebase app per tab) and the real cloud API handler.
 *
 * Run: apps/playground/scripts/measure-traffic.sh (starts the emulator, runs this file, stops it).
 * Each case fails when its bytes pass the limit in LIMITS, so a traffic regression fails the run.
 *   TRAFFIC_EMULATOR_PORT  the emulator's database port (required; the file is skipped without it)
 *   TRAFFIC_IDLE_MS        idle time of cases (a) and (b) (default 60 s; 600000 for 10 minutes)
 *   TRAFFIC_OUT            a JSON file the measured rows are written to
 *   TRAFFIC_ASSERT=0       measure only, check no limit
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { writeFileSync } from "node:fs";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { connectDatabaseEmulator, getDatabase } from "firebase/database";
import {
  calculatePlanHash,
  decodePlanFromRtdb,
  encodePlanForRtdb,
  generateRoomId,
  sanitizePlanForJson,
  type JanttData
} from "@jantt/core";
import { createCloudApiHandler } from "../../../cloud-api/src/index";
import { sha256Hex } from "../../../cloud-api/src/crypto";
import { EtagCache, FirebaseRtdbClient } from "../../../cloud-api/src/rtdb";
import type { Env } from "../../../cloud-api/src/types";
import type { SavedProject } from "../types";
import type { UserProfile } from "../firebase/types";
import { ByteProxy } from "./byteProxy";
import { bytesOf, makeBoard } from "./boards";

const EMU_PORT = Number(process.env.TRAFFIC_EMULATOR_PORT || 0);
const REST = `http://127.0.0.1:${EMU_PORT}`;
const IDLE_MS = Number(process.env.TRAFFIC_IDLE_MS || 60_000);
const CHECK = process.env.TRAFFIC_ASSERT !== "0";
const KB = 1024;

/**
 * Upper limits per case, in bytes downloaded from the database by all clients of the case. Set from
 * the measured values after the fix with a margin; a change that brings back a whole-board download
 * where there should be none fails here.
 */
const LIMITS: Record<string, number | Record<string, number>> = {
  "a idle 1 tab": 12 * KB,
  "b idle 2 tabs": 24 * KB,
  "c edit 450 KB, 1 tab": 24 * KB,
  "c edit 450 KB, 3 tabs": 72 * KB,
  "c edit 60 KB, 3 tabs": 48 * KB,
  // Only the commit's meta stamps travel with an edit, not the rest of meta.
  "c edit 450 KB with 600 tombstones, 3 tabs": 72 * KB,
  // The API's side is the cloud API's own (its conditional PUT is answered with the whole plan).
  "d api replace 450 KB, 1 tab": { tab1: 560 * KB, api: 560 * KB },
  "d api update 450 KB, 1 tab": { tab1: 560 * KB, api: 560 * KB },
  "d api replace 60 KB, 1 tab": { tab1: 80 * KB, api: 80 * KB },
  "d api update 60 KB, 1 tab": { tab1: 80 * KB, api: 80 * KB },
  "d api replace 450 KB, 1 tab (no server cache)": { tab1: 560 * KB, api: 1100 * KB },
  "d api update 450 KB, 1 tab (no server cache)": { tab1: 560 * KB, api: 1100 * KB },
  "d api replace 60 KB, 1 tab (no server cache)": { tab1: 80 * KB, api: 160 * KB },
  "d api update 60 KB, 1 tab (no server cache)": { tab1: 80 * KB, api: 160 * KB },
  // The stale tab loads the plan once and its older copy waits at the stale-copy prompt (no save);
  // the fresh tab's edit is written alone. (Without the guard: 2 merges, 3.2 MB.)
  "e stale + fresh tab, 450 KB": 600 * KB,
  "f page load 450 KB (cached copy)": 560 * KB,
  "f page load 450 KB (link)": 560 * KB,
  "g concurrent edits of one task, 450 KB": { tab1: 1500 * KB, tab2: 1500 * KB },
  "i proposed api task write 450 KB, 1 tab": { tab1: 12 * KB, api: 12 * KB },
  "j server write whole, one row, 17 KB, 1 tab": { server: 40 * KB, tab1: 40 * KB },
  "j server write lock, one row, 17 KB, 1 tab": { server: 2 * KB, tab1: 2 * KB },
  "j server write whole, two rows, 17 KB, 1 tab": { server: 40 * KB, tab1: 40 * KB },
  "j server write lock, two rows, 17 KB, 1 tab": { server: 2 * KB, tab1: 2 * KB },
  // A hidden tab downloads the plan once when shown, not once per write.
  "h hidden tab, 5 API updates, 450 KB": { tab1: 700 * KB }
};

const OWNER: UserProfile = {
  uid: "uid-owner",
  username: "owner",
  displayUsername: "owner",
  displayName: "Owner",
  createdAt: "",
  updatedAt: ""
};
const API_KEY = "jnt_live_traffictesttraffictest00";

interface Row {
  case: string;
  bytes: number;
  perClient: Record<string, number>;
  /** Bytes each client sent to the database (requests, frames). */
  upPerClient?: Record<string, number>;
  saves: number;
  ms: number;
  note?: string;
  /** Firebase messages by client, action and path: count and bytes. */
  messages?: Record<string, { count: number; bytes: number }>;
}
const rows: Row[] = [];

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

async function rest<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${REST}/${path}.json`, {
    method,
    headers: { Authorization: "Bearer owner" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Room {
  roomId: string;
  /** The room's data as a client decodes it (the cached copy of a tab that saw it). */
  data: JanttData;
}

async function seedRoom(plan: JanttData, extraMeta: Record<string, unknown> = {}): Promise<Room> {
  const roomId = generateRoomId();
  const now = new Date().toISOString();
  const clean = sanitizePlanForJson(plan);
  const meta = {
    roomId,
    title: clean.meta?.title || "Board",
    ownerUid: OWNER.uid,
    ownerUsername: OWNER.username,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    contentHash: calculatePlanHash(clean),
    taskCount: clean.tasks.length,
    noteCount: 0,
    theme: "noir",
    ...extraMeta
  };
  await rest("PUT", `rooms/${roomId}`, {
    meta,
    members: { [OWNER.uid]: { uid: OWNER.uid, username: OWNER.username, displayName: OWNER.displayName, role: "owner", joinedAt: now } },
    data: encodePlanForRtdb(clean)
  });
  await rest("PUT", `user_rooms/${OWNER.uid}/owned/${roomId}`, {
    roomId,
    title: meta.title,
    ownerUid: OWNER.uid,
    ownerUsername: OWNER.username,
    role: "owner",
    createdAt: now,
    updatedAt: now
  });
  return { roomId, data: await roomData(roomId) };
}

async function roomData(roomId: string): Promise<JanttData> {
  return decodePlanFromRtdb((await rest<JanttData>("GET", `rooms/${roomId}/data`)) ?? ({ tasks: [] } as unknown as JanttData));
}

async function revisionOf(roomId: string): Promise<number> {
  return (await rest<number>("GET", `rooms/${roomId}/meta/revision`)) || 0;
}

function cachedProject(room: Room, data: JanttData = room.data, acked: JanttData = room.data, revision = 1): SavedProject {
  return {
    id: `room-${room.roomId}`,
    name: "Board",
    updatedAt: new Date().toISOString(),
    data,
    source: "room",
    roomId: room.roomId,
    role: "collaborator",
    revision,
    etag: calculatePlanHash(acked)
  };
}

interface TabState {
  sync: { syncStatus: string; activeRoomRole?: string | null; staleCopyPrompt?: unknown };
  parsed: JanttData | null;
  setParsed: (data: JanttData | null) => void;
}

interface Tab {
  label: string;
  /** This tab's copy of the hook's timing (the hidden-tab pause). */
  timing: { hiddenPauseMs: number };
  state: () => TabState;
  edit: (change: (data: JanttData) => void) => Promise<void>;
  close: () => Promise<void>;
}

let proxy: ByteProxy;
const openTabs = new Set<Tab>();

/** Opens a "browser tab": its own Firebase app (own connection) and its own copy of the sync modules. */
async function openTab(
  label: string,
  projects: SavedProject[],
  activeId: string,
  user: UserProfile | null = OWNER,
  url = "/"
): Promise<Tab> {
  const port = await proxy.listen(label);
  const app: FirebaseApp = initializeApp(
    { apiKey: "demo-key", projectId: "demo-traffic", databaseURL: "https://fake-server.firebaseio.com" },
    `${label}-${Math.random().toString(36).slice(2)}`
  );
  const rtdb = getDatabase(app);
  // The emulator's admin token: rules are not under test here, bytes are.
  connectDatabaseEmulator(rtdb, "127.0.0.1", port, { mockUserToken: "owner" });

  vi.resetModules();
  vi.doMock("../firebase/firebaseConfig", () => ({
    default: app,
    rtdb,
    auth: { currentUser: user ? { uid: user.uid } : null },
    githubProvider: {},
    isPermissionDeniedError: (error: unknown) => {
      if (!error) return false;
      const err = error as { code?: unknown; message?: unknown };
      return /permission[_ ]denied/i.test(`${String(err.code ?? "")} ${String(err.message ?? error)}`);
    }
  }));
  vi.doMock("../firebase/githubVerificationService", () => ({ ENABLE_GITHUB_VERIFICATION_GATE: false }));
  const syncModule = await import("../hooks/useRoomSync");
  const { useRoomSync } = syncModule;
  // Older builds have no pause; the case then measures a tab that keeps listening.
  const timing = (syncModule as { roomStreamTiming?: { hiddenPauseMs: number } }).roomStreamTiming ?? { hiddenPauseMs: 0 };
  const { listenToUserRooms } = await import("../firebase/roomService");
  const editor = await import("../hooks/useEditorState");

  let latest: TabState | null = null;
  const noop = () => {};
  function Harness() {
    const [list, setList] = useState(projects);
    const [activeProjectId, setActiveProjectId] = useState(activeId);
    const [parsed, setParsed] = useState<JanttData | null>(() => projects.find((p) => p.id === activeId)?.data ?? null);
    const sync = useRoomSync({
      customProjects: list,
      setCustomProjects: setList,
      activeProjectId,
      setActiveProjectId,
      parsedData: parsed,
      setParsedData: setParsed,
      setJsonText: noop,
      setPeople: noop,
      setTeams: noop,
      setValidationResult: noop,
      showToast: noop,
      captureSnapshot: noop,
      userProfile: user,
      isCloudVerified: true
    });
    // The app's room list (App.tsx): the user's pointers and each room's meta.
    useEffect(() => (user ? listenToUserRooms(user.uid, noop) : undefined), []);
    latest = { sync: sync as TabState["sync"], parsed, setParsed };
    return null;
  }

  window.history.replaceState(null, "", url);
  const container = document.createElement("div");
  const root: Root = createRoot(container);
  await act(async () => root.render(<Harness />));
  const tab: Tab = {
    label,
    timing,
    state: () => latest as TabState,
    edit: async (change) => {
      // As the editor commits an edit (useEditorState): field stamps, then the plan's commit meta.
      const prev = latest!.parsed!;
      const next = structuredClone(prev) as JanttData;
      change(next);
      const nowIso = new Date().toISOString();
      const committed = editor.withCommitMeta(
        editor.stampLocalChanges(prev, next, { peerId: label, nowIso, syncStatusProgress: true }),
        label,
        nowIso
      );
      await act(async () => latest!.setParsed(committed));
    },
    close: async () => {
      openTabs.delete(tab);
      await act(async () => root.unmount());
      await deleteApp(app);
    }
  };
  openTabs.add(tab);
  return tab;
}

/** Waits until no client received a byte for `quietMs` (or `maxMs` passed). */
async function settle(quietMs = 3000, maxMs = 60_000): Promise<void> {
  const start = Date.now();
  let last = proxy.down() + (proxy.snapshot().api?.up ?? 0);
  let lastChange = Date.now();
  while (Date.now() - start < maxMs) {
    await sleep(250);
    const now = proxy.down() + (proxy.snapshot().api?.up ?? 0);
    if (now !== last) {
      last = now;
      lastChange = Date.now();
    } else if (Date.now() - lastChange >= quietMs) {
      return;
    }
  }
}

async function waitFor(check: () => boolean | Promise<boolean>, maxMs = 30_000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > maxMs) {
      const states = [...openTabs].map((t) => `${t.label}:${t.state()?.sync.syncStatus}`).join(" ");
      throw new Error(`timed out (${states}; ${JSON.stringify(proxy.snapshot())})`);
    }
    await sleep(100);
  }
}

async function measure(name: string, roomId: string | null, action: () => Promise<void>, note?: string): Promise<Row> {
  await settle(1500);
  const rev0 = roomId ? await revisionOf(roomId) : 0;
  proxy.reset();
  proxy.trace.length = 0;
  proxy.tracing = true;
  const t0 = Date.now();
  await action();
  await settle();
  const snap = proxy.snapshot();
  const perClient: Record<string, number> = {};
  const upPerClient: Record<string, number> = {};
  for (const [label, c] of Object.entries(snap)) {
    if (c.down > 0) perClient[label] = c.down;
    if (c.up > 0) upPerClient[label] = c.up;
  }
  proxy.tracing = false;
  const messages: Record<string, { count: number; bytes: number }> = {};
  const requests = new Map<string, string>();
  for (const m of proxy.trace) {
    if (m.dir === "up" && m.r !== undefined) requests.set(`${m.label}#${m.r}`, `${m.action} ${m.path}`);
  }
  for (const m of proxy.trace) {
    if (m.dir === "up") continue;
    const answered = m.action.startsWith("resp:") ? requests.get(`${m.label}#${m.r}`) ?? "?" : "";
    const key = `${m.label} ${m.action} ${(answered || m.path).replace(/room-[0-9a-f]{32}/, "{room}")}`;
    const entry = (messages[key] ??= { count: 0, bytes: 0 });
    entry.count += 1;
    entry.bytes += m.bytes;
  }
  const row: Row = {
    case: name,
    messages,
    bytes: proxy.down(),
    perClient,
    upPerClient,
    saves: roomId ? (await revisionOf(roomId)) - rev0 : 0,
    ms: Date.now() - t0,
    note
  };
  rows.push(row);
  console.log(`[traffic] ${name}: ${(row.bytes / KB).toFixed(1)} KB ${JSON.stringify(perClient)} saves=${row.saves}`);
  const limit = LIMITS[name];
  if (CHECK) expect(limit, `${name} has no byte limit in LIMITS`).toBeDefined();
  if (CHECK && typeof limit === "number") expect(row.bytes, name).toBeLessThanOrEqual(limit);
  if (CHECK && limit && typeof limit === "object") {
    for (const [label, max] of Object.entries(limit)) expect(perClient[label] ?? 0, `${name}: ${label}`).toBeLessThanOrEqual(max);
  }
  return row;
}

async function closeAll(): Promise<void> {
  for (const tab of [...openTabs]) await tab.close();
}

function editOneTask(data: JanttData, label = `edited ${Date.now()}`): void {
  data.tasks[0] = { ...data.tasks[0], label };
}

// The cloud API: the real handler and the real database client, through the proxy as "api".
async function apiClient(cacheBytes: number) {
  const port = await proxy.listen("api");
  const cache = cacheBytes > 0 ? new EtagCache(cacheBytes) : null;
  const handler = createCloudApiHandler({
    createRtdb: (e: Env) => new FirebaseRtdbClient(e.FIREBASE_DATABASE_URL as string, async () => "owner", undefined, cache)
  });
  const env: Env = { FIREBASE_DATABASE_URL: `http://127.0.0.1:${port}` };
  return async (method: string, path: string, body?: unknown) => {
    const res = await handler(
      new Request(`http://127.0.0.1:8787${path}`, {
        method,
        headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      }),
      env
    );
    const json = (await res.json()) as Record<string, any>;
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
    return json;
  };
}

describe.skipIf(!EMU_PORT)("database download per case (emulator)", () => {
  const big = makeBoard(450 * KB, 3000, "Team board");
  const small = makeBoard(60 * KB, 1000, "Client board");
  const heavyMeta = makeBoard(450 * KB, 3000, "Team board, 600 tombstones", 600);

  beforeAll(async () => {
    proxy = new ByteProxy(EMU_PORT);
    await rest("DELETE", "");
    await rest("PUT", `api_keys/hashes/${await sha256Hex(API_KEY)}`, { uid: OWNER.uid, keyId: "key_t", prefix: "p", createdAt: "2026-12-05" });
    await rest("PUT", `api_entitlements/${OWNER.uid}`, { uid: OWNER.uid, enabled: true, tier: "admin", grantedAt: "x", grantedBy: "x", updatedAt: "x" });
    await rest("PUT", `users/${OWNER.uid}`, { uid: OWNER.uid, username: OWNER.username });
    console.log(`[traffic] boards: ${(bytesOf(big) / KB).toFixed(0)} KB (${big.tasks.length} tasks), ${(bytesOf(small) / KB).toFixed(0)} KB (${small.tasks.length} tasks)`);
  });

  afterAll(async () => {
    await closeAll();
    await proxy?.close();
    if (process.env.TRAFFIC_OUT) writeFileSync(process.env.TRAFFIC_OUT, JSON.stringify({ idleMs: IDLE_MS, rows }, null, 2));
  });

  it("(f) page load: a cached copy of the room, and the room opened from a link", async () => {
    const room = await seedRoom(big);
    await measure("f page load 450 KB (cached copy)", room.roomId, async () => {
      const tab = await openTab("tab1", [cachedProject(room)], `room-${room.roomId}`);
      await waitFor(() => tab.state().sync.syncStatus === "in-sync");
    });
    await closeAll();
    await measure("f page load 450 KB (link)", room.roomId, async () => {
      const tab = await openTab("tab1", [], "default", OWNER, `/?room=${room.roomId}`);
      await waitFor(() => (tab.state().parsed?.tasks.length ?? 0) === room.data.tasks.length);
    });
    await closeAll();
  }, 180_000);

  it("(a, b) idle tabs, presence included", async () => {
    const room = await seedRoom(big);
    const tab1 = await openTab("tab1", [cachedProject(room)], `room-${room.roomId}`);
    await waitFor(() => tab1.state().sync.syncStatus === "in-sync");
    await measure("a idle 1 tab", room.roomId, async () => void (await sleep(IDLE_MS)), `${IDLE_MS / 1000} s`);
    const tab2 = await openTab("tab2", [cachedProject(room)], `room-${room.roomId}`);
    await waitFor(() => tab2.state().sync.syncStatus === "in-sync");
    await measure("b idle 2 tabs", room.roomId, async () => void (await sleep(IDLE_MS)), `${IDLE_MS / 1000} s`);
    await closeAll();
  }, 3 * IDLE_MS + 180_000);

  it("(c) one human edit with 1 and with 3 tabs open", async () => {
    for (const [board, size, counts] of [
      [big, "450 KB", [1, 3]],
      [small, "60 KB", [3]],
      [heavyMeta, "450 KB with 600 tombstones", [3]]
    ] as const) {
      for (const count of counts) {
        const room = await seedRoom(board);
        const tabs: Tab[] = [];
        for (let i = 1; i <= count; i++) {
          const tab = await openTab(`tab${i}`, [cachedProject(room)], `room-${room.roomId}`);
          await waitFor(() => tab.state().sync.syncStatus === "in-sync");
          tabs.push(tab);
        }
        await measure(`c edit ${size}, ${count} tab${count > 1 ? "s" : ""}`, room.roomId, async () => {
          await tabs[0].edit((d) => editOneTask(d));
          await waitFor(async () => (await revisionOf(room.roomId)) > 1);
        });
        await closeAll();
      }
    }
  }, 300_000);

  it("(d) one API replace and one API update, with one tab open", async () => {
    for (const cacheBytes of [8 * 1024 * 1024, 0]) {
      const tag = cacheBytes ? "" : " (no server cache)";
      for (const [board, size] of [
        [big, "450 KB"],
        [small, "60 KB"]
      ] as const) {
        const room = await seedRoom(board);
        const call = await apiClient(cacheBytes);
        const tab = await openTab("tab1", [cachedProject(room)], `room-${room.roomId}`);
        await waitFor(() => tab.state().sync.syncStatus === "in-sync");
        // The server reads the room once (its first request); the cases measure the next writes.
        const read = await call("GET", `/v1/plans/${room.roomId}`);
        const plan = read.plan as JanttData;
        plan.tasks[1] = { ...plan.tasks[1], label: "replaced by the engine" };
        await measure(`d api replace ${size}, 1 tab${tag}`, room.roomId, async () => {
          await call("PUT", `/v1/plans/${room.roomId}`, { plan });
          await waitFor(() => tab.state().parsed?.tasks[1]?.label === "replaced by the engine");
        });
        await measure(`d api update ${size}, 1 tab${tag}`, room.roomId, async () => {
          await call("PATCH", `/v1/plans/${room.roomId}/tasks/${plan.tasks[2].id}`, { label: "updated by the engine" });
          await waitFor(() => tab.state().parsed?.tasks[2]?.label === "updated by the engine");
        });
        await closeAll();
      }
    }
  }, 300_000);

  it("(i) the proposed API task write (a plan for the cloud API, raw REST): only the task node and meta", async () => {
    // Not the cloud API's code: what one task update downloads if the API writes the task node with
    // that node's ETag (If-Match) and stamps meta with a silent PATCH, instead of the whole plan.
    const room = await seedRoom(big);
    const port = await proxy.listen("api");
    const base = `http://127.0.0.1:${port}`;
    const tab = await openTab("tab1", [cachedProject(room)], `room-${room.roomId}`);
    await waitFor(() => tab.state().sync.syncStatus === "in-sync");
    const task = `rooms/${room.roomId}/data/tasks/2`;
    await measure("i proposed api task write 450 KB, 1 tab", room.roomId, async () => {
      const read = await fetch(`${base}/${task}.json`, { headers: { Authorization: "Bearer owner", "X-Firebase-ETag": "true" } });
      const etag = read.headers.get("ETag") ?? "";
      const current = (await read.json()) as Record<string, unknown>;
      const put = await fetch(`${base}/${task}.json`, {
        method: "PUT",
        headers: { Authorization: "Bearer owner", "If-Match": etag },
        body: JSON.stringify({ ...current, label: "updated by the engine" })
      });
      expect(put.status).toBe(200);
      await put.text();
      const meta = await fetch(`${base}/rooms/${room.roomId}/meta.json?print=silent`, {
        method: "PATCH",
        headers: { Authorization: "Bearer owner" },
        body: JSON.stringify({ revision: { ".sv": { increment: 1 } }, updatedAt: new Date().toISOString() })
      });
      expect(meta.status).toBe(204);
      await waitFor(() => tab.state().parsed?.tasks[2]?.label === "updated by the engine");
    });
    await closeAll();
  }, 120_000);

  it("(j) engine-owned room, the server's write: whole conditional PUT vs a version lock and a silent multi-path update", async () => {
    // Raw REST, the server's side of one engine pass on a 17 KB board of 60 rows (boards-io's case).
    // "whole": what the server does today (a conditional PUT of the whole plan answers with the
    // whole plan; meta stamped silently). "lock": the server is the room's only writer (the rules
    // lock), so a conditional PUT on the tiny meta/revision node is the optimistic lock, and one
    // silent multi-path PATCH writes only the changed rows (their array paths are stable while the
    // lock holds) and the stamps. The stored shape is unchanged, so every room stays readable.
    const board = makeBoard(16_837, 270, "Engine board");
    for (const [variant, count] of [["one row", 1], ["two rows", 2]] as const) {
      for (const proto of ["whole", "lock"] as const) {
        const room = await seedRoom(board, { engineOwned: true });
        const id = room.roomId;
        const port = await proxy.listen("server");
        const base = `http://127.0.0.1:${port}`;
        const auth = { Authorization: "Bearer owner" };
        const tab = await openTab("tab1", [cachedProject(room)], `room-${id}`);
        await waitFor(() => tab.state().sync.syncStatus === "in-sync");
        // The server holds the plan and both ETags from its previous pass.
        const dataRead = await fetch(`${base}/rooms/${id}/data.json`, { headers: { ...auth, "X-Firebase-ETag": "true" } });
        const dataTag = dataRead.headers.get("ETag") ?? "";
        const plan = (await dataRead.json()) as { tasks: Array<Record<string, unknown>>; meta: Record<string, unknown> };
        const revRead = await fetch(`${base}/rooms/${id}/meta/revision.json`, { headers: { ...auth, "X-Firebase-ETag": "true" } });
        const revTag = revRead.headers.get("ETag") ?? "";
        const revision = (await revRead.json()) as number;
        const changed = Array.from({ length: count }, (_, k) => 3 + 7 * k);
        const label = (i: number) => `engine pass, row ${i}`;
        const now = new Date().toISOString();
        await measure(`j server write ${proto}, ${variant}, 17 KB, 1 tab`, id, async () => {
          if (proto === "whole") {
            const next = structuredClone(plan);
            for (const i of changed) next.tasks[i] = { ...next.tasks[i], label: label(i) };
            next.meta = { ...next.meta, updatedAt: now };
            const put = await fetch(`${base}/rooms/${id}/data.json`, { method: "PUT", headers: { ...auth, "If-Match": dataTag }, body: JSON.stringify(next) });
            expect(put.status).toBe(200);
            await put.text();
            const meta = await fetch(`${base}/rooms/${id}/meta.json?print=silent`, {
              method: "PATCH",
              headers: auth,
              body: JSON.stringify({ revision: revision + 1, updatedAt: now })
            });
            expect(meta.status).toBe(204);
          } else {
            const lock = await fetch(`${base}/rooms/${id}/meta/revision.json`, { method: "PUT", headers: { ...auth, "If-Match": revTag }, body: JSON.stringify(revision + 1) });
            expect(lock.status).toBe(200);
            await lock.text();
            const updates: Record<string, unknown> = { "data/meta/updatedAt": now, "meta/updatedAt": now };
            for (const i of changed) updates[`data/tasks/${i}`] = { ...plan.tasks[i], label: label(i) };
            const patch = await fetch(`${base}/rooms/${id}.json?print=silent`, { method: "PATCH", headers: auth, body: JSON.stringify(updates) });
            expect(patch.status).toBe(204);
          }
          await waitFor(() => tab.state().parsed?.tasks[changed[changed.length - 1]]?.label === label(changed[changed.length - 1]));
        });
        expect(tab.state().parsed?.tasks.length).toBe(plan.tasks.length);
        await closeAll();
      }
    }
  }, 240_000);

  it("(g) concurrent edits of one task, by two tabs and by the API, all kept", async () => {
    const room = await seedRoom(big);
    const tab1 = await openTab("tab1", [cachedProject(room)], `room-${room.roomId}`);
    const tab2 = await openTab("tab2", [cachedProject(room)], `room-${room.roomId}`);
    await waitFor(() => tab1.state().sync.syncStatus === "in-sync" && tab2.state().sync.syncStatus === "in-sync");
    const call = await apiClient(8 * 1024 * 1024);
    await call("GET", `/v1/plans/${room.roomId}`);
    const id = room.data.tasks[4].id;
    await measure("g concurrent edits of one task, 450 KB", room.roomId, async () => {
      // Both within one debounce window, so the two saves race.
      await tab1.edit((d) => {
        d.tasks[4] = { ...d.tasks[4], label: "label from tab 1" };
      });
      await tab2.edit((d) => {
        d.tasks[4] = { ...d.tasks[4], end: "2026-05-28" };
      });
      await sleep(600);
      await call("PATCH", `/v1/plans/${room.roomId}/tasks/${id}`, { progress: 0.9 });
      await waitFor(async () => {
        const t = (await roomData(room.roomId)).tasks[4];
        return t.label === "label from tab 1" && t.end === "2026-05-28" && t.progress === 0.9;
      });
      await waitFor(() =>
        [tab1, tab2].every((tab) => {
          const t = tab.state().parsed?.tasks[4];
          return t?.label === "label from tab 1" && t?.end === "2026-05-28" && t?.progress === 0.9;
        })
      );
    });
    const final = await roomData(room.roomId);
    expect(final.tasks.map((t) => t.id)).toEqual(room.data.tasks.map((t) => t.id));
    await closeAll();
  }, 240_000);

  it("(h) a hidden tab while the API writes 5 times, then shown again", async () => {
    const room = await seedRoom(big);
    const tab = await openTab("tab1", [cachedProject(room)], `room-${room.roomId}`);
    tab.timing.hiddenPauseMs = 2000;
    await waitFor(() => tab.state().sync.syncStatus === "in-sync");
    const call = await apiClient(8 * 1024 * 1024);
    await call("GET", `/v1/plans/${room.roomId}`);
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    try {
      visibility = "hidden";
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      await sleep(3000);
      await measure("h hidden tab, 5 API updates, 450 KB", room.roomId, async () => {
        for (let i = 0; i < 5; i++) {
          await call("PATCH", `/v1/plans/${room.roomId}/tasks/${room.data.tasks[i].id}`, { label: `engine update ${i}` });
        }
        await settle(2000);
        visibility = "visible";
        await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
        await waitFor(() => tab.state().parsed?.tasks[4]?.label === "engine update 4");
      });
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
    await closeAll();
  }, 240_000);

  it("(e) a stale tab and a fresh tab editing the same board: no save loop", async () => {
    const room = await seedRoom(big);
    const fresh = await openTab("fresh", [cachedProject(room)], `room-${room.roomId}`);
    await waitFor(() => fresh.state().sync.syncStatus === "in-sync");
    // The room moves on while the stale tab is closed (an engine write).
    const call = await apiClient(8 * 1024 * 1024);
    const read = await call("GET", `/v1/plans/${room.roomId}`);
    const moved = read.plan as JanttData;
    moved.tasks[3] = { ...moved.tasks[3], label: "engine moved on" };
    await call("PUT", `/v1/plans/${room.roomId}`, { plan: moved });
    await waitFor(() => fresh.state().parsed?.tasks[3]?.label === "engine moved on");
    // The stale tab: its copy is the old room plus an unsaved edit of its own.
    const staleData = structuredClone(room.data);
    staleData.tasks[5] = { ...staleData.tasks[5], label: "stale tab's own edit" };
    let stale: Tab | null = null;
    await measure(
      "e stale + fresh tab, 450 KB",
      room.roomId,
      async () => {
        stale = await openTab("stale", [cachedProject(room, staleData, room.data)], `room-${room.roomId}`);
        await sleep(4000);
        await fresh.edit((d) => editOneTask(d, "fresh tab's edit"));
        await stale!.edit((d) => {
          d.tasks[7] = { ...d.tasks[7], label: "stale tab's second edit" };
        });
        // A loop would keep saving; the case watches 30 s after the last edit.
        await sleep(30_000);
      },
      "stale tab reopened with an old copy and an unsaved edit, then both tabs edit"
    );
    const final = await roomData(room.roomId);
    expect(final.tasks[3].label).toBe("engine moved on");
    expect(final.tasks[0].label).toBe("fresh tab's edit");
    // The stale tab's copy is an older copy (its unstamped edit of tasks[5]): the stale-copy guard holds
    // it at the prompt. Nothing of it is written, and both its edits stay on that tab for the person.
    const held = (stale as Tab | null)!.state();
    expect(held.sync.staleCopyPrompt).toBeTruthy();
    expect(held.parsed?.tasks[5]?.label).toBe("stale tab's own edit");
    expect(held.parsed?.tasks[7]?.label).toBe("stale tab's second edit");
    expect(final.tasks[5].label).toBe(room.data.tasks[5].label);
    expect(final.tasks[7].label).toBe(room.data.tasks[7].label);
    const last = rows[rows.length - 1];
    // Expected: the fresh edit (1); the stale tab writes nothing until the person chooses; more is a loop.
    if (CHECK) expect(last.saves).toBe(1);
    await closeAll();
  }, 240_000);
});
