import { describe, it, expect } from "vitest";
import type { JanttData } from "@jantt/core";
import { stampLocalChanges } from "./useEditorState";

const basePlan = (tasks: JanttData["tasks"]): JanttData => ({
  categories: { eng: { label: "Engineering", color: "#0EA5E9" } },
  tasks
});

describe("stampLocalChanges status and progress sync", () => {
  const opts = {
    peerId: "peer-1",
    nowIso: "2026-11-29T12:00:00.000Z",
    syncStatusProgress: true
  };

  it("auto-adjusts new tasks with 100% progress and stale status to completed", () => {
    const next = stampLocalChanges(
      basePlan([]),
      basePlan([
        {
          id: "t1",
          label: "Ship release",
          category: "eng",
          start: "2026-12-01",
          end: "2026-12-02",
          status: "in-progress",
          progress: 1
        },
        {
          id: "t2",
          label: "Wait on vendor",
          category: "eng",
          start: "2026-12-03",
          end: "2026-12-04",
          status: "on-hold",
          progress: 0.3
        },
        {
          id: "t3",
          label: "Fix regression",
          category: "eng",
          start: "2026-12-05",
          end: "2026-12-06",
          status: "attention-needed",
          progress: 0.6
        }
      ]),
      opts
    );

    expect(next.tasks.find((t) => t.id === "t1")?.status).toBe("completed");
    expect(next.tasks.find((t) => t.id === "t1")?.progress).toBe(1);
    expect(next.tasks.find((t) => t.id === "t2")?.status).toBe("on-hold");
    expect(next.tasks.find((t) => t.id === "t2")?.progress).toBe(0.3);
    expect(next.tasks.find((t) => t.id === "t3")?.status).toBe("attention-needed");
    expect(next.tasks.find((t) => t.id === "t3")?.progress).toBe(0.6);
  });

  it("auto-adjusts existing tasks to completed when progress becomes 1.0 even alongside an older status", () => {
    const prev = basePlan([
      {
        id: "t1",
        label: "Existing task",
        category: "eng",
        start: "2026-12-01",
        end: "2026-12-05",
        status: "attention-needed",
        progress: 0.5
      }
    ]);

    const next = stampLocalChanges(
      prev,
      basePlan([
        {
          id: "t1",
          label: "Existing task",
          category: "eng",
          start: "2026-12-01",
          end: "2026-12-05",
          status: "attention-needed",
          progress: 1
        }
      ]),
      opts
    );

    expect(next.tasks[0].status).toBe("completed");
    expect(next.tasks[0].progress).toBe(1);
  });

  it("heals an already-mismatched 100% task when touched in JSON or UI edits", () => {
    const prev = basePlan([
      {
        id: "t1",
        label: "Old label",
        category: "eng",
        start: "2026-12-01",
        end: "2026-12-05",
        status: "in-progress",
        progress: 1
      }
    ]);

    const next = stampLocalChanges(
      prev,
      basePlan([
        {
          id: "t1",
          label: "Updated label",
          category: "eng",
          start: "2026-12-01",
          end: "2026-12-05",
          status: "in-progress",
          progress: 1
        }
      ]),
      opts
    );

    expect(next.tasks[0].status).toBe("completed");
    expect(next.tasks[0].progress).toBe(1);
  });
});

