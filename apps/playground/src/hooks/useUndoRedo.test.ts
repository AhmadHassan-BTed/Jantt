import { describe, expect, it } from "vitest";
import type { JanttData } from "@jantt/core";
import { applyHistoryEntry, diffPlans } from "./useUndoRedo";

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
