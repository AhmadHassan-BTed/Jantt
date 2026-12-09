import {
  AutoColorConfig,
  AutoColorStrategy,
  CriticalPathResult,
  JanttData,
  Task
} from "./types";
import { DEFAULT_CATEGORY, DEFAULT_GAP_DAYS } from "./constants";
import { calculateCriticalPath } from "./cpm";
import { getTaskDependencyRelations } from "./dependencies";
import {
  diffDays,
  getDatePart,
  getTodayISODate,
  hasTimeComponent,
  isValidISODate,
  MINUTES_PER_DAY,
  toTaskEndEpochMinutes
} from "./date-math";
import {
  createCollisionFreeColorPicker,
  parseCssColorToRgb,
  toHexColorInputValue
} from "./color-palette";
import { getTaskStatusMeta, WORKFLOW_STATUS_OPTIONS } from "./status";
import { resolveTaskAssignee } from "./team-resolver";
import { isTaskDone, sanitizeCssColor } from "./utils";
import { formatResolvedStatusLabel, getLogicStatus, getStatusRegistry, resolveTaskStatus } from "./custom-status";

export { parseCssColorToRgb, toHexColorInputValue };

export interface AutoColorStrategyMeta {
  id: AutoColorStrategy;
  label: string;
  shortLabel: string;
  description: string;
}

export const AUTO_COLOR_STRATEGIES: ReadonlyArray<AutoColorStrategyMeta> = [
  {
    id: "off",
    label: "Manual (Saved Colors)",
    shortLabel: "Manual",
    description: "Displays each task's custom color or category color."
  },
  {
    id: "category",
    label: "By Category",
    shortLabel: "Category",
    description: "Assigns a distinct collision-free color per category."
  },
  {
    id: "dependency",
    label: "By Dependencies",
    shortLabel: "Dependencies",
    description: "Highlights critical chain drivers, blocked tasks, and downstream bottlenecks."
  },
  {
    id: "time",
    label: "By Time Horizon",
    shortLabel: "Time",
    description: "Colors overdue/slipping, active today, starting soon, and future runway."
  },
  {
    id: "importance",
    label: "By Importance",
    shortLabel: "Importance",
    description: "Scores priority, urgent flags, milestones, criticality, and downstream fan-out."
  },
  {
    id: "status",
    label: "By Workflow Status",
    shortLabel: "Status",
    description: "Colors tasks using canonical workflow status semantics."
  },
  {
    id: "assignee",
    label: "By Assignee",
    shortLabel: "Assignee",
    description: "Assigns a distinct color per task owner or team."
  }
];

export const TASK_COLOR_SWATCHES: ReadonlyArray<{ hex: string; name: string }> = [
  { hex: "#38BDF8", name: "Sky" },
  { hex: "#6366F1", name: "Indigo" },
  { hex: "#8B5CF6", name: "Violet" },
  { hex: "#10B981", name: "Emerald" },
  { hex: "#14B8A6", name: "Teal" },
  { hex: "#F59E0B", name: "Amber" },
  { hex: "#F97316", name: "Orange" },
  { hex: "#F43F5E", name: "Rose" },
  { hex: "#EC4899", name: "Pink" },
  { hex: "#64748B", name: "Slate" }
];

export const DEFAULT_AUTO_COLOR_CONFIG: Readonly<Required<AutoColorConfig>> = {
  strategy: "off",
  muteCompleted: true,
  soonDays: 7
};

export const MUTED_COMPLETED_COLOR = "#64748B";

const VALID_STRATEGIES = new Set<AutoColorStrategy>(AUTO_COLOR_STRATEGIES.map((s) => s.id));
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface AutoColorLegendEntry {
  id: string;
  label: string;
  color: string;
  count: number;
}

export interface ResolvedTaskVisualColor {
  /** Resolved CSS fill color for bars, dots, canvas items, and card accents. */
  fillColor: string;
  /** Accessible foreground label text color (`#FFFFFF` or `#0F172A`). */
  textColor: string;
  /** True when an Auto-Color lens replaced manual coloring for this task. */
  isAutoColored: boolean;
  /** True when finished task is intentionally dimmed/muted by Auto-Color. */
  isMutedCompleted: boolean;
  /** Underlying `task.color` if explicitly set on the task (always preserved intact). */
  savedManualColor?: string;
  /** What the task color resolves to when Auto-Color is off (`task.color ?? category.color`). */
  manualColor: string;
  /** Active strategy that produced this resolution. */
  strategy: AutoColorStrategy;
  /** Legend tier/bucket identifier. */
  legendId: string;
  /** Human-readable tier/bucket label. */
  legendLabel: string;
  /** Concise explanation for tooltips and detail panes. */
  reason: string;
}

