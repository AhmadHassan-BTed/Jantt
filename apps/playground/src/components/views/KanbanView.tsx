import type { WorkflowStatus } from "@jantt/core";
import { taskPriorityLabel, taskStatusLabel } from "../../i18n/status";
import React from "react";
import { MoreTaskRows, usePhoneListPage } from "./PhoneListPage";
import { BoardCard, EditableBoardTitle } from "./BoardCard";
import { SearchQueryFilterStage } from "../../services/query/filters/search-query-filter-stage";
import { triggerHaptic } from "../../services/platform";
import { TaskPresenceTag } from "../cloud/RoomPresenceStack";
import type { RoomPresence } from "../../firebase/types";
import { Modal, ModalHeader, useMediaQuery } from "../modals/ModalHost";
import { StatusSelect } from "../common/StatusSelect";
import { describeTaskStatus, isRowDone, useBoardStatuses, type BoardStatuses } from "../../board-statuses";
import "./board-tasks.css";
import {
  SortAsc,
  ArrowUp,
  ArrowDown,
  X,
  Plus,
  Calendar,
  Check
} from "lucide-react";
import {
  buildAutoColorPlanContext,
  compileTaskFilterEvaluator,
  type AutoColorConfig,
  type JanttData,
  type StatusRegistry,
  type Task,
  type TaskAttributeFilter,
  type TaskExclusionConfig,
  type Team,
  WORKFLOW_STATUS_OPTIONS,
  normalizeTagsList,
  normalizeSelectedCategories,
  resolveTaskAssignee,
  syncTaskProgressAndStatus,
  sanitizeCssColor,
  isTaskDone,
  hasTimeComponent,
  formatHumanDate,
  getDatePart,
  formatTimeOfDay,
  getTimePart
} from "@jantt/core";
import type { ExclusionBehavior } from "../../hooks/useWorksheetExclusions";
import type {
  KanbanSortRule,
  KanbanSortField,
  DateFilterMode,
  CompletedFilterMode,
  EffectivePerson
} from "../../types";
import { isTaskMatchingCategoryFilter, isTaskMatchingPersonFilter, sortTasksByAssignee } from "../../utils";
import { STORAGE_KEYS } from "../../constants";
import { storageService } from "../../services/storage";
import { useI18n } from "../../i18n/I18nProvider";
import { formatLocaleDate, type Locale, type MessageKey } from "../../i18n";

/** Workflow statuses offered by every status control (Kanban and Tasks views). */
export const TASK_STATUS_OPTIONS = WORKFLOW_STATUS_OPTIONS;


const KNOWN_STATUSES = new Set<string>(TASK_STATUS_OPTIONS.map((o) => o.id));

/**
 * The status a select should show: aliases normalised, unknown values kept verbatim. A status of
 * the board's own (`registry`) is kept as is, even on finished work (a "Sent" status of the done
 * category stays "Sent").
 */
export function getStatusValue(task: Task, registry?: StatusRegistry): string {
  const raw = typeof task.status === "string" ? task.status.trim() : "";
  if (raw && registry?.get(raw)?.custom) return raw;
  if (isTaskDone(task)) return "completed";
  if (!raw) return "not-started";
  if (raw === "cancelled") return "canceled";
  return raw;
}

/**
 * The board column a task lives in: finished work wins, unknown statuses fall back to To Do. With
 * the board's statuses, a row in one of the board's own statuses lives in that status's column, and
 * an automatic status in the column of what it resolves to now (its ready status once every gate
 * row is done).
 */
export function getKanbanColumn(task: Task, statuses?: BoardStatuses): string {
  if (statuses && statuses.registry.custom.length > 0) {
    const raw = typeof task.status === "string" ? task.status.trim() : "";
    const own = raw ? statuses.registry.get(raw) : undefined;
    if (own?.custom) return describeTaskStatus(task, statuses).resolved.id;
  }
  if (isTaskDone(task)) return "completed";
  const status = getStatusValue(task);
  return KNOWN_STATUSES.has(status) ? (status as WorkflowStatus) : "not-started";
}

/**
 * Returns `tasks` with one task moved to `status`, keeping progress consistent with it. A status of
 * the board's own (`registry`) keeps progress consistent with the built-in status it means (its base).
 */
export function applyTaskStatus(
  tasks: Task[],
  taskId: string | ReadonlySet<string>,
  status: string,
  registry?: StatusRegistry
): Task[] {
  const custom = registry?.get(status);
  const logic = custom?.custom ? custom.base : status;
  return tasks.map((item) => {
    if (item._deleted || (typeof taskId === "string" ? item.id !== taskId : !taskId.has(item.id))) return item;
    const next: Task = { ...item, ...syncTaskProgressAndStatus({ status: logic }, item) };
    if (logic !== status) next.status = status;
    // Re-opening finished work must actually re-open it (core keeps 100% for these statuses).
    if (logic !== "completed" && typeof next.progress === "number" && next.progress >= 1) {
      next.progress = 0.75;
    }
    return next;
  });
}

