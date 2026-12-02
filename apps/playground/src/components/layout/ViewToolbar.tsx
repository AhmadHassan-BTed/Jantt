import { triggerHaptic } from "../../services/platform";
import { Modal } from "../modals/ModalHost";
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import {
  Plus,
  Calendar,
  Filter,
  X,
  Eye,
  EyeOff,
  Users,
  Tag,
  CheckCircle2,
  SlidersHorizontal,
  RotateCcw,
  ChevronDown,
  Zap,
  Search,
  Settings as SettingsIcon,
  FileJson,
  Upload,
  Download,
  Layers,
  Kanban,
  CheckSquare,
  Activity,
  StickyNote,
  Crosshair,
  PanelLeftOpen,
  PanelLeftClose,
  Check,
  ArrowUpDown
} from "lucide-react";
import {
  AUTO_COLOR_STRATEGIES,
  WEEKDAY_OPTIONS,
  areWeekendsSelected,
  describeDayShading,
  describeTaskSort,
  getTodayISODate,
  isAutoColorActive,
  normalizeAutoColorConfig,
  normalizeDayShadingConfig,
  toggleWeekdayInConfig,
  toggleWeekendsInConfig,
  calculateCriticalPath,
  dayWidthToSlider,
  sliderToDayWidth,
  formatZoomReadout,
  type AutoColorStrategy,
  type CriticalPathOptions,
  type TimeScale,
  DAY_WIDTH_MIN,
  DAY_WIDTH_MAX,
  MIN_ROW_HEIGHT,
  MAX_ROW_HEIGHT,
  type Task
} from "@jantt/core";
import type { ActiveView } from "../../types";
import type { useGanttViewport } from "../../hooks/useGanttViewport";
import type { WorksheetAutoColorControls } from "../../hooks/useWorksheetAutoColor";
import type { useDateFilter } from "../../hooks/useDateFilter";
import type { usePeopleTeams } from "../../hooks/usePeopleTeams";
import type { WorksheetCategoryFilterControls } from "../../hooks/useWorksheetCategoryFilter";
import { UNCATEGORIZED_CATEGORY_FILTER } from "../../utils";

export type ViewportWithAutoColor = ReturnType<typeof useGanttViewport> & Partial<WorksheetAutoColorControls>;

export interface ViewNavBarProps {
  activeView: ActiveView;
  setActiveView: (view: ActiveView) => void;
  notesCount?: number;
  viewport?: ViewportWithAutoColor;
  onJumpToToday?: () => void;
}

/**
 * Tier 2 View Bar: switches the active visualization lens (Gantt, Canvas, Kanban, Tasks,
 * Health & PM, Notes) and hosts view-level scale controls for the timeline.
 * Reflects the control hierarchy: Global / Project (Navbar) -> View (ViewNavBar) -> Task / Data (ViewToolbar).
 */
