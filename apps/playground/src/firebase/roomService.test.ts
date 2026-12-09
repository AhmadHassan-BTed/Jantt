import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calculatePlanHash, type JanttData } from "@jantt/core";
import type { FullRoomPayload, RoomMember, UserProfile } from "./dtos";
import { fake } from "../test/fake-rtdb";

vi.mock("firebase/database", async () => (await import("../test/fake-rtdb")).fake.sdk);
// The real guard, watched: one test makes it question a copy the partial save would take.
vi.mock("./stale-copy-guard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./stale-copy-guard")>();
  return { ...actual, isOlderCopy: vi.fn(actual.isOlderCopy) };
});
vi.mock("./firebaseConfig", () => ({
  rtdb: {},
  auth: { currentUser: null as null | { uid: string } },
  isPermissionDeniedError: (e: any) => /permission[_ ]denied/i.test(`${e?.code ?? ""} ${e?.message ?? e}`)
}));

import { auth } from "./firebaseConfig";
import {
  createRoom,
  deleteRoom,
  getRoom,
  joinRoomViaInvite,
  listenToRoom,
  listenToUserRooms,
  removeMemberFromRoom,
  removeTeamFromRoom,
  renameRoom,
  saveRoomDataAtomic,
  shareRoomWithTeam,
  shareRoomWithUser,
  updateMemberRole,
  StaleCopyError,
  isStaleCopyError
} from "./roomService";
import { stampLocalChanges } from "../hooks/useEditorState";
import { isOlderCopy } from "./stale-copy-guard";
import { prepareVersionRestore } from "../utils";

const ROOM = "room_test01";
const NOW = "2026-01-01T00:00:00.000Z";

function profile(uid: string, extra: Partial<UserProfile> = {}): UserProfile {
  return { uid, username: uid, displayUsername: uid, displayName: uid.toUpperCase(), createdAt: NOW, updatedAt: NOW, ...extra };
}

const alice = profile("alice", { photoURL: "https://avatars.example/alice.png" });
const bob = profile("bob");
const carol = profile("carol");
const dave = profile("dave");

function plan(taskOverrides: Record<string, unknown> = {}): JanttData {
  return {
    meta: { title: "Roadmap" },
    tasks: [{ id: "t1", label: "Design", category: "dev", start: "2026-01-05", end: "2026-01-09", ...taskOverrides }]
  } as unknown as JanttData;
}

function member(p: UserProfile, role: RoomMember["role"], extra: Partial<RoomMember> = {}): RoomMember {
  return { uid: p.uid, username: p.username, displayName: p.displayName, role, joinedAt: NOW, ...extra };
}