/** `color-mix` tint that is valid for any CSS color (hex of any length, names, rgb(), var()). */
export function tintColor(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

const SORT_FIELDS = {
  priority: "kanban.priority",
  start: "kanban.startDate",
  end: "kanban.endDate",
  wbs: "kanban.wbs",
  assignee: "kanban.assignee",
  progress: "kanban.progress",
  name: "kanban.taskName"
} as const satisfies Record<KanbanSortField, MessageKey>;

const boardSearch = new SearchQueryFilterStage();

export function formatShortRange(start: string, end: string, timeFormat: "12h" | "24h" = "12h", locale: Locale = "en"): string {
  if (hasTimeComponent(start) || hasTimeComponent(end)) {
    const startPart = formatHumanDate(start, true, timeFormat).replace(/,\s*\d{4}/, "");
    const endPart = formatHumanDate(end, true, timeFormat).replace(/,\s*\d{4}/, "");
    if (start === end) return startPart;
    const sameDay = getDatePart(start) === getDatePart(end);
    if (sameDay && hasTimeComponent(start) && hasTimeComponent(end)) {
      const endOnly = formatTimeOfDay(
        Number(getTimePart(end).slice(0, 2)),
        Number(getTimePart(end).slice(3, 5)),
        timeFormat,
        false
      );
      return `${startPart}–${endOnly}`;
    }
    return `${startPart} - ${endPart}`;
  }
  const parse = (value: string) => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(date.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(value) || date.toISOString().slice(0, 10) !== value
      ? null
      : date;
  };
  const a = parse(start);
  const b = parse(end);
  if (!a || !b) return start === end ? start : `${start} - ${end}`;
  const fmt = (date: Date) => formatLocaleDate(date, locale, { month: "short", day: "numeric", timeZone: "UTC" });
  if (start === end) return fmt(a);
  return `${fmt(a)} – ${fmt(b)}`;
}

export interface TaskStatusSelectProps {
  task: Task;
  value: string;
  disabled?: boolean;
  optionPrefix?: string;
  /** The board's statuses: offered in the menu, and an automatic status shown as it resolves now. */
  statuses?: BoardStatuses;
  onStatusChange: (status: string) => void;
}

/** Status dropdown shared by Kanban cards and both Tasks layouts. */
export const TaskStatusSelect: React.FC<TaskStatusSelectProps> = ({
  task,
  value,
  disabled = false,
  optionPrefix = "",
  statuses,
  onStatusChange
}) => {
  const { t } = useI18n();
  const hasCustom = Boolean(statuses && statuses.registry.custom.length > 0);
  const options = React.useMemo(
    () =>
      statuses && hasCustom
        ? statuses.registry.options.map((o) => ({ id: o.id, label: o.label, color: o.color, automatic: Boolean(o.auto) }))
        : undefined,
    [statuses, hasCustom]
  );
  const own = hasCustom && statuses ? statuses.registry.get(value) : undefined;
  const described = own?.custom && statuses ? describeTaskStatus(task, statuses) : null;
  return (
    <StatusSelect
      value={value}
      options={options}
      display={described ? { label: described.label, color: described.resolved.color, title: described.title } : undefined}
      disabled={disabled}
      optionPrefix={optionPrefix}
      ariaLabel={t("kanban.statusOf", { task: task.label || task.name || task.id })}
      title={disabled ? t("kanban.readOnlyStatus") : undefined}
      onChange={onStatusChange}
    />
  );
};

/** Keyboard activation (Enter / Space) for clickable, non-button containers. */
export function onActivateKey(action: () => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      action();
    }
  };
}

interface KanbanViewProps {
  remotePresence?: RoomPresence[];
  searchQuery?: string;
  onQuickTask?: (status: string) => void;
  isMobile?: boolean;
  parsedData: JanttData;
  kanbanSortRules: KanbanSortRule[];
  setKanbanSortRules: (rules: KanbanSortRule[]) => void;
  kanbanMultiSort: (tasks: Task[]) => Task[];
  dateFilterMode: DateFilterMode;
  dateFilterBehavior: "dim" | "hide";
  completedFilterMode?: CompletedFilterMode;
  isTaskMatchingDateFilter: (task: Task) => boolean;
  effectivePeople: EffectivePerson[];
  teams: Team[];
  selectedPersonFilter?: string;
  selectedCategoryFilter?: string | readonly string[];
  attributeFilter?: TaskAttributeFilter | null;
  exclusions?: TaskExclusionConfig | null;
  exclusionBehavior?: ExclusionBehavior;
  criticalTaskIds?: ReadonlySet<string> | null;
  onClearAttributes?: () => void;
  onClearExclusions?: () => void;
  onResetAllFilters?: () => void;
  openTaskDetailSidebar: (task: Task) => void;
  selectedMobileTaskId?: string | null;
  timeFormat?: "12h" | "24h";
  autoColor?: AutoColorConfig;
  /** Must be the guarded plan commit (viewer / pending-login checks + undo snapshot). */
  handleChartCommit: (data: JanttData) => void;
  isViewer?: boolean;
  /** The plan hides task counts from this view-only viewer (meta.hideCounts): no column totals. */
  hideCounts?: boolean;
  onPromptFork?: () => void;
}

