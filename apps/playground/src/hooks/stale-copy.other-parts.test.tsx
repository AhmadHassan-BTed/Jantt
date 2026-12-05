// @vitest-environment jsdom
/**
 * Plan settings, categories, people and notes carry no field stamps, so only provenance tells an
 * edit of this device from an older copy's value: end to end over the in-memory Realtime Database,
 * an older copy's other parts never overwrite the cloud's, while this device's own edits of them
 * (chart commits, the JSON editor, a rename) still save.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { calculatePlanHash, type JanttData } from "@jantt/core";
import type { SavedProject } from "../types";
import type { UserProfile } from "../firebase/types";
import { fake } from "../test/fake-rtdb";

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
import { useRoomSync } from "./useRoomSync";
import { loadRoomBase, saveRoomBase, ROOM_BASE_FORMAT } from "../room-storage";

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
/** The room after the adapter added a category, the board was renamed and a note was rewritten. */
const CLOUD = {
  ...CURRENT,
  meta: { title: "Board v2" },
  categories: { dev: { label: "Dev", color: "#22c55e" }, cm: { label: "Coldimail", color: "#000000" } },
  notes: [{ id: "n1", title: "Note", content: "Cloud text", fieldTimestamps: { content: "2026-12-02T19:25:00.000Z#peer-b" } }]
} as unknown as JanttData;
/** An older copy: the same tasks as CLOUD, an older title, categories and note. */
const OLD_PARTS = {
  ...CURRENT,
  notes: [{ id: "n1", title: "Note", content: "Old text", fieldTimestamps: { content: "2026-12-01T10:00:00.000Z#peer-b" } }]
} as unknown as JanttData;

const KEPT_SNAPSHOT = "Your copy before the cloud's plan settings, categories, people and notes were kept";
const KEPT_TOAST =
  "This device's copy had other plan settings, categories, people or notes than the cloud. The cloud's were kept; your copy is in Version History.";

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
  sync: ReturnType<typeof useRoomSync>;
}
let tab: Tab;
let root: Root | null = null;
const toasts: string[] = [];
/** Version History snapshots taken by the sync engine (their reasons). */
const snapshots: string[] = [];
const noop = () => {};

