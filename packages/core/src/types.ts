/**
 * Jantt Core Types
 * Specification for the JSON Gantt Chart engine
 */

import type { DependencyType, DependencyItem, DependencyObject } from "./dependencies";
import type { WorkingCalendar, CalendarPreset } from "./calendar";
import type { ProjectBaselineSnapshot } from "./baselines";
import type { DayShadingConfig, NormalizedDayShadingConfig } from "./day-shading";
import type { TaskSortConfig } from "./task-sort";
import type { TaskAttributeFilter, TaskExclusionConfig } from "./task-filter";
import type { JanttLocale } from "./timeline-locales";
import type { TaskSidebarOptions } from "./sidebar";
import type { ToolbarTranslation } from "./renderers/toolbar";

export type { DependencyType, DependencyRelation, DependencyItem, DependencyObject, DependsOnValue } from "./dependencies";
export type { DayOfWeek, CalendarPreset, RegionCode, HolidayDefinition, WorkingCalendar } from "./calendar";
export type { ProjectBaselineSnapshot, TaskBaselineEntry, TaskVarianceMetric, BaselineVarianceSummary } from "./baselines";
export type { DayShadingConfig, NormalizedDayShadingConfig } from "./day-shading";
export type { TaskSortColumn, TaskSortDirection, TaskSortConfig } from "./task-sort";
export type {
  TaskFlagKey,
  TaskFlagOption,
  CustomFieldRule,
  TaskAttributeFilter,
  NormalizedTaskAttributeFilter,
  TaskDateScopeMode,
  TaskDateScopeFilter,
  NormalizedTaskDateScopeFilter,
  TaskExclusionConfig,
  NormalizedTaskExclusions,
  TaskExclusionDimension,
  TaskExclusionMatch
} from "./task-filter";

export interface JanttMeta {
  title?: string;
  person?: string;
  start?: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
  end?: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
  chartStart?: string; // Backwards-compatible alias for start
  chartEnd?: string; // Backwards-compatible alias for end
  defaultGapDays?: number;
  /** Default resource capacity in allocation units (1 = 100%). */
  defaultResourceCapacity?: number;
  /** Resource-specific capacities keyed by person ID or name. */
  resourceCapacities?: Record<string, number>;
  scale?: TimeScale;
  linkRouting?: LinkRoutingStyle;
  showCriticalPath?: boolean;
  showBaselines?: boolean;
  autoCascade?: boolean;
  autoColor?: AutoColorConfig;
  /** Board-defined statuses (see custom-status.ts); built-ins always exist. */
  statuses?: import("./custom-status").CustomStatusDef[];
  timeFormat?: TimeFormat;
  calendar?: WorkingCalendar | CalendarPreset;
  useWorkingDays?: boolean;
  /** Contractual completion deadline (YYYY-MM-DD) used for float and on-time probability. */
  targetDate?: string;
  /**
   * When true, view-only viewers (signed out, or members with the viewer role) see no count of
   * tasks anywhere: no column totals, task-count badges, per-group filter counts or summary
   * figures. Editors and owners still see every count. Absent means counts are shown.
   */
  hideCounts?: boolean;
  baselines?: ProjectBaselineSnapshot[];
  activeBaselineId?: string;
  generatedAt?: string;
  revision?: number;
  contentHash?: string;
  updatedAt?: string;
  sync?: PlanSyncMeta;
  tombstones?: Record<string, { deletedAt: string; entityType?: string }>;
  [key: string]: unknown;
}

export interface PlanSyncMeta {
  revision: number;
  contentHash: string;
  updatedAt: string;
  clientId?: string;
  baseRevision?: number;
  [key: string]: unknown;
}

export interface ConflictRecord {
  type: "task_field" | "task_deletion" | "note" | "meta";
  entityId: string;
  field?: string;
  localValue: unknown;
  remoteValue: unknown;
  resolvedValue: unknown;
  resolution: "local" | "remote" | "merged";
  description: string;
}

export interface ReconcileResult {
  mergedData: JanttData;
  hasConflicts: boolean;
  conflicts: ConflictRecord[];
  summary: {
    tasksAdded: number;
    tasksUpdated: number;
    tasksDeleted: number;
    notesUpdated: number;
    fieldsMerged: number;
    tombstonesPreserved?: number;
  };
  remoteChanged: boolean;
  localChanged: boolean;
}

