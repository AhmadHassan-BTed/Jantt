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

import { useEditorState } from "./useEditorState";
import { useRoomSync } from "./useRoomSync";
import { useDynamicSync } from "./useDynamicSync";
import { prepareVersionRestore } from "../utils";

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
}
let tab: Tab;
let root: Root | null = null;
const toasts: string[] = [];

/** One browser tab with the room open, wired like App: editor, room sync, cross-tab sync. */
function Harness({ initial }: { initial: SavedProject }) {
  const [projects, setProjects] = useState([initial]);
  const [activeId, setActiveId] = useState(initial.id);
  const editor = useEditorState({ initialJson: JSON.stringify(initial.data, null, 2), initialParsed: initial.data });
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
    showToast: (msg) => toasts.push(msg),
    captureSnapshot: () => {},
    userProfile: alice
  });
  tab = { editor, sync };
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