/** One browser tab with the room open, wired like App: editor, plan list and room sync. */
function Harness({ initial }: { initial: SavedProject }) {
  const editor = useEditorState({ initialJson: JSON.stringify(initial.data, null, 2), initialParsed: initial.data });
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
    showToast: (msg) => toasts.push(msg)
  });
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
    showToast: (msg) => toasts.push(msg),
    captureSnapshot: (_id, _data, reason) => snapshots.push(reason),
    userProfile: alice
  });
  tab = { editor, project, sync };
  return null;
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function openTab(initial: SavedProject = roomProject(CURRENT)) {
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
const noteText = (plan: JanttData | null | undefined) => (plan?.notes as Array<{ content?: string }> | undefined)?.[0]?.content;
const categoryKeys = (plan: JanttData | null | undefined) => Object.keys(plan?.categories || {}).sort();
/** What the room and the editor show of the other parts. */
const otherParts = (plan: JanttData | null | undefined) => ({ title: plan?.meta?.title, categories: categoryKeys(plan), note: noteText(plan) });
const CLOUD_PARTS = { title: "Board v2", categories: ["cm", "dev"], note: "Cloud text" };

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

describe("an older copy's other parts never overwrite the cloud's", { timeout: 20000 }, () => {
  it("an older copy that reaches an up-to-date editor (tasks equal): the cloud's title, categories and note stay", async () => {
    // Review probe E3.
    seedRoom(CLOUD);
    await openTab(roomProject(CLOUD));
    await wait(1400);
    await act(async () => tab.editor.setParsedData(OLD_PARTS));
    await wait(1400);

    expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
    expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
    expect(fake.state.transactions).toHaveLength(0);
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    expect(toasts).toContain(KEPT_TOAST);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(tab.sync.syncStatus).toBe("in-sync");
  });

  it("a stored copy whose etag and stored merge base (from an earlier build) name the cloud's state", async () => {
    // Review probe L4: a base stored without the marker of this build, next to another tab's copy.
    seedRoom(CLOUD);
    saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(CLOUD), revision: 7, data: CLOUD });
    await openTab(roomProject(OLD_PARTS, CLOUD));
    await wait(1400);

    expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
    expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
    expect(fake.state.transactions).toHaveLength(0);
    expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(7);
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    expect(toasts).toContain(KEPT_TOAST);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(loadRoomBase(PROJECT_ID)).toBeNull();
  });

  it("the same with older task values: the prompt asks, nothing is written", async () => {
    // Review probe L4b.
    seedRoom(CLOUD);
    saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(CLOUD), revision: 7, data: CLOUD });
    await openTab(roomProject(editTask(OLD_PARTS, "t1", { label: "Old label" }), CLOUD));
    await wait(1400);

    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(fake.state.transactions).toHaveLength(0);
    expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
    expect(roomLabels().t1).toBe("Current label");
  });

  it("the same next to a merge base of this build that lists no part as this device's", async () => {
    // Another tab's older copy stored next to this build's base: the base does not vouch for it.
    seedRoom(CLOUD);
    saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(CLOUD), revision: 7, data: CLOUD, format: ROOM_BASE_FORMAT, own: {} });
    await openTab(roomProject(OLD_PARTS, CLOUD));
    await wait(1400);

    expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
    expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
    expect(fake.state.transactions).toHaveLength(0);
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    expect(toasts).toContain(KEPT_TOAST);
    expect(tab.sync.staleCopyPrompt).toBeNull();
  });

  it("a stored copy that names the cloud's state without a merge base uploads its task edit only", async () => {
    // Review probe L5 (unchanged behaviour).
    seedRoom(CLOUD);
    const copy = stampLocalChanges(OLD_PARTS, editTask(OLD_PARTS, "t3", { label: "Mine" }), {
      peerId: "peer-alice",
      nowIso: new Date().toISOString(),
      syncStatusProgress: false
    });
    await openTab(roomProject(copy, CLOUD));
    await wait(1400);

    expect(roomLabels()).toEqual({ t1: "Current label", t2: "Task t2", t3: "Mine" });
    expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
    expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    expect(toasts).toContain(KEPT_TOAST);
  });

  it("an older copy that lands just before a teammate's change is not merged in", async () => {
    seedRoom(CLOUD);
    await openTab(roomProject(CLOUD));
    await wait(1400);
    await act(async () => tab.editor.setParsedData(OLD_PARTS));
    // A teammate renames t2 before this tab's save debounce: the 3-way merge runs.
    const later = `${new Date().toISOString()}#peer-b`;
    await act(async () => {
      await fake.sdk.set({ path: `rooms/${ROOM_ID}/data` }, editTask(CLOUD, "t2", { label: "Teammate", fieldTimestamps: { label: later } }));
    });
    await wait(1400);

    expect(roomLabels().t2).toBe("Teammate");
    expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
    expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
    expect(tab.editor.parsedData?.tasks[1].label).toBe("Teammate");
    expect(snapshots).toContain(KEPT_SNAPSHOT);
  });

  describe("no edit vouches for values it did not set", () => {
    it("a task edit made after an older copy landed does not carry the copy's title, categories or note", async () => {
      seedRoom(CLOUD);
      await openTab(roomProject(CLOUD));
      await wait(1400);
      await act(async () => tab.editor.setParsedData(OLD_PARTS));
      await commit((plan) => editTask(plan, "t2", { label: "Mine" }));
      await wait(1400);

      expect(roomLabels().t2).toBe("Mine");
      expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
      expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
      expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    });

    it("a title this device set, once in the room, does not vouch for that title in an older copy later", async () => {
      seedRoom(CLOUD);
      await openTab(roomProject(CLOUD));
      await wait(1400);
      await commit((plan) => ({ ...plan, meta: { ...plan.meta, title: "Board v3" } }));
      await wait(1400);
      expect(roomData().meta?.title).toBe("Board v3");

      // A teammate renames the board; then a copy from before that (holding "Board v3") lands.
      await act(async () => {
        await fake.sdk.set({ path: `rooms/${ROOM_ID}/data` }, { ...roomData(), meta: { ...roomData().meta, title: "Board v4" } });
      });
      await wait(50);
      expect(tab.editor.parsedData?.meta?.title).toBe("Board v4");
      const current = tab.editor.parsedData!;
      await act(async () => tab.editor.setParsedData({ ...current, meta: { ...current.meta, title: "Board v3" } }));
      await wait(1400);

      expect(roomData().meta?.title).toBe("Board v4");
      expect(tab.editor.parsedData?.meta?.title).toBe("Board v4");
      expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    });
  });

  describe("this device's own edits of the other parts still save", () => {
    const withOps = (plan: JanttData) =>
      ({ ...plan, categories: { ...plan.categories, ops: { label: "Ops", color: "#123456" } } }) as JanttData;

    it("a title and a category changed in the JSON editor", async () => {
      await openTab();
      await wait(1400);
      const edited = withOps({ ...tab.editor.parsedData!, meta: { ...tab.editor.parsedData!.meta, title: "Board from JSON" } });
      await act(async () => tab.editor.handleEditorChange(JSON.stringify(edited, null, 2)));
      await wait(300); // editor parse debounce
      await wait(1400); // room save debounce

      expect(roomData().meta?.title).toBe("Board from JSON");
      expect(categoryKeys(roomData())).toEqual(["dev", "ops"]);
      expect(snapshots).toEqual([]);
      expect(tab.sync.staleCopyPrompt).toBeNull();
    });

    it("a rename of the plan", async () => {
      await openTab();
      await wait(1400);
      await act(async () => tab.project.handleRenameProject(PROJECT_ID, "Board renamed"));
      await wait(1400);

      expect(roomData().meta?.title).toBe("Board renamed");
      expect(tab.editor.parsedData?.meta?.title).toBe("Board renamed");
      expect(snapshots).toEqual([]);
    });

    it("a category added while a teammate adds another: both stay", async () => {
      await openTab();
      await wait(1400);
      await commit(withOps);
      // Before this tab's save debounce, a teammate's category reaches the room.
      await act(async () => {
        await fake.sdk.set(
          { path: `rooms/${ROOM_ID}/data` },
          { ...CURRENT, categories: { ...CURRENT.categories, qa: { label: "QA", color: "#654321" } } }
        );
      });
      await wait(1400);

      expect(categoryKeys(roomData())).toEqual(["dev", "ops", "qa"]);
      expect(categoryKeys(tab.editor.parsedData)).toEqual(["dev", "ops", "qa"]);
      expect(snapshots).toEqual([]);
      expect(tab.sync.staleCopyPrompt).toBeNull();
    });

    it("a category added offline before the tab was closed, saved when the room reopens", async () => {
      await openTab();
      await wait(1400);
      await act(async () => fake.sdk.set({ path: ".info/connected" }, false));
      await commit(withOps);
      await wait(1400); // the save waits for the connection
      expect(categoryKeys(roomData())).toEqual(["dev"]);
      // The tab is closed: its copy (as the autosave keeps it) and its merge base stay on this device.
      const copy = tab.editor.parsedData!;
      await act(async () => window.dispatchEvent(new Event("pagehide")));
      expect(loadRoomBase(PROJECT_ID)?.format).toBe(ROOM_BASE_FORMAT);
      await closeTab();

      fake.seed(".info/connected", true);
      await openTab(roomProject(copy, CURRENT));
      await wait(1400);

      expect(categoryKeys(roomData())).toEqual(["dev", "ops"]);
      expect(snapshots).toEqual([]);
      expect(tab.sync.staleCopyPrompt).toBeNull();
    });
  });
});