interface KanbanColumnDef {
  id: string;
  /** Built-in columns: locale keys. */
  labelKey?: MessageKey;
  shortLabelKey?: MessageKey;
  /** A column of one of the board's own statuses: its label as written, and its color. */
  label?: string;
  color?: string;
}

const KANBAN_COLUMNS: ReadonlyArray<KanbanColumnDef> = [
  { id: "not-started", labelKey: "kanban.notStarted", shortLabelKey: "status.notStarted" },
  { id: "in-progress", labelKey: "status.inProgress", shortLabelKey: "status.inProgress" },
  { id: "waiting", labelKey: "status.waiting", shortLabelKey: "status.waiting" },
  { id: "on-hold", labelKey: "status.onHold", shortLabelKey: "status.onHold" },
  { id: "attention-needed", labelKey: "status.attentionNeeded", shortLabelKey: "kanban.attention" },
  { id: "blocked", labelKey: "status.blocked", shortLabelKey: "status.blocked" },
  { id: "submitted", labelKey: "kanban.submittedFull", shortLabelKey: "kanban.submittedShort" },
  { id: "completed", labelKey: "status.completed", shortLabelKey: "kanban.completedShort" },
  { id: "skipped", labelKey: "status.skipped", shortLabelKey: "status.skipped" },
  { id: "canceled", labelKey: "status.canceled", shortLabelKey: "status.canceled" },
  { id: "aborted", labelKey: "status.aborted", shortLabelKey: "status.aborted" },
];

