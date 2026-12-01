// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeDayShadingConfig, type DayShadingConfig } from "@jantt/core";
import { ViewToolbar, type ViewportWithAutoColor } from "./ViewToolbar";

function Harness({ initialDayShading }: { initialDayShading?: DayShadingConfig }) {
  const [dayShading, setDayShadingState] = useState(() => normalizeDayShadingConfig(initialDayShading));
  const [rowHeight, setRowHeight] = useState(46);
  const viewport = {
    selectedThemeId: "swiss-light",
    setSelectedThemeId: vi.fn(),
    applyPlanTheme: vi.fn(),
    activeTheme: { id: "swiss-light", name: "Swiss Light", label: "Swiss Light", mode: "light", className: "jantt-theme-light", description: "", vars: {} },
    currentScale: "week",
    setCurrentScale: vi.fn(),
    timeFormat: "12h",
    setTimeFormat: vi.fn(),
    syncTimeFormat: vi.fn(),
    currentDayWidth: 26,
    setCurrentDayWidth: vi.fn(),
    linkRouting: "curved",
    setLinkRouting: vi.fn(),
    rowHeightMode: "custom",
    setRowHeightMode: vi.fn(),
    rowHeight,
    setRowHeight,
    showCriticalPath: false,
    setShowCriticalPath: vi.fn(),
    showBaselines: false,
    setShowBaselines: vi.fn(),
    autoCascade: true,
    setAutoCascade: vi.fn(),
    dayShading,
    setDayShading: (next: DayShadingConfig | ((prev: typeof dayShading) => DayShadingConfig)) =>
      setDayShadingState((prev) => normalizeDayShadingConfig(typeof next === "function" ? next(prev) : next)),
    activeView: "gantt",
    setActiveView: vi.fn()
  } as unknown as ViewportWithAutoColor;

  return (
    <ViewToolbar
      activeView="gantt"
      taskCount={3}
      dateFilter={{
        dateFilterMode: "all",
        setDateFilterMode: vi.fn(),
        dateFilterValue: "",
        setDateFilterValue: vi.fn(),
        dateFilterRangeStart: "",
        setDateFilterRangeStart: vi.fn(),
        dateFilterRangeEnd: "",
        setDateFilterRangeEnd: vi.fn(),
        dateFilterBehavior: "dim",
        setDateFilterBehavior: vi.fn(),
        completedFilterMode: "show",
        setCompletedFilterMode: vi.fn(),
        dateFilterActiveDate: null,
        dateFilterActiveSummary: null,
        isTaskMatchingDateFilter: () => true,
        summaryKpiTasks: []
      } as any}
      people={{
        effectivePeople: [],
        teams: [],
        selectedPersonFilter: "all",
        setSelectedPersonFilter: vi.fn()
      } as any}
      viewport={viewport}
      onOpenAutoSave={vi.fn()}
      onImportJson={vi.fn()}
      onExportJson={vi.fn()}
      onExportCsv={vi.fn()}
    />
  );
}

describe("ViewToolbar Chart Settings popover", () => {
  let host: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    host?.remove();
    root = null;
    host = null;
  });

  it("caps desktop popover height to the viewport with a scrollable body and exposes composable day shading controls", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(<Harness />);
    });

    const settingsBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Settings"));
    expect(settingsBtn).toBeTruthy();

    act(() => {
      settingsBtn!.click();
    });

    const card = host.querySelector<HTMLElement>(".toolbar-settings-card");
    expect(card).toBeTruthy();
    // Viewport-safe max-height CSS variable is computed on open
    expect(card!.style.getPropertyValue("--toolbar-popover-max-h")).toMatch(/^\d+px$/);
    // Header stays outside scrollable body
    const header = card!.querySelector(".toolbar-popover-header");
    const body = card!.querySelector(".toolbar-popover-body");
    expect(header).toBeTruthy();
    expect(body).toBeTruthy();
    expect(body!.contains(header!)).toBe(false);
    // Bottom sections (Baselines + Data & Persistence) live inside the scrollable body
    expect(body!.textContent).toContain("Show Baselines");
    expect(body!.textContent).toContain("Data & Persistence");

    // Composable Day Shading rules: Weekends starts active, combine with Odd Days + Month Ends + Friday
    expect(body!.textContent).toContain("Shading: Weekends (Sat, Sun)");

    const oddBtn = Array.from(body!.querySelectorAll("button")).find((b) => b.textContent === "Odd Days");
    const monthEndBtn = Array.from(body!.querySelectorAll("button")).find((b) => b.textContent === "Month Ends");
    const friBtn = body!.querySelector<HTMLButtonElement>('button[aria-label="Shade Friday"]');
    expect(oddBtn && monthEndBtn && friBtn).toBeTruthy();

    act(() => {
      oddBtn!.click();
      monthEndBtn!.click();
      friBtn!.click();
    });

    expect(body!.textContent).toContain("Shading: Weekends + Fri · Odd days · Month ends");

    // Master toggle turns shading off while keeping layout intact
    const masterToggle = body!.querySelector<HTMLButtonElement>('button[aria-label="Gray Out Days"]');
    act(() => {
      masterToggle!.click();
    });
    expect(masterToggle!.getAttribute("aria-checked")).toBe("false");
    expect(body!.textContent).toContain("Off");

    // Row Height has matching − / + nudge buttons aligned with Day Width
    const incRh = body!.querySelector<HTMLButtonElement>('button[aria-label="Increase row height"]');
    const decRh = body!.querySelector<HTMLButtonElement>('button[aria-label="Decrease row height"]');
    expect(incRh && decRh).toBeTruthy();
    expect(body!.textContent).toContain("46px");
    act(() => incRh!.click());
    expect(body!.textContent).toContain("48px");
    act(() => decRh!.click());
    expect(body!.textContent).toContain("46px");
  });
});
