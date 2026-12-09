import { taskPriorityLabel } from "../../i18n/status";
import { useI18n } from "../../i18n/I18nProvider";
import React from "react";
import { MoreTaskRows, usePhoneListPage } from "./PhoneListPage";
import { TaskPresenceTag } from "../cloud/RoomPresenceStack";
import type { RoomPresence } from "../../firebase/types";
import { triggerHaptic } from "../../services/platform";
import { ChecklistActionDialog, CHECKLIST_ACTION_KEYS, checklistActions, type ChecklistAction, type TaskSelection } from "./ChecklistActionDialog";
import {
  CheckSquare,
  X,
  Kanban,
  ListTodo,
  Plus,
  CheckCircle2,
  Calendar,
  UserRound,
  Trash2,
  Check
} from "lucide-react";
import {
  buildAutoColorPlanContext,
  compileTaskFilterEvaluator,
  type AutoColorConfig,
  type JanttData,
  type Task,
  type TaskAttributeFilter,
  type TaskExclusionConfig,
  type Team,
  normalizeTagsList,
  normalizeSelectedCategories,
  resolveTaskAssignee,
  getLogicStatus,
  filterDependsOn,
  sanitizeCssColor,
  sortTasks,
  type TaskIdLookup,
  type TaskSortConfig
} from "@jantt/core";
import type { ExclusionBehavior } from "../../hooks/useWorksheetExclusions";
import { STORAGE_KEYS } from "../../constants";
import { storageService } from "../../services/storage";
import { ResourceLevelingPanel } from "./ResourceLevelingPanel";
import type { DateFilterMode, CompletedFilterMode, EffectivePerson } from "../../types";
import { deleteTasks, getPeerId, isTaskMatchingCategoryFilter, isTaskMatchingPersonFilter, sortTasksByAssignee } from "../../utils";
import { TaskStatusSelect, applyTaskStatus, getStatusValue, tintColor, formatShortRange } from "./KanbanView";
import { isRowDone, useBoardStatuses } from "../../board-statuses";

interface TasksViewProps {
  remotePresence?: RoomPresence[];
  isMobile?: boolean;
  selectedMobileTaskId?: string | null;
  timeFormat?: "12h" | "24h";
  autoColor?: AutoColorConfig;
  taskSort?: TaskSortConfig | null;
  parsedData: JanttData;
  dateFilterMode: DateFilterMode;
  dateFilterBehavior: "dim" | "hide";
  completedFilterMode?: CompletedFilterMode;
  isTaskMatchingDateFilter: (task: Task) => boolean;
  tasksSearchQuery: string;
  setTasksSearchQuery: (q: string) => void;
  tasksViewMode: "cards" | "todo";
  setTasksViewMode: (mode: "cards" | "todo") => void;
  selectedPersonFilter: string;
  setSelectedPersonFilter: (filter: string) => void;
  selectedCategoryFilter?: string | readonly string[];
  setSelectedCategoryFilter?: (filter: string) => void;
  attributeFilter?: TaskAttributeFilter | null;
  exclusions?: TaskExclusionConfig | null;
  exclusionBehavior?: ExclusionBehavior;
  criticalTaskIds?: ReadonlySet<string> | null;
  onClearAttributes?: () => void;
  onClearExclusions?: () => void;
  teams: Team[];
  effectivePeople: EffectivePerson[];
  handleAddNewTask: () => void;
  setDateFilterMode: (mode: DateFilterMode) => void;
  setCompletedFilterMode?: (mode: CompletedFilterMode) => void;
  openTaskDetailSidebar: (task: Task) => void;
  /** Must be the guarded plan commit (viewer / pending-login checks + undo snapshot). */
  handleChartCommit: (data: JanttData) => void;
  isViewer?: boolean;
  /**
   * The plan hides task counts from this view-only viewer (meta.hideCounts): no task totals and
   * no resource-leveling panel (its overload and moved-task figures are counts).
   */
  hideCounts?: boolean;
  onPromptFork?: () => void;
}

/**
 * Removes only the relations pointing at `removedId`, keeping every other link exactly as
 * written (types, lags, object or string form). Returns the same reference when nothing
 * changes so untouched tasks keep their sync timestamps. Pass the plan's task ids as
 * `knownIds` so ids such as "model-3d" are not misread as "model" with a lead.
 *
 * @deprecated Thin wrapper kept for existing callers; use core `filterDependsOn` directly.
 */
export function removeDependencyOn(
  dependsOn: Task["dependsOn"],
  removedId: string,
  knownIds?: TaskIdLookup
): Task["dependsOn"] {
  return filterDependsOn(dependsOn, (rel) => rel.id !== removedId, knownIds) as Task["dependsOn"];
}

const asLower = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : String(value)).toLowerCase();

