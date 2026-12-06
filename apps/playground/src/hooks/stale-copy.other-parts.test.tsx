// @vitest-environment jsdom
/**
 * Plan settings, categories, people and notes carry no field stamps, so only provenance tells an
 * edit of this device from an older copy's value: end to end over the in-memory Realtime Database,
 * an older copy's other parts never overwrite the cloud's, while this device's own edits of them
 * (chart commits, the JSON editor, a rename, undo, a Version History restore) still save.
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
import { loadRoomBase, saveRoomBase, ROOM_BASE_FORMAT } from "../room-storage";
import { loadSavedProjects, prepareVersionRestore, saveCustomProjects } from "../utils";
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
const noteText = (plan: JanttData | null | undefined) => (plan?.notes as Array<{ content?: string }> | undefined)?.[0]?.content;
const categoryKeys = (plan: JanttData | null | undefined) => Object.keys(plan?.categories || {}).sort();
/** What the room and the editor show of the other parts. */
const otherParts = (plan: JanttData | null | undefined) => ({ title: plan?.meta?.title, categories: categoryKeys(plan), note: noteText(plan) });
const CLOUD_PARTS = { title: "Board v2", categories: ["cm", "dev"], note: "Cloud text" };
/** A category this device adds. */
const withOps = (plan: JanttData) =>
  ({ ...plan, categories: { ...plan.categories, ops: { label: "Ops", color: "#123456" } } }) as JanttData;
