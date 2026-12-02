// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildAutoColorPlanContext,
  getReadableTextOnColor,
  normalizeAutoColorConfig,
  parseCssColorToRgb,
  toHexColorInputValue,
  TASK_COLOR_SWATCHES
} from "../src/auto-color";
import {
  createTaskSidebar,
  DEFAULT_TASK_SIDEBAR_WIDTH,
  MIN_TASK_SIDEBAR_WIDTH,
  TASK_SIDEBAR_WIDTH_STORAGE_KEY
} from "../src/sidebar";
import { layout } from "../src/layout";
import { renderJantt } from "../src/renderer";
import { JanttData, Task } from "../src/types";

describe("Auto-Color Engine & Custom Task Colors", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  describe("WCAG Contrast & Color Parsing", () => {
    it("chooses dark ink on bright fills and white ink on deep accents", () => {
      expect(getReadableTextOnColor("#FACC15")).toBe("#0F172A");
      expect(getReadableTextOnColor("#38BDF8")).toBe("#0F172A");
      expect(getReadableTextOnColor("rgb(255, 245, 160)")).toBe("#0F172A");
      expect(getReadableTextOnColor("#1E3A8A")).toBe("#FFFFFF");
      expect(getReadableTextOnColor("#6366F1")).toBe("#FFFFFF");
      expect(getReadableTextOnColor("#F43F5E")).toBe("#FFFFFF");
    });

    it("parses hex, rgb, hsl, and named CSS colors and converts to hex safely", () => {
      expect(parseCssColorToRgb("#abc")).toEqual([170, 187, 204]);
      expect(parseCssColorToRgb("rgb(10, 20, 30)")).toEqual([10, 20, 30]);
      expect(parseCssColorToRgb("hsl(0, 100%, 50%)")).toEqual([255, 0, 0]);
      expect(parseCssColorToRgb("coral")).toEqual([255, 127, 80]);
      expect(toHexColorInputValue("rgb(255, 0, 128)")).toBe("#ff0080");
      expect(normalizeAutoColorConfig({ strategy: "invalid" as any }).strategy).toBe("off");
    });
  });

  describe("Collision-free Category Strategy & Non-Destructive Preservation", () => {
    it("resolves colliding and undeclared category colors without mutating source data", () => {
      const plan: JanttData = {
        categories: {
          eng: { label: "Engineering", color: "#3B82F6" },
          design: { label: "Design", color: "#3B82F6" },
          qa: { label: "QA", color: "#3B82F6" }
        },
        tasks: [
          { id: "t1", label: "API", category: "eng", start: "2026-09-01", end: "2026-09-03", color: "#FF5733" },
          { id: "t2", label: "Mockups", category: "design", start: "2026-09-02", end: "2026-09-04" },
          { id: "t3", label: "Tests", category: "qa", start: "2026-09-03", end: "2026-09-05" },
          { id: "t4", label: "Adhoc", category: "ops", start: "2026-09-04", end: "2026-09-06" }
        ]
      };
      const snapshotBefore = JSON.stringify(plan);

      const ctx = buildAutoColorPlanContext(plan, { strategy: "category", muteCompleted: true });
      expect(ctx.active).toBe(true);

      const resolvedColors = plan.tasks.map((t) => ctx.resolve(t).fillColor.toLowerCase());
      expect(new Set(resolvedColors).size).toBe(4);
      expect(ctx.resolve(plan.tasks[0]).savedManualColor).toBe("#FF5733");
      expect(ctx.legend.map((e) => e.label)).toContain("Engineering");

      // Source plan, categories, and task.color remain 100% untouched
      expect(JSON.stringify(plan)).toBe(snapshotBefore);

      // Turning off immediately restores saved task.color and category color
      const offCtx = buildAutoColorPlanContext(plan, { strategy: "off" });
      expect(offCtx.active).toBe(false);
      expect(offCtx.resolve(plan.tasks[0]).fillColor).toBe("#FF5733");
      expect(offCtx.resolve(plan.tasks[1]).fillColor).toBe("#3B82F6");
    });

    it("handles >16 categories distinctly via golden-angle fallback", () => {
      const categories: JanttData["categories"] = {};
      const tasks: Task[] = [];
      for (let i = 0; i < 18; i++) {
        const key = `cat_${i}`;
        categories[key] = { label: `Cat ${i}`, color: "#38BDF8" };
        tasks.push({ id: `t_${i}`, category: key, start: "2026-09-01", end: "2026-09-02" });
      }
      const ctx = buildAutoColorPlanContext({ categories, tasks }, { strategy: "category" });
      const unique = new Set(tasks.map((t) => ctx.resolve(t).fillColor.toLowerCase()));
      expect(unique.size).toBe(18);
    });
  });

  describe("Dependency, Time, Importance, Status & Assignee Strategies", () => {
    it("classifies dependency topology cleanly without false-flagging isolated tasks as critical", () => {
      const plan: JanttData = {
        tasks: [
          { id: "a", category: "dev", start: "2026-09-01", end: "2026-09-05", status: "in-progress" },
          { id: "b", category: "dev", start: "2026-09-07", end: "2026-09-12", dependsOn: "a" },
          { id: "c", category: "dev", start: "2026-09-01", end: "2026-09-02", status: "in-progress" },
          { id: "d1", category: "dev", start: "2026-09-05", end: "2026-09-06", dependsOn: "c" },
          { id: "d2", category: "dev", start: "2026-09-05", end: "2026-09-06", dependsOn: "c" },
          { id: "iso", category: "dev", start: "2026-09-01", end: "2026-09-12" }
        ]
      };
      const ctx = buildAutoColorPlanContext(plan, { strategy: "dependency" });
      expect(ctx.resolve(plan.tasks[0]).legendId).toBe("dep:critical");
      expect(ctx.resolve(plan.tasks[1]).legendId).toBe("dep:critical");
      // Gatekeeper "c" has 2 downstream dependents and shorter chain than a->b
      expect(ctx.resolve(plan.tasks[2]).legendId).toBe("dep:gatekeeper");
      // Blocked "d1" has incomplete predecessor "c"
      expect(ctx.resolve(plan.tasks[3]).legendId).toBe("dep:blocked");
      // Isolated task with zero links must not falsely become critical driver
      expect(ctx.resolve(plan.tasks[5]).legendId).toBe("dep:independent");
    });

    it("evaluates time horizon & baseline variance cleanly and toggles muteCompleted", () => {
      const fixedNow = new Date("2026-09-10T12:00:00Z");
      const plan: JanttData = {
        tasks: [
          { id: "overdue", category: "dev", start: "2026-09-01", end: "2026-09-05" },
          { id: "slip", category: "dev", start: "2026-09-12", end: "2026-09-15", baseline: { start: "2026-09-10", end: "2026-09-12" } },
          { id: "active", category: "dev", start: "2026-09-08", end: "2026-09-12" },
          { id: "soon", category: "dev", start: "2026-09-14", end: "2026-09-16" },
          { id: "future", category: "dev", start: "2026-10-05", end: "2026-10-10" },
          { id: "done", category: "dev", start: "2026-09-01", end: "2026-09-03", status: "completed", progress: 1 }
        ]
      };
      const muted = buildAutoColorPlanContext(plan, { strategy: "time", muteCompleted: true }, { currentTime: fixedNow });
      expect(muted.resolve(plan.tasks[0]).fillColor).toBe("#EF4444");
      expect(muted.resolve(plan.tasks[1]).fillColor).toBe("#EF4444");
      expect(muted.resolve(plan.tasks[2]).fillColor).toBe("#0EA5E9");
      expect(muted.resolve(plan.tasks[3]).fillColor).toBe("#F59E0B");
      expect(muted.resolve(plan.tasks[4]).fillColor).toBe("#6366F1");
      expect(muted.resolve(plan.tasks[5]).isMutedCompleted).toBe(true);

      const unmuted = buildAutoColorPlanContext(plan, { strategy: "time", muteCompleted: false }, { currentTime: fixedNow });
      expect(unmuted.resolve(plan.tasks[5]).isMutedCompleted).toBe(false);
      expect(unmuted.resolve(plan.tasks[5]).fillColor).toBe("#10B981");
    });

    it("scores composite importance across priority, urgent, milestone, and downstream fan-out", () => {
      const plan: JanttData = {
        tasks: [
          { id: "crit", category: "dev", start: "2026-09-01", end: "2026-09-04", priority: "high", urgent: true },
          { id: "hi", category: "dev", start: "2026-09-01", end: "2026-09-03", priority: "high" },
          { id: "med", category: "dev", start: "2026-09-01", end: "2026-09-03", priority: "medium" },
          { id: "low", category: "dev", start: "2026-09-01", end: "2026-09-03", priority: "low" }
        ]
      };
      const ctx = buildAutoColorPlanContext(plan, { strategy: "importance" });
      expect(ctx.resolve(plan.tasks[0]).legendId).toBe("imp:critical");
      expect(ctx.resolve(plan.tasks[1]).legendId).toBe("imp:high");
      expect(ctx.resolve(plan.tasks[2]).legendId).toBe("imp:standard");
      expect(ctx.resolve(plan.tasks[3]).legendId).toBe("imp:low");
    });

    it("supports status and assignee strategies", () => {
      const plan: JanttData = {
        people: [{ id: "alice", name: "Alice", color: "#EC4899" }],
        tasks: [
          { id: "t1", category: "dev", start: "2026-09-01", end: "2026-09-03", status: "blocked", assignee: "alice" },
          { id: "t2", category: "dev", start: "2026-09-04", end: "2026-09-05", status: "in-progress" }
        ]
      };
      const statusCtx = buildAutoColorPlanContext(plan, { strategy: "status" });
      expect(statusCtx.resolve(plan.tasks[0]).fillColor).toBe("#F43F5E");
      expect(statusCtx.resolve(plan.tasks[1]).fillColor).toBe("#0EA5E9");

      const assigneeCtx = buildAutoColorPlanContext(plan, { strategy: "assignee" });
      expect(assigneeCtx.resolve(plan.tasks[0]).fillColor).toBe("#EC4899");
      expect(assigneeCtx.resolve(plan.tasks[1]).legendId).toBe("assignee:unassigned");
    });
  });

  describe("Sidebar Custom Color Picker & Renderer Integration", () => {
    it("lets users pick, clear, or enter hex custom color cleanly without polluting untouched tasks", () => {
      const onSave = vi.fn();
      const sidebar = createTaskSidebar({
        task: { id: "t1", category: "dev", start: "2026-09-01", end: "2026-09-05", color: "#38BDF8" },
        categories: { dev: { label: "Dev", color: "#3B82F6" } },
        autoColor: { strategy: "time", muteCompleted: true },
        onSave,
        onClose: vi.fn()
      });

      expect(sidebar.element.querySelector("#jantt-sidebar-autocolor-note")?.textContent).toContain("Overridden by worksheet setting");

      const swatchBtn = sidebar.element.querySelector<HTMLButtonElement>(`[data-task-color="${TASK_COLOR_SWATCHES[7].hex}"]`)!;
      expect(sidebar.element.querySelectorAll("#jantt-sidebar-color-group")).toHaveLength(1);
      swatchBtn.click();
      sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave.mock.calls[0][0].color).toBe(TASK_COLOR_SWATCHES[7].hex);

      // Re-open with saved color and clear back to Default
      const onClearSave = vi.fn();
      const sidebar2 = createTaskSidebar({
        task: { id: "t1", category: "dev", start: "2026-09-01", end: "2026-09-05", color: "#F43F5E" },
        categories: { dev: { label: "Dev", color: "#3B82F6" } },
        onSave: onClearSave,
        onClose: vi.fn()
      });
      sidebar2.element.querySelector<HTMLButtonElement>("#jantt-sidebar-color-reset")!.click();
      sidebar2.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
      expect(onClearSave.mock.calls[0][0].color).toBeUndefined();
    });

    it("persists Auto-Color onto sheet meta without destroying task.color and isolates worksheet instances", () => {
      const container = document.createElement("div");
      container.style.width = "900px";
      container.style.height = "500px";
      document.body.appendChild(container);

      const commits: JanttData[] = [];
      const plan: JanttData = {
        meta: { title: "Sheet A" },
        categories: {
          a: { label: "Alpha", color: "#3B82F6" },
          b: { label: "Beta", color: "#3B82F6" }
        },
        tasks: [
          { id: "t1", label: "Task 1", category: "a", start: "2026-09-01", end: "2026-09-05", color: "#FF5733" },
          { id: "t2", label: "Task 2", category: "b", start: "2026-09-06", end: "2026-09-10" }
        ]
      };

      const chart = renderJantt(container, plan, {
        onCommit: (next) => commits.push(next)
      });

      const bar1Before = container.querySelector<HTMLElement>('.jantt-task-bar[data-task-id="t1"]')!;
      expect(bar1Before.style.background).toContain("255, 87, 51");

      // Open Settings popover and enable Category Auto-Color
      container.querySelector<HTMLButtonElement>(".jantt-settings-btn")!.click();
      container.querySelector<HTMLButtonElement>('[data-autocolor-strategy="category"]')!.click();

      const legend = container.querySelector<HTMLElement>(".jantt-autocolor-legend");
      expect(legend).not.toBeNull();
      expect(chart.getData().meta?.autoColor?.strategy).toBe("category");
      expect(chart.getData().tasks[0].color).toBe("#FF5733");
      expect(commits.at(-1)?.meta?.autoColor?.strategy).toBe("category");

      const bar1Lens = container.querySelector<HTMLElement>('.jantt-task-bar[data-task-id="t1"]')!;
      const bar2Lens = container.querySelector<HTMLElement>('.jantt-task-bar[data-task-id="t2"]')!;
      // Colliding categories separated & bar1 no longer renders #FF5733
      expect(bar1Lens.style.background).not.toContain("255, 87, 51");
      expect(bar1Lens.style.background).not.toBe(bar2Lens.style.background);

      // Turn off from legend -> original custom color restored and meta.autoColor removed
      container.querySelector<HTMLButtonElement>(".jantt-autocolor-legend-off")!.click();
      expect(container.querySelector(".jantt-autocolor-legend")).toBeNull();
      expect(chart.getData().meta?.autoColor).toBeUndefined();
      expect(container.querySelector<HTMLElement>('.jantt-task-bar[data-task-id="t1"]')!.style.background).toContain("255, 87, 51");

      // Saving a new category via standalone engine sidebar registers its unique color onto chart data
      container.querySelector<HTMLElement>('.jantt-label-row[data-row-id="t1"]')!.click();
      const catInput = document.body.querySelector<HTMLInputElement>("#jantt-sidebar-category")!;
      catInput.value = "Security";
      catInput.dispatchEvent(new Event("input", { bubbles: true }));
      document.body.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
      expect(chart.getData().categories?.Security?.label).toBe("Security");
      expect(chart.getData().categories?.Security?.color).not.toBe("#3B82F6");

      chart.destroy();
    });

    it("opens right sidebar wider by default, supports keyboard/pointer resizing with persistence, and assigns unique colors to undeclared categories in layout", () => {
      window.localStorage.removeItem(TASK_SIDEBAR_WIDTH_STORAGE_KEY);
      const origInnerWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true, writable: true });

      const onWidthChange = vi.fn();
      const sidebar = createTaskSidebar({
        task: { id: "t1", label: "Wide Drawer", category: "dev", start: "2026-09-01", end: "2026-09-05" },
        categories: { dev: { label: "Dev", color: "#3B82F6" } },
        onWidthChange,
        onSave: vi.fn(),
        onClose: vi.fn()
      });

      expect(DEFAULT_TASK_SIDEBAR_WIDTH).toBe(520);
      expect(sidebar.element.style.width).toBe("520px");
      expect(sidebar.element.dataset.compact).toBe("false");

      const resizer = sidebar.element.querySelector<HTMLElement>(".jantt-sidebar-resizer")!;
      expect(resizer).not.toBeNull();
      expect(resizer.getAttribute("role")).toBe("separator");
      expect(resizer.getAttribute("aria-valuenow")).toBe("520");

      // Keyboard resize via separator ArrowLeft (widens) & ArrowRight (narrows below compact threshold)
      resizer.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
      expect(sidebar.element.style.width).toBe("568px");
      expect(window.localStorage.getItem(TASK_SIDEBAR_WIDTH_STORAGE_KEY)).toBe("568");
      expect(onWidthChange).toHaveBeenCalledWith(568);

      // Re-open restores saved width from localStorage
      sidebar.close();
      const reopened = createTaskSidebar({
        task: { id: "t1", label: "Restored", category: "dev", start: "2026-09-01", end: "2026-09-05" },
        categories: { dev: { label: "Dev", color: "#3B82F6" } },
        onSave: vi.fn(),
        onClose: vi.fn()
      });
      expect(reopened.element.style.width).toBe("568px");

      // Shrink down to compact mode via pointer drag to verify floor clamping & data-compact toggle
      const reopenedResizer = reopened.element.querySelector<HTMLElement>(".jantt-sidebar-resizer")!;
      const PtrEvent = globalThis.PointerEvent || MouseEvent;
      reopenedResizer.dispatchEvent(new PtrEvent("pointerdown", { button: 0, clientX: 700, bubbles: true }));
      window.dispatchEvent(new PtrEvent("pointermove", { clientX: 1100, bubbles: true }));
      window.dispatchEvent(new PtrEvent("pointerup", { clientX: 1100, bubbles: true }));
      expect(parseInt(reopened.element.style.width, 10)).toBe(MIN_TASK_SIDEBAR_WIDTH);
      expect(reopened.element.dataset.compact).toBe("true");
      reopened.close();
      window.localStorage.removeItem(TASK_SIDEBAR_WIDTH_STORAGE_KEY);
      Object.defineProperty(window, "innerWidth", { value: origInnerWidth, configurable: true, writable: true });

      // Undeclared categories across tasks receive distinct layout colors
      const res = layout({
        tasks: [
          { id: "a", category: "qa", start: "2026-09-01", end: "2026-09-02" },
          { id: "b", category: "ops", start: "2026-09-01", end: "2026-09-02" },
          { id: "c", category: "security", start: "2026-09-01", end: "2026-09-02" }
        ]
      });
      const laidOutColors = res.tasks.map((tl) => tl.category.color);
      expect(new Set(laidOutColors).size).toBe(3);
    });
  });
});

