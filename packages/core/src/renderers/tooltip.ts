import { Task, Category, TaskScheduleMetrics, TimeFormat, TimelineLabels } from "../types";
import type { ResolvedTaskVisualColor } from "../auto-color";
import {
  diffDays,
  formatDurationLabel,
  hasTimeComponent,
  isValidISODate,
  MINUTES_PER_DAY,
  taskDurationMinutes,
  toTaskEndEpochMinutes
} from "../date-math";
import { escapeHtml, getTaskDisplayName, sanitizeCssColor } from "../utils";
import { normalizeTagsList } from "../tags";
import { DEFAULT_CATEGORY } from "../constants";
import { applyThemeVariables } from "../themes/manager";
import { createTimelineDateFormatter, DEFAULT_TIMELINE_LABELS, formatLocaleNumber, formatTimelineLabel } from "../timeline-labels";

export interface TooltipOptions {
  theme?: Record<string, string>;
  themeClassName?: string;
  timeFormat?: TimeFormat;
}

export interface TooltipController {
  show: (
    task: Task,
    category: Category,
    e: MouseEvent,
    metrics?: TaskScheduleMetrics,
    visualColor?: ResolvedTaskVisualColor,
    labels?: TimelineLabels
  ) => void;
  hide: () => void;
  updateTheme: (theme?: Record<string, string>, themeClassName?: string, timeFormat?: TimeFormat) => void;
}

function formatDependsOn(dependsOn: Task["dependsOn"]): string {
  const items = Array.isArray(dependsOn) ? dependsOn : [dependsOn];
  return items
    .map((d) => (typeof d === "string" ? d : d && typeof d === "object" ? String(d.id ?? "") : ""))
    .filter(Boolean)
    .join(", ");
}

function formatCost(value: unknown, locale?: string): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return `$${formatLocaleNumber(value, locale)}`;
}

/**
 * Creates and manages floating glassmorphic hover cards for tasks and milestones.
 * Every interpolated value is HTML-escaped; colors never enter the markup at all: they are
 * allow-listed and handed to the static template through CSS custom properties (CSSOM).
 */
