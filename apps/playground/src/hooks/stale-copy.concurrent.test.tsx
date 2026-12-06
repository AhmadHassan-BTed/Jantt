// @vitest-environment jsdom
/**
 * Merges with newer cloud data and concurrent edits (review r2 of a6-stalecopy-1205, probes G, H,
 * I, J, K, C2, D1r): a merge never puts an older value, a deleted task or note, or an unordered
 * plan setting over the cloud's without telling, and genuine concurrent edits (other fields, tags
 * both sides add, a link and a deletion) save without a prompt.
 * Tab harness wired like App: editor, plan list (with this tab's room state), autosave, undo, room sync.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { calculatePlanHash, resolveSchedule, type JanttData, type Task } from "@jantt/core";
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
import { deleteTasks, loadSavedProjects, saveCustomProjects } from "../utils";
import { loadRoomBase, saveRoomBase, ROOM_BASE_FORMAT } from "../room-storage";
import { commandBus } from "../services/bus";
import { STORAGE_KEYS } from "../constants";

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

const CURRENT = planOf(task("t1", { label: "Current label" }), task("t2"), task("t3"));

function seedRoom(data: JanttData) {
  fake.seed(".info/connected", true);
  fake.seed(`rooms/${ROOM_ID}`, {
    meta: { roomId: ROOM_ID, title: "Board", ownerUid: "alice", ownerUsername: "alice", createdAt: NOW, updatedAt: NOW, revision: 7, contentHash: "x" },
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
    revision: 7,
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
const roomLabels = () => Object.fromEntries((roomData().tasks || []).map((t) => [t.id, t.label]));
const liveIds = () => (roomData().tasks || []).filter((t) => !t._deleted).map((t) => t.id);
const categoryKeys = (plan: JanttData | null | undefined) => Object.keys(plan?.categories || {}).sort();
const state = (extra: Record<string, unknown> = {}) => ({
  prompt: tab?.sync.staleCopyPrompt?.reason ?? null,
  status: tab?.sync.syncStatus,
  snapshots: [...snapshots],
  toasts: [...toasts],
  ...extra
});

/** A composite stamp `min` minutes from now (past the merges' 1 h skew cap when over 60). */
const ahead = (min: number, who: string) => `${new Date(Date.now() + min * 60 * 1000).toISOString()}#${who}`;

beforeEach(() => {
  fake.reset();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  toasts.length = 0;
  snapshots.length = 0;
  seedRoom(CURRENT);
});

afterEach(async () => {
  await closeTab();
});

// ─── Fixtures ────────────────────────────────────────────────────────────────────────────────────

/**
 * The room state an asleep tab (X) last synced, two days ago, and X's edit of t1 made yesterday
 * and never saved (laptop closed, offline). X's copy and its merge base (this build's format) are
 * stored on the device, as pagehide leaves them.
 */
const TWO_DAYS_AGO = ahead(-48 * 60, "peer-a");
const B = planOf(task("t1", { label: "Base", fieldTimestamps: { label: TWO_DAYS_AGO } }), task("t2"), task("t3"));
function storeAsleepTabCopy(): SavedProject {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const copy = stampLocalChanges(B, editTask(B, "t1", { label: "X, yesterday" }), { peerId: "peer-x", nowIso: yesterday, syncStatusProgress: false });
  saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(B), revision: 7, data: B, format: ROOM_BASE_FORMAT, own: {} });
  return roomProject(copy, B);
}
/** The room after a teammate whose clock runs `min` minutes fast renamed t1 (now, in real time). */
const fastEdit = (min: number) =>
  editTask(B, "t1", { label: "Fast edit", fieldTimestamps: { label: ahead(min, "peer-fast") }, updatedAt: ahead(min, "").split("#")[0], updatedBy: "peer-fast" });

/**
 * X wakes up and reconnects: its pending save reaches the server before its listener delivered the
 * room's newer state (the room's transaction merges it server-side). `newer` lands in the room
 * meanwhile, without notifying X (fake.setAt does not notify listeners).
 */
async function asleepTabSavesOver(newer: JanttData) {
  seedRoom(B);
  await openTab(storeAsleepTabCopy());
  // X's first snapshot is B (its base): nothing to merge; its save is queued (1.2 s debounce).
  fake.setAt(`rooms/${ROOM_ID}/data`, newer);
  await wait(1500);
}

const iso = (min: number) => new Date(Date.now() + min * 60 * 1000).toISOString();
/** Just after this moment (a stamp later than an edit made a moment ago). */
const justAfter = (who: string) => `${new Date(Date.now() + 100).toISOString()}#${who}`;
const ROOM_DATA = `rooms/${ROOM_ID}/data`;
/** A teammate's save that the open tab's listener receives. */
async function teammateSaves(data: JanttData) {
  await act(async () => {
    await fake.sdk.set({ path: ROOM_DATA }, data);
  });
}
const listOf = (value: unknown): unknown[] | unknown =>
  Array.isArray(value) ? [...value].sort() : value && typeof value === "object" ? Object.values(value as object).sort() : value;
