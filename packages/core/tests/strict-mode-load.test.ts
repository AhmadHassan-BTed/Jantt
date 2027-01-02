// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderJantt } from "../src/renderer";
import { resolveSchedule } from "../src/resolver";
import { JanttData, JanttOptions } from "../src/types";

/** B is linked to A but starts before A ends: legal in Strict mode, moved by the cascade. */
function overlappingPlan(autoCascade?: boolean): JanttData {
  return {
    meta: { defaultGapDays: 0, ...(autoCascade === undefined ? {} : { autoCascade }) },
    tasks: [
      { id: "A", category: "dev", start: "2026-03-02", end: "2026-03-13" },
      { id: "B", category: "dev", start: "2026-03-09", end: "2026-03-20", dependsOn: "A" }
    ]
  };
}

const AS_WRITTEN = "2026-03-09";
const CASCADED = "2026-03-13";

describe("Strict mode (autoCascade: false) when a chart loads a plan", () => {
  const charts: ReturnType<typeof renderJantt>[] = [];

  function mount(data: JanttData, options: Partial<JanttOptions> = {}) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const chart = renderJantt(container, data, options);
    charts.push(chart);
    const startOf = (id: string) => chart.getData().tasks.find((t) => t.id === id)?.start;
    const cascadeSwitch = () => container.querySelector<HTMLButtonElement>('[data-switch="auto-cascade"]')!;
    return { chart, startOf, cascadeSwitch };
  }

  afterEach(() => {
    charts.splice(0).forEach((chart) => chart.destroy());
    document.body.innerHTML = "";
  });

  it("keeps the written dates when the plan turns Auto-Cascade off", () => {
    expect(mount(overlappingPlan(false)).startOf("B")).toBe(AS_WRITTEN);
  });

  it("keeps the written dates when the host turns Auto-Cascade off", () => {
    expect(mount(overlappingPlan(), { autoCascade: false }).startOf("B")).toBe(AS_WRITTEN);
    expect(mount(overlappingPlan(), { viewport: { autoCascade: false } }).startOf("B")).toBe(AS_WRITTEN);
  });

  it("still cascades on load by default, and when the host option overrides the plan", () => {
    expect(mount(overlappingPlan()).startOf("B")).toBe(CASCADED);
    expect(mount(overlappingPlan(true)).startOf("B")).toBe(CASCADED);
    expect(mount(overlappingPlan(false), { autoCascade: true }).startOf("B")).toBe(CASCADED);
  });

  it("keeps the dates of a Strict plan that the host edits through update()", () => {
    const { chart, startOf } = mount(overlappingPlan(false));
    const plan = chart.getData();
    chart.update({ ...plan, tasks: plan.tasks.map((t) => (t.id === "A" ? { ...t, end: "2026-03-18" } : t)) });
    expect(startOf("B")).toBe(AS_WRITTEN);
  });

  it("follows each plan's own setting when update() swaps plans", () => {
    const { chart, startOf } = mount(overlappingPlan());
    chart.update(overlappingPlan(false));
    expect(startOf("B")).toBe(AS_WRITTEN);
    chart.update(overlappingPlan());
    expect(startOf("B")).toBe(CASCADED);
  });

  it("follows a plan setting that the host changes in place", () => {
    const plan = overlappingPlan();
    const { chart, startOf } = mount(plan);
    plan.meta!.autoCascade = false;
    chart.update(plan);
    expect(startOf("B")).toBe(AS_WRITTEN);
  });

  it("keeps the toolbar switch and the drawn dates in step after the host's initial option", () => {
    const onCommit = vi.fn();
    const { chart, startOf, cascadeSwitch } = mount(overlappingPlan(), { autoCascade: false, showToolbar: true, onCommit });
    expect(cascadeSwitch().getAttribute("aria-checked")).toBe("false");
    cascadeSwitch().click();
    expect(cascadeSwitch().getAttribute("aria-checked")).toBe("true");
    expect(startOf("B")).toBe(CASCADED);
    expect(onCommit.mock.calls[0][0].tasks[1].start).toBe(CASCADED);

    cascadeSwitch().click();
    chart.update({ ...overlappingPlan(), categories: {} });
    expect(cascadeSwitch().getAttribute("aria-checked")).toBe("false");
    expect(startOf("B")).toBe(AS_WRITTEN);

    chart.update(chart.getData(), { autoCascade: true });
    expect(cascadeSwitch().getAttribute("aria-checked")).toBe("true");
    expect(startOf("B")).toBe(CASCADED);
  });

  it("keeps the host's option over the setting of a plan that update() brings in", () => {
    const strict = mount(overlappingPlan(), { viewport: { autoCascade: false } });
    // A later viewport change replaces the viewport object, which then no longer carries the flag
    strict.chart.update(strict.chart.getData(), { viewport: { scale: "week" } });
    strict.chart.update(overlappingPlan(true));
    expect(strict.startOf("B")).toBe(AS_WRITTEN);

    const cascading = mount(overlappingPlan(), { autoCascade: true });
    cascading.chart.update(overlappingPlan(false));
    expect(cascading.startOf("B")).toBe(CASCADED);
  });

  it("applies the cascade when update() turns Auto-Cascade on", () => {
    const { chart, startOf } = mount(overlappingPlan(), { autoCascade: false });
    chart.update(chart.getData(), { autoCascade: true });
    expect(startOf("B")).toBe(CASCADED);
  });

  it("still reports cycles, duplicate ids, bad dates and locked conflicts on load", () => {
    const onError = vi.fn();
    mount(
      {
        meta: { autoCascade: false, defaultGapDays: 0 },
        tasks: [
          ...overlappingPlan().tasks,
          { id: "A", category: "dev", start: "2026-03-02", end: "2026-03-03" },
          { id: "L", category: "dev", start: "2026-03-10", end: "2026-03-11", dependsOn: "A", locked: true },
          { id: "X", category: "dev", start: "2026-03-02", end: "2026-03-03", dependsOn: "Y" },
          { id: "Y", category: "dev", start: "2026-03-02", end: "2026-03-03", dependsOn: "X" },
          { id: "Z", category: "dev", start: "someday", end: "2026-03-03", dependsOn: "A" }
        ]
      },
      { onError }
    );
    expect(onError).toHaveBeenCalledTimes(1);
    const message: string = onError.mock.calls[0][0].message;
    expect(message).toContain('Duplicate task id(s) "A"');
    expect(message).toContain("Circular dependency");
    expect(message).toContain('Locked task "L" starts 2026-03-10 but its dependencies require 2026-03-13');
    expect(message).toContain('Task(s) "Z" have invalid start/end dates');
  });

  it("measures locked conflicts against the written dates, not cascaded ones", () => {
    const tasks: JanttData["tasks"] = [
      ...overlappingPlan().tasks, // the cascade would move B's end to 2026-03-24
      { id: "L", category: "dev", start: "2026-03-20", end: "2026-03-21", dependsOn: "B", locked: true }
    ];
    const strict: string[] = [];
    expect(resolveSchedule(tasks, { defaultGapDays: 0, autoCascade: false, diagnostics: strict })).toEqual(tasks);
    expect(strict).toEqual([]);

    const cascading: string[] = [];
    resolveSchedule(tasks, { defaultGapDays: 0, diagnostics: cascading });
    expect(cascading).toHaveLength(1);
  });
});
