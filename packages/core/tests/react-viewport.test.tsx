// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Jantt } from "../../react/src/Jantt";
import { JanttData, ViewportOptions } from "../src/types";
import { JanttInstance } from "../src/renderer";

vi.mock("@jantt/core", async () => import("../src/index"));
const data: JanttData = { tasks: [{ id: "a", category: "dev", start: "2026-01-05T14:00", end: "2026-01-05T16:00", label: "Task" }] };
const host = document.createElement("div");
afterEach(() => { host.remove(); vi.restoreAllMocks(); });

it("forwards timeFormat changes to the mounted chart and sends width-only changes directly", () => {
  document.body.appendChild(host);
  const root = createRoot(host);
  let instance: JanttInstance | null = null;
  const onInstance = (next: JanttInstance | null) => { instance = next; };
  const viewport = { dayWidth: 480, timeFormat: "12h" as const, startDate: "2026-01-05", endDate: "2026-01-06" };
  try {
    act(() => root.render(<Jantt data={data} viewport={viewport} onInstance={onInstance} />));
    expect(host.querySelector(".jantt-task-bar")?.getAttribute("aria-description")).toContain("2:00 PM");
    const mounted = instance! as JanttInstance;
    const update = vi.spyOn(mounted, "update");
    const setDayWidth = vi.spyOn(mounted, "setDayWidth");
    act(() => root.render(<Jantt data={data} viewport={{ ...viewport, timeFormat: "24h" }} onInstance={onInstance} />));
    expect(instance).toBe(mounted);
    expect(update).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".jantt-task-bar")?.getAttribute("aria-description")).toContain("14:00");
    const bar = host.querySelector(".jantt-task-bar");
    update.mockClear();
    act(() => root.render(<Jantt data={data} viewport={{ ...viewport, timeFormat: "24h", dayWidth: 600 }} onInstance={onInstance} />));
    expect(setDayWidth).toHaveBeenCalledExactlyOnceWith(600);
    expect(update).not.toHaveBeenCalled();
    expect(host.querySelector(".jantt-task-bar")).toBe(bar);
  } finally {
    act(() => root.unmount());
  }
});

it("forwards composable dayShading updates immediately to the mounted timeline DOM", () => {
  document.body.appendChild(host);
  const root = createRoot(host);
  const plan: JanttData = {
    tasks: [{ id: "s1", category: "dev", start: "2026-10-28", end: "2026-11-03", label: "Sprint" }]
  };
  const baseViewport = {
    dayWidth: 32,
    startDate: "2026-10-28",
    endDate: "2026-11-03",
    dayShading: { enabled: true, weekdays: [0, 6], oddDays: false, evenDays: false, monthEnds: false }
  };
  const shadedWindow = () =>
    Array.from(host.querySelectorAll<HTMLElement>(".jantt-day-cell.is-shaded-day"))
      .map((el) => el.dataset.date!)
      .filter((d) => d >= "2026-10-28" && d <= "2026-11-03");
  const allShadedCount = () => host.querySelectorAll(".jantt-grid-day-col.is-shaded-day").length;
  const allDaysCount = () => host.querySelectorAll(".jantt-day-cell").length;
  try {
    act(() => root.render(<Jantt data={plan} viewport={baseViewport} />));
    expect(shadedWindow()).toEqual(["2026-10-31", "2026-11-01"]);

    // Combine Weekends + Odd Days + Month Ends -> 29 (odd), 31 (sat+odd+monthEnd), 01 (sun+odd), 03 (odd)
    act(() =>
      root.render(
        <Jantt
          data={plan}
          viewport={{
            ...baseViewport,
            dayShading: { enabled: true, weekdays: [0, 6], oddDays: true, evenDays: false, monthEnds: true }
          }}
        />
      )
    );
    expect(shadedWindow()).toEqual(["2026-10-29", "2026-10-31", "2026-11-01", "2026-11-03"]);

    // Add Even Days too -> every single day is shaded
    act(() =>
      root.render(
        <Jantt
          data={plan}
          viewport={{
            ...baseViewport,
            dayShading: { enabled: true, weekdays: [0, 6], oddDays: true, evenDays: true, monthEnds: true }
          }}
        />
      )
    );
    expect(shadedWindow()).toHaveLength(7);
    expect(allShadedCount()).toBe(allDaysCount());

    // Disable shading completely
    act(() =>
      root.render(
        <Jantt
          data={plan}
          viewport={{
            ...baseViewport,
            dayShading: { enabled: false, weekdays: [0, 6], oddDays: true, evenDays: true, monthEnds: true }
          }}
        />
      )
    );
    expect(allShadedCount()).toBe(0);
  } finally {
    act(() => root.unmount());
  }
});