export const KanbanView: React.FC<KanbanViewProps> = ({
  isMobile = false,
  remotePresence,
  searchQuery = "",
  onQuickTask,
  parsedData,
  kanbanSortRules,
  setKanbanSortRules,
  kanbanMultiSort,
  dateFilterMode,
  dateFilterBehavior,
  completedFilterMode = "show",
  isTaskMatchingDateFilter,
  effectivePeople,
  teams,
  selectedPersonFilter = "all",
  selectedCategoryFilter = "all",
  attributeFilter = null,
  exclusions = null,
  exclusionBehavior = "hide",
  criticalTaskIds = null,
  onClearAttributes,
  onClearExclusions,
  onResetAllFilters,
  openTaskDetailSidebar,
  selectedMobileTaskId = null,
  timeFormat = "12h",
  autoColor,
  handleChartCommit,
  isViewer = false,
  hideCounts = false,
  onPromptFork
}) => {
  const autoColorCtx = React.useMemo(() => buildAutoColorPlanContext(parsedData, autoColor), [parsedData, autoColor]);
  const boardStatuses = useBoardStatuses(parsedData);
  const statusRegistry = boardStatuses.registry;
  // The board's own statuses get a column each, after the built-in ones, in the board's order.
  const kanbanColumns = React.useMemo<ReadonlyArray<KanbanColumnDef>>(
    () =>
      statusRegistry.custom.length === 0
        ? KANBAN_COLUMNS
        : [
            ...KANBAN_COLUMNS,
            ...statusRegistry.custom.map((o) => ({ id: o.id, label: o.label, color: o.color }))
          ],
    [statusRegistry]
  );
  const filterEvaluator = React.useMemo(
    () =>
      compileTaskFilterEvaluator({
        includeAttributes: attributeFilter,
        exclusions,
        people: effectivePeople,
        teams,
        criticalTaskIds,
        statusRegistry: boardStatuses.registry,
        tasksById: boardStatuses.tasksById
      }),
    [attributeFilter, exclusions, effectivePeople, teams, criticalTaskIds, boardStatuses]
  );

  const { t: translate, locale } = useI18n();
  const columnLabel = (col: KanbanColumnDef) => (col.labelKey ? translate(col.labelKey) : col.label ?? col.id);
  const columnShortLabel = (col: KanbanColumnDef) => (col.shortLabelKey ? translate(col.shortLabelKey) : col.label ?? col.id);
  const isPersonFiltering =
    selectedPersonFilter !== "all" && !selectedPersonFilter.startsWith("sort:");
  const isPersonSorting = selectedPersonFilter === "sort:assignee";
  const isCategoryFiltering = normalizeSelectedCategories(selectedCategoryFilter).length > 0;
  const isAttributeFiltering = filterEvaluator.hasIncludeAttributes;
  const isExclusionFiltering = filterEvaluator.hasExclusions;
  const hasActiveIncludeFilter =
    dateFilterMode !== "all" || isPersonFiltering || isCategoryFiltering || isAttributeFiltering;
  const hasActiveFilter = hasActiveIncludeFilter || isExclusionFiltering;

  const isTaskMatchingPerson = (t: Task) =>
    isTaskMatchingPersonFilter(t, selectedPersonFilter, effectivePeople, teams);

  const isTaskMatchingCategory = (t: Task) =>
    isTaskMatchingCategoryFilter(t, selectedCategoryFilter);

  const isTaskMatchingInclude = (t: Task) =>
    isTaskMatchingDateFilter(t) &&
    isTaskMatchingPerson(t) &&
    isTaskMatchingCategory(t) &&
    filterEvaluator.matchesIncludeAttributes(t);

  const isTaskActiveMatch = (t: Task) =>
    isTaskMatchingInclude(t) && !filterEvaluator.isExcluded(t);

  const [mobileActiveCol, setMobileActiveCol] = React.useState<string>(() => {
    const saved = storageService.getItem<{ mobileActiveCol?: string }>(STORAGE_KEYS.KANBAN_VIEW_STATE);
    return saved?.mobileActiveCol || "not-started";
  });
  React.useEffect(() => {
    storageService.setItem(STORAGE_KEYS.KANBAN_VIEW_STATE, { mobileActiveCol });
  }, [mobileActiveCol]);
  const [limitColumn, setLimitColumn] = React.useState<string | null>(null);
  const [limitDraft, setLimitDraft] = React.useState("");
  const rawLimits = parsedData.meta?.kanbanWipLimits;
  const limits = rawLimits && typeof rawLimits === "object" ? rawLimits as Record<string, unknown> : {};
  const getLimit = (column: string) => {
    const value = limits[column];
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
  };
  const isFoldable = useMediaQuery("(min-width: 600px) and (max-width: 840px) and (min-height: 520px)");
  const [focusedTask, setFocusedTask] = React.useState<string | null>(null);
  const focusRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (focusedTask) focusRef.current?.querySelector<HTMLButtonElement>(".is-board-focus .board-open-task")?.focus({ preventScroll: false });
  }, [focusedTask, mobileActiveCol]);
  const [moveAnnouncement, setMoveAnnouncement] = React.useState("");
  const [sortOpen, setSortOpen] = React.useState(false);
  const [dragTaskId, setDragTaskId] = React.useState<string | null>(null);
  const [dropColumn, setDropColumn] = React.useState<string | null>(null);

  const columnOf = React.useCallback((t: Task) => getKanbanColumn(t, boardStatuses), [boardStatuses]);
  const tasksByColumn = React.useMemo(() => {
    const groups = new Map<string, Task[]>(kanbanColumns.map((c) => [c.id, []]));
    for (const t of parsedData.tasks || []) {
      if (t._deleted) continue;
      (groups.get(columnOf(t)) ?? groups.get("not-started")!).push(t);
    }
    return groups;
  }, [parsedData.tasks, kanbanColumns, columnOf]);

  const moveTask = (taskId: string, status: string) => {
    if (isViewer) {
      onPromptFork?.();
      return;
    }
    const task = (parsedData.tasks || []).find((t) => t.id === taskId && !t._deleted);
    if (!task || (columnOf(task) === status && getStatusValue(task, statusRegistry) === status)) return;
    const own = statusRegistry.get(status);
    setMoveAnnouncement(translate("kanban.movedTo", {
      task: task.label || task.name || task.id,
      status: own?.custom ? own.label : taskStatusLabel(translate, status)
    }));
    triggerHaptic(task.milestone && status === "completed" ? "success" : "light");
    handleChartCommit({ ...parsedData, tasks: applyTaskStatus(parsedData.tasks, taskId, status, statusRegistry) });
  };

  /** A card's select shows its column, or the board status stored on it (an automatic one shown resolved). */
  const statusValueIn = (t: Task, columnId: string) => {
    const stored = getStatusValue(t, statusRegistry);
    return statusRegistry.get(stored)?.custom ? stored : columnId;
  };

  const endDrag = () => {
    setDragTaskId(null);
    setDropColumn(null);
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchContext = {
    dateFilterMode,
    selectedPersonFilter,
    selectedCategoryFilter,
    effectivePeople,
    teams,
    completedFilterMode,
    searchQuery: normalizedQuery
  };
  const isVisible = (task: Task) => {
    if (completedFilterMode === "filter" && isRowDone(task, statusRegistry)) return false;
    if (isExclusionFiltering && exclusionBehavior === "hide" && filterEvaluator.isExcluded(task)) return false;
    if (hasActiveIncludeFilter && dateFilterBehavior === "hide" && !isTaskMatchingInclude(task)) return false;
    return !normalizedQuery || boardSearch.matches(task, searchContext) ||
      (Array.isArray(task.tags) && task.tags.some(tag => typeof tag === "string" && tag.toLowerCase().includes(normalizedQuery)));
  };
  const sortColumn = (tasks: Task[]) => {
    const sorted = kanbanMultiSort(tasks);
    return isPersonSorting ? sortTasksByAssignee(sorted, effectivePeople, teams) : sorted;
  };

  const columns = kanbanColumns.map((col) => {
    const colTasks = sortColumn(tasksByColumn.get(col.id) || []);
    const visibleTasks = colTasks.filter(isVisible);
    const nonExcludedTasks =
      isExclusionFiltering && exclusionBehavior === "hide"
        ? colTasks.filter((t) => !filterEvaluator.isExcluded(t))
        : colTasks;
    const matchingCount = nonExcludedTasks.filter((t) => {
      if (completedFilterMode === "filter" && isRowDone(t, statusRegistry)) return false;
      return isTaskActiveMatch(t);
    }).length;
    const displayTotal =
      completedFilterMode === "filter" ? nonExcludedTasks.filter((t) => !isRowDone(t, statusRegistry)).length : nonExcludedTasks.length;
    // Existing sort rules determine where a moved card lands. Show that exact slot while dragging.
    let insertion = -1;
    if (dropColumn === col.id && dragTaskId) {
      const dragged = parsedData.tasks.find(task => task.id === dragTaskId && !task._deleted);
      if (dragged && columnOf(dragged) !== col.id) {
        const candidates = new Set(visibleTasks.map(task => task.id));
        candidates.add(dragged.id);
        const movedTasks = applyTaskStatus(parsedData.tasks.filter(task => candidates.has(task.id)), dragged.id, col.id, statusRegistry);
        const preview = sortColumn(movedTasks).filter(isVisible);
        insertion = preview.findIndex(task => task.id === dragged.id);
      }
    }
    return { col, visibleTasks, matchingCount, displayTotal, insertion, count: nonExcludedTasks.length };
  });

  const liveTasksCount = React.useMemo(
    () => (parsedData.tasks || []).filter((t) => !t._deleted).length,
    [parsedData.tasks]
  );
  const allBoardTasksHidden = liveTasksCount > 0 && columns.every((c) => c.visibleTasks.length === 0);

  // A remembered column of a status the board no longer has falls back to To Do.
  const activeColumnId = columns.some(({ col }) => col.id === mobileActiveCol) ? mobileActiveCol : "not-started";
  const selectedColumn = columns.find(({ col }) => col.id === activeColumnId);
  const visibleColumnId = searchQuery.trim() && !selectedColumn?.visibleTasks.length
    ? columns.find(column => column.visibleTasks.length)?.col.id || activeColumnId
    : activeColumnId;
  const page = usePhoneListPage(JSON.stringify([visibleColumnId, searchQuery, dateFilterMode, selectedPersonFilter, selectedCategoryFilter, attributeFilter, exclusions, exclusionBehavior, completedFilterMode]), isMobile && !isFoldable);
  const placeholder = <div className="board-drop-slot" aria-hidden="true" />;
  return (
    <div className={`kanban-outer-wrap ${isMobile ? "phone-board" : ""}`}>
      <span role="status" className="board-sr-status">{moveAnnouncement}</span>
      {/* Mobile Column Tab Switcher */}
      <div className="mobile-kanban-tabs">
        {columns.map(({ col, matchingCount, displayTotal, visibleTasks }) => (
          <button
            key={col.id}
            type="button"
            className={`mobile-kanban-tab ${visibleColumnId === col.id ? "is-active" : ""}`}
            aria-pressed={visibleColumnId === col.id}
            disabled={Boolean(searchQuery.trim() && !visibleTasks.length)}
            onClick={() => setMobileActiveCol(col.id)}
          >
            <span>{columnShortLabel(col)}</span>
            {!hideCounts && <span className="mobile-kanban-tab-count">{searchQuery.trim() ? visibleTasks.length : hasActiveFilter ? matchingCount : displayTotal}</span>}
          </button>
        ))}
      </div>

      {/* Multi-Sort Bar */}
      {isMobile && <button type="button" className="board-sort-toggle" aria-expanded={sortOpen} onClick={() => setSortOpen(open => !open)}>
        <SortAsc size={15} />{translate("kanban.sort")}{kanbanSortRules.length > 0 && <span>{kanbanSortRules.map(rule => translate(SORT_FIELDS[rule.field])).join(", ")}</span>}
      </button>}
      {(!isMobile || sortOpen) && <div className="kanban-sort-bar">
        <span className="kanban-sort-label">
          <SortAsc size={12} />
          {isMobile ? translate("kanban.sort") : translate("kanban.sortBy")}
        </span>
        {kanbanSortRules.map((rule, idx) => (
          <div key={idx} className="kanban-sort-chip">
            <select
              className="kanban-sort-field-select"
              value={rule.field}
              aria-label={translate("kanban.sortFieldAria", { index: idx + 1 })}
              onChange={(e) => {
                const updated = [...kanbanSortRules];
                updated[idx] = { ...rule, field: e.target.value as KanbanSortField };
                setKanbanSortRules(updated);
              }}
            >
              {Object.entries(SORT_FIELDS).map(([field, key]) => (
                <option key={field} value={field}>{translate(key)}</option>
              ))}
            </select>
            <button
              type="button"
              className="kanban-sort-dir-btn"
              title={rule.direction === "asc" ? translate("kanban.ascending") : translate("kanban.descending")}
              aria-label={translate("kanban.sortRuleAria", {
                index: idx + 1,
                direction: rule.direction === "asc" ? translate("kanban.ascendingShort") : translate("kanban.descendingShort")
              })}
              onClick={() => {
                const updated = [...kanbanSortRules];
                updated[idx] = { ...rule, direction: rule.direction === "asc" ? "desc" : "asc" };
                setKanbanSortRules(updated);
              }}
              style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}
            >
              {rule.direction === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />}
            </button>
            {kanbanSortRules.length > 1 && (
              <button
                type="button"
                className="kanban-sort-remove-btn"
                title={translate("kanban.removeSortRule")}
                aria-label={translate("kanban.removeSortRuleAria", { index: idx + 1 })}
                onClick={() => setKanbanSortRules(kanbanSortRules.filter((_, i) => i !== idx))}
                style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}
              >
                <X size={11} />
              </button>
            )}
          </div>
        ))}
        {kanbanSortRules.length < 4 && (
          <button
            type="button"
            className="kanban-sort-add-btn"
            onClick={() => setKanbanSortRules([...kanbanSortRules, { field: "start", direction: "asc" }])}
            style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
          >
            <Plus size={11} />
            <span>{isMobile ? translate("kanban.sort") : translate("kanban.addSort")}</span>
          </button>
        )}
      </div>}

      {/* Kanban Empty Filter Overlay OR Columns */}
      {allBoardTasksHidden && (hasActiveFilter || normalizedQuery) ? (
        <div className="chart-empty-filter-overlay" role="status" aria-live="polite">
          <div className="today-empty-state">
            <h3>No matching board cards</h3>
            <p>
              {hideCounts
                ? "No task matches the active filters, exclusions, or search."
                : `None of the ${liveTasksCount} task${liveTasksCount === 1 ? "" : "s"} match the active filters, exclusions, or search.`}
            </p>
            <div className="chart-empty-filter-actions">
              {isExclusionFiltering && onClearExclusions && (
                <button type="button" className="date-filter-reset-btn" onClick={onClearExclusions}>
                  Clear Exclusions
                </button>
              )}
              {(onResetAllFilters || onClearAttributes) && (
                <button
                  type="button"
                  className={`date-filter-reset-btn ${isExclusionFiltering && onClearExclusions ? "is-secondary" : ""}`}
                  onClick={() => {
                    if (onResetAllFilters) onResetAllFilters();
                    else onClearAttributes?.();
                  }}
                >
                  {onResetAllFilters ? "Show All Tasks" : "Clear Attribute Filters"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
      <div className={isFoldable ? "board-split-layout" : "board-column-layout"}>
      {isFoldable && <aside className="board-master-list" aria-label={translate("kanban.boardTaskList")}>
        {columns.flatMap(({ col, visibleTasks }) => visibleTasks.map(task =>
          <button key={task.id} type="button" aria-pressed={focusedTask === task.id}
            onClick={() => { setMobileActiveCol(col.id); setFocusedTask(task.id); }}>
            {task.label || task.name || task.id}<small>{columnShortLabel(col)}</small>
          </button>
        ))}
      </aside>}
      <div className="kanban-view-container" ref={focusRef}>
        {columns.filter(({ col }) => (!isMobile && !isFoldable) || col.id === visibleColumnId).map(({ col, visibleTasks, matchingCount, displayTotal, insertion, count }) => (
          <div
            key={col.id}
            id={`kanban-col-${col.id}`}
            className="kanban-column"
            role="group"
            aria-label={translate("kanban.columnAria", { column: columnLabel(col) })}
            style={
              dropColumn === col.id
                ? { outline: "2px dashed var(--jantt-accent)", outlineOffset: "-4px" }
                : undefined
            }
            onDragOver={(e) => {
              if (!dragTaskId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dropColumn !== col.id) setDropColumn(col.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropColumn((current) => (current === col.id ? null : current));
              }
            }}
            onDrop={(e) => {
              if (!dragTaskId) return;
              e.preventDefault();
              const taskId = dragTaskId;
              endDrag();
              moveTask(taskId, col.id);
            }}
          >
            <div className="kanban-col-header">
              {col.color && <span className="kanban-cat-dot" style={{ background: sanitizeCssColor(col.color, "var(--jantt-accent)") }} aria-hidden="true" />}
              <span className="kanban-col-title">{columnShortLabel(col)}</span>
              {/* The total doubles as the WIP-limit button, which view-only viewers cannot use anyway. */}
              {!hideCounts && <button type="button" className={`kanban-col-count board-wip-limit ${getLimit(col.id) && count > getLimit(col.id)! ? "is-over" : ""}`}
                aria-label={translate("kanban.wipLimitAria", {
                  column: columnShortLabel(col),
                  count,
                  limit: getLimit(col.id) ?? translate("common.unlimited")
                })}
                title={getLimit(col.id) ? translate("kanban.wipLimitTitle", { count, limit: getLimit(col.id)! }) : translate("kanban.setWipLimit")}
                disabled={isViewer} onClick={() => { setLimitDraft(String(getLimit(col.id) ?? "")); setLimitColumn(col.id); }}>
                {searchQuery.trim() ? visibleTasks.length : hasActiveFilter ? `${matchingCount}/${displayTotal}` : displayTotal}
                {getLimit(col.id) && <> / {getLimit(col.id)}{count > getLimit(col.id)! && ` · ${translate("kanban.overLimit")}`}</>}
              </button>}
              {!isViewer && onQuickTask && <button type="button" className="board-column-add" onClick={() => onQuickTask(col.id)} aria-label={translate("kanban.quickTask", { column: columnShortLabel(col) })}>
                <Plus size={18} aria-hidden="true" />
              </button>}
            </div>
            <div className="kanban-card-list">
              {(visibleTasks.length > page.limit ? visibleTasks.slice(0, page.limit) : visibleTasks).map((t, index) => {
                const cat = parsedData.categories?.[t.category];
                // Plan colors are untrusted (rooms, share links): never let url() beacons reach a style.
                const baseCatColor = sanitizeCssColor(cat?.color, "var(--jantt-accent)");
                const visualColor = autoColorCtx.resolve(t, baseCatColor);
                const catColor = visualColor.isAutoColored
                  ? visualColor.fillColor
                  : visualColor.savedManualColor || baseCatColor;
                const isCompleted = isRowDone(t, statusRegistry);
                const isPersonMatch = isTaskMatchingPerson(t);
                const isCategoryMatch = isTaskMatchingCategory(t);
                const isDateMatch = isTaskMatchingDateFilter(t);
                const isAttrMatch = filterEvaluator.matchesIncludeAttributes(t);
                const exclusionMatch = filterEvaluator.getExclusionMatch(t);
                const isExclusionDimmed = exclusionBehavior === "dim" && exclusionMatch !== null;
                const isFilterDimmed =
                  hasActiveIncludeFilter &&
                  dateFilterBehavior === "dim" &&
                  (!isPersonMatch || !isCategoryMatch || !isDateMatch || !isAttrMatch);
                const isCompletedDimmed = completedFilterMode === "dim" && isCompleted;
                const isDimmed = isExclusionDimmed || isFilterDimmed || isCompletedDimmed;
                const assigneeInfo = resolveTaskAssignee(t, effectivePeople, teams);
                const title = t.label || t.name || t.id;
                const teamColor = sanitizeCssColor(assigneeInfo.team?.color, "var(--jantt-accent)");
                const shortRange = formatShortRange(t.start, t.end, timeFormat, locale);
                const taskTags = normalizeTagsList(t.tags);
                const editableTitle = <EditableBoardTitle title={title} readOnly={isViewer} mobile={isMobile}
                  onSave={label => {
                    if (isViewer) return;
                    handleChartCommit({ ...parsedData, tasks: parsedData.tasks.map(item =>
                      item.id === t.id && !item._deleted ? { ...item, label } : item) });
                  }} />;
                return (
                  <React.Fragment key={t.id}>
                  {insertion === index && placeholder}
                  <BoardCard title={title} mobile={isMobile} readOnly={isViewer}
                    onSwipe={status => moveTask(t.id, status)} onOpen={() => openTaskDetailSidebar(t)}
                    className={`kanban-card ${isFoldable && focusedTask === t.id ? "is-board-focus" : ""} ${dragTaskId === t.id ? "is-dragging" : ""} ${isMobile ? "is-mobile-card" : ""} ${isMobile && selectedMobileTaskId === t.id ? "is-mobile-selected" : ""} ${isCompleted ? "is-completed" : ""} ${isDimmed ? "kanban-card-dimmed" : ""}`}
                    style={{
                      ...(dragTaskId === t.id ? { opacity: 0.5 } : {}),
                      ...(isMobile || visualColor.isAutoColored || visualColor.savedManualColor
                        ? { borderLeftColor: catColor }
                        : {})
                    }}
                    draggable={!isViewer && !isMobile}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", t.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDragTaskId(t.id);
                    }}
                    onDragEnd={endDrag}
                  >
                    {isMobile ? <>
                      <div className="kanban-mobile-row-top">
                        {t.wbs && <span className="kanban-wbs-badge">{t.wbs}</span>}
                        {editableTitle}
                        {isExclusionDimmed && exclusionMatch && (
                          <span className="task-dimmed-tag" title={exclusionMatch.label}>Excluded</span>
                        )}
                        {t.priority && <span className={`kanban-prio-badge is-${t.priority}`}>{t.priority}</span>}
                        {t.priority && <span className={`kanban-prio-badge is-${t.priority}`}>{taskPriorityLabel(translate, t.priority)}</span>}
                      </div>
                      <div className="kanban-mobile-row-bottom">
                        <span className="kanban-mobile-date">{shortRange}</span>
                        {t.assignee && <span className="task-person-avatar" style={{ borderColor: assigneeInfo.avatarColor }}>{assigneeInfo.initials}</span>}
                        <span className="kanban-mobile-status-wrap"><TaskStatusSelect task={t} value={statusValueIn(t, col.id)} statuses={boardStatuses} disabled={isViewer} optionPrefix="" onStatusChange={(status) => moveTask(t.id, status)} /></span>
                      </div>
                    </> : <>
                    <div className="kanban-card-top">
                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        <span className="kanban-cat-dot" style={{ background: catColor }} />
                        <span className="kanban-cat-label">{cat?.label || t.category}</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                        {isDimmed && (
                          <span className="task-dimmed-tag" title="Task is dimmed by the active filters">
                            {isExclusionDimmed && exclusionMatch
                              ? exclusionMatch.label
                              : isCompletedDimmed
                                ? "Completed"
                                : !isCategoryMatch
                                  ? "Other Category"
                                  : !isPersonMatch
                                    ? "Other Assignee"
                                    : !isAttrMatch
                                      ? "Other Attribute"
                                      : "Outside Date"}
                          </span>
                        )}
                        {t.priority && (
                          <span className={`kanban-prio-badge is-${t.priority}`}>{taskPriorityLabel(translate, t.priority)}</span>
                        )}
                      </div>
                    </div>
                    {/* WBS Number + Task Title */}
                    <div className="kanban-card-title-row">
                      {t.wbs && <span className="kanban-wbs-badge">{t.wbs}</span>}
                      {editableTitle}
                    </div>
                    <div className="kanban-card-meta">
                      <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                        <Calendar size={11} />
                        <span>{t.start} → {t.end}</span>
                      </div>
                      {t.assignee && (
                        <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              width: "16px",
                              height: "16px",
                              borderRadius: "50%",
                              background: assigneeInfo.avatarColor,
                              color: "#FFFFFF",
                              fontSize: "9px",
                              fontWeight: 700,
                              flexShrink: 0
                            }}
                          >
                            {assigneeInfo.initials}
                          </span>
                          <span>{assigneeInfo.displayName}</span>
                          {assigneeInfo.team && (
                            <span
                              style={{
                                fontSize: "9px",
                                fontWeight: 700,
                                background: tintColor(teamColor, 12),
                                color: "var(--jantt-text)",
                                padding: "1px 5px",
                                borderRadius: "4px"
                              }}
                            >
                              {assigneeInfo.team.name}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    {/* Progress: hide for completed, show checkmark */}
                    {isCompleted ? (
                      <div className="kanban-card-complete-badge" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                        <Check size={11} />
                        <span>{translate("common.done")}</span>
                      </div>
                    ) : typeof t.progress === "number" && Number.isFinite(t.progress) ? (
                      <div className="kanban-card-prog-wrap">
                        <div
                          className="kanban-card-prog-bar"
                          style={{ width: `${Math.round(Math.min(1, Math.max(0, t.progress)) * 100)}%` }}
                        />
                      </div>
                    ) : null}
                    {taskTags.length > 0 && (
                      <div className="task-tags-row">
                        {taskTags.slice(0, 4).map((tag) => (
                          <span key={tag} className="task-tag-pill">#{tag}</span>
                        ))}
                        {taskTags.length > 4 && (
                          <span className="task-tag-pill is-overflow">+{taskTags.length - 4}</span>
                        )}
                      </div>
                    )}
                    <div className="kanban-card-footer">
                      <TaskStatusSelect
                        task={t}
                        value={statusValueIn(t, col.id)}
                        statuses={boardStatuses}
                        disabled={isViewer}
                        optionPrefix={translate("kanban.moveTo")}
                        onStatusChange={(status) => moveTask(t.id, status)}
                      />
                    </div>
                    </>}
                    <TaskPresenceTag users={remotePresence} taskId={t.id} />
                  </BoardCard>
                  </React.Fragment>
                );
              })}
              <MoreTaskRows count={visibleTasks.length} limit={page.limit} onMore={page.loadMore} hideCount={hideCounts} />
              {insertion === visibleTasks.length && placeholder}
              {!visibleTasks.length && insertion < 0 && <p className="board-empty">{searchQuery.trim() ? translate("kanban.noMatching") : translate("kanban.noTasksColumn")}</p>}
            </div>
          </div>
        ))}
      </div>
      </div>
      )}
      {limitColumn && !isViewer && <Modal onClose={() => setLimitColumn(null)} maxWidth={360}>
        <ModalHeader title={translate("kanban.wipLimit")} />
        <form className="task-action-form" onSubmit={event => {
          event.preventDefault();
          const value = Number(limitDraft);
          if (limitDraft && (!Number.isSafeInteger(value) || value < 1)) return;
          const nextLimits = { ...limits };
          if (limitDraft) nextLimits[limitColumn] = value;
          else delete nextLimits[limitColumn];
          handleChartCommit({ ...parsedData, meta: { ...parsedData.meta, kanbanWipLimits: nextLimits } });
          setLimitColumn(null);
        }}>
          <label>{translate("kanban.columnCapacity", { column: columnShortLabel(kanbanColumns.find(col => col.id === limitColumn) ?? { id: "", shortLabelKey: "kanban.blocked" }) })}
            <input data-autofocus type="number" min={1} step={1} placeholder={translate("common.unlimited")} value={limitDraft}
              onChange={event => setLimitDraft(event.target.value)} />
          </label>
          <button className="btn-nav is-primary" type="submit">{translate("kanban.saveLimit")}</button>
        </form>
      </Modal>}
    </div>
  );
};
