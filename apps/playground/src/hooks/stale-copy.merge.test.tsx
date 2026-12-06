// @vitest-environment jsdom
/**
 * The room's server-side merge (saveRoomDataAtomic) must not put an older copy's values, tasks or
 * deletions over newer cloud data, and must keep the room's deletion records; real edits made in
 * the app still save through it. Review r1 of a6-stalecopy-1205, findings 1, 3 and 6 (probes A1,
 * A1c, A2, A2b, A2c, A3, F1, F1c).
 * Tab harness wired like App: editor, plan list (with this tab's room state), autosave, undo, room sync.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { calculatePlanHash, type JanttData } from "@jantt/core";
import type { SavedProject } from "../types";
import type { UserProfile } from "../firebase/types";
import { fake } from "../test/fake-rtdb";
import { translateEnglish } from "../i18n";
import { translateNotice } from "../i18n/notices";

vi.mock("firebase/database", async () => (await import("../test/fake-rtdb")).fake.sdk);
vi.mock("../firebase/firebaseConfig", () => ({
  rtdb: {},
  auth: { currentUser: null },
  isPermissionDeniedError: (e: any) => /permission[_ ]denied/i.test(`${e?.code ?? ""} ${e?.message ?? e}`)
}));
vi.mock("../firebase/presenceService", () => ({
  trackRoomPresence: () => () => {},
  listenToRoomPresence: () => () => {}
}));
vi.mock("../firebase/githubVerificationService", () => ({ ENABLE_GITHUB_VERIFICATION_GATE: false }));

import { stampLocalChanges, useEditorState } from "./useEditorState";
import { useProjectState } from "./useProjectState";
import { useAutoSave } from "./useAutoSave";
import { useUndoRedo } from "./useUndoRedo";
import { useRoomSync } from "./useRoomSync";
import { deleteTasks, prepareVersionRestore, saveCustomProjects } from "../utils";
import { saveRoomBase, ROOM_BASE_FORMAT } from "../room-storage";
import { commandBus } from "../services/bus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOM_ID = "room_abc123def0";
const PROJECT_ID = `room-${ROOM_ID}`;
const NOW = "2026-12-02T19:30:00.000Z";
const alice: UserProfile = {
  uid: "alice",
  username: "alice",
  displayUsername: "alice",
  displayName: "Alice",
  createdAt: NOW,
  updatedAt: NOW
};

const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  label: `Task ${id}`,
  category: "dev",
  start: "2026-12-01",
  end: "2026-12-05",
  ...extra
});
const planOf = (...tasks: Array<Record<string, unknown>>): JanttData =>
  ({ meta: { title: "Board" }, categories: { dev: { label: "Dev", color: "#22c55e" } }, tasks }) as unknown as JanttData;
const editTask = (plan: JanttData, id: string, patch: Record<string, unknown>) =>
  ({ ...plan, tasks: plan.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }) as JanttData;

const ROOM_REVISION = 7;

function seedRoom(data: JanttData) {
  fake.seed(".info/connected", true);
  fake.seed(`rooms/${ROOM_ID}`, {
    meta: { roomId: ROOM_ID, title: "Board", ownerUid: "alice", ownerUsername: "alice", createdAt: NOW, updatedAt: NOW, revision: ROOM_REVISION, contentHash: "x" },
    members: { alice: { uid: "alice", username: "alice", displayName: "Alice", role: "owner", joinedAt: NOW } },
    data
  });
}

function roomProject(data: JanttData, ackedData: JanttData = data): SavedProject {
  return {
    id: PROJECT_ID,
    name: "Board",
    updatedAt: NOW,
    data,
    source: "room",
    roomId: ROOM_ID,
    role: "collaborator",
    revision: ROOM_REVISION,
    etag: calculatePlanHash(ackedData)
  };
}

interface Tab {
  editor: ReturnType<typeof useEditorState>;
  project: ReturnType<typeof useProjectState>;
  history: ReturnType<typeof useUndoRedo>;
  sync: ReturnType<typeof useRoomSync>;
}
let tab: Tab;
let root: Root | null = null;
const toasts: string[] = [];
/** Version History snapshots taken by the sync engine (their reasons; autosave snapshots are not listed). */
const snapshots: string[] = [];
const noop = () => {};