export const ViewNavBar: React.FC<ViewNavBarProps> = ({
  activeView,
  setActiveView,
  notesCount,
  viewport,
  onJumpToToday
}) => {
  const viewTabs: Array<{ id: ActiveView; label: string; title: string; icon: React.ReactNode; badge?: number }> = [
    { id: "gantt", label: "Gantt", title: "Gantt timeline schedule (1)", icon: <Layers size={14} style={{ color: "#38BDF8" }} /> },
    { id: "canvas", label: "Canvas", title: "High-performance canvas engine for very large plans (2)", icon: <Zap size={14} style={{ color: "#A855F7" }} /> },
    { id: "kanban", label: "Kanban", title: "Kanban task board (3)", icon: <Kanban size={14} style={{ color: "#F59E0B" }} /> },
    { id: "tasks", label: "Tasks", title: "Task checklist and grid (4)", icon: <CheckSquare size={14} style={{ color: "#10B981" }} /> },
    { id: "summary", label: "Health & PM", title: "Project health, schedule buffers, EVM and budget (5)", icon: <Activity size={14} style={{ color: "#F43F5E" }} /> },
    {
      id: "notes",
      label: "Notes",
      title: "Shared project notes, specs and documentation (6)",
      icon: <StickyNote size={14} style={{ color: "#06B6D4" }} />,
      badge: typeof notesCount === "number" && notesCount > 0 ? notesCount : undefined
    }
  ];

  return (
    <div className="view-nav-bar">
      <nav className="view-nav-tabs" aria-label="Views">
        <div className="jantt-scale-group">
          {viewTabs.map((tab) => {
            const isActive = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`jantt-scale-btn ${isActive ? "is-active" : ""}`}
                onClick={() => setActiveView(tab.id)}
                title={tab.title}
                aria-label={tab.badge ? `${tab.label} (${tab.badge})` : tab.label}
                aria-pressed={isActive}
              >
                {tab.icon}
                <span className="nav-tab-label">{tab.label}</span>
                {tab.badge !== undefined && <span className="nav-tab-badge">{tab.badge}</span>}
              </button>
            );
          })}
        </div>
      </nav>

      {(activeView === "gantt" || activeView === "canvas") && viewport && (
        <div className="view-nav-scale">
          {onJumpToToday && (
            <button
              type="button"
              className="toolbar-today-jump-btn"
              onClick={onJumpToToday}
              title="Scroll timeline directly to the Today line"
            >
              <Crosshair size={12} style={{ color: "#EF4444" }} />
              <span>Today</span>
            </button>
          )}
          {activeView === "gantt" && (
            <div className="toolbar-scale-group" role="group" aria-label="Timeline scale presets">
              {(["minute", "hour", "day", "week", "month", "quarter", "year"] as TimeScale[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`toolbar-scale-btn ${viewport.currentScale === s ? "is-active" : ""}`}
                  aria-pressed={viewport.currentScale === s}
                  onClick={() => {
                    viewport.setCurrentDayWidth(undefined);
                    viewport.setCurrentScale(s);
                  }}
                  title={`Switch timeline to ${s} scale view`}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export interface ViewToolbarProps {
  isMobile?: boolean;
  activeView: ActiveView;
  taskCount: number;
  onAddTask?: () => void;
  dateFilter: ReturnType<typeof useDateFilter>;
  people: ReturnType<typeof usePeopleTeams>;
  categoryFilter?: WorksheetCategoryFilterControls;
  tasks?: Task[];
  cpmOptions?: CriticalPathOptions;
  viewport?: ViewportWithAutoColor;
  onApplyTaskSortOrder?: () => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onOpenAutoSave?: () => void;
  onImportJson?: () => void;
  onExportJson?: () => void;
  onExportCsv?: () => void;
  readOnly?: boolean;
  /** Shows the timeline scale control inline in this bar (used on mobile where ViewNavBar is hidden). */
  showScaleInline?: boolean;
  onJumpToToday?: () => void;
  /** Mobile Gantt Task & Category sidebar visibility state (collapsed by default on mobile). */
  showTaskSidebar?: boolean;
  onToggleTaskSidebar?: () => void;
}

function Segment({ active, danger, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  active: boolean;
  danger?: boolean;
}) {
  return <button {...props} type="button" aria-pressed={active}
    className={`toolbar-segmented-btn${active ? " is-active" : ""}${active && danger ? " is-danger" : ""}`} />;
}

function ToolbarPanel({ mobile, title, onClose, children }: {
  mobile: boolean; title: string; onClose: () => void; children: React.ReactNode;
}) {
  return mobile ? <Modal ariaLabel={title} onClose={onClose}><div className="toolbar-sheet-content">{children}</div></Modal> : <>{children}</>;
}

export const ViewToolbar: React.FC<ViewToolbarProps> = ({
  isMobile = false,
  activeView,
  taskCount,
  onAddTask,
  dateFilter,
  people,
  categoryFilter,
  tasks = [],
  cpmOptions,
  viewport,
  onApplyTaskSortOrder,
  searchQuery = "",
  onSearchChange,
  onOpenAutoSave,
  onImportJson,
  onExportJson,
  onExportCsv,
  readOnly = false,
  showScaleInline = false,
  onJumpToToday,
  showTaskSidebar = false,
  onToggleTaskSidebar
}) => {
  const [isCategoryPopoverOpen, setIsCategoryPopoverOpen] = useState(false);
  const [isFilterPopoverOpen, setIsFilterPopoverOpen] = useState(false);
  const [isSettingsPopoverOpen, setIsSettingsPopoverOpen] = useState(false);

  const categoryPopoverRef = useRef<HTMLDivElement>(null);
  const categoryTriggerRef = useRef<HTMLButtonElement>(null);

  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);

  const settingsPopoverRef = useRef<HTMLDivElement>(null);
  const settingsTriggerRef = useRef<HTMLButtonElement>(null);

  // Keep desktop Category, Filter & Settings popovers strictly inside the viewport height.
  useLayoutEffect(() => {
    if (isMobile) return;
    const activePairs: Array<[boolean, React.RefObject<HTMLDivElement>, React.RefObject<HTMLButtonElement>]> = [
      [isCategoryPopoverOpen, categoryPopoverRef, categoryTriggerRef],
      [isFilterPopoverOpen, filterPopoverRef, filterTriggerRef],
      [isSettingsPopoverOpen, settingsPopoverRef, settingsTriggerRef]
    ];
    if (!activePairs.some(([open]) => open)) return;

    const updateMaxHeights = () => {
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      for (const [open, popRef, trigRef] of activePairs) {
        if (!open || !popRef.current) continue;
        const triggerBottom = trigRef.current?.getBoundingClientRect().bottom ?? popRef.current.getBoundingClientRect().top;
        const available = Math.max(220, Math.floor(vh - triggerBottom - 18));
        popRef.current.style.setProperty("--toolbar-popover-max-h", `${available}px`);
      }
    };

    updateMaxHeights();
    window.addEventListener("resize", updateMaxHeights);
    return () => {
      window.removeEventListener("resize", updateMaxHeights);
    };
  }, [isCategoryPopoverOpen, isFilterPopoverOpen, isSettingsPopoverOpen, isMobile]);

  // Close category popover on outside click or Escape
  useEffect(() => {
    if (!isCategoryPopoverOpen || isMobile) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        categoryPopoverRef.current &&
        !categoryPopoverRef.current.contains(e.target as Node) &&
        categoryTriggerRef.current &&
        !categoryTriggerRef.current.contains(e.target as Node)
      ) {
        setIsCategoryPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsCategoryPopoverOpen(false);
        categoryTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isCategoryPopoverOpen, isMobile]);

  // Close filter popover on outside click or Escape
  useEffect(() => {
    if (!isFilterPopoverOpen || isMobile) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        filterPopoverRef.current &&
        !filterPopoverRef.current.contains(e.target as Node) &&
        filterTriggerRef.current &&
        !filterTriggerRef.current.contains(e.target as Node)
      ) {
        setIsFilterPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsFilterPopoverOpen(false);
        filterTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isFilterPopoverOpen, isMobile]);

  // Close settings popover on outside click or Escape
  useEffect(() => {
    if (!isSettingsPopoverOpen || isMobile) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        settingsPopoverRef.current &&
        !settingsPopoverRef.current.contains(e.target as Node) &&
        settingsTriggerRef.current &&
        !settingsTriggerRef.current.contains(e.target as Node)
      ) {
        setIsSettingsPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsSettingsPopoverOpen(false);
        settingsTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSettingsPopoverOpen, isMobile]);

  // Assignee task counts
  const assigneeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tasks) {
      if (t._deleted || !t.assignee) continue;
      counts.set(t.assignee, (counts.get(t.assignee) || 0) + 1);
    }
    return counts;
  }, [tasks]);

  // Critical path task count for Gantt view (honors plan gap, deadline, and working calendars)
  const criticalCount = useMemo(() => {
    if (activeView !== "gantt" || tasks.length === 0) return 0;
    try {
      return calculateCriticalPath(tasks, cpmOptions).criticalTaskIds.size;
    } catch {
      return 0;
    }
  }, [
    activeView,
    tasks,
    cpmOptions?.defaultGapDays,
    cpmOptions?.targetDate,
    cpmOptions?.calendar,
    cpmOptions?.useWorkingDays,
    cpmOptions?.calendars,
    cpmOptions?.people
  ]);

  // Live non-deleted task count (falls back to taskCount prop when tasks list isn't passed)
  const liveTaskCount = useMemo(
    () => (tasks.length > 0 ? tasks.filter((t) => !t._deleted).length : taskCount),
    [tasks, taskCount]
  );

  // Active filter state calculations
  const isDateActive = dateFilter.dateFilterMode !== "all";
  const isPersonActive = Boolean(people.selectedPersonFilter && people.selectedPersonFilter !== "all");
  const isCategoryActive = Boolean(categoryFilter?.isCategoryFiltering);
  const isCompletedActive = Boolean(dateFilter.completedFilterMode && dateFilter.completedFilterMode !== "show");
  const isBehaviorActive = dateFilter.dateFilterBehavior === "hide";
  const isCriticalPathActive = Boolean(activeView === "gantt" && viewport?.showCriticalPath);
  const activeTaskSortLabel =
    (activeView === "gantt" || activeView === "canvas" || activeView === "tasks") && viewport?.taskSort
      ? describeTaskSort(viewport.taskSort)
      : null;

  const totalActiveFiltersCount =
    (isDateActive ? 1 : 0) +
    (isPersonActive ? 1 : 0) +
    (isCategoryActive ? 1 : 0) +
    (isCompletedActive ? 1 : 0) +
    (isBehaviorActive ? 1 : 0) +
    (isCriticalPathActive ? 1 : 0);

  const hasAnyActiveFilter = totalActiveFiltersCount > 0;
  const hasAnyActiveChip = hasAnyActiveFilter || Boolean(activeTaskSortLabel);

  const clearAllFilters = () => {
    dateFilter.setDateFilterMode("all");
    dateFilter.setDateFilterRangeStart("");
    dateFilter.setDateFilterRangeEnd("");
    dateFilter.setCompletedFilterMode?.("show");
    dateFilter.setDateFilterBehavior("dim");
    if (people.selectedPersonFilter !== "all") {
      people.setSelectedPersonFilter?.("all");
    }
    if (categoryFilter && categoryFilter.isCategoryFiltering) {
      categoryFilter.clearCategoryFilter();
    }
    if (viewport?.showCriticalPath) {
      viewport.setShowCriticalPath(false);
    }
  };

  // Human-readable person filter label
  const personFilterLabel = useMemo(() => {
    if (!people.selectedPersonFilter || people.selectedPersonFilter === "all") return null;
    if (people.selectedPersonFilter === "sort:assignee") return "Sorted: Assignee (A-Z)";
    if (people.selectedPersonFilter.startsWith("team:")) {
      const teamId = people.selectedPersonFilter.slice(5);
      const team = people.teams?.find((t) => t.id === teamId);
      return team ? `Team: ${team.name}` : `Team (${teamId})`;
    }
    const person = people.effectivePeople?.find((p) => p.id === people.selectedPersonFilter);
    return person ? `Person: ${person.name}` : `Person: ${people.selectedPersonFilter}`;
  }, [people.selectedPersonFilter, people.teams, people.effectivePeople]);

  const activeFilterChips = (
    <>
      {isDateActive && (
        <div className="toolbar-filter-chip" title="Active date filter - click to clear">
          <Calendar size={10} style={{ color: "#38BDF8" }} />
          <span>
            {(() => {
              const scope =
                dateFilter.dateFilterMode === "today"
                  ? `Today (${getTodayISODate()})`
                  : dateFilter.dateFilterMode === "week"
                  ? "This Week"
                  : dateFilter.dateFilterMode === "date"
                  ? dateFilter.dateFilterValue || "Selected Date"
                  : dateFilter.dateFilterMode === "range"
                  ? `${dateFilter.dateFilterRangeStart || "Start"} → ${dateFilter.dateFilterRangeEnd || "End"}`
                  : "Date";
              return typeof dateFilter.matchingTasksCount === "number"
                ? `${scope} (${dateFilter.matchingTasksCount} of ${liveTaskCount})`
                : scope;
            })()}
          </span>
          <button
            type="button"
            onClick={() => {
              dateFilter.setDateFilterMode("all");
              dateFilter.setDateFilterRangeStart("");
              dateFilter.setDateFilterRangeEnd("");
            }}
            aria-label="Clear date filter"
          >
            <X size={10} />
          </button>
        </div>
      )}

      {isCriticalPathActive && (
        <div className="toolbar-filter-chip is-amber" title="Critical path highlighting is active - click to toggle off">
          <Zap size={10} style={{ color: "#D97706" }} />
          <span>Critical Path ({criticalCount})</span>
          <button
            type="button"
            onClick={() => viewport?.setShowCriticalPath(false)}
            aria-label="Disable critical path"
          >
            <X size={10} />
          </button>
        </div>
      )}

      {personFilterLabel && (
        <div className="toolbar-filter-chip" title="Active assignee or team filter - click to clear">
          <Users size={10} style={{ color: "#38BDF8" }} />
          <span>{personFilterLabel}</span>
          <button
            type="button"
            onClick={() => people.setSelectedPersonFilter?.("all")}
            aria-label="Remove person filter"
          >
            <X size={10} />
          </button>
        </div>
      )}

      {categoryFilter && categoryFilter.activeCategoriesMeta.length > 0 && categoryFilter.activeCategoriesMeta.map((meta) => (
        <div key={meta.key} className="toolbar-filter-chip" title={`Active worksheet category filter (${meta.label}) - click to clear`}>
          <Tag size={10} style={{ color: meta.color }} />
          <span>Category: {meta.label}</span>
          <button
            type="button"
            onClick={() => categoryFilter.toggleCategoryFilter(meta.key)}
            aria-label={
              categoryFilter.activeCategoriesMeta.length === 1
                ? "Remove category filter"
                : `Remove category filter: ${meta.label}`
            }
          >
            <X size={10} />
          </button>
        </div>
      ))}

      {activeTaskSortLabel && viewport && (
        <div className="toolbar-filter-chip is-sort" title="Active row sort — save into plan or clear to return to plan order">
          <ArrowUpDown size={10} style={{ color: "var(--jantt-accent)" }} />
          <span>Sorted: {activeTaskSortLabel}</span>
          {!readOnly && onApplyTaskSortOrder && (
            <button
              type="button"
              className="toolbar-filter-chip-action"
              onClick={onApplyTaskSortOrder}
              title="Permanently save this sorted row order into the plan"
            >
              Apply order
            </button>
          )}
          <button
            type="button"
            onClick={() => viewport.setTaskSort(null)}
            aria-label="Clear row sort"
          >
            <X size={10} />
          </button>
        </div>
      )}

      {isCompletedActive && (
        <div className="toolbar-filter-chip" title="Completed tasks display mode - click to reset">
          <CheckCircle2 size={10} style={{ color: dateFilter.completedFilterMode === "filter" ? "#EF4444" : "#F59E0B" }} />
          <span>Completed: {dateFilter.completedFilterMode === "filter" ? "Hidden" : "Dimmed"}</span>
          <button
            type="button"
            onClick={() => dateFilter.setCompletedFilterMode?.("show")}
            aria-label="Reset completed tasks filter"
          >
            <X size={10} />
          </button>
        </div>
      )}

      {isBehaviorActive && (
        <div className="toolbar-filter-chip" title="Non-matching tasks display mode - click to reset">
          <EyeOff size={10} style={{ color: "#818CF8" }} />
          <span>Non-matching: Hidden</span>
          <button
            type="button"
            onClick={() => dateFilter.setDateFilterBehavior("dim")}
            aria-label="Reset non-matching filter"
          >
            <X size={10} />
          </button>
        </div>
      )}

      {hasAnyActiveFilter && (
        <button
          type="button"
          className="toolbar-clear-all-btn"
          onClick={clearAllFilters}
          title="Clear all active filters"
        >
          <RotateCcw size={11} />
          <span>Clear all</span>
        </button>
      )}
    </>
  );

  return (
    <div className={isMobile ? "view-toolbar is-mobile-toolbar" : "view-toolbar"}>
      {isMobile && (
        <>
          <div className="mobile-toolbar-row">
            {(activeView === "gantt" || activeView === "canvas") && (
              <>
                {activeView === "gantt" && onToggleTaskSidebar && (
                  <button
                    type="button"
                    className={`mobile-toolbar-icon-btn mobile-toolbar-layout-toggle ${showTaskSidebar ? "is-active" : ""}`}
                    onClick={onToggleTaskSidebar}
                    aria-label={showTaskSidebar ? "Split view active: click for timeline only" : "Timeline only: click for split view"}
                    aria-pressed={showTaskSidebar}
                    title={showTaskSidebar ? "Split view active: click for timeline only" : "Timeline only: click for split view"}
                  >
                    {showTaskSidebar ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
                  </button>
                )}
                {onJumpToToday && (
                  <button
                    type="button"
                    className="toolbar-today-jump-btn mobile-toolbar-today-btn"
                    onClick={onJumpToToday}
                    title="Jump to today"
                    aria-label="Jump to today"
                  >
                    <Crosshair size={16} style={{ color: "#EF4444" }} aria-hidden="true" />
                    <span className="mobile-today-label">Today</span>
                  </button>
                )}
                {activeView === "gantt" && viewport && (
                  <select className="mobile-scale-picker" aria-label="Timeline scale" value={viewport.currentScale}
                    onChange={event => {
                      viewport.setCurrentDayWidth(undefined);
                      viewport.setCurrentScale(event.target.value as TimeScale);
                    }}>
                    {(["minute", "hour", "day", "week", "month", "quarter", "year"] as const).map(scale =>
                      <option key={scale} value={scale}>{scale[0].toUpperCase() + scale.slice(1)}</option>)}
                  </select>
                )}
                <div className="mobile-toolbar-actions">
                  <button
                    ref={filterTriggerRef}
                    type="button"
                    className={`mobile-toolbar-icon-btn ${totalActiveFiltersCount ? "is-active" : ""}`}
                    onClick={() => setIsFilterPopoverOpen((open) => !open)}
                    aria-label="Filters"
                    aria-expanded={isFilterPopoverOpen}
                    aria-haspopup="dialog"
                  >
                    <Filter size={16} /><span className="phone-toolbar-label">Filter</span>
                    {totalActiveFiltersCount > 0 && <span className="mobile-toolbar-badge">{totalActiveFiltersCount}</span>}
                  </button>
                  {viewport && (
                    <button
                      ref={settingsTriggerRef}
                      type="button"
                      className={`mobile-toolbar-icon-btn ${isSettingsPopoverOpen ? "is-active" : ""}`}
                      onClick={() => setIsSettingsPopoverOpen((open) => !open)}
                      aria-label="Chart settings"
                      aria-expanded={isSettingsPopoverOpen}
                      aria-haspopup="dialog"
                    >
                      <SettingsIcon size={16} /><span className="phone-toolbar-label">Settings</span>
                    </button>
                  )}
                </div>
              </>
            )}

            {(activeView === "kanban" || activeView === "tasks") && (
              <>
                {onSearchChange && (
                  <div className="toolbar-search-box mobile-toolbar-search-wrap">
                    <Search size={12} className="toolbar-search-icon" />
                    <input
                      type="text"
                      className="toolbar-search-input"
                      placeholder="Search tasks..."
                      aria-label="Search tasks"
                      value={searchQuery}
                      onChange={(e) => onSearchChange(e.target.value)}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="toolbar-search-clear"
                        onClick={() => onSearchChange("")}
                        title="Clear search"
                        aria-label="Clear search"
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                )}
                <button
                  ref={filterTriggerRef}
                  type="button"
                  className={`mobile-toolbar-icon-btn ${totalActiveFiltersCount ? "is-active" : ""}`}
                  onClick={() => setIsFilterPopoverOpen((open) => !open)}
                  aria-label="Filters"
                  aria-expanded={isFilterPopoverOpen}
                  aria-haspopup="dialog"
                >
                  <Filter size={15} />
                  {totalActiveFiltersCount > 0 && <span className="mobile-toolbar-badge">{totalActiveFiltersCount}</span>}
                </button>
              </>
            )}

            {activeView === "summary" && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: "8px" }}>
                <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--jantt-text-muted)" }}>
                  Project Health ({liveTaskCount} tasks)
                </span>
                <button
                  ref={filterTriggerRef}
                  type="button"
                  className={`toolbar-btn ${totalActiveFiltersCount > 0 ? "is-active" : ""}`}
                  onClick={() => setIsFilterPopoverOpen((open) => !open)}
                  aria-label="Filters"
                  aria-expanded={isFilterPopoverOpen}
                  aria-haspopup="dialog"
                >
                  <Filter size={12} />
                  <span>Filters</span>
                  {totalActiveFiltersCount > 0 && <span className="toolbar-badge-count">{totalActiveFiltersCount}</span>}
                </button>
              </div>
            )}
          </div>

          {hasAnyActiveChip && <div className="mobile-toolbar-chips-row">{activeFilterChips}</div>}
        </>
      )}

      {/* ZONE 1: LEFT (Desktop Create, Search & Conditional Dynamic Filter Chips) */}
      {!isMobile && (
      <div className="view-toolbar-left">
        {/* Primary Add Task Button */}
        {onAddTask && !readOnly && (
          <button
            type="button"
            className="toolbar-add-task-btn"
            onClick={onAddTask}
            title="Add a new task (A)"
          >
            <Plus size={13} strokeWidth={2.5} />
            <span>Add Task</span>
          </button>
        )}

        {/* Unified Search Input Box */}
        {onSearchChange && (
          <div className="toolbar-search-box">
            <Search size={12} className="toolbar-search-icon" />
            <input
              type="text"
              className="toolbar-search-input"
              placeholder={`Search ${liveTaskCount} tasks...`}
              aria-label="Search tasks in current view"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="toolbar-search-clear"
                onClick={() => onSearchChange("")}
                title="Clear search"
                aria-label="Clear search"
              >
                <X size={10} />
              </button>
            )}
          </div>
        )}

        {activeFilterChips}
      </div>
      )}

      {/* ZONE 2: CENTER (Inline scale fallback when non-mobile compact) */}
      {!isMobile && showScaleInline && (activeView === "gantt" || activeView === "canvas") && viewport && (
        <div className="view-toolbar-center">
          {onJumpToToday && (
            <button
              type="button"
              className="toolbar-today-jump-btn"
              onClick={onJumpToToday}
              title="Scroll timeline directly to the Today line"
            >
              <Crosshair size={12} style={{ color: "#EF4444" }} />
              <span>Today</span>
            </button>
          )}
          {activeView === "gantt" && (
            <div className="toolbar-scale-group" role="group" aria-label="Timeline scale presets">
              {(["minute", "hour", "day", "week", "month", "quarter", "year"] as TimeScale[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`toolbar-scale-btn ${viewport.currentScale === s ? "is-active" : ""}`}
                  aria-pressed={viewport.currentScale === s}
                  onClick={() => {
                    viewport.setCurrentDayWidth(undefined);
                    viewport.setCurrentScale(s);
                  }}
                  title={`Switch timeline to ${s} scale view`}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────────
          ZONE 3: RIGHT (Quick Category Filter, Grouped Filters & Viewport Settings)
          ───────────────────────────────────────────────────────────────────────────── */}
      <div className="view-toolbar-right">
        <div className="toolbar-action-cluster">
        {/* Quick Multi-Select Category Filter Popover (desktop) */}
        {!isMobile && categoryFilter && (categoryFilter.categoryOptions.length > 0 || categoryFilter.uncategorizedCount > 0) && (
          <div className="toolbar-popover-container">
            <button
              ref={categoryTriggerRef}
              type="button"
              className={`toolbar-btn toolbar-category-btn ${isCategoryActive ? "is-active" : ""}`}
              onClick={() => {
                setIsFilterPopoverOpen(false);
                setIsSettingsPopoverOpen(false);
                setIsCategoryPopoverOpen((prev) => !prev);
              }}
              aria-label="Filter by category"
              aria-expanded={isCategoryPopoverOpen}
              aria-haspopup="dialog"
              title="Filter tasks by one or more categories"
            >
              {categoryFilter.activeCategoriesMeta.length === 1 ? (
                <>
                  <span
                    className="toolbar-cat-dot"
                    style={{ background: categoryFilter.activeCategoriesMeta[0].color }}
                    aria-hidden="true"
                  />
                  <span className="toolbar-cat-btn-label">{categoryFilter.activeCategoriesMeta[0].label}</span>
                </>
              ) : (
                <>
                  <Tag size={12} />
                  <span>Category</span>
                  {categoryFilter.selectedCategories.length > 1 && (
                    <span className="toolbar-badge-count">{categoryFilter.selectedCategories.length}</span>
                  )}
                </>
              )}
              <ChevronDown size={11} className={`toolbar-chevron ${isCategoryPopoverOpen ? "is-open" : ""}`} />
            </button>

            {isCategoryPopoverOpen && (
              <div
                ref={categoryPopoverRef}
                className="toolbar-popover-card toolbar-category-popover"
                role="dialog"
                aria-label="Category Filter"
              >
                <div className="toolbar-popover-header">
                  <div className="toolbar-popover-title">
                    <Tag size={13} style={{ color: categoryFilter.activeCategoryMeta?.color || "#A855F7" }} />
                    <span>Filter by Category</span>
                  </div>
                  <div className="toolbar-popover-header-actions">
                    {isCategoryActive && (
                      <button
                        type="button"
                        className="toolbar-popover-clear-btn"
                        onClick={categoryFilter.clearCategoryFilter}
                        title="Show all categories"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      className="toolbar-popover-close"
                      onClick={() => setIsCategoryPopoverOpen(false)}
                      aria-label="Close category filter"
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>

                <div className="toolbar-popover-body">
                  <div className="toolbar-category-list" role="group" aria-label="Worksheet categories">
                    <button
                      type="button"
                      className={`toolbar-category-row${!isCategoryActive ? " is-selected" : ""}`}
                      aria-pressed={!isCategoryActive}
                      onClick={categoryFilter.clearCategoryFilter}
                    >
                      <span className="toolbar-category-row-main">
                        <span className="toolbar-cat-dot is-all" aria-hidden="true" />
                        <span className="toolbar-category-row-label">All Categories</span>
                      </span>
                      <span className="toolbar-category-row-right">
                        <span className="toolbar-category-row-count">{liveTaskCount}</span>
                        <span className="toolbar-category-check" aria-hidden="true">
                          {!isCategoryActive && <Check size={12} strokeWidth={2.5} />}
                        </span>
                      </span>
                    </button>

                    {categoryFilter.categoryOptions.map((cat) => {
                      const active = categoryFilter.selectedCategories.includes(cat.key);
                      return (
                        <button
                          key={cat.key}
                          type="button"
                          className={`toolbar-category-row${active ? " is-selected" : ""}`}
                          aria-pressed={active}
                          onClick={() => categoryFilter.toggleCategoryFilter(cat.key)}
                        >
                          <span className="toolbar-category-row-main">
                            <span className="toolbar-cat-dot" style={{ background: cat.color }} aria-hidden="true" />
                            <span className="toolbar-category-row-label">{cat.label}</span>
                          </span>
                          <span className="toolbar-category-row-right">
                            <span className="toolbar-category-row-count">{cat.count}</span>
                            <span className="toolbar-category-check" aria-hidden="true">
                              {active && <Check size={12} strokeWidth={2.5} />}
                            </span>
                          </span>
                        </button>
                      );
                    })}

                    {categoryFilter.uncategorizedCount > 0 && (
                      <button
                        type="button"
                        className={`toolbar-category-row${categoryFilter.selectedCategories.includes(UNCATEGORIZED_CATEGORY_FILTER) ? " is-selected" : ""}`}
                        aria-pressed={categoryFilter.selectedCategories.includes(UNCATEGORIZED_CATEGORY_FILTER)}
                        onClick={() => categoryFilter.toggleCategoryFilter(UNCATEGORIZED_CATEGORY_FILTER)}
                      >
                        <span className="toolbar-category-row-main">
                          <span className="toolbar-cat-dot" style={{ background: "#64748B" }} aria-hidden="true" />
                          <span className="toolbar-category-row-label">Uncategorized</span>
                        </span>
                        <span className="toolbar-category-row-right">
                          <span className="toolbar-category-row-count">{categoryFilter.uncategorizedCount}</span>
                          <span className="toolbar-category-check" aria-hidden="true">
                            {categoryFilter.selectedCategories.includes(UNCATEGORIZED_CATEGORY_FILTER) && (
                              <Check size={12} strokeWidth={2.5} />
                            )}
                          </span>
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="toolbar-popover-divider" />

                  <div className="toolbar-popover-section">
                    <div className="toolbar-popover-label">
                      <EyeOff size={12} style={{ color: "#818CF8" }} />
                      <span>Non-Matching Tasks</span>
                    </div>
                    <div className="toolbar-segmented-control" role="group" aria-label="Category non-matching mode">
                      <Segment
                        active={dateFilter.dateFilterBehavior === "dim"}
                        onClick={() => dateFilter.setDateFilterBehavior("dim")}
                        title="Dim other categories in context"
                      >
                        <EyeOff size={11} style={{ color: "#F59E0B" }} />
                        <span>Dim</span>
                      </Segment>
                      <Segment
                        active={dateFilter.dateFilterBehavior === "hide"}
                        onClick={() => dateFilter.setDateFilterBehavior("hide")}
                        title="Hide non-matching categories completely"
                      >
                        <Filter size={11} style={{ color: "#818CF8" }} />
                        <span>Hide</span>
                      </Segment>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Filters Popover Trigger (desktop only; mobile trigger sits in .mobile-toolbar-row) */}
        <div className="toolbar-popover-container">
          {!isMobile && (
          <button
            ref={filterTriggerRef}
            type="button"
            className={`toolbar-btn ${totalActiveFiltersCount > 0 ? "is-active" : ""}`}
            onClick={() => {
              setIsCategoryPopoverOpen(false);
              setIsSettingsPopoverOpen(false);
              setIsFilterPopoverOpen((prev) => !prev);
            }}
            aria-expanded={isFilterPopoverOpen}
            aria-haspopup="dialog"
            title="Configure task filters (Date scope, Assignee, Category, Critical path, Completed visibility)"
          >
            <Filter size={12} />
            <span>Filters</span>
            {totalActiveFiltersCount > 0 && (
              <span className="toolbar-badge-count">{totalActiveFiltersCount}</span>
            )}
            <ChevronDown size={11} className={`toolbar-chevron ${isFilterPopoverOpen ? "is-open" : ""}`} />
          </button>
          )}

          {/* Grouped Filter Popover Card */}
          {isFilterPopoverOpen && (
            <ToolbarPanel mobile={isMobile} title="Filters" onClose={() => setIsFilterPopoverOpen(false)}>
            <div
              ref={filterPopoverRef}
              className="toolbar-popover-card"
              role={isMobile ? undefined : "dialog"}
              aria-label={isMobile ? undefined : "Filter Settings"}
            >
              <div className="toolbar-popover-header">
                <div className="toolbar-popover-title">
                  <SlidersHorizontal size={13} style={{ color: "#0284C7" }} />
                  <span>Filter Settings</span>
                </div>
                <button
                  type="button"
                  className="toolbar-popover-close"
                  onClick={() => setIsFilterPopoverOpen(false)}
                  aria-label="Close filters"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="toolbar-popover-body">
              {/* Group 1: Time Scope / Date Presets */}
              <div className="toolbar-popover-section">
                <div className="toolbar-popover-label">
                  <Calendar size={12} style={{ color: "#38BDF8" }} />
                  <span>Time Scope</span>
                </div>
                <div className="toolbar-segmented-control" role="group" aria-label="Date presets">
                  <Segment active={dateFilter.dateFilterMode === "all"}
                    onClick={() => dateFilter.setDateFilterMode("all")}
                    title="Show all tasks"
                  >
                    All
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "today"}
                    onClick={() => dateFilter.setDateFilterMode("today")}
                    title={`Filter tasks active today (${getTodayISODate()})`}
                  >
                    Today
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "week"}
                    onClick={() => dateFilter.setDateFilterMode("week")}
                    title="Filter tasks active this week"
                  >
                    This Week
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "range" || dateFilter.dateFilterMode === "date"}
                    onClick={() => {
                      if (dateFilter.dateFilterMode === "range") {
                        dateFilter.setDateFilterMode("all");
                      } else {
                        dateFilter.setDateFilterMode("range");
                        if (!dateFilter.dateFilterRangeStart) dateFilter.setDateFilterRangeStart(getTodayISODate());
                      }
                    }}
                    title="Filter custom date range"
                  >
                    Custom
                  </Segment>
                </div>

                {/* Conditional Date Range Inputs inside Popover */}
                {dateFilter.dateFilterMode === "range" && (
                  <div className="toolbar-popover-date-row" style={{ marginTop: "6px" }}>
                    <input
                      type="date"
                      className="toolbar-date-input"
                      value={dateFilter.dateFilterRangeStart}
                      onChange={(e) => dateFilter.setDateFilterRangeStart(e.target.value)}
                      title="Range Start Date"
                      aria-label="Range start date"
                    />
                    <span className="toolbar-date-sep" aria-hidden="true">→</span>
                    <input
                      type="date"
                      className="toolbar-date-input"
                      value={dateFilter.dateFilterRangeEnd}
                      onChange={(e) => dateFilter.setDateFilterRangeEnd(e.target.value)}
                      title="Range End Date"
                      aria-label="Range end date"
                    />
                  </div>
                )}
              </div>

              {/* Group 2: Assignee & Team */}
              {people.setSelectedPersonFilter && (
                <div className="toolbar-popover-section">
                  <div className="toolbar-popover-label">
                    <Users size={12} style={{ color: "#38BDF8" }} />
                    <span>Assignee &amp; Team</span>
                  </div>
                  <div className="toolbar-select-wrap">
                    <select
                      className="toolbar-select"
                      value={people.selectedPersonFilter || "all"}
                      onChange={(e) => {
                        const val = e.target.value;
                        people.setSelectedPersonFilter(val);
                        if (val === "sort:assignee") viewport?.setTaskSort?.(null);
                      }}
                      aria-label="Select assignee or team filter"
                    >
                      <option value="all">All People &amp; Teams</option>
                      <option value="sort:assignee">Sort by Assignee (A-Z)</option>
                      {people.teams && people.teams.length > 0 && (
                        <optgroup label="Teams / Squads">
                          {people.teams.map((tm) => (
                            <option key={tm.id} value={`team:${tm.id}`}>
                              Team: {tm.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {people.effectivePeople && people.effectivePeople.length > 0 && (
                        <optgroup label="Team Members">
                          {people.effectivePeople.map((p) => {
                            const count =
                              (assigneeCounts.get(p.name) || 0) + (p.id !== p.name ? assigneeCounts.get(p.id) || 0 : 0);
                            return (
                              <option key={p.id} value={p.id}>
                                {p.name}{count > 0 ? ` (${count} tasks)` : ""}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                    </select>
                  </div>
                </div>
              )}

              {/* Group 3: Category (Worksheet-scoped, multi-select) */}
              {categoryFilter && (
                <div className="toolbar-popover-section">
                  <div className="toolbar-popover-label">
                    <Tag size={12} style={{ color: categoryFilter.activeCategoryMeta?.color || "#A855F7" }} />
                    <span>Category</span>
                    {categoryFilter.selectedCategories.length > 1 && (
                      <span className="toolbar-category-subbadge">{categoryFilter.selectedCategories.length} selected</span>
                    )}
                    {isCategoryActive && (
                      <button
                        type="button"
                        className="toolbar-popover-clear-btn"
                        style={{ marginLeft: categoryFilter.selectedCategories.length > 1 ? "4px" : "auto" }}
                        onClick={categoryFilter.clearCategoryFilter}
                        title="Show all categories"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="toolbar-select-wrap">
                    <select
                      className="toolbar-select"
                      value={categoryFilter.selectedCategoryFilter}
                      onChange={(e) => {
                        if (e.target.value !== "__multi__") {
                          categoryFilter.setSelectedCategoryFilter(e.target.value);
                        }
                      }}
                      aria-label="Select category filter"
                    >
                      <option value="all">All Categories</option>
                      {categoryFilter.selectedCategories.length > 1 && (
                        <option value="__multi__" hidden>
                          {categoryFilter.selectedCategories.length} Categories selected
                        </option>
                      )}
                      {categoryFilter.categoryOptions.length > 0 && (
                        <optgroup label="Worksheet Categories">
                          {categoryFilter.categoryOptions.map((cat) => (
                            <option key={cat.key} value={cat.key}>
                              {cat.label}{cat.count > 0 ? ` (${cat.count === 1 ? "1 task" : `${cat.count} tasks`})` : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {categoryFilter.uncategorizedCount > 0 && (
                        <option value={UNCATEGORIZED_CATEGORY_FILTER}>
                          Uncategorized ({categoryFilter.uncategorizedCount === 1 ? "1 task" : `${categoryFilter.uncategorizedCount} tasks`})
                        </option>
                      )}
                    </select>
                  </div>
                  {(categoryFilter.categoryOptions.length > 0 || categoryFilter.uncategorizedCount > 0) && (
                    <div className="toolbar-category-pills" role="group" aria-label="Toggle categories">
                      {categoryFilter.categoryOptions.map((cat) => {
                        const active = categoryFilter.selectedCategories.includes(cat.key);
                        return (
                          <button
                            key={cat.key}
                            type="button"
                            className={`toolbar-category-pill${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={() => categoryFilter.toggleCategoryFilter(cat.key)}
                            title={active ? `Remove ${cat.label} filter` : `Add ${cat.label} to category filter`}
                          >
                            <span className="toolbar-cat-dot" style={{ background: cat.color }} aria-hidden="true" />
                            <span>{cat.label}</span>
                            <span className="toolbar-category-pill-count">{cat.count}</span>
                            {active && <Check size={10} strokeWidth={2.5} aria-hidden="true" />}
                          </button>
                        );
                      })}
                      {categoryFilter.uncategorizedCount > 0 && (
                        <button
                          type="button"
                          className={`toolbar-category-pill${categoryFilter.selectedCategories.includes(UNCATEGORIZED_CATEGORY_FILTER) ? " is-active" : ""}`}
                          aria-pressed={categoryFilter.selectedCategories.includes(UNCATEGORIZED_CATEGORY_FILTER)}
                          onClick={() => categoryFilter.toggleCategoryFilter(UNCATEGORIZED_CATEGORY_FILTER)}
                        >
                          <span className="toolbar-cat-dot" style={{ background: "#64748B" }} aria-hidden="true" />
                          <span>Uncategorized</span>
                          <span className="toolbar-category-pill-count">{categoryFilter.uncategorizedCount}</span>
                          {categoryFilter.selectedCategories.includes(UNCATEGORIZED_CATEGORY_FILTER) && (
                            <Check size={10} strokeWidth={2.5} aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Group 3: Schedule Analysis (Critical Path) */}
              {activeView === "gantt" && viewport && (
                <div className="toolbar-popover-section">
                  <div className="toolbar-popover-label">
                    <Zap size={12} style={{ color: "#F59E0B" }} />
                    <span>Schedule Analysis</span>
                  </div>
                  <button
                    type="button" role="switch" aria-checked={viewport.showCriticalPath}
                    aria-label="Toggle Critical Path"
                    className="toolbar-switch-row"
                    onClick={() => { viewport.setShowCriticalPath((prev: boolean) => !prev); if (isMobile) triggerHaptic("success"); }}
                    title="Toggle Critical Path Highlighting"
                  >
                    <span className="toolbar-switch-info">
                      <span className="toolbar-switch-title">
                        Highlight Critical Path {criticalCount > 0 ? `(${criticalCount} tasks)` : ""}
                      </span>
                      <span className="toolbar-switch-desc">Emphasize dependent tasks determining project finish date</span>
                    </span>
                    <span className={`toolbar-toggle-switch ${viewport.showCriticalPath ? "is-active" : ""}`} aria-hidden="true"><span className="toolbar-toggle-thumb" /></span>
                  </button>
                </div>
              )}

              {/* Group 4: Completed Tasks */}
              {dateFilter.setCompletedFilterMode && (
                <div className="toolbar-popover-section">
                  <div className="toolbar-popover-label">
                    <CheckCircle2 size={12} style={{ color: "#10B981" }} />
                    <span>Completed Tasks</span>
                  </div>
                  <div className="toolbar-segmented-control" role="group" aria-label="Completed tasks display mode">
                    <Segment active={dateFilter.completedFilterMode === "show"}
                      onClick={() => dateFilter.setCompletedFilterMode?.("show")}
                      title="Show completed tasks normally"
                    >
                      <Eye size={11} />
                      <span>Show</span>
                    </Segment>
                    <Segment active={dateFilter.completedFilterMode === "dim"}
                      onClick={() => dateFilter.setCompletedFilterMode?.("dim")}
                      title="Dim completed tasks to emphasize active work"
                    >
                      <EyeOff size={11} style={{ color: "#F59E0B" }} />
                      <span>Dim</span>
                    </Segment>
                    <Segment active={dateFilter.completedFilterMode === "filter"} danger
                      onClick={() => dateFilter.setCompletedFilterMode?.("filter")}
                      title="Completely hide completed tasks from view"
                    >
                      <Filter size={11} style={{ color: "#EF4444" }} />
                      <span>Hide</span>
                    </Segment>
                  </div>
                </div>
              )}

              {/* Group 5: Non-Matching Filtered Tasks */}
              <div className="toolbar-popover-section">
                <div className="toolbar-popover-label">
                  <EyeOff size={12} style={{ color: "#818CF8" }} />
                  <span>Non-Matching Filtered Tasks</span>
                </div>
                <div className="toolbar-segmented-control" role="group" aria-label="Non-matching tasks display mode">
                  <Segment active={dateFilter.dateFilterBehavior === "dim"}
                    onClick={() => dateFilter.setDateFilterBehavior("dim")}
                    title="Dim: keep every task visible in context, fading non-matching ones"
                  >
                    <EyeOff size={11} style={{ color: "#F59E0B" }} />
                    <span>Dim in Context</span>
                  </Segment>
                  <Segment active={dateFilter.dateFilterBehavior === "hide"}
                    onClick={() => dateFilter.setDateFilterBehavior("hide")}
                    title="Hide: strictly display only matching tasks"
                  >
                    <Filter size={11} style={{ color: "#818CF8" }} />
                    <span>Hide</span>
                  </Segment>
                </div>
              </div>
              </div>

              {/* Popover Footer: Quick Reset */}
              {totalActiveFiltersCount > 0 && (
                <div className="toolbar-popover-footer">
                  <button
                    type="button"
                    className="toolbar-popover-reset-btn"
                    onClick={clearAllFilters}
                  >
                    <RotateCcw size={11} />
                    <span>Reset all filters</span>
                  </button>
                </div>
              )}
            </div>
            </ToolbarPanel>
          )}
        </div>

        {/* Settings Popover */}
        {viewport && (
          <div className="toolbar-popover-container">
            {!isMobile && (
            <button
              ref={settingsTriggerRef}
              type="button"
              className={`toolbar-btn ${isSettingsPopoverOpen ? "is-active" : ""}`}
              onClick={() => {
                setIsCategoryPopoverOpen(false);
                setIsFilterPopoverOpen(false);
                setIsSettingsPopoverOpen((prev) => !prev);
              }}
              aria-expanded={isSettingsPopoverOpen}
              aria-haspopup="dialog"
              title="Chart Settings (Task coloring, Zoom, Row height, Link routing, Auto-cascade)"
            >
              <SettingsIcon size={13} />
              <span>Settings</span>
              {isAutoColorActive(viewport.autoColor) && (
                <span className="toolbar-filter-dot" aria-label="Auto-Color active" />
              )}
            </button>
            )}

            {/* Chart Settings Popover Card */}
            {isSettingsPopoverOpen && (
              <ToolbarPanel mobile={isMobile} title="Chart settings" onClose={() => setIsSettingsPopoverOpen(false)}>
              <div
                ref={settingsPopoverRef}
                className="toolbar-popover-card toolbar-settings-card"
                role={isMobile ? undefined : "dialog"}
                aria-label={isMobile ? undefined : "Chart Settings"}
              >
                <div className="toolbar-popover-header">
                  <div className="toolbar-popover-title">
                    <SettingsIcon size={13} style={{ color: "#0284C7" }} />
                    <span>Chart Settings</span>
                  </div>
                  <button
                    type="button"
                    className="toolbar-popover-close"
                    onClick={() => setIsSettingsPopoverOpen(false)}
                    aria-label="Close settings"
                  >
                    <X size={12} />
                  </button>
                </div>

                <div className="toolbar-popover-body">
                {/* Section 1: Time Clock (applies across timeline, tasks, and details) */}
                <div className="toolbar-popover-section">
                  <div className="toolbar-popover-label">
                    <span>Time Display</span>
                  </div>
                  <div className="toolbar-setting-row">
                    <span className="toolbar-setting-label">Time Clock</span>
                    <div className="toolbar-segmented-control" role="group" aria-label="Time display format">
                      <Segment active={viewport.timeFormat === "12h"}
                        onClick={() => viewport.setTimeFormat("12h")}
                        title="Use 12-hour clock with AM and PM"
                      >
                        12h AM/PM
                      </Segment>
                      <Segment active={viewport.timeFormat === "24h"}
                        onClick={() => viewport.setTimeFormat("24h")}
                        title="Use 24-hour clock"
                      >
                        24h
                      </Segment>
                    </div>
                  </div>
                </div>

                {viewport.setAutoColorStrategy && (() => {
                  const ac = normalizeAutoColorConfig(viewport.autoColor);
                  const activeMeta = AUTO_COLOR_STRATEGIES.find((s) => s.id === ac.strategy);
                  return (
                    <>
                      <div className="toolbar-popover-divider" />
                      <div className="toolbar-popover-section">
                        <div className="toolbar-popover-label">
                          <span>Task Coloring (This Worksheet)</span>
                        </div>
                        <div className="toolbar-autocolor-grid" role="group" aria-label="Auto-Color Mode">
                          {AUTO_COLOR_STRATEGIES.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`toolbar-segmented-btn ${ac.strategy === opt.id ? "is-active" : ""}`}
                              aria-pressed={ac.strategy === opt.id}
                              title={opt.description}
                              onClick={() => viewport.setAutoColorStrategy?.(opt.id as AutoColorStrategy)}
                            >
                              {opt.shortLabel}
                            </button>
                          ))}
                        </div>
                        <p className="toolbar-autocolor-caption">
                          {activeMeta?.description}{" "}
                          {ac.strategy !== "off" && "Saved custom & category colors are preserved."}
                        </p>
                        {ac.strategy !== "off" && viewport.setAutoColorMuteCompleted && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={ac.muteCompleted}
                            aria-label="Keep Done tasks muted"
                            className="toolbar-switch-row"
                            onClick={() => viewport.setAutoColorMuteCompleted?.(!ac.muteCompleted)}
                          >
                            <span className="toolbar-switch-info">
                              <span className="toolbar-switch-title">Keep Done Tasks Muted</span>
                              <span className="toolbar-switch-desc">Completed tasks stay slate instead of lens color</span>
                            </span>
                            <span className={`toolbar-toggle-switch ${ac.muteCompleted ? "is-active" : ""}`} aria-hidden="true">
                              <span className="toolbar-toggle-thumb" />
                            </span>
                          </button>
                        )}
                      </div>
                    </>
                  );
                })()}

                {(activeView === "gantt" || activeView === "canvas") && (() => {
                  const ds = normalizeDayShadingConfig(viewport.dayShading);
                  const weekendsOn = areWeekendsSelected(ds);
                  return (
                    <>
                      <div className="toolbar-popover-divider" />
                      <div className="toolbar-popover-section">
                        <div className="toolbar-popover-label">
                          <span>Day Shading (Gray Out)</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ds.enabled}
                          aria-label="Gray Out Days"
                          className="toolbar-switch-row"
                          onClick={() =>
                            viewport.setDayShading((prev) => {
                              const cur = normalizeDayShadingConfig(prev);
                              return { ...cur, enabled: !cur.enabled };
                            })
                          }
                          title="Shade selected calendar days across the timeline grid"
                        >
                          <span className="toolbar-switch-info">
                            <span className="toolbar-switch-title">Gray Out Days</span>
                            <span className="toolbar-switch-desc">Shade weekends, odd/even days, month ends, or custom weekdays</span>
                          </span>
                          <span className={`toolbar-toggle-switch ${ds.enabled ? "is-active" : ""}`} aria-hidden="true">
                            <span className="toolbar-toggle-thumb" />
                          </span>
                        </button>

                        {ds.enabled && (
                          <>
                            <div className="toolbar-dayshading-rules" role="group" aria-label="Day shading rules">
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${weekendsOn ? "is-active" : ""}`}
                                aria-pressed={weekendsOn}
                                title="Shade Saturdays and Sundays"
                                onClick={() => viewport.setDayShading((prev) => toggleWeekendsInConfig(prev))}
                              >
                                Weekends
                              </button>
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${ds.oddDays ? "is-active" : ""}`}
                                aria-pressed={ds.oddDays}
                                title="Shade odd-numbered days of the month (1, 3, 5...)"
                                onClick={() =>
                                  viewport.setDayShading((prev) => {
                                    const cur = normalizeDayShadingConfig(prev);
                                    return { ...cur, enabled: true, oddDays: !cur.oddDays };
                                  })
                                }
                              >
                                Odd Days
                              </button>
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${ds.evenDays ? "is-active" : ""}`}
                                aria-pressed={ds.evenDays}
                                title="Shade even-numbered days of the month (2, 4, 6...)"
                                onClick={() =>
                                  viewport.setDayShading((prev) => {
                                    const cur = normalizeDayShadingConfig(prev);
                                    return { ...cur, enabled: true, evenDays: !cur.evenDays };
                                  })
                                }
                              >
                                Even Days
                              </button>
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${ds.monthEnds ? "is-active" : ""}`}
                                aria-pressed={ds.monthEnds}
                                title="Shade the last day of every month (28/29 Feb, 30, 31)"
                                onClick={() =>
                                  viewport.setDayShading((prev) => {
                                    const cur = normalizeDayShadingConfig(prev);
                                    return { ...cur, enabled: true, monthEnds: !cur.monthEnds };
                                  })
                                }
                              >
                                Month Ends
                              </button>
                            </div>

                            <div className="toolbar-weekday-strip" role="group" aria-label="Custom shaded weekdays">
                              {WEEKDAY_OPTIONS.map((opt) => {
                                const active = ds.weekdays.includes(opt.dow);
                                return (
                                  <button
                                    key={opt.dow}
                                    type="button"
                                    className={`toolbar-weekday-pill ${active ? "is-active" : ""}`}
                                    aria-pressed={active}
                                    aria-label={`Shade ${opt.name}`}
                                    title={opt.name}
                                    onClick={() => viewport.setDayShading((prev) => toggleWeekdayInConfig(prev, opt.dow))}
                                  >
                                    {opt.letter}
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        )}

                        <p className="toolbar-autocolor-caption">{describeDayShading(ds)}</p>
                      </div>
                    </>
                  );
                })()}

                {activeView === "gantt" && (
                  <>
                    <div className="toolbar-popover-divider" />

                    {/* Section 2: Timeline Zoom & Row Sizing (Gantt view) */}
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>Timeline Zoom &amp; Row Height</span>
                      </div>

                      {/* Day Width Slider */}
                      <div className="toolbar-setting-row">
                        <span className="toolbar-setting-label">Day Width</span>
                        <div className="toolbar-slider-wrap">
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label="Decrease day width"
                            onClick={() =>
                              viewport.setCurrentDayWidth(
                                Math.max(DAY_WIDTH_MIN, Math.round(((viewport.currentDayWidth || 26) / 1.25) * 10) / 10)
                              )
                            }
                            title="Zoom out (-)"
                          >
                            −
                          </button>
                          <input
                            type="range"
                            className="toolbar-range-slider"
                            min={0}
                            max={1000}
                            step={1}
                            value={dayWidthToSlider(viewport.currentDayWidth || 26)}
                            onChange={(e) => viewport.setCurrentDayWidth(sliderToDayWidth(parseFloat(e.target.value)))}
                            aria-label="Timeline zoom density"
                          />
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label="Increase day width"
                            onClick={() =>
                              viewport.setCurrentDayWidth(
                                Math.min(DAY_WIDTH_MAX, Math.round(((viewport.currentDayWidth || 26) * 1.25) * 10) / 10)
                              )
                            }
                            title="Zoom in (+)"
                          >
                            +
                          </button>
                          <span className="toolbar-slider-readout">
                            {formatZoomReadout(viewport.currentDayWidth || 26)}
                          </span>
                        </div>
                      </div>

                      {/* Row Height Slider */}
                      <div className="toolbar-setting-row">
                        <span className="toolbar-setting-label">Row Height</span>
                        <div className="toolbar-slider-wrap">
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label="Decrease row height"
                            disabled={viewport.rowHeightMode === "fit" || viewport.rowHeight <= MIN_ROW_HEIGHT}
                            onClick={() =>
                              viewport.setRowHeight(Math.max(MIN_ROW_HEIGHT, viewport.rowHeight - 2))
                            }
                            title="Decrease row height (-2px)"
                          >
                            −
                          </button>
                          <input
                            type="range"
                            className="toolbar-range-slider"
                            min={MIN_ROW_HEIGHT}
                            max={MAX_ROW_HEIGHT}
                            step={2}
                            value={viewport.rowHeight}
                            disabled={viewport.rowHeightMode === "fit"}
                            onChange={(e) => viewport.setRowHeight(parseInt(e.target.value, 10))}
                            aria-label="Task row height pixels"
                          />
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label="Increase row height"
                            disabled={viewport.rowHeightMode === "fit" || viewport.rowHeight >= MAX_ROW_HEIGHT}
                            onClick={() =>
                              viewport.setRowHeight(Math.min(MAX_ROW_HEIGHT, viewport.rowHeight + 2))
                            }
                            title="Increase row height (+2px)"
                          >
                            +
                          </button>
                          <span className="toolbar-slider-readout">
                            {viewport.rowHeightMode === "fit" ? "Fit" : `${viewport.rowHeight}px`}
                          </span>
                        </div>
                      </div>

                      {/* Row Density Presets */}
                      <div className="toolbar-segmented-control" role="group" aria-label="Row density presets">
                        <Segment active={viewport.rowHeightMode === "custom" && viewport.rowHeight === 32}
                          onClick={() => {
                            viewport.setRowHeightMode("custom");
                            viewport.setRowHeight(32);
                          }}
                          title="Compact task rows (32px)"
                        >
                          Compact
                        </Segment>
                        <Segment active={viewport.rowHeightMode === "custom" && viewport.rowHeight === 46}
                          onClick={() => {
                            viewport.setRowHeightMode("custom");
                            viewport.setRowHeight(46);
                          }}
                          title="Default task rows (46px)"
                        >
                          Default
                        </Segment>
                        <Segment active={viewport.rowHeightMode === "custom" && viewport.rowHeight === 64}
                          onClick={() => {
                            viewport.setRowHeightMode("custom");
                            viewport.setRowHeight(64);
                          }}
                          title="Spacious task rows (64px)"
                        >
                          Spacious
                        </Segment>
                        <Segment active={viewport.rowHeightMode === "fit"}
                          onClick={() => viewport.setRowHeightMode("fit")}
                          title="Fit mode: dynamically scale row heights so all tasks fit"
                        >
                          Fit
                        </Segment>
                      </div>
                    </div>

                    <div className="toolbar-popover-divider" />

                    {/* Section 3: Dependencies & Routing */}
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>Dependencies &amp; Connectors</span>
                      </div>
                      <div className="toolbar-setting-row">
                        <span className="toolbar-setting-label">Line Routing</span>
                        <div className="toolbar-segmented-control" role="group" aria-label="Connector routing style">
                          <Segment active={viewport.linkRouting === "orthogonal"}
                            onClick={() => viewport.setLinkRouting("orthogonal")}
                          >
                            90° Turn
                          </Segment>
                          <Segment active={viewport.linkRouting === "curved"}
                            onClick={() => viewport.setLinkRouting("curved")}
                          >
                            Curved
                          </Segment>
                          <Segment active={viewport.linkRouting === "direct"}
                            onClick={() => viewport.setLinkRouting("direct")}
                          >
                            Direct
                          </Segment>
                        </div>
                      </div>
                    </div>

                    <div className="toolbar-popover-divider" />

                    {/* Section 4: Scheduling Engine */}
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>Scheduling Engine</span>
                      </div>

                      {/* Auto-Cascade Toggle */}
                      <button
                        type="button" role="switch" aria-checked={viewport.autoCascade}
                        aria-label="Toggle Auto-Cascade" disabled={readOnly}
                        className="toolbar-switch-row"
                        onClick={() => {
                          if (!readOnly) viewport.setAutoCascade((prev: boolean) => !prev);
                        }}
                        title="Toggle auto-cascading dependencies"
                      >
                        <span className="toolbar-switch-info">
                          <span className="toolbar-switch-title">Auto-Cascade Tasks</span>
                          <span className="toolbar-switch-desc">Downstream tasks shift automatically when predecessor moves</span>
                        </span>
                        <span className={`toolbar-toggle-switch ${viewport.autoCascade ? "is-active" : ""}`} aria-hidden="true"><span className="toolbar-toggle-thumb" /></span>
                      </button>

                      {/* Baselines Toggle */}
                      <button
                        type="button" role="switch" aria-checked={viewport.showBaselines}
                        aria-label="Toggle Baselines"
                        className="toolbar-switch-row"
                        onClick={() => viewport.setShowBaselines((prev: boolean) => !prev)}
                        title="Toggle baseline comparison bars"
                      >
                        <span className="toolbar-switch-info">
                          <span className="toolbar-switch-title">Show Baselines</span>
                          <span className="toolbar-switch-desc">Display original planned schedule bars beneath active tasks</span>
                        </span>
                        <span className={`toolbar-toggle-switch ${viewport.showBaselines ? "is-active" : ""}`} aria-hidden="true"><span className="toolbar-toggle-thumb" /></span>
                      </button>
                    </div>
                  </>
                )}

                {/* Section 4: Data & Persistence */}
                {(onOpenAutoSave || onImportJson || onExportJson || onExportCsv) && (
                  <>
                    <div className="toolbar-popover-divider" />
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>Data &amp; Persistence</span>
                      </div>
                      {onOpenAutoSave && (
                        <button
                          type="button"
                          className="toolbar-action-full-btn"
                          onClick={() => {
                            setIsSettingsPopoverOpen(false);
                            onOpenAutoSave();
                          }}
                        >
                          <FileJson size={12} />
                          <span>Auto-Save &amp; Storage Settings</span>
                        </button>
                      )}
                      <div className="toolbar-action-grid">
                        {onImportJson && (
                          <button
                            type="button"
                            className="toolbar-action-grid-btn"
                            onClick={() => {
                              setIsSettingsPopoverOpen(false);
                              onImportJson();
                            }}
                          >
                            <Upload size={12} />
                            <span>Import JSON</span>
                          </button>
                        )}
                        {onExportJson && (
                          <button
                            type="button"
                            className="toolbar-action-grid-btn"
                            onClick={() => {
                              setIsSettingsPopoverOpen(false);
                              onExportJson();
                            }}
                          >
                            <Download size={12} />
                            <span>Export JSON</span>
                          </button>
                        )}
                        {onExportCsv && (
                          <button
                            type="button"
                            className="toolbar-action-grid-btn"
                            onClick={() => {
                              setIsSettingsPopoverOpen(false);
                              onExportCsv();
                            }}
                          >
                            <Download size={12} />
                            <span>Export CSV</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}
                </div>
              </div>
              </ToolbarPanel>
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
};

/** Backwards-compatible export for any legacy imports */
export const DateFilterBar = ViewToolbar;