function seedRoom(data: JanttData = plan()) {
  fake.seed(`rooms/${ROOM}`, {
    meta: { roomId: ROOM, title: "Roadmap", ownerUid: "alice", ownerUsername: "alice", createdAt: NOW, updatedAt: NOW, revision: 3, contentHash: "x" },
    members: { alice: member(alice, "owner"), bob: member(bob, "editor"), carol: member(carol, "viewer") },
    presence: { carol: { uid: "carol", username: "carol", status: "online" } },
    data
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** `next` as an edit of `prev` made in the app: every editor commit stamps what it changed. */
function edit(prev: JanttData, next: JanttData, nowIso = "2026-01-02T00:00:00.000Z"): JanttData {
  return stampLocalChanges(prev, next, { peerId: "peer-bob", nowIso, syncStatusProgress: false });
}

beforeEach(() => {
  fake.reset();
  (auth as { currentUser: { uid: string } | null }).currentUser = { uid: "alice" };
});

describe("createRoom", () => {
  it("writes no shared secret and no undefined fields", async () => {
    const room = await createRoom(bob, "  ", plan());
    expect(room.meta.secretKey).toBeUndefined();
    const stored = fake.getAt(`rooms/${room.meta.roomId}`);
    expect(stored.meta).not.toHaveProperty("secretKey");
    expect(stored.members.bob).not.toHaveProperty("photoURL");
    expect(stored.meta.title).toBe("Roadmap");
    expect(fake.getAt(`user_rooms/bob/owned/${room.meta.roomId}/role`)).toBe("owner");
  });

  it("uses the canonical room id format, which every other call accepts", async () => {
    const room = await createRoom(bob, "Plan", plan());
    // 128-bit unguessable suffix: link-readable rooms are protected only by their id.
    expect(room.meta.roomId).toMatch(/^room-[0-9a-f]{32}$/);
    await expect(getRoom(room.meta.roomId)).resolves.not.toBeNull();
  });

  it("stores GitHub avatars only, as the rules require", async () => {
    const room = await createRoom(alice, "Plan", plan());
    expect(fake.getAt(`rooms/${room.meta.roomId}/members/alice`)).not.toHaveProperty("photoURL");

    const octo = profile("octo", { photoURL: "https://avatars.githubusercontent.com/u/1?v=4" });
    await shareRoomWithUser(room.meta.roomId, octo, "viewer");
    expect(fake.getAt(`rooms/${room.meta.roomId}/members/octo/photoURL`)).toBe("https://avatars.githubusercontent.com/u/1?v=4");
  });
});

describe("room writes clean the board's custom statuses", () => {
  const dirty = [
    { id: "apply-now", label: "Apply now", color: "#16A34A", category: "active", description: "refused by the rules" },
    { id: "Bad Id", label: "Bad", color: "#000000", category: "todo" },
    ...Array.from({ length: 41 }, (_, i) => ({ id: `s${i}`, label: "x".repeat(70), color: "#000000", category: "todo" }))
  ];
  const withStatuses = (statuses: unknown) => ({ ...plan(), meta: { title: "Roadmap", statuses } }) as unknown as JanttData;
  const expectClean = (stored: unknown) => {
    const list = stored as Array<Record<string, unknown>>;
    expect(list).toHaveLength(40);
    expect(list[0]).toEqual({ id: "apply-now", label: "Apply now", color: "#16A34A", category: "active" });
    expect(list.every((d) => (d.label as string).length <= 60 && /^[a-z0-9][a-z0-9_-]*$/.test(d.id as string))).toBe(true);
  };

  it("createRoom stores the cleaned list", async () => {
    const room = await createRoom(alice, "Plan", withStatuses(dirty));
    expectClean(fake.getAt(`rooms/${room.meta.roomId}/data/meta/statuses`));
  });

  it("saveRoomDataAtomic stores the cleaned list, and drops a list with nothing valid", async () => {
    seedRoom();
    await saveRoomDataAtomic(ROOM, edit(plan(), withStatuses(dirty)), bob, plan());
    expectClean(fake.getAt(`rooms/${ROOM}/data/meta/statuses`));
    const current = (await getRoom(ROOM))!.data;
    await saveRoomDataAtomic(ROOM, edit(current, withStatuses([{ id: "Nope", label: "" }])), bob, current);
    expect(fake.getAt(`rooms/${ROOM}/data/meta/statuses`) ?? null).toBeNull();
  });
});

describe("legacy edit keys", () => {
  function seedLegacyRoom(roomId: string) {
    fake.seed(`rooms/${roomId}`, {
      meta: { roomId, title: "Old", ownerUid: "alice", ownerUsername: "alice", createdAt: NOW, updatedAt: NOW, revision: 1, contentHash: "x", secretKey: "key_0123456789" },
      members: { alice: member(alice, "owner") },
      data: plan()
    });
  }

  it("never returns the key and lets the owner's client delete it", async () => {
    seedLegacyRoom("room_legacy1");
    const room = await getRoom("room_legacy1");
    expect(room?.meta).not.toHaveProperty("secretKey");
    await flush();
    expect(fake.getAt("rooms/room_legacy1/meta/secretKey")).toBeNull();
    expect(fake.getAt("rooms/room_legacy1/meta/title")).toBe("Old");
  });

  it("does not attempt the owner-only cleanup for other users", async () => {
    seedLegacyRoom("room_legacy2");
    (auth as { currentUser: { uid: string } | null }).currentUser = { uid: "bob" };
    const events: unknown[] = [];
    listenToRoom("room_legacy2", (room) => events.push(room?.meta));
    await flush();
    expect(events[0]).not.toHaveProperty("secretKey");
    expect(fake.getAt("rooms/room_legacy2/meta/secretKey")).toBe("key_0123456789");
    expect(fake.state.updates).toHaveLength(0);
  });
});

describe("renameRoom", () => {
  it("renames the room and the owner's pointer", async () => {
    seedRoom();
    fake.seed(`user_rooms/alice/owned/${ROOM}`, { roomId: ROOM, title: "Roadmap", role: "owner" });
    await expect(renameRoom(ROOM, "  Launch plan  ", alice)).resolves.toBe("Launch plan");
    expect(fake.getAt(`rooms/${ROOM}/meta/title`)).toBe("Launch plan");
    expect(fake.getAt(`user_rooms/alice/owned/${ROOM}/title`)).toBe("Launch plan");
  });

  it("never creates a partial pointer and refuses non-owners and empty names", async () => {
    seedRoom();
    await renameRoom(ROOM, "Launch", alice);
    expect(fake.getAt(`user_rooms/alice/owned/${ROOM}`)).toBeNull();
    await expect(renameRoom(ROOM, "Mine now", bob)).rejects.toThrow("services.room.onlyOwnerRename");
    await expect(renameRoom(ROOM, "   ", alice)).rejects.toThrow("services.room.emptyName");
    await expect(renameRoom("room_missing", "x", alice)).rejects.toThrow(/no longer exists/);
    expect(fake.getAt(`rooms/${ROOM}/meta/title`)).toBe("Launch");
  });
});

describe("saveRoomDataAtomic", () => {
  it("round-trips complete cloud plans, including linked notes, timestamps and custom fields", async () => {
    const data: JanttData = {
      ...plan({
        start: "2026-01-05T09:15", end: "2026-01-09T16:45", progress: 0.5,
        baseline: { start: "2026-01-04", end: "2026-01-08" },
        fields: { "review.status": "ready", "reference/link": "https://example.com/spec" }
      }),
      notes: [{
        id: "n1", title: "Design notes", content: "## Decisions\nKeep the task linked.", task_ids: ["t1"],
        createdAt: NOW, updatedAt: NOW, timestamp: "2026-01-05T09:15:00.000Z",
        color: "#22c55e", pinned: true, tags: ["review"],
        fields: { "meeting.time": "09:15", "external/id": "meeting-1" }
      }],
      documents: [{ id: "doc1", label: "Specification", url: "https://example.com/spec", task_ids: ["t1"] }],
      people: [{ id: "p1", name: "Alice", username: "@alice" }],
      teams: [{ id: "team1", name: "Design", member_ids: ["p1"] }],
      categories: { dev: { label: "Development", color: "#22c55e" } },
      viewport: { timeFormat: "24h", dayWidth: 480 },
      custom: { "release/version": "1.0", enabled: false, count: 0 }
    };
    const created = await createRoom(alice, "Full plan", data);
    const roomId = created.meta.roomId;
    expect((await getRoom(roomId))?.data).toEqual(data);
    const received: FullRoomPayload[] = [];
    const stop = listenToRoom(roomId, room => { if (room) received.push(room); });
    try {
      const edited: JanttData = { ...data, notes: [{ ...data.notes![0],
        content: "Updated design decisions", timestamp: "2026-01-06T14:30:00.000Z",
        updatedAt: "2026-01-06T15:00:00.000Z", task_ids: ["t1", "t2"]
      }], tasks: [...data.tasks, { id: "t2", label: "Review", category: "dev", start: "2026-01-10", end: "2026-01-11" }] };
      await saveRoomDataAtomic(roomId, edited, alice, data);
      expect((await getRoom(roomId))?.data).toEqual(edited);
      expect(received[received.length - 1]?.data).toEqual(edited);
      expect(fake.getAt(`rooms/${roomId}/meta/noteCount`)).toBe(1);
    } finally { stop(); }
  });

  it("merges concurrent note edits without losing task links or the explicit timestamp", async () => {
    const base: JanttData = { ...plan(), notes: [{ id: "n1", title: "Note", content: "Original",
      task_ids: ["t1"], createdAt: NOW, updatedAt: NOW, timestamp: NOW }] };
    const timestamp = "2026-01-06T14:30:00.000Z";
    seedRoom({ ...base, notes: [{ ...base.notes![0], content: "Teammate's content" }] });
    const local: JanttData = { ...base, notes: [{ ...base.notes![0], timestamp, title: "My title" }] };
    const saved = await saveRoomDataAtomic(ROOM, local, bob, base);
    expect(saved.data.notes?.[0]).toMatchObject({ id: "n1", title: "My title", content: "Teammate's content",
      task_ids: ["t1"], createdAt: NOW, timestamp });
    expect((await getRoom(ROOM))?.data.notes).toEqual(saved.data.notes);
  });

  it("keeps edits to fields the display hash ignores", async () => {
    seedRoom();
    const edited = edit(plan(), plan({ milestone: true, priority: "high" }));
    const result = await saveRoomDataAtomic(ROOM, edited, bob, plan());
    expect(result.data.tasks[0]).toMatchObject({ milestone: true, priority: "high" });
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/milestone`)).toBe(true);
  });

  it("transacts on the data node only and stamps the meta leaves", async () => {
    seedRoom();
    const result = await saveRoomDataAtomic(ROOM, edit(plan(), plan({ label: "Build" })), bob, plan());
    expect(fake.state.transactions).toEqual([`rooms/${ROOM}/data`]);
    const metaWrite = fake.state.updates.find((u) => u.path === `rooms/${ROOM}/meta`);
    expect(Object.keys(metaWrite?.values || {}).sort()).toEqual(["contentHash", "noteCount", "revision", "taskCount", "updatedAt"]);
    expect(result.revision).toBe(4);
    expect(fake.getAt(`rooms/${ROOM}/presence/carol/status`)).toBe("online");
  });

  it("writes nothing when the plan already matches the server", async () => {
    seedRoom();
    const result = await saveRoomDataAtomic(ROOM, plan(), bob, plan({ label: "Old" }));
    expect(result).toMatchObject({ success: true, revision: 3 });
    expect(fake.state.updates).toHaveLength(0);
  });

  it("merges against concurrent remote edits instead of overwriting them", async () => {
    const base = { meta: { title: "Roadmap" }, tasks: [plan().tasks[0], { id: "t2", label: "Ship", category: "dev", start: "2026-02-01", end: "2026-02-02" }] } as unknown as JanttData;
    seedRoom({ ...base, tasks: [base.tasks[0], { ...base.tasks[1], label: "Ship it" }] } as JanttData);
    const local = edit(base, { ...base, tasks: [{ ...base.tasks[0], label: "Design v2" }, base.tasks[1]] } as JanttData);
    const result = await saveRoomDataAtomic(ROOM, local, bob, base);
    const labels = Object.fromEntries(result.data.tasks.map((t) => [t.id, t.label]));
    expect(labels).toEqual({ t1: "Design v2", t2: "Ship it" });
  });

  it("refuses viewers and outsiders before writing", async () => {
    seedRoom();
    await expect(saveRoomDataAtomic(ROOM, plan({ label: "x" }), carol)).rejects.toThrow(/Permission denied/);
    await expect(saveRoomDataAtomic(ROOM, plan({ label: "x" }), dave)).rejects.toThrow(/Permission denied/);
    expect(fake.state.transactions).toHaveLength(0);
  });

  it("maps a rules rejection to a readable error", async () => {
    seedRoom();
    fake.state.denyWrites = [/\/data$/];
    await expect(saveRoomDataAtomic(ROOM, edit(plan(), plan({ label: "x" })), bob)).rejects.toThrow(
      "Permission denied: You do not have edit access to this room."
    );
  });

  it("reports deleted rooms", async () => {
    await expect(saveRoomDataAtomic(ROOM, plan(), bob)).rejects.toThrow(/no longer exists/);
  });

  it("rejects ids that would address other database paths", async () => {
    await expect(saveRoomDataAtomic("x/members/bob", plan(), bob)).rejects.toThrow("services.room.invalidRoomId");
    await expect(getRoom("Room_Test01")).rejects.toThrow("services.room.invalidRoomId");
    await expect(joinRoomViaInvite("room.test", dave)).rejects.toThrow("services.room.invalidRoomId");
    expect(fake.state.gets).toHaveLength(0);
  });
});

describe("saveRoomDataAtomic: an open room saves only what the edit changed", () => {
  const T0 = "2026-01-02T00:00:00.000Z";
  const T1 = "2026-01-03T00:00:00.000Z";
  const T2 = "2026-01-04T00:00:00.000Z";
  const PARTS = ["meta/contentHash", "meta/revision", "meta/sync", "meta/updatedAt", "tasks/1"].map((p) => `rooms/${ROOM}/data/${p}`);

  function roomPlan(second: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): JanttData {
    return {
      meta: { title: "Roadmap", revision: 3, updatedAt: T0, contentHash: "h3", sync: { revision: 3, contentHash: "h3", updatedAt: T0, clientId: "bob" }, ...meta },
      tasks: [
        { id: "t1", label: "Design", category: "dev", start: "2026-01-05", end: "2026-01-09", updatedAt: T0, fieldTimestamps: { label: `${T0}#bob` } },
        { id: "t2", label: "Build", category: "dev", start: "2026-01-10", end: "2026-01-20", updatedAt: T1, fieldTimestamps: { label: `${T1}#bob` }, ...second }
      ]
    } as unknown as JanttData;
  }

  /** An edit as the editor commits it: the field stamped now, the commit meta restamped. */
  function edited(from: JanttData, label: string, stamp: string): JanttData {
    const tasks = from.tasks.map((t, i) =>
      i === 1 ? { ...t, label, updatedAt: stamp, updatedBy: "alice", fieldTimestamps: { ...(t.fieldTimestamps as object), label: `${stamp}#alice` } } : t
    );
    const revision = (from.meta?.revision ?? 0) + 1;
    return { ...from, tasks, meta: { ...from.meta, revision, updatedAt: stamp, contentHash: `h${revision}`, sync: { revision, contentHash: `h${revision}`, updatedAt: stamp, clientId: "alice" } } } as JanttData;
  }

  /** Rooms opened by a test, closed after it even when it fails (an open listener feeds later saves). */
  const opened: Array<() => void> = [];
  afterEach(() => {
    for (const close of opened.splice(0)) close();
  });

  async function openRoom(data: JanttData) {
    seedRoom(data);
    const unsubscribe = listenToRoom(ROOM, () => {});
    let open = true;
    const stop = () => {
      if (open) unsubscribe();
      open = false;
    };
    opened.push(stop);
    await flush();
    fake.state.transactions = [];
    return stop;
  }

  it("writes the changed task and the commit's meta stamps, not the whole plan", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    const next = edited(base, "Build v2", T2);
    const result = await saveRoomDataAtomic(ROOM, next, alice, base);
    expect([...fake.state.transactions].sort()).toEqual(PARTS);
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/label`)).toBe("Build v2");
    expect(fake.getAt(`rooms/${ROOM}/data/meta/sync/clientId`)).toMatch(/alice/);
    expect(fake.getAt(`rooms/${ROOM}/data/meta/title`)).toBe("Roadmap");
    expect(result.data.tasks[1].label).toBe("Build v2");
    expect(fake.getAt(`rooms/${ROOM}/meta/revision`)).toBe(4);
    stop();
  });

  it("asks the stale-copy checks before writing parts, and leaves a copy they question to the whole-plan save", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    const next = edited(base, "Build v2", T2);
    vi.mocked(isOlderCopy).mockClear().mockReturnValueOnce(true);
    await saveRoomDataAtomic(ROOM, next, alice, base);
    // Asked once, about this copy against its base, before any part was written.
    expect(vi.mocked(isOlderCopy)).toHaveBeenCalledTimes(1);
    const [copy, room, reference] = vi.mocked(isOlderCopy).mock.calls[0];
    expect(copy.tasks[1].label).toBe("Build v2");
    expect(room).toBe(reference);
    expect(room?.tasks[1].label).toBe("Build");
    expect(fake.state.transactions).toEqual([`rooms/${ROOM}/data`]);
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/label`)).toBe("Build v2");
    stop();
  });

  it("does not stamp a new revision for a retry the room already holds", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    const next = edited(base, "Build v2", T2);
    await saveRoomDataAtomic(ROOM, next, alice, base);
    await saveRoomDataAtomic(ROOM, next, alice, base);
    expect(fake.getAt(`rooms/${ROOM}/meta/revision`)).toBe(4);
    stop();
  });

  it("stamps the room meta when it wrote the edit and left the saved plan to the merge (the room as held here lags)", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    // This tab's reorder save reached the room, but its echo (and the parts' echoes) did not reach
    // this tab's listener during the save: the room as held here still has the old order.
    const listener = [...fake.state.listeners].find((l) => l.path === `rooms/${ROOM}/data`)!;
    const receive = listener.cb;
    listener.cb = () => {};
    const reordered = { ...base, tasks: [base.tasks[1], base.tasks[0]] } as JanttData;
    fake.setAt(`rooms/${ROOM}/data/tasks`, reordered.tasks);
    const next = edited(reordered, "Design v2", T2);
    const result = await saveRoomDataAtomic(ROOM, next, alice, reordered);
    listener.cb = receive;
    // The task and the commit's meta stamps were written; the merge then found the room holding the whole edit.
    expect([...fake.state.transactions].sort()).toEqual([...PARTS, `rooms/${ROOM}/data`].sort());
    expect(result.data.tasks.map((t) => t.label)).toEqual(["Build", "Design v2"]);
    // The data changed, so the room meta says so: a new revision, the saved plan's hash and count.
    expect(result.revision).toBe(4);
    expect(fake.getAt(`rooms/${ROOM}/meta/revision`)).toBe(4);
    expect(fake.getAt(`rooms/${ROOM}/meta/contentHash`)).toBe(calculatePlanHash(result.data));
    expect(fake.getAt(`rooms/${ROOM}/meta/taskCount`)).toBe(2);
    stop();
  });

  it.each([
    ["a value older than the room's (a copy kept by another tab)", {}, (b: JanttData) => ({ ...b, tasks: [b.tasks[0], { ...b.tasks[1], label: "Build v0", fieldTimestamps: { label: `${T0}#alice` } }] })],
    ["a value the API changed without a new stamp, undone", { label: "Set by the API" }, (b: JanttData) => ({ ...b, tasks: [b.tasks[0], { ...b.tasks[1], label: "Build" }] })],
    ["a task the room deleted, brought back", { _deleted: true, deletedAt: T1 }, (b: JanttData) => ({ ...b, tasks: [b.tasks[0], { ...b.tasks[1], _deleted: false, label: "Back", fieldTimestamps: { label: `${T2}#alice` } }] })]
  ])("takes the whole-plan save, where the stale-copy guard refuses it, for %s", async (_name, second, copyOf) => {
    // The room is open in this tab (the partial path's precondition): the copy must still reach the guard.
    const base = roomPlan(second);
    const stop = await openRoom(base);
    const copy = copyOf(base) as JanttData;
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    const error = await saveRoomDataAtomic(ROOM, { ...copy, meta: { ...copy.meta, revision: 4 } } as JanttData, alice, base).then(
      () => null,
      (err: unknown) => err
    );
    expect(isStaleCopyError(error)).toBe(true);
    expect(fake.state.transactions).toContain(`rooms/${ROOM}/data`);
    expect(fake.state.transactions.filter((p) => p.startsWith(`rooms/${ROOM}/data/`))).toEqual([]);
    expect(JSON.stringify(fake.getAt(`rooms/${ROOM}/data`))).toBe(before);
    stop();
  });

  it("takes the whole-plan save for a dependency link (the merge prunes links to tasks deleted meanwhile)", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    const linked = edited(base, "Build", T2);
    (linked.tasks[1] as Record<string, unknown>).dependsOn = "t1";
    (linked.tasks[1].fieldTimestamps as Record<string, string>).dependsOn = `${T2}#alice`;
    await saveRoomDataAtomic(ROOM, linked, alice, base);
    expect(fake.state.transactions).toEqual([`rooms/${ROOM}/data`]);
    stop();
  });

  it("takes the whole-plan save for an edit of two tasks, so a failed save writes none of it", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    const one = edited(base, "Build v2", T2);
    const both = { ...one, tasks: [{ ...one.tasks[0], label: "Design v2", fieldTimestamps: { label: `${T2}#alice` } }, one.tasks[1]] } as JanttData;
    await saveRoomDataAtomic(ROOM, both, alice, base);
    expect(fake.state.transactions).toEqual([`rooms/${ROOM}/data`]);
    stop();
  });

  it("writes nothing of the edit when its task changed in the room meanwhile", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    fake.setAt(`rooms/${ROOM}/data/tasks/1/label`, "Build by a teammate");
    const next = edited(base, "Build v2", T2);
    const writes: string[] = [];
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data/meta`));
    // Every state the room's commit meta takes (the fake notifies per write).
    const metaStates: string[] = [];
    const stopMeta = fake.sdk.onValue({ path: `rooms/${ROOM}/data/meta` }, (snap) => metaStates.push(JSON.stringify((snap as { val: () => unknown }).val())));
    await saveRoomDataAtomic(ROOM, next, alice, base).catch(() => undefined);
    stopMeta();
    // The meta changed once, in the merge's write: the edit's own stamps were never written before it.
    expect(metaStates).toEqual([before, JSON.stringify(fake.getAt(`rooms/${ROOM}/data/meta`))]);
    for (const p of fake.state.transactions) if (p !== `rooms/${ROOM}/data`) writes.push(p);
    // Only the task's compare-and-set ran (and refused) before the merge.
    expect(writes).toEqual([`rooms/${ROOM}/data/tasks/1`]);
    stop();
  });

  it("takes the whole-plan save when the edit changes meta beyond the commit stamps (tombstones)", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    const next = edited(base, "Build v2", T2);
    await saveRoomDataAtomic(ROOM, { ...next, meta: { ...next.meta, tombstones: { t9: { deletedAt: T2 } } } } as JanttData, alice, base);
    expect(fake.state.transactions).toEqual([`rooms/${ROOM}/data`]);
    stop();
  });

  it("takes the whole-plan save for a copy whose only difference is older field stamps", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    const older = { ...base, tasks: [base.tasks[0], { ...base.tasks[1], fieldTimestamps: { label: `${T0}#alice` } }] } as JanttData;
    await saveRoomDataAtomic(ROOM, { ...older, meta: { ...older.meta, revision: 4 } } as JanttData, alice, base);
    expect(fake.state.transactions).toEqual([`rooms/${ROOM}/data`]);
    stop();
  });

  it("falls back to the merge, keeping both edits, when a teammate changed the task meanwhile", async () => {
    const base = roomPlan();
    const stop = await openRoom(base);
    fake.setAt(`rooms/${ROOM}/data/tasks/1/end`, "2026-01-25");
    const next = edited(base, "Build v2", T2);
    await saveRoomDataAtomic(ROOM, next, alice, base);
    expect(fake.state.transactions).toContain(`rooms/${ROOM}/data`);
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/label`)).toBe("Build v2");
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/end`)).toBe("2026-01-25");
    stop();
  });
});

