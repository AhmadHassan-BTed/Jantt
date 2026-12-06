import { JanttMeta, TimeScale, TimeFormat, LinkRoutingStyle, RowHeightMode, AutoColorConfig, AutoColorStrategy, DayShadingConfig } from "../types";
import { AUTO_COLOR_STRATEGIES, normalizeAutoColorConfig } from "../auto-color";
import {
  WEEKDAY_OPTIONS,
  areWeekendsSelected,
  normalizeDayShadingConfig,
  toggleWeekdayInConfig,
  toggleWeekendsInConfig
} from "../day-shading";
import { dayWidthToSlider, escapeHtml, formatZoomReadout, shouldHideCounts, sliderToDayWidth, UNCATEGORIZED_CATEGORY_KEY } from "../utils";
import { formatTimelineLabel } from "../timeline-labels";
import type { PlanCategoryOption } from "../field-options";
import {
  DAY_WIDTH_MIN,
  DAY_WIDTH_MAX,
  MIN_ROW_HEIGHT,
  MAX_ROW_HEIGHT
} from "../constants";

const TOOLBAR_LABELS = {
  timeClock: "Time Clock",
  twelveHour: "12h AM/PM",
  twentyFourHour: "24h",
  rowHeightDecrease: "Decrease row height",
  rowHeightDecreaseTitle: "Decrease row height (−2px)",
  rowHeightIncrease: "Increase row height",
  rowHeightIncreaseTitle: "Increase row height (+2px)",
  coloring: "Task Coloring (Auto-Color)",
  autoColorMode: "Auto-Color Mode",
  muteDoneTitle: "Keep completed tasks muted grey/slate while Auto-Color is active",
  muteDone: "Keep Done Tasks Muted",
  muteDoneHint: "Completed tasks keep muted look instead of lens color",
  dayShading: "Day Shading (Gray Out)",
  dayShadingTitle: "Gray out selected calendar days across the timeline",
  shadeDays: "Gray Out Days",
  shadingHint: "Combine weekends, odd/even days, month ends, or weekdays",
  shadingRules: "Day shading rules",
  shadeWeekends: "Shade Saturdays and Sundays",
  weekends: "Weekends",
  shadeOdd: "Shade odd calendar days (1, 3, 5...)",
  oddDays: "Odd Days",
  shadeEven: "Shade even calendar days (2, 4, 6...)",
  evenDays: "Even Days",
  shadeMonthEnds: "Shade the last day of each month (28/29, 30, 31)",
  monthEnds: "Month Ends",
  shadedWeekdays: "Custom shaded weekdays",
  filterCategory: "Filter by category",
  filterCategoryTitle: "Filter tasks by category",
  allCategories: "All Categories",
  categoriesCount: "{count} Categories",
  uncategorizedCount: "Uncategorized ({count})",
  uncategorized: "Uncategorized",
  cascadeReadOnly: "View only: the scheduling rule cannot be changed",
  cascadeTitle: "Click to toggle auto-cascading dependencies",
  addTaskTitle: "Add a new task to this schedule",
  addTask: "Add Task",
  projectTitle: "Project Schedule",
  taskCount: "{count} tasks",
  tasksNoCount: "Tasks",
  scales: "Timeline Scale Presets (Minute / Hour / Day / Week / Month / Quarter / Year)",
  minute: "minute",
  hour: "hour",
  day: "day",
  week: "week",
  month: "month",
  quarter: "quarter",
  year: "year",
  scaleTitle: "Switch to {scale} scale view",
  density: "Task Row Density (Compact / Default / Spacious / Fit)",
  compactTitle: "Compact rows (32px)",
  compact: "Compact",
  defaultTitle: "Default rows (46px)",
  default: "Default",
  spaciousTitle: "Spacious rows (64px)",
  spacious: "Spacious",
  fitTitle: "Fit mode: dynamically scale row heights so all tasks fit without scrolling",
  fit: "Fit",
  dateFilterTitle: "Filtered to {date} - click to clear filter",
  clearDate: "Clear date filter",
  clearFilter: "Clear filter",
  criticalTitle: "Highlight the critical chain of dependent tasks controlling project duration",
  critical: "Critical Path ({count})",
  criticalNoCount: "Critical Path",
  searchPlaceholder: "Search tasks...",
  search: "Search tasks",
  settingsTitle: "Chart Settings (Link routing, auto-cascade engine, baselines)",
  settings: "Chart Settings",
  settingsShort: "Settings",
  data: "Data & Persistence",
  autosaveTitle: "Configure auto-save cadence and browser storage",
  autosave: "Auto-Save & Storage Settings",
  importTitle: "Upload and load a Jantt JSON file",
  import: "Import JSON",
  exportJsonTitle: "Download project schedule as JSON",
  exportJson: "Export JSON",
  exportCsvTitle: "Download tasks as spreadsheet CSV",
  exportCsv: "Export CSV",
  closeSettings: "Close settings",
  zoomSizing: "Timeline Zoom & Row Sizing",
  dayWidth: "Day Width",
  zoomOutTitle: "Zoom out (\u2212)",
  zoomOut: "Zoom out",
  zoomInTitle: "Zoom in (+)",
  zoomIn: "Zoom in",
  zoomSlider: "Timeline zoom (pixels per day)",
  rowHeight: "Row Height",
  rowHeightSlider: "Task row height (pixels)",
  connectors: "Dependencies & Connectors",
  routing: "Line Routing",
  orthogonal: "90\u00b0 Turn",
  curved: "Curved",
  direct: "Direct",
  engine: "Scheduling Engine",
  cascade: "Auto-Cascade Tasks",
  cascadeHint: "Downstream tasks shift automatically when predecessor moves",
  cascadeSwitch: "Toggle Auto-Cascade",
  baselinesTitle: "Click to toggle baseline comparison bars",
  baselines: "Show Baselines",
  baselinesHint: "Display original planned schedule bars beneath active tasks",
  baselinesSwitch: "Toggle Baselines",
  rowHeightTitle: "Drag to adjust task row height ({height}px)",
  autoColorOff: "Manual",
  autoColorOffDesc: "Displays each task's custom color or category color.",
  autoColorCategory: "Category",
  autoColorCategoryDesc: "Assigns a distinct collision-free color per category.",
  autoColorDependency: "Dependencies",
  autoColorDependencyDesc: "Highlights critical chain drivers, blocked tasks, and downstream bottlenecks.",
  autoColorTime: "Time",
  autoColorTimeDesc: "Colors overdue/slipping, active today, starting soon, and future runway.",
  autoColorImportance: "Importance",
  autoColorImportanceDesc: "Scores priority, urgent flags, milestones, criticality, and downstream fan-out.",
  autoColorStatus: "Status",
  autoColorStatusDesc: "Colors tasks using canonical workflow status semantics.",
  autoColorAssignee: "Assignee",
  autoColorAssigneeDesc: "Assigns a distinct color per task owner or team.",
  autoColorSheetHint: "{description} Sheet property — saved custom colors stay intact.",
  shadeWeekday: "Shade {day}",
  weekday0: "Sunday",
  weekday1: "Monday",
  weekday2: "Tuesday",
  weekday3: "Wednesday",
  weekday4: "Thursday",
  weekday5: "Friday",
  weekday6: "Saturday",
  weekdayShort0: "Sun",
  weekdayShort1: "Mon",
  weekdayShort2: "Tue",
  weekdayShort3: "Wed",
  weekdayShort4: "Thu",
  weekdayShort5: "Fri",
  weekdayShort6: "Sat",
  weekdayLetter0: "S",
  weekdayLetter1: "M",
  weekdayLetter2: "T",
  weekdayLetter3: "W",
  weekdayLetter4: "T",
  weekdayLetter5: "F",
  weekdayLetter6: "S",
  shadingOff: "Off — all calendar days appear uniform.",
  shadingPickRule: "Enabled — pick any rule or weekday above.",
  shadingSummary: "Shading: {rules}",
  shadingWeekendsPair: "Weekends (Sat, Sun)",
  shadingWeekendsPlus: "Weekends + {days}",
  shadingOddEven: "Odd & Even days (all days)",
  shadingOdd: "Odd days",
  shadingEven: "Even days",
  shadingMonthEnds: "Month ends"
};