const goOffline = () => act(async () => fake.sdk.set({ path: ".info/connected" }, false));
const goOnline = () => act(async () => fake.sdk.set({ path: ".info/connected" }, true));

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

    describe("an older copy, then an edit of the same part before the save (review r1, finding 2)", () => {
      const CLOUD_WITH_OPS = { ...CLOUD_PARTS, categories: ["cm", "dev", "ops"] };
      /** Another tab of this browser (asleep since before the cloud's changes) autosaves its copy of the room. */
      const anotherTabStoresOldCopy = () =>
        act(async () => {
          saveCustomProjects([{ ...roomProject(OLD_PARTS), revision: 6 }]);
          window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEYS.CUSTOM_PROJECTS }));
        });

      it("a category added right after an older copy landed: the cloud's parts stay, the category saves", async () => {
        // Review probe B1.
        seedRoom(CLOUD);
        await openTab(roomProject(CLOUD));
        await wait(1400);
        await act(async () => tab.editor.setParsedData(OLD_PARTS));
        // Put back as soon as the copy reached the editor, before any edit.
        expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
        await commit(withOps);
        await wait(1500);

        expect(otherParts(roomData())).toEqual(CLOUD_WITH_OPS);
        expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_WITH_OPS);
        expect(snapshots).toEqual([KEPT_SNAPSHOT]);
        expect(toasts).toContain(KEPT_TOAST);
        expect(tab.sync.staleCopyPrompt).toBeNull();
      });

      it("an older copy and an edit of its categories at once: the edit does not vouch for the copy's entries", async () => {
        seedRoom(CLOUD);
        await openTab(roomProject(CLOUD));
        await wait(1400);
        await act(async () => {
          tab.editor.setParsedData(OLD_PARTS);
          tab.editor.handleChartCommit(withOps(OLD_PARTS));
        });
        await wait(1500);

        // The edit was made on the copy's older categories: it goes to Version History with the copy.
        expect(otherParts(roomData())).toEqual(CLOUD_PARTS);
        expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
        expect(snapshots).toEqual([KEPT_SNAPSHOT]);
        expect(toasts).toContain(KEPT_TOAST);
        expect(tab.sync.staleCopyPrompt).toBeNull();
      });

      it("through the plan list: another tab stores its older copy, the open room is picked again", async () => {
        // Review probe B2.
        seedRoom(CLOUD);
        await openTab(roomProject(CLOUD));
        await wait(1400);
        await anotherTabStoresOldCopy();
        await act(async () => tab.project.handleSelectProject(PROJECT_ID));
        expect(snapshots).toEqual([KEPT_SNAPSHOT]);
        expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
        await commit(withOps);
        await wait(1500);

        expect(otherParts(roomData())).toEqual(CLOUD_WITH_OPS);
        expect(snapshots).toEqual([KEPT_SNAPSHOT]);
        expect(toasts).toContain(KEPT_TOAST);
        expect(tab.sync.staleCopyPrompt).toBeNull();
      });

      it("through the plan list, the room opened from another plan: the copy's own room state is merged from", async () => {
        seedRoom(CLOUD);
        await openTab(roomProject(CLOUD));
        await wait(1400);
        await act(async () => tab.project.handleSelectProject("default"));
        await anotherTabStoresOldCopy();
        await act(async () => tab.project.handleSelectProject(PROJECT_ID));
        // The copy names the older room state it holds: the cloud's changes since come in.
        expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
        await commit(withOps);
        await wait(1500);

        expect(otherParts(roomData())).toEqual(CLOUD_WITH_OPS);
        expect(tab.sync.staleCopyPrompt).toBeNull();
      });

      it("a copy opened next to this build's base that lists no part: put back on opening, then a category saves", async () => {
        seedRoom(CLOUD);
        saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(CLOUD), revision: 7, data: CLOUD, format: ROOM_BASE_FORMAT, own: {} });
        await openTab(roomProject(OLD_PARTS, CLOUD));
        expect(otherParts(tab.editor.parsedData)).toEqual(CLOUD_PARTS);
        await commit(withOps);
        await wait(1500);

        expect(otherParts(roomData())).toEqual(CLOUD_WITH_OPS);
        expect(snapshots).toEqual([KEPT_SNAPSHOT]);
        expect(toasts).toContain(KEPT_TOAST);
        expect(tab.sync.staleCopyPrompt).toBeNull();
      });

      it("notes: an older copy's note text, then another note edited before the save", async () => {
        // Review probe B3.
        const notes = (n1: string, n1At: string) => [
          { id: "n1", title: "Note 1", content: n1, fieldTimestamps: { content: n1At } },
          { id: "n2", title: "Note 2", content: "Second", fieldTimestamps: { content: "2026-12-01T10:00:00.000Z#peer-b" } }
        ];
        const cloud = { ...CURRENT, notes: notes("Cloud text", "2026-12-02T19:25:00.000Z#peer-b") } as unknown as JanttData;
        const old = { ...CURRENT, notes: notes("Old text", "2026-12-01T10:00:00.000Z#peer-b") } as unknown as JanttData;
        const texts = (plan: JanttData | null | undefined) => (plan?.notes as Array<{ content?: string }> | undefined)?.map((n) => n.content);
        seedRoom(cloud);
        await openTab(roomProject(cloud));
        await wait(1400);
        await act(async () => tab.editor.setParsedData(old));
        await commit((plan) => ({ ...plan, notes: (plan.notes || []).map((n) => (n.id === "n2" ? { ...n, content: "Mine" } : n)) }) as JanttData);
        await wait(1500);

        expect(texts(roomData())).toEqual(["Cloud text", "Mine"]);
        expect(texts(tab.editor.parsedData)).toEqual(["Cloud text", "Mine"]);
        expect(snapshots).toEqual([KEPT_SNAPSHOT]);
        expect(toasts).toContain(KEPT_TOAST);
        expect(tab.sync.staleCopyPrompt).toBeNull();
      });
    });
  });

  describe("this device's own edits of the other parts still save", () => {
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

    /** Offline: `edit`, then another plan opened and the room opened again, then online. */
    async function editOfflineAcrossPlanSwitch(edit: (plan: JanttData) => JanttData) {
      await openTab();
      await wait(1400);
      await goOffline();
      await commit(edit);
      await wait(1400); // the save waits for the connection
      await act(async () => tab.project.handleSelectProject("default"));
      await wait(100);
      await act(async () => tab.project.handleSelectProject(PROJECT_ID));
      await wait(100);
      await goOnline();
      await wait(1500);
    }

    it("a category added offline, another plan opened and the room opened again, then online", async () => {
      // Review probe C1.
      await editOfflineAcrossPlanSwitch(withOps);

      expect(categoryKeys(roomData())).toEqual(["dev", "ops"]);
      expect(categoryKeys(tab.editor.parsedData)).toEqual(["dev", "ops"]);
      expect(snapshots).toEqual([]);
      expect(toasts).not.toContain(KEPT_TOAST);
      expect(tab.sync.staleCopyPrompt).toBeNull();
    });

    it("a task edit made the same way", async () => {
      // Review probe C1t.
      await editOfflineAcrossPlanSwitch((plan) => editTask(plan, "t2", { label: "Mine" }));

      expect(roomLabels().t2).toBe("Mine");
      expect(snapshots).toEqual([]);
      expect(tab.sync.staleCopyPrompt).toBeNull();
    });

    it("two tabs of the room store their merge base in turn: the first tab's offline category still saves", async () => {
      // Review probe D1.
      await openTab();
      await wait(1400);
      await goOffline();
      await commit(withOps);
      await wait(1400);
      // Tab A is hidden (the person switches to tab B): A stores its base, listing categories as its own.
      await act(async () => window.dispatchEvent(new Event("pagehide")));
      expect(Object.keys(loadRoomBase(PROJECT_ID)?.own ?? {})).toEqual(["categories"]);
      // Tab B, on the same room state, is hidden in turn and stores its base: no part set there.
      saveRoomBase(PROJECT_ID, { hash: calculatePlanHash(CURRENT), revision: 7, data: CURRENT, format: ROOM_BASE_FORMAT, own: {} });
      // Back in tab A: another edit, then the browser is closed (A's copy is the one stored last).
      await commit((plan) => editTask(plan, "t2", { label: "A again" }));
      await wait(100);
      await act(async () => window.dispatchEvent(new Event("pagehide")));
      expect(Object.keys(loadRoomBase(PROJECT_ID)?.own ?? {})).toEqual(["categories"]);
      await closeTab();
      const stored = loadSavedProjects().find((p) => p.id === PROJECT_ID)!;
      expect(categoryKeys(stored.data)).toEqual(["dev", "ops"]);

      fake.seed(".info/connected", true);
      await openTab(stored);
      await wait(1500);

      expect(categoryKeys(roomData())).toEqual(["dev", "ops"]);
      expect(roomLabels().t2).toBe("A again");
      expect(snapshots).toEqual([]);
      expect(tab.sync.staleCopyPrompt).toBeNull();
    });

    it("a stored base of the same room state keeps the parts both tabs set, this tab's value winning", async () => {
      await openTab();
      await wait(1400);
      await goOffline();
      // Another tab stored its base for this room state: it set the title and the categories.
      saveRoomBase(PROJECT_ID, {
        hash: calculatePlanHash(CURRENT),
        revision: 7,
        data: CURRENT,
        format: ROOM_BASE_FORMAT,
        own: { "meta.title": "title-of-another-tab", categories: "categories-of-another-tab" }
      });
      await commit(withOps);
      await wait(1400);
      await act(async () => window.dispatchEvent(new Event("pagehide")));

      const own = loadRoomBase(PROJECT_ID)?.own ?? {};
      expect(own["meta.title"]).toBe("title-of-another-tab");
      expect(own.categories).not.toBe("categories-of-another-tab");
      expect(Object.keys(own).sort()).toEqual(["categories", "meta.title"]);
    });

    it("undo and redo of a category edit that already reached the room", async () => {
      // Review probe E1.
      await openTab();
      await wait(1400);
      await commit(withOps);
      await wait(1400);
      expect(categoryKeys(roomData())).toEqual(["dev", "ops"]);
      await act(async () => tab.history.undo());
      await wait(1400);
      expect(categoryKeys(roomData())).toEqual(["dev"]);
      await act(async () => tab.history.redo());
      await wait(1400);

      expect(categoryKeys(roomData())).toEqual(["dev", "ops"]);
      expect(snapshots).toEqual([]);
    });

    it("a Version History restore of an older version's title and categories", async () => {
      // Review probe E2.
      seedRoom(CLOUD);
      await openTab(roomProject(CLOUD));
      await wait(1400);
      const older = { ...OLD_PARTS, meta: { title: "Board (older)" } } as JanttData;
      await act(async () => {
        tab.editor.handleChartCommit(prepareVersionRestore(tab.editor.parsedData!, older, `${new Date().toISOString()}#peer`));
      });
      await wait(1400);

      expect(roomData().meta?.title).toBe("Board (older)");
      expect(categoryKeys(roomData())).toEqual(["dev"]);
      expect(snapshots).toEqual([]);
    });
  });
});
