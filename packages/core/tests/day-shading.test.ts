// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import {
  DEFAULT_DAY_SHADING_CONFIG,
  areWeekendsSelected,
  daysInUtcMonth,
  describeDayShading,
  isDayShaded,
  isEpochDayShaded,
  isUtcDateShaded,
  layout,
  normalizeDayShadingConfig,
  renderJantt,
  toggleWeekdayInConfig,
  toggleWeekendsInConfig,
  type JanttData
} from "../src/index";

const DAY_MS = 86400000;

function utcDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function epochDay(iso: string): number {
  return Math.floor(utcDate(iso).getTime() / DAY_MS);
}

describe("Day Shading rules", () => {
  it("normalizes omitted, legacy, and partial configurations predictably", () => {
    expect(normalizeDayShadingConfig()).toEqual(DEFAULT_DAY_SHADING_CONFIG);
    expect(normalizeDayShadingConfig(undefined, false)).toEqual({
      enabled: false,
      weekdays: [0, 6],
      oddDays: false,
      evenDays: false,
      monthEnds: false
    });
    // Explicit rule without weekdays must not silently add weekends
    expect(normalizeDayShadingConfig({ enabled: true, oddDays: true })).toEqual({
      enabled: true,
      weekdays: [],
      oddDays: true,
      evenDays: false,
      monthEnds: false
    });
    // Sanitizes out-of-range / duplicate weekdays
    expect(normalizeDayShadingConfig({ enabled: true, weekdays: [6, 1, 6, 99, -1, 1.5] }).weekdays).toEqual([1, 6]);
  });

  it("handles month lengths including leap years accurately", () => {
    expect(daysInUtcMonth(2024, 2)).toBe(29);
    expect(daysInUtcMonth(2026, 2)).toBe(28);
    expect(daysInUtcMonth(2000, 2)).toBe(29);
    expect(daysInUtcMonth(2100, 2)).toBe(28);
    expect(daysInUtcMonth(2026, 4)).toBe(30);
    expect(daysInUtcMonth(2026, 10)).toBe(31);
  });

  it("evaluates weekends, odd days, even days, month ends, custom weekdays, and combinations identically across UTC Date and epochDay", () => {
    const configs = [
      normalizeDayShadingConfig({ enabled: false, weekdays: [0, 6], oddDays: true, evenDays: true, monthEnds: true }),
      normalizeDayShadingConfig({ enabled: true, weekdays: [0, 6] }),
      normalizeDayShadingConfig({ enabled: true, weekdays: [5, 6] }),
      normalizeDayShadingConfig({ enabled: true, oddDays: true }),
      normalizeDayShadingConfig({ enabled: true, evenDays: true }),
      normalizeDayShadingConfig({ enabled: true, monthEnds: true }),
      normalizeDayShadingConfig({ enabled: true, weekdays: [0, 6], monthEnds: true }),
      normalizeDayShadingConfig({ enabled: true, weekdays: [5], oddDays: true, monthEnds: true })
    ];

    const sampleDates = [
      "2024-02-28", // Wed, even, not leap month end
      "2024-02-29", // Thu, odd, leap Feb month end
      "2026-02-28", // Sat, even, non-leap Feb month end
      "2026-04-30", // Thu, even, 30-day month end
      "2026-10-31", // Sat, odd, 31-day month end
      "2026-11-01", // Sun, odd
      "2026-11-02", // Mon, even
      "2026-11-06"  // Fri, even
    ];

    for (const cfg of configs) {
      for (const iso of sampleDates) {
        const d = utcDate(iso);
        const byDate = isUtcDateShaded(d, cfg);
        const byParts = isDayShaded(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay(), cfg);
        const byEpoch = isEpochDayShaded(epochDay(iso), cfg);
        expect(byEpoch).toBe(byDate);
        expect(byParts).toBe(byDate);
      }
    }

    // Specific spot checks
    const monthEnds = normalizeDayShadingConfig({ enabled: true, monthEnds: true });
    expect(isUtcDateShaded(utcDate("2024-02-28"), monthEnds)).toBe(false);
    expect(isUtcDateShaded(utcDate("2024-02-29"), monthEnds)).toBe(true);
    expect(isUtcDateShaded(utcDate("2026-02-28"), monthEnds)).toBe(true);
    expect(isUtcDateShaded(utcDate("2026-04-30"), monthEnds)).toBe(true);
    expect(isUtcDateShaded(utcDate("2026-10-31"), monthEnds)).toBe(true);

    const oddAndWeekends = normalizeDayShadingConfig({ enabled: true, weekdays: [0, 6], oddDays: true });
    expect(isUtcDateShaded(utcDate("2026-11-02"), oddAndWeekends)).toBe(false); // Mon 2 (even, weekday)
    expect(isUtcDateShaded(utcDate("2026-11-03"), oddAndWeekends)).toBe(true);  // Tue 3 (odd)
    expect(isUtcDateShaded(utcDate("2026-11-07"), oddAndWeekends)).toBe(true);  // Sat 7 (weekend + odd)
    expect(isUtcDateShaded(utcDate("2026-11-08"), oddAndWeekends)).toBe(true);  // Sun 8 (weekend + even)

    const disabled = normalizeDayShadingConfig({ enabled: false, weekdays: [0, 6], oddDays: true });
    expect(isUtcDateShaded(utcDate("2026-11-07"), disabled)).toBe(false);
  });

  it("toggles weekends without disturbing other custom weekdays and describes active combinations", () => {
    let cfg = normalizeDayShadingConfig({ enabled: true, weekdays: [5] }); // Fri
    expect(areWeekendsSelected(cfg)).toBe(false);

    cfg = toggleWeekendsInConfig(cfg); // Adds Sat+Sun, keeps Fri
    expect(cfg.weekdays).toEqual([0, 5, 6]);
    expect(areWeekendsSelected(cfg)).toBe(true);
    expect(describeDayShading(cfg)).toBe("Shading: Weekends + Fri");

    cfg = toggleWeekendsInConfig(cfg); // Removes Sat+Sun, keeps Fri
    expect(cfg.weekdays).toEqual([5]);
    expect(areWeekendsSelected(cfg)).toBe(false);

    cfg = toggleWeekdayInConfig(cfg, 6); // Fri + Sat
    expect(cfg.weekdays).toEqual([5, 6]);
    expect(describeDayShading({ ...cfg, monthEnds: true })).toBe("Shading: Fri, Sat · Month ends");
    expect(describeDayShading({ enabled: true, oddDays: true, monthEnds: true })).toBe("Shading: Odd days · Month ends");
    expect(describeDayShading({ enabled: false, weekdays: [0, 6] })).toContain("Off");
  });

  it("sets HeaderDay.isShaded from dayShading while keeping HeaderDay.isWeekend strictly Sat/Sun", () => {
    const data: JanttData = {
      tasks: [{ id: "t1", label: "Sprint", category: "dev", start: "2026-10-28", end: "2026-11-03" }]
    };
    const res = layout(data, {
      dayWidth: 32,
      startDate: "2026-10-28",
      endDate: "2026-11-03",
      dayShading: { enabled: true, weekdays: [], monthEnds: true }
    });

    const oct31 = res.header.days.find((d) => d.dateStr === "2026-10-31")!;
    const nov01 = res.header.days.find((d) => d.dateStr === "2026-11-01")!;
    expect(oct31.isWeekend).toBe(true);  // Saturday
    expect(oct31.isShaded).toBe(true);   // Month end
    expect(nov01.isWeekend).toBe(true);  // Sunday stays isWeekend=true
    expect(nov01.isShaded).toBe(false);  // Not shaded under monthEnds-only rule
  });
});