export interface AutoColorPlanContext {
  config: Required<AutoColorConfig>;
  active: boolean;
  resolve: (task: Task, fallbackColor?: string) => ResolvedTaskVisualColor;
  legend: AutoColorLegendEntry[];
}

export interface BuildAutoColorContextOptions {
  criticalResult?: CriticalPathResult;
  currentTime?: Date;
  fallbackColor?: string;
}

/** Validates and normalizes an Auto-Color configuration object cleanly. */
export function normalizeAutoColorConfig(input: unknown): Required<AutoColorConfig> {
  if (typeof input === "string") {
    const trimmed = input.trim().toLowerCase() as AutoColorStrategy;
    return {
      ...DEFAULT_AUTO_COLOR_CONFIG,
      strategy: VALID_STRATEGIES.has(trimmed) ? trimmed : "off"
    };
  }
  if (!input || typeof input !== "object") {
    return { ...DEFAULT_AUTO_COLOR_CONFIG };
  }
  const raw = input as Record<string, unknown>;
  const rawStrategy = typeof raw.strategy === "string" ? (raw.strategy.trim().toLowerCase() as AutoColorStrategy) : "off";
  const strategy: AutoColorStrategy = VALID_STRATEGIES.has(rawStrategy) ? rawStrategy : "off";
  const muteCompleted = typeof raw.muteCompleted === "boolean" ? raw.muteCompleted : true;
  const rawSoon = typeof raw.soonDays === "number" && Number.isFinite(raw.soonDays) ? Math.round(raw.soonDays) : 7;
  const soonDays = Math.max(1, Math.min(90, rawSoon));
  return { strategy, muteCompleted, soonDays };
}

/** Returns true when Auto-Color is actively overriding manual colors. */
export function isAutoColorActive(config?: AutoColorConfig | null): boolean {
  return Boolean(config && VALID_STRATEGIES.has(config.strategy) && config.strategy !== "off");
}

/**
 * WCAG relative luminance text contrast selector: picks dark slate `#0F172A` on bright fills
 * and `#FFFFFF` on medium/deep accents.
 */
export function getReadableTextOnColor(backgroundColor: string, fallbackText = "#FFFFFF"): string {
  const rgb = parseCssColorToRgb(backgroundColor);
  if (!rgb) return fallbackText;
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
  return lum > 0.4 ? "#0F172A" : "#FFFFFF";
}

function buildCategoryColorMap(data: JanttData): Map<string, { color: string; label: string }> {
  const categories = data.categories || {};
  const entries = new Map<string, { declaredColor?: string; label: string }>();

  for (const [key, cat] of Object.entries(categories)) {
    if (!key || UNSAFE_KEYS.has(key)) continue;
    const label = typeof cat?.label === "string" && cat.label.trim() ? cat.label.trim() : key;
    entries.set(key, { declaredColor: sanitizeCssColor(cat?.color), label });
  }

  for (const task of data.tasks || []) {
    if (!task || task._deleted || typeof task.category !== "string") continue;
    const raw = task.category.trim();
    if (!raw || UNSAFE_KEYS.has(raw) || entries.has(raw)) continue;
    entries.set(raw, { label: raw });
  }

  const picker = createCollisionFreeColorPicker();
  const result = new Map<string, { color: string; label: string }>();
  const needsAllocation: Array<[string, string]> = [];

  // First pass: preserve declared category colors that are non-empty and collision-free
  for (const [key, info] of entries) {
    const preserved = picker.reserveIfUnique(info.declaredColor);
    if (preserved) {
      result.set(key, { color: preserved, label: info.label });
    } else {
      needsAllocation.push([key, info.label]);
    }
  }

  // Second pass: resolve colliding or missing category colors cleanly in render map only
  for (const [key, label] of needsAllocation) {
    result.set(key, { color: picker.allocate(key), label });
  }

  return result;
}

function getManualCategoryColor(data: JanttData, categoryKey: string | undefined, fallbackColor: string): string {
  const categories = data.categories || {};
  const raw =
    typeof categoryKey === "string" && !UNSAFE_KEYS.has(categoryKey) && Object.prototype.hasOwnProperty.call(categories, categoryKey)
      ? categories[categoryKey]
      : undefined;
  return sanitizeCssColor(raw?.color, fallbackColor);
}

