/**
 * Composable Timeline Day Shading Rules
 *
 * Allows shading (graying out) any combination of:
 * - Weekends (Sat/Sun) or any custom selection of weekdays (0=Sun..6=Sat)
 * - Odd calendar days of the month (1, 3, 5, ..., 31)
 * - Even calendar days of the month (2, 4, 6, ..., 30)
 * - Month ends (last calendar day of every month, leap-year aware)
 *
 * All enabled rules combine additively (logical OR).
 */

export interface DayShadingConfig {
  /** Master on/off switch. Defaults to true unless legacy `showWeekends: false` is set. */
  enabled?: boolean;
  /** Weekdays to shade using JS Date numbering: 0=Sun, 1=Mon, ..., 6=Sat. */
  weekdays?: number[];
  /** Shade odd-numbered days of the month (1, 3, 5, ..., 31). */
  oddDays?: boolean;
  /** Shade even-numbered days of the month (2, 4, 6, ..., 30). */
  evenDays?: boolean;
  /** Shade the final calendar day of each month (28/29 Feb, 30 Apr/Jun/Sep/Nov, 31 Jan/...). */
  monthEnds?: boolean;
}

export interface NormalizedDayShadingConfig {
  enabled: boolean;
  weekdays: number[];
  oddDays: boolean;
  evenDays: boolean;
  monthEnds: boolean;
}

export const WEEKEND_DAYS: readonly number[] = [0, 6];

/** Display order for weekday picker UI (Monday first, Sunday last). */
export const WEEKDAY_OPTIONS: ReadonlyArray<{
  dow: number;
  letter: string;
  short: string;
  name: string;
}> = [
  { dow: 1, letter: "M", short: "Mon", name: "Monday" },
  { dow: 2, letter: "T", short: "Tue", name: "Tuesday" },
  { dow: 3, letter: "W", short: "Wed", name: "Wednesday" },
  { dow: 4, letter: "T", short: "Thu", name: "Thursday" },
  { dow: 5, letter: "F", short: "Fri", name: "Friday" },
  { dow: 6, letter: "S", short: "Sat", name: "Saturday" },
  { dow: 0, letter: "S", short: "Sun", name: "Sunday" }
];

export const DEFAULT_DAY_SHADING_CONFIG: NormalizedDayShadingConfig = {
  enabled: true,
  weekdays: [0, 6],
  oddDays: false,
  evenDays: false,
  monthEnds: false
};

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Returns the number of days in a calendar month (`month1To12` is 1..12). */
export function daysInUtcMonth(year: number, month1To12: number): number {
  if (month1To12 === 2 && isLeapYear(year)) return 29;
  return DAYS_IN_MONTH[month1To12 - 1] ?? 30;
}

