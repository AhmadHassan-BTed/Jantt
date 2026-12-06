// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { JanttData } from "@jantt/core";
import type { SavedProject } from "../types";
import { loadSavedProjects, updateStoredProjects } from "../utils";
import { useProjectState } from "./useProjectState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => {};
const plan = (label: string): JanttData =>
  ({ meta: { title: "Plan" }, tasks: [{ id: "t1", label, start: "2026-01-05", end: "2026-01-09" }] }) as JanttData;

const ROOM_PROJECT: SavedProject = {
  id: "room-room_abc123def0",
  name: "Room",
  updatedAt: "",
  data: plan("Room copy"),
  source: "room",
  roomId: "room_abc123def0",
  role: "collaborator",
  // Values another tab's acknowledgement wrote to storage.
  etag: "other-tab-etag",
  revision: 9
};
const LOCAL_PROJECT: SavedProject = { id: "local-1", name: "Local", updatedAt: "", data: plan("Local") };

let root: Root | null = null;
let save: ((id: string, data: JanttData) => boolean) | null = null;

function Harness({ getRoomSyncState }: { getRoomSyncState?: (id: string) => { etag: string | null; revision: number } | null }) {
  const project = useProjectState({
    initialProjects: [ROOM_PROJECT, LOCAL_PROJECT],
    initialActiveId: ROOM_PROJECT.id,
    parsedData: ROOM_PROJECT.data,
    setJsonText: noop,
    setParsedData: noop,
    setValidationResult: noop,
    setPeople: noop,
    setTeams: noop,
    setCurrentScale: noop,
    setShowCriticalPath: noop,
    setShowBaselines: noop,
    showToast: noop,
    getRoomSyncState
  });
  save = project.saveProjectData;
  return null;
}

async function mount(getRoomSyncState?: (id: string) => { etag: string | null; revision: number } | null) {
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Harness getRoomSyncState={getRoomSyncState} />));
}

const stored = (id: string) => loadSavedProjects().find((p) => p.id === id);

beforeEach(() => {
  localStorage.clear();
  updateStoredProjects(() => [ROOM_PROJECT, LOCAL_PROJECT]);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

describe("saveProjectData for cloud room plans", () => {
  it("stores the data with this tab's own acknowledged etag and revision, not the stored ones", async () => {
    await mount(() => ({ etag: "this-tab-etag", revision: 4 }));
    await act(async () => {
      save!(ROOM_PROJECT.id, plan("Edited here"));
    });
    expect(stored(ROOM_PROJECT.id)).toMatchObject({ etag: "this-tab-etag", revision: 4 });
    expect(stored(ROOM_PROJECT.id)?.data.tasks[0].label).toBe("Edited here");
  });

  it("clears the pair when this tab acknowledged nothing for the room", async () => {
    await mount(() => null);
    await act(async () => {
      save!(ROOM_PROJECT.id, plan("Edited here"));
    });
    expect(stored(ROOM_PROJECT.id)?.etag).toBeUndefined();
    expect(stored(ROOM_PROJECT.id)?.data.tasks[0].label).toBe("Edited here");
  });

  it("leaves local plans, and callers without room sync, as before", async () => {
    await mount(() => ({ etag: "this-tab-etag", revision: 4 }));
    await act(async () => {
      save!(LOCAL_PROJECT.id, plan("Local edit"));
    });
    expect(stored(LOCAL_PROJECT.id)?.etag).toBeUndefined();
    await act(async () => root?.unmount());

    await mount(undefined);
    await act(async () => {
      save!(ROOM_PROJECT.id, plan("No room sync"));
    });
    expect(stored(ROOM_PROJECT.id)).toMatchObject({ etag: "other-tab-etag", revision: 9 });
  });
});
