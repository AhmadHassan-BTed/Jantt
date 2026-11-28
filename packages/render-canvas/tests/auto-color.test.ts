import { describe, it, expect, vi } from "vitest";
import { CanvasTimelineRenderer } from "../src/canvas-renderer.js";
import type { JanttData } from "@jantt/core";

function createMockContext(): any {
  const ctx: any = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    font: "",
    textAlign: "left",
    textBaseline: "middle",
    filled: [] as string[],
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(() => ctx.filled.push(ctx.fillStyle)),
    strokeRect: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(() => ctx.filled.push(ctx.fillStyle)),
    measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    fillText: vi.fn()
  };
  return ctx;
}

describe("CanvasTimelineRenderer Auto-Color integration", () => {
  it("applies non-destructive Auto-Color lenses and restores saved task.color when turned off", () => {
    const plan: JanttData = {
      categories: { dev: { label: "Dev", color: "#3B82F6" } },
      tasks: [
        { id: "t1", label: "Custom Colored", category: "dev", start: "2020-01-01", end: "2020-01-05", color: "#FF5733" },
        { id: "t2", label: "Future", category: "dev", start: "2099-01-01", end: "2099-01-05" }
      ]
    };

    const renderer = new CanvasTimelineRenderer(plan, { theme: "swiss-dark" });
    const vp = { scrollX: 0, scrollY: 0, width: 1200, height: 400 };

    const manualCtx = createMockContext();
    renderer.render(manualCtx, vp);
    expect(manualCtx.filled).toContain("#FF5733");

    renderer.updateOptions({ autoColor: { strategy: "time", muteCompleted: true } });
    const timeCtx = createMockContext();
    renderer.render(timeCtx, vp);
    expect(timeCtx.filled).toContain("#EF4444"); // overdue t1
    expect(timeCtx.filled).not.toContain("#FF5733");
    expect(plan.tasks[0].color).toBe("#FF5733"); // never mutated

    renderer.updateOptions({ autoColor: { strategy: "off" } });
    const restoredCtx = createMockContext();
    renderer.render(restoredCtx, vp);
    expect(restoredCtx.filled).toContain("#FF5733");
  });
});