describe("saveRoomDataAtomic stale-copy guard", () => {
  const task = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, label: `Task ${id}`, category: "dev", start: "2026-01-05", end: "2026-01-09", ...extra });
  const planOf = (...tasks: Array<Record<string, unknown>>): JanttData =>
    ({ meta: { title: "Roadmap" }, tasks }) as unknown as JanttData;

  async function refusal(promise: Promise<unknown>): Promise<StaleCopyError> {
    try {
      await promise;
    } catch (err) {
      expect(isStaleCopyError(err)).toBe(true);
      return err as StaleCopyError;
    }
    throw new Error("expected the save to be refused");
  }

  it("refuses an older copy that drops live room tasks without tombstones, and writes nothing", async () => {
    const room = planOf(task("t1"), task("t2"), task("t3"));
    seedRoom(room);
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    // The tab's base equals the room (an up-to-date tab), but its editor holds an older copy.
    const olderCopy = planOf(task("t1", { label: "Old label" }), task("t2"));

    const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, room));

    expect(err.reason).toBe("drops-tasks");
    expect(err.droppedTaskIds).toEqual(["t3"]);
    expect(err.cloud?.tasks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(err.cloudRevision).toBe(3);
    expect(JSON.stringify(fake.getAt(`rooms/${ROOM}/data`))).toBe(before);
    expect(fake.state.updates).toHaveLength(0);
    expect(fake.getAt(`rooms/${ROOM}/meta/revision`)).toBe(3);
  });

  it("refuses the drop through a 3-way merge too (the merge would turn it into deletions)", async () => {
    const base = planOf(task("t1"), task("t2"), task("t3"));
    seedRoom(planOf(task("t1", { label: "Teammate edit" }), task("t2"), task("t3")));
    const olderCopy = planOf(task("t1"));
    const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, base));
    expect(err.droppedTaskIds.sort()).toEqual(["t2", "t3"]);
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("Teammate edit");
  });

  it("saves a deletion made in the JSON editor (stampLocalChanges records the tombstone)", async () => {
    const room = planOf(task("t1"), task("t2"));
    seedRoom(room);
    // What the JSON editor does on a parse: stamp the parsed text against the current plan.
    const typed = planOf(task("t1"));
    const committed = stampLocalChanges(room, typed, { peerId: "peer-bob", nowIso: NOW, syncStatusProgress: true });
    expect(committed.meta?.tombstones?.t2).toMatchObject({ entityType: "task" });

    const result = await saveRoomDataAtomic(ROOM, committed, bob, room);

    expect(result.success).toBe(true);
    const saved = (await getRoom(ROOM))!.data;
    expect(saved.tasks.map((t) => t.id)).toEqual(["t1"]);
    expect(saved.meta?.tombstones?.t2).toBeDefined();
  });

  it("does not count tasks added to the room after the copy's base", async () => {
    const base = planOf(task("t1"));
    seedRoom(planOf(task("t1"), task("t2", { label: "Added by teammate" })));
    const local = edit(base, planOf(task("t1", { label: "My edit" })));
    const result = await saveRoomDataAtomic(ROOM, local, bob, base);
    expect(Object.fromEntries(result.data.tasks.map((t) => [t.id, t.label]))).toEqual({
      t1: "My edit",
      t2: "Added by teammate"
    });
  });

  it("keeps soft-deleted copies as deletions, not drops", async () => {
    const room = planOf(task("t1"), task("t2"));
    seedRoom(room);
    const local = edit(room, planOf(task("t1"), task("t2", { _deleted: true, deletedAt: NOW })));
    await expect(saveRoomDataAtomic(ROOM, local, bob, room)).resolves.toMatchObject({ success: true });
  });

  it("refuses a blind write of a copy made from an older room revision", async () => {
    seedRoom(planOf(task("t1")));
    const copy = edit(planOf(task("t1")), planOf(task("t1", { label: "Edited on an old copy" })));
    const err = await refusal(saveRoomDataAtomic(ROOM, copy, bob, undefined, { baseRevision: 2 }));
    expect(err.reason).toBe("older-revision");
    expect(err.cloud?.tasks[0].label).toBe("Task t1");
    expect(fake.state.transactions).toHaveLength(0);

    await expect(saveRoomDataAtomic(ROOM, copy, bob, undefined, { baseRevision: 3 })).resolves.toMatchObject({ success: true });
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("Edited on an old copy");
  });

  describe("older task values", () => {
    const EARLY = "2026-01-01T10:00:00.000Z#peer-alice";
    const LATE = "2026-01-01T12:00:00.000Z#peer-alice";

    it("refuses an older copy that still has every task, and writes nothing (reverted values only)", async () => {
      // The room's t1 label was changed after the copy was taken; the copy keeps every task.
      const room = planOf(task("t1", { label: "Current label" }), task("t2"), task("t3"));
      seedRoom(room);
      const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
      const olderCopy = planOf(task("t1", { label: "Old label" }), task("t2"), task("t3"));

      // Up-to-date base (an older copy put into the editor), and a blind write: both refused.
      for (const base of [room, undefined]) {
        const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, base));
        expect(err.reason).toBe("older-values");
        expect(err.olderTaskIds).toEqual(["t1"]);
        expect(err.droppedTaskIds).toEqual([]);
        expect(err.message).toBe(
          "Not saved: this copy has older versions of 1 task than the cloud room and would undo changes for everyone."
        );
        expect(err.cloud?.tasks[0].label).toBe("Current label");
      }
      expect(JSON.stringify(fake.getAt(`rooms/${ROOM}/data`))).toBe(before);
      expect(fake.state.updates).toHaveLength(0);
    });

    it("refuses values stamped before the room's, as a stale copy carries them", async () => {
      const room = planOf(task("t1", { label: "Current label", fieldTimestamps: { label: LATE } }));
      seedRoom(room);
      const olderCopy = planOf(task("t1", { label: "Old label", fieldTimestamps: { label: EARLY } }));
      const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, room));
      expect(err.olderTaskIds).toEqual(["t1"]);
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("Current label");
    });

    it("refuses undoing a change made through the API, which keeps the field stamps", async () => {
      // The Worker updates the value and updatedAt only: the room's label stamp is still the
      // one the older copy has.
      const copyBefore = planOf(task("t1", { label: "Before the API", fieldTimestamps: { label: EARLY } }));
      const room = planOf(
        task("t1", { label: "Set through the API", fieldTimestamps: { label: EARLY }, updatedAt: "2026-01-01T13:00:00.000Z" })
      );
      seedRoom(room);
      const err = await refusal(saveRoomDataAtomic(ROOM, copyBefore, bob, room));
      expect(err.reason).toBe("older-values");
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("Set through the API");
    });

    it("refuses bringing back a task the API soft-deleted (the drop check skips deleted tasks)", async () => {
      const room = planOf(task("t1"), task("t2", { _deleted: true, updatedAt: "2026-01-01T13:00:00.000Z", updatedBy: "@api" }));
      seedRoom(room);
      const olderCopy = planOf(task("t1"), task("t2"));
      const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, room));
      expect(err.olderTaskIds).toEqual(["t2"]);
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/_deleted`)).toBe(true);
    });

    it("checks the copy against its base, also when the room moved on (the 3-way merge would keep the older values)", async () => {
      const base = planOf(task("t1", { label: "Current label" }), task("t2"));
      seedRoom(planOf(task("t1", { label: "Current label" }), task("t2", { label: "Teammate edit" })));
      const olderCopy = planOf(task("t1", { label: "Old label" }), task("t2"));
      const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, base));
      expect(err.olderTaskIds).toEqual(["t1"]);
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("Current label");
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/label`)).toBe("Teammate edit");
    });

    it("saves the same change once it is an edit (stamped after the room's value)", async () => {
      const room = planOf(task("t1", { label: "Current label", fieldTimestamps: { label: LATE } }));
      seedRoom(room);
      const reverted = edit(room, planOf(task("t1", { label: "Old label", fieldTimestamps: { label: EARLY } })));
      expect(reverted.tasks[0].fieldTimestamps?.label).toBe("2026-01-02T00:00:00.000Z#peer-bob");
      await expect(saveRoomDataAtomic(ROOM, reverted, bob, room)).resolves.toMatchObject({ success: true });
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("Old label");
    });

    it("ignores differences between two deleted versions of a task", async () => {
      const room = planOf(task("t1"), task("t2", { _deleted: true, notes: "Deleted later, with notes" }));
      seedRoom(room);
      const copy = edit(
        planOf(task("t1"), task("t2", { _deleted: true })),
        planOf(task("t1", { label: "My edit" }), task("t2", { _deleted: true }))
      );
      await expect(saveRoomDataAtomic(ROOM, copy, bob)).resolves.toMatchObject({ success: true });
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("My edit");
    });
  });
});