/** One browser tab with the room open, wired like App. */
function Harness({ initial }: { initial: SavedProject }) {
  const syncRef = useRef<ReturnType<typeof useRoomSync> | null>(null);
  const editor = useEditorState({ initialJson: JSON.stringify(initial.data, null, 2), initialParsed: initial.data });
  const history = useUndoRedo(editor.parsedData, (restored) => editor.handleChartCommit(restored), noop);
  const project = useProjectState({
    initialProjects: [initial],
    initialActiveId: initial.id,
    parsedData: editor.parsedData,
    setJsonText: editor.setJsonText,
    setParsedData: editor.setParsedData,
    setValidationResult: editor.setValidationResult,
    setPeople: noop,
    setTeams: noop,
    setCurrentScale: noop,
    setShowCriticalPath: noop,
    setShowBaselines: noop,
    showToast: (msg) => toasts.push(translateNotice(msg, translateEnglish)),
    flushPendingSave: () => commandBus.emit("FLUSH_SAVE", undefined),
    getRoomSyncState: (id) => syncRef.current?.getAcknowledgedState(id) ?? null
  });
  const autoSave = useAutoSave({
    parsedData: editor.parsedData,
    flushEditorDraft: editor.flushEditorDraft,
    activeProjectId: project.activeProjectId,
    onSaveProject: project.saveProjectData,
    showToast: (msg) => toasts.push(translateNotice(msg, translateEnglish))
  });
  useEffect(() => commandBus.on("FLUSH_SAVE", () => autoSave.flushSave()), [autoSave.flushSave]);
  const sync = useRoomSync({
    customProjects: project.customProjects,
    setCustomProjects: project.setCustomProjects,
    activeProjectId: project.activeProjectId,
    setActiveProjectId: project.setActiveProjectId,
    parsedData: editor.parsedData,
    setParsedData: editor.setParsedData,
    setJsonText: editor.setJsonText,
    setPeople: noop,
    setTeams: noop,
    setValidationResult: editor.setValidationResult,
    showToast: (msg) => toasts.push(translateNotice(msg, translateEnglish)),
    captureSnapshot: (_id, _data, reason) => snapshots.push(reason),
    userProfile: alice
  });
  syncRef.current = sync;
  tab = { editor, project, history, sync };
  return null;
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function openTab(initial: SavedProject) {
  // App reads its plan list from storage: keep the stored list in step with the tab's.
  saveCustomProjects([initial]);
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Harness initial={initial} />));
  await wait(10);
}

async function closeTab() {
  await act(async () => root?.unmount());
  root = null;
}

/** A chart edit of the open plan, as every view makes it. */
async function commit(change: (plan: JanttData) => JanttData) {
  await act(async () => {
    tab.editor.handleChartCommit(change(tab.editor.parsedData!));
  });
}

const roomData = () => fake.getAt(`rooms/${ROOM_ID}/data`) as JanttData;
const roomTask = (id: string) => (roomData().tasks || []).find((t) => t.id === id);
const roomLabels = () => Object.fromEntries((roomData().tasks || []).map((t) => [t.id, t.label]));
const liveIds = () => (roomData().tasks || []).filter((t) => !t._deleted).map((t) => t.id);
const tombstoneIds = () => Object.keys(roomData().meta?.tombstones || {});
const roomRevision = () => fake.getAt(`rooms/${ROOM_ID}/meta/revision`);
/** What the tab and the room show, for assertion messages (this config prints console output of failing tests only). */
const state = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    prompt: tab?.sync.staleCopyPrompt?.reason ?? null,
    status: tab?.sync.syncStatus,
    snapshots: [...snapshots],
    toasts: [...toasts],
    revision: roomRevision(),
    room: roomLabels(),
    tombstones: tombstoneIds(),
    ...extra
  });

/** A composite stamp `min` minutes from now (past the merges' 1 h skew cap when over 60). */
const ahead = (min: number, who: string) => `${new Date(Date.now() + min * 60 * 1000).toISOString()}#${who}`;
const instant = (stamp: unknown) => Date.parse(String(stamp).split("#")[0]);
const minutesAgoIso = (min: number) => new Date(Date.now() - min * 60 * 1000).toISOString();
const DAY = 24 * 60;

