// @vitest-environment jsdom
/**
 * A teammate whose clock runs fast, end to end over the in-memory Realtime Database: an older copy
 * must not overwrite a value that teammate stamped, nor bring back a task they deleted, even when
 * their stamps are more than an hour ahead of this device (past the merges' skew limit), while
 * edits, deletions and undo made here on top of such stamps still save.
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

import { useEditorState } from "./useEditorState";
import { useRoomSync } from "./useRoomSync";
import { useDynamicSync } from "./useDynamicSync";
import { useUndoRedo } from "./useUndoRedo";
import { deleteTasks } from "../utils";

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
const roomRevision = () => fake.getAt(`rooms/${ROOM_ID}/meta/revision`);
const liveIds = () => (roomData().tasks || []).filter((t) => !t._deleted).map((t) => t.id);
const roomTask = (id: string) => (roomData().tasks || []).find((t) => t.id === id);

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

/** A stamp `min` minutes from now: past the merges' skew limit (1 h) when `min` is over 60. */
const ahead = (min: number, who = "peer-fast") => `${new Date(Date.now() + min * 60 * 1000).toISOString()}#${who}`;
/** Milliseconds since the epoch of a composite stamp. */
const instant = (stamp: unknown) => Date.parse(String(stamp).split("#")[0]);
const YESTERDAY = ahead(-24 * 60, "peer-a");
const editTask = (plan: JanttData, id: string, patch: Record<string, unknown>) =>
  ({ ...plan, tasks: plan.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }) as JanttData;

describe("an older copy against a teammate whose clock runs fast", { timeout: 30000 }, () => {
  /** The room after the teammate renamed t1 `min` minutes ahead, and a copy from before, stamped yesterday. */
  const fastEdit = (min: number) => ({
    room: planOf(task("t1", { label: "Fast edit", fieldTimestamps: { label: ahead(min) } }), task("t2"), task("t3")),
    stale: planOf(task("t1", { label: "Old label", fieldTimestamps: { label: YESTERDAY } }), task("t2"), task("t3"))
  });

  async function expectRefusedInEditor(room: JanttData, stale: JanttData) {
    seedRoom(room);
    await openTab(roomProject(room));
    await wait(1400);
    await act(async () => tab.editor.setParsedData(stale));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    // Listed against the cloud copy the editor started from (its merge base).
    expect(tab.sync.staleCopyPrompt?.listedFrom).toBe("start");
    expect(roomData()).toEqual(room);
    expect(roomRevision()).toBe(7);
  }

  it("F1 refuses an older value over one stamped 90 min ahead", async () => {
    const { room, stale } = fastEdit(90);
    await expectRefusedInEditor(room, stale);
    expect(roomLabels()).toEqual({ t1: "Fast edit", t2: "Task t2", t3: "Task t3" });
  });

  it("F1b refuses an older value over one stamped 30 min ahead (inside the skew limit)", async () => {
    const { room, stale } = fastEdit(30);
    await expectRefusedInEditor(room, stale);
    expect(roomLabels()).toEqual({ t1: "Fast edit", t2: "Task t2", t3: "Task t3" });
  });

  it("F2 refuses bringing back a task deleted 90 min ahead", async () => {
    const room = { ...planOf(task("t1"), task("t2")), meta: { title: "Board", tombstones: { t3: { deletedAt: ahead(90), entityType: "task" } } } } as JanttData;
    const stale = planOf(task("t1"), task("t2"), task("t3", { fieldTimestamps: { label: YESTERDAY } }));
    await expectRefusedInEditor(room, stale);
    expect(liveIds()).toEqual(["t1", "t2"]);
    expect(Object.keys(roomData().meta?.tombstones || {})).toEqual(["t3"]);
  });

  it("F3 asks about a stored copy (right etag) with an older value than one stamped 90 min ahead, and uploads nothing", async () => {
    const { room, stale } = fastEdit(90);
    seedRoom(room);
    await openTab(roomProject(stale, room));
    await wait(1400);
    expect(tab.sync.staleCopyPrompt?.reason).toBe("older-copy");
    // No merge base was stored with it: listed against the cloud copy.
    expect(tab.sync.staleCopyPrompt?.listedFrom).toBe("cloud");
    expect(fake.state.transactions).toHaveLength(0);
    expect(roomData()).toEqual(room);
  });
});

describe("edits made here on top of a fast teammate's stamps still save", { timeout: 30000 }, () => {
  it("D8 edits, deletes and undoes the deletion of tasks stamped 2 h ahead (past the skew limit)", async () => {
    const far = ahead(120);
    seedRoom(planOf(task("t1", { label: "Current label", fieldTimestamps: { label: far } }), task("t2", { fieldTimestamps: { label: far } }), task("t3")));
    await openTab(roomProject(roomData()));
    await wait(1400);

    await act(async () => {
      tab.editor.handleChartCommit(editTask(tab.editor.parsedData!, "t1", { label: "Edited" }));
    });
    await wait(1400);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(roomLabels()).toEqual({ t1: "Edited", t2: "Task t2", t3: "Task t3" });
    expect(roomRevision()).toBe(8);
    // Stamped just after the value it replaced, not with this device's (earlier) clock.
    expect(instant(roomTask("t1")?.fieldTimestamps?.label)).toBe(instant(far) + 1);

    await act(async () => {
      tab.editor.handleChartCommit(deleteTasks(tab.editor.parsedData!, ["t2"], `${new Date().toISOString()}#peer`));
    });
    await wait(1400);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(liveIds()).toEqual(["t1", "t3"]);
    expect(roomRevision()).toBe(9);
    const tombstone = (roomData().meta?.tombstones as Record<string, { deletedAt?: string }> | undefined)?.t2;
    expect(instant(tombstone?.deletedAt)).toBe(instant(far) + 1);

    await act(async () => tab.history.undo());
    await wait(1400);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(liveIds()).toEqual(["t1", "t2", "t3"]);
    expect(roomRevision()).toBe(10);
    expect(instant(roomTask("t2")?.fieldTimestamps?.label)).toBe(instant(far) + 2);
  });

  it("D9 undoes its own deletion of a task a teammate edited 30 min ahead", async () => {
    seedRoom(planOf(task("t1", { label: "Current label" }), task("t2"), task("t3", { label: "Edited", fieldTimestamps: { label: ahead(30) } })));
    await openTab(roomProject(roomData()));
    await wait(1400);

    await act(async () => {
      tab.editor.handleChartCommit(deleteTasks(tab.editor.parsedData!, ["t3"], `${new Date().toISOString()}#peer`));
    });
    await wait(1400);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(liveIds()).toEqual(["t1", "t2"]);

    await act(async () => tab.history.undo());
    await wait(1400);
    expect(tab.sync.staleCopyPrompt).toBeNull();
    expect(liveIds()).toEqual(["t1", "t2", "t3"]);
    expect(roomLabels().t3).toBe("Edited");
  });
});