describe("saveRoomDataAtomic: tasks the room deleted", () => {
  const task = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, label: `Task ${id}`, category: "dev", start: "2026-01-05", end: "2026-01-09", ...extra });
  const planOf = (...tasks: Array<Record<string, unknown>>): JanttData =>
    ({ meta: { title: "Roadmap" }, tasks }) as unknown as JanttData;
  const DELETED_AT = "2026-01-01T12:00:00.000Z#peer-carol";
  /** t3 deleted in the web app (`deleteTasks`): removed, with a tombstone. */
  const withT3Deleted = (...tasks: Array<Record<string, unknown>>): JanttData =>
    ({ meta: { title: "Roadmap", tombstones: { t3: { deletedAt: DELETED_AT, entityType: "task" } } }, tasks }) as unknown as JanttData;

  async function refusal(promise: Promise<unknown>): Promise<StaleCopyError> {
    try {
      await promise;
    } catch (err) {
      expect(isStaleCopyError(err)).toBe(true);
      return err as StaleCopyError;
    }
    throw new Error("expected the save to be refused");
  }

  it("refuses a copy that still has a task deleted in the web app, with or without a base, and writes nothing", async () => {
    const room = withT3Deleted(task("t1"), task("t2"));
    seedRoom(room);
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    // Every other task is the room's: neither the drop nor the older-values check sees anything.
    const olderCopy = planOf(task("t1"), task("t2"), task("t3"));

    for (const base of [room, undefined]) {
      const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, base));
      expect(err.reason).toBe("revives-tasks");
      expect(err.revivedTaskIds).toEqual(["t3"]);
      expect(err.droppedTaskIds).toEqual([]);
      expect(err.olderTaskIds).toEqual([]);
      expect(err.cloud?.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    }
    expect(JSON.stringify(fake.getAt(`rooms/${ROOM}/data`))).toBe(before);
    expect(fake.state.updates).toHaveLength(0);
  });

  it("checks the copy against its base when the room moved on (the 3-way merge would keep the task)", async () => {
    const base = withT3Deleted(task("t1"), task("t2"));
    seedRoom(withT3Deleted(task("t1"), task("t2", { label: "Teammate edit" })));
    const err = await refusal(saveRoomDataAtomic(ROOM, planOf(task("t1"), task("t2"), task("t3")), bob, base));
    expect(err.revivedTaskIds).toEqual(["t3"]);
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/label`)).toBe("Teammate edit");
    expect(fake.getAt(`rooms/${ROOM}/data/meta/tombstones/t3/deletedAt`)).toBe(DELETED_AT);
  });

  it("refuses a copy edited only before a soft delete made through the API", async () => {
    // The copy once brought t2 back (stamped `_deleted`), then the API deleted it again: the
    // field stamps alone do not show that this copy is from before.
    const room = planOf(task("t1"), task("t2", { _deleted: true, updatedAt: "2026-01-01T13:00:00.000Z", updatedBy: "@api" }));
    seedRoom(room);
    const olderCopy = planOf(task("t1"), task("t2", { fieldTimestamps: { _deleted: "2026-01-01T10:00:00.000Z#peer-bob" } }));
    const err = await refusal(saveRoomDataAtomic(ROOM, olderCopy, bob, room));
    expect(err.revivedTaskIds).toEqual(["t2"]);
    expect(fake.getAt(`rooms/${ROOM}/data/tasks/1/_deleted`)).toBe(true);
  });

  it("saves the task brought back as an edit made after the deletion (undo, restore)", async () => {
    const room = withT3Deleted(task("t1"), task("t2"));
    seedRoom(room);
    // What undo and Version History restore commit: the task back, its tombstone gone, stamped anew.
    const restored = edit(room, { ...planOf(task("t1"), task("t2"), task("t3")), meta: { title: "Roadmap" } } as JanttData);
    await expect(saveRoomDataAtomic(ROOM, restored, bob, room)).resolves.toMatchObject({ success: true });
    const saved = (await getRoom(ROOM))!.data;
    expect(saved.tasks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(saved.meta?.tombstones?.t3).toBeUndefined();
  });

  it("leaves a deletion made in the room after the copy's base to the merge", async () => {
    // The copy started before a teammate deleted t3 and does not touch it: the merge applies the
    // deletion. Its edit of t1 saves.
    const base = planOf(task("t1"), task("t2"), task("t3"));
    seedRoom(withT3Deleted(task("t1"), task("t2")));
    const local = edit(base, planOf(task("t1", { label: "My edit" }), task("t2"), task("t3")));
    const result = await saveRoomDataAtomic(ROOM, local, bob, base);
    expect(result.data.tasks.map((t) => [t.id, t.label])).toEqual([["t1", "My edit"], ["t2", "Task t2"]]);
  });
});

describe("saveRoomDataAtomic: tasks the room brought back", () => {
  const task = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, label: `Task ${id}`, category: "dev", start: "2026-01-05", end: "2026-01-09", ...extra }) as unknown as JanttData["tasks"][number];
  const RESTORED_AT = "2026-01-01T13:00:00.000Z#peer-dave";
  /** t3 deleted at noon, then brought back (an undo or a restore) at 13:00. */
  const restored = { meta: { title: "Roadmap" }, tasks: [task("t1"), task("t2"), task("t3", { fieldTimestamps: { label: RESTORED_AT } })] } as JanttData;
  /** A copy from between the two: t3 still deleted. */
  const olderCopy = {
    meta: { title: "Roadmap", tombstones: { t3: { deletedAt: "2026-01-01T12:00:00.000Z#peer-carol", entityType: "task" } } },
    tasks: [task("t1"), task("t2")]
  } as JanttData;

  it("refuses a copy whose deletion of a task is older than the room's version of it, with or without a base", async () => {
    seedRoom(restored);
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    for (const base of [restored, undefined]) {
      let err: unknown = null;
      try {
        await saveRoomDataAtomic(ROOM, olderCopy, bob, base);
      } catch (e) {
        err = e;
      }
      expect(isStaleCopyError(err)).toBe(true);
      expect((err as StaleCopyError).reason).toBe("drops-tasks");
      expect((err as StaleCopyError).droppedTaskIds).toEqual(["t3"]);
    }
    expect(JSON.stringify(fake.getAt(`rooms/${ROOM}/data`))).toBe(before);
    expect(fake.state.updates).toHaveLength(0);
  });

  it("saves a deletion made after the room's version of the task", async () => {
    seedRoom(restored);
    const deletion = edit(restored, { meta: { title: "Roadmap" }, tasks: [task("t1"), task("t2")] } as JanttData);
    await expect(saveRoomDataAtomic(ROOM, deletion, bob, restored)).resolves.toMatchObject({ success: true });
    const saved = (await getRoom(ROOM))!.data;
    expect(saved.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(saved.meta?.tombstones?.t3).toBeDefined();
  });
});

/*
 * The two blocks below date stamps from the real clock: the merges count a stamp more than an hour
 * ahead of it as the oldest, and drop tombstones older than 30 days.
 */
const minutesFromNow = (min: number) => new Date(Date.now() + min * 60 * 1000).toISOString();
const stampAt = (min: number, who: string) => `${minutesFromNow(min)}#${who}`;
const HOURS = 60;
const DAYS = 24 * HOURS;

describe("saveRoomDataAtomic: the merge result against the room", () => {
  const task = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, label: `Task ${id}`, category: "dev", start: "2026-01-05", end: "2026-01-09", ...extra });
  const planOf = (...tasks: Array<Record<string, unknown>>): JanttData =>
    ({ meta: { title: "Roadmap" }, tasks }) as unknown as JanttData;
  const editTask = (data: JanttData, id: string, patch: Record<string, unknown>) =>
    ({ ...data, tasks: data.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }) as JanttData;
  /** An edit made in the app `min` minutes from now (negative: in the past), stamped by stampLocalChanges. */
  const editAt = (min: number, prev: JanttData, next: JanttData, peerId = "peer-bob") =>
    stampLocalChanges(prev, next, { peerId, nowIso: minutesFromNow(min), syncStatusProgress: false });
  /** A teammate's change of task fields, stamped `min` minutes from now by their own clock. */
  const teammate = (data: JanttData, id: string, patch: Record<string, unknown>, min: number) =>
    editTask(data, id, {
      ...patch,
      fieldTimestamps: { ...(data.tasks.find((t) => t.id === id)?.fieldTimestamps || {}), ...Object.fromEntries(Object.keys(patch).map((k) => [k, stampAt(min, "peer-carol")])) },
      updatedAt: minutesFromNow(min),
      updatedBy: "peer-carol"
    });
  /** The room state the copy was edited from: t1's label set two days ago. */
  const base = planOf(task("t1", { label: "Base", fieldTimestamps: { label: stampAt(-2 * DAYS, "peer-alice") } }), task("t2"), task("t3"));
  /** A copy with an edit of t1's label made yesterday and never saved. */
  const dayOldEdit = () => editAt(-DAYS, base, editTask(base, "t1", { label: "Mine, yesterday" }));

  async function refusal(promise: Promise<unknown>): Promise<StaleCopyError> {
    try {
      await promise;
    } catch (err) {
      expect(isStaleCopyError(err)).toBe(true);
      return err as StaleCopyError;
    }
    throw new Error("expected the save to be refused");
  }

  function expectNothingWritten(before: string) {
    expect(JSON.stringify(fake.getAt(`rooms/${ROOM}/data`))).toBe(before);
    expect(fake.state.updates).toHaveLength(0);
    expect(fake.getAt(`rooms/${ROOM}/meta/revision`)).toBe(3);
  }

  it("refuses a day-old edit the merge would put over a value a teammate stamped 2 h ahead", async () => {
    seedRoom(teammate(base, "t1", { label: "Fast edit" }, 2 * HOURS));
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    const err = await refusal(saveRoomDataAtomic(ROOM, dayOldEdit(), bob, base));
    expect(err.reason).toBe("older-values");
    expect(err.olderTaskIds).toEqual(["t1"]);
    expect(err.cloud?.tasks[0].label).toBe("Fast edit");
    expectNothingWritten(before);
  });

  it("refuses it over an edit made in the app on top of that value (stamped just after it)", async () => {
    const fast = teammate(base, "t1", { label: "Fast edit" }, 2 * HOURS);
    const onTop = editAt(0, fast, editTask(fast, "t1", { label: "Mine, today" }), "peer-dave");
    seedRoom(onTop);
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    const err = await refusal(saveRoomDataAtomic(ROOM, dayOldEdit(), bob, base));
    expect(err.olderTaskIds).toEqual(["t1"]);
    expectNothingWritten(before);
  });

  it("refuses a day-old edit of a task the room deleted today (the merge keeps an edit over a deletion)", async () => {
    const deletedToday = { ...planOf(task("t2"), task("t3")), meta: { title: "Roadmap", tombstones: { t1: { deletedAt: stampAt(-10, "peer-carol"), entityType: "task" } } } } as JanttData;
    seedRoom(deletedToday);
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    const err = await refusal(saveRoomDataAtomic(ROOM, dayOldEdit(), bob, base));
    expect(err.reason).toBe("revives-tasks");
    expect(err.revivedTaskIds).toEqual(["t1"]);
    expectNothingWritten(before);
  });

  it("saves an edit made after the room deleted the task: the merge keeps it", async () => {
    seedRoom({ ...planOf(task("t2"), task("t3")), meta: { title: "Roadmap", tombstones: { t1: { deletedAt: stampAt(-10, "peer-carol"), entityType: "task" } } } } as JanttData);
    const editedLater = editAt(-1, base, editTask(base, "t1", { label: "Mine, just now" }));
    const result = await saveRoomDataAtomic(ROOM, editedLater, bob, base);
    expect(result.data.tasks.map((t) => [t.id, t.label])).toEqual([["t1", "Mine, just now"], ["t2", "Task t2"], ["t3", "Task t3"]]);
  });

  it("saves when the merge takes the room's newer value (a teammate inside the hour the merges allow)", async () => {
    seedRoom(teammate(base, "t1", { label: "Teammate edit" }, 30));
    const result = await saveRoomDataAtomic(ROOM, editAt(-DAYS, base, editTask(base, "t1", { label: "Mine, yesterday", end: "2026-01-20" })), bob, base);
    expect(result.data.tasks[0]).toMatchObject({ label: "Teammate edit", end: "2026-01-20" });
  });

  it("saves a day-old edit merged with a fast teammate's change of another field and another task", async () => {
    const room = teammate(teammate(base, "t1", { start: "2026-01-06" }, 2 * HOURS), "t2", { label: "Fast t2" }, 2 * HOURS);
    seedRoom(room);
    const result = await saveRoomDataAtomic(ROOM, dayOldEdit(), bob, base);
    expect(result.data.tasks.map((t) => [t.id, t.label, t.start])).toEqual([
      ["t1", "Mine, yesterday", "2026-01-06"],
      ["t2", "Fast t2", "2026-01-05"],
      ["t3", "Task t3", "2026-01-05"]
    ]);
    expect(fake.getAt(`rooms/${ROOM}/meta/revision`)).toBe(4);
  });

  it("saves tags both sides added (the merge joins them: neither side's value)", async () => {
    const tagged = editTask(base, "t1", { tags: ["a"], fieldTimestamps: { label: stampAt(-2 * DAYS, "peer-alice"), tags: stampAt(-2 * DAYS, "peer-alice") } });
    seedRoom(teammate(tagged, "t1", { tags: ["a", "c"] }, -5));
    const mine = editAt(-DAYS, tagged, editTask(tagged, "t1", { tags: ["a", "b"] }));
    const result = await saveRoomDataAtomic(ROOM, mine, bob, tagged);
    expect(result.data.tasks[0].tags).toEqual(["a", "b", "c"]);
  });

  it("saves when the merge removes links to a deleted task (neither side's value)", async () => {
    // t2 still links to t3, deleted in the JSON editor (a tombstone, the link left as it was).
    const linked = {
      meta: { title: "Roadmap", tombstones: { t3: { deletedAt: stampAt(-HOURS, "peer-alice"), entityType: "task" } } },
      tasks: [task("t1"), task("t2", { dependsOn: ["t3"] })]
    } as unknown as JanttData;
    seedRoom(teammate(linked, "t1", { start: "2026-01-06" }, -5));
    const mine = editAt(-10, linked, editTask(linked, "t2", { label: "Mine" }));
    const result = await saveRoomDataAtomic(ROOM, mine, bob, linked);
    expect(result.data.tasks.map((t) => [t.id, t.label, t.start])).toEqual([["t1", "Task t1", "2026-01-06"], ["t2", "Mine", "2026-01-05"]]);
  });

  it("saves a deletion and an undo of a deletion merged with a teammate's edit", async () => {
    const withT3Deleted = { ...planOf(task("t1"), task("t2")), meta: { title: "Roadmap", tombstones: { t3: { deletedAt: stampAt(-2 * DAYS, "peer-alice"), entityType: "task" } } } } as JanttData;
    seedRoom(teammate(withT3Deleted, "t1", { label: "Teammate edit" }, -5));
    // t2 deleted in the chart, t3 brought back (undo): both stamped after what they replace.
    const mine = editAt(-DAYS, withT3Deleted, { ...withT3Deleted, tasks: [withT3Deleted.tasks[0], task("t3")], meta: { title: "Roadmap", tombstones: { t2: { deletedAt: stampAt(-DAYS, "peer-bob"), entityType: "task" } } } } as JanttData);
    const result = await saveRoomDataAtomic(ROOM, mine, bob, withT3Deleted);
    expect(result.data.tasks.map((t) => [t.id, t.label])).toEqual([["t1", "Teammate edit"], ["t3", "Task t3"]]);
    expect(Object.keys(result.data.meta?.tombstones || {})).toEqual(["t2"]);
  });

  it("saves a Version History restore merged with a teammate's edit of another task", async () => {
    const older = planOf(task("t1", { label: "Older label", fieldTimestamps: { label: stampAt(-5 * DAYS, "peer-alice") } }), task("t2"), task("t3"));
    seedRoom(teammate(base, "t2", { label: "Teammate edit" }, -5));
    const restore = editAt(-HOURS, base, prepareVersionRestore(base, older, stampAt(-HOURS, "peer-bob")));
    const result = await saveRoomDataAtomic(ROOM, restore, bob, base);
    expect(result.data.tasks.map((t) => [t.id, t.label])).toEqual([["t1", "Older label"], ["t2", "Teammate edit"], ["t3", "Task t3"]]);
  });
});