/** A teammate's change of task fields, stamped `min` minutes from now by their own clock. */
const teammate = (plan: JanttData, id: string, patch: Record<string, unknown>, min: number, who = "peer-fast") => {
  const stamp = ahead(min, who);
  return editTask(plan, id, {
    ...patch,
    fieldTimestamps: {
      ...(plan.tasks.find((t) => t.id === id)?.fieldTimestamps || {}),
      ...Object.fromEntries(Object.keys(patch).map((key) => [key, stamp]))
    },
    updatedAt: stamp.split("#")[0],
    updatedBy: who
  });
};

beforeEach(() => {
  fake.reset();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  toasts.length = 0;
  snapshots.length = 0;
});

afterEach(async () => {
  await closeTab();
});

// ─── An asleep tab's pending edit merged server-side ─────────────────────────────────────────────

/**
 * The room state an asleep tab (X) last synced, two days ago. X's copy holds an edit made since
 * (yesterday, by default) and never saved; it and its merge base (this build's format) are stored
 * on the device, as pagehide leaves them.
 */
const TWO_DAYS_AGO = ahead(-2 * DAY, "peer-a");
const B = planOf(task("t1", { label: "Base", fieldTimestamps: { label: TWO_DAYS_AGO } }), task("t2"), task("t3"));
/** An edit of `base` made in the app `minutesAgo` minutes ago (yesterday by default) by X. */
const editedByX = (base: JanttData, next: JanttData, minutesAgo = DAY) =>
  stampLocalChanges(base, next, { peerId: "peer-x", nowIso: minutesAgoIso(minutesAgo), syncStatusProgress: false });
const dayOldEdit = () => editedByX(B, editTask(B, "t1", { label: "X, yesterday" }));

function storeAsleepTab(base: JanttData, copy: JanttData): SavedProject {
  saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(base), revision: ROOM_REVISION, data: base, format: ROOM_BASE_FORMAT, own: {} });
  return roomProject(copy, base);
}

/**
 * X wakes up and reconnects: its pending save reaches the server before its listener delivered the
 * room's newer state, so the room's transaction merges it server-side. `newer` lands in the room
 * meanwhile, without notifying X (fake.setAt does not notify listeners).
 */
async function asleepTabSavesOver(newer: JanttData, base: JanttData = B, copy: JanttData = dayOldEdit()) {
  seedRoom(base);
  await openTab(storeAsleepTab(base, copy));
  // X's first snapshot is its base: nothing to merge; its save is queued (1.2 s debounce).
  fake.setAt(`rooms/${ROOM_ID}/data`, newer);
  await wait(1500);
}

/** The room after a teammate whose clock runs `min` minutes fast renamed t1 (now, in real time). */
const fastEdit = (min: number) => teammate(B, "t1", { label: "Fast edit" }, min);
/** Device D (this build, correct clock) renames t1 after the fast teammate: stamped just after the fast stamp. */
const editOnTopOfFast = (fast: JanttData = fastEdit(120)) =>
  stampLocalChanges(fast, editTask(fast, "t1", { label: "D, today" }), {
    peerId: "peer-d",
    nowIso: new Date().toISOString(),
    syncStatusProgress: true
  });

