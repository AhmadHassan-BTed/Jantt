// @vitest-environment node
/**
 * database.rules.json on the Realtime Database emulator's own rules engine: the engine-owned room
 * lock. Clients are the Firebase JS SDK with the emulator's mock user tokens (signed-in GitHub
 * users, as the rules require); "the server" is the emulator's admin token, as the cloud API's
 * service account is on the real database (admin access bypasses the rules there too).
 *
 * Run with the traffic cases: apps/playground/scripts/measure-traffic.sh (TRAFFIC_EMULATOR_PORT).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { connectDatabaseEmulator, get, getDatabase, ref, set, update, type Database } from "firebase/database";

const EMU_PORT = Number(process.env.TRAFFIC_EMULATOR_PORT || 0);
const NS = "rules-engine-owned";
const REST = `http://127.0.0.1:${EMU_PORT}`;
const RULES = readFileSync(new URL("../../../../database.rules.json", import.meta.url), "utf8");
const ROOM = "room-0123456789abcdef0123456789abcdef";
const NORMAL = "room-fedcba9876543210fedcba9876543210";
const NOW = "2026-12-05T12:00:00.000Z";

const apps: FirebaseApp[] = [];

function client(uid: string | null): Database {
  const app = initializeApp(
    { apiKey: "demo-key", projectId: "demo-traffic", databaseURL: `https://${NS}.firebaseio.com` },
    `${uid ?? "anon"}-${Math.random().toString(36).slice(2)}`
  );
  apps.push(app);
  const db = getDatabase(app);
  connectDatabaseEmulator(
    db,
    "127.0.0.1",
    EMU_PORT,
    uid ? { mockUserToken: { sub: uid, user_id: uid, firebase: { sign_in_provider: "github.com", identities: {} } } } : undefined
  );
  return db;
}

async function admin(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${REST}/${path}.json?ns=${NS}`, {
    method,
    headers: { Authorization: "Bearer owner" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function room(roomId: string, engineOwned: boolean | undefined) {
  const meta: Record<string, unknown> = {
    roomId,
    title: "Board",
    ownerUid: "alice",
    ownerUsername: "alice",
    createdAt: NOW,
    updatedAt: NOW,
    revision: 1,
    contentHash: "00ff",
    taskCount: 1,
    noteCount: 0
  };
  if (engineOwned !== undefined) meta.engineOwned = engineOwned;
  return {
    meta,
    members: {
      alice: { uid: "alice", username: "alice", displayName: "Alice", role: "owner", joinedAt: NOW },
      bob: { uid: "bob", username: "bob", displayName: "Bob", role: "editor", joinedAt: NOW },
      carol: { uid: "carol", username: "carol", displayName: "Carol", role: "viewer", joinedAt: NOW }
    },
    data: {
      meta: { title: "Board" },
      tasks: [{ id: "t1", label: "York", start: "2026-12-01", end: "2026-12-10", category: "a" }]
    }
  };
}

const denied = (write: Promise<unknown>) => expect(write).rejects.toThrow(/permission[_ ]denied/i);

describe.skipIf(!EMU_PORT)("rules: engine-owned rooms (emulator rules engine)", () => {
  let alice: Database;
  let bob: Database;
  let carol: Database;
  let anon: Database;

  beforeAll(async () => {
    const res = await fetch(`${REST}/.settings/rules.json?ns=${NS}`, {
      method: "PUT",
      headers: { Authorization: "Bearer owner" },
      body: RULES
    });
    expect(res.status, await res.text()).toBe(200);
    alice = client("alice");
    bob = client("bob");
    carol = client("carol");
    anon = client(null);
  });

  beforeEach(async () => {
    expect((await admin("PUT", `rooms/${ROOM}`, room(ROOM, true))).status).toBe(200);
    expect((await admin("PUT", `rooms/${NORMAL}`, room(NORMAL, undefined))).status).toBe(200);
  });

  afterAll(async () => {
    for (const app of apps) await deleteApp(app);
  });

  it("refuses every member's write to the plan, owner and editor included, whole or in part", async () => {
    for (const db of [alice, bob]) {
      await denied(set(ref(db, `rooms/${ROOM}/data`), { meta: { title: "edited" }, tasks: [{ id: "t1", label: "x" }] }));
      await denied(set(ref(db, `rooms/${ROOM}/data/tasks/0/label`), "edited"));
      await denied(update(ref(db, `rooms/${ROOM}/data`), { "tasks/0": { id: "t1", label: "edited" }, meta: { title: "x" } }));
    }
    await denied(set(ref(carol, `rooms/${ROOM}/data/tasks/0/label`), "edited"));
    await denied(set(ref(alice, `rooms/${ROOM}/data`), null));
    const stored = await (await admin("GET", `rooms/${ROOM}/data/tasks/0/label`)).json();
    expect(stored).toBe("York");
  });

  it("refuses lifting the lock, alone or together with a plan write", async () => {
    await denied(set(ref(alice, `rooms/${ROOM}/meta/engineOwned`), false));
    await denied(set(ref(alice, `rooms/${ROOM}/meta/engineOwned`), null));
    await denied(update(ref(alice, `rooms/${ROOM}`), { "meta/engineOwned": null, "data/tasks/0/label": "edited" }));
    await denied(update(ref(alice, `rooms/${ROOM}`), { "meta/engineOwned": false, "data/tasks/0/label": "edited" }));
    // Deleting the room to create it again with another plan is refused too.
    await denied(set(ref(alice, `rooms/${ROOM}`), null));
    await denied(update(ref(alice), { [`rooms/${ROOM}`]: null }));
    expect(await (await admin("GET", `rooms/${ROOM}/meta/engineOwned`)).json()).toBe(true);
  });

  it("lets the server write the plan, and viewers and the link read it", async () => {
    const res = await admin("PUT", `rooms/${ROOM}/data/tasks/0/label`, "from the server");
    expect(res.status).toBe(200);
    expect((await get(ref(anon, `rooms/${ROOM}/data/tasks/0/label`))).val()).toBe("from the server");
    expect((await get(ref(carol, `rooms/${ROOM}/data`))).exists()).toBe(true);
    // The rest of the room works as for any room: the owner renames it.
    await expect(set(ref(alice, `rooms/${ROOM}/meta/title`), "Renamed")).resolves.toBeUndefined();
  });

  it("keeps a room without the flag as it was, and lets no client set the flag", async () => {
    await expect(set(ref(bob, `rooms/${NORMAL}/data/tasks/0/label`), "edited by an editor")).resolves.toBeUndefined();
    await expect(
      set(ref(alice, `rooms/${NORMAL}/data`), { meta: { title: "Board" }, tasks: [{ id: "t1", label: "owner" }] })
    ).resolves.toBeUndefined();
    await denied(set(ref(alice, `rooms/${NORMAL}/meta/engineOwned`), true));
    await denied(set(ref(carol, `rooms/${NORMAL}/data/tasks/0/label`), "viewer"));
    await expect(set(ref(alice, `rooms/${NORMAL}/meta/engineOwned`), false)).resolves.toBeUndefined();
    await denied(set(ref(alice, `rooms/${NORMAL}/meta/engineOwned`), true));
  });
});