export interface SnapshotEntry {
  id: string;
  projectId: string;
  timestamp: string;
  reason: string;
  data: JanttData;
  taskCount: number;
  contentHash: string;
}

export type LinkRoutingStyle = "orthogonal" | "curved" | "direct";

export interface Category {
  label: string;
  color: string;
  soft?: string;
  [key: string]: unknown;
}

export type CategoriesMap = Record<string, Category>;

export interface DocumentItem {
  id: string;
  label: string;
  status?: "have" | "pending" | "missing" | string;
  note?: string;
  [key: string]: unknown;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string; // Markdown or plaintext body
  createdAt?: string; // ISO 8601 string
  updatedAt?: string; // ISO 8601 string
  timestamp?: string; // Optional explicit ISO 8601 date/time stamp for log or event time
  color?: string; // Hex tint / accent (e.g. #3B82F6, #10B981, #F59E0B, #8B5CF6, #EF4444)
  pinned?: boolean;
  category?: string;
  tags?: string[];
  task_ids?: string[]; // Attached task IDs
  fieldTimestamps?: Record<string, string>;
  updatedBy?: string;
  _deleted?: boolean;
  deletedAt?: string;
  [key: string]: unknown;
}

export interface Team {
  id: string;
  name: string;
  color?: string; // Hex color for team badge
  description?: string;
  [key: string]: unknown;
}

export interface Person {
  id: string;
  name: string;
  username?: string; // Real GitHub username mention e.g. "@ahmad"
  teamId?: string; // References Team.id
  role?: string;
  avatar?: string; // URL or initials fallback
  color?: string; // Hex color for avatar badge
  email?: string;
  calendar?: WorkingCalendar | CalendarPreset | string;
  calendarId?: string;
  [key: string]: unknown;
}

export interface TaskBaseline {
  start: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
  end: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
}

export interface Task {
  id: string;
  label?: string;
  name?: string; // Backwards-compatible alias for label
  category: string;
  start: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
  end: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
  dependsOn?: string | DependencyItem[] | DependencyObject | null;
  gapDays?: number | null;
  minGapDays?: number | null; // Backwards-compatible alias for gapDays
  locked?: boolean;
  progress?: number | null; // 0.0 to 1.0
  milestone?: boolean;
  baseline?: TaskBaseline;
  status?:
    | "not-started"
    | "in-progress"
    | "waiting"
    | "on-hold"
    | "attention-needed"
    | "blocked"
    | "submitted"
    | "completed"
    | "skipped"
    | "canceled"
    | "aborted"
    | string;
  urgent?: boolean;
  priority?: "low" | "medium" | "high" | "urgent" | string;
  assignee?: string; // Person.id or Person.name
  teamId?: string; // Direct or inherited Team.id
  calendar?: WorkingCalendar | CalendarPreset | string;
  calendarId?: string;
  wbs?: string;
  phase?: string;
  /** Bar color override (a plain CSS color; values failing `sanitizeCssColor` are ignored). */
  color?: string;
  /** Three-point duration estimate in days, read by PERT and Monte Carlo (`getTaskPertBounds`). */
  pert?: { optimistic: number; mostLikely?: number; pessimistic: number };
  estimatedCost?: number;
  actualCost?: number;
  notes?: string;
  description?: string;
  tags?: string[];
  fields?: Record<string, unknown>;
  fieldTimestamps?: Record<string, string>;
  updatedAt?: string;
  updatedBy?: string;
  _deleted?: boolean;
  deletedAt?: string;
  [key: string]: unknown;
}

export interface JanttData {
  $schema?: string;
  meta?: JanttMeta;
  categories?: CategoriesMap;
  calendars?: Record<string, WorkingCalendar>;
  documents?: DocumentItem[];
  notes?: NoteItem[];
  teams?: Team[];
  people?: Person[];
  tasks: Task[];
  [key: string]: unknown;
}