export function createTooltipController(initialOptions: TooltipOptions = {}): TooltipController {
  let activeCard: HTMLElement | null = null;
  let currentTheme = initialOptions.theme;
  let currentThemeClassName = initialOptions.themeClassName;
  let currentTimeFormat: TimeFormat = initialOptions.timeFormat === "24h" ? "24h" : "12h";

  const updateTheme = (theme?: Record<string, string>, themeClassName?: string, timeFormat?: TimeFormat) => {
    currentTheme = theme;
    currentThemeClassName = themeClassName;
    if (timeFormat) currentTimeFormat = timeFormat;
  };

  const hide = () => {
    if (activeCard && activeCard.parentNode) {
      activeCard.parentNode.removeChild(activeCard);
    }
    activeCard = null;
  };

  const show = (
    task: Task,
    category: Category,
    e: MouseEvent,
    metrics?: TaskScheduleMetrics,
    visualColor?: ResolvedTaskVisualColor,
    labels = DEFAULT_TIMELINE_LABELS
  ) => {
    hide();
    const intlLocale = labels.intlLocale ?? labels.locale;
    const formatDate = createTimelineDateFormatter(intlLocale, currentTimeFormat);
    // Same rules as the layout/grid: only flagged tasks are milestones, durations are inclusive.
    const isMilestone = task.milestone === true;
    const durationMinutes = taskDurationMinutes(task.start, task.end, isMilestone);
    const durationTag = isMilestone ? "0m" : formatDurationLabel(durationMinutes, "compact");
    const rawProgress = typeof task.progress === "number" && Number.isFinite(task.progress) ? task.progress : 0;
    const progressPercent = Math.max(0, Math.min(100, Math.round(rawProgress * 100)));

    const card = document.createElement("div");
    card.className = `jantt-hover-card ${currentThemeClassName || ""}`.trim();
    if (labels.locale) card.lang = labels.locale;
    if (labels.dir) card.dir = labels.dir;
    applyThemeVariables(card, currentTheme);

    const title = escapeHtml(getTaskDisplayName(task));
    const catLabel = escapeHtml(category.label || task.category || labels.tooltipGeneral);
    const catColor = sanitizeCssColor(category.color, DEFAULT_CATEGORY.color);
    const cost = formatCost(task.estimatedCost, intlLocale);
    const dependsOnText = task.dependsOn ? formatDependsOn(task.dependsOn) : "";
    const tags = normalizeTagsList(task.tags);
    const tagsLabel = escapeHtml(labels.tooltipTags ?? DEFAULT_TIMELINE_LABELS.tooltipTags!);
    const tagsHtml = tags.length > 0
      ? `<div class="jantt-hover-stat-row" style="align-items: flex-start;">
          <span class="jantt-hover-stat-label">${tagsLabel}</span>
          <span class="jantt-hover-stat-value" style="display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px;">
            ${tags.map((tag) => `<span class="jantt-hover-tag-pill">#${escapeHtml(tag)}</span>`).join("")}
          </span>
        </div>`
      : "";

    let baselineHtml = "";
    if (task.baseline && isValidISODate(task.baseline.start) && isValidISODate(task.baseline.end)) {
      const subDayBaseline =
        hasTimeComponent(task.baseline.end) || hasTimeComponent(task.end);
      const diffM = subDayBaseline
        ? toTaskEndEpochMinutes(task.end) - toTaskEndEpochMinutes(task.baseline.end)
        : diffDays(task.baseline.end, task.end) * MINUTES_PER_DAY;
      const wholeDays = diffM % MINUTES_PER_DAY === 0;
      const varianceText =
        diffM === 0
          ? labels.tooltipOnPlan
          : wholeDays
          ? formatTimelineLabel(diffM > 0 ? labels.tooltipSlip : labels.tooltipAhead, { days: Math.abs(diffM) / MINUTES_PER_DAY })
          : formatTimelineLabel(
              diffM > 0
                ? (labels.tooltipSlipDuration ?? DEFAULT_TIMELINE_LABELS.tooltipSlipDuration!)
                : (labels.tooltipAheadDuration ?? DEFAULT_TIMELINE_LABELS.tooltipAheadDuration!),
              { duration: formatDurationLabel(Math.abs(diffM), "compact") }
            );
      const varianceColor = diffM > 0 ? "#F59E0B" : diffM < 0 ? "#10B981" : "var(--jantt-text-muted)";
      baselineHtml = `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipBaseline)}</span>
          <span class="jantt-hover-stat-value">
            ${escapeHtml(formatDate(task.baseline.start))} → ${escapeHtml(formatDate(task.baseline.end))}
            <span class="jantt-hover-duration-tag" style="color: ${varianceColor};">(${escapeHtml(varianceText)})</span>
          </span>
        </div>`;
    }

    let bufferColor = "#10B981";
    let bufferText = "";
    if (metrics) {
      if (metrics.isCritical) {
        bufferColor = "var(--jantt-critical, #EF4444)";
        bufferText = labels.tooltipCritical;
      } else if (metrics.totalFloat < 0) {
        bufferColor = "#EF4444";
        bufferText = formatTimelineLabel(labels.tooltipBehind, { days: Math.abs(metrics.totalFloat) });
      } else {
        if (metrics.isNearCritical) bufferColor = "#F59E0B";
        bufferText = formatTimelineLabel(labels.tooltipBuffer, { total: metrics.totalFloat, free: metrics.freeFloat });
      }
    }

    const priority = task.priority === "low" ? labels.priorityLow
      : task.priority === "medium" ? labels.priorityMedium
      : task.priority === "high" ? labels.priorityHigh
      : task.priority === "urgent" ? labels.priorityUrgent
      : task.priority;
    const priorityColor =
      task.priority === "urgent" ? "#E11D48" : task.priority === "high" ? "#D97706" : "var(--jantt-accent)";
    const lensColor = visualColor?.isAutoColored ? sanitizeCssColor(visualColor.fillColor, catColor) : undefined;
    const savedCustomColor = visualColor?.savedManualColor ?? sanitizeCssColor(task.color);
    card.style.setProperty("--jantt-hover-cat", catColor);
    card.style.setProperty("--jantt-hover-buffer", bufferColor);
    card.style.setProperty("--jantt-hover-priority", priorityColor);
    if (lensColor) card.style.setProperty("--jantt-hover-lens", lensColor);
    if (savedCustomColor) card.style.setProperty("--jantt-hover-manual", savedCustomColor);

    const sheetColoringLabel = escapeHtml(labels.tooltipSheetColoring ?? DEFAULT_TIMELINE_LABELS.tooltipSheetColoring!);
    const customColorLabel = escapeHtml(labels.tooltipCustomColor ?? DEFAULT_TIMELINE_LABELS.tooltipCustomColor!);
    const savedColorLabel = escapeHtml(labels.tooltipSavedColor ?? DEFAULT_TIMELINE_LABELS.tooltipSavedColor!);
    const savedColorTitle = escapeHtml(labels.tooltipSavedColorTitle ?? DEFAULT_TIMELINE_LABELS.tooltipSavedColorTitle!);
    const colorInfoHtml = visualColor?.isAutoColored
      ? `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${sheetColoringLabel}</span>
          <span class="jantt-hover-stat-value" style="display: inline-flex; align-items: center; gap: 5px; justify-content: flex-end;">
            <span class="jantt-hover-dot" style="background: var(--jantt-hover-lens);"></span>
            <span>${escapeHtml(visualColor.reason)}</span>
            ${
              savedCustomColor
                ? `<span class="jantt-hover-saved-color" title="${savedColorTitle}"><span class="jantt-hover-dot" style="background: var(--jantt-hover-manual);"></span>${savedColorLabel}</span>`
                : ""
            }
          </span>
        </div>`
      : savedCustomColor && savedCustomColor.toLowerCase() !== catColor.toLowerCase()
      ? `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${customColorLabel}</span>
          <span class="jantt-hover-stat-value" style="display: inline-flex; align-items: center; gap: 5px; justify-content: flex-end;">
            <span class="jantt-hover-dot" style="background: var(--jantt-hover-manual);"></span>
            <span style="font-family: var(--jantt-font-mono);">${escapeHtml(savedCustomColor)}</span>
          </span>
        </div>`
      : "";

    card.innerHTML = `
      <div class="jantt-hover-card-header">
        <div class="jantt-hover-card-tags">
          <span class="jantt-hover-category-pill" style="background: color-mix(in srgb, var(--jantt-hover-cat) 14%, transparent); color: var(--jantt-hover-cat); border: 1px solid color-mix(in srgb, var(--jantt-hover-cat) 35%, transparent);">
            <span class="jantt-hover-dot" style="background: var(--jantt-hover-cat);"></span>
            ${catLabel}
          </span>
          ${isMilestone ? `<span class="jantt-hover-type-pill is-milestone">${escapeHtml(labels.milestone)}</span>` : ""}
          ${task.locked ? `<span class="jantt-hover-type-pill is-locked">${escapeHtml(labels.locked)}</span>` : ""}
          ${task.urgent ? `<span class="jantt-hover-type-pill is-urgent">${escapeHtml(labels.urgent)}</span>` : ""}
        </div>
        <span class="jantt-hover-id-badge">#${escapeHtml(task.id)}</span>
      </div>

      <div class="jantt-hover-card-title">${title}</div>

      <div class="jantt-hover-card-body">
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipTimeline)}</span>
          <span class="jantt-hover-stat-value">
            ${escapeHtml(formatDate(task.start))} → ${escapeHtml(formatDate(task.end))}
            <span class="jantt-hover-duration-tag">(${escapeHtml(durationTag)})</span>
          </span>
        </div>

        ${baselineHtml}

        ${colorInfoHtml}

        ${
          !isMilestone
            ? `
        <div class="jantt-hover-progress-section">
          <div class="jantt-hover-progress-labels">
            <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipProgress)}</span>
            <span class="jantt-hover-progress-val">${escapeHtml(progressPercent)}%</span>
          </div>
          <div class="jantt-hover-progress-track">
            <div class="jantt-hover-progress-bar" style="background: var(--jantt-hover-cat);"></div>
          </div>
        </div>
        `
            : ""
        }

        ${
          task.assignee
            ? `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipAssignee)}</span>
          <span class="jantt-hover-stat-value" style="font-weight: 600; color: var(--jantt-text);">
            ${escapeHtml(task.assignee)}
          </span>
        </div>
        `
            : ""
        }

        ${
          task.priority
            ? `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipPriority)}</span>
          <span class="jantt-hover-stat-value" style="font-weight: 700; text-transform: uppercase; font-size: 11px; color: var(--jantt-hover-priority);">
            ${escapeHtml(priority)}
          </span>
        </div>
        `
            : ""
        }

        ${
          cost !== null
            ? `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipBudget)}</span>
          <span class="jantt-hover-stat-value" style="font-family: var(--jantt-font-mono); font-weight: 600;">
            ${escapeHtml(cost)}
          </span>
        </div>
        `
            : ""
        }

        ${
          dependsOnText
            ? `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipDependsOn)}</span>
          <span class="jantt-hover-stat-value" style="font-family: var(--jantt-font-mono); color: var(--jantt-accent); font-weight: 600;">
            ${escapeHtml(dependsOnText)}
          </span>
        </div>
        `
            : ""
        }

        ${
          metrics
            ? `
        <div class="jantt-hover-stat-row">
          <span class="jantt-hover-stat-label">${escapeHtml(labels.tooltipScheduleBuffer)}</span>
          <span class="jantt-hover-stat-value" style="font-weight: 600; color: var(--jantt-hover-buffer);">
            ${escapeHtml(bufferText)}
          </span>
        </div>
        `
            : ""
        }

        ${tagsHtml}

        ${
          task.notes
            ? `
        <div class="jantt-hover-notes-block">
          ${escapeHtml(task.notes)}
        </div>
        `
            : ""
        }
      </div>

      <div class="jantt-hover-card-footer">
        <span>${escapeHtml(labels.tooltipOpen)}</span>
      </div>
    `;

    const progressBar = card.querySelector<HTMLElement>(".jantt-hover-progress-bar");
    if (progressBar) progressBar.style.width = `${progressPercent}%`;

    // Mounted on body (top-level stacking); theme tokens are applied inline above.
    document.body.appendChild(card);
    activeCard = card;

    // Smart positioning: flip horizontally or vertically if close to screen edge
    const cardRect = card.getBoundingClientRect();
    const padding = 16;
    let left = e.clientX + 16;
    let top = e.clientY + 16;

    if (left + cardRect.width > window.innerWidth - padding) {
      left = Math.max(padding, e.clientX - cardRect.width - 12);
    }
    if (top + cardRect.height > window.innerHeight - padding) {
      top = Math.max(padding, window.innerHeight - cardRect.height - padding);
    }

    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  };

  return { show, hide, updateTheme };
}
