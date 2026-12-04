// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { JanttData } from "@jantt/core";
import { applyHistoryEntry, diffPlans, useUndoRedo } from "./useUndoRedo";
import { commandBus } from "../services/bus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useUndoRedo task row-order history", () => {
  it("records pure task array reordering (Apply order) and supports undo and redo while preserving collaborator field edits", () => {
    const before: JanttData = {
      tasks: [
        { id: "a", label: "Alpha", category: "eng", start: "2026-10-01", end: "2026-10-10" },
        { id: "b", label: "Beta", category: "eng", start: "2026-10-01", end: "2026-10-02" },
        { id: "c", label: "Gamma", category: "qa", start: "2026-10-01", end: "2026-10-05" }
      ]
    };
    const after: JanttData = {
      tasks: [before.tasks[1], before.tasks[2], before.tasks[0]]
    };

    const entry = diffPlans(before, after, 1000);
    expect(entry).not.toBeNull();
    expect(entry!.taskOrder).toEqual({
      before: ["a", "b", "c"],
      after: ["b", "c", "a"]
    });

    // Simulate a collaborator editing Beta's label after Apply order
    const editedAfter: JanttData = {
      tasks: after.tasks.map((t) => (t.id === "b" ? { ...t, label: "Beta (edited)" } : t))
    };

    // Undo restores original row order while keeping Beta's newer label intact
    const undone = applyHistoryEntry(editedAfter, entry!, "undo", "2026-10-01T00:00:00Z#peer");
    expect(undone.applied).toBe(1);
    expect(undone.skipped).toBe(0);
    expect(undone.data.tasks.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(undone.data.tasks.find((t) => t.id === "b")?.label).toBe("Beta (edited)");

    // Redo re-applies the sorted order
    const redone = applyHistoryEntry(undone.data, entry!, "redo", "2026-10-01T00:00:01Z#peer");
    expect(redone.applied).toBe(1);
    expect(redone.data.tasks.map((t) => t.id)).toEqual(["b", "c", "a"]);
  });
});

describe("useUndoRedo standalone steps", () => {
  const planWith = (label: string): JanttData => ({
    tasks: [{ id: "a", label, category: "eng", start: "2026-10-01", end: "2026-10-10" }]
  });

  /** Records commits like App, and returns the plan each undo applies. */
  function mountHistory() {
    let api!: ReturnType<typeof useUndoRedo>;
    const applied: JanttData[] = [];
    let current = planWith("Edited");
    function Probe() {
      api = useUndoRedo(current, (data) => {
        applied.push(data);
        current = data;
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    const render = () => act(() => root.render(createElement(Probe)));
    render();
    return {
      get api() {
        return api;
      },
      applied,
      /** The plan the editor shows now (re-rendered, as a commit does). */
      setCurrent: (data: JanttData) => {
        current = data;
        render();
      },
      unmount: () => act(() => root.unmount())
    };
  }

  it("never coalesces a reset (or Keep my changes) with the edit just before it", () => {
    const h = mountHistory();
    act(() => {
      commandBus.emit("LOCAL_COMMIT", { before: planWith("Original"), after: planWith("Edited") });
      // Within the coalescing window, the same field: a reset that discards that edit.
      commandBus.emit("LOCAL_COMMIT", { before: planWith("Edited"), after: planWith("Original"), standalone: true });
    });
    expect(h.api.pastCount).toBe(2);

    h.setCurrent(planWith("Original"));
    act(() => h.api.undo());
    expect(h.applied[h.applied.length - 1]?.tasks[0].label).toBe("Edited");
    h.unmount();
  });

  it("still coalesces ordinary edits of the same field", () => {
    const h = mountHistory();
    act(() => {
      commandBus.emit("LOCAL_COMMIT", { before: planWith("A"), after: planWith("AB") });
      commandBus.emit("LOCAL_COMMIT", { before: planWith("AB"), after: planWith("ABC") });
    });
    expect(h.api.pastCount).toBe(1);
    h.unmount();
  });
});
