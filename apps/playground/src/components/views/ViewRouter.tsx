import React from "react";
import { PhoneTimeline as Jantt } from "./PhoneTimeline";
import type { RoomPresence } from "../../firebase/types";
import {
  buildAutoColorPlanContext,
  dayShadingEquals,
  getTodayISODate,
  SCALE_DAY_WIDTHS,
  shouldHideCounts,
  taskSortEquals,
  type JanttData
} from "@jantt/core";
import type { ActiveView, NotesNavigationIntent } from "../../types";
import type { ViewportWithAutoColor } from "../layout/ViewToolbar";
import { AutoColorLegendBar } from "../common/AutoColorLegendBar";
import type { useDateFilter } from "../../hooks/useDateFilter";
import type { WorksheetCategoryFilterControls } from "../../hooks/useWorksheetCategoryFilter";
import type { WorksheetAttributeFilterControls } from "../../hooks/useWorksheetAttributeFilter";
import type { WorksheetExclusionControls } from "../../hooks/useWorksheetExclusions";
import type { useTaskActions } from "../../hooks/useTaskActions";
import type { usePeopleTeams } from "../../hooks/usePeopleTeams";
import type { useTaskDetailSidebar } from "../../hooks/useTaskDetailSidebar";
import type { useEditorState } from "../../hooks/useEditorState";
import type { useAutoSave } from "../../hooks/useAutoSave";
import type { useProjectState } from "../../hooks/useProjectState";
import { ViewNavBar, ViewToolbar } from "../layout/ViewToolbar";
import { EmptyChartState } from "../common/EmptyChartState";
import { STORAGE_KEYS } from "../../constants";
import { storageService } from "../../services/storage";
import { triggerHaptic } from "../../services/platform";
import { TimelineHeading } from "./TimelineHeading";
import { I18nContext, useI18n } from "../../i18n/I18nProvider";


// Heavy, less-used views load on first use: the canvas renderer and the EVM / schedule-health
// dashboard stay out of the startup bundle. (They are deliberately not re-exported from the
// views barrel, which would pull them back into the main chunk.)
const KanbanView = React.lazy(() => import("./KanbanView").then((m) => ({ default: m.KanbanView })));
const TasksView = React.lazy(() => import("./TasksView").then((m) => ({ default: m.TasksView })));
const NotesView = React.lazy(() => import("./NotesView").then((m) => ({ default: m.NotesView })));
const CanvasView = React.lazy(() => import("./CanvasView").then((m) => ({ default: m.CanvasView })));
const BudgetKpiView = React.lazy(() => import("./BudgetKpiView").then((m) => ({ default: m.BudgetKpiView })));

const ViewLoadingFallback: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="today-empty-state" role="status" aria-live="polite">
      <p>{t("router.loading")}</p>
    </div>
  );
};

export interface ViewRouterProps {
  remotePresence?: RoomPresence[];
  registerNoteBack?: (close: (() => void) | null) => void;
  notesIntent?: NotesNavigationIntent | null;
  onConsumeNotesIntent?: () => void;
  onInspectTask?: (id: string | null) => void;
  onQuickTask?: (status: string) => void;
  activeView: ActiveView;
  setActiveView?: (view: ActiveView) => void;
  notesCount?: number;
  parsedData: JanttData | null;
  ganttDisplayData: JanttData | null;
  /**
   * Guarded plan commit (blocks viewers / pending-login editors and records an undo snapshot)
   * for the Gantt, which edits the filtered subset (`ganttDisplayData`) and has it merged back
   * into the full plan.
   */
  handleGanttCommit: (updated: JanttData) => void;
  /** Commits the currently active Gantt column sort order into `data.tasks`. */
  onApplyTaskSortOrder?: () => void;
  /**
   * The guarded, authoritative commit for views that always edit the full plan (Kanban, Tasks,
   * Notes). Unlike `handleGanttCommit`, it never merges the result back into a filtered subset,
   * so deletions made there are never undone by an active hide filter. Falls back to
   * `handleGanttCommit` when not provided.
   */
  commitPlan?: (updated: JanttData) => void;
  /** Opens the shell-hosted Monte Carlo dialog; without it the dashboard hosts its own. */
  onOpenMonteCarlo?: () => void;
  viewport: ViewportWithAutoColor;
  dateFilter: ReturnType<typeof useDateFilter>;
  categoryFilter?: WorksheetCategoryFilterControls;
  attributeFilter?: WorksheetAttributeFilterControls;
  exclusions?: WorksheetExclusionControls;
  criticalTaskIds?: ReadonlySet<string>;
  tasks: ReturnType<typeof useTaskActions>;
  people: ReturnType<typeof usePeopleTeams>;
  taskDetail: ReturnType<typeof useTaskDetailSidebar>;
  editor: ReturnType<typeof useEditorState>;
  autoSave: ReturnType<typeof useAutoSave>;
  project: ReturnType<typeof useProjectState>;
  isMobile?: boolean;
  isViewer?: boolean;
  /** Whether task counts are hidden (meta.hideCounts for a viewer); defaults to deciding from `isViewer`. */
  hideCounts?: boolean;
  onPromptFork?: () => void;
}