const roomTask = (id: string) => (roomData().tasks || []).find((t) => t.id === id) as Record<string, unknown> | undefined;
const noteIds = (plan: JanttData | null | undefined) =>
  ((plan?.notes || []) as Array<{ id: string; _deleted?: boolean }>).filter((n) => !n._deleted).map((n) => n.id);

/** Chooses "Keep my changes" while the prompt is open (at most 3 times): how many times it took. */
async function keepMine(): Promise<number> {
  let clicks = 0;
  while (tab.sync.staleCopyPrompt && clicks < 3) {
    clicks++;
    await act(async () => tab.sync.resolveStaleCopy("mine"));
    await wait(1600);
  }
  return clicks;
}

// The older categories case of round 1 (B probes).
const OPS = { label: "Ops", color: "#123456" };
const CLOUD_CATS = { ...CURRENT, categories: { dev: { label: "Dev", color: "#22c55e" }, cm: { label: "Coldimail", color: "#000000" } } } as JanttData;
const OLD_CATS = CURRENT;
const addOps = (plan: JanttData) => ({ ...plan, categories: { ...plan.categories, ops: OPS } }) as JanttData;
const silentlyLostCm = () => !categoryKeys(roomData()).includes("cm") && snapshots.length === 0 && tab.sync.staleCopyPrompt === null;


/** The editor's Reset as App wires it (handleResetEditor): a room reloads its cloud copy. */
async function resetLikeApp() {
  await act(async () => {
    if (tab.sync.activeRoomId) await tab.sync.resetActiveRoomToServer();
    else tab.project.handleResetActiveProject();
  });
}

/** What this device is told when a merge replaced some of its edits (see announceLostEdits). */
const REPLACED_SNAPSHOT = "Your version before a merge replaced some of your edits";
const told = () => snapshots.includes(REPLACED_SNAPSHOT) && toasts.some((t) => /replaced by newer ones/.test(t));

/** A teammate's edit of t1 through the API: value and updatedAt change, field stamps stay (plans.ts PATCH). */
const apiEdit = () => editTask(B, "t1", { label: "API edit", updatedAt: iso(-10), updatedBy: "@bot" });

const titleHash = (title: string) => calculatePlanHash({ tasks: [], meta: { title } } as unknown as JanttData);
/** X's unsaved rename of the board (and its last commit at `clockAt`), stored with its base as pagehide leaves it. */
function storeAsleepRename(clockAt: string, base: JanttData = B, edit: (plan: JanttData) => JanttData = (p) => p): SavedProject {
  const edited = edit(base);
  const copy = {
    ...edited,
    meta: { ...(edited.meta || {}), title: "X title", updatedAt: clockAt, sync: { updatedAt: clockAt, clientId: "peer-x", revision: 8 } }
  } as JanttData;
  saveRoomBase(PROJECT_ID, {
    hash: calculatePlanHash(base),
    revision: 7,
    data: base,
    format: ROOM_BASE_FORMAT,
    own: { "meta.title": titleHash("X title") }
  });
  return roomProject(copy, base);
}
/** The room after a teammate renamed the board, saved at `at` by the teammate's clock. */
const teammateRename = (at: string) =>
  ({ ...B, meta: { ...B.meta, title: "Team title", updatedAt: at, sync: { updatedAt: at, clientId: "peer-t", revision: 8 } } }) as JanttData;

async function asleepRenameSavesOver(project: SavedProject, newer: JanttData) {
  seedRoom(B);
  await openTab(project);
  fake.setAt(ROOM_DATA, newer);
  await wait(1500);
}

/** X renamed the board yesterday and edited t2 five minutes ago, offline. */
const renamedThenEdited = () => {
  const fiveMinAgo = iso(-5);
  return storeAsleepRename(fiveMinAgo, B, (plan) =>
    stampLocalChanges(plan, editTask(plan, "t2", { label: "X today" }), { peerId: "peer-x", nowIso: fiveMinAgo, syncStatusProgress: false })
  );
};

/**
 * X's day-old pending edit of note n1 (stored with its base, the notes listed as X's own), and the
 * room with n1 deleted an hour ago. `form` "stamps" stamps the note's text as the probe did;
 * "notes-view" dates the note and its deletion as NotesView does (updatedAt, a plain ISO deletedAt).
 */