/**
 * Precomputes an O(N + E) non-destructive Auto-Color lens context for a worksheet/plan.
 * Neither `data.tasks` nor `data.categories` is ever modified.
 */
export function buildAutoColorPlanContext(
  data: JanttData,
  configInput?: AutoColorConfig | AutoColorStrategy | null,
  options: BuildAutoColorContextOptions = {}
): AutoColorPlanContext {
  const config = normalizeAutoColorConfig(configInput);
  const fallbackDefault = sanitizeCssColor(options.fallbackColor, DEFAULT_CATEGORY.color);
  const active = config.strategy !== "off";
  const muteCompleted = config.muteCompleted;
  const activeTasks = (data.tasks || []).filter((t) => t && !t._deleted);
  // The board's statuses: a custom status reads as its base (done, blocked) and colors by its own color.
  const statusRegistry = getStatusRegistry(data);

  const legendBuckets = new Map<string, AutoColorLegendEntry>();
  const touchLegend = (id: string, label: string, color: string) => {
    const existing = legendBuckets.get(id);
    if (existing) {
      existing.count += 1;
    } else {
      legendBuckets.set(id, { id, label, color, count: 1 });
    }
  };

  if (!active) {
    const resolve = (task: Task, fallbackColor = fallbackDefault): ResolvedTaskVisualColor => {
      const catColor = getManualCategoryColor(data, task.category, fallbackColor);
      const savedManualColor = sanitizeCssColor(task.color);
      const manualColor = savedManualColor ?? catColor;
      const done = isTaskDone(task, statusRegistry);
      const fillColor = done ? MUTED_COMPLETED_COLOR : manualColor;
      return {
        fillColor,
        textColor: getReadableTextOnColor(fillColor),
        isAutoColored: false,
        isMutedCompleted: done,
        savedManualColor,
        manualColor,
        strategy: "off",
        legendId: task.category || "default",
        legendLabel:
          (task.category &&
            !UNSAFE_KEYS.has(task.category) &&
            Object.prototype.hasOwnProperty.call(data.categories || {}, task.category) &&
            data.categories?.[task.category]?.label) ||
          task.category ||
          "General",
        reason: savedManualColor ? "Custom saved color" : "Category color"
      };
    };
    return { config, active: false, resolve, legend: [] };
  }

  // Strategy precomputations
  const categoryMap = config.strategy === "category" ? buildCategoryColorMap(data) : null;

  const knownIds = new Set<string>(activeTasks.map((t) => t.id));
  const taskById = new Map<string, Task>(activeTasks.map((t) => [t.id, t]));
  const predIdsByTask = new Map<string, string[]>();
  const succIdsByTask = new Map<string, string[]>();

  if (config.strategy === "dependency" || config.strategy === "importance") {
    for (const task of activeTasks) {
      const rels = getTaskDependencyRelations(task, knownIds).filter((rel) => knownIds.has(rel.id) && rel.id !== task.id);
      const uniquePreds = Array.from(new Set(rels.map((r) => r.id)));
      predIdsByTask.set(task.id, uniquePreds);
      for (const predId of uniquePreds) {
        const list = succIdsByTask.get(predId);
        if (list) list.push(task.id);
        else succIdsByTask.set(predId, [task.id]);
      }
    }
  }

  const criticalResult =
    config.strategy === "dependency" || config.strategy === "importance"
      ? options.criticalResult ||
        calculateCriticalPath(activeTasks, {
          defaultGapDays: data.meta?.defaultGapDays ?? DEFAULT_GAP_DAYS,
          targetDate: data.meta?.targetDate,
          calendar: data.meta?.calendar,
          useWorkingDays: data.meta?.useWorkingDays,
          calendars: data.calendars,
          people: data.people
        })
      : undefined;

  const todayStr = config.strategy === "time" ? getTodayISODate(options.currentTime) : "";

  const assigneeColors = new Map<string, { color: string; label: string }>();
  if (config.strategy === "assignee") {
    const picker = createCollisionFreeColorPicker();
    const seen = new Map<string, { label: string; preferred?: string }>();
    for (const task of activeTasks) {
      const rawAssignee = typeof task.assignee === "string" ? task.assignee.trim() : "";
      if (!rawAssignee) continue;
      const info = resolveTaskAssignee(task, data.people, data.teams);
      const key = info.person?.id || info.displayName.toLowerCase();
      if (!seen.has(key)) {
        const explicitColor = sanitizeCssColor(info.person?.color) ?? sanitizeCssColor(info.team?.color);
        seen.set(key, { label: info.displayName, preferred: explicitColor });
      }
    }
    const pending: Array<[string, string]> = [];
    for (const [key, entry] of seen) {
      const reserved = picker.reserveIfUnique(entry.preferred);
      if (reserved) assigneeColors.set(key, { color: reserved, label: entry.label });
      else pending.push([key, entry.label]);
    }
    for (const [key, label] of pending) {
      assigneeColors.set(key, { color: picker.allocate(key), label });
    }
  }

  const resolveLensSignal = (
    task: Task
  ): { color: string; legendId: string; legendLabel: string; reason: string } => {
    const done = isTaskDone(task, statusRegistry);

    switch (config.strategy) {
      case "category": {
        const key = typeof task.category === "string" ? task.category.trim() : "";
        const entry = key && categoryMap ? categoryMap.get(key) : undefined;
        if (entry) {
          return {
            color: entry.color,
            legendId: `cat:${key}`,
            legendLabel: entry.label,
            reason: `Category: ${entry.label}`
          };
        }
        return {
          color: fallbackDefault,
          legendId: "cat:general",
          legendLabel: "General",
          reason: "Category: General"
        };
      }

      case "dependency": {
        const preds = predIdsByTask.get(task.id) ?? [];
        const succs = succIdsByTask.get(task.id) ?? [];
        const hasLinks = preds.length > 0 || succs.length > 0;
        const metrics = criticalResult?.metrics.get(task.id);
        const isCrit =
          hasLinks && (Boolean(criticalResult?.criticalTaskIds.has(task.id)) || (metrics !== undefined && metrics.totalFloat <= 0));
        const incompletePreds = preds.filter((pid) => !isTaskDone(taskById.get(pid), statusRegistry));

        if (isCrit) {
          const suffix = incompletePreds.length > 0 ? ` · waiting on ${incompletePreds.length}` : succs.length > 0 ? ` · unlocks ${succs.length}` : "";
          return {
            color: "#F43F5E",
            legendId: "dep:critical",
            legendLabel: "Critical Chain",
            reason: `Critical chain driver (0d buffer${suffix})`
          };
        }
        if (getLogicStatus(task.status, statusRegistry) === "blocked" || (!done && incompletePreds.length > 0)) {
          return {
            color: "#A855F7",
            legendId: "dep:blocked",
            legendLabel: "Blocked / Waiting",
            reason:
              incompletePreds.length > 0
                ? `Waiting on ${incompletePreds.length} incomplete prerequisite${incompletePreds.length === 1 ? "" : "s"}`
                : "Marked as blocked"
          };
        }
        if (!done && succs.length >= 2) {
          return {
            color: "#F97316",
            legendId: "dep:gatekeeper",
            legendLabel: "Upstream Bottleneck",
            reason: `Unlocks ${succs.length} downstream tasks`
          };
        }
        if (hasLinks) {
          return {
            color: "#0EA5E9",
            legendId: "dep:chained",
            legendLabel: "Dependency Chain",
            reason: `${preds.length} predecessor${preds.length === 1 ? "" : "s"}, ${succs.length} dependent${succs.length === 1 ? "" : "s"}`
          };
        }
        return {
          color: "#14B8A6",
          legendId: "dep:independent",
          legendLabel: "Independent",
          reason: "No linked dependencies"
        };
      }

      case "time": {
        const startDay = getDatePart(task.start);
        const endDay = getDatePart(task.end);
        let baselineSlipDays = 0;
        if (task.baseline && isValidISODate(task.baseline.end) && isValidISODate(task.end)) {
          const subDay = hasTimeComponent(task.baseline.end) || hasTimeComponent(task.end);
          baselineSlipDays = subDay
            ? Math.round(((toTaskEndEpochMinutes(task.end) - toTaskEndEpochMinutes(task.baseline.end)) / MINUTES_PER_DAY) * 10) / 10
            : diffDays(task.baseline.end, task.end);
        }

        if (done) {
          if (baselineSlipDays > 0) {
            return {
              color: "#F59E0B",
              legendId: "time:done-late",
              legendLabel: "Completed Late",
              reason: `Completed +${baselineSlipDays}d vs baseline`
            };
          }
          return {
            color: "#10B981",
            legendId: "time:done-on-time",
            legendLabel: "Completed",
            reason: baselineSlipDays < 0 ? `Completed ${Math.abs(baselineSlipDays)}d ahead of baseline` : "Completed on schedule"
          };
        }

        const overdueDays = endDay < todayStr ? diffDays(endDay, todayStr) : 0;
        if (overdueDays > 0 || baselineSlipDays > 0) {
          const reason =
            overdueDays > 0
              ? `Overdue by ${overdueDays} day${overdueDays === 1 ? "" : "s"}`
              : `Behind baseline by +${baselineSlipDays}d`;
          return {
            color: "#EF4444",
            legendId: "time:overdue",
            legendLabel: "Overdue / Slipping",
            reason
          };
        }

        if (startDay <= todayStr && endDay >= todayStr) {
          return {
            color: "#0EA5E9",
            legendId: "time:active",
            legendLabel: "Active Window",
            reason: endDay === todayStr ? "Due today" : "Active in current window"
          };
        }

        const daysUntilStart = diffDays(todayStr, startDay);
        if (daysUntilStart >= 0 && daysUntilStart <= config.soonDays) {
          return {
            color: "#F59E0B",
            legendId: "time:soon",
            legendLabel: `Due Soon (≤${config.soonDays}d)`,
            reason:
              daysUntilStart === 0
                ? "Starts today"
                : `${task.milestone ? "Milestone" : "Starts"} in ${daysUntilStart} day${daysUntilStart === 1 ? "" : "s"}`
          };
        }

        return {
          color: "#6366F1",
          legendId: "time:future",
          legendLabel: "Future Runway",
          reason: `Scheduled in ${Math.max(1, daysUntilStart)} days`
        };
      }

      case "importance": {
        const rawPrio = typeof task.priority === "string" ? task.priority.trim().toLowerCase() : "";
        let score = 0;
        const factors: string[] = [];
        if (rawPrio === "urgent") {
          score += 4;
          factors.push("urgent priority");
        } else if (rawPrio === "high") {
          score += 3;
          factors.push("high priority");
        } else if (rawPrio === "medium") {
          score += 2;
          factors.push("medium priority");
        } else if (rawPrio === "low") {
          factors.push("low priority");
        }

        if (task.urgent) {
          score += 3;
          factors.push("urgent flag");
        }
        if (task.milestone) {
          score += 1;
          factors.push("milestone");
        }

        const preds = predIdsByTask.get(task.id) ?? [];
        const succs = succIdsByTask.get(task.id) ?? [];
        const hasLinks = preds.length > 0 || succs.length > 0;
        const isCrit = hasLinks && Boolean(criticalResult?.criticalTaskIds.has(task.id));
        const isNearCrit = hasLinks && !isCrit && Boolean(criticalResult?.nearCriticalTaskIds.has(task.id));
        if (isCrit) {
          score += 2;
          factors.push("critical path");
        } else if (isNearCrit) {
          score += 1;
          factors.push("near-critical");
        }
        if (succs.length >= 2) {
          score += 1;
          factors.push(`${succs.length} dependents`);
        }

        const factorSuffix = factors.length > 0 ? ` (${factors.join(", ")})` : "";
        if (score >= 5 || rawPrio === "urgent") {
          return {
            color: "#F43F5E",
            legendId: "imp:critical",
            legendLabel: "Critical Importance",
            reason: `Score ${score}${factorSuffix}`
          };
        }
        if (score >= 3 || rawPrio === "high") {
          return {
            color: "#F59E0B",
            legendId: "imp:high",
            legendLabel: "High Importance",
            reason: `Score ${score}${factorSuffix}`
          };
        }
        if (score >= 1 || rawPrio === "medium") {
          return {
            color: "#0EA5E9",
            legendId: "imp:standard",
            legendLabel: "Standard",
            reason: `Score ${score}${factorSuffix}`
          };
        }
        return {
          color: "#64748B",
          legendId: "imp:low",
          legendLabel: "Low / Background",
          reason: `Score ${score}${factorSuffix}`
        };
      }

      case "status": {
        // An automatic status shows what it resolves to now (its ready status once its rows are done).
        const resolved = resolveTaskStatus(task, statusRegistry, taskById);
        if (resolved.known && (resolved.custom || resolved.automatic)) {
          const builtin = resolved.custom ? null : getTaskStatusMeta(resolved.id);
          const label = builtin ? builtin.label : resolved.label;
          const reasonLabel = resolved.blockers.length > 0 ? formatResolvedStatusLabel(resolved) : builtin ? builtin.sidebarLabel : resolved.label;
          return {
            color: builtin ? builtin.color : resolved.color,
            legendId: `status:${resolved.id}`,
            legendLabel: label,
            reason: `Status: ${reasonLabel}`
          };
        }
        const meta = getTaskStatusMeta(task.status);
        return {
          color: meta.color,
          legendId: `status:${meta.id || "none"}`,
          legendLabel: meta.label,
          reason: `Status: ${meta.sidebarLabel}`
        };
      }

      case "assignee": {
        const raw = typeof task.assignee === "string" ? task.assignee.trim() : "";
        if (!raw) {
          return {
            color: "#64748B",
            legendId: "assignee:unassigned",
            legendLabel: "Unassigned",
            reason: "No owner assigned"
          };
        }
        const info = resolveTaskAssignee(task, data.people, data.teams);
        const key = info.person?.id || info.displayName.toLowerCase();
        const resolved = assigneeColors.get(key);
        const color = resolved?.color ?? info.avatarColor;
        const label = resolved?.label ?? info.displayName;
        return {
          color,
          legendId: `assignee:${key}`,
          legendLabel: label,
          reason: info.team ? `${label} (${info.team.name})` : `Owner: ${label}`
        };
      }

      default:
        return {
          color: fallbackDefault,
          legendId: "default",
          legendLabel: "General",
          reason: "Default color"
        };
    }
  };

  // Precompute resolution for all active tasks so legend accurately reflects counts regardless of render order
  const resolvedByTaskId = new Map<string, ResolvedTaskVisualColor>();
  const resolveTaskUncached = (task: Task, fallbackColor = fallbackDefault): ResolvedTaskVisualColor => {
    const catColor = getManualCategoryColor(data, task.category, fallbackColor);
    const savedManualColor = sanitizeCssColor(task.color);
    const manualColor = savedManualColor ?? catColor;
    const done = isTaskDone(task, statusRegistry);

    if (done && muteCompleted) {
      return {
        fillColor: MUTED_COMPLETED_COLOR,
        textColor: "#FFFFFF",
        isAutoColored: true,
        isMutedCompleted: true,
        savedManualColor,
        manualColor,
        strategy: config.strategy,
        legendId: "done:muted",
        legendLabel: "Completed (Muted)",
        reason: "Completed (muted by Auto-Color)"
      };
    }

    const lens = resolveLensSignal(task);
    return {
      fillColor: lens.color,
      textColor: getReadableTextOnColor(lens.color),
      isAutoColored: true,
      isMutedCompleted: false,
      savedManualColor,
      manualColor,
      strategy: config.strategy,
      legendId: lens.legendId,
      legendLabel: lens.legendLabel,
      reason: lens.reason
    };
  };

  for (const task of activeTasks) {
    const res = resolveTaskUncached(task, fallbackDefault);
    resolvedByTaskId.set(task.id, res);
    touchLegend(res.legendId, res.legendLabel, res.fillColor);
  }

  const resolve = (task: Task, fallbackColor = fallbackDefault): ResolvedTaskVisualColor => {
    const cached = resolvedByTaskId.get(task.id);
    if (cached) return cached;
    return resolveTaskUncached(task, fallbackColor);
  };

  // Deterministic, meaningful legend sort order per strategy
  const STRATEGY_ORDER: Record<string, string[]> = {
    dependency: ["dep:critical", "dep:blocked", "dep:gatekeeper", "dep:chained", "dep:independent", "done:muted"],
    time: ["time:overdue", "time:active", "time:soon", "time:future", "time:done-late", "time:done-on-time", "done:muted"],
    importance: ["imp:critical", "imp:high", "imp:standard", "imp:low", "done:muted"],
    status: [
      ...WORKFLOW_STATUS_OPTIONS.map((o) => `status:${o.id}`),
      ...statusRegistry.custom.map((o) => `status:${o.id}`),
      "done:muted"
    ]
  };

  const orderList = STRATEGY_ORDER[config.strategy];
  const legend = Array.from(legendBuckets.values()).sort((a, b) => {
    if (a.id === "done:muted") return 1;
    if (b.id === "done:muted") return -1;
    if (a.id === "assignee:unassigned") return 1;
    if (b.id === "assignee:unassigned") return -1;
    if (orderList) {
      const ia = orderList.indexOf(a.id);
      const ib = orderList.indexOf(b.id);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
    }
    return b.count - a.count || a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
  });

  return { config, active: true, resolve, legend };
}
