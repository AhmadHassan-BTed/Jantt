// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { JanttData, SnapshotEntry } from "@jantt/core";
import { VersionHistoryModal, describeRestoreEffect } from "./VersionHistoryModal";
import { mergeCommittedTasks, stampLocalChanges } from "../../hooks/useEditorState";
import { prepareVersionRestore } from "../../utils";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // jsdom has no layout: report every element as rendered so focus management sees it.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  document.body.style.overflow = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const render = (ui: React.ReactElement) => act(() => root.render(ui));
const click = (el: Element) => act(() => (el as HTMLElement).click());
const byText = (text: string, selector = "button") =>
  Array.from(document.querySelectorAll<HTMLElement>(selector)).find((el) => el.textContent?.includes(text));

const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  label: `Task ${id}`,
  start: "2026-12-01",
  end: "2026-12-05",
  ...extra
});
const planOf = (tasks: Array<Record<string, unknown>>, extra: Partial<JanttData> = {}): JanttData =>
  ({ meta: { title: "Board" }, tasks, ...extra }) as unknown as JanttData;

/* ------------------------------------------------------------------ */
describe("Version History restore on a shared room", () => {
  const current = planOf([task("t1", { label: "Now" }), task("t2"), task("t3")]);
  const older = planOf([task("t1", { label: "Then" }), task("t4")]);
  const snapshot: SnapshotEntry = {
    id: "s1",
    projectId: "room-room_abc123def0",
    timestamp: "2026-12-01T11:39:12.000Z",
    reason: "Auto-Save",
    data: older,
    taskCount: 2,
    contentHash: "abcdef0123"
  };

  function open(onRestoreSnapshot: (data: JanttData, reason: string) => void, sharedRoomPlan: JanttData | null) {
    render(
      <VersionHistoryModal
        showModal
        setShowModal={() => {}}
        snapshots={[snapshot]}
        currentProjectName="Board"
        onRestoreSnapshot={onRestoreSnapshot}
        onClearHistory={() => {}}
        sharedRoomPlan={sharedRoomPlan}
      />
    );
    click(byText("Restore")!);
  }

  it("shows what changes for everyone first and restores only on confirmation", () => {
    const onRestore = vi.fn();
    open(onRestore, current);
    const dialog = Array.from(document.querySelectorAll('[role="alertdialog"]')).pop()!;
    expect(dialog.textContent).toContain("Restore this version for everyone?");
    expect(dialog.textContent).toContain("removes 2 tasks, changes 1 task and adds 1 task for everyone in this room.");
    const groups = Array.from(dialog.querySelectorAll(".copilot-diff-group-label")).map((g) => g.textContent);
    expect(groups).toEqual(["Removed (2)", "Changed (1)", "Added back (1)"]);
    // Cancel is focused (a restore for everyone is the destructive choice) and changes nothing.
    expect(document.activeElement?.textContent).toBe("Cancel");
    click(dialog.querySelector('[data-action="cancel"]')!);
    expect(onRestore).not.toHaveBeenCalled();

    click(byText("Restore")!);
    click(document.querySelector('[data-action="restore"]')!);
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onRestore.mock.calls[0][0]).toBe(older);
  });

  it("keeps the plain confirmation for local plans", () => {
    open(() => {}, null);
    expect(byText("Restore Version")).toBeTruthy();
    expect(document.body.textContent).not.toContain("for everyone");
  });

  it("describes the effect in one sentence", () => {
    expect(describeRestoreEffect({ tasksAdded: [], tasksModified: [1], tasksRemoved: [] })).toBe("changes 1 task");
    expect(describeRestoreEffect({ tasksAdded: [1], tasksModified: [], tasksRemoved: [1, 2] })).toBe("removes 2 tasks and adds 1 task");
    expect(describeRestoreEffect({ tasksAdded: [], tasksModified: [], tasksRemoved: [] })).toBe("");
  });

  it("is applied as an explicit, stamped edit: removed tasks get tombstones and really go", () => {
    const deletedAt = "2026-12-04T10:00:00.000Z#peer-1";
    const prepared = prepareVersionRestore(
      { ...current, meta: { ...current.meta, revision: 40, tombstones: { gone: { deletedAt: "x", entityType: "task" } } } },
      { ...older, meta: { ...older.meta, revision: 25 } },
      deletedAt
    );
    expect(prepared.tasks.map((t) => t.id)).toEqual(["t1", "t4"]);
    expect(prepared.meta?.revision).toBe(40);
    expect(prepared.meta?.tombstones).toEqual({
      gone: { deletedAt: "x", entityType: "task" },
      t2: { deletedAt, entityType: "task" },
      t3: { deletedAt, entityType: "task" }
    });
    // Through the chart commit path, the two removed tasks are deletions, not a partial update.
    const tasks = mergeCommittedTasks(current.tasks, prepared.tasks, current.meta?.tombstones, prepared.meta?.tombstones);
    expect(tasks.map((t) => t.id)).toEqual(["t1", "t4"]);
    const stamped = stampLocalChanges(current, { ...prepared, tasks }, { peerId: "peer-1", nowIso: "2026-12-04T10:00:00.000Z", syncStatusProgress: false });
    expect(stamped.tasks[0].fieldTimestamps?.label).toBe(deletedAt);
  });
});
