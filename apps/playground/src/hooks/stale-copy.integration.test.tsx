// @vitest-environment jsdom
/**
 * The 3 Dec revert, end to end over the in-memory Realtime Database: a tab that is up to date
 * with a room must never push an older copy of the plan to everyone, whether that copy arrives
 * from another tab or lands in its editor some other way, while real deletions still save.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useState } from "react";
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
import { useRoomSync } from "./useRoomSync";
import { useDynamicSync } from "./useDynamicSync";
import { useUndoRedo } from "./useUndoRedo";
import { deleteTasks, prepareVersionRestore } from "../utils";
import { isStaleCopyError, saveRoomDataAtomic, type StaleCopyError } from "../firebase/roomService";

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

/** The room today, and the copy of 1 Dec that a frozen tab still holds. */
const CURRENT = planOf(task("t1", { label: "Current label" }), task("t2"), task("t3"));
const OLD_COPY = planOf(task("t1", { label: "Old label" }), task("t2"));
/** An older copy that still has every task: only values are older. */
const OLD_ALL = planOf(task("t1", { label: "Old label" }), task("t2"), task("t3"));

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
  sync: ReturnType<typeof useRoomSync>;
  /** Ctrl+Z / Ctrl+Y, wired like App (history recorded from LOCAL_COMMIT). */
  history: ReturnType<typeof useUndoRedo>;
}
let tab: Tab;
let root: Root | null = null;
const toasts: string[] = [];
/** Version History snapshots taken by the sync engine (their reasons). */
const snapshots: string[] = [];

