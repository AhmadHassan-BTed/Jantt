// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { JanttData } from "@jantt/core";
import { useDynamicSync } from "./useDynamicSync";
import { getTabInstanceId } from "../room-storage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHANNEL = "jantt_cross_tab_sync";
const hasBroadcastChannel = typeof BroadcastChannel !== "undefined";

function plan(label: string): JanttData {
  return { meta: { title: "Plan" }, tasks: [{ id: "t1", label, start: "2026-01-05", end: "2026-01-09" }] } as JanttData;
}

let root: Root | null = null;
const setParsedData = vi.fn();
let broadcast: ((projectId: string, data: JanttData) => void) | null = null;

function Harness({ data, projectId = "p1" }: { data: JanttData; projectId?: string }) {
  broadcast = useDynamicSync({
    activeProjectId: projectId,
    parsedData: data,
    setParsedData,
    setJsonText: () => {},
    setPeople: () => {},
    setTeams: () => {},
    setValidationResult: () => {}
  }).broadcastLocalChange;
  return null;
}

async function mount(data: JanttData, projectId?: string) {
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Harness data={data} projectId={projectId} />));
}

async function postFromAnotherTab(message: Record<string, unknown>) {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ type: "PLAN_MUTATED", projectId: "p1", timestamp: new Date().toISOString(), ...message });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  channel.close();
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  setParsedData.mockReset();
});

describe.skipIf(!hasBroadcastChannel)("useDynamicSync (cross-tab)", () => {
  it("applies a plan saved in another tab", async () => {
    await mount(plan("Here"));
    await postFromAnotherTab({ senderId: "tab-other", data: plan("There") });
    expect(setParsedData).toHaveBeenCalledTimes(1);
    expect(setParsedData.mock.calls[0][0].tasks[0].label).toBe("There");
  });

  it("ignores echoes of the open plan and its own messages", async () => {
    await mount(plan("Same"));
    await postFromAnotherTab({ senderId: "tab-other", data: plan("Same") });
    await postFromAnotherTab({ senderId: getTabInstanceId(), data: plan("Mine") });
    await postFromAnotherTab({ senderId: "tab-other", projectId: "p2", data: plan("Other plan") });
    expect(setParsedData).not.toHaveBeenCalled();
  });

  it("ignores another tab's copy of a cloud room (rooms sync through the room only)", async () => {
    await mount(plan("Fresh"), "room-room_abc123def0");
    await postFromAnotherTab({ senderId: "tab-stale", projectId: "room-room_abc123def0", data: plan("Old copy") });
    expect(setParsedData).not.toHaveBeenCalled();
  });

  it("never sends a cloud room's plan to other tabs", async () => {
    await mount(plan("Here"), "room-room_abc123def0");
    const received: unknown[] = [];
    const listener = new BroadcastChannel(CHANNEL);
    listener.onmessage = (evt) => received.push(evt.data);
    try {
      await act(async () => {
        broadcast!("room-room_abc123def0", plan("Room plan"));
        broadcast!("p1", plan("Local plan"));
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    } finally {
      listener.close();
    }
    expect(received).toHaveLength(1);
    expect((received[0] as { projectId: string }).projectId).toBe("p1");
  });
});
