// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { layout } from "../src/layout";
import {
  DEFAULT_TIMELINE_LABELS,
  formatTimelineLabel,
  resolveTimelineLabels,
  resolveIntlLocale,
  formatLocaleNumber,
  createTimelineDateFormatter
} from "../src/timeline-labels";
import { renderTimelineHeader } from "../src/renderers/timeline-header";
import { renderToolbar } from "../src/renderers/toolbar";
import { createTooltipController } from "../src/renderers/tooltip";
import { createTaskSidebar } from "../src/sidebar";
import type { JanttData } from "../src/types";

import de from "../src/locales/de";
import zhCN from "../src/locales/zh-CN";
import { getLocale, listLocales, registerLocale, resolveJanttLocale } from "../src/timeline-locales";

const plan: JanttData = {
  meta: { title: "Localized plan" },
  tasks: [{ id: "a", label: "A", category: "general", start: "2026-09-01", end: "2026-10-15" }]
};

describe("timeline labels", () => {
  it("falls back to English for omitted fields", () => {
    const labels = resolveTimelineLabels({ week: "第{week}周" });
    expect(labels.week).toBe("第{week}周");
    expect(labels.monthsLong).toEqual(DEFAULT_TIMELINE_LABELS.monthsLong);
    expect(resolveTimelineLabels()).toBe(DEFAULT_TIMELINE_LABELS);
  });

  it("resolves packs directly and activates IDs and aliases after registration", () => {
    expect(listLocales().map(({ id }) => id)).toEqual(["en"]);
    expect(resolveJanttLocale("zh-CN")?.id).toBe("en");
    expect(resolveJanttLocale(zhCN)).toBe(zhCN);
    expect(getLocale("zh-CN")).toBeUndefined();

    registerLocale(zhCN);
    expect(getLocale(" ZH-hans-CN ")).toBe(zhCN);
    expect(getLocale("zh-TW")).toBeUndefined();
    expect(listLocales().map(({ id }) => id)).toEqual(["en", "zh-CN"]);
  });

  it("keeps the German pack complete: same keys and placeholders as zh-CN", () => {
    const placeholders = (value: unknown) => [...new Set(String(value).match(/\{\w+\}/g))].sort();
    for (const area of ["labels", "toolbar", "sidebar", "viewer"] as const) {
      const german: Record<string, unknown> = de[area];
      const reference: Record<string, unknown> = zhCN[area];
      expect(Object.keys(german).sort()).toEqual(Object.keys(reference).sort());
      for (const key of Object.keys(reference)) {
        expect(placeholders(german[key]), `${area}.${key}`).toEqual(placeholders(reference[key]));
      }
    }
  });

  it("fills placeholders without touching unknown ones", () => {
    expect(formatTimelineLabel("第{week}周", { week: 36 })).toBe("第36周");
    expect(formatTimelineLabel("{month} {year}", { month: "Sep" })).toBe("Sep {year}");
  });

  it("localizes the header tiers the layout builds", () => {
    const header = layout(plan, { dayWidth: 20, scale: "week", showToday: false }, undefined, zhCN.labels).header;

    expect(header.months.map((m) => m.label)).toEqual(expect.arrayContaining(["2026年9月", "2026年10月"]));
    expect(header.weeks.length).toBeGreaterThan(0);
    expect(header.weeks.every(week => /^第\d+周$/.test(week.label))).toBe(true);
    // 2026-09-01 is a Tuesday.
    expect(header.days.find((d) => d.dateStr === "2026-09-01")?.dayName).toBe("二");
  });

  it("keeps English when no labels are provided", () => {
    const header = layout(plan, { dayWidth: 20, scale: "week", showToday: false }).header;
    expect(header.months.map((m) => m.label)).toContain("September 2026");
    expect(header.weeks[0].label).toMatch(/^Wk \d+$/);
    expect(header.days.find((d) => d.dateStr === "2026-09-01")?.dayName).toBe("Tu");
  });

  it("validates registered packs, normalizes underscores, and guards non-BCP-47 Intl formatting", () => {
    expect(() => registerLocale({ id: " ", nativeLabel: "Empty", labels: {} })).toThrow(/non-empty id/i);
    registerLocale({
      id: "fr",
      nativeLabel: "Français",
      labels: { today: "Aujourd'hui" }
    });
    expect(getLocale("fr-CA")?.id).toBe("fr");
    expect(getLocale("zh_cn")).toBe(zhCN);
    expect(getLocale("zh-TW")).toBeUndefined();

    expect(resolveIntlLocale("custom_non_bcp47_pack")).toBeUndefined();
    expect(formatLocaleNumber(1234, "custom_non_bcp47_pack")).toMatch(/1.?234/);
    const safeFmt = createTimelineDateFormatter("custom_non_bcp47_pack", "24h");
    expect(safeFmt("2026-09-01")).toBe("Sep 1, 2026");
  });

  it("propagates dir, sub-day headers, tooltip variance, toolbar rules, and sidebar controls across packs", () => {
    const hourLayout = layout(plan, { dayWidth: 360, scale: "hour", showToday: true, currentTime: new Date("2026-09-01T10:00Z") }, undefined, zhCN.labels);
    const headerEl = renderTimelineHeader(hourLayout.header, { labels: zhCN.labels, dayWidth: 360, showToday: true, showTodayTag: true });
    expect(headerEl.textContent).toContain("9月");
    expect(headerEl.textContent).toContain("今天");

    const tooltip = createTooltipController();
    tooltip.show(
      {
        id: "t1",
        label: "Task 1",
        category: "dev",
        start: "2026-09-01",
        end: "2026-09-05",
        baseline: { start: "2026-09-01", end: "2026-09-03" },
        tags: ["ops"]
      },
      { label: "Dev", color: "#38BDF8" },
      new MouseEvent("mousemove", { clientX: 10, clientY: 10 }),
      undefined,
      { isAutoColored: true, fillColor: "#38BDF8", strategy: "category", reason: "dev" },
      { ...DEFAULT_TIMELINE_LABELS, ...zhCN.labels, locale: "custom_rtl_pack", dir: "rtl" }
    );
    const card = document.body.querySelector<HTMLElement>(".jantt-hover-card")!;
    expect(card.dir).toBe("rtl");
    expect(card.textContent).toContain("延误 2 天");
    expect(card.textContent).toContain("工作表着色");
    expect(card.textContent).toContain("标签");
    tooltip.hide();

    const toolbarEl = renderToolbar({
      translate: key => zhCN.toolbar[key],
      taskCount: 1,
      currentScale: "day",
      currentRouting: "orthogonal",
      rowHeightMode: "fit",
      rowHeight: 46,
      showCritical: false,
      criticalCount: 0,
      searchQuery: "",
      autoCascade: true,
      autoColor: { strategy: "category", muteCompleted: true },
      dayShading: { enabled: true, weekdays: [0, 6] },
      dayWidth: 36,
      onDayWidthChange: vi.fn(),
      onScaleChange: vi.fn(),
      onRoutingChange: vi.fn(),
      onRowHeightModeChange: vi.fn(),
      onRowHeightChange: vi.fn(),
      onCriticalToggle: vi.fn(),
      onAutoCascadeToggle: vi.fn(),
      onSearchChange: vi.fn()
    });
    expect(toolbarEl.textContent).toContain("工作表视图着色");
    expect(toolbarEl.textContent).toContain("灰显：周末（周六、周日）");

    const sidebar = createTaskSidebar({
      locale: "custom_rtl_pack",
      intlLocale: "fr-FR",
      dir: "rtl",
      translate: key => zhCN.sidebar[key],
      task: { id: "t1", label: "Task", category: "dev", start: "2026-09-01", end: "2026-09-02" },
      categories: {},
      onSave: vi.fn(),
      onClose: vi.fn(),
      onAddNote: vi.fn()
    });
    const dialog = sidebar.element.closest<HTMLElement>("[role=dialog]")!;
    expect(dialog.dir).toBe("rtl");
    expect(sidebar.element.textContent).toContain("全天（可选时间）");
    expect(sidebar.element.textContent).toContain("任务笔记");
    expect(sidebar.element.textContent).toContain("添加笔记");
    sidebar.close();
  });

  it("auto-discovers built-in locales in dist/locales-manifest.json after build", () => {
    const manifestPath = path.resolve(import.meta.dirname, "../dist/locales-manifest.json");
    if (!fs.existsSync(manifestPath)) return;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, { id: string; file: string; aliases?: string[] }>;
    expect(manifest["zh-cn"]).toMatchObject({
      id: "zh-CN",
      file: "zh-CN.js",
      aliases: ["zh", "zh-Hans"]
    });
  });
});