describe("saveRoomDataAtomic: the room's deletion records", () => {
  const task = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, label: `Task ${id}`, category: "dev", start: "2026-01-05", end: "2026-01-09", ...extra });
  const DELETED_AT = stampAt(-HOURS, "peer-carol");
  /** t1 and t2 live, t3 deleted an hour ago (a tombstone only). */
  const room = { meta: { title: "Roadmap", tombstones: { t3: { deletedAt: DELETED_AT, entityType: "task" } } }, tasks: [task("t1"), task("t2")] } as unknown as JanttData;
  /** A copy from before t3 existed, with an edit of t1: no t3, no tombstone of it. */
  const olderCopyEdit = (tombstones?: Record<string, unknown>) => {
    const older = { meta: { title: "Roadmap", ...(tombstones ? { tombstones } : {}) }, tasks: [task("t1"), task("t2")] } as unknown as JanttData;
    return stampLocalChanges(older, { ...older, tasks: [task("t1", { label: "Edited" }), task("t2")] } as JanttData, {
      peerId: "peer-bob",
      nowIso: minutesFromNow(-1),
      syncStatusProgress: false
    });
  };
  const roomTombstones = () => fake.getAt(`rooms/${ROOM}/data/meta/tombstones`) as Record<string, { deletedAt: string }> | null;

  it("keeps the room's tombstone of a task the copy does not have, with or without a base", async () => {
    for (const base of [room, undefined]) {
      fake.reset();
      seedRoom(room);
      await saveRoomDataAtomic(ROOM, olderCopyEdit(), bob, base);
      expect(fake.getAt(`rooms/${ROOM}/data/tasks/0/label`)).toBe("Edited");
      expect(roomTombstones()).toEqual({ t3: { deletedAt: DELETED_AT, entityType: "task" } });
    }
  });

  it("keeps the later of two tombstones of the same task", async () => {
    seedRoom(room);
    const earlier = stampAt(-2 * HOURS, "peer-bob");
    await saveRoomDataAtomic(ROOM, olderCopyEdit({ t3: { deletedAt: earlier, entityType: "task" } }), bob, room);
    expect(roomTombstones()?.t3.deletedAt).toBe(DELETED_AT);

    fake.reset();
    seedRoom(room);
    const later = stampAt(-5, "peer-bob");
    await saveRoomDataAtomic(ROOM, olderCopyEdit({ t3: { deletedAt: later, entityType: "task" } }), bob, room);
    expect(roomTombstones()?.t3.deletedAt).toBe(later);
  });

  it("then refuses an older copy that still has the task (the deletion is still known)", async () => {
    seedRoom(room);
    const first = await saveRoomDataAtomic(ROOM, olderCopyEdit(), bob, room);
    const before = JSON.stringify(fake.getAt(`rooms/${ROOM}/data`));
    const withT3 = { ...first.data, tasks: [...first.data.tasks, task("t3", { fieldTimestamps: { label: stampAt(-DAYS, "peer-dave") } })] } as JanttData;
    let err: unknown = null;
    try {
      await saveRoomDataAtomic(ROOM, withT3, bob, first.data);
    } catch (e) {
      err = e;
    }
    expect(isStaleCopyError(err)).toBe(true);
    expect((err as StaleCopyError).revivedTaskIds).toEqual(["t3"]);
    expect(JSON.stringify(fake.getAt(`rooms/${ROOM}/data`))).toBe(before);
  });

  it("records a task the room soft-deleted as a tombstone, and leaves out deletions past the retention", async () => {
    const softDeletedAt = minutesFromNow(-30);
    seedRoom({
      meta: { title: "Roadmap", tombstones: { t3: { deletedAt: DELETED_AT, entityType: "task" }, old: { deletedAt: stampAt(-40 * DAYS, "peer-carol"), entityType: "task" } } },
      tasks: [task("t1"), task("t2"), task("t4", { _deleted: true, deletedAt: softDeletedAt })]
    } as unknown as JanttData);
    await saveRoomDataAtomic(ROOM, olderCopyEdit(), bob);
    expect(roomTombstones()).toEqual({
      t3: { deletedAt: DELETED_AT, entityType: "task" },
      t4: { deletedAt: softDeletedAt, entityType: "task" }
    });
  });

  it("does not carry a tombstone of a task the copy brought back (undo)", async () => {
    seedRoom(room);
    const undone = stampLocalChanges(room, { ...room, tasks: [...room.tasks, task("t3")], meta: { title: "Roadmap" } } as JanttData, {
      peerId: "peer-bob",
      nowIso: minutesFromNow(-1),
      syncStatusProgress: false
    });
    await saveRoomDataAtomic(ROOM, undone, bob, room);
    expect((fake.getAt(`rooms/${ROOM}/data/tasks`) as Array<{ id: string }>).map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(roomTombstones()).toBeNull();
  });

  it("keeps a deletion a fast-clock teammate stamped over the copy's earlier one in a merge", async () => {
    const base = { meta: { title: "Roadmap" }, tasks: [task("t1"), task("t2"), task("t3")] } as unknown as JanttData;
    const fastDeletion = stampAt(2 * HOURS, "peer-carol");
    seedRoom({ meta: { title: "Roadmap", tombstones: { t3: { deletedAt: fastDeletion, entityType: "task" } } }, tasks: [task("t1", { label: "Teammate edit" }), task("t2")] } as unknown as JanttData);
    const mine = stampLocalChanges(base, { ...base, tasks: [task("t1"), task("t2", { label: "Mine" })] } as JanttData, {
      peerId: "peer-bob",
      nowIso: minutesFromNow(-1),
      syncStatusProgress: false
    });
    expect(mine.meta?.tombstones?.t3).toBeDefined();
    const result = await saveRoomDataAtomic(ROOM, mine, bob, base);
    expect(result.data.tasks.map((t) => [t.id, t.label])).toEqual([["t1", "Teammate edit"], ["t2", "Mine"]]);
    expect(roomTombstones()?.t3.deletedAt).toBe(fastDeletion);
  });
});