export interface ValidationError {
  path: string;
  taskId?: string;
  message: string;
  suggestion?: string;
  code:
    | "MISSING_TASKS"
    | "INVALID_TASK_OBJECT"
    | "MISSING_TASK_ID"
    | "DUPLICATE_TASK_ID"
    | "MISSING_CATEGORY"
    | "UNKNOWN_CATEGORY"
    | "INVALID_DATE_FORMAT"
    | "INVALID_DATE_RANGE"
    | "INVALID_BASELINE_DATE"
    | "INVALID_BASELINE_RANGE"
    | "DANGLING_DEPENDENCY"
    | "CIRCULAR_DEPENDENCY"
    | "DEP_TIMING_CONFLICT"
    | "INVALID_PROGRESS"
    | "INVALID_DEPENDENCY"
    | "INVALID_CALENDAR"
    | "MILESTONE_HAS_DURATION"
    /** A color that fails the shared `sanitizeCssColor` allow-list (renderers fall back to a default). */
    | "INVALID_COLOR"
    /** A reference to an entity that does not exist (e.g. a note attached to a missing task). */
    | "DANGLING_REFERENCE"
    /** A task status that is neither built-in nor defined in `meta.statuses` (a warning only). */
    | "UNKNOWN_STATUS"
    | "SCHEMA_MISMATCH";
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  /**
   * Non-blocking findings (the plan still loads): e.g. locked tasks that violate their
   * dependencies, milestones with a duration, malformed calendars or optional fields.
   */
  warnings?: ValidationError[];
}

export type TimeScale = "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year";
export type TimeFormat = "12h" | "24h";

export type AutoColorStrategy =
  | "off"
  | "category"
  | "dependency"
  | "time"
  | "importance"
  | "status"
  | "assignee";

export interface AutoColorConfig {
  strategy: AutoColorStrategy;
  /** Keep completed tasks muted slate/grey when Auto-Color is active (default: true). */
  muteCompleted?: boolean;
  /** Day horizon treated as "Due / Starting Soon" in `time` mode (default: 7). */
  soonDays?: number;
}

export interface GridColumn {
  id: string;
  label: string;
  width?: number;
  align?: "left" | "center" | "right";
  render?: (task: Task) => string;
}

export type RowHeightMode = "custom" | "fit";

export interface ViewportOptions {
  dayWidth?: number; // Override day pixel width (auto-calculated per scale if omitted)
  rowHeight?: number; // Default 46px (when in custom mode)
  rowHeightMode?: RowHeightMode; // "custom" (default) or "fit" (dynamically fits all rows in canvas)
  labelWidth?: number; // Default DEFAULT_LABEL_WIDTH (340px), clamped to MIN/MAX_LABEL_WIDTH (180-600px)
  headerHeight?: number; // Default 58px
  startDate?: string;
  endDate?: string;
  scale?: TimeScale; // "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year"
  timeFormat?: TimeFormat; // "12h" (default AM/PM) or "24h"
  visibleXRange?: { startX: number; endX: number }; // Optional horizontal viewport window (px) to keep sub-day DOM bounded
  linkRouting?: LinkRoutingStyle; // "orthogonal" | "curved" | "direct"
  showToday?: boolean;
  showTodayTag?: boolean;
  showWeekends?: boolean;
  dayShading?: DayShadingConfig;
  showCriticalPath?: boolean;
  showBaselines?: boolean;
  autoCascade?: boolean;
  autoColor?: AutoColorConfig;
  currentTime?: Date;
  selectedDate?: string | null;
  selectedCategories?: string[];
  attributeFilter?: TaskAttributeFilter | null;
  exclusions?: TaskExclusionConfig | null;
  taskSort?: TaskSortConfig | null;
  showDateFilterBadge?: boolean;
  filterTasksByDate?: boolean;
  columns?: GridColumn[];
  criticalResult?: CriticalPathResult;
}

/**
 * Working-calendar inputs for schedule resolution and CPM analysis
 * (typically `meta.calendar`, `meta.useWorkingDays`, `data.calendars` and `data.people`).
 */