/** One browser tab with the room open, wired like App: editor, room sync, cross-tab sync. */
function Harness({ initial }: { initial: SavedProject }) {
  const [projects, setProjects] = useState([initial]);
  const [activeId, setActiveId] = useState(initial.id);
  const editor = useEditorState({ initialJson: JSON.stringify(initial.data, null, 2), initialParsed: initial.data });
  const history = useUndoRedo(editor.parsedData, (restored) => editor.handleChartCommit(restored), () => {});
  useDynamicSync({
    activeProjectId: activeId,
    parsedData: editor.parsedData,
    setParsedData: editor.setParsedData,
    setJsonText: editor.setJsonText,
    setPeople: () => {},
    setTeams: () => {},
    setValidationResult: editor.setValidationResult
  });
  const sync = useRoomSync({
    customProjects: projects,
    setCustomProjects: setProjects,
    activeProjectId: activeId,
    setActiveProjectId: setActiveId,
    parsedData: editor.parsedData,
    setParsedData: editor.setParsedData,
    setJsonText: editor.setJsonText,
    setPeople: () => {},
    setTeams: () => {},
    setValidationResult: editor.setValidationResult,
    showToast: (msg) => toasts.push(translateNotice(msg, translateEnglish)),
    captureSnapshot: (_id, _data, reason) => snapshots.push(reason),
    userProfile: alice
  });
  tab = { editor, sync, history };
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

const roomData = () => fake.getAt(`rooms/${ROOM_ID}/data`) as JanttData;
const roomLabels = () => Object.fromEntries((roomData().tasks || []).map((t) => [t.id, t.label]));

beforeEach(() => {
  fake.reset();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  toasts.length = 0;
  snapshots.length = 0;
  seedRoom(CURRENT);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

describe("stale copies of a cloud room", () => {
  it.skipIf(typeof BroadcastChannel === "undefined")(
    "a stale tab's broadcast leaves the room and this tab unchanged",
    async () => {
      await openTab();
      await wait(1300); // the initial push check settles: nothing to save
      expect(tab.sync.syncStatus).toBe("in-sync");

      // The frozen tab wakes up and autosaves its 1 Dec copy, which useAutoSave broadcasts.
      const staleTab = new BroadcastChannel("jantt_cross_tab_sync");
      staleTab.postMessage({ type: "PLAN_MUTATED", senderId: "tab-stale", projectId: PROJECT_ID, timestamp: NOW, data: OLD_COPY });
      await wait(40);
      staleTab.close();
      await wait(1400); // past the room save debounce

      expect(tab.editor.parsedData?.tasks.map((t) => t.label)).toEqual(["Current label", "Task t2", "Task t3"]);
      expect(fake.state.transactions).toHaveLength(0);
      expect(roomLabels()).toEqual({ t1: "Current label", t2: "Task t2", t3: "Task t3" });
    }
  );

  it("refuses an older copy that reaches the editor another way, asks, and keeps the room intact", async () => {
    await openTab();

    // Any other path that puts an old full plan into an up-to-date tab's editor.
    await act(async () => tab.editor.setParsedData(OLD_COPY));
    await wait(1400);

    expect(roomLabels()).toEqual({ t1: "Current label", t2: "Task t2", t3: "Task t3" });
    expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(7);
    const prompt = tab.sync.staleCopyPrompt;
    expect(prompt?.reason).toBe("older-copy");
    expect(prompt?.diff.tasksRemoved).toEqual(["Task t3"]);
    expect(prompt?.diff.tasksModified.map((m) => [m.label, m.changedFields])).toEqual([["Old label", ["label"]]]);
    expect(tab.sync.syncStatus).toBe("conflict");

    // "Use the cloud copy": the editor shows the room again, and the room is untouched.
    await act(async () => tab.sync.resolveStaleCopy("cloud"));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(tab.editor.parsedData?.tasks.map((t) => t.label)).toEqual(["Current label", "Task t2", "Task t3"]);
    expect(roomLabels()).toEqual({ t1: "Current label", t2: "Task t2", t3: "Task t3" });
    expect(tab.sync.syncStatus).toBe("in-sync");
  });

  describe("older values, every task kept", () => {
    const untouched = { t1: "Current label", t2: "Task t2", t3: "Task t3" };

    it("refuses an older copy with every task that reaches an up-to-date editor (as Reset did)", async () => {
      await openTab();
      await act(async () => tab.editor.setParsedData(OLD_ALL));
      await wait(1400);

      expect(roomLabels()).toEqual(untouched);
      expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(7);
      const prompt = tab.sync.staleCopyPrompt;
      expect(prompt?.reason).toBe("older-copy");
      expect(prompt?.diff.tasksModified.map((m) => [m.label, m.changedFields])).toEqual([["Old label", ["label"]]]);
      expect(prompt?.diff.tasksRemoved).toEqual([]);
    });

    it("asks about a stored copy paired with the room's newer state, and uploads nothing", async () => {
      // What the earlier build's autosave could store: another tab's older plan with this tab's etag.
      await openTab(roomProject(OLD_ALL, CURRENT));
      await wait(1400);

      expect(roomLabels()).toEqual(untouched);
      expect(fake.state.transactions).toHaveLength(0);
      expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
      expect(tab.editor.parsedData?.tasks[0].label).toBe("Old label");

      await act(async () => tab.sync.resolveStaleCopy("cloud"));
      await wait(1400);
      expect(tab.editor.parsedData?.tasks.map((t) => t.label)).toEqual(["Current label", "Task t2", "Task t3"]);
      expect(roomLabels()).toEqual(untouched);
    });

    it("refuses bringing back a task deleted through the API", async () => {
      await openTab();
      // The Worker soft-deletes t3 (value and updatedAt only, no field stamps); the tab adopts it.
      const afterApi = planOf(
        task("t1", { label: "Current label" }),
        task("t2"),
        task("t3", { _deleted: true, updatedAt: "2026-12-02T19:40:00.000Z", updatedBy: "@api" })
      );
      await act(async () => {
        await fake.sdk.set({ path: `rooms/${ROOM_ID}/data` }, afterApi);
      });
      await wait(50);
      expect(tab.editor.parsedData?.tasks[2]._deleted).toBe(true);

      await act(async () => tab.editor.setParsedData(CURRENT));
      await wait(1400);

      expect(fake.getAt(`rooms/${ROOM_ID}/data/tasks/2/_deleted`)).toBe(true);
      expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    });

    it("saves a Version History restore, which reverts values as stamped edits", async () => {
      await openTab();
      const current = tab.editor.parsedData!;
      await act(async () => {
        tab.editor.handleChartCommit(prepareVersionRestore(current, OLD_ALL, `${new Date().toISOString()}#peer`));
      });
      await wait(1400);

      expect(tab.sync.staleCopyPrompt).toBeNull();
      expect(roomLabels()).toEqual({ t1: "Old label", t2: "Task t2", t3: "Task t3" });
      expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(8);
    });

    it("saves an edit made on a device whose clock is behind the one that last changed the field", async () => {
      const ahead = `${new Date(Date.now() + 30 * 60 * 1000).toISOString()}#peer-fast-clock`;
      seedRoom(planOf(task("t1", { label: "Current label", fieldTimestamps: { label: ahead } }), task("t2"), task("t3")));
      await openTab(roomProject(fake.getAt(`rooms/${ROOM_ID}/data`) as JanttData));
      const current = tab.editor.parsedData!;
      await act(async () => {
        tab.editor.handleChartCommit({
          ...current,
          tasks: current.tasks.map((t) => (t.id === "t1" ? { ...t, label: "My edit" } : t))
        });
      });
      await wait(1400);

      expect(tab.sync.staleCopyPrompt).toBeNull();
      expect(roomLabels().t1).toBe("My edit");
    });
  });

  it("still saves a task deleted in the JSON editor", async () => {
    await openTab();

    const text = JSON.stringify(planOf(task("t1", { label: "Current label" }), task("t3")), null, 2);
    await act(async () => tab.editor.handleEditorChange(text));
    await wait(300); // editor parse debounce
    expect(tab.editor.parsedData?.meta?.tombstones?.t2).toBeDefined();
    await wait(1400); // room save debounce

    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(roomData().tasks.map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(roomData().meta?.tombstones?.t2).toMatchObject({ entityType: "task" });
    expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(8);
  });

  it("'Keep my changes' applies an older copy only as explicit, stamped edits", async () => {
    await openTab();
    await act(async () => tab.editor.setParsedData(OLD_COPY));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt).not.toBeNull();

    await act(async () => tab.sync.resolveStaleCopy("mine"));
    await wait(100);

    expect(tab.sync.staleCopyPrompt).toBeNull();
    const saved = roomData();
    expect(saved.tasks.map((t) => [t.id, t.label])).toEqual([["t1", "Old label"], ["t2", "Task t2"]]);
    expect(saved.meta?.tombstones?.t3).toMatchObject({ entityType: "task" });
    expect(saved.tasks[0].fieldTimestamps?.label).toMatch(/#/);
  });
});

/** A teammate deleted t3 in the web app (`deleteTasks`: removed, with a tombstone). */
const DELETED_AT = "2026-12-02T19:20:00.000Z#peer-b";
const ROOM_T3_DELETED = {
  ...planOf(task("t1", { label: "Current label" }), task("t2")),
  meta: { title: "Board", tombstones: { t3: { deletedAt: DELETED_AT, entityType: "task" } } }
} as JanttData;
/** Live task ids of the room. */
const roomIds = () => (roomData().tasks || []).filter((t) => !t._deleted).map((t) => t.id);
const roomTombstones = () => roomData().meta?.tombstones ?? null;
const t3Tombstone = { t3: { deletedAt: DELETED_AT, entityType: "task" } };

describe("a copy that still has a task deleted in the cloud", { timeout: 20000 }, () => {
  it("asks about a stored copy (paired with the room's state) that still has it, and uploads nothing", async () => {
    // Review probe A: what the earlier build could store, the deleted task still in it.
    seedRoom(ROOM_T3_DELETED);
    await openTab(roomProject(CURRENT, ROOM_T3_DELETED));
    await wait(1400);

    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(tab.sync.staleCopyPrompt?.diff.tasksAdded).toEqual(["Task t3"]);
    expect(tab.sync.staleCopyPrompt?.diff.tasksModified).toEqual([]);
    expect(roomIds()).toEqual(["t1", "t2"]);
    expect(roomTombstones()).toEqual(t3Tombstone);
    expect(fake.state.transactions).toHaveLength(0);

    await act(async () => tab.sync.resolveStaleCopy("cloud"));
    await wait(1400);
    expect(tab.editor.parsedData?.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(roomTombstones()).toEqual(t3Tombstone);
  });

  it("refuses such a copy reaching an up-to-date editor, and keeps the deletion", async () => {
    // Review probe B.
    seedRoom(ROOM_T3_DELETED);
    await openTab(roomProject(ROOM_T3_DELETED));
    await wait(1400);
    await act(async () => tab.editor.setParsedData(CURRENT));
    await wait(1400);

    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(tab.sync.staleCopyPrompt?.diff.tasksAdded).toEqual(["Task t3"]);
    expect(roomIds()).toEqual(["t1", "t2"]);
    expect(roomTombstones()).toEqual(t3Tombstone);
    expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(7);
  });

  it("the room itself refuses it, with its base, without one, and through a merge", async () => {
    // Review probe C: saveRoomDataAtomic directly.
    seedRoom(ROOM_T3_DELETED);
    const base = fake.getAt(`rooms/${ROOM_ID}/data`) as JanttData;
    const refusal = async (promise: Promise<unknown>) => {
      try {
        await promise;
      } catch (err) {
        expect(isStaleCopyError(err)).toBe(true);
        return err as StaleCopyError;
      }
      throw new Error("expected the save to be refused");
    };

    for (const sentBase of [base, undefined]) {
      const err = await refusal(saveRoomDataAtomic(ROOM_ID, CURRENT, alice, sentBase));
      expect(err.reason).toBe("revives-tasks");
      expect(err.revivedTaskIds).toEqual(["t3"]);
      expect(err.message).toBe(
        "Not saved: this copy still has 1 task deleted in the cloud room and would bring it back for everyone."
      );
    }
    // The room moved on since the copy's base, which already had the deletion: the 3-way merge
    // would keep the task the base deleted, so the copy is checked against its base.
    fake.setAt(`rooms/${ROOM_ID}/data/tasks/1/label`, "Teammate edit");
    const err = await refusal(saveRoomDataAtomic(ROOM_ID, CURRENT, alice, base));
    expect(err.revivedTaskIds).toEqual(["t3"]);

    expect(roomIds()).toEqual(["t1", "t2"]);
    expect(roomTombstones()).toEqual(t3Tombstone);
    expect(fake.state.updates).toHaveLength(0);
  });

  it("'Keep my changes' brings it back as an explicit edit", async () => {
    seedRoom(ROOM_T3_DELETED);
    await openTab(roomProject(CURRENT, ROOM_T3_DELETED));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");

    await act(async () => tab.sync.resolveStaleCopy("mine"));
    await wait(300);

    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(roomIds()).toEqual(["t1", "t2", "t3"]);
    expect(roomTombstones()?.t3).toBeUndefined();
    expect(roomData().tasks[2].fieldTimestamps?.label).toMatch(/#/);
  });

  it("still saves a Version History restore of a version that has it", async () => {
    seedRoom(ROOM_T3_DELETED);
    await openTab(roomProject(ROOM_T3_DELETED));
    await wait(1400);
    const current = tab.editor.parsedData!;
    await act(async () => {
      tab.editor.handleChartCommit(prepareVersionRestore(current, CURRENT, `${new Date().toISOString()}#peer`));
    });
    await wait(1400);

    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(roomIds()).toEqual(["t1", "t2", "t3"]);
    expect(roomTombstones()?.t3).toBeUndefined();
  });

  describe("undo of a deletion still saves", () => {
    it("the task put back with its old stamps, as the review restored it", async () => {
      // Review probe I.
      await openTab();
      const old = tab.editor.parsedData!.tasks.find((t) => t.id === "t3")!;
      await act(async () => {
        tab.editor.handleChartCommit(deleteTasks(tab.editor.parsedData!, ["t3"], `${new Date().toISOString()}#peer`));
      });
      await wait(1400);
      expect(roomIds()).toEqual(["t1", "t2"]);
      expect(roomTombstones()?.t3).toBeDefined();

      await act(async () => {
        const cur = tab.editor.parsedData!;
        const tombstones = { ...(cur.meta?.tombstones || {}) };
        delete tombstones.t3;
        tab.editor.handleChartCommit({ ...cur, tasks: [...cur.tasks, { ...old }], meta: { ...cur.meta, tombstones } } as JanttData);
      });
      await wait(1400);

      expect(tab.sync.staleCopyPrompt).toBeNull();
      expect(roomIds()).toEqual(["t1", "t2", "t3"]);
      expect(roomTombstones()?.t3).toBeUndefined();
    });

    it("Ctrl+Z", async () => {
      await openTab();
      await act(async () => {
        tab.editor.handleChartCommit(deleteTasks(tab.editor.parsedData!, ["t3"], `${new Date().toISOString()}#peer`));
      });
      await wait(1400);
      expect(roomIds()).toEqual(["t1", "t2"]);

      await act(async () => tab.history.undo());
      await wait(1400);

      expect(tab.sync.staleCopyPrompt).toBeNull();
      expect(roomIds()).toEqual(["t1", "t2", "t3"]);
      expect(roomTombstones()?.t3).toBeUndefined();
    });

    it("Ctrl+Z on a device whose clock is behind the one that deleted the task", async () => {
      // Deleted by a teammate whose clock runs 30 minutes ahead; this device restores it.
      const ahead = `${new Date(Date.now() + 30 * 60 * 1000).toISOString()}#peer-fast-clock`;
      const deleted = {
        ...planOf(task("t1", { label: "Current label" }), task("t2")),
        meta: { title: "Board", tombstones: { t3: { deletedAt: ahead, entityType: "task" } } }
      } as JanttData;
      seedRoom(deleted);
      await openTab(roomProject(deleted));
      await wait(1400);
      const current = tab.editor.parsedData!;
      await act(async () => {
        tab.editor.handleChartCommit(prepareVersionRestore(current, CURRENT, `${new Date().toISOString()}#peer`));
      });
      await wait(1400);

      expect(tab.sync.staleCopyPrompt).toBeNull();
      expect(roomIds()).toEqual(["t1", "t2", "t3"]);
    });
  });
});

/** The room after a teammate brought t3 back (an undo or a restore) after the deletion at DELETED_AT. */
const RESTORED_AT = "2026-12-02T19:25:00.000Z#peer-c";
const ROOM_T3_RESTORED = planOf(
  task("t1", { label: "Current label" }),
  task("t2"),
  task("t3", { fieldTimestamps: { label: RESTORED_AT, category: RESTORED_AT, start: RESTORED_AT, end: RESTORED_AT } })
);

describe("a copy that deletes a task the cloud brought back since", { timeout: 20000 }, () => {
  it("asks about a stored copy (paired with the room's state) that still deletes it, and writes nothing", async () => {
    seedRoom(ROOM_T3_RESTORED);
    await openTab(roomProject(ROOM_T3_DELETED, ROOM_T3_RESTORED));
    await wait(1400);

    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(tab.sync.staleCopyPrompt?.diff.tasksRemoved).toEqual(["Task t3"]);
    expect(tab.sync.staleCopyPrompt?.diff.tasksAdded).toEqual([]);
    expect(tab.sync.staleCopyPrompt?.diff.tasksModified).toEqual([]);
    expect(roomIds()).toEqual(["t1", "t2", "t3"]);
    expect(roomTombstones()).toBeNull();
    expect(fake.state.transactions).toHaveLength(0);
  });

  it("the room itself refuses it, with its base and without one", async () => {
    seedRoom(ROOM_T3_RESTORED);
    const base = fake.getAt(`rooms/${ROOM_ID}/data`) as JanttData;
    for (const sentBase of [base, undefined]) {
      let err: unknown = null;
      try {
        await saveRoomDataAtomic(ROOM_ID, ROOM_T3_DELETED, alice, sentBase);
      } catch (e) {
        err = e;
      }
      expect(isStaleCopyError(err)).toBe(true);
      expect((err as StaleCopyError).reason).toBe("drops-tasks");
      expect((err as StaleCopyError).droppedTaskIds).toEqual(["t3"]);
    }
    expect(roomIds()).toEqual(["t1", "t2", "t3"]);
    expect(fake.state.updates).toHaveLength(0);
  });

  it("'Keep my changes' deletes it, as the prompt listed", async () => {
    seedRoom(ROOM_T3_RESTORED);
    await openTab(roomProject(ROOM_T3_DELETED, ROOM_T3_RESTORED));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.diff.tasksRemoved).toEqual(["Task t3"]);

    await act(async () => tab.sync.resolveStaleCopy("mine"));
    await wait(300);

    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(roomIds()).toEqual(["t1", "t2"]);
    expect(roomTombstones()?.t3).toBeDefined();
  });

  it("a deletion made on a device whose clock is behind the task's last edit still saves", async () => {
    const ahead = `${new Date(Date.now() + 30 * 60 * 1000).toISOString()}#peer-fast-clock`;
    const room = planOf(task("t1", { label: "Current label" }), task("t2"), task("t3", { label: "Edited", fieldTimestamps: { label: ahead } }));
    seedRoom(room);
    await openTab(roomProject(room));
    await wait(1400);
    await act(async () => {
      tab.editor.handleChartCommit(deleteTasks(tab.editor.parsedData!, ["t3"], `${new Date().toISOString()}#peer`));
    });
    await wait(1400);

    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(roomIds()).toEqual(["t1", "t2"]);
    expect(roomTombstones()?.t3).toBeDefined();
  });
});

describe("undo after the stale-copy prompt", { timeout: 20000 }, () => {
  it("Ctrl+Z after 'Keep my changes' takes back this device's changes only, never a teammate's", async () => {
    // Review probe L.
    await openTab();
    await wait(1400);
    await act(async () => tab.editor.setParsedData(OLD_ALL));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");

    // A teammate adds t4 while the prompt is open.
    await act(async () => {
      await fake.sdk.set(
        { path: `rooms/${ROOM_ID}/data` },
        planOf(task("t1", { label: "Current label" }), task("t2"), task("t3"), task("t4", { label: "Teammate task" }))
      );
    });
    await wait(50);
    await act(async () => tab.sync.resolveStaleCopy("mine"));
    await wait(300);
    expect(roomLabels()).toEqual({ t1: "Old label", t2: "Task t2", t3: "Task t3", t4: "Teammate task" });

    await act(async () => tab.history.undo());
    await wait(1400);

    expect(roomLabels()).toEqual({ t1: "Current label", t2: "Task t2", t3: "Task t3", t4: "Teammate task" });
    expect(roomTombstones()?.t4).toBeUndefined();
    expect(tab.sync.staleCopyPrompt).toBeNull();
  });

  it("Ctrl+Z after Reset does not put back a copy the prompt held", async () => {
    // Review probe M.
    await openTab();
    await wait(1400);
    await act(async () => tab.editor.setParsedData(OLD_ALL));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");

    await act(async () => {
      await tab.sync.resetActiveRoomToServer();
    });
    await wait(1400);
    expect(tab.editor.parsedData?.tasks.map((t) => t.label)).toEqual(["Current label", "Task t2", "Task t3"]);
    expect(snapshots).toContain("Your copy before Reset loaded the cloud copy");
    expect(toasts).toContain("Reset to the room's saved version. Your copy from this device is in Version History.");

    await act(async () => tab.history.undo());
    await wait(1400);

    expect(roomLabels()).toEqual({ t1: "Current label", t2: "Task t2", t3: "Task t3" });
    expect(tab.editor.parsedData?.tasks[0].label).toBe("Current label");
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(7);
  });

  it("Ctrl+Z after Reset brings back only this device's discarded edit, not over a teammate's change", async () => {
    await openTab();
    await wait(1400);
    // A teammate renames t2 while this tab's listener is asleep (no snapshot reaches it).
    const later = `${new Date().toISOString()}#peer-b`;
    fake.setAt(
      `rooms/${ROOM_ID}/data`,
      planOf(task("t1", { label: "Current label" }), task("t2", { label: "Teammate", fieldTimestamps: { label: later } }), task("t3"))
    );
    await act(async () => {
      const cur = tab.editor.parsedData!;
      tab.editor.handleChartCommit({ ...cur, tasks: cur.tasks.map((t) => (t.id === "t3" ? { ...t, label: "Mine" } : t)) });
    });
    // Reset before the edit is saved.
    await act(async () => {
      await tab.sync.resetActiveRoomToServer();
    });
    expect(tab.editor.parsedData?.tasks.map((t) => t.label)).toEqual(["Current label", "Teammate", "Task t3"]);

    await act(async () => tab.history.undo());
    await wait(1400);

    expect(tab.editor.parsedData?.tasks.map((t) => t.label)).toEqual(["Current label", "Teammate", "Mine"]);
    expect(roomLabels()).toEqual({ t1: "Current label", t2: "Teammate", t3: "Mine" });
  });
});

describe("the stale-copy prompt lists only tasks that really differ", { timeout: 20000 }, () => {
  it("not a task whose only difference is a null against a missing value", async () => {
    // Review probe N: deleting t3 clears t2's dependency to null in the editor, while the room
    // (decoded from the database) drops the null.
    seedRoom(planOf(task("t1", { label: "Current label" }), task("t2", { dependsOn: ["t3"] }), task("t3")));
    await openTab(roomProject(fake.getAt(`rooms/${ROOM_ID}/data`) as JanttData));
    await act(async () => {
      tab.editor.handleChartCommit(deleteTasks(tab.editor.parsedData!, ["t3"], `${new Date().toISOString()}#peer`));
    });
    await wait(1400);
    expect(tab.sync.syncStatus).toBe("in-sync");
    const local = tab.editor.parsedData!;
    expect(local.tasks.find((t) => t.id === "t2")?.dependsOn ?? null).toBeNull();

    // Then an older value of t1 reaches the editor (not an edit): refused, and the prompt opens.
    await act(async () =>
      tab.editor.setParsedData({ ...local, tasks: local.tasks.map((t) => (t.id === "t1" ? { ...t, label: "Old label" } : t)) })
    );
    await wait(1400);

    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(tab.sync.staleCopyPrompt?.diff.tasksModified.map((m) => [m.id, m.changedFields])).toEqual([["t1", ["label"]]]);
    expect(tab.sync.staleCopyPrompt?.diff.summary.map((item) => translateNotice(item, translateEnglish)).join(" • ")).toBe("Modified 1 task");
  });
});

describe("other parts of the plan in a stale copy", { timeout: 20000 }, () => {
  /** The room after the adapter added a category, and the board was renamed. */
  const CLOUD = {
    ...CURRENT,
    meta: { title: "Board v2" },
    categories: { dev: { label: "Dev", color: "#22c55e" }, cm: { label: "Coldimail", color: "#000000" } }
  } as JanttData;

  /** A Version History reason and toast of a copy whose other parts the cloud's replaced. */
  const KEPT_SNAPSHOT = "Your copy before the cloud's plan settings, categories, people and notes were kept";
  const KEPT_TOAST =
    "This device's copy had other plan settings, categories, people or notes than the cloud. The cloud's were kept; your copy is in Version History.";

  it("'Keep my changes' on an older copy applies its task changes only: settings and categories stay the cloud's", async () => {
    seedRoom(CLOUD);
    await openTab(roomProject(CLOUD));
    await wait(1400);
    // An older full plan (older label, title and categories) reaches the editor. Its title and
    // categories were set by no edit of this device: the cloud's are kept before the save (the copy
    // goes to Version History), which the room refuses for the older label.
    await act(async () => tab.editor.setParsedData(OLD_ALL));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    expect(tab.editor.parsedData?.meta?.title).toBe("Board v2");
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    expect(toasts).toContain(KEPT_TOAST);

    await act(async () => tab.sync.resolveStaleCopy("mine"));
    await wait(300);

    expect(roomLabels()).toEqual({ t1: "Old label", t2: "Task t2", t3: "Task t3" });
    expect(Object.keys(roomData().categories || {})).toEqual(["dev", "cm"]);
    expect(roomData().meta?.title).toBe("Board v2");
    expect(tab.editor.parsedData?.meta?.title).toBe("Board v2");
  });

  it("'Keep my changes' on a stored copy of unknown origin keeps a category only the cloud has", async () => {
    // Review probe H.
    seedRoom(CLOUD);
    await openTab({ ...roomProject(OLD_ALL), etag: undefined });
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.reason).toBe("unknown-base");
    expect(tab.sync.staleCopyPrompt?.diff.tasksModified.map((m) => m.label)).toEqual(["Old label"]);

    await act(async () => tab.sync.resolveStaleCopy("mine"));
    await wait(300);

    expect(Object.keys(roomData().categories || {})).toEqual(["dev", "cm"]);
    expect(roomData().meta?.title).toBe("Board v2");
    expect(roomLabels()).toEqual({ t1: "Old label", t2: "Task t2", t3: "Task t3" });
    expect(snapshots).toContain("Your copy before Keep my changes (only its task changes were applied)");
    expect(toasts.some((t) => t.startsWith("Saving your task changes. Other changes in your copy"))).toBe(true);
  });

  it("a stored copy that names the cloud's state uploads its task edits, never its older categories or settings", async () => {
    // Review finding 5: a pair stored by an older version of the app (or with another tab's room
    // state). The copy is from before the adapter added a category and the board was renamed, but
    // names the cloud's current state. Its tasks pass every check (its edit of t3 is stamped).
    seedRoom(CLOUD);
    const copy = stampLocalChanges(
      CURRENT,
      planOf(task("t1", { label: "Current label" }), task("t2"), task("t3", { label: "Mine" })),
      { peerId: "peer-alice", nowIso: new Date().toISOString(), syncStatusProgress: false }
    );
    await openTab(roomProject(copy, CLOUD));
    await wait(1400);

    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(roomLabels()).toEqual({ t1: "Current label", t2: "Task t2", t3: "Mine" });
    expect(Object.keys(roomData().categories || {})).toEqual(["dev", "cm"]);
    expect(roomData().meta?.title).toBe("Board v2");
    expect(Object.keys(tab.editor.parsedData?.categories || {})).toEqual(["dev", "cm"]);
    expect(tab.editor.parsedData?.tasks[2].label).toBe("Mine");
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    expect(toasts).toContain(KEPT_TOAST);
    expect(tab.sync.syncStatus).toBe("in-sync");
  });

  it("a stored copy that differs from the cloud's state only in older categories and settings writes nothing", async () => {
    seedRoom(CLOUD);
    await openTab(roomProject(CURRENT, CLOUD));
    await wait(1400);

    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(fake.state.transactions).toHaveLength(0);
    expect(fake.getAt(`rooms/${ROOM_ID}/meta/revision`)).toBe(7);
    expect(Object.keys(roomData().categories || {})).toEqual(["dev", "cm"]);
    expect(tab.editor.parsedData?.meta?.title).toBe("Board v2");
    expect(Object.keys(tab.editor.parsedData?.categories || {})).toEqual(["dev", "cm"]);
    expect(snapshots).toEqual([KEPT_SNAPSHOT]);
    expect(tab.sync.syncStatus).toBe("in-sync");
  });

  describe("real edits of the other parts still save", () => {
    const withOps = (plan: JanttData) =>
      ({ ...plan, categories: { ...plan.categories, ops: { label: "Ops", color: "#123456" } } }) as JanttData;

    it("a category added in the open room", async () => {
      await openTab();
      await wait(1400);
      await act(async () => {
        tab.editor.handleChartCommit(withOps(tab.editor.parsedData!));
      });
      await wait(1400);

      expect(tab.sync.staleCopyPrompt).toBeNull();
      expect(Object.keys(roomData().categories || {})).toEqual(["dev", "ops"]);
      expect(snapshots).toEqual([]);
    });

    it("a category added before a reload, with the room state stored with it", async () => {
      // What a page that went away with unsaved edits leaves (see persistBase): the copy, the room
      // state it was made on, and that state as its merge base, listing the category as this
      // device's edit. Offline, so the edit cannot reach the room before the tab is closed.
      await openTab();
      await wait(1400);
      await act(async () => fake.sdk.set({ path: ".info/connected" }, false));
      await act(async () => {
        tab.editor.handleChartCommit(withOps(tab.editor.parsedData!));
      });
      await wait(1400);
      const copy = tab.editor.parsedData!;
      await act(async () => window.dispatchEvent(new Event("pagehide")));
      await act(async () => root?.unmount());
      root = null;
      expect(Object.keys(roomData().categories || {})).toEqual(["dev"]);

      fake.seed(".info/connected", true);
      await openTab(roomProject(copy, CURRENT));
      await wait(1400);

      expect(tab.sync.staleCopyPrompt).toBeNull();
      expect(Object.keys(roomData().categories || {})).toEqual(["dev", "ops"]);
      expect(snapshots).toEqual([]);
    });
  });
});

describe("Reset in a room", { timeout: 20000 }, () => {
  it("offers no undo when only teammates' changes came in", async () => {
    await openTab();
    await wait(1400);
    const steps = tab.history.pastCount;
    // A teammate renames t2 while this tab's listener is asleep (no snapshot reaches it).
    fake.setAt(`rooms/${ROOM_ID}/data`, planOf(task("t1", { label: "Current label" }), task("t2", { label: "Teammate" }), task("t3")));

    await act(async () => {
      await tab.sync.resetActiveRoomToServer();
    });

    expect(tab.editor.parsedData?.tasks.map((t) => t.label)).toEqual(["Current label", "Teammate", "Task t3"]);
    expect(toasts).toContain("Reset to the room's saved version.");
    expect(toasts.some((t) => t.includes("Ctrl+Z"))).toBe(false);
    expect(tab.history.pastCount).toBe(steps);
  });
});