describe("joinRoomViaInvite", () => {
  it("self-joins as viewer even when an invite key is supplied", async () => {
    seedRoom();
    const room = await joinRoomViaInvite(ROOM, dave, "key_anything");
    expect(room.members.dave.role).toBe("viewer");
    expect(fake.getAt(`rooms/${ROOM}/members/dave/role`)).toBe("viewer");
    expect(fake.getAt(`user_rooms/dave/shared/${ROOM}/role`)).toBe("viewer");
    expect(room).not.toHaveProperty("presence");
  });

  it("opens the room read-only when self-enrollment is refused", async () => {
    seedRoom();
    fake.state.denyWrites = [/\/members\/dave$/];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const room = await joinRoomViaInvite(ROOM, dave);
    expect(room.members.dave).toBeUndefined();
    expect(room.data.tasks).toHaveLength(1);
    warn.mockRestore();
  });

  it("treats a node without meta (e.g. a stray presence write) as missing", async () => {
    fake.seed("rooms/room_ghost/presence/dave", { uid: "dave", status: "online" });
    await expect(joinRoomViaInvite("room_ghost", dave)).rejects.toThrow("services.room.roomDeleted");
    expect(await getRoom("room_ghost")).toBeNull();
  });
});

describe("member management", () => {
  it("only enrolls team members whose uid owns their username", async () => {
    seedRoom();
    fake.seed("usernames/dave", "dave");
    const phantom = profile("user-p1", { username: "teammate" });
    const result = await shareRoomWithTeam(ROOM, { id: "team-core", name: "Core" }, [dave, phantom, bob], "viewer");
    expect(result).toEqual({ added: ["dave"], skipped: ["teammate"] });
    expect(fake.getAt(`rooms/${ROOM}/members/dave`)).toMatchObject({ role: "viewer", teamId: "team-core" });
    expect(fake.getAt(`rooms/${ROOM}/members/user-p1`)).toBeNull();
    expect(fake.getAt(`rooms/${ROOM}/members/bob/teamId`)).toBeNull();
    expect(fake.getAt(`rooms/${ROOM}/teams/team-core/id`)).toBe("team-core");
  });

  it("keeps people another team still covers when a team is removed", async () => {
    seedRoom();
    fake.seed("usernames/dave", "dave");
    await shareRoomWithTeam(ROOM, { id: "team-a", name: "A" }, [dave, bob], "editor");
    await shareRoomWithTeam(ROOM, { id: "team-b", name: "B" }, [dave], "viewer");
    expect(fake.getAt(`rooms/${ROOM}/teams/team-a/memberUsernames`)).toEqual(["bob", "dave"]);

    await removeTeamFromRoom(ROOM, "team-a");
    expect(fake.getAt(`rooms/${ROOM}/members/dave`)).toMatchObject({ teamId: "team-b", teamName: "B", role: "viewer" });
    expect(fake.getAt(`user_rooms/dave/shared/${ROOM}`)).toMatchObject({ roomId: ROOM, role: "viewer", ownerUid: "alice" });
    expect(fake.getAt(`rooms/${ROOM}/members/bob/role`)).toBe("editor");

    await removeTeamFromRoom(ROOM, "team-b");
    expect(fake.getAt(`rooms/${ROOM}/members/dave`)).toBeNull();
    expect(fake.getAt(`user_rooms/dave/shared/${ROOM}`)).toBeNull();
  });

  it("refuses a team share that would add nobody real", async () => {
    seedRoom();
    await expect(shareRoomWithTeam(ROOM, { id: "t", name: "Ghosts" }, [profile("user-x")])).rejects.toThrow("services.room.noTeamAccounts");
    expect(fake.state.updates).toHaveLength(0);
  });

  it("bans members the owner removes, but not members who leave", async () => {
    seedRoom();
    await removeMemberFromRoom(ROOM, "carol");
    expect(fake.getAt(`rooms/${ROOM}/banned/carol`)).toBe(true);

    (auth as { currentUser: { uid: string } | null }).currentUser = { uid: "bob" };
    await removeMemberFromRoom(ROOM, "bob");
    expect(fake.getAt(`rooms/${ROOM}/banned/bob`)).toBeNull();
    await expect(removeMemberFromRoom(ROOM, "alice")).rejects.toThrow("services.room.ownerCannotBeRemoved");
  });

  it("does not resurrect a member who already left when changing roles", async () => {
    seedRoom();
    await expect(updateMemberRole(ROOM, "dave", "editor")).rejects.toThrow("services.room.memberNotFound");
    await updateMemberRole(ROOM, "carol", "editor");
    expect(fake.getAt(`user_rooms/carol/shared/${ROOM}`)).toMatchObject({ roomId: ROOM, role: "editor", ownerUid: "alice" });
  });

  it("prunes the owner's stale pointers when the room is already gone", async () => {
    fake.seed(`user_rooms/alice/owned/${ROOM}`, { roomId: ROOM, title: "Old" });
    await deleteRoom(ROOM, "alice");
    expect(fake.getAt(`user_rooms/alice/owned/${ROOM}`)).toBeNull();
  });

  it("removes every member pointer on delete without downloading the plan", async () => {
    seedRoom();
    fake.seed(`user_rooms/bob/shared/${ROOM}`, { roomId: ROOM, title: "Roadmap", role: "editor" });
    await deleteRoom(ROOM, "alice");
    expect(fake.getAt(`rooms/${ROOM}`)).toBeNull();
    expect(fake.getAt(`user_rooms/bob/shared/${ROOM}`)).toBeNull();
    expect(fake.state.gets).not.toContain(`rooms/${ROOM}`);
    expect(fake.state.gets).not.toContain(`rooms/${ROOM}/data`);
  });
});