function dayOldNoteEditVsDeletion(form: "stamps" | "notes-view") {
  const note = (content: string, at: string) =>
    form === "stamps"
      ? { id: "n1", title: "Note 1", content, fieldTimestamps: { content: at } }
      : { id: "n1", title: "Note 1", content, updatedAt: at.split("#")[0] };
  const base = { ...B, notes: [note("Base note", TWO_DAYS_AGO)] } as unknown as JanttData;
  const yesterday = iso(-24 * 60);
  const copy = {
    ...base,
    notes: [note("X, yesterday", `${yesterday}#peer-x`)],
    meta: { ...base.meta, updatedAt: yesterday, sync: { updatedAt: yesterday, clientId: "peer-x", revision: 8 } }
  } as unknown as JanttData;
  saveRoomBase(PROJECT_ID, {
    hash: calculatePlanHash(base),
    revision: 7,
    data: base,
    format: ROOM_BASE_FORMAT,
    own: { notes: calculatePlanHash({ tasks: [], notes: copy.notes } as unknown as JanttData) }
  });
  const deletedAt = form === "stamps" ? `${iso(-60)}#peer-d` : iso(-60);
  const deletedHourAgo = { ...base, notes: [], meta: { ...base.meta, tombstones: { n1: { deletedAt, entityType: "note" } } } } as unknown as JanttData;
  return { base, project: roomProject(copy, base), deletedHourAgo };
}

/**
 * X's pending edit of note n1 (`patch`, the note last edited at `copyAt`), stored with its base and
 * the notes listed as X's own. Notes made in the app carry `updatedAt`, no field stamps (NotesView).
 */
function pendingNoteEdit(patch: Record<string, unknown>, copyAt: string) {
  const base = { ...B, notes: [{ id: "n1", title: "Note 1", content: "Base text", updatedAt: iso(-48 * 60) }] } as unknown as JanttData;
  const notes = [{ ...(base.notes as unknown as Array<Record<string, unknown>>)[0], ...patch, updatedAt: copyAt }];
  const copy = {
    ...base,
    notes,
    meta: { ...base.meta, updatedAt: copyAt, sync: { updatedAt: copyAt, clientId: "peer-x", revision: 8 } }
  } as unknown as JanttData;
  saveRoomBase(PROJECT_ID, {
    hash: calculatePlanHash(base),
    revision: 7,
    data: base,
    format: ROOM_BASE_FORMAT,
    own: { notes: calculatePlanHash({ tasks: [], notes } as unknown as JanttData) }
  });
  return { base, project: roomProject(copy, base) };
}
/** The room after a teammate retitled note n1 at `at` (by the teammate's clock). */
const teammateNoteTitle = (base: JanttData, at: string) =>
  ({ ...base, notes: [{ ...(base.notes as unknown as Array<Record<string, unknown>>)[0], title: "Team title", updatedAt: at }] }) as unknown as JanttData;
const noteOf = (plan: JanttData, id: string) => (plan.notes as unknown as Array<Record<string, unknown>>).find((n) => n.id === id);

