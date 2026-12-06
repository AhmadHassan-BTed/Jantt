import { translateEnglish } from "../i18n";
import { translateNotice } from "../i18n/notices";
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { calculatePlanHash, shouldHideCounts, type JanttData } from "@jantt/core";
import type { SavedProject } from "../types";
import type { FullRoomPayload, UserProfile } from "../firebase/types";

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (room: unknown) => void>();
  return {
    listeners,
    roomExists: { value: true },
    createRoom: vi.fn(),
    joinRoomViaInvite: vi.fn(),
    getRoom: vi.fn(),
    saveRoomDataAtomic: vi.fn(),
    listenToRoom: vi.fn((roomId: string, callback: (room: unknown) => void) => {
      listeners.set(roomId, callback);
      return () => listeners.delete(roomId);
    })
  };
});

vi.mock("../firebase/roomService", () => ({
  createRoom: mocks.createRoom,
  joinRoomViaInvite: mocks.joinRoomViaInvite,
  getRoom: mocks.getRoom,
  saveRoomDataAtomic: mocks.saveRoomDataAtomic,
  listenToRoom: mocks.listenToRoom
}));
vi.mock("../firebase/presenceService", () => ({
  trackRoomPresence: () => () => {},
  listenToRoomPresence: () => () => {}
}));
vi.mock("../firebase/githubVerificationService", () => ({ ENABLE_GITHUB_VERIFICATION_GATE: false }));
vi.mock("../firebase/firebaseConfig", () => ({
  rtdb: {},
  isPermissionDeniedError: (err: unknown) => /permission/i.test(String((err as Error)?.message))
}));
vi.mock("firebase/database", () => ({
  ref: (_db: unknown, path?: string) => ({ path }),
  get: vi.fn(async () => ({ exists: () => mocks.roomExists.value })),
  onValue: (target: { path?: string }, callback: (snap: { val: () => unknown }) => void) => {
    if (target.path === ".info/connected") callback({ val: () => true });
    return () => {};
  }
}));

import { useRoomSync } from "./useRoomSync";
import { stampLocalChanges } from "./useEditorState";
import { StaleCopyError } from "../firebase/stale-copy-guard";
import { loadRoomBase } from "../room-storage";
import { commandBus } from "../services/bus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOM_ID = "room_abc123def0";
const PROJECT_ID = `room-${ROOM_ID}`;
const alice: UserProfile = {
  uid: "uid-alice",
  username: "alice",
  displayUsername: "alice",
  displayName: "Alice",
  createdAt: "",
  updatedAt: ""
};

function plan(tasks: Array<Record<string, unknown>>): JanttData {
  return {
    meta: { title: "Plan" },
    tasks: tasks.map((t, i) => ({ id: `t${i + 1}`, label: `Task ${i + 1}`, start: "2026-01-05", end: "2026-01-09", ...t }))
  } as JanttData;
}

/** `next` as an edit of `prev` made in the app: every editor commit stamps what it changed. */
function edited(prev: JanttData, next: JanttData): JanttData {
  return stampLocalChanges(prev, next, { peerId: "peer-alice", nowIso: new Date().toISOString(), syncStatusProgress: false });
}

function roomPayload(data: JanttData, role: "editor" | "viewer" | null = "editor", revision = 2): FullRoomPayload {
  const members: FullRoomPayload["members"] = {
    "uid-owner": { uid: "uid-owner", username: "owner", displayName: "Owner", role: "owner", joinedAt: "" }
  };
  if (role) members[alice.uid] = { uid: alice.uid, username: "alice", displayName: "Alice", role, joinedAt: "" };
  return {
    meta: {
      roomId: ROOM_ID,
      title: "Shared room",
      ownerUid: "uid-owner",
      ownerUsername: "owner",
      createdAt: "",
      updatedAt: "",
      revision,
      contentHash: calculatePlanHash(data)
    },
    members,
    data
  };
}

function roomProject(data: JanttData, ackedData: JanttData = data): SavedProject {
  return {
    id: PROJECT_ID,
    name: "Shared room",
    updatedAt: "",
    data,
    source: "room",
    roomId: ROOM_ID,
    role: "collaborator",
    revision: 2,
    etag: calculatePlanHash(ackedData)
  };
}

interface HarnessState {
  sync: ReturnType<typeof useRoomSync>;
  projects: SavedProject[];
  activeId: string;
  parsed: JanttData | null;
  setActiveId: (id: string) => void;
  setParsed: (data: JanttData | null) => void;
  /** Changes the plan list as another writer would (the autosave, another tab). */
  setProjects: React.Dispatch<React.SetStateAction<SavedProject[]>>;
}

let latest: HarnessState;
/** Every render's active plan and the access the hook reported for it. */
const renders: Array<{ activeId: string; role: string; engineLocked: boolean }> = [];
let root: Root | null = null;
let container: HTMLDivElement | null = null;
const toasts: string[] = [];
const snapshots: string[] = [];
const noop = () => {};