export interface ScheduleCalendarOptions {
  /** Project-wide working calendar or preset name. */
  calendar?: WorkingCalendar | CalendarPreset;
  /** Named calendars referenced by `task.calendar` / `calendarId` and person calendars. */
  calendars?: Record<string, WorkingCalendar>;
  /** People, used to resolve assignee calendars. */
  people?: Person[];
  /**
   * Use working-day arithmetic for every task. Defaults to true when `calendar` is set.
   * Tasks with their own calendar always use it.
   */
  useWorkingDays?: boolean;
}

export interface CriticalPathOptions extends ScheduleCalendarOptions {
  targetDate?: string; // Contractual completion deadline (causes negative float if project slips); invalid values are ignored
  nearCriticalThresholdDays?: number; // Default: 3 days
  defaultGapDays?: number; // Default: DEFAULT_GAP_DAYS (same as resolveSchedule); pass meta.defaultGapDays
}

export interface TaskScheduleMetrics {
  taskId: string;
  earlyStart: string;
  earlyFinish: string;
  lateStart: string;
  lateFinish: string;
  totalFloat: number; // in days: LS - ES = LF - EF
  freeFloat: number; // in days: min(succ.ES - lag) - EF
  isCritical: boolean;
  isNearCritical: boolean;
  drivingPredecessors: string[];
  slackLabel: string; // Intuitive label: e.g. "0d (Critical)", "4d buffer", "Overdue by 2d"
}

export interface CriticalPathResult {
  criticalTaskIds: Set<string>;
  criticalDepKeys: Set<string>;
  nearCriticalTaskIds: Set<string>;
  projectEarlyFinish: string;
  projectLateFinish: string;
  projectTotalFloat: number;
  criticalPaths: string[][]; // Ordered sequences of task IDs along each critical path (capped at MAX_CRITICAL_PATHS)
  metrics: Map<string, TaskScheduleMetrics>;
  warnings?: string[]; // Non-fatal analysis notes (ignored targetDate, cycles, invalid dates, truncated paths)
}

export interface TaskEVMMetrics {
  taskId: string;
  plannedValue: number; // PV
  earnedValue: number; // EV
  actualCost: number; // AC
  scheduleVariance: number; // SV = EV - PV
  costVariance: number; // CV = EV - AC
  plannedProgress: number; // 0.0 - 1.0
  actualProgress: number; // 0.0 - 1.0
  isBlocked: boolean; // True if any predecessor is not yet completed
}

export interface EVMResult {
  // Classical ANSI/EIA-748 Metrics
  bac: number; // Budget at Completion
  pv: number; // Planned Value
  ev: number; // Earned Value
  ac: number; // Actual Cost
  sv: number; // Schedule Variance (EV - PV)
  cv: number; // Cost Variance (EV - AC)
  svPercent: number; // SV / PV * 100
  cvPercent: number; // CV / EV * 100
  spi: number; // Schedule Performance Index (EV / PV)
  cpi: number; // Cost Performance Index (EV / AC)
  criticalRatio: number; // SPI * CPI
  eac: number; // Estimate at Completion (BAC / CPI)
  etc: number; // Estimate to Complete (EAC - AC)
  vac: number; // Variance at Completion (BAC - EAC)
  tcpi: number; // To-Complete Performance Index

  // Intuitive Executive & Hobbyist Metrics
  scheduleStatus: "ahead" | "on-track" | "behind";
  costStatus: "under-budget" | "on-budget" | "over-budget";
  overallHealth: "healthy" | "at-risk" | "critical";
  healthScore: number; // 0 to 100
  taskCountTotal: number;
  taskCountCompleted: number;
  taskCountInProgress: number;
  taskCountNotStarted: number;
  taskCountBlocked: number;
  daysRemaining: number;
  projectProgressPercent: number;
  projectPaceLabel: string;
  taskMetrics: Map<string, TaskEVMMetrics>;
}

export interface ScheduleHealthIssue {
  type:
    | "missing-logic"
    | "missing-predecessor"
    | "missing-successor"
    | "high-float"
    | "negative-float"
    | "out-of-sequence"
    | "broken-chain"
    | "lead"
    | "lag"
    | "relationship-type"
    | "hard-constraint"
    | "high-duration";
  severity: "low" | "medium" | "high";
  taskId?: string;
  taskName?: string;
  message: string;
  recommendation: string;
}