function sanitizeWeekdays(input: unknown): number[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<number>();
  for (const v of input) {
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6) {
      seen.add(v);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

/**
 * Normalizes a partial or legacy day-shading configuration into a canonical object.
 * - Omitted config defaults to Weekends (`[0, 6]`) enabled (or disabled when `legacyShowWeekends === false`).
 * - A partial config specifying only `{ enabled: false }` keeps `[0, 6]` ready for when re-enabled.
 * - A partial config specifying explicit rules (e.g. `{ enabled: true, oddDays: true }`) does not inject weekends.
 */
export function normalizeDayShadingConfig(
  config?: DayShadingConfig | null,
  legacyShowWeekends?: boolean
): NormalizedDayShadingConfig {
  const defaultEnabled = legacyShowWeekends !== false;
  if (!config || typeof config !== "object") {
    return {
      enabled: defaultEnabled,
      weekdays: [...WEEKEND_DAYS],
      oddDays: false,
      evenDays: false,
      monthEnds: false
    };
  }

  const enabled = typeof config.enabled === "boolean" ? config.enabled : defaultEnabled;
  const oddDays = Boolean(config.oddDays);
  const evenDays = Boolean(config.evenDays);
  const monthEnds = Boolean(config.monthEnds);
  const hasExplicitRule =
    Array.isArray(config.weekdays) ||
    config.oddDays !== undefined ||
    config.evenDays !== undefined ||
    config.monthEnds !== undefined;

  const weekdays = Array.isArray(config.weekdays)
    ? sanitizeWeekdays(config.weekdays)
    : hasExplicitRule
    ? []
    : [...WEEKEND_DAYS];

  return { enabled, weekdays, oddDays, evenDays, monthEnds };
}

/** Returns true when shading is enabled and at least one rule is active. */
export function isDayShadingActive(config?: DayShadingConfig | null): boolean {
  const cfg = normalizeDayShadingConfig(config);
  return cfg.enabled && (cfg.weekdays.length > 0 || cfg.oddDays || cfg.evenDays || cfg.monthEnds);
}

/** Structural equality check for normalized or partial DayShadingConfig values. */
export function dayShadingEquals(
  a?: DayShadingConfig | null,
  b?: DayShadingConfig | null
): boolean {
  const na = normalizeDayShadingConfig(a);
  const nb = normalizeDayShadingConfig(b);
  return (
    na.enabled === nb.enabled &&
    na.oddDays === nb.oddDays &&
    na.evenDays === nb.evenDays &&
    na.monthEnds === nb.monthEnds &&
    na.weekdays.length === nb.weekdays.length &&
    na.weekdays.every((d, i) => d === nb.weekdays[i])
  );
}

/** Stable string key suitable for memoization / render signatures. */
export function dayShadingKey(config?: DayShadingConfig | null): string {
  const n = normalizeDayShadingConfig(config);
  return `${n.enabled ? 1 : 0}|${n.weekdays.join(",")}|${n.oddDays ? 1 : 0}|${n.evenDays ? 1 : 0}|${n.monthEnds ? 1 : 0}`;
}

/**
 * Evaluates whether a calendar day should be shaded under the given configuration.
 * `month1To12` is 1..12, `dayOfMonth` is 1..31, `dayOfWeek` is 0 (Sun)..6 (Sat).
 */
export function isDayShaded(
  year: number,
  month1To12: number,
  dayOfMonth: number,
  dayOfWeek: number,
  config: NormalizedDayShadingConfig
): boolean {
  if (!config.enabled) return false;
  if (config.weekdays.length > 0 && config.weekdays.includes(dayOfWeek)) return true;
  if (config.oddDays && dayOfMonth % 2 === 1) return true;
  if (config.evenDays && dayOfMonth % 2 === 0) return true;
  if (config.monthEnds && dayOfMonth === daysInUtcMonth(year, month1To12)) return true;
  return false;
}

/** Convenience evaluator for a UTC Date object. */
export function isUtcDateShaded(date: Date, config: NormalizedDayShadingConfig): boolean {
  if (!config.enabled) return false;
  return isDayShaded(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getUTCDay(),
    config
  );
}

/**
 * Allocation-free conversion from Unix epoch day (0 = 1970-01-01) to civil UTC components.
 * Uses Howard Hinnant's civil-from-days algorithm for 60 FPS canvas loops.
 */
export function isEpochDayShaded(epochDay: number, config: NormalizedDayShadingConfig): boolean {
  if (!config.enabled) return false;
  const dow = (((epochDay + 4) % 7) + 7) % 7;
  if (config.weekdays.length > 0 && config.weekdays.includes(dow)) return true;
  if (!config.oddDays && !config.evenDays && !config.monthEnds) return false;

  const z = epochDay + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const year = y + (month <= 2 ? 1 : 0);

  if (config.oddDays && day % 2 === 1) return true;
  if (config.evenDays && day % 2 === 0) return true;
  if (config.monthEnds && day === daysInUtcMonth(year, month)) return true;
  return false;
}

/** Returns true when both Saturday (6) and Sunday (0) are in `weekdays`. */
export function areWeekendsSelected(config: NormalizedDayShadingConfig): boolean {
  return config.weekdays.includes(0) && config.weekdays.includes(6);
}

/**
 * Toggles Saturday & Sunday together without disturbing any other selected custom weekdays.
 * Automatically enables shading if turning weekends on.
 */
export function toggleWeekendsInConfig(config: DayShadingConfig | null | undefined): NormalizedDayShadingConfig {
  const cur = normalizeDayShadingConfig(config);
  const hasBoth = areWeekendsSelected(cur);
  const nextWeekdays = hasBoth
    ? cur.weekdays.filter((d) => d !== 0 && d !== 6)
    : Array.from(new Set([...cur.weekdays, 0, 6])).sort((a, b) => a - b);
  return { ...cur, enabled: hasBoth ? cur.enabled : true, weekdays: nextWeekdays };
}

/** Toggles a single weekday (0..6) in the configuration. */
export function toggleWeekdayInConfig(
  config: DayShadingConfig | null | undefined,
  dow: number
): NormalizedDayShadingConfig {
  const cur = normalizeDayShadingConfig(config);
  if (!Number.isInteger(dow) || dow < 0 || dow > 6) return cur;
  const exists = cur.weekdays.includes(dow);
  const nextWeekdays = exists
    ? cur.weekdays.filter((d) => d !== dow)
    : [...cur.weekdays, dow].sort((a, b) => a - b);
  return { ...cur, enabled: exists ? cur.enabled : true, weekdays: nextWeekdays };
}

/** Concise human-readable description of active day-shading rules for toolbar captions. */
export function describeDayShading(config?: DayShadingConfig | null): string {
  const cfg = normalizeDayShadingConfig(config);
  if (!cfg.enabled) return "Off — all calendar days appear uniform.";

  const parts: string[] = [];
  const hasWeekends = areWeekendsSelected(cfg);
  const otherWeekdays = WEEKDAY_OPTIONS.filter(
    (opt) => cfg.weekdays.includes(opt.dow) && (!hasWeekends || (opt.dow !== 0 && opt.dow !== 6))
  ).map((opt) => opt.short);

  if (hasWeekends && otherWeekdays.length === 0) {
    parts.push("Weekends (Sat, Sun)");
  } else if (hasWeekends) {
    parts.push(`Weekends + ${otherWeekdays.join(", ")}`);
  } else if (otherWeekdays.length > 0) {
    parts.push(otherWeekdays.join(", "));
  }

  if (cfg.oddDays && cfg.evenDays) {
    parts.push("Odd & Even days (all days)");
  } else if (cfg.oddDays) {
    parts.push("Odd days");
  } else if (cfg.evenDays) {
    parts.push("Even days");
  }

  if (cfg.monthEnds) {
    parts.push("Month ends");
  }

  if (parts.length === 0) {
    return "Enabled — pick any rule or weekday above.";
  }
  return `Shading: ${parts.join(" · ")}`;
}