type ToolbarLabelKey = keyof typeof TOOLBAR_LABELS;
export type ToolbarTranslation = (key: ToolbarLabelKey) => string | undefined;

const AUTO_COLOR_LABEL_KEYS: Record<AutoColorStrategy, { label: ToolbarLabelKey; desc: ToolbarLabelKey }> = {
  off: { label: "autoColorOff", desc: "autoColorOffDesc" },
  category: { label: "autoColorCategory", desc: "autoColorCategoryDesc" },
  dependency: { label: "autoColorDependency", desc: "autoColorDependencyDesc" },
  time: { label: "autoColorTime", desc: "autoColorTimeDesc" },
  importance: { label: "autoColorImportance", desc: "autoColorImportanceDesc" },
  status: { label: "autoColorStatus", desc: "autoColorStatusDesc" },
  assignee: { label: "autoColorAssignee", desc: "autoColorAssigneeDesc" }
};

const WEEKDAY_LABEL_KEYS: ReadonlyArray<{ name: ToolbarLabelKey; short: ToolbarLabelKey; letter: ToolbarLabelKey }> = [
  { name: "weekday0", short: "weekdayShort0", letter: "weekdayLetter0" },
  { name: "weekday1", short: "weekdayShort1", letter: "weekdayLetter1" },
  { name: "weekday2", short: "weekdayShort2", letter: "weekdayLetter2" },
  { name: "weekday3", short: "weekdayShort3", letter: "weekdayLetter3" },
  { name: "weekday4", short: "weekdayShort4", letter: "weekdayLetter4" },
  { name: "weekday5", short: "weekdayShort5", letter: "weekdayLetter5" },
  { name: "weekday6", short: "weekdayShort6", letter: "weekdayLetter6" }
];

function formatDayShadingSummary(props: ToolbarProps, cfg: ReturnType<typeof normalizeDayShadingConfig>): string {
  if (!cfg.enabled) return text(props, "shadingOff");
  const parts: string[] = [];
  const hasWeekends = areWeekendsSelected(cfg);
  const otherWeekdays = WEEKDAY_OPTIONS.filter(
    (opt) => cfg.weekdays.includes(opt.dow) && (!hasWeekends || (opt.dow !== 0 && opt.dow !== 6))
  ).map((opt) => text(props, WEEKDAY_LABEL_KEYS[opt.dow].short));
  if (hasWeekends && otherWeekdays.length === 0) {
    parts.push(text(props, "shadingWeekendsPair"));
  } else if (hasWeekends) {
    parts.push(text(props, "shadingWeekendsPlus", { days: otherWeekdays.join(", ") }));
  } else if (otherWeekdays.length > 0) {
    parts.push(otherWeekdays.join(", "));
  }
  if (cfg.oddDays && cfg.evenDays) parts.push(text(props, "shadingOddEven"));
  else if (cfg.oddDays) parts.push(text(props, "shadingOdd"));
  else if (cfg.evenDays) parts.push(text(props, "shadingEven"));
  if (cfg.monthEnds) parts.push(text(props, "shadingMonthEnds"));
  if (parts.length === 0) return text(props, "shadingPickRule");
  return text(props, "shadingSummary", { rules: parts.join(" · ") });
}

function text(props: ToolbarProps, key: keyof typeof TOOLBAR_LABELS, values?: Record<string, string | number>): string {
  const label = props.translate?.(key) ?? TOOLBAR_LABELS[key];
  return values ? formatTimelineLabel(label, values) : label;
}

export interface ToolbarProps {
  translate?: ToolbarTranslation;
  meta?: JanttMeta;
  taskCount: number;
  currentScale: TimeScale;
  timeFormat?: TimeFormat;
  currentRouting: LinkRoutingStyle;
  rowHeightMode: RowHeightMode;
  rowHeight: number;
  showCritical: boolean;
  showBaselines?: boolean;
  dayShading?: DayShadingConfig;
  criticalCount: number;
  searchQuery: string;
  autoCascade: boolean;
  autoColor?: AutoColorConfig;
  /** View-only charts show the Auto-Cascade rule but cannot change it. */
  readOnly?: boolean;
  selectedDate?: string | null;
  showDateFilterBadge?: boolean;
  categoryOptions?: Array<PlanCategoryOption & { count: number }>;
  uncategorizedCount?: number;
  selectedCategories?: string[];
  onCategoryFilterChange?: (categories: string[]) => void;
  dayWidth: number;
  onDayWidthChange: (dayWidth: number) => void;
  onScaleChange: (scale: TimeScale) => void;
  onTimeFormatChange?: (format: TimeFormat) => void;
  onRoutingChange: (routing: LinkRoutingStyle) => void;
  onRowHeightModeChange: (mode: RowHeightMode) => void;
  onRowHeightChange: (height: number) => void;
  onCriticalToggle: () => void;
  onBaselinesToggle?: () => void;
  onDayShadingChange?: (config: DayShadingConfig) => void;
  onAutoCascadeToggle: () => void;
  onAutoColorChange?: (config: AutoColorConfig) => void;
  onAddTask?: () => void;
  onSearchChange: (query: string) => void;
  onClearDateFilter?: () => void;
  isSettingsOpen?: boolean;
  onSettingsOpenChange?: (open: boolean) => void;
  onOpenAutoSave?: () => void;
  onImportJson?: () => void;
  onExportJson?: () => void;
  onExportCsv?: () => void;
}

type ToolbarPropsRef = { current: ToolbarProps };

let popoverIdCounter = 0;

/** Reflects the Auto-Cascade state, and whether it may be changed (not in read-only charts), on its switch. */
function syncCascadeSwitch(scope: ParentNode, props: ToolbarProps): void {
  const btn = scope.querySelector<HTMLButtonElement>('[data-switch="auto-cascade"]');
  const row = scope.querySelector<HTMLElement>('[data-action="toggle-cascade"]');
  if (!btn || !row) return;
  const locked = Boolean(props.readOnly);
  btn.classList.toggle("is-active", props.autoCascade);
  btn.setAttribute("aria-checked", String(props.autoCascade));
  btn.setAttribute("aria-disabled", String(locked));
  row.classList.toggle("is-disabled", locked);
  row.title = locked
    ? text(props, "cascadeReadOnly")
    : text(props, "cascadeTitle");
}

