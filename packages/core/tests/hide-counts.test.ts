import { describe, it, expect } from "vitest";
import { validate } from "../src/validator";
import { sanitizePlanForJson } from "../src/share-coder";
import { shouldHideCounts } from "../src/utils";
import { renderToolbar, updateToolbar, type ToolbarProps } from "../src/renderers/toolbar";
import type { JanttData, JanttMeta } from "../src/types";

const plan = (meta: Record<string, unknown>): unknown => ({
  meta: { title: "Board", ...meta },
  categories: { work: { label: "Work", color: "#3B82F6" } },
  tasks: [{ id: "a", name: "A", category: "work", start: "2026-12-01", end: "2026-12-02" }]
});

describe("meta.hideCounts: validator", () => {
  it("accepts true and false", () => {
    for (const value of [true, false]) {
      const result = validate(plan({ hideCounts: value }));
      expect(result.valid).toBe(true);
      expect(result.errors.filter((e) => e.path === "meta.hideCounts")).toEqual([]);
    }
  });

  it("accepts a plan without the key", () => {
    expect(validate(plan({})).valid).toBe(true);
  });

  it("refuses every non-boolean value", () => {
    for (const value of ["true", 1, 0, null, {}, [], "yes"]) {
      const result = validate(plan({ hideCounts: value }));
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.path === "meta.hideCounts" && e.code === "SCHEMA_MISMATCH")).toBe(true);
    }
  });
});

describe("meta.hideCounts: sanitizer", () => {
  it("keeps the switch (true and false)", () => {
    for (const value of [true, false]) {
      const clean = sanitizePlanForJson(plan({ hideCounts: value }) as JanttData);
      expect(clean.meta?.hideCounts).toBe(value);
    }
  });
});

describe("shouldHideCounts", () => {
  it("hides only for view-only viewers of a plan with the switch on", () => {
    const on: JanttMeta = { hideCounts: true };
    expect(shouldHideCounts(on, true)).toBe(true);
    expect(shouldHideCounts(on, false)).toBe(false);
    expect(shouldHideCounts({ hideCounts: false }, true)).toBe(false);
    expect(shouldHideCounts({}, true)).toBe(false);
    expect(shouldHideCounts(undefined, true)).toBe(false);
    // Only the boolean true counts; a stray truthy value never hides.
    expect(shouldHideCounts({ hideCounts: "true" } as unknown as JanttMeta, true)).toBe(false);
  });
});

describe("core toolbar task-count badge", () => {
  const noop = () => {};
  const props = (overrides: Partial<ToolbarProps>): ToolbarProps => ({
    taskCount: 12,
    currentScale: "day",
    currentRouting: "orthogonal" as ToolbarProps["currentRouting"],
    rowHeightMode: "custom",
    rowHeight: 40,
    showCritical: false,
    criticalCount: 4,
    searchQuery: "",
    autoCascade: true,
    dayWidth: 36,
    onDayWidthChange: noop,
    onScaleChange: noop,
    onRoutingChange: noop,
    onRowHeightModeChange: noop,
    onRowHeightChange: noop,
    onCriticalToggle: noop,
    onAutoCascadeToggle: noop,
    onSearchChange: noop,
    ...overrides
  });
  const texts = (toolbar: HTMLElement) => ({
    badge: toolbar.querySelector(".jantt-badge")?.textContent?.trim(),
    critical: toolbar.querySelector(".jantt-critical-btn span")?.textContent?.trim()
  });

  it("shows no number to a view-only chart of a plan that hides counts", () => {
    const toolbar = renderToolbar(props({ readOnly: true, meta: { hideCounts: true } }));
    const { badge, critical } = texts(toolbar);
    expect(badge).toBe("Tasks");
    expect(critical).toBe("Critical Path");
    expect(toolbar.textContent).not.toMatch(/\d+\s*tasks/);
    updateToolbar(toolbar, props({ readOnly: true, meta: { hideCounts: true }, taskCount: 30, criticalCount: 9 }));
    expect(texts(toolbar)).toEqual({ badge: "Tasks", critical: "Critical Path" });
    (toolbar as unknown as { __cleanup?: () => void }).__cleanup?.();
  });

  it("shows counts to an editable chart of the same plan", () => {
    const toolbar = renderToolbar(props({ readOnly: false, meta: { hideCounts: true } }));
    expect(texts(toolbar)).toEqual({ badge: "12 tasks", critical: "Critical Path (4)" });
    (toolbar as unknown as { __cleanup?: () => void }).__cleanup?.();
  });

  it("shows counts to a view-only chart of a plan without the switch", () => {
    const toolbar = renderToolbar(props({ readOnly: true, meta: { title: "x" } }));
    expect(texts(toolbar)).toEqual({ badge: "12 tasks", critical: "Critical Path (4)" });
    updateToolbar(toolbar, props({ readOnly: true, meta: { title: "x" }, taskCount: 13, criticalCount: 5 }));
    expect(texts(toolbar)).toEqual({ badge: "13 tasks", critical: "Critical Path (5)" });
    (toolbar as unknown as { __cleanup?: () => void }).__cleanup?.();
  });
});
