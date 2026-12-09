// @vitest-environment jsdom
/**
 * A board's custom statuses live in plan.meta.statuses, a plan part without field stamps: end to
 * end over the in-memory Realtime Database, an edit of them merges with a teammate's task edits,
 * and an older copy never overwrites newer statuses.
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
import { saveCustomProjects } from "../utils";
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

const CURRENT = planOf(task("t1", { label: "Current label" }), task("t2"), task("t3"));
const KEPT_SNAPSHOT = "Your copy before the cloud's plan settings, categories, people and notes were kept";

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
/** Version History snapshots taken by the sync engine (their reasons). */
const snapshots: string[] = [];
const noop = () => {};

/**
 * One browser tab with the room open, wired like App: editor, undo, plan list (saved with this
 * tab's room state), autosave and room sync, with plan switches flushing pending saves.
 */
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

async function openTab(initial: SavedProject = roomProject(CURRENT)) {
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

const roomData = () => fake.getAt(`rooms/${ROOM_ID}/data`) as JanttData;
const roomLabels = () => Object.fromEntries((roomData().tasks || []).map((t) => [t.id, t.label]));

/** A chart edit of the open plan, as every view makes it. */
async function commit(change: (plan: JanttData) => JanttData) {
  await act(async () => {
    tab.editor.handleChartCommit(change(tab.editor.parsedData!));
  });
}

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

/** The board's statuses as the status editor writes them. */
const STATUSES = [
  { id: "apply-now", label: "Apply now", color: "#16A34A", category: "active" },
  { id: "waiting-on-ielts", label: "Waiting on IELTS", color: "#F59E0B", category: "waiting", auto: { readyStatus: "apply-now", gates: ["t1"] } }
];
const withStatuses = (plan: JanttData, statuses: unknown = STATUSES) =>
  ({ ...plan, meta: { ...plan.meta, statuses } }) as JanttData;
const statusIds = (plan: JanttData | null | undefined) =>
  ((plan?.meta?.statuses as Array<{ id: string }> | undefined) || []).map((s) => s.id);

describe("a board's custom statuses (meta.statuses) sync as a plan part", { timeout: 20000 }, () => {
  it("statuses edited here while a teammate edits a task: the 3-way merge keeps both", async () => {
    await openTab();
    await wait(1400);
    await commit((plan) => withStatuses(plan));
    // Before this tab's save debounce, a teammate renames t2 in the room.
    const later = `${new Date().toISOString()}#peer-b`;
    await act(async () => {
      await fake.sdk.set({ path: `rooms/${ROOM_ID}/data` }, editTask(CURRENT, "t2", { label: "Teammate", fieldTimestamps: { label: later } }));
    });
    await wait(1400);

    expect(statusIds(roomData())).toEqual(["apply-now", "waiting-on-ielts"]);
    expect(roomLabels().t2).toBe("Teammate");
    expect(statusIds(tab.editor.parsedData)).toEqual(["apply-now", "waiting-on-ielts"]);
    expect(tab.editor.parsedData?.tasks[1].label).toBe("Teammate");
    expect(snapshots).toEqual([]);
    expect(tab.sync.staleCopyPrompt).toBeNull();
  });

  it("a task set to a custom status here while a teammate reorders the statuses: both stay", async () => {
    seedRoom(withStatuses(CURRENT));
    await openTab(roomProject(withStatuses(CURRENT)));
    await wait(1400);
    await commit((plan) => editTask(plan, "t3", { status: "apply-now" }));
    await act(async () => {
      await fake.sdk.set({ path: `rooms/${ROOM_ID}/data` }, withStatuses(CURRENT, [STATUSES[1], STATUSES[0]]));
    });
    await wait(1400);

    expect(statusIds(roomData())).toEqual(["waiting-on-ielts", "apply-now"]);
    expect(roomData().tasks.find((t) => t.id === "t3")?.status).toBe("apply-now");
    expect(statusIds(tab.editor.parsedData)).toEqual(["waiting-on-ielts", "apply-now"]);
  });

  it("an older copy without the statuses never removes the cloud's", async () => {
    const cloud = withStatuses(CURRENT);
    seedRoom(cloud);
    await openTab(roomProject(cloud));
    await wait(1400);
    await act(async () => tab.editor.setParsedData(CURRENT));
    await wait(1400);

    expect(statusIds(roomData())).toEqual(["apply-now", "waiting-on-ielts"]);
    expect(statusIds(tab.editor.parsedData)).toEqual(["apply-now", "waiting-on-ielts"]);
    expect(fake.state.transactions).toHaveLength(0);
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
  });

  it("a stored older copy with older statuses (and a task edit) uploads its task edit only", async () => {
    const cloud = withStatuses(CURRENT);
    const older = withStatuses(CURRENT, [STATUSES[0]]);
    seedRoom(cloud);
    const copy = stampLocalChanges(older, editTask(older, "t3", { label: "Mine" }), {
      peerId: "peer-alice",
      nowIso: new Date().toISOString(),
      syncStatusProgress: false
    });
    await openTab(roomProject(copy, cloud));
    await wait(1400);

    expect(roomLabels().t3).toBe("Mine");
    expect(statusIds(roomData())).toEqual(["apply-now", "waiting-on-ielts"]);
    expect(statusIds(tab.editor.parsedData)).toEqual(["apply-now", "waiting-on-ielts"]);
  });
});