describe("Day Shading DOM rendering", () => {
  let host: HTMLDivElement | null = null;

  afterEach(() => {
    host?.remove();
    host = null;
  });

  it("applies and updates .is-shaded-day on header cells and grid columns in place", () => {
    host = document.createElement("div");
    host.style.width = "1000px";
    host.style.height = "400px";
    document.body.appendChild(host);

    const data: JanttData = {
      tasks: [{ id: "a", label: "Work", category: "dev", start: "2026-10-28", end: "2026-11-03", progress: 0.5 }]
    };

    const instance = renderJantt(host, data, {
      showToolbar: false,
      viewport: {
        dayWidth: 32,
        startDate: "2026-10-28",
        endDate: "2026-11-03",
        dayShading: { enabled: true, weekdays: [0, 6] }
      }
    });

    const shadedHeaderDates = () =>
      Array.from(host!.querySelectorAll<HTMLElement>(".jantt-day-cell.is-shaded-day"))
        .map((el) => el.dataset.date!)
        .filter((d) => d >= "2026-10-28" && d <= "2026-11-03");
    const shadedGridCount = () => host!.querySelectorAll(".jantt-grid-day-col.is-shaded-day").length;
    const totalShadedHeaders = () => host!.querySelectorAll(".jantt-day-cell.is-shaded-day").length;

    expect(shadedHeaderDates()).toEqual(["2026-10-31", "2026-11-01"]);
    expect(shadedGridCount()).toBe(totalShadedHeaders());

    // Switch to Even Days + Month Ends (28, 30, 31, 02)
    instance.update(data, {
      viewport: {
        dayShading: { enabled: true, weekdays: [], evenDays: true, monthEnds: true }
      }
    });
    expect(shadedHeaderDates()).toEqual(["2026-10-28", "2026-10-30", "2026-10-31", "2026-11-02"]);
    expect(shadedGridCount()).toBe(totalShadedHeaders());

    // Turn shading off completely
    instance.update(data, {
      viewport: {
        dayShading: { enabled: false, weekdays: [0, 6] }
      }
    });
    expect(totalShadedHeaders()).toBe(0);
    expect(shadedGridCount()).toBe(0);

    instance.destroy();
  });
});