describe("server-side merge: day-old pending edits against newer values", { timeout: 30000 }, () => {
  it("A1 teammate 2 h fast: the day-old edit is refused, the newer value stays, X is asked", async () => {
    await asleepTabSavesOver(fastEdit(120));
    expect(roomLabels().t1, state()).toBe("Fast edit");
    expect(tab.sync.staleCopyPrompt?.reason, state()).toBe("older-copy");
    expect(roomRevision(), state()).toBe(ROOM_REVISION);
  });

  it("A1c control, teammate 30 min fast (inside the merges' cap): the merge keeps the newer value, X is told", async () => {
    await asleepTabSavesOver(fastEdit(30));
    expect(roomLabels().t1, state()).toBe("Fast edit");
    expect(tab.sync.staleCopyPrompt, state()).toBeNull();
    expect(snapshots.length + toasts.length, state()).toBeGreaterThan(0);
  });

  it("A2 an edit made in this app on top of a 2 h fast stamp (stamped prior+1 ms) stays", async () => {
    // One fast value for both: built twice, a clock tick between the two would move its stamp.
    const fast = fastEdit(120);
    const dEdit = editOnTopOfFast(fast);
    const dStamp = dEdit.tasks[0].fieldTimestamps?.label;
    expect(instant(dStamp)).toBe(instant(fast.tasks[0].fieldTimestamps?.label) + 1);
    await asleepTabSavesOver(dEdit);
    expect(roomLabels().t1, state({ dStamp })).toBe("D, today");
    expect(tab.sync.staleCopyPrompt?.reason, state()).toBe("older-copy");
    expect(roomRevision(), state()).toBe(ROOM_REVISION);
  });

  it("A2c control: the same edit stamped with D's own clock stays (the merge takes it)", async () => {
    const fast = fastEdit(120);
    const dEdit = editTask(fast, "t1", {
      label: "D, today",
      fieldTimestamps: { label: `${new Date().toISOString()}#peer-d` },
      updatedAt: new Date().toISOString(),
      updatedBy: "peer-d"
    });
    await asleepTabSavesOver(dEdit);
    expect(roomLabels().t1, state()).toBe("D, today");
    expect(tab.sync.staleCopyPrompt, state()).toBeNull();
  });

  it("A2b X's listener delivers D's edit first (client-side merge): D's edit stays, X is asked", async () => {
    seedRoom(editOnTopOfFast());
    await openTab(storeAsleepTab(B, dayOldEdit()));
    await wait(1500);
    expect(roomLabels().t1, state()).toBe("D, today");
    expect(tab.sync.staleCopyPrompt?.reason, state()).toBe("older-copy");
  });

  it("A3 correct clocks: a day-old edit of t1 does not bring back t1, deleted today", async () => {
    const deleted = stampLocalChanges(B, deleteTasks(B, ["t1"], ahead(-5, "peer-d")), {
      peerId: "peer-d",
      nowIso: minutesAgoIso(5),
      syncStatusProgress: true
    });
    await asleepTabSavesOver(deleted);
    expect(liveIds(), state()).not.toContain("t1");
    expect(tombstoneIds(), state()).toContain("t1");
    expect(tab.sync.staleCopyPrompt?.reason, state()).toBe("older-copy");
    expect(roomRevision(), state()).toBe(ROOM_REVISION);
  });
});

describe("server-side merge: real edits still save", { timeout: 30000 }, () => {
  it("a day-old edit merges with a 2 h fast teammate's change of another field and another task", async () => {
    await asleepTabSavesOver(teammate(teammate(B, "t1", { end: "2026-12-09" }, 120), "t2", { label: "Fast t2" }, 120));
    expect(roomLabels(), state()).toEqual({ t1: "X, yesterday", t2: "Fast t2", t3: "Task t3" });
    expect(roomTask("t1")?.end, state()).toBe("2026-12-09");
    expect(tab.sync.staleCopyPrompt, state()).toBeNull();
    expect(roomRevision(), state()).toBe(ROOM_REVISION + 1);
  });

  it("a pending deletion merges with a teammate's edit made today", async () => {
    const deletion = editedByX(B, deleteTasks(B, ["t2"], `${minutesAgoIso(DAY)}#peer-x`));
    await asleepTabSavesOver(teammate(B, "t1", { end: "2026-12-09" }, -5, "peer-b"), B, deletion);
    expect(liveIds(), state()).toEqual(["t1", "t3"]);
    expect(tombstoneIds(), state()).toEqual(["t2"]);
    expect(roomTask("t1")?.end, state()).toBe("2026-12-09");
    expect(tab.sync.staleCopyPrompt, state()).toBeNull();
  });

  it("a pending undo of a deletion merges with a teammate's edit made today", async () => {
    const withT3Deleted = { ...planOf(B.tasks[0], task("t2")), meta: { title: "Board", tombstones: { t3: { deletedAt: TWO_DAYS_AGO, entityType: "task" } } } } as JanttData;
    const undone = editedByX(withT3Deleted, { ...withT3Deleted, tasks: [...withT3Deleted.tasks, task("t3")], meta: { title: "Board" } } as JanttData);
    await asleepTabSavesOver(teammate(withT3Deleted, "t1", { end: "2026-12-09" }, -5, "peer-b"), withT3Deleted, undone);
    expect(liveIds(), state()).toEqual(["t1", "t2", "t3"]);
    expect(tombstoneIds(), state()).toEqual([]);
    expect(tab.sync.staleCopyPrompt, state()).toBeNull();
  });

  it("a pending Version History restore merges with a teammate's edit of another task", async () => {
    const older = planOf(task("t1", { label: "Older label", fieldTimestamps: { label: ahead(-5 * DAY, "peer-a") } }), task("t2"), task("t3"));
    const restore = editedByX(B, prepareVersionRestore(B, older, `${minutesAgoIso(DAY)}#peer-x`));
    await asleepTabSavesOver(teammate(B, "t2", { label: "Teammate t2" }, -5, "peer-b"), B, restore);
    expect(roomLabels(), state()).toEqual({ t1: "Older label", t2: "Teammate t2", t3: "Task t3" });
    expect(tab.sync.staleCopyPrompt, state()).toBeNull();
  });
});