function Harness({ projects: initialProjects, activeId: initialActiveId, user }: { projects: SavedProject[]; activeId: string; user: UserProfile | null }) {
  const [projects, setProjects] = useState(initialProjects);
  const [activeId, setActiveId] = useState(initialActiveId);
  const [parsed, setParsed] = useState<JanttData | null>(
    () => initialProjects.find((p) => p.id === initialActiveId)?.data ?? plan([{}])
  );
  const sync = useRoomSync({
    customProjects: projects,
    setCustomProjects: setProjects,
    activeProjectId: activeId,
    setActiveProjectId: setActiveId,
    parsedData: parsed,
    setParsedData: setParsed,
    setJsonText: noop,
    setPeople: noop,
    setTeams: noop,
    setValidationResult: noop,
    showToast: (msg) => toasts.push(translateNotice(msg, translateEnglish)),
    captureSnapshot: (_id, _data, reason) => snapshots.push(reason),
    userProfile: user
  });
  latest = { sync, projects, activeId, parsed, setActiveId, setParsed, setProjects };
  renders.push({ activeId, role: sync.activeRoomRole, engineLocked: sync.isEngineLockedEditor });
  return null;
}

async function mount(projects: SavedProject[], activeId: string, user: UserProfile | null) {
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => {
    root!.render(<Harness projects={projects} activeId={activeId} user={user} />);
  });
}

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** An edit made in the editor: committed (LOCAL_COMMIT, as every view's commit reports it) and shown. */
async function commitEdit(next: JanttData) {
  await act(async () => {
    commandBus.emit("LOCAL_COMMIT", { before: latest.parsed!, after: next });
    latest.setParsed(next);
  });
}

async function emitRoom(room: FullRoomPayload | null) {
  await act(async () => {
    mocks.listeners.get(ROOM_ID)?.(room);
  });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  toasts.length = 0;
  snapshots.length = 0;
  renders.length = 0;
  mocks.listeners.clear();
  mocks.roomExists.value = true;
  for (const fn of [mocks.createRoom, mocks.joinRoomViaInvite, mocks.getRoom, mocks.saveRoomDataAtomic]) fn.mockReset();
  mocks.saveRoomDataAtomic.mockImplementation(async (_roomId: string, data: JanttData) => ({ success: true, revision: 3, data }));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container = null;
  vi.useRealTimers();
});