describe("listenToRoom", () => {
  it("ignores presence churn and reports deletion exactly once", async () => {
    seedRoom();
    const events: unknown[] = [];
    const stop = listenToRoom(ROOM, (room) => events.push(room));
    await flush();
    expect(events).toHaveLength(1);
    expect(fake.state.listeners.size).toBe(3);

    await fake.sdk.set({ path: `rooms/${ROOM}/presence/bob` }, { uid: "bob", status: "online" });
    await flush();
    expect(events).toHaveLength(1);

    await fake.sdk.update({ path: "" }, { [`rooms/${ROOM}`]: null });
    await flush();
    expect(events.slice(1)).toEqual([null]);
    stop();
    expect(fake.state.listeners.size).toBe(0);
  });

  it("describes the emitted data in meta.contentHash even before meta is stamped", async () => {
    seedRoom();
    const hashes: string[] = [];
    listenToRoom(ROOM, (room) => room && hashes.push(room.meta.contentHash));
    await flush();
    await fake.sdk.set({ path: `rooms/${ROOM}/data` }, plan({ label: "Changed" }));
    await flush();
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).not.toBe(hashes[1]);
  });
});

describe("listenToUserRooms", () => {
  it("shows live room titles and hides rooms that no longer exist", async () => {
    seedRoom();
    fake.seed("user_rooms/bob/shared", {
      [ROOM]: { roomId: ROOM, title: "Stale title", role: "editor", updatedAt: "2025-01-01" },
      room_gone: { roomId: "room_gone", title: "Deleted", role: "viewer", updatedAt: "2025-01-02" },
      "bad.key": { title: "Injected" }
    });
    const lists: Array<{ owned: unknown[]; shared: Array<{ roomId: string; title: string }> }> = [];
    listenToUserRooms("bob", (owned, shared) => lists.push({ owned, shared }));
    await flush();
    const last = lists[lists.length - 1];
    expect(last.shared).toEqual([expect.objectContaining({ roomId: ROOM, title: "Roadmap", role: "editor" })]);

    await fake.sdk.update({ path: `rooms/${ROOM}/meta` }, { title: "Renamed" });
    await flush();
    expect(lists[lists.length - 1].shared[0].title).toBe("Renamed");
  });
});