// ─── Deletion records are not content: an older copy's save must keep the room's ────────────────

describe("deletion records", { timeout: 30000 }, () => {
  const deletedAnHourAgo = () =>
    ({ ...planOf(task("t1", { label: "Current label" }), task("t2")), meta: { title: "Board", tombstones: { t3: { deletedAt: ahead(-60, "peer-b"), entityType: "task" } } } }) as JanttData;
  /** Another tab's copy from when t3 was still live, last edited yesterday. */
  const copyWithT3 = () => planOf(task("t1", { label: "Current label" }), task("t2"), task("t3", { fieldTimestamps: { label: ahead(-DAY, "peer-c") } }));

  it("F1 an older copy from before t3 existed keeps t3's tombstone on the next save; a second older copy does not bring t3 back", async () => {
    const room = deletedAnHourAgo();
    seedRoom(room);
    await openTab(roomProject(room));
    await wait(1400);
    // Another tab's copy from before t3 was created: same content as the room (tombstones are not content).
    await act(async () => tab.editor.setParsedData(planOf(task("t1", { label: "Current label" }), task("t2"))));
    await wait(1400);
    // A real edit, saved, then undone (saved too).
    await commit((plan) => editTask(plan, "t1", { label: "Edited" }));
    await wait(1400);
    const tombAfterEdit = tombstoneIds();
    const labelAfterEdit = roomLabels().t1;
    await act(async () => tab.history.undo());
    await wait(1400);
    const labelAfterUndo = roomLabels().t1;
    await act(async () => tab.editor.setParsedData(copyWithT3()));
    await wait(1500);
    const seen = state({ tombAfterEdit, labelAfterEdit, labelAfterUndo, live: liveIds() });
    expect(labelAfterEdit, seen).toBe("Edited");
    expect(tombAfterEdit, seen).toEqual(["t3"]);
    expect(labelAfterUndo, seen).toBe("Current label");
    expect(liveIds(), seen).not.toContain("t3");
    expect(tombstoneIds(), seen).toEqual(["t3"]);
    expect(tab.sync.staleCopyPrompt?.reason, seen).toBe("older-copy");
  });

  it("F1c control: without the first older copy, the same day-old copy with t3 live does not bring t3 back", async () => {
    const room = deletedAnHourAgo();
    seedRoom(room);
    await openTab(roomProject(room));
    await wait(1400);
    await commit((plan) => editTask(plan, "t1", { label: "Edited" }));
    await wait(1400);
    const tombAfterEdit = tombstoneIds();
    await act(async () => tab.history.undo());
    await wait(1400);
    await act(async () => tab.editor.setParsedData(copyWithT3()));
    await wait(1500);
    const seen = state({ tombAfterEdit, live: liveIds() });
    expect(tombAfterEdit, seen).toEqual(["t3"]);
    expect(liveIds(), seen).not.toContain("t3");
    expect(tombstoneIds(), seen).toEqual(["t3"]);
    expect(tab.sync.staleCopyPrompt?.reason, seen).toBe("older-copy");
  });
});