describe("newer cloud data a merge must not replace silently", { timeout: 30000 }, () => {
  it("N1 correct clocks: X retitled note n1 yesterday and edited its text 5 min ago; a teammate retitled it 10 min ago", async () => {
    const { base, project } = pendingNoteEdit({ title: "X title", content: "X text" }, iso(-5));
    seedRoom(base);
    await openTab(project);
    fake.setAt(ROOM_DATA, teammateNoteTitle(base, iso(-10)));
    await wait(1500);
    const n1 = noteOf(roomData(), "n1");
    const s = JSON.stringify(state({ n1 }));
    expect(n1?.title, s).toBe("Team title");
    expect(n1?.content, s).toBe("X text");
    expect(told(), s).toBe(true);
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("N2 a teammate 2 h fast retitled note n1 today vs X's day-old pending retitle (client-side merge)", async () => {
    const { base, project } = pendingNoteEdit({ title: "X title" }, iso(-24 * 60));
    seedRoom(teammateNoteTitle(base, iso(120)));
    await openTab(project);
    await wait(1500);
    const n1 = noteOf(roomData(), "n1");
    const s = JSON.stringify(state({ n1 }));
    expect(n1?.title, s).toBe("Team title");
    expect(told(), s).toBe(true);
  });

  it("G1 a teammate's edit made through the API today vs X's day-old pending edit (server-side merge): kept, X is asked", async () => {
    await asleepTabSavesOver(apiEdit());
    const s = JSON.stringify(state({ room: roomLabels() }));
    expect(roomLabels().t1, s).toBe("API edit");
    expect(tab.sync.staleCopyPrompt?.reason, s).toBe("older-copy");
  });

  it("G1b the same, X's listener delivers the API edit first (client-side merge)", async () => {
    seedRoom(apiEdit());
    await openTab(storeAsleepTabCopy());
    await wait(1500);
    const s = JSON.stringify(state({ room: roomLabels() }));
    expect(roomLabels().t1, s).toBe("API edit");
    expect(tab.sync.staleCopyPrompt?.reason, s).toBe("older-copy");
  });

  it("J1b Keep my changes after the prompt for the API edit (G1) saves at the first click", async () => {
    await asleepTabSavesOver(apiEdit());
    const keeps = await keepMine();
    const s = JSON.stringify(state({ keeps, room: roomLabels() }));
    expect(roomLabels().t1, s).toBe("X, yesterday");
    expect(keeps, s).toBe(1);
  });

  it("G1 must save: X's edit made now merges over an API edit made 10 min ago, without a prompt", async () => {
    seedRoom(B);
    await openTab(roomProject(B));
    await wait(1400);
    fake.setAt(ROOM_DATA, apiEdit());
    await commit((plan) => editTask(plan, "t1", { label: "Mine, now" }));
    await wait(1500);
    const s = JSON.stringify(state({ room: roomLabels() }));
    expect(roomLabels().t1, s).toBe("Mine, now");
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("G2 a teammate 2 h fast renamed the board today vs X's day-old pending rename (server-side merge): kept, X is told", async () => {
    await asleepRenameSavesOver(storeAsleepRename(iso(-24 * 60)), teammateRename(iso(120)));
    const s = JSON.stringify(state({ title: roomData().meta?.title }));
    expect(roomData().meta?.title, s).toBe("Team title");
    expect(told(), s).toBe(true);
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("G2c control: the teammate 30 min fast: the newer title stays", async () => {
    await asleepRenameSavesOver(storeAsleepRename(iso(-24 * 60)), teammateRename(iso(30)));
    expect(roomData().meta?.title, JSON.stringify(state({ title: roomData().meta?.title }))).toBe("Team title");
  });

  it("G2b correct clocks: X renamed yesterday and edited a task 5 min ago (offline); the teammate renamed 10 min ago", async () => {
    await asleepRenameSavesOver(renamedThenEdited(), teammateRename(iso(-10)));
    const s = JSON.stringify(state({ title: roomData().meta?.title, room: roomLabels() }));
    expect(roomData().meta?.title, s).toBe("Team title");
    expect(roomLabels().t2, s).toBe("X today");
    expect(told(), s).toBe(true);
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("G2b client-side merge: the cloud's title stays, X is told and can put its title back", async () => {
    seedRoom(teammateRename(iso(-10)));
    await openTab(renamedThenEdited());
    await wait(1500);
    const s = JSON.stringify(state({ title: roomData().meta?.title, room: roomLabels(), editor: tab.editor.parsedData?.meta?.title }));
    expect(roomData().meta?.title, s).toBe("Team title");
    expect(roomLabels().t2, s).toBe("X today");
    expect(tab.editor.parsedData?.meta?.title, s).toBe("Team title");
    expect(told(), s).toBe(true);
    expect(tab.sync.syncConflicts.map((c) => c.field), s).toEqual(["title"]);

    await act(async () => {
      tab.sync.restoreSyncConflicts();
    });
    await wait(1500);
    expect(roomData().meta?.title, JSON.stringify(state({ title: roomData().meta?.title }))).toBe("X title");
  });

  it("G3 correct clocks: X's day-old pending edit of note n1 does not bring back n1, deleted in the room an hour ago", async () => {
    const { base, project, deletedHourAgo } = dayOldNoteEditVsDeletion("stamps");
    seedRoom(base);
    await openTab(project);
    fake.setAt(ROOM_DATA, deletedHourAgo);
    await wait(1500);
    const s = JSON.stringify(state({ notes: noteIds(roomData()), tomb: roomData().meta?.tombstones }));
    expect(noteIds(roomData()), s).not.toContain("n1");
    expect(tab.sync.staleCopyPrompt?.reason, s).toBe("older-copy");
  });

  it("G3 dated as NotesView dates notes (updatedAt), client-side merge", async () => {
    const { project, deletedHourAgo } = dayOldNoteEditVsDeletion("notes-view");
    seedRoom(deletedHourAgo);
    await openTab(project);
    await wait(1500);
    const s = JSON.stringify(state({ notes: noteIds(roomData()), tomb: roomData().meta?.tombstones }));
    expect(noteIds(roomData()), s).not.toContain("n1");
    expect(tab.sync.staleCopyPrompt?.reason, s).toBe("older-copy");
  });

  it("G3 must save: undo of X's own note deletion while a teammate's edit is not yet received (server-side merge)", async () => {
    const withNote = { ...CURRENT, notes: [{ id: "n1", title: "Note 1", content: "Text", updatedAt: iso(-60) }] } as unknown as JanttData;
    seedRoom(withNote);
    await openTab(roomProject(withNote));
    await wait(1400);
    await commit((plan) => ({
      ...plan,
      meta: { ...plan.meta, tombstones: { ...(plan.meta?.tombstones || {}), n1: { deletedAt: new Date().toISOString(), entityType: "note" } } },
      notes: (plan.notes || []).filter((n) => n.id !== "n1")
    }) as JanttData);
    await wait(1400);
    expect(noteIds(roomData())).toEqual([]);
    fake.setAt(ROOM_DATA, editTask(roomData(), "t1", { label: "Teammate", fieldTimestamps: { label: justAfter("peer-b") }, updatedAt: iso(0), updatedBy: "peer-b" }));
    await act(async () => tab.history.undo());
    await wait(1500);
    const s = JSON.stringify(state({ notes: noteIds(roomData()), room: roomLabels() }));
    expect(noteIds(roomData()), s).toEqual(["n1"]);
    expect(roomLabels().t1, s).toBe("Teammate");
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("I1 Reset after another tab stored its older copy of the room in the plan list: the cloud's categories stay", async () => {
    // Review probe I1, with Reset wired as App wires it (the probe called the local-plan reset directly).
    seedRoom(CLOUD_CATS);
    await openTab(roomProject(CLOUD_CATS));
    await wait(1400);
    saveCustomProjects([{ ...roomProject(OLD_CATS), revision: 6 }]);
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.CUSTOM_PROJECTS })));
    await resetLikeApp();
    await wait(1500);
    const s = JSON.stringify(state({ room: categoryKeys(roomData()), editor: categoryKeys(tab.editor.parsedData) }));
    expect(silentlyLostCm(), s).toBe(false);
    expect(categoryKeys(roomData()), s).toEqual(["cm", "dev"]);
    expect(categoryKeys(tab.editor.parsedData), s).toEqual(["cm", "dev"]);
  });
});

// ─── Edits made through the cloud API, as it records them (apps/cloud-api plans.ts recordApiChanges):
// each field it changes is stamped "<when>#@bot", updatedAt/updatedBy set, a removed note gets a
// deletion record. The cases the guard cannot date from data written without those stamps.

/** `plan` with task `id` changed by `patch` through the API at `at` (an ISO time). */
function apiChanged(plan: JanttData, id: string, patch: Record<string, unknown>, at: string): JanttData {
  return {
    ...plan,
    tasks: plan.tasks.map((t) => {
      if (t.id !== id) return t;
      const fieldTimestamps = { ...(t.fieldTimestamps || {}) } as Record<string, string>;
      for (const key of Object.keys(patch)) fieldTimestamps[key] = `${at}#@bot`;
      return { ...t, ...patch, fieldTimestamps, updatedAt: at, updatedBy: "@bot" } as Task;
    })
  } as JanttData;
}
/** X's copy with `change` made at `at` on top of `base`, never saved, stored with its base (as pagehide leaves it). */
function storeAsleepCopyOf(base: JanttData, change: (plan: JanttData) => JanttData, at: string, own: Record<string, string> = {}): SavedProject {
  const copy = stampLocalChanges(base, change(base), { peerId: "peer-x", nowIso: at, syncStatusProgress: false });
  saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(base), revision: 7, data: base, format: ROOM_BASE_FORMAT, own });
  return roomProject(copy, base);
}
/** X's pending save reaches the room after `newer` landed there, before its listener delivered it. */
async function savesOverServerSide(base: JanttData, project: SavedProject, newer: JanttData) {
  seedRoom(base);
  await openTab(project);
  fake.setAt(ROOM_DATA, newer);
  await wait(1500);
}
/** X's listener delivers `newer` before X's pending save (client-side merge). */
async function savesOverClientSide(project: SavedProject, newer: JanttData) {
  seedRoom(newer);
  await openTab(project);
  await wait(1500);
}
/** A teammate set t1's label in the app 36 h ago (after X's base), then a bot set it through the API 10 min ago. */
const teamThenApi = () =>
  apiChanged(
    editTask(B, "t1", { label: "Team, 36 h ago", fieldTimestamps: { label: `${iso(-36 * 60)}#peer-t` }, updatedAt: iso(-36 * 60), updatedBy: "peer-t" }),
    "t1",
    { label: "API edit" },
    iso(-10)
  );
const xYesterday = () => storeAsleepCopyOf(B, (p) => editTask(p, "t1", { label: "X, yesterday" }), iso(-24 * 60));
const CASCADE_BASE = (() => {
  const plan = planOf(
    task("t1", { fieldTimestamps: { start: TWO_DAYS_AGO, end: TWO_DAYS_AGO } }),
    task("t2", { dependsOn: "t1", start: "2026-12-08", end: "2026-12-11", fieldTimestamps: { start: TWO_DAYS_AGO, end: TWO_DAYS_AGO } }),
    task("t3")
  );
  return { ...plan, tasks: resolveSchedule(plan.tasks as Task[]) } as JanttData;
})();
/** A bot's PATCH of t1's end 10 min ago; the API's schedule cascade moved t2, and stamped what it moved. */
const apiMovesT1 = (): JanttData => {
  const at = iso(-10);
  const moved = apiChanged(CASCADE_BASE, "t1", { end: "2026-12-15" }, at);
  const resolved = resolveSchedule(moved.tasks as Task[], { defaultGapDays: 2 });
  const before = new Map(moved.tasks.map((t) => [t.id, t]));
  let plan = { ...moved, tasks: resolved } as JanttData;
  for (const t of resolved) {
    const prior = before.get(t.id)!;
    const patch = Object.fromEntries((["start", "end"] as const).filter((k) => t[k] !== prior[k]).map((k) => [k, t[k]]));
    if (t.id !== "t1" && Object.keys(patch).length > 0) plan = apiChanged(plan, t.id, patch, at);
  }
  return plan;
};
const xMovesT2Yesterday = () => storeAsleepCopyOf(CASCADE_BASE, (p) => editTask(p, "t2", { start: "2026-12-09", end: "2026-12-12" }), iso(-24 * 60));
/** The bot set t1's label through the API 30 min ago; a teammate set t1's status in the app 2 min ago. */
const apiThenTeamStatus = () => {
  const api = apiChanged(B, "t1", { label: "API edit" }, iso(-30));
  const t1 = api.tasks.find((t) => t.id === "t1")!;
  return editTask(api, "t1", { status: "in-progress", fieldTimestamps: { ...t1.fieldTimestamps, status: `${iso(-2)}#peer-t` }, updatedAt: iso(-2), updatedBy: "peer-t" });
};
const xFiveMinAgo = () => storeAsleepCopyOf(B, (p) => editTask(p, "t1", { label: "X, 5 min ago" }), iso(-5));

describe("edits made through the cloud API, as it records them", { timeout: 30000 }, () => {
  it("A1 a bot's API edit today of a label a teammate stamped 36 h ago vs X's day-old pending edit (server-side merge): kept, X is told", async () => {
    await savesOverServerSide(B, xYesterday(), teamThenApi());
    const s = JSON.stringify(state({ room: roomLabels() }));
    expect(roomLabels().t1, s).toBe("API edit");
    expect(told(), s).toBe(true);
  });

  it("A1b the same, client-side merge", async () => {
    await savesOverClientSide(xYesterday(), teamThenApi());
    const s = JSON.stringify(state({ room: roomLabels() }));
    expect(roomLabels().t1, s).toBe("API edit");
    expect(told(), s).toBe(true);
  });

  it("A2 the API's cascade moved t2 today; X's day-old pending move of t2 (server-side merge): the cascade's dates stay, X is told", async () => {
    const room = apiMovesT1();
    const cascaded = room.tasks.find((t) => t.id === "t2")!;
    expect(cascaded.start).not.toBe(CASCADE_BASE.tasks.find((t) => t.id === "t2")!.start);
    await savesOverServerSide(CASCADE_BASE, xMovesT2Yesterday(), room);
    const t2 = roomTask("t2");
    const s = JSON.stringify(state({ t2: [t2?.start, t2?.end], cascaded: [cascaded.start, cascaded.end] }));
    expect([t2?.start, t2?.end], s).toEqual([cascaded.start, cascaded.end]);
    expect(told(), s).toBe(true);
  });

  it("A2b the same, client-side merge", async () => {
    const room = apiMovesT1();
    const cascaded = room.tasks.find((t) => t.id === "t2")!;
    await savesOverClientSide(xMovesT2Yesterday(), room);
    const t2 = roomTask("t2");
    const s = JSON.stringify(state({ t2: [t2?.start, t2?.end], cascaded: [cascaded.start, cascaded.end] }));
    expect([t2?.start, t2?.end], s).toEqual([cascaded.start, cascaded.end]);
    expect(told(), s).toBe(true);
  });

  it("A3 a bot removed note n1 through the API today; X's day-old pending edit of n1 does not bring it back (client-side merge)", async () => {
    const { base, project } = pendingNoteEdit({ content: "X, yesterday" }, iso(-24 * 60));
    const removed = { ...base, notes: [], meta: { ...base.meta, tombstones: { n1: { deletedAt: iso(-10), entityType: "note" } } } } as unknown as JanttData;
    await savesOverClientSide(project, removed);
    const s = JSON.stringify(state({ notes: noteIds(roomData()) }));
    expect(noteIds(roomData()), s).not.toContain("n1");
    expect(tab.sync.staleCopyPrompt?.reason, s).toBe("older-copy");
  });

  it("B1 X's label 5 min ago over the API's label 30 min ago, with a teammate's later status edit of t1 (server-side merge): saves, no prompt", async () => {
    await savesOverServerSide(B, xFiveMinAgo(), apiThenTeamStatus());
    const s = JSON.stringify(state({ t1: [roomTask("t1")?.label, roomTask("t1")?.status] }));
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
    expect([roomTask("t1")?.label, roomTask("t1")?.status], s).toEqual(["X, 5 min ago", "in-progress"]);
  });

  it("B1b the same, client-side merge", async () => {
    await savesOverClientSide(xFiveMinAgo(), apiThenTeamStatus());
    const s = JSON.stringify(state({ t1: [roomTask("t1")?.label, roomTask("t1")?.status] }));
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
    expect([roomTask("t1")?.label, roomTask("t1")?.status], s).toEqual(["X, 5 min ago", "in-progress"]);
  });
});

const TAGGED = planOf(task("t1", { tags: ["a"] }), task("t2"), task("t3"));

describe("concurrent edits save without a prompt", { timeout: 30000 }, () => {
  it("H1 tags: X adds 'x'; a teammate's 'y' (stamped just after) reaches X before X's save (client-side merge)", async () => {
    seedRoom(TAGGED);
    await openTab(roomProject(TAGGED));
    await wait(1400);
    await commit((plan) => editTask(plan, "t1", { tags: ["a", "x"] }));
    const at = justAfter("peer-b");
    await teammateSaves(editTask(TAGGED, "t1", { tags: ["a", "y"], fieldTimestamps: { tags: at }, updatedAt: at.split("#")[0], updatedBy: "peer-b" }));
    await wait(1600);
    const s = JSON.stringify(state({ tags: listOf(roomTask("t1")?.tags) }));
    const keeps = await keepMine();
    const after = JSON.stringify({ keeps, tags: listOf(roomTask("t1")?.tags), prompt: tab.sync.staleCopyPrompt?.reason ?? null });
    expect(listOf(roomTask("t1")?.tags), `${s} then ${after}`).toEqual(["a", "x", "y"]);
    expect(keeps, `${s} then ${after}`).toBe(0);
  });

  it("H1s tags: the same, X's save reaches the room first (server-side merge)", async () => {
    seedRoom(TAGGED);
    await openTab(roomProject(TAGGED));
    await wait(1400);
    fake.setAt(ROOM_DATA, editTask(TAGGED, "t1", { tags: ["a", "y"], fieldTimestamps: { tags: `${iso(-1)}#peer-b` }, updatedAt: iso(-1), updatedBy: "peer-b" }));
    await commit((plan) => editTask(plan, "t1", { tags: ["a", "x"] }));
    await wait(1500);
    const s = JSON.stringify(state({ tags: listOf(roomTask("t1")?.tags) }));
    expect(listOf(roomTask("t1")?.tags), s).toEqual(["a", "x", "y"]);
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("H2 X deletes t3; a teammate's link t1 -> t3 (stamped just after) reaches X before X's save (client-side merge)", async () => {
    await openTab(roomProject(CURRENT));
    await wait(1400);
    await commit((plan) => deleteTasks(plan, ["t3"], `${new Date().toISOString()}#peer-x`));
    const at = justAfter("peer-b");
    await teammateSaves(editTask(CURRENT, "t1", { dependsOn: "t3", fieldTimestamps: { dependsOn: at }, updatedAt: at.split("#")[0], updatedBy: "peer-b" }));
    await wait(1600);
    const s = JSON.stringify(state({ live: liveIds(), t1: roomTask("t1")?.dependsOn ?? null }));
    const keeps = await keepMine();
    const after = JSON.stringify({ keeps, live: liveIds(), prompt: tab.sync.staleCopyPrompt?.reason ?? null });
    expect(liveIds(), `${s} then ${after}`).not.toContain("t3");
    expect(keeps, `${s} then ${after}`).toBe(0);
  });

  it("H2s X deletes t3 now; a teammate linked t1 -> t3 a minute ago, not yet received (server-side merge)", async () => {
    await openTab(roomProject(CURRENT));
    await wait(1400);
    fake.setAt(ROOM_DATA, editTask(CURRENT, "t1", { dependsOn: "t3", fieldTimestamps: { dependsOn: `${iso(-1)}#peer-b` }, updatedAt: iso(-1), updatedBy: "peer-b" }));
    await commit((plan) => deleteTasks(plan, ["t3"], `${new Date().toISOString()}#peer-x`));
    await wait(1500);
    const s = JSON.stringify(state({ live: liveIds(), t1: roomTask("t1")?.dependsOn ?? null }));
    const keeps = await keepMine();
    const after = JSON.stringify({ keeps, live: liveIds(), prompt: tab.sync.staleCopyPrompt?.reason ?? null });
    expect(liveIds(), `${s} then ${after}`).not.toContain("t3");
    expect(keeps, `${s} then ${after}`).toBe(0);
  });

  it("J1 Keep my changes after the prompt for a 2 h fast teammate's value saves at the first click", async () => {
    await asleepTabSavesOver(fastEdit(120));
    const s = JSON.stringify(state({ room: roomLabels() }));
    const keeps = await keepMine();
    const after = JSON.stringify({ keeps, room: roomLabels(), prompt: tab.sync.staleCopyPrompt?.reason ?? null, toasts });
    expect(roomLabels().t1, `${s} then ${after}`).toBe("X, yesterday");
    expect(keeps, `${s} then ${after}`).toBe(1);
  });

  it("K1 X edits t1's label; the teammate's change of t1's status a minute ago is not yet received (server-side merge)", async () => {
    await openTab(roomProject(CURRENT));
    await wait(1400);
    fake.setAt(ROOM_DATA, editTask(CURRENT, "t1", { status: "in-progress", fieldTimestamps: { status: `${iso(-1)}#peer-b` }, updatedAt: iso(-1), updatedBy: "peer-b" }));
    await commit((plan) => editTask(plan, "t1", { label: "Mine" }));
    await wait(1500);
    const s = JSON.stringify(state({ t1: roomTask("t1") }));
    expect(roomTask("t1")?.label, s).toBe("Mine");
    expect(roomTask("t1")?.status, s).toBe("in-progress");
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("K4 undo of X's deletion of t2 while a teammate's edit of t1 is not yet received (server-side merge)", async () => {
    await openTab(roomProject(CURRENT));
    await wait(1400);
    await commit((plan) => deleteTasks(plan, ["t2"], `${new Date().toISOString()}#peer-x`));
    await wait(1400);
    expect(liveIds()).not.toContain("t2");
    fake.setAt(ROOM_DATA, editTask(roomData(), "t1", { label: "Teammate", fieldTimestamps: { label: justAfter("peer-b") }, updatedAt: iso(0), updatedBy: "peer-b" }));
    await act(async () => tab.history.undo());
    await wait(1500);
    const s = JSON.stringify(state({ live: liveIds(), room: roomLabels() }));
    expect(liveIds(), s).toContain("t2");
    expect(roomLabels().t1, s).toBe("Teammate");
    expect(tab.sync.staleCopyPrompt, s).toBeNull();
  });

  it("K6 a category added in the JSON editor saves", async () => {
    await openTab(roomProject(CURRENT));
    await wait(1400);
    await act(async () => tab.editor.handleEditorChange(JSON.stringify(addOps(tab.editor.parsedData!), null, 2)));
    await act(async () => {
      tab.editor.flushEditorDraft();
    });
    await wait(1500);
    const s = JSON.stringify(state({ room: categoryKeys(roomData()) }));
    expect(categoryKeys(roomData()), s).toEqual(["dev", "ops"]);
    expect(snapshots, s).toEqual([]);
  });

  it("C2 offline: category added, another plan opened, the room opened again, a second category added, then online", async () => {
    await openTab(roomProject(CURRENT));
    await wait(1400);
    await act(async () => fake.sdk.set({ path: ".info/connected" }, false));
    await commit(addOps);
    await wait(1400);
    await act(async () => tab.project.handleSelectProject("default"));
    await wait(100);
    await act(async () => tab.project.handleSelectProject(PROJECT_ID));
    await wait(100);
    await commit((plan) => ({ ...plan, categories: { ...plan.categories, qa: { label: "QA", color: "#654321" } } }) as JanttData);
    await wait(100);
    await act(async () => fake.sdk.set({ path: ".info/connected" }, true));
    await wait(1500);
    const s = JSON.stringify(state({ room: categoryKeys(roomData()), editor: categoryKeys(tab.editor.parsedData) }));
    expect(categoryKeys(roomData()), s).toEqual(["dev", "ops", "qa"]);
    expect(snapshots, s).toEqual([]);
  });

  it("D1r two tabs: tab B stores its base for the same room state (its own parts kept): tab A's offline category still saves", async () => {
    await openTab(roomProject(CURRENT));
    await wait(1400);
    await act(async () => fake.sdk.set({ path: ".info/connected" }, false));
    await commit(addOps);
    await wait(1400);
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    // Tab B, same room state, nothing of its own: this build's persistBase reads the stored entry
    // and keeps its own parts (same base hash).
    const stored = loadRoomBase(PROJECT_ID);
    const sameState = stored !== null && stored.format === ROOM_BASE_FORMAT && stored.hash === calculatePlanHash(CURRENT);
    saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(CURRENT), revision: 7, data: CURRENT, format: ROOM_BASE_FORMAT, own: { ...(sameState ? stored!.own : {}) } });
    await commit((plan) => editTask(plan, "t2", { label: "A again" }));
    await wait(100);
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    await closeTab();
    const reloaded = loadSavedProjects().find((p) => p.id === PROJECT_ID)!;
    fake.seed(".info/connected", true);
    toasts.length = 0;
    snapshots.length = 0;
    await openTab(reloaded);
    await wait(1500);
    const s = JSON.stringify(state({ storedOwn: stored?.own ?? null, room: categoryKeys(roomData()), labels: roomLabels() }));
    expect(categoryKeys(roomData()), s).toEqual(["dev", "ops"]);
    expect(roomLabels().t2, s).toBe("A again");
  });
});