it("forwards viewport.taskSort and viewport.selectedCategories updates immediately to the mounted DOM", () => {
  document.body.appendChild(host);
  const root = createRoot(host);
  const plan: JanttData = {
    categories: {
      eng: { label: "Engineering", color: "#0EA5E9" },
      qa: { label: "QA", color: "#10B981" }
    },
    tasks: [
      { id: "t10", wbs: "10.0", category: "qa", start: "2026-10-01", end: "2026-10-02", label: "Release", progress: 0.9 },
      { id: "t2", wbs: "2.0", category: "eng", start: "2026-10-01", end: "2026-10-08", label: "Build", progress: 0.3 },
      { id: "t1", wbs: "1.1", category: "eng", start: "2026-10-01", end: "2026-10-04", label: "Spec", progress: 0.6 }
    ]
  };
  const rowIds = () =>
    Array.from(host.querySelectorAll<HTMLElement>(".jantt-label-row[data-row-id]")).map((el) => el.dataset.rowId!);
  try {
    act(() =>
      root.render(
        <Jantt data={plan} viewport={{ dayWidth: 32, rowHeight: 40, rowHeightMode: "custom", taskSort: null }} />
      )
    );
    expect(rowIds()).toEqual(["t10", "t2", "t1"]);

    act(() =>
      root.render(
        <Jantt
          data={plan}
          viewport={{
            dayWidth: 32,
            rowHeight: 40,
            rowHeightMode: "custom",
            taskSort: { column: "wbs", direction: "asc" }
          }}
        />
      )
    );
    expect(rowIds()).toEqual(["t1", "t2", "t10"]);

    act(() =>
      root.render(
        <Jantt
          data={plan}
          viewport={{
            dayWidth: 32,
            rowHeight: 40,
            rowHeightMode: "custom",
            taskSort: { column: "wbs", direction: "asc" },
            selectedCategories: ["eng"]
          }}
        />
      )
    );
    expect(rowIds()).toEqual(["t1", "t2"]);

    // Clear category filter and sort
    act(() =>
      root.render(
        <Jantt
          data={plan}
          viewport={{
            dayWidth: 32,
            rowHeight: 40,
            rowHeightMode: "custom",
            taskSort: null,
            selectedCategories: []
          }}
        />
      )
    );
    expect(rowIds()).toEqual(["t10", "t2", "t1"]);
  } finally {
    act(() => root.unmount());
  }
});

it("suppresses stale taskSort echoes from onViewportChange during rapid column sort clicks", () => {
  const host = document.createElement("div");
  host.style.width = "900px";
  host.style.height = "400px";
  document.body.appendChild(host);

  const plan: JanttData = {
    categories: { eng: { label: "Engineering", color: "#0EA5E9" } },
    tasks: [
      { id: "t10", wbs: "10.0", label: "Launch", category: "eng", start: "2026-10-01", end: "2026-10-02" },
      { id: "t2", wbs: "2.0", label: "Build", category: "eng", start: "2026-10-01", end: "2026-10-10" },
      { id: "t1", wbs: "1.1", label: "Design", category: "eng", start: "2026-10-01", end: "2026-10-05" }
    ]
  };

  function ControlledHarness() {
    const [sort, setSort] = React.useState<ViewportOptions["taskSort"]>(null);
    return (
      <Jantt
        data={plan}
        showToolbar={false}
        onViewportChange={(vp) => {
          if ("taskSort" in vp && vp.taskSort !== undefined) setSort(vp.taskSort);
        }}
        viewport={{
          dayWidth: 32,
          rowHeight: 40,
          rowHeightMode: "custom",
          taskSort: sort
        }}
      />
    );
  }

  const root = createRoot(host);
  try {
    act(() => root.render(<ControlledHarness />));
    const rowIds = () =>
      Array.from(host.querySelectorAll<HTMLElement>(".jantt-label-row[data-row-id]")).map((el) => el.dataset.rowId!);

    // Rapid double-click on DAYS (asc -> desc) inside one React batch stays at desc without reverting
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-sort-col="days"]')!.click();
      host.querySelector<HTMLButtonElement>('[data-sort-col="days"]')!.click();
    });
    expect(host.querySelector<HTMLButtonElement>('[data-sort-col="days"]')?.getAttribute("data-sort-dir")).toBe("desc");
    expect(rowIds()).toEqual(["t2", "t1", "t10"]);

    // 3rd click clears back to plan order
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-sort-col="days"]')!.click();
    });
    expect(host.querySelector<HTMLButtonElement>('[data-sort-col="days"]')?.getAttribute("data-sort-dir")).toBe("none");
    expect(rowIds()).toEqual(["t10", "t2", "t1"]);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