export interface ScheduleHealthResult {
  healthScore: number; // 0 - 100
  grade: "A" | "B" | "C" | "D" | "F";
  summary: string;
  issues: ScheduleHealthIssue[];
  missingLogicCount: number;
  negativeFloatCount: number;
  highFloatCount: number;
  totalTasksChecked: number;
}

export interface PertRiskResult {
  expectedProjectDurationDays: number;
  standardDeviationDays: number;
  varianceDays: number;
  confidencePercentages: {
    targetDate?: string;
    onTimeProbability: number; // 0.0 - 1.0 (e.g. 0.85 = 85%); without a target, vs. the planned finish
  };
}

export interface TaskLayout {
  task: Task;
  x: number;
  y: number;
  width: number;
  height: number;
  rowIndex: number;
  category: Category;
  displayLabel: string;
  durationDays: number;
  durationMinutes?: number;
  durationLabel?: string;
  isMilestone: boolean;
  isCritical: boolean;
  scheduleMetrics?: TaskScheduleMetrics;
  anchorInX?: number;
  anchorInY?: number;
  anchorOutX?: number;
  anchorOutY?: number;
  baselineLayout?: {
    x: number;
    y: number;
    width: number;
    height: number;
    start?: string;
    end?: string;
    varianceDays?: number;
  };
}

export interface DependencyLine {
  fromTaskId: string;
  toTaskId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  path: string;
  isCritical: boolean;
  type?: DependencyType;
  lagDays?: number;
}

export interface HeaderYear {
  label: string;
  x: number;
  width: number;
}

export interface HeaderMonth {
  label: string;
  x: number;
  width: number;
}

export interface HeaderWeek {
  label: string;
  week?: number;
  x: number;
  width: number;
}

export interface HeaderDay {
  label: string;
  dayName: string;
  dateStr: string;
  dayOfMonth: number;
  dayOfWeek: number;
  x: number;
  width: number;
  isWeekend: boolean;
  isShaded?: boolean;
  isToday: boolean;
  isTaskBoundary?: boolean;
}

export interface HeaderSubTick {
  label: string;
  title: string;
  x: number;
  width: number;
  isMajor: boolean;
  isHourStart?: boolean;
  isDayStart?: boolean;
}

export interface GridHeader {
  years: HeaderYear[];
  months: HeaderMonth[];
  weeks: HeaderWeek[];
  days: HeaderDay[];
  subTicks?: HeaderSubTick[];
  spansMultipleYears: boolean;
  todayX: number | null;
  totalWidth: number;
  totalHeight: number;
  startDate: string;
  endDate: string;
  totalDays: number;
  scale: TimeScale;
  timeFormat?: TimeFormat;
}

export interface JanttLayoutResult {
  tasks: TaskLayout[];
  dependencies: DependencyLine[];
  header: GridHeader;
  viewport: Required<Omit<ViewportOptions, "columns" | "currentTime" | "selectedDate" | "selectedCategories" | "attributeFilter" | "exclusions" | "taskSort" | "criticalResult" | "showDateFilterBadge" | "filterTasksByDate" | "visibleXRange" | "autoColor" | "dayShading">> & {
    columns?: GridColumn[];
    currentTime?: Date;
    selectedDate?: string | null;
    selectedCategories?: string[];
    attributeFilter?: TaskAttributeFilter | null;
    exclusions?: TaskExclusionConfig | null;
    taskSort?: TaskSortConfig | null;
    showDateFilterBadge?: boolean;
    filterTasksByDate?: boolean;
    visibleXRange?: { startX: number; endX: number };
    criticalResult?: CriticalPathResult;
    autoColor?: AutoColorConfig;
    dayShading: NormalizedDayShadingConfig;
  };
  canvasWidth: number;
  canvasHeight: number;
  criticalTaskIds: Set<string>;
}

/**
 * Text the timeline draws itself (month/week/quarter tiers, weekday initials, Today pill).
 * Templates use `{month}`, `{year}`, `{week}` and `{quarter}` placeholders so each language can
 * control word order. Everything is plain data: it can be serialized and diffed.
 */