function syncAutoColorControls(scope: ParentNode, props: ToolbarProps): void {
  const cfg = normalizeAutoColorConfig(props.autoColor);
  const metaKeys = AUTO_COLOR_LABEL_KEYS[cfg.strategy];
  scope.querySelectorAll<HTMLButtonElement>("[data-autocolor-strategy]").forEach((btn) => {
    const active = btn.dataset.autocolorStrategy === cfg.strategy;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const desc = scope.querySelector<HTMLElement>(".jantt-autocolor-desc");
  if (desc && metaKeys) {
    const baseDesc = text(props, metaKeys.desc);
    desc.textContent =
      cfg.strategy === "off"
        ? baseDesc
        : text(props, "autoColorSheetHint", { description: baseDesc });
  }
  const muteRow = scope.querySelector<HTMLElement>('[data-action="toggle-autocolor-mute-done"]');
  const muteBtn = scope.querySelector<HTMLButtonElement>('[data-switch="autocolor-mute-done"]');
  const isActive = cfg.strategy !== "off";
  if (muteRow) {
    muteRow.hidden = !isActive;
  }
  if (muteBtn) {
    muteBtn.classList.toggle("is-active", cfg.muteCompleted);
    muteBtn.setAttribute("aria-checked", String(cfg.muteCompleted));
    muteBtn.disabled = !isActive;
  }
}

function syncDayShadingControls(scope: ParentNode, props: ToolbarProps): void {
  const cfg = normalizeDayShadingConfig(props.dayShading);
  const toggleBtn = scope.querySelector<HTMLButtonElement>('[data-switch="day-shading"]');
  if (toggleBtn) {
    toggleBtn.classList.toggle("is-active", cfg.enabled);
    toggleBtn.setAttribute("aria-checked", String(cfg.enabled));
  }
  const controlsWrap = scope.querySelector<HTMLElement>(".jantt-dayshading-controls");
  if (controlsWrap) {
    controlsWrap.hidden = !cfg.enabled;
  }
  const setRuleActive = (rule: string, active: boolean) => {
    const btn = scope.querySelector<HTMLButtonElement>(`[data-dayshading-rule="${rule}"]`);
    if (!btn) return;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  };
  setRuleActive("weekends", areWeekendsSelected(cfg));
  setRuleActive("oddDays", cfg.oddDays);
  setRuleActive("evenDays", cfg.evenDays);
  setRuleActive("monthEnds", cfg.monthEnds);

  scope.querySelectorAll<HTMLButtonElement>("[data-dayshading-dow]").forEach((btn) => {
    const dow = parseInt(btn.dataset.dayshadingDow || "-1", 10);
    const active = cfg.weekdays.includes(dow);
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });

  const desc = scope.querySelector<HTMLElement>(".jantt-dayshading-desc");
  if (desc) {
    desc.textContent = formatDayShadingSummary(props, cfg);
  }
}

function populateCategorySelect(select: HTMLSelectElement, props: ToolbarProps): void {
  const options = props.categoryOptions || [];
  const uncategorized = props.uncategorizedCount || 0;
  const selected = props.selectedCategories || [];
  const hideCounts = shouldHideCounts(props.meta, props.readOnly);
  const signature = `${options.map((o) => `${o.key}:${o.label}:${o.count}`).join("|")}#${uncategorized}#${selected.join(",")}#${hideCounts}`;
  if (select.dataset.sig === signature) return;
  select.dataset.sig = signature;
  select.innerHTML = "";

  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = text(props, "allCategories");
  select.appendChild(allOpt);

  if (selected.length > 1) {
    const multiOpt = document.createElement("option");
    multiOpt.value = "__multi__";
    multiOpt.hidden = true;
    multiOpt.textContent = text(props, "categoriesCount", { count: selected.length });
    select.appendChild(multiOpt);
  }

  for (const cat of options) {
    const opt = document.createElement("option");
    opt.value = cat.key;
    opt.textContent = cat.count > 0 && !hideCounts ? `${cat.label} (${cat.count})` : cat.label;
    select.appendChild(opt);
  }

  if (uncategorized > 0) {
    const opt = document.createElement("option");
    opt.value = UNCATEGORIZED_CATEGORY_KEY;
    opt.textContent = hideCounts ? text(props, "uncategorized") : text(props, "uncategorizedCount", { count: uncategorized });
    select.appendChild(opt);
  }

  select.value = selected.length === 0 ? "all" : selected.length === 1 ? selected[0] : "__multi__";
  select.classList.toggle("is-active", selected.length > 0);
}

/** The task-count badge text: no number when the plan hides counts from this view-only chart. */
function taskBadgeText(props: ToolbarProps): string {
  return shouldHideCounts(props.meta, props.readOnly)
    ? text(props, "tasksNoCount")
    : text(props, "taskCount", { count: props.taskCount });
}

/** The Critical Path button label: no number when the plan hides counts from this view-only chart. */
function criticalLabelText(props: ToolbarProps): string {
  return shouldHideCounts(props.meta, props.readOnly)
    ? text(props, "criticalNoCount")
    : text(props, "critical", { count: props.criticalCount });
}

/** Identifies which Data & Persistence actions are available, to rebuild that section on change. */
function dataActionsKey(props: ToolbarProps): string {
  return [props.onOpenAutoSave, props.onImportJson, props.onExportJson, props.onExportCsv]
    .map((cb) => (cb ? "1" : "0"))
    .join("");
}

function createAddTaskButton(propsRef: ToolbarPropsRef): HTMLButtonElement {
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "jantt-add-task-btn";
  addBtn.title = text(propsRef.current, "addTaskTitle");
  addBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19"></line>
      <line x1="5" y1="12" x2="19" y2="12"></line>
    </svg>
    <span>${escapeHtml(text(propsRef.current, "addTask"))}</span>
  `;
  addBtn.addEventListener("click", () => propsRef.current.onAddTask?.());
  return addBtn;
}

/**
 * Renders the top chart toolbar organized into 3 intuitive zones:
 * - Left Zone: Schedule Title and Task count badge.
 * - Center Zone: Unified Zoom strip (slider + presets), Critical Path toggle, Active date filter pill.
 * - Right Zone: Search input, Add Task primary button, and Settings gear popover trigger.
 */
export function renderToolbar(props: ToolbarProps): HTMLElement {
  const toolbar = document.createElement("div");
  toolbar.className = "jantt-toolbar";

  const propsRef: ToolbarPropsRef = { current: props };
  (toolbar as any).__propsRef = propsRef;
  (toolbar as any).__dataActionsKey = dataActionsKey(props);

  // ─────────────────────────────────────────────────────────────────────────────
  // ZONE 1: LEFT (Task Count Badge & Primary Add Task Action)
  // ─────────────────────────────────────────────────────────────────────────────
  const leftZone = document.createElement("div");
  leftZone.className = "jantt-toolbar-left";

  const titleBlock = document.createElement("div");
  titleBlock.className = "jantt-title-block";
  const title = escapeHtml(props.meta?.title || text(props, "projectTitle"));
  titleBlock.innerHTML = `
    <span class="jantt-badge">${escapeHtml(taskBadgeText(props))}</span>
    <span class="jantt-title" style="display: none;">${title}</span>
  `;
  leftZone.appendChild(titleBlock);

  // Add Task primary action right on the left zone next to task count
  if (props.onAddTask) {
    leftZone.appendChild(createAddTaskButton(propsRef));
  }

  toolbar.appendChild(leftZone);

  // ─────────────────────────────────────────────────────────────────────────────
  // ZONE 2: CENTER (Scale Presets, Row Density Presets, Active Date Filter Badge)
  // ─────────────────────────────────────────────────────────────────────────────
  const centerZone = document.createElement("div");
  centerZone.className = "jantt-toolbar-center";

  // 2a. Timeline Scale Presets Group
  const scaleGroup = document.createElement("div");
  scaleGroup.className = "jantt-scale-group jantt-time-scale-group";
  scaleGroup.title = text(props, "scales");

  (["minute", "hour", "day", "week", "month", "quarter", "year"] as TimeScale[]).forEach((s) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `jantt-scale-btn ${s === props.currentScale ? "is-active" : ""}`;
    btn.dataset.scale = s;
    btn.textContent = text(props, s);
    btn.title = text(props, "scaleTitle", { scale: btn.textContent });
    btn.setAttribute("aria-pressed", String(s === props.currentScale));
    btn.addEventListener("click", () => propsRef.current.onScaleChange(s));
    scaleGroup.appendChild(btn);
  });
  centerZone.appendChild(scaleGroup);

  // 2b. Row Density Presets Group
  const densityGroup = document.createElement("div");
  densityGroup.className = "jantt-scale-group jantt-density-group";
  densityGroup.title = text(props, "density");
  densityGroup.innerHTML = `
    <button type="button" class="jantt-scale-btn ${props.rowHeightMode === "custom" && props.rowHeight === 32 ? "is-active" : ""}" data-val="32" title="${escapeHtml(text(props, "compactTitle"))}">${escapeHtml(text(props, "compact"))}</button>
    <button type="button" class="jantt-scale-btn ${props.rowHeightMode === "custom" && props.rowHeight === 46 ? "is-active" : ""}" data-val="46" title="${escapeHtml(text(props, "defaultTitle"))}">${escapeHtml(text(props, "default"))}</button>
    <button type="button" class="jantt-scale-btn ${props.rowHeightMode === "custom" && props.rowHeight === 64 ? "is-active" : ""}" data-val="64" title="${escapeHtml(text(props, "spaciousTitle"))}">${escapeHtml(text(props, "spacious"))}</button>
    <button type="button" class="jantt-scale-btn ${props.rowHeightMode === "fit" ? "is-active" : ""}" data-mode="fit" title="${escapeHtml(text(props, "fitTitle"))}">${escapeHtml(text(props, "fit"))}</button>
  `;

  densityGroup.querySelectorAll<HTMLButtonElement>(".jantt-scale-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const mode = btn.dataset.mode;
      if (mode === "fit") {
        propsRef.current.onRowHeightModeChange("fit");
      } else {
        const val = parseInt(btn.dataset.val || "46", 10);
        propsRef.current.onRowHeightChange(val);
      }
    });
  });
  centerZone.appendChild(densityGroup);

  // 2c. Active Date Filter Badge (Conditional)
  if (props.selectedDate && props.showDateFilterBadge !== false) {
    const dateFilterBadge = document.createElement("div");
    dateFilterBadge.className = "jantt-date-filter-badge";
    dateFilterBadge.title = text(props, "dateFilterTitle", { date: props.selectedDate });
    dateFilterBadge.innerHTML = `
      <span class="jantt-date-filter-icon">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
          <line x1="16" y1="2" x2="16" y2="6"></line>
          <line x1="8" y1="2" x2="8" y2="6"></line>
          <line x1="3" y1="10" x2="21" y2="10"></line>
        </svg>
      </span>
      <span class="jantt-date-filter-text">${escapeHtml(props.selectedDate)}</span>
      <button type="button" class="jantt-date-filter-clear" aria-label="${escapeHtml(text(props, "clearDate"))}" title="${escapeHtml(text(props, "clearFilter"))}">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    `;
    dateFilterBadge.addEventListener("click", () => propsRef.current.onClearDateFilter?.());
    centerZone.appendChild(dateFilterBadge);
  }

  toolbar.appendChild(centerZone);

  // ─────────────────────────────────────────────────────────────────────────────
  // ZONE 3: RIGHT (Critical Path, Search Input Box, Settings Popover Trigger)
  // ─────────────────────────────────────────────────────────────────────────────
  const rightZone = document.createElement("div");
  rightZone.className = "jantt-toolbar-right";

  // 3a. Critical Path Toggle Button
  const critBtn = document.createElement("button");
  critBtn.type = "button";
  critBtn.className = `jantt-critical-btn ${props.showCritical ? "is-active" : ""}`;
  critBtn.title = text(props, "criticalTitle");
  critBtn.setAttribute("aria-pressed", String(props.showCritical));
  critBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
    </svg>
    <span>${escapeHtml(criticalLabelText(props))}</span>
  `;
  critBtn.addEventListener("click", () => propsRef.current.onCriticalToggle());
  rightZone.appendChild(critBtn);

  // 3a2. Category Filter Select (when categories exist)
  const hasCategories = Boolean(
    props.onCategoryFilterChange &&
      ((props.categoryOptions && props.categoryOptions.length > 0) || (props.uncategorizedCount || 0) > 0)
  );
  const catSelect = document.createElement("select");
  catSelect.className = "jantt-category-select";
  catSelect.setAttribute("aria-label", text(props, "filterCategory"));
  catSelect.title = text(props, "filterCategoryTitle");
  catSelect.hidden = !hasCategories;
  if (hasCategories) {
    populateCategorySelect(catSelect, props);
  }
  catSelect.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val === "__multi__") return;
    propsRef.current.onCategoryFilterChange?.(val === "all" ? [] : [val]);
  });
  rightZone.appendChild(catSelect);

  // 3b. Search Input Box
  const searchBox = document.createElement("div");
  searchBox.className = "jantt-search-box";
  searchBox.innerHTML = `
    <span class="jantt-search-icon">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <circle cx="11" cy="11" r="8"></circle>
        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
      </svg>
    </span>
    <input type="text" class="jantt-search-input" placeholder="${escapeHtml(text(props, "searchPlaceholder"))}" aria-label="${escapeHtml(text(props, "search"))}" value="${escapeHtml(props.searchQuery)}" />
  `;
  const sInput = searchBox.querySelector<HTMLInputElement>(".jantt-search-input")!;
  sInput.addEventListener("input", (e) => {
    propsRef.current.onSearchChange((e.target as HTMLInputElement).value);
  });
  rightZone.appendChild(searchBox);

  // 3c. Settings Trigger Button & Popover
  const settingsWrap = document.createElement("div");
  settingsWrap.className = "jantt-settings-wrap";

  const popoverId = `jantt-settings-popover-${++popoverIdCounter}`;
  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "jantt-settings-btn";
  settingsBtn.title = text(props, "settingsTitle");
  settingsBtn.setAttribute("aria-label", text(props, "settings"));
  settingsBtn.setAttribute("aria-haspopup", "dialog");
  settingsBtn.setAttribute("aria-controls", popoverId);
  settingsBtn.setAttribute("aria-expanded", "false");
  settingsBtn.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <circle cx="12" cy="12" r="3"></circle>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
    </svg>
    <span>${escapeHtml(text(props, "settingsShort"))}</span>
  `;
  settingsWrap.appendChild(settingsBtn);

  // Settings Popover Panel
  const popover = renderSettingsPopover(propsRef, () => togglePopover(false, true));
  popover.id = popoverId;
  settingsWrap.appendChild(popover);

  const onDocClick = (e: MouseEvent) => {
    if (!settingsWrap.isConnected) {
      document.removeEventListener("pointerdown", onDocClick);
      document.removeEventListener("keydown", onDocKeydown);
      return;
    }
    if (!settingsWrap.contains(e.target as Node)) {
      togglePopover(false);
    }
  };

  const onDocKeydown = (e: KeyboardEvent) => {
    if (!settingsWrap.isConnected) {
      document.removeEventListener("pointerdown", onDocClick);
      document.removeEventListener("keydown", onDocKeydown);
      return;
    }
    if (e.key === "Escape" && popover.classList.contains("is-open")) {
      togglePopover(false, true);
    }
  };

  /**
   * Places the panel directly under its trigger and fits it inside the chart and the viewport:
   * the chart root clips overflow, so the panel never flips above the toolbar; instead its height
   * is capped to the space below (it scrolls internally) and it is left-aligned when right-aligning
   * would push it past the chart's left edge. Phones get a bottom sheet from CSS instead.
   */
  const positionPopover = () => {
    const root = toolbar.closest<HTMLElement>(".jantt-container");
    const triggerRect = settingsWrap.getBoundingClientRect();
    const rootRect = root?.getBoundingClientRect();
    const bottomLimit = Math.min(window.innerHeight, rootRect && rootRect.height > 0 ? rootRect.bottom : window.innerHeight);
    const available = Math.floor(bottomLimit - triggerRect.bottom - 16);
    popover.style.setProperty("--jantt-popover-max-h", `${Math.max(160, available)}px`);
    const leftLimit = (rootRect ? rootRect.left : 0) + 8;
    const width = popover.offsetWidth || 310;
    popover.classList.toggle("is-align-left", triggerRect.width > 0 && triggerRect.right - width < leftLimit);
  };

  const togglePopover = (open?: boolean, restoreFocus = false) => {
    const wasOpen = popover.classList.contains("is-open");
    const isOpen = open !== undefined ? open : !wasOpen;
    if (isOpen) positionPopover();
    popover.classList.toggle("is-open", isOpen);
    settingsBtn.classList.toggle("is-active", isOpen);
    settingsBtn.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) {
      document.addEventListener("pointerdown", onDocClick);
      document.addEventListener("keydown", onDocKeydown);
      if (!wasOpen) popover.focus({ preventScroll: true });
    } else {
      document.removeEventListener("pointerdown", onDocClick);
      document.removeEventListener("keydown", onDocKeydown);
      if (wasOpen && restoreFocus) settingsBtn.focus({ preventScroll: true });
    }
    propsRef.current.onSettingsOpenChange?.(isOpen);
  };

  if (props.isSettingsOpen) {
    popover.classList.add("is-open");
    settingsBtn.classList.add("is-active");
    settingsBtn.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onDocClick);
    document.addEventListener("keydown", onDocKeydown);
  }

  settingsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover();
  });

  rightZone.appendChild(settingsWrap);
  toolbar.appendChild(rightZone);

  // Attach teardown handler for when toolbar DOM is unmounted or replaced
  (toolbar as any).__cleanup = () => {
    document.removeEventListener("pointerdown", onDocClick);
    document.removeEventListener("keydown", onDocKeydown);
  };

  return toolbar;
}

/**
 * Updates an existing toolbar DOM element in-place to avoid destroying input elements
 * or active slider drag sessions.
 */
export function updateToolbar(toolbar: HTMLElement, nextProps: ToolbarProps): void {
  const propsRef = (toolbar as any).__propsRef as { current: ToolbarProps } | undefined;
  if (propsRef) {
    propsRef.current = nextProps;
  }

  // 1. Left Zone
  const titleSpan = toolbar.querySelector<HTMLSpanElement>(".jantt-title");
  if (titleSpan) titleSpan.textContent = nextProps.meta?.title || text(nextProps, "projectTitle");
  const badgeSpan = toolbar.querySelector<HTMLSpanElement>(".jantt-badge");
  if (badgeSpan) badgeSpan.textContent = taskBadgeText(nextProps);

  // 2. Center Zone
  // 2a. Zoom Slider & Presets
  const zoomSlider = toolbar.querySelector<HTMLInputElement>(".jantt-zoom-slider");
  if (zoomSlider && document.activeElement !== zoomSlider) {
    zoomSlider.value = String(dayWidthToSlider(nextProps.dayWidth));
  }
  const zoomLabel = toolbar.querySelector<HTMLSpanElement>(".jantt-zoom-label");
  if (zoomLabel) zoomLabel.textContent = formatZoomReadout(nextProps.dayWidth);

  toolbar.querySelectorAll<HTMLButtonElement>(".jantt-time-scale-group .jantt-scale-btn, .jantt-zoom-strip .jantt-scale-btn").forEach((btn) => {
    const isActive = (btn.dataset.scale || btn.textContent) === nextProps.currentScale;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
  });

  // 2b. Row Height Slider & Presets
  const rhSlider = toolbar.querySelector<HTMLInputElement>(".jantt-rowheight-slider");
  if (rhSlider) {
    rhSlider.title = text(nextProps, "rowHeightTitle", { height: nextProps.rowHeight });
    if (document.activeElement !== rhSlider) {
      rhSlider.value = String(nextProps.rowHeight);
    }
    rhSlider.disabled = nextProps.rowHeightMode === "fit";
    rhSlider.style.opacity = nextProps.rowHeightMode === "fit" ? "0.45" : "1";
    rhSlider.style.pointerEvents = nextProps.rowHeightMode === "fit" ? "none" : "auto";
  }
  const rhDecBtn = toolbar.querySelector<HTMLButtonElement>(".is-rh-dec");
  if (rhDecBtn) {
    rhDecBtn.disabled = nextProps.rowHeightMode === "fit" || nextProps.rowHeight <= MIN_ROW_HEIGHT;
  }
  const rhIncBtn = toolbar.querySelector<HTMLButtonElement>(".is-rh-inc");
  if (rhIncBtn) {
    rhIncBtn.disabled = nextProps.rowHeightMode === "fit" || nextProps.rowHeight >= MAX_ROW_HEIGHT;
  }
  const rhLabel = toolbar.querySelector<HTMLSpanElement>(".jantt-rowheight-label");
  if (rhLabel) {
    rhLabel.textContent = nextProps.rowHeightMode === "fit" ? text(nextProps, "fit") : `${nextProps.rowHeight}px`;
  }

  toolbar.querySelectorAll<HTMLButtonElement>(".jantt-density-group .jantt-scale-btn, .jantt-rowheight-strip .jantt-scale-btn").forEach((btn) => {
    const isFit = btn.dataset.mode === "fit";
    const val = parseInt(btn.dataset.val || "0", 10);
    const isActive = isFit ? nextProps.rowHeightMode === "fit" : (nextProps.rowHeightMode === "custom" && nextProps.rowHeight === val);
    btn.classList.toggle("is-active", isActive);
  });

  // 2c. Critical Path Button
  const critBtn = toolbar.querySelector<HTMLButtonElement>(".jantt-critical-btn");
  if (critBtn) {
    critBtn.classList.toggle("is-active", nextProps.showCritical);
    critBtn.setAttribute("aria-pressed", String(nextProps.showCritical));
    const span = critBtn.querySelector("span");
    if (span) span.textContent = criticalLabelText(nextProps);
  }

  // 2d. Date Filter Badge
  const centerZone = toolbar.querySelector<HTMLElement>(".jantt-toolbar-center");
  let dateFilterBadge = toolbar.querySelector<HTMLElement>(".jantt-date-filter-badge");
  const shouldShowBadge = Boolean(nextProps.selectedDate && nextProps.showDateFilterBadge !== false);
  if (shouldShowBadge) {
    if (!dateFilterBadge && centerZone) {
      dateFilterBadge = document.createElement("div");
      dateFilterBadge.className = "jantt-date-filter-badge";
      dateFilterBadge.title = text(nextProps, "dateFilterTitle", { date: nextProps.selectedDate! });
      dateFilterBadge.innerHTML = `
        <span class="jantt-date-filter-icon">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
            <line x1="16" y1="2" x2="16" y2="6"></line>
            <line x1="8" y1="2" x2="8" y2="6"></line>
            <line x1="3" y1="10" x2="21" y2="10"></line>
          </svg>
        </span>
        <span class="jantt-date-filter-text">${escapeHtml(nextProps.selectedDate!)}</span>
        <button type="button" class="jantt-date-filter-clear" aria-label="${escapeHtml(text(nextProps, "clearDate"))}" title="${escapeHtml(text(nextProps, "clearFilter"))}">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      `;
      dateFilterBadge.addEventListener("click", () => propsRef?.current.onClearDateFilter?.());
      centerZone.appendChild(dateFilterBadge);
    } else if (dateFilterBadge) {
      dateFilterBadge.title = text(nextProps, "dateFilterTitle", { date: nextProps.selectedDate! });
      const txt = dateFilterBadge.querySelector<HTMLSpanElement>(".jantt-date-filter-text");
      if (txt) txt.textContent = nextProps.selectedDate!;
    }
  } else if (dateFilterBadge) {
    dateFilterBadge.remove();
  }

  // 3. Right Zone: Category Filter & Search Input
  const catSelect = toolbar.querySelector<HTMLSelectElement>(".jantt-category-select");
  if (catSelect) {
    const hasCategories = Boolean(
      nextProps.onCategoryFilterChange &&
        ((nextProps.categoryOptions && nextProps.categoryOptions.length > 0) || (nextProps.uncategorizedCount || 0) > 0)
    );
    catSelect.hidden = !hasCategories;
    if (hasCategories) {
      populateCategorySelect(catSelect, nextProps);
    }
  }
  const sInput = toolbar.querySelector<HTMLInputElement>(".jantt-search-input");
  if (sInput && document.activeElement !== sInput) {
    sInput.value = nextProps.searchQuery;
  }

  // 3b. Add Task button follows the current permissions (e.g. a viewer/editor role switch)
  const addBtn = toolbar.querySelector<HTMLButtonElement>(".jantt-add-task-btn");
  if (nextProps.onAddTask && !addBtn && propsRef) {
    const settingsWrap = toolbar.querySelector<HTMLElement>(".jantt-settings-wrap");
    settingsWrap?.parentElement?.insertBefore(createAddTaskButton(propsRef), settingsWrap);
  } else if (!nextProps.onAddTask && addBtn) {
    addBtn.remove();
  }

  // 4. Settings Popover internal states
  toolbar.querySelectorAll<HTMLButtonElement>(".jantt-routing-group .jantt-scale-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.routing === nextProps.currentRouting);
  });
  const activeTimeFmt = nextProps.timeFormat === "24h" ? "24h" : "12h";
  toolbar.querySelectorAll<HTMLButtonElement>(".jantt-timeformat-group .jantt-scale-btn").forEach((btn) => {
    const active = btn.dataset.timeformat === activeTimeFmt;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });

  syncCascadeSwitch(toolbar, nextProps);

  const baselinesBtn = toolbar.querySelector<HTMLButtonElement>('[data-switch="baselines"]');
  if (baselinesBtn) {
    baselinesBtn.classList.toggle("is-active", Boolean(nextProps.showBaselines));
    baselinesBtn.setAttribute("aria-checked", String(Boolean(nextProps.showBaselines)));
  }

  syncAutoColorControls(toolbar, nextProps);
  syncDayShadingControls(toolbar, nextProps);

  const popover = toolbar.querySelector<HTMLElement>(".jantt-settings-popover");
  const settingsBtn = toolbar.querySelector<HTMLButtonElement>(".jantt-settings-btn");
  if (popover && settingsBtn && nextProps.isSettingsOpen !== undefined) {
    popover.classList.toggle("is-open", nextProps.isSettingsOpen);
    settingsBtn.classList.toggle("is-active", nextProps.isSettingsOpen);
    settingsBtn.setAttribute("aria-expanded", String(nextProps.isSettingsOpen));
  }

  // 5. Data & Persistence actions follow the callbacks currently provided
  const nextDataKey = dataActionsKey(nextProps);
  if (popover && propsRef && (toolbar as any).__dataActionsKey !== nextDataKey) {
    (toolbar as any).__dataActionsKey = nextDataKey;
    popover.querySelector(".jantt-settings-data-section")?.remove();
    const closeBtn = popover.querySelector<HTMLButtonElement>(".jantt-settings-close-btn");
    const section = renderDataSection(propsRef, () => closeBtn?.click());
    if (section) popover.appendChild(section);
  }
}

/**
 * Builds the optional "Data & Persistence" section (divider included), or null when no data
 * callbacks are provided.
 */
function renderDataSection(propsRef: ToolbarPropsRef, onClose: () => void): HTMLElement | null {
  const props = propsRef.current;
  if (!props.onOpenAutoSave && !props.onImportJson && !props.onExportJson && !props.onExportCsv) {
    return null;
  }

  const section = document.createElement("div");
  section.className = "jantt-settings-data-section";
  section.innerHTML = `
    <div class="jantt-settings-divider"></div>
    <div class="jantt-settings-section">
      <div class="jantt-settings-section-title">${escapeHtml(text(props, "data"))}</div>
      ${props.onOpenAutoSave ? `
        <button type="button" class="jantt-settings-action-btn" data-action="open-autosave" title="${escapeHtml(text(props, "autosaveTitle"))}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
            <polyline points="17 21 17 13 7 13 7 21"></polyline>
            <polyline points="7 3 7 8 15 8"></polyline>
          </svg>
          <span>${escapeHtml(text(props, "autosave"))}</span>
        </button>
      ` : ""}
      <div class="jantt-settings-action-grid">
        ${props.onImportJson ? `
          <button type="button" class="jantt-settings-action-btn" data-action="import-json" title="${escapeHtml(text(props, "importTitle"))}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="17 8 12 3 7 8"></polyline>
              <line x1="12" y1="3" x2="12" y2="15"></line>
            </svg>
            <span>${escapeHtml(text(props, "import"))}</span>
          </button>
        ` : ""}
        ${props.onExportJson ? `
          <button type="button" class="jantt-settings-action-btn" data-action="export-json" title="${escapeHtml(text(props, "exportJsonTitle"))}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            <span>${escapeHtml(text(props, "exportJson"))}</span>
          </button>
        ` : ""}
        ${props.onExportCsv ? `
          <button type="button" class="jantt-settings-action-btn" data-action="export-csv" title="${escapeHtml(text(props, "exportCsvTitle"))}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
              <line x1="16" y1="13" x2="8" y2="13"></line>
              <line x1="16" y1="17" x2="8" y2="17"></line>
            </svg>
            <span>${escapeHtml(text(props, "exportCsv"))}</span>
          </button>
        ` : ""}
      </div>
    </div>
  `;

  const bindAction = (action: string, run: () => void) => {
    section.querySelector<HTMLElement>(`[data-action="${action}"]`)?.addEventListener("click", (e) => {
      e.stopPropagation();
      onClose();
      run();
    });
  };
  bindAction("open-autosave", () => propsRef.current.onOpenAutoSave?.());
  bindAction("import-json", () => propsRef.current.onImportJson?.());
  bindAction("export-json", () => propsRef.current.onExportJson?.());
  bindAction("export-csv", () => propsRef.current.onExportCsv?.());

  return section;
}

/**
 * Builds the floating Chart Settings Popover.
 * Provides intuitive controls for:
 * 1. Dependency Link Routing Style (90° Orthogonal, Curved, Direct)
 * 2. Engine Auto-Cascade Rule
 * 3. Baseline Comparisons
 */
function renderSettingsPopover(propsRef: ToolbarPropsRef, onClose: () => void): HTMLElement {
  const panel = document.createElement("div");
  panel.className = "jantt-settings-popover";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", text(propsRef.current, "settings"));
  panel.tabIndex = -1;

  const props = propsRef.current;

  panel.innerHTML = `
    <div class="jantt-settings-header">
      <div class="jantt-settings-title">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="3"></circle>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
        </svg>
        <span>${escapeHtml(text(props, "settings"))}</span>
      </div>
      <button type="button" class="jantt-settings-close-btn" aria-label="${escapeHtml(text(props, "closeSettings"))}">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>

    <!-- Section 0: Timeline Zoom & Row Sizing -->
    <div class="jantt-settings-section">
      <div class="jantt-settings-section-title">${escapeHtml(text(props, "zoomSizing"))}</div>
      <div class="jantt-settings-row">
        <label class="jantt-settings-label">${escapeHtml(text(props, "dayWidth"))}</label>
        <div class="jantt-settings-slider-wrap">
          <button type="button" class="jantt-zoom-btn is-zoom-out" aria-label="${escapeHtml(text(props, "zoomOut"))}" title="${escapeHtml(text(props, "zoomOutTitle"))}">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <input type="range" class="jantt-zoom-slider" min="0" max="1000" step="1" aria-label="${escapeHtml(text(props, "zoomSlider"))}" />
          <button type="button" class="jantt-zoom-btn is-zoom-in" aria-label="${escapeHtml(text(props, "zoomIn"))}" title="${escapeHtml(text(props, "zoomInTitle"))}">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <span class="jantt-zoom-label"></span>
        </div>
      </div>
      <div class="jantt-settings-row">
        <label class="jantt-settings-label">${escapeHtml(text(props, "timeClock"))}</label>
        <div class="jantt-scale-group jantt-timeformat-group">
          <button type="button" class="jantt-scale-btn ${(props.timeFormat || "12h") === "12h" ? "is-active" : ""}" data-timeformat="12h" aria-pressed="${(props.timeFormat || "12h") === "12h"}">${escapeHtml(text(props, "twelveHour"))}</button>
          <button type="button" class="jantt-scale-btn ${props.timeFormat === "24h" ? "is-active" : ""}" data-timeformat="${escapeHtml(text(props, "twentyFourHour"))}" aria-pressed="${props.timeFormat === "24h"}">${escapeHtml(text(props, "twentyFourHour"))}</button>
        </div>
      </div>
      <div class="jantt-settings-row">
        <label class="jantt-settings-label">${escapeHtml(text(props, "rowHeight"))}</label>
        <div class="jantt-settings-slider-wrap">
          <button type="button" class="jantt-zoom-btn is-rh-dec" aria-label="${escapeHtml(text(props, "rowHeightDecrease"))}" title="${escapeHtml(text(props, "rowHeightDecreaseTitle"))}" ${props.rowHeightMode === "fit" || props.rowHeight <= MIN_ROW_HEIGHT ? "disabled" : ""}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <input type="range" class="jantt-rowheight-slider" min="${MIN_ROW_HEIGHT}" max="${MAX_ROW_HEIGHT}" step="2" aria-label="${escapeHtml(text(props, "rowHeightSlider"))}" ${props.rowHeightMode === "fit" ? "disabled style='opacity: 0.45; pointer-events: none;'" : ""} />
          <button type="button" class="jantt-zoom-btn is-rh-inc" aria-label="${escapeHtml(text(props, "rowHeightIncrease"))}" title="${escapeHtml(text(props, "rowHeightIncreaseTitle"))}" ${props.rowHeightMode === "fit" || props.rowHeight >= MAX_ROW_HEIGHT ? "disabled" : ""}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <span class="jantt-rowheight-label"></span>
        </div>
      </div>
    </div>

    <div class="jantt-settings-divider"></div>

    <!-- Section 1: Dependencies & Routing -->
    <div class="jantt-settings-section">
      <div class="jantt-settings-section-title">${escapeHtml(text(props, "connectors"))}</div>
      <div class="jantt-settings-row">
        <label class="jantt-settings-label">${escapeHtml(text(props, "routing"))}</label>
        <div class="jantt-scale-group jantt-routing-group">
          <button type="button" class="jantt-scale-btn ${props.currentRouting === "orthogonal" ? "is-active" : ""}" data-routing="orthogonal">${escapeHtml(text(props, "orthogonal"))}</button>
          <button type="button" class="jantt-scale-btn ${props.currentRouting === "curved" ? "is-active" : ""}" data-routing="curved">${escapeHtml(text(props, "curved"))}</button>
          <button type="button" class="jantt-scale-btn ${props.currentRouting === "direct" ? "is-active" : ""}" data-routing="direct">${escapeHtml(text(props, "direct"))}</button>
        </div>
      </div>
    </div>

    <div class="jantt-settings-divider"></div>

    <!-- Section 2: Engine & Rules -->
    <div class="jantt-settings-section">
      <div class="jantt-settings-section-title">${escapeHtml(text(props, "engine"))}</div>

      <!-- Auto-Cascade Toggle -->
      <div class="jantt-settings-switch-row" data-action="toggle-cascade" title="${escapeHtml(text(props, "cascadeTitle"))}">
        <div class="jantt-settings-switch-info">
          <span class="jantt-settings-switch-label">${escapeHtml(text(props, "cascade"))}</span>
          <span class="jantt-settings-switch-sub">${escapeHtml(text(props, "cascadeHint"))}</span>
        </div>
        <button type="button" class="jantt-toggle-switch" role="switch" data-switch="auto-cascade" aria-label="${escapeHtml(text(props, "cascadeSwitch"))}">
          <span class="jantt-toggle-thumb"></span>
        </button>
      </div>

      <!-- Baselines Toggle -->
      <div class="jantt-settings-switch-row" data-action="toggle-baselines" title="${escapeHtml(text(props, "baselinesTitle"))}">
        <div class="jantt-settings-switch-info">
          <span class="jantt-settings-switch-label">${escapeHtml(text(props, "baselines"))}</span>
          <span class="jantt-settings-switch-sub">${escapeHtml(text(props, "baselinesHint"))}</span>
        </div>
        <button type="button" class="jantt-toggle-switch ${props.showBaselines ? "is-active" : ""}" role="switch" aria-checked="${Boolean(props.showBaselines)}" data-switch="baselines" aria-label="${escapeHtml(text(props, "baselinesSwitch"))}">
          <span class="jantt-toggle-thumb"></span>
        </button>
      </div>
    </div>

    <div class="jantt-settings-divider"></div>

    <!-- Section 3: Task Coloring (Non-Destructive Worksheet Lens) -->
    <div class="jantt-settings-section">
      <div class="jantt-settings-section-title">${escapeHtml(text(props, "coloring"))}</div>
      <div class="jantt-settings-row">
        <div class="jantt-autocolor-grid" role="group" aria-label="${escapeHtml(text(props, "autoColorMode"))}">
          ${AUTO_COLOR_STRATEGIES.map((s) => {
            const active = normalizeAutoColorConfig(props.autoColor).strategy === s.id;
            const keys = AUTO_COLOR_LABEL_KEYS[s.id];
            return `<button type="button" class="jantt-scale-btn ${active ? "is-active" : ""}" data-autocolor-strategy="${s.id}" aria-pressed="${active}" title="${escapeHtml(text(props, keys.desc))}">${escapeHtml(text(props, keys.label))}</button>`;
          }).join("")}
        </div>
        <div class="jantt-autocolor-desc"></div>
      </div>

      <div class="jantt-settings-switch-row" data-action="toggle-autocolor-mute-done" title="${escapeHtml(text(props, "muteDoneTitle"))}">
        <div class="jantt-settings-switch-info">
          <span class="jantt-settings-switch-label">${escapeHtml(text(props, "muteDone"))}</span>
          <span class="jantt-settings-switch-sub">${escapeHtml(text(props, "muteDoneHint"))}</span>
        </div>
        <button type="button" class="jantt-toggle-switch ${normalizeAutoColorConfig(props.autoColor).muteCompleted ? "is-active" : ""}" role="switch" aria-checked="${normalizeAutoColorConfig(props.autoColor).muteCompleted}" data-switch="autocolor-mute-done" aria-label="${escapeHtml(text(props, "muteDone"))}">
          <span class="jantt-toggle-thumb"></span>
        </button>
      </div>
    </div>

    <div class="jantt-settings-divider"></div>

    <!-- Section 4: Composable Day Shading -->
    <div class="jantt-settings-section">
      <div class="jantt-settings-section-title">${escapeHtml(text(props, "dayShading"))}</div>
      <div class="jantt-settings-switch-row" data-action="toggle-day-shading" title="${escapeHtml(text(props, "dayShadingTitle"))}">
        <div class="jantt-settings-switch-info">
          <span class="jantt-settings-switch-label">${escapeHtml(text(props, "shadeDays"))}</span>
          <span class="jantt-settings-switch-sub">${escapeHtml(text(props, "shadingHint"))}</span>
        </div>
        <button type="button" class="jantt-toggle-switch ${normalizeDayShadingConfig(props.dayShading).enabled ? "is-active" : ""}" role="switch" aria-checked="${normalizeDayShadingConfig(props.dayShading).enabled}" data-switch="day-shading" aria-label="${escapeHtml(text(props, "shadeDays"))}">
          <span class="jantt-toggle-thumb"></span>
        </button>
      </div>
      <div class="jantt-dayshading-controls"${normalizeDayShadingConfig(props.dayShading).enabled ? "" : " hidden"}>
        <div class="jantt-dayshading-rules" role="group" aria-label="${escapeHtml(text(props, "shadingRules"))}">
          <button type="button" class="jantt-scale-btn" data-dayshading-rule="weekends" title="${escapeHtml(text(props, "shadeWeekends"))}">${escapeHtml(text(props, "weekends"))}</button>
          <button type="button" class="jantt-scale-btn" data-dayshading-rule="oddDays" title="${escapeHtml(text(props, "shadeOdd"))}">${escapeHtml(text(props, "oddDays"))}</button>
          <button type="button" class="jantt-scale-btn" data-dayshading-rule="evenDays" title="${escapeHtml(text(props, "shadeEven"))}">${escapeHtml(text(props, "evenDays"))}</button>
          <button type="button" class="jantt-scale-btn" data-dayshading-rule="monthEnds" title="${escapeHtml(text(props, "shadeMonthEnds"))}">${escapeHtml(text(props, "monthEnds"))}</button>
        </div>
        <div class="jantt-dayshading-weekdays" role="group" aria-label="${escapeHtml(text(props, "shadedWeekdays"))}">
          ${WEEKDAY_OPTIONS.map(
            (opt) => {
              const keys = WEEKDAY_LABEL_KEYS[opt.dow];
              const dayName = text(props, keys.name);
              const dayLetter = text(props, keys.letter);
              return `<button type="button" class="jantt-weekday-btn" data-dayshading-dow="${opt.dow}" title="${escapeHtml(dayName)}" aria-label="${escapeHtml(text(props, "shadeWeekday", { day: dayName }))}">${escapeHtml(dayLetter)}</button>`;
            }
          ).join("")}
        </div>
        <div class="jantt-dayshading-desc"></div>
      </div>
    </div>

  `;

  const dataSection = renderDataSection(propsRef, onClose);
  if (dataSection) panel.appendChild(dataSection);

  // Prevent popover clicks from bubbling to document listener
  panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  panel.addEventListener("click", (e) => e.stopPropagation());

  // Close button
  const closeBtn = panel.querySelector<HTMLButtonElement>(".jantt-settings-close-btn")!;
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClose();
  });

  // Zoom & Row Sizing continuous sliders inside Settings Popover
  const zoomSlider = panel.querySelector<HTMLInputElement>(".jantt-zoom-slider");
  const zoomOutBtn = panel.querySelector<HTMLButtonElement>(".is-zoom-out");
  const zoomInBtn = panel.querySelector<HTMLButtonElement>(".is-zoom-in");
  const zoomLabel = panel.querySelector<HTMLSpanElement>(".jantt-zoom-label");
  zoomSlider!.value = String(dayWidthToSlider(props.dayWidth));
  if (zoomLabel) zoomLabel.textContent = formatZoomReadout(props.dayWidth);

  zoomSlider?.addEventListener("input", (e) => {
    const val = parseFloat((e.target as HTMLInputElement).value);
    if (!isNaN(val)) {
      const nextWidth = sliderToDayWidth(val);
      if (zoomLabel) zoomLabel.textContent = formatZoomReadout(nextWidth);
      propsRef.current.onDayWidthChange(nextWidth);
    }
  });

  zoomOutBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    propsRef.current.onDayWidthChange(Math.max(DAY_WIDTH_MIN, Math.round((propsRef.current.dayWidth / 1.25) * 10) / 10));
  });

  zoomInBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    propsRef.current.onDayWidthChange(Math.min(DAY_WIDTH_MAX, Math.round((propsRef.current.dayWidth * 1.25) * 10) / 10));
  });

  const rhSlider = panel.querySelector<HTMLInputElement>(".jantt-rowheight-slider");
  const rhDecBtn = panel.querySelector<HTMLButtonElement>(".is-rh-dec");
  const rhIncBtn = panel.querySelector<HTMLButtonElement>(".is-rh-inc");
  const rhLabel = panel.querySelector<HTMLSpanElement>(".jantt-rowheight-label");
  const fit = props.rowHeightMode === "fit";
  rhSlider!.value = String(props.rowHeight);
  rhSlider!.title = text(props, "rowHeightTitle", { height: props.rowHeight });
  rhSlider!.disabled = fit;
  if (fit) {
    rhSlider!.style.opacity = "0.45";
    rhSlider!.style.pointerEvents = "none";
  }
  rhLabel!.textContent = fit ? text(props, "fit") : `${props.rowHeight}px`;
  rhSlider?.addEventListener("input", (e) => {
    const val = parseInt((e.target as HTMLInputElement).value, 10);
    if (!isNaN(val)) {
      if (rhLabel) rhLabel.textContent = `${val}px`;
      propsRef.current.onRowHeightChange(val);
    }
  });
  rhDecBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (propsRef.current.rowHeightMode === "fit") return;
    const next = Math.max(MIN_ROW_HEIGHT, propsRef.current.rowHeight - 2);
    if (rhLabel) rhLabel.textContent = `${next}px`;
    propsRef.current.onRowHeightChange(next);
  });
  rhIncBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (propsRef.current.rowHeightMode === "fit") return;
    const next = Math.min(MAX_ROW_HEIGHT, propsRef.current.rowHeight + 2);
    if (rhLabel) rhLabel.textContent = `${next}px`;
    propsRef.current.onRowHeightChange(next);
  });

  // Link routing buttons
  const routingBtns = panel.querySelectorAll<HTMLButtonElement>(".jantt-routing-group .jantt-scale-btn");
  routingBtns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const routing = btn.dataset.routing as LinkRoutingStyle;
      propsRef.current.onRoutingChange(routing);
    });
  });

  // Time clock format buttons (12h AM/PM vs 24h)
  const tfBtns = panel.querySelectorAll<HTMLButtonElement>(".jantt-timeformat-group .jantt-scale-btn");
  tfBtns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const fmt = btn.dataset.timeformat === "24h" ? "24h" : "12h";
      propsRef.current.onTimeFormatChange?.(fmt);
    });
  });

  // Auto-cascade switch & row toggle (inert in read-only charts)
  syncCascadeSwitch(panel, props);
  const cascadeRow = panel.querySelector<HTMLElement>('[data-action="toggle-cascade"]');
  cascadeRow?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (propsRef.current.readOnly) return;
    propsRef.current.onAutoCascadeToggle();
  });

  // Baselines switch & row toggle
  const baselinesRow = panel.querySelector<HTMLElement>('[data-action="toggle-baselines"]');
  baselinesRow?.addEventListener("click", (e) => {
    e.stopPropagation();
    propsRef.current.onBaselinesToggle?.();
  });

  // Auto-Color strategy selector & Mute Completed toggle
  syncAutoColorControls(panel, props);
  panel.querySelectorAll<HTMLButtonElement>("[data-autocolor-strategy]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const strategy = (btn.dataset.autocolorStrategy || "off") as AutoColorStrategy;
      const cur = normalizeAutoColorConfig(propsRef.current.autoColor);
      const next = { ...cur, strategy };
      syncAutoColorControls(panel, { ...propsRef.current, autoColor: next });
      propsRef.current.onAutoColorChange?.(next);
    });
  });

  const muteDoneRow = panel.querySelector<HTMLElement>('[data-action="toggle-autocolor-mute-done"]');
  muteDoneRow?.addEventListener("click", (e) => {
    e.stopPropagation();
    const cur = normalizeAutoColorConfig(propsRef.current.autoColor);
    if (cur.strategy === "off") return;
    const next = { ...cur, muteCompleted: !cur.muteCompleted };
    syncAutoColorControls(panel, { ...propsRef.current, autoColor: next });
    propsRef.current.onAutoColorChange?.(next);
  });

  // Composable Day Shading controls
  syncDayShadingControls(panel, props);
  const applyDayShading = (next: DayShadingConfig) => {
    const normalized = normalizeDayShadingConfig(next);
    syncDayShadingControls(panel, { ...propsRef.current, dayShading: normalized });
    propsRef.current.onDayShadingChange?.(normalized);
  };
  panel.querySelector<HTMLElement>('[data-action="toggle-day-shading"]')?.addEventListener("click", (e) => {
    e.stopPropagation();
    const cur = normalizeDayShadingConfig(propsRef.current.dayShading);
    applyDayShading({ ...cur, enabled: !cur.enabled });
  });
  panel.querySelectorAll<HTMLButtonElement>("[data-dayshading-rule]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const cur = normalizeDayShadingConfig(propsRef.current.dayShading);
      const rule = btn.dataset.dayshadingRule;
      if (rule === "weekends") {
        applyDayShading(toggleWeekendsInConfig(cur));
      } else if (rule === "oddDays") {
        applyDayShading({ ...cur, enabled: true, oddDays: !cur.oddDays });
      } else if (rule === "evenDays") {
        applyDayShading({ ...cur, enabled: true, evenDays: !cur.evenDays });
      } else if (rule === "monthEnds") {
        applyDayShading({ ...cur, enabled: true, monthEnds: !cur.monthEnds });
      }
    });
  });
  panel.querySelectorAll<HTMLButtonElement>("[data-dayshading-dow]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const dow = parseInt(btn.dataset.dayshadingDow || "-1", 10);
      applyDayShading(toggleWeekdayInConfig(propsRef.current.dayShading, dow));
    });
  });

  return panel;
}