describe("useRoomSync", () => {
  it.each(["content", "task_ids", "timestamp"] as const)("uploads a note-only %s change with the full cloud plan", async field => {
    const data: JanttData = { ...plan([{}, { id: "t2" }]), notes: [{ id: "n1", title: "Meeting",
      content: "Original", task_ids: ["t1"], createdAt: "2026-01-01T00:00:00.000Z",
      timestamp: "2026-01-05T09:00:00.000Z" }] };
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    const value = field === "task_ids" ? ["t2"] : field === "timestamp" ? "2026-01-06T14:30:00.000Z" : "Edited content";
    const edited: JanttData = { ...data, notes: [{ ...data.notes![0], [field]: value,
      updatedAt: "2026-01-06T15:00:00.000Z" }] };
    await commitEdit(edited);
    await settle(1500);
    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    const [roomId, sent, user, base] = mocks.saveRoomDataAtomic.mock.calls[0];
    expect(roomId).toBe(ROOM_ID);
    expect(sent).toEqual(edited);
    expect(user).toBe(alice);
    expect(base).toEqual(data);
    expect(latest.sync.syncStatus).toBe("in-sync");
  });

  it.each(["owner", "editor"] as const)("opens an engine-owned room view only for its %s, and never saves or retries", async (who) => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    const payload = roomPayload(data, who === "editor" ? "editor" : null);
    if (who === "owner") payload.meta.ownerUid = alice.uid;
    payload.meta.engineOwned = true;
    await emitRoom(payload);
    expect(latest.sync.activeRoomRole).toBe("viewer");
    // View only, but still the room's owner or editor (who keep the counts a viewer may not see).
    expect(latest.sync.isEngineLockedEditor).toBe(true);
    expect(toasts.some((t) => /updated automatically/.test(t))).toBe(true);
    await act(async () => latest.setParsed(plan([{ label: "edited here" }])));
    await settle(120000);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
  });

  describe("an engine-locked owner of a plan that hides counts from viewers", () => {
    // The app hides the counts, and the views send a requested Health view to the timeline, when
    // the room is view only and not engine-locked (App's hideCountsForViewer). Each render counts:
    // one such render flickers the counts and loses the person's Health view.
    const data = { ...plan([{}]), meta: { title: "Plan", hideCounts: true } } as JanttData;
    const lockedPayload = () => {
      const payload = roomPayload(data, null);
      payload.meta.ownerUid = alice.uid;
      payload.meta.engineOwned = true;
      return payload;
    };
    const hidesCounts = (render: (typeof renders)[number]) =>
      shouldHideCounts(data.meta, render.role === "viewer" && !render.engineLocked);

    it("keeps the counts and the Health view on every render when the room opens again", async () => {
      const local: SavedProject = { id: "local-1", name: "Local", updatedAt: "", data: plan([{}]), source: "local" };
      await mount([roomProject(data), local], PROJECT_ID, alice);
      await emitRoom(lockedPayload());
      expect(latest.sync.isEngineLockedEditor).toBe(true);
      await act(async () => latest.setActiveId(local.id));

      renders.length = 0;
      // Back to the room: it is reset, and its first snapshot has not arrived yet.
      await act(async () => latest.setActiveId(PROJECT_ID));
      await settle();
      await emitRoom(lockedPayload());
      const inRoom = renders.filter((r) => r.activeId === PROJECT_ID);
      expect(inRoom.length).toBeGreaterThan(1);
      expect(inRoom.every((r) => r.role === "viewer")).toBe(true);
      expect(inRoom.filter(hidesCounts)).toEqual([]);
    });

    it("keeps them from the first render when the room is opened by its id", async () => {
      mocks.getRoom.mockResolvedValue(lockedPayload());
      await mount([], "default", alice);
      renders.length = 0;
      await act(async () => void (await latest.sync.handleJoinRoom(ROOM_ID)));
      await settle();
      await emitRoom(lockedPayload());
      const inRoom = renders.filter((r) => r.activeId === PROJECT_ID);
      expect(inRoom.length).toBeGreaterThan(1);
      expect(inRoom.filter(hidesCounts)).toEqual([]);
      expect(latest.projects.find((p) => p.id === PROJECT_ID)?.role).toBe("viewer");
    });
  });

  it("stops listening to the room in a long-hidden tab and listens again when it is shown", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    try {
      visibility = "hidden";
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      await settle(4 * 60_000);
      expect(mocks.listeners.has(ROOM_ID)).toBe(true);
      await settle(2 * 60_000);
      expect(mocks.listeners.has(ROOM_ID)).toBe(false);

      visibility = "visible";
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      await settle();
      expect(mocks.listeners.has(ROOM_ID)).toBe(true);
      // The snapshot that listening again brings is applied as any other.
      await emitRoom(roomPayload(plan([{ label: "changed while hidden" }]), "editor", 3));
      expect(latest.parsed?.tasks[0].label).toBe("changed while hidden");
      expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });

  it("opens a ?room= link on load without writing to the room's roster", async () => {
    const data = plan([{ label: "Remote" }]);
    mocks.getRoom.mockResolvedValue(roomPayload(data, null));
    window.history.replaceState(null, "", `/?room=${ROOM_ID}&view=gantt#key=legacy`);

    await mount([], "default", null);
    await settle();

    expect(mocks.getRoom).toHaveBeenCalledWith(ROOM_ID);
    expect(mocks.joinRoomViaInvite).not.toHaveBeenCalled();
    expect(latest.activeId).toBe(PROJECT_ID);
    expect(latest.sync.activeRoomRole).toBe("viewer");
    expect(latest.parsed?.tasks[0].label).toBe("Remote");
    expect(window.location.search).toContain(`room=${ROOM_ID}`);
    expect(window.location.hash).toBe("");
  });

  it("updates the viewer copy action on a metadata-only change and keeps legacy rooms copyable", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, null);
    const payload = roomPayload(data, null);
    await emitRoom(payload);
    expect(latest.sync.allowViewerForks).toBe(true);
    await emitRoom({ ...payload, meta: { ...payload.meta, allowViewerForks: false } });
    expect(latest.sync.allowViewerForks).toBe(false);
    expect(latest.projects.find(project => project.id === PROJECT_ID)?.allowViewerForks).toBe(false);
    expect(latest.sync.activeRoomRole).toBe("viewer");
    await emitRoom(payload);
    expect(latest.sync.allowViewerForks).toBe(true);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
  });

  it("rejects an invalid room link without touching the database", async () => {
    window.history.replaceState(null, "", "/?room=x%2Fmembers");
    await mount([], "default", null);
    await settle();
    expect(mocks.getRoom).not.toHaveBeenCalled();
    expect(window.location.search).not.toContain("room=");
  });

  it("pushes edits to fields outside the old display hash (priority)", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));

    const edited = plan([{ priority: "high" }]);
    await act(async () => latest.setParsed(edited));
    await settle(1300);

    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    const [roomId, sent, user, base] = mocks.saveRoomDataAtomic.mock.calls[0];
    expect(roomId).toBe(ROOM_ID);
    expect(sent.tasks[0].priority).toBe("high");
    expect(user).toBe(alice);
    expect(base.tasks[0].priority).toBeUndefined();
    expect(latest.sync.syncStatus).toBe("in-sync");
  });

  it("flushes a pending save when switching to another plan", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));

    const edited = plan([{ label: "Renamed" }]);
    await act(async () => latest.setParsed(edited));
    await settle(200);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();

    await act(async () => latest.setActiveId("default"));
    await settle();

    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    expect(mocks.saveRoomDataAtomic.mock.calls[0][0]).toBe(ROOM_ID);
    expect(mocks.saveRoomDataAtomic.mock.calls[0][1].tasks[0].label).toBe("Renamed");
  });

  it("adopts a teammate's change when there are no local edits", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));

    await emitRoom(roomPayload(plan([{}, { label: "Added by teammate" }]), "editor", 4));

    expect(latest.parsed?.tasks.map((t) => t.label)).toEqual(["Task 1", "Added by teammate"]);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });

  it("merges a teammate's change with unsaved local edits", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));

    await act(async () => latest.setParsed(edited(data, plan([{ label: "Mine" }]))));
    await emitRoom(roomPayload(plan([{}, { label: "Theirs" }]), "editor", 4));

    const labels = latest.parsed?.tasks.map((t) => t.label);
    expect(labels).toContain("Mine");
    expect(labels).toContain("Theirs");
  });

  it("after a reload, pushes edits that never reached the room instead of adopting the room copy", async () => {
    const synced = plan([{}]);
    const unsynced = edited(synced, plan([{ label: "Edited offline" }]));
    await mount([roomProject(unsynced, synced)], PROJECT_ID, alice);
    await emitRoom(roomPayload(synced));

    expect(latest.parsed?.tasks[0].label).toBe("Edited offline");
    await settle(1300);
    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    expect(mocks.saveRoomDataAtomic.mock.calls[0][1].tasks[0].label).toBe("Edited offline");
    expect(mocks.saveRoomDataAtomic.mock.calls[0][3].tasks[0].label).toBe("Task 1");
  });

  it("keeps a local copy when the room is deleted", async () => {
    const data = plan([{ label: "Keep me" }]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));

    mocks.roomExists.value = false;
    await emitRoom(null);

    const project = latest.projects.find((p) => p.id === PROJECT_ID);
    expect(project?.source).toBe("local");
    expect(project?.name).toMatch(/\(room deleted\)$/);
    expect(project?.data.tasks[0].label).toBe("Keep me");
    expect(snapshots.length).toBe(1);
    expect(latest.sync.activeRoomId).toBeNull();
  });

  it("does not drop the plan on a transient null snapshot", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));

    mocks.roomExists.value = true;
    await emitRoom(null);

    expect(latest.projects.find((p) => p.id === PROJECT_ID)?.source).toBe("room");
  });

  it("archives a pending draft and displays the saved room after a metadata-only demotion", async () => {
    const saved = plan([{ label: "Approved" }]);
    const draft = plan([{ label: "Unsent edit" }]);
    await mount([roomProject(saved)], PROJECT_ID, alice);
    await emitRoom(roomPayload(saved, "editor"));
    await act(async () => latest.setParsed(draft));
    await emitRoom(roomPayload(saved, "viewer"));
    await settle(5000);

    expect(latest.sync.activeRoomRole).toBe("viewer");
    expect(latest.parsed?.tasks[0].label).toBe("Approved");
    expect(snapshots).toEqual(["Unsaved edits replaced by the cloud room version"]);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    await emitRoom(roomPayload(saved, "editor"));
    await settle(5000);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
  });

  it("applies a role change made by the owner", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data, "editor"));
    expect(latest.sync.activeRoomRole).toBe("collaborator");

    await emitRoom(roomPayload(data, "viewer"));

    expect(latest.sync.activeRoomRole).toBe("viewer");
    expect(toasts.some((t) => /view only/i.test(t))).toBe(true);
  });
});