export interface TimelineLabels {
  sortColumns: string;
  sortWbs: string;
  sortDays: string;
  sortProgress: string;
  sortBy: string;
  sortAsc: string;
  sortDesc: string;
  taskBarDuration: string;
  /** Locale for dates within task descriptions. */
  locale?: string;
  /** Optional BCP-47 locale override used for `Intl` date and number formatting. */
  intlLocale?: string;
  /** Text direction for chart overlays such as tooltips and drawers. */
  dir?: "ltr" | "rtl";
  /** Full month names, January first. */
  monthsLong: string[];
  /** Abbreviated month names, January first. */
  monthsShort: string[];
  /** Weekday initials, Sunday first. */
  daysShort: string[];
  /** Week tick template, e.g. "Wk {week}". */
  week: string;
  /** Quarter tick template used without a year, e.g. "Q{quarter}". */
  quarter: string;
  /** Month tier template when years are shown separately, e.g. "{month} {year}". */
  monthYear: string;
  /** Quarter tier template when years are shown separately, e.g. "{quarter} {year}". */
  quarterYear: string;
  /** Label on the Today marker pill. */
  today: string;
  /** Accessible title of the Today pill; `{date}` is the ISO date. */
  todayTitle: string;
  /** Accessible title of the Today pill when no date is available. */
  todayTitleNoDate: string;
  /** Header of the sticky task/category column. */
  taskColumn: string;
  /** Header of the duration column. */
  daysColumn: string;
  /** Header of the progress column. */
  progressColumn: string;
  /** Tooltip for the duration column header. */
  durationTitle: string;
  /** Tooltip for the progress column header. */
  progressTitle: string;
  /** Type pill for milestone rows. */
  milestone: string;
  /** Type pill for locked rows. */
  locked: string;
  /** Duration label template, e.g. "{days}d" or "{days}天". */
  duration: string;
  /** Accessible label for opening a task's details; `{task}` is its display name. */
  openTaskDetails: string;
  /** Title/aria label of the add-task row at the bottom of the table. */
  addTaskTitle: string;
  /** Visible text of the add-task row at the bottom of the table. */
  addTask: string;
  /** Default task name at creation; `{number}` is the sequential task number. */
  newTaskLabel: string;
  /** Tooltip of the label-column splitter at rest. */
  resizeTable: string;
  /** Accessible label of the label-column splitter. */
  resizeTableAria: string;
  /** Tooltip of the label-column splitter while keyboard-focused. */
  resizeTableKeys: string;
  /** Tooltip of the day/col resize handle. */
  dragResizeColumn: string;
  /** Accessible label of a date cell that filters tasks; `{date}` is the ISO date. */
  showTasksOn: string;
  /** Accessible label of the currently active date filter; `{date}` is the ISO date. */
  activeDateFilter: string;
  /** Tooltip of the task bar baseline underlay; `{start}`/`{end}` are ISO dates. */
  baselineTitle: string;
  /** Accessible label of a milestone marker with its date; `{task}`/`{date}`. */
  milestoneAria: string;
  /** Accessible label of a milestone marker; `{task}`. */
  milestoneAriaShort: string;
  /** Tooltip of the bar progress drag handle; `{percent}` is an integer. */
  dragProgress: string;
  /** Tooltip of the critical-path pill on a bar. */
  criticalPillTitle: string;
  /** Tooltip of the bar end resize handle. */
  dragResizeDuration: string;
  /** Tooltip of the bar start handle. */
  dragChangeStart: string;
  /** Tooltip of the bar left link port. */
  dragCreateDependency: string;
  /** Tooltip of the bar right link port. */
  dragLinkPrerequisite: string;
  /** Accessible label of the dependency remove chip; `{description}` names the link. */
  removeDependency: string;
  /** Visible text of the dependency remove chip. */
  removeLink: string;
  activeDateTitle: string;
  boundaryDateTitle: string;
  showDateTitle: string;
  clearDateFilter: string;
  weekTitle: string;
  dependencyTitle: string;
  taskBarDetails: string;
  urgent: string;
  lockTaskTitle: string;
  unlockTaskTitle: string;
  lockTask: string;
  unlockTask: string;
  dragWireLinkPrerequisite: string;
  tooltipTimeline: string;
  tooltipGeneral: string;
  tooltipBaseline: string;
  tooltipSlip: string;
  tooltipAhead: string;
  tooltipSlipDuration?: string;
  tooltipAheadDuration?: string;
  tooltipOnPlan: string;
  tooltipCritical: string;
  tooltipBehind: string;
  tooltipBuffer: string;
  tooltipProgress: string;
  tooltipAssignee: string;
  tooltipPriority: string;
  tooltipBudget: string;
  tooltipDependsOn: string;
  tooltipScheduleBuffer: string;
  tooltipTags?: string;
  tooltipSheetColoring?: string;
  tooltipCustomColor?: string;
  tooltipSavedColor?: string;
  tooltipSavedColorTitle?: string;
  tooltipOpen: string;
  priorityLow: string;
  priorityMedium: string;
  priorityHigh: string;
  priorityUrgent: string;
}