interface ViewErrorBoundaryProps {
  /** Changing the key (e.g. switching views) clears a previous failure. */
  resetKey: string;
  children: React.ReactNode;
}

/** Keeps one failing view (e.g. malformed shared data) from blanking the whole app. */
class ViewErrorBoundary extends React.Component<ViewErrorBoundaryProps, { error: Error | null }> {
  static contextType = I18nContext;
  declare context: React.ContextType<typeof I18nContext>;

  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[Jantt] View failed to render:", error, info.componentStack);
  }

  componentDidUpdate(prevProps: ViewErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="today-empty-state" role="alert">
        <h3>{this.context.t("router.errorTitle")}</h3>
        <p>
          {this.context.t("router.errorBody")}
          <button
            type="button"
            className="date-filter-reset-btn"
            style={{ marginTop: "12px", display: "inline-flex" }}
            onClick={() => this.setState({ error: null })}
          >
            {this.context.t("router.tryAgain")}
          </button>
        </p>
      </div>
    );
  }
}

export const ViewRouter: React.FC<ViewRouterProps> = ({
  activeView: requestedView,
  onQuickTask,
  registerNoteBack,
  notesIntent,
  onConsumeNotesIntent,
  remotePresence = [],
  onInspectTask,
  setActiveView,
  notesCount,
  parsedData,
  ganttDisplayData,
  handleGanttCommit,
  onApplyTaskSortOrder,
  commitPlan,
  onOpenMonteCarlo,
  viewport,
  dateFilter,
  categoryFilter,
  attributeFilter,
  exclusions,
  criticalTaskIds,
  tasks,
  people,
  taskDetail,
  editor,
  autoSave,
  project,
  isMobile,
  isViewer = false,
  hideCounts: hideCountsProp,
  onPromptFork
}) => {
  const { locale } = useI18n();
  const [jumpToTodayCount, setJumpToTodayCount] = React.useState(0);
  const [showMobileTaskList, setShowMobileTaskList] = React.useState(true);
  const handleToggleMobileTaskList = React.useCallback(() => {
    triggerHaptic("light");
    setShowMobileTaskList((prev) => !prev);
  }, []);
  const handleJumpToToday = React.useCallback(() => {
    setJumpToTodayCount((c) => c + 1);
  }, []);
  const [initialScroll] = React.useState(() =>
    storageService.getItem<{ scrollLeft: number; scrollTop: number }>(STORAGE_KEYS.GANTT_SCROLL));
  const ganttScrollRef = React.useRef(initialScroll);
  const handleSaveGanttScroll = React.useCallback((pos: { scrollLeft: number; scrollTop: number }) => {
    ganttScrollRef.current = pos;
    storageService.setItem(STORAGE_KEYS.GANTT_SCROLL, pos);
  }, []);

  const inspectingUsers = React.useMemo(() => remotePresence.flatMap(user =>
    user.inspectedTaskId ? [{ taskId: user.inspectedTaskId, name: user.displayName }] : []), [remotePresence]);

  // A plan with meta.hideCounts shows view-only viewers no task count: the summary view (task
  // totals, schedule-health card) is not offered to them, and a request for it opens the timeline.
  // The app decides (an owner or editor of an engine-owned room is view only yet keeps the counts).
  const hideCounts = hideCountsProp ?? shouldHideCounts(parsedData?.meta, isViewer);
  const activeView: ActiveView = hideCounts && requestedView === "summary" ? "gantt" : requestedView;
  React.useEffect(() => {
    if (activeView !== requestedView) setActiveView?.(activeView);
  }, [activeView, requestedView, setActiveView]);

  const [dismissedLegendStrategy, setDismissedLegendStrategy] = React.useState<string | null>(null);
  const autoColorStrategy = viewport.autoColor?.strategy || "off";
  React.useEffect(() => {
    setDismissedLegendStrategy(null);
  }, [autoColorStrategy, project.activeProjectId]);
  const autoColorCtx = React.useMemo(
    () => (parsedData ? buildAutoColorPlanContext(parsedData, viewport.autoColor) : null),
    [parsedData, viewport.autoColor]
  );
  const liveTaskCount = React.useMemo(
    () => (parsedData?.tasks || []).filter((t) => !t._deleted).length,
    [parsedData]
  );
  const availableCategoryKeys = React.useMemo(
    () => categoryFilter?.categoryOptions.map((c) => c.key) || [],
    [categoryFilter?.categoryOptions]
  );
  const isAllChartTasksHidden = Boolean(
    (activeView === "gantt" || activeView === "canvas") &&
    liveTaskCount > 0 &&
    ganttDisplayData &&
    ganttDisplayData.tasks.length === 0
  );

  if (!parsedData) {
    return <EmptyChartState />;
  }

  const commitFullPlan = commitPlan ?? handleGanttCommit;

  return (
    <>
      {!isMobile && setActiveView && (
        <ViewNavBar
          activeView={activeView}
          setActiveView={setActiveView}
          notesCount={notesCount}
          viewport={viewport}
          onJumpToToday={handleJumpToToday}
          hideSummaryView={hideCounts}
        />
      )}

      {isMobile && (activeView === "gantt" || activeView === "canvas") &&
        <TimelineHeading data={parsedData} onHealth={() => setActiveView?.("summary")} hideCounts={hideCounts} />}
      {activeView !== "notes" && (
        <ViewToolbar
          isMobile={Boolean(isMobile)}
          activeView={activeView}
          taskCount={liveTaskCount}
          onAddTask={!isViewer ? tasks.handleAddNewTask : undefined}
          dateFilter={dateFilter}
          people={people}
          categoryFilter={categoryFilter}
          attributeFilter={attributeFilter}
          exclusions={exclusions}
          tasks={parsedData.tasks}
          cpmOptions={{
            defaultGapDays: parsedData.meta?.defaultGapDays,
            targetDate: typeof parsedData.meta?.targetDate === "string" ? parsedData.meta.targetDate : undefined,
            calendar: parsedData.meta?.calendar,
            useWorkingDays: parsedData.meta?.useWorkingDays,
            calendars: parsedData.calendars,
            people: parsedData.people
          }}
          viewport={viewport}
          onApplyTaskSortOrder={onApplyTaskSortOrder}
          searchQuery={tasks.tasksSearchQuery}
          onSearchChange={tasks.setTasksSearchQuery}
          onOpenAutoSave={() => autoSave?.setShowAutoSaveModal?.(true)}
          onImportJson={() => project?.fileInputRef?.current?.click()}
          onExportJson={editor?.handleDownloadJson}
          onExportCsv={editor?.handleExportCsv}
          readOnly={isViewer}
          hideCounts={hideCounts}
          showScaleInline={Boolean(isMobile)}
          onJumpToToday={handleJumpToToday}
          showTaskSidebar={showMobileTaskList}
          onToggleTaskSidebar={isMobile ? handleToggleMobileTaskList : undefined}
          plan={parsedData}
          onCommitPlan={isViewer ? undefined : commitFullPlan}
        />
      )}
      {activeView !== "notes" && autoColorCtx && (
        <AutoColorLegendBar
          context={autoColorCtx}
          dismissed={dismissedLegendStrategy === autoColorCtx.config.strategy}
          onDismiss={() => setDismissedLegendStrategy(autoColorCtx.config.strategy)}
          onTurnOff={() => viewport.setAutoColorStrategy?.("off")}
          selectedCategories={categoryFilter?.selectedCategories}
          excludedCategories={exclusions?.exclusions.categories}
          availableCategoryKeys={availableCategoryKeys}
          uncategorizedCount={categoryFilter?.uncategorizedCount}
          onToggleCategory={categoryFilter?.toggleCategoryFilter}
          onToggleExcludedCategory={exclusions?.toggleExcludedCategory}
          onClearCategories={categoryFilter?.clearCategoryFilter}
          onClearExcludedCategories={
            exclusions ? () => exclusions.setExclusions((prev) => ({ ...prev, categories: [] })) : undefined
          }
          hideCounts={hideCounts}
        />
      )}

      <ViewErrorBoundary resetKey={activeView}>
        <React.Suspense fallback={<ViewLoadingFallback />}>
          {isAllChartTasksHidden ? (
            <div className="chart-empty-filter-overlay" role="status" aria-live="polite">
              <div className="today-empty-state">
                <h3>No matching tasks</h3>
                <p>
                  {hideCounts
                    ? "All tasks hidden by active filters or exclusions."
                    : dateFilter.excludedTasksCount > 0
                    ? `${dateFilter.excludedTasksCount} excluded • All ${liveTaskCount} task${liveTaskCount === 1 ? "" : "s"} filtered out of view.`
                    : `All ${liveTaskCount} task${liveTaskCount === 1 ? "" : "s"} hidden by active filters or exclusions.`}
                </p>
                <div className="chart-empty-filter-actions">
                  {activeView === "gantt" && viewport.showCriticalPath && viewport.hideNonCriticalTasks && (
                    <button
                      type="button"
                      className="date-filter-reset-btn"
                      onClick={() => viewport.setHideNonCriticalTasks?.(false)}
                    >
                      Show Non-Critical Tasks
                    </button>
                  )}
                  {exclusions?.isExclusionActive && (
                    <button
                      type="button"
                      className="date-filter-reset-btn"
                      onClick={() => exclusions.clearExclusions()}
                    >
                      Clear Exclusions
                    </button>
                  )}
                  <button
                    type="button"
                    className={`date-filter-reset-btn ${exclusions?.isExclusionActive ? "is-secondary" : ""}`}
                    onClick={() => {
                      dateFilter.setDateFilterMode("all");
                      dateFilter.setDateFilterRangeStart("");
                      dateFilter.setDateFilterRangeEnd("");
                      dateFilter.setDateFilterBehavior("dim");
                      dateFilter.setCompletedFilterMode?.("show");
                      if (people.selectedPersonFilter !== "all" && !people.selectedPersonFilter.startsWith("sort:")) {
                        people.setSelectedPersonFilter("all");
                      }
                      categoryFilter?.clearCategoryFilter();
                      attributeFilter?.clearAttributeFilter();
                      exclusions?.clearExclusions();
                      viewport.setHideNonCriticalTasks?.(false);
                      viewport.setShowCriticalPath?.(false);
                    }}
                  >
                    Reset All Filters
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {activeView === "gantt" && ganttDisplayData && (
                <Jantt
              showSplit={showMobileTaskList}
              onToggleSplit={isMobile ? handleToggleMobileTaskList : undefined}
              onPreviewOpen={taskDetail.openTaskDetailSidebar}
              onInspectTask={onInspectTask}
              inspectingUsers={inspectingUsers}
              data={ganttDisplayData}
              locale={locale}
              onCommit={handleGanttCommit}
              readOnly={isViewer}
              showToolbar={false}
              searchQuery={tasks.tasksSearchQuery}
              showDateFilterBadge={false}
              filterTasksByDate={false}
              disableDragOnTouch={Boolean(isMobile)}
              isMobile={isMobile}
              mobileDoubleTapToOpen={Boolean(isMobile)}
              hideLabelColumn={Boolean(isMobile && !showMobileTaskList)}
              selectedDate={dateFilter.dateFilterActiveDate}
              onDateClick={(clickedDate) => {
                if (clickedDate === getTodayISODate()) {
                  dateFilter.setDateFilterMode((prev) => (prev === "today" ? "all" : "today"));
                } else {
                  dateFilter.setDateFilterMode((prev) =>
                    prev === "date" && dateFilter.dateFilterValue === clickedDate ? "all" : "date"
                  );
                  dateFilter.setDateFilterValue(clickedDate);
                }
              }}
              onClearDateFilter={() => {
                dateFilter.setDateFilterMode("all");
              }}
              onDayWidthChange={(dw) => {
                viewport.setCurrentDayWidth(dw);
              }}
              onViewportChange={(vp) => {
                if (vp.scale && vp.scale !== viewport.currentScale) {
                  viewport.setCurrentScale(vp.scale);
                }
                const expectedDayWidth = viewport.currentDayWidth ?? SCALE_DAY_WIDTHS[viewport.currentScale];
                if (vp.dayWidth !== undefined && vp.dayWidth !== expectedDayWidth) {
                  viewport.setCurrentDayWidth(vp.dayWidth);
                }
                if (vp.linkRouting && vp.linkRouting !== viewport.linkRouting) {
                  viewport.setLinkRouting(vp.linkRouting);
                }
                if (vp.rowHeightMode !== undefined && vp.rowHeightMode !== viewport.rowHeightMode) {
                  viewport.setRowHeightMode(vp.rowHeightMode);
                }
                if (vp.rowHeightMode !== "fit" && vp.rowHeight !== undefined && vp.rowHeight !== viewport.rowHeight) {
                  viewport.setRowHeight(vp.rowHeight);
                }
                if (vp.showCriticalPath !== undefined && vp.showCriticalPath !== viewport.showCriticalPath) {
                  viewport.setShowCriticalPath(vp.showCriticalPath);
                }
                if (vp.showBaselines !== undefined && vp.showBaselines !== viewport.showBaselines) {
                  viewport.setShowBaselines(vp.showBaselines);
                }
                if (vp.autoCascade !== undefined && vp.autoCascade !== viewport.autoCascade) {
                  viewport.setAutoCascade(vp.autoCascade);
                }
                if (vp.dayShading !== undefined && !dayShadingEquals(vp.dayShading, viewport.dayShading)) {
                  viewport.setDayShading(vp.dayShading);
                }
                if ("taskSort" in vp && vp.taskSort !== undefined && !taskSortEquals(vp.taskSort, viewport.taskSort)) {
                  viewport.setTaskSort(vp.taskSort);
                  if (vp.taskSort && people.selectedPersonFilter === "sort:assignee") {
                    people.setSelectedPersonFilter("all");
                  }
                }
                if (vp.autoColor !== undefined) {
                  const cur = viewport.autoColor;
                  if (
                    !cur ||
                    cur.strategy !== vp.autoColor.strategy ||
                    cur.muteCompleted !== vp.autoColor.muteCompleted ||
                    cur.soonDays !== vp.autoColor.soonDays
                  ) {
                    viewport.setAutoColor?.(vp.autoColor);
                  }
                }
                // Only update host date filter when the engine's selectedDate actually diverged from
                // dateFilterActiveDate — prevents non-date viewport broadcasts (e.g. column sort)
                // from wiping out "This Week" or "Custom Date Range" filters.
                if (vp.selectedDate !== undefined && vp.selectedDate !== dateFilter.dateFilterActiveDate) {
                  if (vp.selectedDate === null) {
                    dateFilter.setDateFilterMode("all");
                  } else if (vp.selectedDate === getTodayISODate()) {
                    dateFilter.setDateFilterMode("today");
                  } else {
                    dateFilter.setDateFilterMode("date");
                    dateFilter.setDateFilterValue(vp.selectedDate);
                  }
                }
              }}
              viewport={{
                scale: viewport.currentScale,
                dayWidth: viewport.currentDayWidth,
                timeFormat: viewport.timeFormat,
                linkRouting: viewport.linkRouting,
                rowHeight: viewport.rowHeight,
                rowHeightMode: viewport.rowHeightMode,
                showCriticalPath: viewport.showCriticalPath,
                showBaselines: viewport.showBaselines,
                showWeekends: viewport.dayShading.enabled,
                dayShading: viewport.dayShading,
                taskSort: viewport.taskSort,
                autoCascade: viewport.autoCascade,
                autoColor: viewport.autoColor,
                selectedDate: dateFilter.dateFilterActiveDate,
                showDateFilterBadge: false,
                filterTasksByDate: false
              }}
              theme={viewport.activeTheme.vars}
              themeClassName={viewport.activeTheme.className}
              scrollToTodayTrigger={jumpToTodayCount}
              initialScroll={ganttScrollRef.current}
              onSaveScroll={handleSaveGanttScroll}
              onOpenAutoSave={() => autoSave.setShowAutoSaveModal(true)}
              onImportJson={() => project.fileInputRef.current?.click()}
              onExportJson={editor.handleDownloadJson}
              onExportCsv={editor.handleExportCsv}
            />
          )}

          {activeView === "canvas" && (
            <CanvasView
              parsedData={ganttDisplayData ?? parsedData}
              isMobile={isMobile}
              onInspectTask={onInspectTask}
              inspectingUsers={inspectingUsers}
              onTaskClick={taskDetail.openTaskDetailSidebar}
              activeTheme={viewport.activeTheme}
              timeFormat={viewport.timeFormat}
              autoColor={viewport.autoColor}
              dayShading={viewport.dayShading}
              taskSort={viewport.taskSort}
              dimmedTaskIds={dateFilter.dimmedTaskIds}
              isViewer={isViewer}
              hideCounts={hideCounts}
              onOpenScratchPlan={project.handleCreateLocalCopyFromData}
              scrollToTodayTrigger={jumpToTodayCount}
            />
          )}
            </>
          )}

          {activeView === "kanban" && (
            <KanbanView
              onQuickTask={onQuickTask}
              searchQuery={tasks.tasksSearchQuery}
              isMobile={Boolean(isMobile)}
              parsedData={parsedData}
              kanbanSortRules={tasks.kanbanSortRules}
              setKanbanSortRules={tasks.setKanbanSortRules}
              kanbanMultiSort={tasks.kanbanMultiSort}
              dateFilterMode={dateFilter.dateFilterMode}
              dateFilterBehavior={dateFilter.dateFilterBehavior}
              completedFilterMode={dateFilter.completedFilterMode}
              isTaskMatchingDateFilter={dateFilter.isTaskMatchingDateFilter}
              effectivePeople={people.effectivePeople}
              teams={people.teams}
              selectedPersonFilter={people.selectedPersonFilter}
              selectedCategoryFilter={categoryFilter?.selectedCategories}
              attributeFilter={attributeFilter?.attributeFilter}
              exclusions={exclusions?.exclusions}
              exclusionBehavior={exclusions?.exclusionBehavior}
              criticalTaskIds={criticalTaskIds}
              onClearAttributes={attributeFilter?.clearAttributeFilter}
              onClearExclusions={exclusions?.clearExclusions}
              onResetAllFilters={() => {
                dateFilter.setDateFilterMode("all");
                dateFilter.setDateFilterRangeStart("");
                dateFilter.setDateFilterRangeEnd("");
                dateFilter.setDateFilterBehavior("dim");
                dateFilter.setCompletedFilterMode?.("show");
                if (people.selectedPersonFilter !== "all" && !people.selectedPersonFilter.startsWith("sort:")) {
                  people.setSelectedPersonFilter("all");
                }
                categoryFilter?.clearCategoryFilter();
                attributeFilter?.clearAttributeFilter();
                exclusions?.clearExclusions();
                tasks.setTasksSearchQuery("");
              }}
              openTaskDetailSidebar={taskDetail.openTaskDetailSidebar}
              timeFormat={viewport.timeFormat}
              autoColor={viewport.autoColor}
              remotePresence={remotePresence}
              handleChartCommit={commitFullPlan}
              isViewer={isViewer}
              hideCounts={hideCounts}
              onPromptFork={onPromptFork}
            />
          )}

          {activeView === "tasks" && (
            <TasksView
              isMobile={Boolean(isMobile)}
              parsedData={parsedData}
              dateFilterMode={dateFilter.dateFilterMode}
              dateFilterBehavior={dateFilter.dateFilterBehavior}
              completedFilterMode={dateFilter.completedFilterMode}
              isTaskMatchingDateFilter={dateFilter.isTaskMatchingDateFilter}
              tasksSearchQuery={tasks.tasksSearchQuery}
              setTasksSearchQuery={tasks.setTasksSearchQuery}
              tasksViewMode={tasks.tasksViewMode}
              setTasksViewMode={tasks.setTasksViewMode}
              selectedPersonFilter={people.selectedPersonFilter}
              setSelectedPersonFilter={people.setSelectedPersonFilter}
              selectedCategoryFilter={categoryFilter?.selectedCategories}
              setSelectedCategoryFilter={categoryFilter?.setSelectedCategoryFilter}
              attributeFilter={attributeFilter?.attributeFilter}
              exclusions={exclusions?.exclusions}
              exclusionBehavior={exclusions?.exclusionBehavior}
              criticalTaskIds={criticalTaskIds}
              onClearAttributes={attributeFilter?.clearAttributeFilter}
              onClearExclusions={exclusions?.clearExclusions}
              teams={people.teams}
              effectivePeople={people.effectivePeople}
              handleAddNewTask={tasks.handleAddNewTask}
              setDateFilterMode={dateFilter.setDateFilterMode}
              setCompletedFilterMode={dateFilter.setCompletedFilterMode}
              openTaskDetailSidebar={taskDetail.openTaskDetailSidebar}
              timeFormat={viewport.timeFormat}
              autoColor={viewport.autoColor}
              taskSort={viewport.taskSort}
              remotePresence={remotePresence}
              handleChartCommit={commitFullPlan}
              isViewer={isViewer}
              hideCounts={hideCounts}
              onPromptFork={onPromptFork}
            />
          )}

          {activeView === "summary" && !hideCounts && (
            <BudgetKpiView
              onCommit={commitFullPlan} readOnly={isViewer} onPromptFork={onPromptFork}
              isMobile={Boolean(isMobile)}
              parsedData={parsedData}
              summaryKpiTasks={dateFilter.summaryKpiTasks}
              summarySortConfig={tasks.summarySortConfig}
              setSummarySortConfig={tasks.setSummarySortConfig}
              handleSummarySort={tasks.handleSummarySort}
              sortedSummaryTasks={tasks.sortedSummaryTasks}
              isTaskMatchingDateFilter={dateFilter.isTaskMatchingDateFilter}
              effectivePeople={people.effectivePeople}
              teams={people.teams}
              selectedPersonFilter={people.selectedPersonFilter}
              selectedCategoryFilter={categoryFilter?.selectedCategories}
              attributeFilter={attributeFilter?.attributeFilter}
              exclusions={exclusions?.exclusions}
              exclusionBehavior={exclusions?.exclusionBehavior}
              criticalTaskIds={criticalTaskIds}
              onClearAttributes={attributeFilter?.clearAttributeFilter}
              onClearExclusions={exclusions?.clearExclusions}
              dateFilterBehavior={dateFilter.dateFilterBehavior}
              completedFilterMode={dateFilter.completedFilterMode}
              onOpenMonteCarlo={onOpenMonteCarlo}
            />
          )}

          {activeView === "notes" && (
            <NotesView
              registerNoteBack={isMobile ? registerNoteBack : undefined}
              parsedData={parsedData}
              handleChartCommit={commitFullPlan}
              effectivePeople={people.effectivePeople}
              teams={people.teams}
              isViewer={isViewer}
              onPromptFork={onPromptFork}
              activeProjectId={project.activeProjectId}
              timeFormat={viewport.timeFormat}
              notesIntent={notesIntent}
              onConsumeNotesIntent={onConsumeNotesIntent}
            />
          )}
        </React.Suspense>
      </ViewErrorBoundary>
    </>
  );
};