describe("useRoomSync Sync button and stale-copy prompt", () => {
  async function sync() {
    let result: string | undefined;
    await act(async () => {
      result = await latest.sync.syncNow();
    });
    await settle();
    return result;
  }

  /** Mounts an editor on `data`, synced with the room, whose next local edit fails to upload. */
  const stamped = edited;

  async function editorWithUnsentEdit(data: JanttData, edited: JanttData) {
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    mocks.saveRoomDataAtomic.mockRejectedValueOnce(new Error("Network down."));
    await act(async () => latest.setParsed(stamped(data, edited)));
    await settle(1300);
    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    expect(latest.sync.syncStatus).toBe("error");
  }

  it("Sync reports Up to date when the cloud copy is this copy", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    mocks.getRoom.mockResolvedValue(roomPayload(data));

    expect(await sync()).toBe("up-to-date");
    expect(latest.sync.cloudCheck).toMatchObject({ result: "up-to-date", message: "Up to date" });
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    expect(latest.sync.staleCopyPrompt).toBeNull();
  });

  it("Sync takes a newer cloud copy when this device has no changes", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    mocks.getRoom.mockResolvedValue(roomPayload(plan([{}, { label: "Added in the cloud" }]), "editor", 5));

    expect(await sync()).toBe("cloud-newer");
    expect(latest.sync.cloudCheck.message).toBe("Cloud is newer (updated)");
    expect(latest.parsed?.tasks.map((t) => t.label)).toEqual(["Task 1", "Added in the cloud"]);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    expect(latest.sync.staleCopyPrompt).toBeNull();
  });

  it("Sync uploads local changes when the cloud is still where they started", async () => {
    const data = plan([{}]);
    await editorWithUnsentEdit(data, plan([{ label: "Mine" }]));
    mocks.getRoom.mockResolvedValue(roomPayload(data));

    expect(await sync()).toBe("local-changes");
    expect(latest.sync.cloudCheck.message).toBe("You have changes not in the cloud: saving them now");
    await settle();
    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(2);
    expect(mocks.saveRoomDataAtomic.mock.calls[1][1].tasks[0].label).toBe("Mine");
    expect(latest.sync.staleCopyPrompt).toBeNull();
    expect(latest.sync.syncStatus).toBe("in-sync");
  });

  describe("when the cloud moved on while this device has changes", () => {
    const data = plan([{}]);
    const cloud = plan([{}, { label: "Theirs" }]);

    async function prompted() {
      await editorWithUnsentEdit(data, plan([{ label: "Mine" }]));
      mocks.getRoom.mockResolvedValue(roomPayload(cloud, "editor", 5));
      expect(await sync()).toBe("local-changes");
      const prompt = latest.sync.staleCopyPrompt;
      expect(prompt?.reason).toBe("both-changed");
      // Only the tasks that differ, and only this device's changes: not the teammate's task.
      expect(prompt?.diff.tasksModified.map((m) => [m.label, m.changedFields])).toEqual([["Mine", ["label"]]]);
      expect(prompt?.diff.tasksAdded).toEqual([]);
      expect(prompt?.diff.tasksRemoved).toEqual([]);
      expect(prompt?.diff.metaChanged).toEqual([]);
      expect(latest.sync.syncStatus).toBe("conflict");
    }

    it("'Use the cloud copy' discards this device's changes and loads the cloud copy", async () => {
      await prompted();
      await act(async () => latest.sync.resolveStaleCopy("cloud"));
      await settle(5000);

      expect(latest.sync.staleCopyPrompt).toBeNull();
      expect(latest.parsed?.tasks.map((t) => t.label)).toEqual(["Task 1", "Theirs"]);
      expect(snapshots).toContain("Your copy before you chose the cloud copy");
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
      expect(latest.sync.syncStatus).toBe("in-sync");
    });

    it("'Keep my changes' merges them onto the latest cloud copy, never a blind overwrite", async () => {
      await prompted();
      await act(async () => latest.sync.resolveStaleCopy("mine"));
      await settle();

      expect(latest.sync.staleCopyPrompt).toBeNull();
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(2);
      const [, sent, , base, options] = mocks.saveRoomDataAtomic.mock.calls[1];
      expect(sent.tasks.map((t: { label: string }) => t.label)).toEqual(["Mine", "Theirs"]);
      expect(sent.tasks[0].fieldTimestamps?.label).toBeTruthy();
      expect(base).toEqual(cloud);
      expect(options).toEqual({ baseRevision: 5 });
      expect(latest.parsed?.tasks.map((t) => t.label)).toEqual(["Mine", "Theirs"]);
    });

    it("'Cancel' changes nothing and keeps this copy out of the cloud until the next Sync", async () => {
      await prompted();
      await act(async () => latest.sync.resolveStaleCopy("cancel"));
      await settle();

      expect(latest.sync.staleCopyPrompt).toBeNull();
      expect(latest.parsed?.tasks.map((t) => t.label)).toEqual(["Mine"]);
      expect(latest.sync.syncStatus).toBe("conflict");
      await act(async () => latest.setParsed(stamped(latest.parsed!, plan([{ label: "Mine, edited again" }]))));
      await settle(5000);
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);

      // The next Sync asks again.
      expect(await sync()).toBe("local-changes");
      expect(latest.sync.staleCopyPrompt?.diff.tasksModified[0].label).toBe("Mine, edited again");
    });
  });

  it("opens the prompt when the room refuses an older copy, and pushes nothing more", async () => {
    const data = plan([{}, {}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    mocks.saveRoomDataAtomic.mockRejectedValueOnce(
      new StaleCopyError({ reason: "drops-tasks", cloud: data, cloudRevision: 2, droppedTaskIds: ["t2"] })
    );

    await act(async () => latest.setParsed(plan([{ label: "Old" }])));
    await settle(1300);

    expect(latest.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(latest.sync.staleCopyPrompt?.diff.tasksRemoved).toEqual(["Task 2"]);
    expect(latest.sync.syncStatus).toBe("conflict");
    await act(async () => latest.setParsed(plan([{ label: "Older still" }])));
    await settle(5000);
    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
  });

  it("keeps a held copy held across a reload: it is asked about again, never pushed", async () => {
    const data = plan([{}, {}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    mocks.saveRoomDataAtomic.mockRejectedValueOnce(
      new StaleCopyError({ reason: "drops-tasks", cloud: data, cloudRevision: 2, droppedTaskIds: ["t2"] })
    );
    await act(async () => latest.setParsed(plan([{ label: "Old" }])));
    await settle(1300);
    await act(async () => latest.sync.resolveStaleCopy("cancel"));

    // The stored copy no longer claims to start from the room's state.
    const stored = latest.projects.find((p) => p.id === PROJECT_ID)!;
    expect(stored.etag).toBeUndefined();
    expect(latest.sync.getAcknowledgedState(PROJECT_ID)?.etag).toBeNull();

    // Reload with that copy (as the autosave stores it), the room unchanged.
    await act(async () => root?.unmount());
    await mount([{ ...stored, data: plan([{ label: "Old" }]) }], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    await settle(5000);
    expect(latest.sync.staleCopyPrompt?.reason).toBe("unknown-base");
    expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
  });

  it("does not merge a copy that dropped room tasks into a teammate's change", async () => {
    const data = plan([{}, {}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));

    await act(async () => latest.setParsed(plan([{}])));
    await emitRoom(roomPayload(plan([{}, {}, { label: "New" }]), "editor", 4));
    await settle(5000);

    expect(latest.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(latest.parsed?.tasks.map((t) => t.id)).toEqual(["t1"]);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
  });

  it("asks about a cached copy without sync bookkeeping instead of pushing it on a revision match", async () => {
    const synced = plan([{}]);
    const cached: SavedProject = { ...roomProject(plan([{ label: "Cached edit" }])), etag: undefined, revision: 2 };
    await mount([cached], PROJECT_ID, alice);
    await emitRoom(roomPayload(synced, "editor", 2));
    await settle(5000);

    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    expect(latest.sync.staleCopyPrompt?.reason).toBe("unknown-base");
    expect(latest.sync.staleCopyPrompt?.diff.tasksModified[0].label).toBe("Cached edit");
    expect(latest.parsed?.tasks[0].label).toBe("Cached edit");
  });

  it("never prompts a viewer: Sync and snapshots always show the cloud copy", async () => {
    const data = plan([{}]);
    const viewerProject: SavedProject = { ...roomProject(plan([{ label: "Stale local" }])), role: "viewer", etag: undefined };
    await mount([viewerProject], PROJECT_ID, alice);
    await emitRoom(roomPayload(data, "viewer"));
    expect(latest.sync.activeRoomRole).toBe("viewer");
    expect(latest.parsed?.tasks[0].label).toBe("Task 1");
    expect(latest.sync.staleCopyPrompt).toBeNull();

    mocks.getRoom.mockResolvedValue(roomPayload(plan([{ label: "Newer in the cloud" }]), "viewer", 6));
    expect(await sync()).toBe("cloud-newer");
    expect(latest.parsed?.tasks[0].label).toBe("Newer in the cloud");
    expect(latest.sync.staleCopyPrompt).toBeNull();
    await settle(5000);
    expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
  });

  describe("copies that hold older task values than the room", () => {
    const current = plan([{ label: "Current label" }, {}, {}]);
    const older = plan([{ label: "Old label" }, {}, {}]);

    it("asks instead of uploading a stored copy that names the room's state but holds older values", async () => {
      // As the earlier build could store it: another tab's older plan with this room state's etag.
      await mount([roomProject(older, current)], PROJECT_ID, alice);
      await emitRoom(roomPayload(current));
      await settle(5000);

      expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
      const prompt = latest.sync.staleCopyPrompt;
      expect(prompt?.reason).toBe("older-copy");
      expect(prompt?.diff.tasksModified.map((m) => [m.label, m.changedFields])).toEqual([["Old label", ["label"]]]);
      expect(prompt?.diff.tasksAdded).toEqual([]);
      expect(prompt?.diff.tasksRemoved).toEqual([]);
      expect(latest.parsed?.tasks[0].label).toBe("Old label");

      await act(async () => latest.sync.resolveStaleCopy("cloud"));
      await settle(5000);
      expect(latest.parsed?.tasks[0].label).toBe("Current label");
      expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    });

    it("asks about a stored copy that still has a task the API deleted since", async () => {
      const deleted = plan([{}, { _deleted: true, updatedAt: "2026-01-06T10:00:00.000Z", updatedBy: "@api" }]);
      await mount([roomProject(plan([{}, {}]), deleted)], PROJECT_ID, alice);
      await emitRoom(roomPayload(deleted));
      await settle(5000);

      expect(latest.sync.staleCopyPrompt?.reason).toBe("older-copy");
      expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    });

    it("Sync asks instead of uploading when this copy holds older values than the state it started from", async () => {
      await mount([roomProject(current)], PROJECT_ID, alice);
      await emitRoom(roomPayload(current));
      mocks.saveRoomDataAtomic.mockRejectedValueOnce(new Error("Network down."));
      await act(async () => latest.setParsed(older)); // not an edit: no field stamps
      await settle(1300);
      mocks.getRoom.mockResolvedValue(roomPayload(current));

      expect(await sync()).toBe("local-changes");
      expect(latest.sync.cloudCheck.message).toBe("You have changes not in the cloud");
      expect(latest.sync.staleCopyPrompt?.reason).toBe("older-copy");
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    });

    it("does not merge older values into a teammate's change", async () => {
      await mount([roomProject(current)], PROJECT_ID, alice);
      await emitRoom(roomPayload(current));
      await act(async () => latest.setParsed(older));
      await emitRoom(roomPayload(plan([{ label: "Current label" }, {}, {}, { label: "New" }]), "editor", 4));
      await settle(5000);

      expect(latest.sync.staleCopyPrompt?.reason).toBe("older-copy");
      expect(latest.parsed?.tasks.map((t) => t.label)).toEqual(["Old label", "Task 2", "Task 3"]);
      expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    });

    it("Reset in a room loads the cloud copy and uploads nothing", async () => {
      await mount([roomProject(current)], PROJECT_ID, alice);
      await emitRoom(roomPayload(current));
      mocks.saveRoomDataAtomic.mockRejectedValueOnce(new Error("Network down."));
      await act(async () => latest.setParsed(edited(current, plan([{ label: "Unsent" }, {}, {}]))));
      await settle(1300);
      mocks.getRoom.mockResolvedValue(roomPayload(current, "editor", 2));

      let ok = false;
      await act(async () => {
        ok = await latest.sync.resetActiveRoomToServer();
      });
      await settle(5000);

      expect(ok).toBe(true);
      expect(latest.parsed?.tasks[0].label).toBe("Current label");
      expect(latest.sync.syncStatus).toBe("in-sync");
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    });

    it("Reset before the room state of this copy is known records no undo step and keeps the copy in Version History", async () => {
      // A stored copy with edits and no stored merge base, before the first room snapshot: undo
      // could not tell its edits from changes others made in the cloud.
      const synced = plan([{}]);
      await mount([roomProject(edited(synced, plan([{ label: "Edited offline" }])), synced)], PROJECT_ID, alice);
      mocks.getRoom.mockResolvedValue(roomPayload(plan([{ label: "Teammate" }]), "editor", 3));
      const commits: unknown[] = [];
      const off = commandBus.on("LOCAL_COMMIT", (commit) => commits.push(commit));

      await act(async () => {
        await latest.sync.resetActiveRoomToServer();
      });
      off();

      expect(latest.parsed?.tasks[0].label).toBe("Teammate");
      expect(commits).toEqual([]);
      expect(snapshots).toEqual(["Your copy before Reset loaded the cloud copy"]);
      expect(toasts).toContain("Reset to the room's saved version. Your copy from this device is in Version History.");
    });
  });

  describe("copies that still have a task the room deleted", () => {
    /** t3 deleted in the web app (removed, with a tombstone). */
    const deleted = {
      ...plan([{}, {}]),
      meta: { title: "Plan", tombstones: { t3: { deletedAt: "2026-01-06T10:00:00.000Z#peer-b", entityType: "task" } } }
    } as JanttData;
    /** A copy from before the deletion: t3 still live, never edited since. */
    const stale = plan([{}, {}, {}]);

    it("Sync asks instead of uploading when this copy still has a task deleted in the state it started from", async () => {
      await mount([roomProject(deleted)], PROJECT_ID, alice);
      await emitRoom(roomPayload(deleted));
      mocks.saveRoomDataAtomic.mockRejectedValueOnce(new Error("Network down."));
      await act(async () => latest.setParsed(stale)); // not an edit
      await settle(1300);
      mocks.getRoom.mockResolvedValue(roomPayload(deleted));

      expect(await sync()).toBe("local-changes");
      expect(latest.sync.staleCopyPrompt?.reason).toBe("older-copy");
      expect(latest.sync.staleCopyPrompt?.diff.tasksAdded).toEqual(["Task 3"]);
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
    });

    it("does not merge such a copy into a teammate's change", async () => {
      await mount([roomProject(deleted)], PROJECT_ID, alice);
      await emitRoom(roomPayload(deleted));
      await act(async () => latest.setParsed(stale));
      await emitRoom(roomPayload({ ...deleted, tasks: [...deleted.tasks, { ...plan([{}, {}, {}, { label: "New" }]).tasks[3] }] }, "editor", 4));
      await settle(5000);

      expect(latest.sync.staleCopyPrompt?.reason).toBe("older-copy");
      expect(latest.parsed?.tasks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
      expect(mocks.saveRoomDataAtomic).not.toHaveBeenCalled();
    });

    it("uploads a copy that brought the task back as an edit (undo, restore)", async () => {
      await mount([roomProject(deleted)], PROJECT_ID, alice);
      await emitRoom(roomPayload(deleted));
      const { tombstones: _gone, ...meta } = deleted.meta!;
      await act(async () => latest.setParsed(edited(deleted, { ...stale, meta } as JanttData)));
      await settle(1300);

      expect(latest.sync.staleCopyPrompt).toBeNull();
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
      expect(mocks.saveRoomDataAtomic.mock.calls[0][1].tasks.map((t: { id: string }) => t.id)).toEqual(["t1", "t2", "t3"]);
    });
  });

  it("'Keep my changes' after both changed keeps this device's other edits too (made on a known room state)", async () => {
    const data = plan([{}]);
    const mine = { ...plan([{ label: "Mine" }]), categories: { mine: { label: "Mine", color: "#111111" } } } as JanttData;
    const cloud = { ...plan([{}, { label: "Theirs" }]), categories: { theirs: { label: "Theirs", color: "#222222" } } } as JanttData;
    await mount([roomProject(data)], PROJECT_ID, alice);
    await emitRoom(roomPayload(data));
    mocks.saveRoomDataAtomic.mockRejectedValueOnce(new Error("Network down."));
    await commitEdit(edited(data, mine));
    await settle(1300);
    mocks.getRoom.mockResolvedValue(roomPayload(cloud, "editor", 5));
    expect(await sync()).toBe("local-changes");
    expect(latest.sync.staleCopyPrompt?.reason).toBe("both-changed");

    await act(async () => latest.sync.resolveStaleCopy("mine"));
    await settle();

    const [, sent] = mocks.saveRoomDataAtomic.mock.calls[1];
    expect(sent.tasks.map((t: { label: string }) => t.label)).toEqual(["Mine", "Theirs"]);
    expect(Object.keys(sent.categories).sort()).toEqual(["mine", "theirs"]);
    expect(snapshots).not.toContain("Your copy before Keep my changes (only its task changes were applied)");
  });

  describe("a save that settles after the room was left", () => {
    const data = plan([{}]);
    const theirs = { id: "t9", label: "Theirs", start: "2026-01-05", end: "2026-01-09" };

    /** Sends a first edit, holds its save, then leaves the room with `afterLeaving` as the cached copy. */
    async function leaveWhileSaving(afterLeaving: (first: JanttData) => Partial<SavedProject>) {
      await mount([roomProject(data)], PROJECT_ID, alice);
      await emitRoom(roomPayload(data));
      let release: () => void = () => {};
      mocks.saveRoomDataAtomic.mockImplementationOnce(
        (_roomId: string, sent: JanttData) =>
          new Promise((resolve) => {
            // The room merged a teammate's task into this save.
            release = () => resolve({ success: true, revision: 3, data: { ...sent, tasks: [...sent.tasks, theirs] } });
          })
      );
      const first = edited(data, plan([{ label: "First" }]));
      await act(async () => latest.setParsed(first));
      await settle(1300);
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
      mocks.saveRoomDataAtomic.mockImplementation(() => new Promise(() => {})); // later saves never settle
      await act(async () => {
        latest.setProjects((list) => list.map((p) => (p.id === PROJECT_ID ? { ...p, ...afterLeaving(first) } : p)));
        latest.setActiveId("default");
      });
      await act(async () => release());
      await settle();
      return latest.projects.find((p) => p.id === PROJECT_ID)!;
    }

    it("keeps later edits paired with the state they started from, and merges them when the room reopens", async () => {
      let second: JanttData = data;
      const stored = await leaveWhileSaving((first) => {
        second = edited(first, plan([{ label: "Second" }]));
        return { data: second };
      });

      // Not paired with the commit (which also holds the teammate's task).
      expect(stored.data.tasks.map((t) => t.label)).toEqual(["Second"]);
      expect(stored.etag).toBe(calculatePlanHash(data));
      expect(loadRoomBase(PROJECT_ID)?.hash).toBe(calculatePlanHash(data));

      // Reopened: merged 3-way with the room, never uploaded as an edit of the commit.
      await act(async () => root?.unmount());
      mocks.saveRoomDataAtomic.mockReset();
      mocks.saveRoomDataAtomic.mockImplementation(async (_roomId: string, sent: JanttData) => ({ success: true, revision: 4, data: sent }));
      await mount([stored], PROJECT_ID, alice);
      const committed = { ...plan([{ label: "First" }]), tasks: [...plan([{ label: "First" }]).tasks, theirs] } as JanttData;
      await emitRoom(roomPayload(committed, "editor", 3));
      await settle(1300);

      expect(latest.sync.staleCopyPrompt).toBeNull();
      expect(latest.parsed?.tasks.map((t) => t.label)).toEqual(["Second", "Theirs"]);
      expect(mocks.saveRoomDataAtomic).toHaveBeenCalledTimes(1);
      expect(mocks.saveRoomDataAtomic.mock.calls[0][1].tasks.map((t: { label: string }) => t.label)).toEqual(["Second", "Theirs"]);
    });

    it("leaves another tab's cached copy paired with that tab's room state", async () => {
      const otherTab = plan([{ label: "Another tab" }]);
      const stored = await leaveWhileSaving(() => ({ data: otherTab, etag: "etag-of-another-tab" }));

      expect(stored.data).toEqual(otherTab);
      expect(stored.etag).toBe("etag-of-another-tab");
      expect(loadRoomBase(PROJECT_ID)).toBeNull();
    });
  });

  it("reports this tab's own acknowledged room state for plan saves", async () => {
    const data = plan([{}]);
    await mount([roomProject(data)], PROJECT_ID, alice);
    expect(latest.sync.getAcknowledgedState(PROJECT_ID)).toEqual({ etag: calculatePlanHash(data), revision: 2 });
    await emitRoom(roomPayload(data));
    const edited = plan([{ label: "Saved" }]);
    await act(async () => latest.setParsed(edited));
    await settle(1300);
    expect(latest.sync.getAcknowledgedState(PROJECT_ID)).toEqual({ etag: calculatePlanHash(edited), revision: 3 });
  });
});