export const TasksView: React.FC<TasksViewProps> = ({
  isMobile = false,
  remotePresence,
  timeFormat = "12h",
  autoColor,
  taskSort,
  parsedData,
  dateFilterMode,
  dateFilterBehavior,
  completedFilterMode = "show",
  isTaskMatchingDateFilter,
  tasksSearchQuery,
  setTasksSearchQuery,
  tasksViewMode,
  setTasksViewMode,
  selectedPersonFilter,
  setSelectedPersonFilter,
  selectedCategoryFilter = "all",
  setSelectedCategoryFilter,
  attributeFilter = null,
  exclusions = null,
  exclusionBehavior = "hide",
  criticalTaskIds = null,
  onClearAttributes,
  onClearExclusions,
  teams,
  effectivePeople,
  handleAddNewTask,
  setDateFilterMode,
  setCompletedFilterMode,
  openTaskDetailSidebar,
  selectedMobileTaskId = null,
  handleChartCommit,
  isViewer = false,
  hideCounts = false,
  onPromptFork
}) => {
  const { t: tr, locale } = useI18n();
  const page = usePhoneListPage(JSON.stringify([tasksViewMode, tasksSearchQuery, dateFilterMode, selectedPersonFilter, selectedCategoryFilter, attributeFilter, exclusions, exclusionBehavior, completedFilterMode, taskSort]), isMobile);
  const [selecting, setSelecting] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
  const [selection, setSelection] = React.useState<TaskSelection | null>(null);
  const toggleSelected = (id: string) => setSelected(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleSelection = () => {
    setSelecting(previous => !previous);
    setSelected(new Set());
  };
  const [showResourceLeveling, setShowResourceLeveling] = React.useState<boolean>(() => {
    const saved = storageService.getItem<{ showResourceLeveling?: boolean }>(STORAGE_KEYS.TASKS_VIEW_STATE);
    return Boolean(saved?.showResourceLeveling);
  });
  React.useEffect(() => {
    const prev = storageService.getItem<Record<string, unknown>>(STORAGE_KEYS.TASKS_VIEW_STATE) || {};
    storageService.setItem(STORAGE_KEYS.TASKS_VIEW_STATE, { ...prev, showResourceLeveling });
  }, [showResourceLeveling]);
  const activeTasks = (parsedData.tasks || []).filter((t) => !t._deleted);
  const autoColorCtx = React.useMemo(() => buildAutoColorPlanContext(parsedData, autoColor), [parsedData, autoColor]);
  const boardStatuses = useBoardStatuses(parsedData);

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

  const isPersonFiltering =
    selectedPersonFilter !== "all" && !selectedPersonFilter.startsWith("sort:");
  const isPersonSorting = selectedPersonFilter === "sort:assignee";
  const isCategoryFiltering = normalizeSelectedCategories(selectedCategoryFilter).length > 0;
  const isAttributeFiltering = filterEvaluator.hasIncludeAttributes;
  const isExclusionFiltering = filterEvaluator.hasExclusions;
  const hasActiveConstraint =
    dateFilterMode !== "all" ||
    completedFilterMode === "filter" ||
    isPersonFiltering ||
    isCategoryFiltering ||
    isAttributeFiltering ||
    isExclusionFiltering ||
    tasksSearchQuery.trim() !== "";

  const normalizedSearchQuery = tasksSearchQuery.trim().toLowerCase();
  const matchesSearch = (t: Task) =>
    !normalizedSearchQuery ||
    asLower(t.label || t.name || t.id).includes(normalizedSearchQuery) ||
    asLower(t.id).includes(normalizedSearchQuery) ||
    asLower(t.wbs).includes(normalizedSearchQuery) ||
    asLower(t.category).includes(normalizedSearchQuery) ||
    asLower(t.assignee).includes(normalizedSearchQuery) ||
    (Array.isArray(t.tags) && t.tags.some((tag) => asLower(tag).includes(normalizedSearchQuery)));

  const matchingFilteredTasks = activeTasks.filter((t) => {
    if (completedFilterMode === "filter" && isRowDone(t, boardStatuses.registry)) return false;
    if (filterEvaluator.isExcluded(t)) return false;
    if (dateFilterMode !== "all" && !isTaskMatchingDateFilter(t)) return false;
    if (isPersonFiltering && !isTaskMatchingPersonFilter(t, selectedPersonFilter, effectivePeople, teams)) return false;
    if (isCategoryFiltering && !isTaskMatchingCategoryFilter(t, selectedCategoryFilter)) return false;
    if (isAttributeFiltering && !filterEvaluator.matchesIncludeAttributes(t)) return false;
    return matchesSearch(t);
  });

  let tasksToDisplay =
    dateFilterMode !== "all" && dateFilterBehavior === "hide"
      ? activeTasks.filter(isTaskMatchingDateFilter)
      : activeTasks;

  if (isExclusionFiltering && exclusionBehavior === "hide") {
    tasksToDisplay = tasksToDisplay.filter((t) => !filterEvaluator.isExcluded(t));
  }

  if (isPersonFiltering && dateFilterBehavior === "hide") {
    tasksToDisplay = tasksToDisplay.filter((t) =>
      isTaskMatchingPersonFilter(t, selectedPersonFilter, effectivePeople, teams)
    );
  }

  if (isCategoryFiltering && dateFilterBehavior === "hide") {
    tasksToDisplay = tasksToDisplay.filter((t) =>
      isTaskMatchingCategoryFilter(t, selectedCategoryFilter)
    );
  }

  if (isAttributeFiltering && dateFilterBehavior === "hide") {
    tasksToDisplay = tasksToDisplay.filter((t) => filterEvaluator.matchesIncludeAttributes(t));
  }

  if (completedFilterMode === "filter") {
    tasksToDisplay = tasksToDisplay.filter((t) => !isRowDone(t, boardStatuses.registry));
  }

  if (normalizedSearchQuery) {
    tasksToDisplay = tasksToDisplay.filter(matchesSearch);
  }

  if (isPersonSorting) {
    tasksToDisplay = sortTasksByAssignee(tasksToDisplay, effectivePeople, teams);
  } else if (taskSort) {
    tasksToDisplay = sortTasks(tasksToDisplay, taskSort);
  }

  const requestEdit = () => {
    if (isViewer) {
      onPromptFork?.();
      return false;
    }
    return true;
  };

  const handleStatusChange = (taskId: string, status: string) => {
    if (!requestEdit()) return;
    const task = parsedData.tasks.find(item => item.id === taskId);
    triggerHaptic(task?.milestone && status === "completed" ? "success" : "light");
    handleChartCommit({ ...parsedData, tasks: applyTaskStatus(parsedData.tasks, taskId, status, boardStatuses.registry) });
  };

  const handleToggleDone = (t: Task) => handleStatusChange(t.id, isRowDone(t, boardStatuses.registry) ? "in-progress" : "completed");

  const deleteSelected = (ids: Set<string>) => {
    if (!requestEdit()) return;
    const deletedAt = `${new Date().toISOString()}#${getPeerId()}`;
    const result = deleteTasks(parsedData, ids, deletedAt);
    const kept = new Map(result.tasks.map(task => [task.id, task]));
    // Keep the soft-deleted rows in their original positions for legacy sync peers.
    const tasks = parsedData.tasks.map(task => kept.get(task.id) || { ...task, _deleted: true, deletedAt });
    handleChartCommit({ ...result, tasks });
    triggerHaptic("warning");
  };

  const handleDeleteTask = (task: Task) => {
    if (!requestEdit()) return;
    const label = task.label || task.name || task.id;
    if (window.confirm(tr("tasks.deleteConfirmedBody", { name: label }))) deleteSelected(new Set([task.id]));
  };

  const resetAllConstraints = () => {
    setDateFilterMode("all");
    setCompletedFilterMode?.("show");
    if (isPersonFiltering) setSelectedPersonFilter("all");
    if (isCategoryFiltering) setSelectedCategoryFilter?.("all");
    onClearAttributes?.();
    onClearExclusions?.();
    setTasksSearchQuery("");
  };

  const renderEmptyState = () => {
    if (activeTasks.length === 0) {
      return (
        <div className="today-empty-state">
          <ListTodo size={48} style={{ color: "var(--jantt-accent)" }} />
          <h3>{tr("tasks.noTasksYet")}</h3>
          <p>
            {isViewer ? tr("tasks.emptyViewer") : tr("tasks.emptyOwner")}
            <button
              type="button"
              className="date-filter-reset-btn"
              style={{ marginTop: "12px", display: "inline-flex" }}
              onClick={() => (isViewer ? onPromptFork?.() : handleAddNewTask())}
            >
              {isViewer ? tr("tasks.makeLocalCopy") : tr("toolbar.addTask")}
            </button>
          </p>
        </div>
      );
    }
    return (
      <div className="today-empty-state">
        <CheckCircle2 size={48} style={{ color: "#10B981" }} />
        <h3>{tr("tasks.noMatching")}</h3>
        <p>
          {hideCounts
            ? "No task matches the active filters and search."
            : `None of the ${activeTasks.length} task${activeTasks.length === 1 ? "" : "s"} match the active filters and search.`}
        </p>
        {hasActiveConstraint && (
          <div className="chart-empty-filter-actions">
            {isExclusionFiltering && onClearExclusions && (
              <button
                type="button"
                className="date-filter-reset-btn"
                onClick={onClearExclusions}
              >
                Clear Exclusions
              </button>
            )}
            <button
              type="button"
              className={`date-filter-reset-btn ${isExclusionFiltering && onClearExclusions ? "is-secondary" : ""}`}
              onClick={resetAllConstraints}
            >
              {tr("tasks.showAll")}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`tasks-view-container ${isMobile ? "phone-checklist" : ""}`}>
      {/* Header with Title, Stats, Search, View Mode, Add Task (person filter lives in the filter bar) */}
      {isMobile ? (
        <div className="tasks-view-header is-mobile-compact">
          {!hideCounts && <span className="tasks-mobile-stats">
            {hasActiveConstraint
              ? `${matchingFilteredTasks.length} of ${activeTasks.length} tasks`
              : `${matchingFilteredTasks.length} tasks`}
            {" • "}
            {matchingFilteredTasks.filter((t) => isRowDone(t, boardStatuses.registry)).length} done
          </span>}
          <div className="tasks-mobile-controls">
            <div className="tasks-mode-group" role="group" aria-label={tr("tasks.layout")}>
              <button type="button" className={`tasks-mode-btn ${tasksViewMode === "cards" ? "is-active" : ""}`} onClick={() => setTasksViewMode("cards")} aria-pressed={tasksViewMode === "cards"}>{tr("tasks.cards")}</button>
              <button type="button" className={`tasks-mode-btn ${tasksViewMode === "todo" ? "is-active" : ""}`} onClick={() => setTasksViewMode("todo")} aria-pressed={tasksViewMode === "todo"}>{tr("tasks.list")}</button>
            </div>
            {tasksViewMode === "todo" && !isViewer && <button type="button" className="btn-nav" aria-label={selecting ? tr("tasks.finishSelection") : tr("tasks.selectTasks")} aria-pressed={selecting} onClick={toggleSelection}>
              {selecting ? tr("common.done") : tr("tasks.select")}
            </button>}
            {!hideCounts && <button type="button" className="btn-nav" onClick={() => setShowResourceLeveling((shown) => !shown)} aria-expanded={showResourceLeveling}>{tr("tasks.level")}</button>}
          </div>
        </div>
      ) : <div className="tasks-view-header">
        <div className="tasks-view-title-section">
          <CheckSquare size={22} style={{ color: "var(--jantt-accent)" }} />
          <div>
            <h2 className="tasks-view-title">{tr("tasks.title")}</h2>
            {!hideCounts && <span className="tasks-view-subtitle">
              {matchingFilteredTasks.length} task{matchingFilteredTasks.length === 1 ? "" : "s"}
              {hasActiveConstraint ? ` of ${activeTasks.length} matching active filters` : " in project"}
              {" • "}
              {matchingFilteredTasks.filter((t) => isRowDone(t, boardStatuses.registry)).length} completed
              {" • "}
              {matchingFilteredTasks.filter((t) => !isRowDone(t, boardStatuses.registry) && getLogicStatus(t.status, boardStatuses.registry) === "in-progress").length} in progress
            </span>}
          </div>
        </div>

        <div className="tasks-view-toolbar">
          {!hideCounts && <button type="button" className="btn-nav" onClick={() => setShowResourceLeveling((shown) => !shown)} aria-expanded={showResourceLeveling}>{tr("tasks.resourceLeveling")}</button>}
          {/* Search Filter */}
          <div className="tasks-search-wrap">
            <input
              type="text"
              className="tasks-search-input"
              placeholder={tr("tasks.searchPlaceholder")}
              aria-label={tr("toolbar.searchAriaShort")}
              value={tasksSearchQuery}
              onChange={(e) => setTasksSearchQuery(e.target.value)}
            />
            {tasksSearchQuery && (
              <button
                type="button"
                className="tasks-search-clear"
                onClick={() => setTasksSearchQuery("")}
                title={tr("toolbar.clearSearch")}
                aria-label={tr("toolbar.clearSearch")}
                style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Mode Selector: Cards vs Todo Checklist */}
          <div className="tasks-mode-group" role="group" aria-label={tr("tasks.layout")}>
            <button
              type="button"
              className={`tasks-mode-btn ${tasksViewMode === "cards" ? "is-active" : ""}`}
              onClick={() => setTasksViewMode("cards")}
              aria-pressed={tasksViewMode === "cards"}
              title={tr("tasks.cardsTitle")}
            >
              <Kanban size={12} />
              {tr("tasks.cards")}
            </button>
            <button
              type="button"
              className={`tasks-mode-btn ${tasksViewMode === "todo" ? "is-active" : ""}`}
              onClick={() => setTasksViewMode("todo")}
              aria-pressed={tasksViewMode === "todo"}
              title={tr("tasks.listTitle")}
            >
              <ListTodo size={12} />
              {tr("tasks.todoList")}
            </button>
          </div>

          {/* + Add Task Button */}
          {!isViewer && (
            <button
              type="button"
              className="btn-nav is-primary"
              style={{ padding: "5px 10px", borderRadius: "7px", fontSize: "11.5px" }}
              onClick={handleAddNewTask}
              title={tr("tasks.addTaskTitle")}
            >
              <Plus size={12} />
              <span>{tr("toolbar.addTask")}</span>
            </button>
          )}
        </div>
      </div>}

      {showResourceLeveling && !hideCounts && <ResourceLevelingPanel data={parsedData} onCommit={handleChartCommit} readOnly={isViewer} onPromptFork={onPromptFork} />}

      {/* Tasks Content: Checklist or Cards */}
      {(() => {
        if (tasksToDisplay.length === 0) {
          return renderEmptyState();
        }

        const pageTasks = tasksToDisplay.length > page.limit ? tasksToDisplay.slice(0, page.limit) : tasksToDisplay;
        const moreRows = <MoreTaskRows count={tasksToDisplay.length} limit={page.limit} onMore={page.loadMore} hideCount={hideCounts} />;
        const describeDim = (t: Task) => {
          const isCompleted = isRowDone(t, boardStatuses.registry);
          const isPersonMatch = isTaskMatchingPersonFilter(t, selectedPersonFilter, effectivePeople, teams);
          const isCategoryMatch = isTaskMatchingCategoryFilter(t, selectedCategoryFilter);
          const isDateMatch = isTaskMatchingDateFilter(t);
          const isAttrMatch = filterEvaluator.matchesIncludeAttributes(t);
          const exclusionMatch = filterEvaluator.getExclusionMatch(t);
          const isExclusionDimmed = exclusionBehavior === "dim" && exclusionMatch !== null;
          const isFilterDimmed =
            isExclusionDimmed ||
            (dateFilterBehavior === "dim" &&
              ((dateFilterMode !== "all" && !isDateMatch) ||
                (isPersonFiltering && !isPersonMatch) ||
                (isCategoryFiltering && !isCategoryMatch) ||
                (isAttributeFiltering && !isAttrMatch)));
          const isCompletedDimmed = completedFilterMode === "dim" && isCompleted;
          return {
            isCompleted,
            isDimmed: isFilterDimmed || isCompletedDimmed,
            dimReason: isExclusionDimmed && exclusionMatch
              ? exclusionMatch.label
              : isCompletedDimmed
                ? "Completed"
                : isCategoryFiltering && !isCategoryMatch
                  ? "Other Category"
                  : isPersonFiltering && !isPersonMatch
                    ? "Other Assignee"
                    : isAttributeFiltering && !isAttrMatch
                      ? "Other Attribute"
                      : "Outside Date"
          };
        };

        const renderDeleteButton = (t: Task) =>
          isViewer ? null : (
            <button
              type="button"
              className="kanban-sort-remove-btn"
              title={tr("tasks.delete")}
              aria-label={tr("tasks.deleteNamed", { title: t.label || t.name || t.id })}
              onClick={(e) => {
                e.stopPropagation();
                handleDeleteTask(t);
              }}
            >
              <Trash2 size={13} style={{ color: "var(--jantt-text-muted)" }} />
            </button>
          );

        if (tasksViewMode === "todo") {
          const marked = tasksToDisplay.filter(task => selected.has(task.id));
          return (
            <div className="tasks-todo-list">
              {!isViewer && (!isMobile || selecting) && <div className="checklist-selection-bar">
                {!isMobile && <button type="button" aria-pressed={selecting} onClick={toggleSelection}>{selecting ? tr("common.done") : tr("tasks.selectTasks")}</button>}
                {selecting && <>
                  <button type="button" onClick={() => setSelected(marked.length === tasksToDisplay.length ? new Set() : new Set(tasksToDisplay.map(task => task.id)))}>
                    {marked.length === tasksToDisplay.length ? tr("tasks.clear") : tr("tasks.selectAll")}
                  </button>
                  <span aria-live="polite">{tr("tasks.selected", { count: marked.length })}</span>
                  <select aria-label={tr("tasks.bulkAction")} disabled={!marked.length} value="" onChange={event => {
                    setSelection({ action: event.target.value as ChecklistAction, ids: new Set(marked.map(task => task.id)) });
                  }}>
                    <option value="" disabled>{tr("tasks.actions")}</option>
                    {Object.keys(checklistActions).map(key => <option key={key} value={key}>{tr(CHECKLIST_ACTION_KEYS[key as keyof typeof CHECKLIST_ACTION_KEYS])}</option>)}
                  </select>
                </>}
              </div>}
              {pageTasks.map((t) => {
                const cat = parsedData.categories?.[t.category];
                const baseCatColor = sanitizeCssColor(cat?.color, "var(--jantt-accent)");
                const visualColor = autoColorCtx.resolve(t, baseCatColor);
                const catColor = visualColor.isAutoColored
                  ? visualColor.fillColor
                  : visualColor.savedManualColor || baseCatColor;
                const { isCompleted, isDimmed, dimReason } = describeDim(t);
                const assigneeInfo = resolveTaskAssignee(t, effectivePeople, teams);
                const title = t.label || t.name || t.id;
                const dateLabel = formatShortRange(t.start, t.end, timeFormat, locale);
                const assigneeLabel = t.assignee ? [assigneeInfo.initials, assigneeInfo.displayName].join(" ") : "Unassigned";
                const taskTags = normalizeTagsList(t.tags);
                if (isMobile) return <div key={t.id} role="group" aria-label={title}
                  className={`tasks-todo-row phone-task-line ${isCompleted ? "is-completed" : ""} ${isDimmed ? "is-dimmed" : ""}`}
                  style={{ borderLeftColor: catColor }}>
                  {selecting && !isViewer ? <label className="phone-task-check"><input type="checkbox" checked={selected.has(t.id)}
                    aria-label={tr("tasks.selectNamed", { title })} onChange={() => toggleSelected(t.id)} /></label> :
                    <button type="button" className="phone-task-check" disabled={isViewer} aria-pressed={isCompleted}
                      aria-label={tr(isCompleted ? "tasks.markNamedInProgress" : "tasks.markNamedCompleted", { title })} onClick={() => handleToggleDone(t)}>
                      {isCompleted ? <CheckCircle2 size={18} /> : <span className="phone-checkbox-outline" />}
                    </button>}
                  <button type="button" className="phone-task-title" aria-label={tr("board.openDetails", { title })}
                    onClick={() => openTaskDetailSidebar(t)}>{title}</button>
                  <button type="button" className="phone-task-member" disabled={isViewer} aria-label={tr("tasks.assignNamed", { member: assigneeLabel, title })}
                    title={assigneeInfo.displayName} onClick={() => setSelection({ action: "assignee", ids: new Set([t.id]) })}>
                    {t.assignee ? <span className="task-person-avatar" style={{ borderColor: assigneeInfo.avatarColor }}>{assigneeInfo.initials}</span> : <UserRound size={16} />}
                  </button>
                  <div className="phone-task-controls">
                    <button type="button" className="checklist-row-action" disabled={isViewer} aria-label={tr("tasks.editNamedDates", { date: dateLabel, title })}
                      onClick={() => setSelection({ action: "dates", ids: new Set([t.id]) })}>
                      <Calendar size={13} /> {dateLabel}
                    </button>
                    <TaskStatusSelect task={t} value={getStatusValue(t, boardStatuses.registry)} statuses={boardStatuses} disabled={isViewer} onStatusChange={status => handleStatusChange(t.id, status)} />
                  </div>
                  <TaskPresenceTag users={remotePresence} taskId={t.id} />
                </div>;
                return (
                  <div
                    key={t.id}
                    role="group"
                    aria-label={title}
                    className={`tasks-todo-row ${isMobile && selectedMobileTaskId === t.id ? "is-mobile-selected" : ""} ${isCompleted ? "is-completed" : ""} ${isDimmed ? "is-dimmed" : ""}`}
                    style={{ borderLeftColor: catColor }}
                    onClick={event => {
                      if (!(event.target as HTMLElement).closest("button, input, select, label")) openTaskDetailSidebar(t);
                    }}
                  >
                    <div className="tasks-todo-left">
                      {selecting && !isViewer ? <label className="checklist-checkbox">
                        <input type="checkbox" checked={selected.has(t.id)} aria-label={tr("tasks.selectNamed", { title })} onChange={() => toggleSelected(t.id)} />
                      </label> :
                      <button
                        type="button"
                        className={`tasks-checkbox-btn ${isCompleted ? "is-checked" : ""}`}
                        disabled={isViewer}
                        aria-pressed={isCompleted}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleDone(t);
                        }}
                        title={isViewer ? tr("tasks.readOnlyAria") : isCompleted ? tr("tasks.markInProgress") : tr("tasks.markCompleted")}
                        aria-label={tr(isCompleted ? "tasks.markNamedInProgress" : "tasks.markNamedCompleted", { title })}
                      >
                        {isCompleted ? (
                          <CheckCircle2 size={18} />
                        ) : (
                          <div style={{ width: 16, height: 16, border: "2px solid var(--jantt-border-strong)", borderRadius: 4 }} />
                        )}
                      </button>}
                      <div className="tasks-todo-body">
                        <div className="tasks-todo-title-wrap">
                          {t.wbs && <span className="kanban-wbs-badge">{t.wbs}</span>}
                          <span className="kanban-cat-dot" style={{ background: catColor }} />
                          <span className="kanban-cat-label" style={{ fontSize: "11px" }}>{cat?.label || t.category}</span>
                          <button type="button" className={`tasks-todo-title checklist-open-task ${isCompleted ? "is-struck" : ""}`}
                            aria-label={tr("board.openDetails", { title })} onClick={() => openTaskDetailSidebar(t)}>{title}</button>
                          {isDimmed && (
                            <span className="task-dimmed-tag" title={tr("kanban.dimmedByFilters")}>
                              {dimReason}
                            </span>
                          )}
                          {t.priority && (
                            <span className={`kanban-prio-badge is-${t.priority}`}>{taskPriorityLabel(tr, t.priority)}</span>
                          )}
                        </div>
                        <div className="tasks-todo-meta">
                          <button type="button" className="checklist-row-action" disabled={isViewer} aria-label={tr("tasks.editNamedDates", { date: dateLabel, title })}
                            onClick={() => setSelection({ action: "dates", ids: new Set([t.id]) })}>
                            <Calendar size={13} /> {dateLabel}
                          </button>
                          <button type="button" className="checklist-row-action" disabled={isViewer} aria-label={tr("tasks.assignNamed", { member: assigneeLabel, title })}
                            onClick={() => setSelection({ action: "assignee", ids: new Set([t.id]) })}>
                            {t.assignee ? <span className="task-person-avatar" style={{ borderColor: assigneeInfo.avatarColor }}>{assigneeInfo.initials}</span> : <UserRound size={13} />}
                            {t.assignee ? assigneeInfo.displayName : tr("tasks.unassigned")}
                          </button>
                          {taskTags.length > 0 && (
                            <div className="task-tags-row is-inline">
                              {taskTags.slice(0, 4).map((tag) => (
                                <span key={tag} className="task-tag-pill">#{tag}</span>
                              ))}
                              {taskTags.length > 4 && (
                                <span className="task-tag-pill is-overflow">+{taskTags.length - 4}</span>
                              )}
                            </div>
                          )}
                        </div>
                        <TaskPresenceTag users={remotePresence} taskId={t.id} />
                      </div>
                    </div>

                    <div className="tasks-todo-right">
                      <TaskStatusSelect
                        task={t}
                        value={getStatusValue(t, boardStatuses.registry)}
                        statuses={boardStatuses}
                        disabled={isViewer}
                        onStatusChange={(status) => handleStatusChange(t.id, status)}
                      />
                      {renderDeleteButton(t)}
                    </div>
                  </div>
                );
              })}
              {moreRows}
            </div>
          );
        }

        // Otherwise Detailed Cards mode
        return (
          <div className="today-task-grid">
            {pageTasks.map((t) => {
              const cat = parsedData.categories?.[t.category];
              const baseCatColor = sanitizeCssColor(cat?.color, "var(--jantt-accent)");
              const visualColor = autoColorCtx.resolve(t, baseCatColor);
              const catColor = visualColor.isAutoColored
                ? visualColor.fillColor
                : visualColor.savedManualColor || baseCatColor;
              const { isCompleted, isDimmed, dimReason } = describeDim(t);
              const assigneeInfo = resolveTaskAssignee(t, effectivePeople, teams);
              const title = t.label || t.name || t.id;
              const teamColor = sanitizeCssColor(assigneeInfo.team?.color, "var(--jantt-accent)");
              const progressPct = Math.round(Math.min(1, Math.max(0, Number(t.progress) || 0)) * 100);
              const taskTags = normalizeTagsList(t.tags);
              return (
                <div
                  key={t.id}
                  role="group"
                  aria-label={title}
                  className={`${isMobile ? "today-card is-mobile-card" : "today-task-card"} ${isMobile && selectedMobileTaskId === t.id ? "is-mobile-selected" : ""} ${isCompleted ? "is-completed" : ""} ${isDimmed ? "is-dimmed" : ""}`}
                  style={isMobile ? { borderLeftColor: catColor } : { borderTopColor: catColor }}
                  onClick={event => {
                    if (!(event.target as HTMLElement).closest("button, input, select, label")) openTaskDetailSidebar(t);
                  }}
                >
                  <TaskPresenceTag users={remotePresence} taskId={t.id} />
                  {isMobile ? <>
                  <div className="tasks-mobile-card-top">
                    <button type="button" className={`tasks-card-check-btn ${isCompleted ? "is-checked" : ""}`} disabled={isViewer} aria-pressed={isCompleted} aria-label={isCompleted ? tr("tasks.markInProgress") : tr("tasks.markCompleted")} onClick={(e) => { e.stopPropagation(); handleToggleDone(t); }}>{isCompleted ? <Check size={11} /> : null}</button>
                    {t.wbs && <span className="kanban-wbs-badge">{t.wbs}</span>}
                    <h3 className="tasks-mobile-card-title"><button type="button" className="checklist-open-task" aria-label={tr("board.openDetails", { title })}
                      onClick={() => openTaskDetailSidebar(t)}>{title}</button></h3>
                    {t.priority && <span className={`kanban-prio-badge is-${t.priority}`}>{taskPriorityLabel(tr, t.priority)}</span>}
                  </div>
                  <div className="tasks-mobile-card-bottom">
                    <span className="kanban-mobile-date">{formatShortRange(t.start, t.end, timeFormat, locale)}</span>
                    {t.assignee && <span className="task-person-avatar" style={{ borderColor: assigneeInfo.avatarColor }}>{assigneeInfo.initials}</span>}
                    <span className="tasks-mobile-prog-chip">{progressPct}%</span>
                    <TaskStatusSelect task={t} value={getStatusValue(t, boardStatuses.registry)} statuses={boardStatuses} disabled={isViewer} onStatusChange={(status) => handleStatusChange(t.id, status)} />
                    {renderDeleteButton(t)}
                  </div>
                  </> : <>
                  <div className="today-card-header">
                    <div className="today-card-category">
                      <span className="kanban-cat-dot" style={{ background: catColor }} />
                      <span>{cat?.label || t.category}</span>
                      {isDimmed && (
                        <span className="task-dimmed-tag" title={tr("kanban.dimmedByFilters")}>
                          {dimReason}
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      {t.wbs && <span className="kanban-wbs-badge">{t.wbs}</span>}
                      {t.priority && <span className={`kanban-prio-badge is-${t.priority}`}>{taskPriorityLabel(tr, t.priority)}</span>}
                      {!isMobile && <button
                        type="button"
                        className={`tasks-card-check-btn ${isCompleted ? "is-checked" : ""}`}
                        disabled={isViewer}
                        aria-pressed={isCompleted}
                        title={isViewer ? tr("tasks.readOnlyAria") : isCompleted ? tr("tasks.markInProgress") : tr("tasks.markCompleted")}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleDone(t);
                        }}
                      >
                        {isCompleted ? <Check size={11} /> : null}
                        <span>{isCompleted ? "Done" : "Check"}</span>
                      </button>}
                    </div>
                  </div>
                  <h3 className="today-card-title"><button type="button" className="checklist-open-task" aria-label={tr("board.openDetails", { title })}
                    onClick={() => openTaskDetailSidebar(t)}>{title}</button></h3>
                  <div className="today-card-meta">
                    <span style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                      <Calendar size={11} /> {t.start} → {t.end}
                    </span>
                    {t.assignee && (
                      <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
                        <span className="task-person-avatar" style={{ borderColor: assigneeInfo.avatarColor }}>
                          {assigneeInfo.initials}
                        </span>
                        <span style={{ fontWeight: 600, color: "var(--jantt-text)" }}>{assigneeInfo.displayName}</span>
                        {assigneeInfo.role && (
                          <span style={{ color: "var(--jantt-text-muted)", fontSize: "11px" }}>({assigneeInfo.role})</span>
                        )}
                        {assigneeInfo.team && (
                          <span
                            style={{
                              fontSize: "9.5px",
                              fontWeight: 700,
                              background: tintColor(teamColor, 12),
                              color: "var(--jantt-text)",
                              padding: "2px 6px",
                              borderRadius: "100px",
                              border: `1px solid ${tintColor(teamColor, 25)}`
                            }}
                          >
                            {assigneeInfo.team.name}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {!isMobile && (isCompleted ? (
                    <div className="today-card-complete" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                      <Check size={11} />
                      <span>{tr("kanban.dimmedCompleted")}</span>
                    </div>
                  ) : (
                    <div className="today-card-progress">
                      <div className="today-prog-bar-wrap">
                        <div className="today-prog-bar-fill" style={{ width: `${progressPct}%`, background: catColor }} />
                      </div>
                      <span className="today-prog-pct">{progressPct}%</span>
                    </div>
                  ))}
                  {!isMobile && taskTags.length > 0 && (
                    <div className="task-tags-row">
                      {taskTags.slice(0, 4).map((tag) => (
                        <span key={tag} className="task-tag-pill">#{tag}</span>
                      ))}
                      {taskTags.length > 4 && (
                        <span className="task-tag-pill is-overflow">+{taskTags.length - 4}</span>
                      )}
                    </div>
                  )}
                  <div className={isMobile ? "task-card-mobile-actions" : "today-card-actions"} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    {isMobile && <button type="button" className={`tasks-card-check-btn ${isCompleted ? "is-checked" : ""}`} disabled={isViewer} aria-pressed={isCompleted} aria-label={isCompleted ? tr("tasks.markInProgress") : tr("tasks.markCompleted")} onClick={(e) => { e.stopPropagation(); handleToggleDone(t); }}>{isCompleted ? <Check size={11} /> : null}</button>}
                    <TaskStatusSelect
                      task={t}
                      value={getStatusValue(t, boardStatuses.registry)}
                      statuses={boardStatuses}
                      disabled={isViewer}
                      onStatusChange={(status) => handleStatusChange(t.id, status)}
                    />
                    {renderDeleteButton(t)}
                  </div>
                  </>}
                </div>
              );
            })}
            {moreRows}
          </div>
        );
      })()}
      {selection && !isViewer && <ChecklistActionDialog selection={selection} plan={parsedData} people={effectivePeople}
        onCommit={handleChartCommit} onDelete={deleteSelected} onClose={() => setSelection(null)} />}
    </div>
  );
};