export interface JanttOptions {
  /** A registered locale ID or a language pack. Defaults to English. */
  locale?: JanttLocale;
  viewport?: ViewportOptions;
  /** Timeline text overrides; omitted fields fall back to English. */
  labels?: Partial<TimelineLabels>;
  /** When explicitly set to false, disables rendering the built-in toolbar element. Default true. */
  showToolbar?: boolean;
  theme?: Record<string, string>;
  themeClassName?: string;
  className?: string;
  readOnly?: boolean;
  /** On mobile, a single tap selects a task and a double tap opens its details. Default: false. */
  mobileDoubleTapToOpen?: boolean;
  /** Hides the left Task & Category column so the timeline expands full-width with inline bar and milestone labels. Default: false. */
  hideLabelColumn?: boolean;
  /** Controls whether the built-in Auto-Color legend banner renders inside standalone @jantt/core charts. Defaults to `showToolbar !== false`. */
  showAutoColorLegend?: boolean;
  searchQuery?: string;
  selectedDate?: string | null;
  selectedCategories?: string[];
  attributeFilter?: TaskAttributeFilter | null;
  exclusions?: TaskExclusionConfig | null;
  taskSort?: TaskSortConfig | null;
  showDateFilterBadge?: boolean;
  filterTasksByDate?: boolean;
  autoCascade?: boolean;
  sidebarContainer?: HTMLElement | string;
  /** Localizes the built-in task details drawer. */
  translateTaskSidebar?: TaskSidebarOptions["translate"];
  /** Localizes the built-in chart toolbar. */
  translateToolbar?: ToolbarTranslation;
  /**
   * Fired during live interactions (drag frames). The payload belongs to the caller: the engine
   * never mutates it after the call, so it can be stored or diffed as-is.
   */
  onChange?: (draft: JanttData) => void;
  /** Fired once per completed edit. The payload belongs to the caller and is never mutated later. */
  onCommit?: (final: JanttData) => void;
  onViewportChange?: (viewport: ViewportOptions) => void;
  onTaskClick?: (task: Task) => void;
  onDateClick?: (dateStr: string) => void;
  onClearDateFilter?: () => void;
  onDayWidthChange?: (dayWidth: number) => void;
  onTaskDelete?: (taskId: string) => void;
  onTaskAdd?: (newTask: Task) => void;
  /** Delegate the full detail sheet to a host that manages navigation and undo. */
  onOpenTaskDetails?: (task: Task) => void;
  onLinkSnap?: (taskId: string) => void;
  onLinkCreate?: (fromTaskId: string, toTaskId: string) => void;
  onLinkDelete?: (fromTaskId: string, toTaskId: string) => void;
  renderDetail?: (
    task: Task,
    container: HTMLElement,
    api: {
      updateTask: (patch: Partial<Task>) => void;
      close: () => void;
      /** True when the chart is read-only: `updateTask` is then a no-op. */
      readOnly: boolean;
      /** True when the task is locked: schedule fields (dates, dependencies) cannot be changed. */
      locked: boolean;
    }
  ) => void;
  onOpenAutoSave?: () => void;
  onImportJson?: () => void;
  onExportJson?: () => void;
  onExportCsv?: () => void;
  onError?: (error: Error) => void;
  disableDragOnTouch?: boolean;
  isMobile?: boolean;
}
