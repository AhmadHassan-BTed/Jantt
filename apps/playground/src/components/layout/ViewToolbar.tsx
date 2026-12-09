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
  ArrowUpDown,
  Ban
} from "lucide-react";
import {
  AUTO_COLOR_STRATEGIES,
  WEEKDAY_OPTIONS,
  TASK_FLAG_OPTIONS,
  NO_PRIORITY_KEY,
  UNASSIGNED_PERSON_KEY,
  areWeekendsSelected,
  describeDayShading,
  describeTaskSort,
  getTaskPriorityMeta,
  getTaskStatusMeta,
  getStatusRegistry,
  type JanttData,
  getTodayISODate,
  isAutoColorActive,
  isTaskDateScopeActive,
  isTaskMatchingAssignees,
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
import type { WorksheetAttributeFilterControls } from "../../hooks/useWorksheetAttributeFilter";
import type { WorksheetExclusionControls } from "../../hooks/useWorksheetExclusions";
import {
  doesDateFilterOverlapExclusions,
  isAssigneeKeyConflictingWithPersonFilter,
  UNCATEGORIZED_CATEGORY_FILTER
} from "../../utils";
import { ExclusionsPanel } from "./ExclusionsPanel";
import type { SearchablePickerOption } from "./SearchableMultiSelectPicker";
import { TaskRuleBuilder } from "./TaskRuleBuilder";
import { BoardStatusesModal } from "../modals/BoardStatusesModal";

export type ViewportWithAutoColor = ReturnType<typeof useGanttViewport> & Partial<WorksheetAutoColorControls>;
import { useI18n } from "../../i18n/I18nProvider";
import type { MessageKey } from "../../i18n";

/** Locale keys for the timeline scale presets, shared by the desktop and mobile controls. */
const SCALE_LABEL_KEYS: Record<TimeScale, MessageKey> = {
  minute: "scale.minute",
  hour: "scale.hour",
  day: "scale.day",
  week: "scale.week",
  month: "scale.month",
  quarter: "scale.quarter",
  year: "scale.year"
};

export interface ViewNavBarProps {
  activeView: ActiveView;
  setActiveView: (view: ActiveView) => void;
  notesCount?: number;
  viewport?: ViewportWithAutoColor;
  onJumpToToday?: () => void;
  /** Leaves out the Health & PM tab (its totals and health card are counts of tasks). */
  hideSummaryView?: boolean;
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
  onJumpToToday,
  hideSummaryView = false
}) => {
  const { t } = useI18n();
  const allViewTabs: Array<{ id: ActiveView; label: string; title: string; icon: React.ReactNode; badge?: number }> = [
    { id: "gantt", label: t("view.gantt"), title: t("view.ganttTitle"), icon: <Layers size={14} style={{ color: "#38BDF8" }} /> },
    { id: "canvas", label: t("view.canvas"), title: t("view.canvasTitle"), icon: <Zap size={14} style={{ color: "#A855F7" }} /> },
    { id: "kanban", label: t("view.kanban"), title: t("view.kanbanTitle"), icon: <Kanban size={14} style={{ color: "#F59E0B" }} /> },
    { id: "tasks", label: t("view.tasks"), title: t("view.tasksTitle"), icon: <CheckSquare size={14} style={{ color: "#10B981" }} /> },
    { id: "summary", label: t("view.summary"), title: t("view.summaryTitle"), icon: <Activity size={14} style={{ color: "#F43F5E" }} /> },
    {
      id: "notes",
      label: t("view.notes"),
      title: t("view.notesTitle"),
      icon: <StickyNote size={14} style={{ color: "#06B6D4" }} />,
      badge: typeof notesCount === "number" && notesCount > 0 ? notesCount : undefined
    }
  ];
  const viewTabs = hideSummaryView ? allViewTabs.filter((tab) => tab.id !== "summary") : allViewTabs;

  return (
    <div className="view-nav-bar">
      <nav className="view-nav-tabs" aria-label={t("view.views")}>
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
              title={t("view.jumpToTodayTitle")}
            >
              <Crosshair size={12} style={{ color: "#EF4444" }} />
              <span>{t("common.today")}</span>
            </button>
          )}
          {activeView === "gantt" && (
            <div className="toolbar-scale-group" role="group" aria-label={t("view.scalePresets")}>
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
                  title={t("view.switchScale", { scale: t(SCALE_LABEL_KEYS[s]) })}
                >
                  {t(SCALE_LABEL_KEYS[s])}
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
  attributeFilter?: WorksheetAttributeFilterControls;
  exclusions?: WorksheetExclusionControls;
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
  /**
   * The plan hides task counts from this view-only viewer (meta.hideCounts): no task totals,
   * critical-path or per-person counts, no "N of M tasks" in the date filter, and no per-item
   * counts in the filter and exclusion pickers.
   */
  hideCounts?: boolean;
  /** Shows the timeline scale control inline in this bar (used on mobile where ViewNavBar is hidden). */
  showScaleInline?: boolean;
  onJumpToToday?: () => void;
  /** Mobile Gantt Task & Category sidebar visibility state (collapsed by default on mobile). */
  showTaskSidebar?: boolean;
  onToggleTaskSidebar?: () => void;
  /** The open plan: its own statuses label the status filter chips and are listed in Settings. */
  plan?: JanttData | null;
  /**
   * Commits the plan with edited `meta.statuses` (the guarded full-plan commit). Without it, or
   * when `readOnly` (viewers, engine-owned rooms), Settings offers no status editor.
   */
  onCommitPlan?: (next: JanttData) => void;
}

function Segment({ active, danger, conflict, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  active: boolean;
  danger?: boolean;
  conflict?: boolean;
}) {
  return <button {...props} type="button" aria-pressed={active}
    className={`toolbar-segmented-btn${active ? " is-active" : ""}${active && danger ? " is-danger" : ""}${conflict ? " has-conflict" : ""}${className ? ` ${className}` : ""}`} />;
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
  attributeFilter,
  exclusions,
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
  hideCounts = false,
  showScaleInline = false,
  onJumpToToday,
  showTaskSidebar = false,
  onToggleTaskSidebar,
  plan = null,
  onCommitPlan
}) => {
  const { t } = useI18n();
  const [isStatusEditorOpen, setIsStatusEditorOpen] = useState(false);
  const statusRegistry = useMemo(() => getStatusRegistry(plan), [plan?.meta?.statuses]);
  const statusMetaOf = (id: string) => {
    const own = statusRegistry.get(id);
    return own ? { label: own.label, color: own.color } : getTaskStatusMeta(id);
  };
  const canEditStatuses = Boolean(plan && onCommitPlan && !readOnly);
  const [isFilterPopoverOpen, setIsFilterPopoverOpen] = useState(false);
  const [isExclusionsPopoverOpen, setIsExclusionsPopoverOpen] = useState(false);
  const [mobileFilterTab, setMobileFilterTab] = useState<"include" | "exclude">("include");
  const [isSettingsPopoverOpen, setIsSettingsPopoverOpen] = useState(false);
  const [isCriticalPopoverOpen, setIsCriticalPopoverOpen] = useState(false);

  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);

  const exclusionsPopoverRef = useRef<HTMLDivElement>(null);
  const exclusionsTriggerRef = useRef<HTMLButtonElement>(null);

  const settingsPopoverRef = useRef<HTMLDivElement>(null);
  const settingsTriggerRef = useRef<HTMLButtonElement>(null);

  const criticalPopoverRef = useRef<HTMLDivElement>(null);
  const criticalTriggerRef = useRef<HTMLDivElement>(null);

  // Keep desktop Filter, Exclusions & Settings popovers strictly inside the viewport height.
  useLayoutEffect(() => {
    if (isMobile) return;
    const activePairs: Array<[boolean, React.RefObject<HTMLDivElement>, React.RefObject<HTMLElement>]> = [
      [isFilterPopoverOpen, filterPopoverRef, filterTriggerRef],
      [isExclusionsPopoverOpen, exclusionsPopoverRef, exclusionsTriggerRef],
      [isSettingsPopoverOpen, settingsPopoverRef, settingsTriggerRef],
      [isCriticalPopoverOpen, criticalPopoverRef, criticalTriggerRef]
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
  }, [isFilterPopoverOpen, isExclusionsPopoverOpen, isSettingsPopoverOpen, isCriticalPopoverOpen, isMobile]);

  // Close critical path popover on outside click or Escape
  useEffect(() => {
    if (!isCriticalPopoverOpen || isMobile) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        criticalPopoverRef.current &&
        !criticalPopoverRef.current.contains(e.target as Node) &&
        criticalTriggerRef.current &&
        !criticalTriggerRef.current.contains(e.target as Node)
      ) {
        setIsCriticalPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsCriticalPopoverOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isCriticalPopoverOpen, isMobile]);

  // Close filter popover on outside click or Escape
  useEffect(() => {
    if (!isFilterPopoverOpen || isMobile) return;
    const handlePointerDown = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.('[data-nested-picker-popup="true"]')) return;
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
        if (document.querySelector('[data-nested-picker-popup="true"]')) return;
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

  // Close exclusions popover on outside click or Escape
  useEffect(() => {
    if (!isExclusionsPopoverOpen || isMobile) return;
    const handlePointerDown = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.('[data-nested-picker-popup="true"]')) return;
      if (
        exclusionsPopoverRef.current &&
        !exclusionsPopoverRef.current.contains(e.target as Node) &&
        exclusionsTriggerRef.current &&
        !exclusionsTriggerRef.current.contains(e.target as Node)
      ) {
        setIsExclusionsPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (document.querySelector('[data-nested-picker-popup="true"]')) return;
        setIsExclusionsPopoverOpen(false);
        exclusionsTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isExclusionsPopoverOpen, isMobile]);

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

  // Assignee task counts & unassigned count
  // Assignee & Team counts for both Include and Exclude menus (computed uniformly via isTaskMatchingAssignees)
  const { assigneeCounts, unassignedCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let missing = 0;
    const peopleList = people.effectivePeople || [];
    const teamList = people.teams || [];
    const live = tasks.filter((t) => !t._deleted);
    for (const t of live) {
      if (isTaskMatchingAssignees(t, [UNASSIGNED_PERSON_KEY], peopleList, teamList)) {
        missing += 1;
      }
    }
    for (const p of peopleList) {
      const count = live.filter((t) => isTaskMatchingAssignees(t, [p.id], peopleList, teamList)).length;
      counts.set(p.id, count);
    }
    for (const tm of teamList) {
      const key = `team:${tm.id}`;
      const count = live.filter((t) => isTaskMatchingAssignees(t, [key], peopleList, teamList)).length;
      counts.set(key, count);
    }
    return { assigneeCounts: counts, unassignedCount: missing };
  }, [tasks, people.effectivePeople, people.teams]);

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
  const isPersonSorting = people.selectedPersonFilter === "sort:assignee";
  const isPersonActive = Boolean(
    people.selectedPersonFilter && people.selectedPersonFilter !== "all" && !isPersonSorting
  );
  const isCategoryActive = Boolean(categoryFilter?.isCategoryFiltering);
  const isAttributeActive = Boolean(attributeFilter?.isAttributeFiltering);
  const isExclusionActive = Boolean(exclusions?.isExclusionActive);
  const activeExclusionCount = exclusions?.activeExclusionCount ?? 0;
  const isCompletedActive = Boolean(dateFilter.completedFilterMode && dateFilter.completedFilterMode !== "show");
  const isBehaviorActive = dateFilter.dateFilterBehavior === "hide";
  const activeTaskSortLabel =
    (activeView === "gantt" || activeView === "canvas" || activeView === "tasks") && viewport?.taskSort
      ? describeTaskSort(viewport.taskSort)
      : null;

  const totalActiveFiltersCount =
    (isDateActive ? 1 : 0) +
    (isPersonActive ? 1 : 0) +
    (isCategoryActive ? 1 : 0) +
    (isAttributeActive ? attributeFilter!.activeAttributeRuleCount : 0) +
    (isCompletedActive ? 1 : 0) +
    (isBehaviorActive ? 1 : 0);

  const totalMobileFilterBadge = totalActiveFiltersCount + activeExclusionCount;
  const hasAnyActiveFilter = totalActiveFiltersCount > 0 || isExclusionActive;
  const hasAnyActiveChip = hasAnyActiveFilter || isPersonSorting || Boolean(activeTaskSortLabel);

  const clearIncludeFilters = () => {
    dateFilter.setDateFilterMode("all");
    dateFilter.setDateFilterRangeStart("");
    dateFilter.setDateFilterRangeEnd("");
    dateFilter.setCompletedFilterMode?.("show");
    dateFilter.setDateFilterBehavior("dim");
    if (isPersonActive) {
      people.setSelectedPersonFilter?.("all");
    }
    if (categoryFilter && categoryFilter.isCategoryFiltering) {
      categoryFilter.clearCategoryFilter();
    }
    if (attributeFilter && attributeFilter.isAttributeFiltering) {
      attributeFilter.clearAttributeFilter();
    }
  };

  const clearAllFilters = () => {
    clearIncludeFilters();
    if (exclusions && exclusions.isExclusionActive) {
      exclusions.clearExclusions();
    }
  };

  // Human-readable person filter label
  const personFilterLabel = useMemo(() => {
    if (!people.selectedPersonFilter || people.selectedPersonFilter === "all") return null;
    if (people.selectedPersonFilter === "sort:assignee") return "Sorted: Assignee (A-Z)";
    if (people.selectedPersonFilter === UNASSIGNED_PERSON_KEY) return "Assignee: Unassigned";
    if (people.selectedPersonFilter.startsWith("team:")) {
      const teamId = people.selectedPersonFilter.slice(5);
      const team = people.teams?.find((item) => item.id === teamId);
      return team ? t("toolbar.teamLabel", { name: team.name }) : t("toolbar.teamIdLabel", { id: teamId });
    }
    const person = people.effectivePeople?.find((p) => p.id === people.selectedPersonFilter);
    return t("toolbar.personLabel", { name: person ? person.name : people.selectedPersonFilter });
  }, [people.selectedPersonFilter, people.teams, people.effectivePeople, t]);

  const resolveAssigneeChipLabel = (assigneeKey: string): string => {
    if (assigneeKey === UNASSIGNED_PERSON_KEY) return "Unassigned";
    if (assigneeKey.startsWith("team:")) {
      const teamId = assigneeKey.slice(5);
      const team = people.teams?.find((t) => t.id === teamId);
      return team ? `Team: ${team.name}` : `Team (${teamId})`;
    }
    const person = people.effectivePeople?.find((p) => p.id === assigneeKey || p.name === assigneeKey);
    return person ? person.name : assigneeKey;
  };

  const resolveCategoryChipMeta = (catKey: string): { label: string; color: string } => {
    if (catKey === UNCATEGORIZED_CATEGORY_FILTER) return { label: "Uncategorized", color: "#64748B" };
    const found = categoryFilter?.categoryOptions.find((c) => c.key === catKey);
    return found ? { label: found.label, color: found.color } : { label: catKey, color: "#F43F5E" };
  };

  const resolveFlagLabel = (flagId: string): string =>
    TASK_FLAG_OPTIONS.find((f) => f.id === flagId)?.label || flagId;

  const resolvePriorityLabel = (prioId: string): string =>
    prioId === NO_PRIORITY_KEY ? "No Priority" : getTaskPriorityMeta(prioId).label;

  const activeFilterChips = (
    <>
      {isDateActive && (
        <div className="toolbar-filter-chip" title={t("toolbar.activeDateFilterTitle")}>
          <Calendar size={10} style={{ color: "#38BDF8" }} />
          <span>
            {(() => {
              const scope =
                dateFilter.dateFilterMode === "today"
                  ? `Today (${getTodayISODate()})`
                  : dateFilter.dateFilterMode === "week"
                  ? "This Week"
                  : dateFilter.dateFilterMode === "overdue"
                  ? "Overdue"
                  : dateFilter.dateFilterMode === "date"
                  ? dateFilter.dateFilterValue || "Selected Date"
                  : dateFilter.dateFilterMode === "range"
                  ? `${dateFilter.dateFilterRangeStart || "Start"} → ${dateFilter.dateFilterRangeEnd || "End"}`
                  : "Date";
              return typeof dateFilter.matchingTasksCount === "number" && !hideCounts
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
            aria-label={t("toolbar.clearDateFilter")}
          >
            <X size={10} />
          </button>
        </div>
      )}

      {personFilterLabel && (
        <div
          className={`toolbar-filter-chip${isPersonSorting ? " is-sort" : ""}`}
          title={isPersonSorting ? "Active assignee sort - click to reset" : "Active assignee or team filter - click to clear"}
        >
          {isPersonSorting ? (
            <ArrowUpDown size={10} style={{ color: "var(--jantt-accent)" }} />
          ) : (
            <Users size={10} style={{ color: "#38BDF8" }} />
          )}
          <span>{personFilterLabel}</span>
          <button
            type="button"
            onClick={() => people.setSelectedPersonFilter?.("all")}
            aria-label={isPersonSorting ? "Remove assignee sort" : "Remove person filter"}
          >
            <X size={10} />
          </button>
        </div>
      )}

      {categoryFilter && categoryFilter.activeCategoriesMeta.length > 0 && categoryFilter.activeCategoriesMeta.map((meta) => (
        <div key={meta.key} className="toolbar-filter-chip" title={`Active worksheet category filter (${meta.label}) - click to clear`}>
          <Tag size={10} style={{ color: meta.color }} />
          <span>{t("rules.categoryPrefix")} {meta.label}</span>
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

      {/* Positive Attribute Filter Chips */}
      {attributeFilter && attributeFilter.attributeFilter.statuses.map((stId) => {
        const meta = statusMetaOf(stId);
        return (
          <div key={`attr-st-${stId}`} className="toolbar-filter-chip" title={`Active status filter (${meta.label})`}>
            <span className="toolbar-cat-dot" style={{ background: meta.color }} aria-hidden="true" />
            <span>{t("health.audit.statusBold")} {meta.label}</span>
            <button
              type="button"
              onClick={() => attributeFilter.toggleStatusFilter(stId)}
              aria-label={`Remove status filter: ${meta.label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {attributeFilter && attributeFilter.attributeFilter.priorities.map((prioId) => {
        const label = resolvePriorityLabel(prioId);
        const color = prioId === NO_PRIORITY_KEY ? "#64748B" : getTaskPriorityMeta(prioId).color;
        return (
          <div key={`attr-pr-${prioId}`} className="toolbar-filter-chip" title={`Active priority filter (${label})`}>
            <span className="toolbar-cat-dot" style={{ background: color }} aria-hidden="true" />
            <span>{t("rules.priorityPrefix")} {label}</span>
            <button
              type="button"
              onClick={() => attributeFilter.togglePriorityFilter(prioId)}
              aria-label={`Remove priority filter: ${label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {attributeFilter && attributeFilter.attributeFilter.flags.map((flagId) => {
        const label = resolveFlagLabel(flagId);
        return (
          <div key={`attr-fl-${flagId}`} className="toolbar-filter-chip" title={`Active attribute filter (${label})`}>
            <SlidersHorizontal size={10} style={{ color: "#8B5CF6" }} />
            <span>{t("rules.attributePrefix")} {label}</span>
            <button
              type="button"
              onClick={() => attributeFilter.toggleFlagFilter(flagId)}
              aria-label={`Remove attribute filter: ${label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {attributeFilter && attributeFilter.attributeFilter.tags.map((tag) => (
        <div key={`attr-tag-${tag}`} className="toolbar-filter-chip" title={`Active tag filter (#${tag})`}>
          <Tag size={10} style={{ color: "#8B5CF6" }} />
          <span>{t("rules.tagPrefix")}{tag}</span>
          <button
            type="button"
            onClick={() => attributeFilter.toggleTagFilter(tag)}
            aria-label={`Remove tag filter: ${tag}`}
          >
            <X size={10} />
          </button>
        </div>
      ))}
      {attributeFilter && attributeFilter.attributeFilter.phases.map((phase) => (
        <div key={`attr-ph-${phase}`} className="toolbar-filter-chip" title={`Active phase filter (${phase})`}>
          <Layers size={10} style={{ color: "#8B5CF6" }} />
          <span>{t("rules.phasePrefix")} {phase}</span>
          <button
            type="button"
            onClick={() => attributeFilter.togglePhaseFilter(phase)}
            aria-label={`Remove phase filter: ${phase}`}
          >
            <X size={10} />
          </button>
        </div>
      ))}
      {attributeFilter && attributeFilter.attributeFilter.customFields.map((rule) => (
        <div key={`attr-cf-${rule.key}`} className="toolbar-filter-chip" title={`Active custom field filter (${rule.key})`}>
          <SlidersHorizontal size={10} style={{ color: "#8B5CF6" }} />
          <span>
            {rule.key}
            {rule.values.length > 0 ? `: ${rule.values.join(", ")}` : " (any)"}
          </span>
          <button
            type="button"
            onClick={() => attributeFilter.removeCustomFieldFilter(rule.key)}
            aria-label={`Remove custom field filter: ${rule.key}`}
          >
            <X size={10} />
          </button>
        </div>
      ))}

      {/* Active Exclusion Chips (distinct rose negative filter badges) */}
      {exclusions && exclusions.exclusions.categories.map((catKey) => {
        const meta = resolveCategoryChipMeta(catKey);
        return (
          <div key={`excl-cat-${catKey}`} className="toolbar-filter-chip is-exclusion" title={`Excluding category: ${meta.label}`}>
            <Ban size={10} aria-hidden="true" />
            <span>{t("rules.excludeCategory")} {meta.label}</span>
            <button
              type="button"
              onClick={() => exclusions.toggleExcludedCategory(catKey)}
              aria-label={`Remove category exclusion: ${meta.label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {exclusions && exclusions.exclusions.assignees.map((assigneeKey) => {
        const label = resolveAssigneeChipLabel(assigneeKey);
        return (
          <div key={`excl-asg-${assigneeKey}`} className="toolbar-filter-chip is-exclusion" title={`Excluding assignee: ${label}`}>
            <Ban size={10} aria-hidden="true" />
            <span>{t("rules.excludePrefix")} {label}</span>
            <button
              type="button"
              onClick={() => exclusions.toggleExcludedAssignee(assigneeKey)}
              aria-label={`Remove assignee exclusion: ${label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {exclusions && exclusions.exclusions.attributes.statuses.map((stId) => {
        const meta = statusMetaOf(stId);
        return (
          <div key={`excl-st-${stId}`} className="toolbar-filter-chip is-exclusion" title={`Excluding status: ${meta.label}`}>
            <Ban size={10} aria-hidden="true" />
            <span>{t("rules.excludeStatus")} {meta.label}</span>
            <button
              type="button"
              onClick={() => exclusions.toggleExcludedStatus(stId)}
              aria-label={`Remove status exclusion: ${meta.label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {exclusions && exclusions.exclusions.attributes.priorities.map((prioId) => {
        const label = resolvePriorityLabel(prioId);
        return (
          <div key={`excl-pr-${prioId}`} className="toolbar-filter-chip is-exclusion" title={`Excluding priority: ${label}`}>
            <Ban size={10} aria-hidden="true" />
            <span>{t("rules.excludePriority")} {label}</span>
            <button
              type="button"
              onClick={() => exclusions.toggleExcludedPriority(prioId)}
              aria-label={`Remove priority exclusion: ${label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {exclusions && exclusions.exclusions.attributes.flags.map((flagId) => {
        const label = resolveFlagLabel(flagId);
        return (
          <div key={`excl-fl-${flagId}`} className="toolbar-filter-chip is-exclusion" title={`Excluding attribute: ${label}`}>
            <Ban size={10} aria-hidden="true" />
            <span>{t("rules.excludePrefix")} {label}</span>
            <button
              type="button"
              onClick={() => exclusions.toggleExcludedFlag(flagId)}
              aria-label={`Remove attribute exclusion: ${label}`}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {exclusions && exclusions.exclusions.attributes.tags.map((tag) => (
        <div key={`excl-tag-${tag}`} className="toolbar-filter-chip is-exclusion" title={`Excluding tag: #${tag}`}>
          <Ban size={10} aria-hidden="true" />
          <span>{t("rules.excludeTag")}{tag}</span>
          <button
            type="button"
            onClick={() => exclusions.toggleExcludedTag(tag)}
            aria-label={`Remove tag exclusion: ${tag}`}
          >
            <X size={10} />
          </button>
        </div>
      ))}
      {exclusions && exclusions.exclusions.attributes.phases.map((phase) => (
        <div key={`excl-ph-${phase}`} className="toolbar-filter-chip is-exclusion" title={`Excluding phase: ${phase}`}>
          <Ban size={10} aria-hidden="true" />
          <span>{t("rules.excludePhase")} {phase}</span>
          <button
            type="button"
            onClick={() => exclusions.toggleExcludedPhase(phase)}
            aria-label={`Remove phase exclusion: ${phase}`}
          >
            <X size={10} />
          </button>
        </div>
      ))}
      {exclusions && exclusions.exclusions.attributes.customFields.map((rule) => (
        <div key={`excl-cf-${rule.key}`} className="toolbar-filter-chip is-exclusion" title={`Excluding custom field: ${rule.key}`}>
          <Ban size={10} aria-hidden="true" />
          <span>
            {t("rules.exclude")} {rule.key}
            {rule.values.length > 0 ? `: ${rule.values.join(", ")}` : " (any)"}
          </span>
          <button
            type="button"
            onClick={() => exclusions.removeExcludedCustomField(rule.key)}
            aria-label={`Remove custom field exclusion: ${rule.key}`}
          >
            <X size={10} />
          </button>
        </div>
      ))}
      {exclusions && isTaskDateScopeActive(exclusions.exclusions.dateScope) && (
        <div className="toolbar-filter-chip is-exclusion" title={t("rules.excludingDates")}>
          <Ban size={10} aria-hidden="true" />
          <span>
            {t("rules.excludeDates")}{" "}
            {exclusions.exclusions.dateScope.mode === "today"
              ? "Today"
              : exclusions.exclusions.dateScope.mode === "week"
              ? "This Week"
              : exclusions.exclusions.dateScope.mode === "overdue"
              ? "Overdue"
              : exclusions.exclusions.dateScope.mode === "date"
              ? exclusions.exclusions.dateScope.date
              : `${exclusions.exclusions.dateScope.rangeStart || "Start"} → ${exclusions.exclusions.dateScope.rangeEnd || "End"}`}
          </span>
          <button
            type="button"
            onClick={exclusions.clearExcludedDateScope}
            aria-label={t("rules.removeDateExclusion")}
          >
            <X size={10} />
          </button>
        </div>
      )}

      {activeTaskSortLabel && viewport && (
        <div className="toolbar-filter-chip is-sort" title={t("rules.sortActiveHint")}>
          <ArrowUpDown size={10} style={{ color: "var(--jantt-accent)" }} />
          <span>{t("rules.sortedPrefix")} {activeTaskSortLabel}</span>
          {!readOnly && onApplyTaskSortOrder && (
            <button
              type="button"
              className="toolbar-filter-chip-action"
              onClick={onApplyTaskSortOrder}
              title={t("rules.applyOrderHint")}
            >
              {t("rules.applyOrder")}
            </button>
          )}
          <button
            type="button"
            onClick={() => viewport.setTaskSort(null)}
            aria-label={t("rules.clearSort")}
          >
            <X size={10} />
          </button>
        </div>
      )}

      {isCompletedActive && (
        <div className="toolbar-filter-chip" title={t("toolbar.completedFilterTitle")}>
          <CheckCircle2 size={10} style={{ color: dateFilter.completedFilterMode === "filter" ? "#EF4444" : "#F59E0B" }} />
          <span>{t("toolbar.completedChip", {
            mode: dateFilter.completedFilterMode === "filter" ? t("toolbar.completedHidden") : t("toolbar.completedDimmed")
          })}</span>
          <button
            type="button"
            onClick={() => dateFilter.setCompletedFilterMode?.("show")}
            aria-label={t("toolbar.resetCompleted")}
          >
            <X size={10} />
          </button>
        </div>
      )}

      {isBehaviorActive && (
        <div className="toolbar-filter-chip" title={t("toolbar.nonMatchingTitle")}>
          <EyeOff size={10} style={{ color: "#818CF8" }} />
          <span>{t("toolbar.nonMatchingHidden")}</span>
          <button
            type="button"
            onClick={() => dateFilter.setDateFilterBehavior("dim")}
            aria-label={t("toolbar.resetNonMatching")}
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
          title={t("toolbar.clearAllTitle")}
        >
          <RotateCcw size={11} />
          <span>{t("toolbar.clearAll")}</span>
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
                    aria-label={showTaskSidebar ? t("toolbar.splitViewAria") : t("toolbar.timelineOnlyAria")}
                    aria-pressed={showTaskSidebar}
                    title={showTaskSidebar ? t("toolbar.splitViewAria") : t("toolbar.timelineOnlyAria")}
                  >
                    {showTaskSidebar ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
                  </button>
                )}
                {onJumpToToday && (
                  <button
                    type="button"
                    className="toolbar-today-jump-btn mobile-toolbar-today-btn"
                    onClick={onJumpToToday}
                    title={t("toolbar.jumpToToday")}
                    aria-label={t("toolbar.jumpToToday")}
                  >
                    <Crosshair size={16} style={{ color: "#EF4444" }} aria-hidden="true" />
                    <span className="mobile-today-label">{t("timeline.today")}</span>
                  </button>
                )}
                {activeView === "gantt" && viewport && (
                  <select className="mobile-scale-picker" aria-label={t("toolbar.timelineScale")} value={viewport.currentScale}
                    onChange={event => {
                      viewport.setCurrentDayWidth(undefined);
                      viewport.setCurrentScale(event.target.value as TimeScale);
                    }}>
                    {(["minute", "hour", "day", "week", "month", "quarter", "year"] as const).map(scale =>
                      <option key={scale} value={scale}>{t(SCALE_LABEL_KEYS[scale])}</option>)}
                  </select>
                )}
                <div className="mobile-toolbar-actions">
                  {activeView === "gantt" && viewport && (
                    <button
                      type="button"
                      className={`mobile-toolbar-icon-btn mobile-toolbar-critical-btn${viewport.showCriticalPath ? " is-active is-critical-active" : ""}`}
                      onClick={() => {
                        setIsFilterPopoverOpen(false);
                        setIsSettingsPopoverOpen(false);
                        if (!viewport.showCriticalPath) {
                          viewport.setShowCriticalPath(true);
                          setIsCriticalPopoverOpen(true);
                        } else {
                          setIsCriticalPopoverOpen((open) => !open);
                        }
                        triggerHaptic("success");
                      }}
                      aria-label={t("toolbar.toggleCriticalPath")}
                      aria-pressed={viewport.showCriticalPath}
                      aria-expanded={isCriticalPopoverOpen}
                      aria-haspopup="dialog"
                      title={`Highlight Critical Path${criticalCount > 0 && !hideCounts ? ` (${criticalCount} tasks)` : ""}`}
                    >
                      <Zap size={15} strokeWidth={2.2} className="toolbar-critical-icon" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    ref={filterTriggerRef}
                    type="button"
                    className={`mobile-toolbar-icon-btn ${totalMobileFilterBadge ? "is-active" : ""}${isExclusionActive ? " has-exclusions" : ""}`}
                    onClick={() => setIsFilterPopoverOpen((open) => !open)}
                    aria-label={t("toolbar.filters")}
                    aria-expanded={isFilterPopoverOpen}
                    aria-haspopup="dialog"
                  >
                    <Filter size={16} /><span className="phone-toolbar-label">{t("toolbar.filter")}</span>
                    {totalMobileFilterBadge > 0 && <span className="mobile-toolbar-badge">{totalMobileFilterBadge}</span>}
                  </button>
                  {viewport && (
                    <button
                      ref={settingsTriggerRef}
                      type="button"
                      className={`mobile-toolbar-icon-btn ${isSettingsPopoverOpen ? "is-active" : ""}`}
                      onClick={() => setIsSettingsPopoverOpen((open) => !open)}
                      aria-label={t("toolbar.chartSettings")}
                      aria-expanded={isSettingsPopoverOpen}
                      aria-haspopup="dialog"
                    >
                      <SettingsIcon size={16} /><span className="phone-toolbar-label">{t("toolbar.settings")}</span>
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
                      placeholder={t("toolbar.searchTasks")}
                      aria-label={t("toolbar.searchAriaShort")}
                      value={searchQuery}
                      onChange={(e) => onSearchChange(e.target.value)}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="toolbar-search-clear"
                        onClick={() => onSearchChange("")}
                        title={t("toolbar.clearSearch")}
                        aria-label={t("toolbar.clearSearch")}
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                )}
                <button
                  ref={filterTriggerRef}
                  type="button"
                  className={`mobile-toolbar-icon-btn ${totalMobileFilterBadge ? "is-active" : ""}${isExclusionActive ? " has-exclusions" : ""}`}
                  onClick={() => setIsFilterPopoverOpen((open) => !open)}
                  aria-label={t("toolbar.filters")}
                  aria-expanded={isFilterPopoverOpen}
                  aria-haspopup="dialog"
                >
                  <Filter size={15} />
                  {totalMobileFilterBadge > 0 && <span className="mobile-toolbar-badge">{totalMobileFilterBadge}</span>}
                </button>
              </>
            )}

            {activeView === "summary" && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: "8px" }}>
                <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--jantt-text-muted)" }}>
                  {hideCounts ? t("view.projectHealthNoCount") : t("view.projectHealth", { count: liveTaskCount })}
                </span>
                <button
                  ref={filterTriggerRef}
                  type="button"
                  className={`toolbar-btn ${totalMobileFilterBadge > 0 ? "is-active" : ""}${isExclusionActive ? " is-exclusion-active" : ""}`}
                  onClick={() => setIsFilterPopoverOpen((open) => !open)}
                  aria-label={t("toolbar.filters")}
                  aria-expanded={isFilterPopoverOpen}
                  aria-haspopup="dialog"
                >
                  <Filter size={12} />
                  <span>{t("toolbar.filters")}</span>
                  {totalMobileFilterBadge > 0 && (
                    <span className={`toolbar-badge-count${isExclusionActive && totalActiveFiltersCount === 0 ? " is-exclude" : ""}`}>
                      {totalMobileFilterBadge}
                    </span>
                  )}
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
            title={t("toolbar.addTaskTitle")}
          >
            <Plus size={13} strokeWidth={2.5} />
            <span>{t("toolbar.addTask")}</span>
          </button>
        )}

        {/* Unified Search Input Box */}
        {onSearchChange && (
          <div className="toolbar-search-box">
            <Search size={12} className="toolbar-search-icon" />
            <input
              type="text"
              className="toolbar-search-input"
              placeholder={hideCounts ? t("toolbar.searchNoCount") : t("toolbar.searchCount", { count: liveTaskCount })}
              aria-label={t("toolbar.searchAria")}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="toolbar-search-clear"
                onClick={() => onSearchChange("")}
                title={t("toolbar.clearSearch")}
                aria-label={t("toolbar.clearSearch")}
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
              title={t("view.jumpToTodayTitle")}
            >
              <Crosshair size={12} style={{ color: "#EF4444" }} />
              <span>{t("common.today")}</span>
            </button>
          )}
          {activeView === "gantt" && (
            <div className="toolbar-scale-group" role="group" aria-label={t("view.scalePresets")}>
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
                  title={t("view.switchScale", { scale: t(SCALE_LABEL_KEYS[s]) })}
                >
                  {t(SCALE_LABEL_KEYS[s])}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────────
          ZONE 3: RIGHT (Grouped Filters, Exclusions & Viewport Settings)
          ───────────────────────────────────────────────────────────────────────────── */}
      <div className="view-toolbar-right">
        {activeView === "gantt" && viewport && (
          <div className="toolbar-popover-container">
            {!isMobile && (
              <div
                ref={criticalTriggerRef}
                className={`toolbar-critical-group${viewport.showCriticalPath ? " is-active" : ""}`}
              >
                <button
                  type="button"
                  className={`toolbar-critical-btn${viewport.showCriticalPath ? " is-active" : ""}`}
                  onClick={() => {
                    setIsFilterPopoverOpen(false);
                    setIsExclusionsPopoverOpen(false);
                    setIsSettingsPopoverOpen(false);
                    if (viewport.showCriticalPath) {
                      viewport.setShowCriticalPath(false);
                      setIsCriticalPopoverOpen(false);
                    } else {
                      viewport.setShowCriticalPath(true);
                      setIsCriticalPopoverOpen(true);
                    }
                  }}
                  aria-pressed={viewport.showCriticalPath}
                  aria-label={t("toolbar.toggleCriticalPath")}
                  title={
                    criticalCount > 0 && !hideCounts
                      ? t(criticalCount === 1 ? "rules.criticalPathHintCountOne" : "rules.criticalPathHintCount", { count: criticalCount })
                      : t("rules.criticalPathHint")
                  }
                >
                  <Zap size={13} strokeWidth={2.2} className="toolbar-critical-icon" aria-hidden="true" />
                  <span>{t("canvas.criticalPath")}</span>
                  {viewport.showCriticalPath && viewport.hideNonCriticalTasks && (
                    <EyeOff size={11} className="toolbar-critical-hide-indicator" aria-label={t("rules.nonCriticalHidden")} />
                  )}
                  {criticalCount > 0 && !hideCounts && <span className="toolbar-critical-count">{criticalCount}</span>}
                </button>
                <button
                  type="button"
                  className={`toolbar-critical-chevron-btn${viewport.showCriticalPath ? " is-active" : ""}${isCriticalPopoverOpen ? " is-open" : ""}`}
                  onClick={() => {
                    setIsFilterPopoverOpen(false);
                    setIsExclusionsPopoverOpen(false);
                    setIsSettingsPopoverOpen(false);
                    setIsCriticalPopoverOpen((prev) => !prev);
                  }}
                  aria-label={t("rules.criticalOptions")}
                  aria-expanded={isCriticalPopoverOpen}
                  aria-haspopup="dialog"
                  title={t("rules.criticalOptionsTitle")}
                >
                  <ChevronDown size={11} className={`toolbar-chevron ${isCriticalPopoverOpen ? "is-open" : ""}`} />
                </button>
              </div>
            )}

            {isCriticalPopoverOpen && (
              <ToolbarPanel mobile={isMobile} title={t("canvas.criticalPath")} onClose={() => setIsCriticalPopoverOpen(false)}>
                <div
                  ref={criticalPopoverRef}
                  className="toolbar-popover-card toolbar-critical-popover"
                  role={isMobile ? undefined : "dialog"}
                  aria-label={isMobile ? undefined : t("rules.criticalOptions")}
                >
                  <div className="toolbar-popover-header">
                    <div className="toolbar-popover-title">
                      <Zap size={13} strokeWidth={2.2} className="toolbar-critical-icon" aria-hidden="true" />
                      <span>{t("canvas.criticalPath")}</span>
                      {criticalCount > 0 && !hideCounts && <span className="toolbar-critical-count">{criticalCount}</span>}
                    </div>
                    <button
                      type="button"
                      className="toolbar-popover-close"
                      onClick={() => setIsCriticalPopoverOpen(false)}
                      aria-label={t("rules.closeCriticalOptions")}
                    >
                      <X size={15} />
                    </button>
                  </div>

                  <div className="toolbar-popover-body">
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>{t("rules.otherTasks")}</span>
                      </div>
                      <div
                        className="toolbar-segmented-control"
                        role="group"
                        aria-label={t("rules.nonCriticalVisibility")}
                      >
                        <Segment
                          active={Boolean(viewport.showCriticalPath && !viewport.hideNonCriticalTasks)}
                          onClick={() => {
                            viewport.setShowCriticalPath(true);
                            viewport.setHideNonCriticalTasks?.(false);
                          }}
                          title={t("rules.keepTasksHint")}
                        >
                          <Eye size={11} />
                          <span>{t("rules.keepTasks")}</span>
                        </Segment>
                        <Segment
                          active={Boolean(viewport.showCriticalPath && viewport.hideNonCriticalTasks)}
                          onClick={() => {
                            viewport.setShowCriticalPath(true);
                            viewport.setHideNonCriticalTasks?.(true);
                          }}
                          title={t("rules.hideOtherTasksHint")}
                        >
                          <EyeOff size={11} />
                          <span>{t("rules.hideOtherTasks")}</span>
                        </Segment>
                      </div>
                      <p className="toolbar-autocolor-caption">
                        {viewport.showCriticalPath && viewport.hideNonCriticalTasks
                          ? hideCounts
                            ? "Showing only the critical tasks determining project finish date."
                            : `Showing only the ${criticalCount} critical ${criticalCount === 1 ? "task" : "tasks"} determining project finish date.`
                          : "Highlighting critical tasks while keeping all other tasks visible for context."}
                      </p>
                    </div>
                  </div>

                  {viewport.showCriticalPath && (
                    <div className="toolbar-popover-footer">
                      <button
                        type="button"
                        className="toolbar-popover-reset-btn"
                        onClick={() => {
                          viewport.setShowCriticalPath(false);
                          setIsCriticalPopoverOpen(false);
                        }}
                      >
                        <X size={11} />
                        <span>{t("rules.disableCriticalPath")}</span>
                      </button>
                    </div>
                  )}
                </div>
              </ToolbarPanel>
            )}
          </div>
        )}
        <div className="toolbar-action-cluster">
        {/* Filters Popover Trigger (desktop only; mobile trigger sits in .mobile-toolbar-row) */}
        <div className="toolbar-popover-container">
          {!isMobile && (
          <button
            ref={filterTriggerRef}
            type="button"
            className={`toolbar-btn ${totalActiveFiltersCount > 0 ? "is-active" : ""}`}
            onClick={() => {
              setIsExclusionsPopoverOpen(false);
              setIsSettingsPopoverOpen(false);
              setIsCriticalPopoverOpen(false);
              setIsFilterPopoverOpen((prev) => !prev);
            }}
            aria-expanded={isFilterPopoverOpen}
            aria-haspopup="dialog"
            title={t("toolbar.filtersConfigureTitle")}
          >
            <Filter size={12} />
            <span>{t("toolbar.filters")}</span>
            {totalActiveFiltersCount > 0 && (
              <span className="toolbar-badge-count">{totalActiveFiltersCount}</span>
            )}
            <ChevronDown size={11} className={`toolbar-chevron ${isFilterPopoverOpen ? "is-open" : ""}`} />
          </button>
          )}

          {/* Grouped Filter Popover Card */}
          {isFilterPopoverOpen && (
            <ToolbarPanel mobile={isMobile} title={isMobile && mobileFilterTab === "exclude" ? t("rules.exclusions") : t("toolbar.filters")} onClose={() => setIsFilterPopoverOpen(false)}>
            <div
              ref={filterPopoverRef}
              className="toolbar-popover-card"
              role={isMobile ? undefined : "dialog"}
              aria-label={isMobile ? undefined : t("toolbar.filterSettingsAria")}
            >
              <div className="toolbar-popover-header">
                <div className="toolbar-popover-title">
                  {isMobile && mobileFilterTab === "exclude" ? (
                    <>
                      <Ban size={13} style={{ color: "#F43F5E" }} />
                      <span>{t("rules.exclusions")}</span>
                    </>
                  ) : (
                    <>
                      <SlidersHorizontal size={13} style={{ color: "#0284C7" }} />
                      <span>{t("toolbar.filterSettingsAria")}</span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="toolbar-popover-close"
                  onClick={() => setIsFilterPopoverOpen(false)}
                  aria-label={t("toolbar.closeFilters")}
                >
                  <X size={16} />
                </button>
              </div>

              {isMobile && exclusions && (
                <div className="toolbar-popover-mode-bar">
                  <div className="toolbar-segmented-control" role="tablist" aria-label={t("rules.filterMode")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mobileFilterTab === "include"}
                      className={`toolbar-segmented-btn${mobileFilterTab === "include" ? " is-active" : ""}`}
                      onClick={() => setMobileFilterTab("include")}
                    >
                      <Filter size={11} />
                      <span>{t("rules.include")}</span>
                      {totalActiveFiltersCount > 0 && (
                        <span className="toolbar-tab-mini-count">{totalActiveFiltersCount}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mobileFilterTab === "exclude"}
                      className={`toolbar-segmented-btn${mobileFilterTab === "exclude" ? " is-active is-danger" : ""}`}
                      onClick={() => setMobileFilterTab("exclude")}
                    >
                      <Ban size={11} style={{ color: mobileFilterTab === "exclude" ? "#F43F5E" : undefined }} />
                      <span>{t("rules.exclusions")}</span>
                      {activeExclusionCount > 0 && (
                        <span className="toolbar-tab-mini-count is-exclude">{activeExclusionCount}</span>
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="toolbar-popover-body">
              {isMobile && exclusions && mobileFilterTab === "exclude" ? (
                <ExclusionsPanel
                  exclusions={exclusions}
                  categoryFilter={categoryFilter}
                  people={people}
                  attributeFilter={attributeFilter}
                  dateFilter={dateFilter}
                  tasks={tasks}
                  liveTaskCount={liveTaskCount}
                  excludedTasksCount={dateFilter.excludedTasksCount ?? 0}
                  assigneeCounts={assigneeCounts}
                  unassignedCount={unassignedCount}
                  hideCounts={hideCounts}
                />
              ) : (
              <>
              {/* Group 1: Time Scope / Date Presets */}
              {(() => {
                const hasDateConflict = Boolean(
                  exclusions &&
                    doesDateFilterOverlapExclusions(
                      dateFilter.dateFilterMode,
                      dateFilter.dateFilterValue,
                      dateFilter.dateFilterRangeStart,
                      dateFilter.dateFilterRangeEnd,
                      exclusions.exclusions.dateScope
                    )
                );
                return (
              <div className="toolbar-popover-section">
                <div className="toolbar-popover-label">
                  <Calendar size={12} style={{ color: "#38BDF8" }} />
                  <span>{t("toolbar.timeScope")}</span>
                  {isDateActive && (
                    <button
                      type="button"
                      className="toolbar-popover-clear-btn"
                      style={{ marginLeft: "auto" }}
                      onClick={() => {
                        dateFilter.setDateFilterMode("all");
                        dateFilter.setDateFilterRangeStart("");
                        dateFilter.setDateFilterRangeEnd("");
                      }}
                    >
                      {t("health.budget.clear")}
                    </button>
                  )}
                </div>
                <div className="toolbar-segmented-control is-grid-3" role="group" aria-label={t("toolbar.datePresets")}>
                  <Segment active={dateFilter.dateFilterMode === "all"}
                    onClick={() => dateFilter.setDateFilterMode("all")}
                    title={t("toolbar.allTasksTitle")}
                  >
                    {t("common.all")}
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "today"}
                    conflict={hasDateConflict}
                    onClick={() => dateFilter.setDateFilterMode("today")}
                    title={t("toolbar.todayFilterTitle", { date: getTodayISODate() })}
                  >
                    {t("common.today")}
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "week"}
                    conflict={hasDateConflict}
                    onClick={() => dateFilter.setDateFilterMode("week")}
                    title={t("toolbar.thisWeekTitle")}
                  >
                    {t("common.thisWeek")}
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "overdue"}
                    conflict={hasDateConflict}
                    onClick={() => dateFilter.setDateFilterMode("overdue")}
                    title={t("rules.filterOverdue")}
                  >
                    {t("rules.overdue")}
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "date"}
                    conflict={hasDateConflict}
                    onClick={() => {
                      if (dateFilter.dateFilterMode === "date") {
                        dateFilter.setDateFilterMode("all");
                      } else {
                        dateFilter.setDateFilterMode("date");
                        if (!dateFilter.dateFilterValue) dateFilter.setDateFilterValue(getTodayISODate());
                      }
                    }}
                    title={t("rules.filterActiveDate")}
                  >
                    {t("toolbar.date")}
                  </Segment>
                  <Segment active={dateFilter.dateFilterMode === "range"}
                    conflict={hasDateConflict}
                    onClick={() => {
                      if (dateFilter.dateFilterMode === "range") {
                        dateFilter.setDateFilterMode("all");
                      } else {
                        dateFilter.setDateFilterMode("range");
                        if (!dateFilter.dateFilterRangeStart) dateFilter.setDateFilterRangeStart(getTodayISODate());
                      }
                    }}
                    title={t("toolbar.customRangeTitle")}
                  >
                    {t("common.custom")}
                  </Segment>
                </div>
                {hasDateConflict && (
                  <div className="toolbar-conflict-hint" role="note" style={{ marginTop: "6px" }}>
                    {t("rules.filterDateConflict")}
                  </div>
                )}

                {dateFilter.dateFilterMode === "date" && (
                  <div className="toolbar-popover-date-row" style={{ marginTop: "6px" }}>
                    <input
                      type="date"
                      className="toolbar-date-input"
                      value={dateFilter.dateFilterValue}
                      onChange={(e) => dateFilter.setDateFilterValue(e.target.value)}
                      title={t("rules.specificDate")}
                      aria-label={t("rules.specificDateAria")}
                    />
                  </div>
                )}

                {/* Conditional Date Range Inputs inside Popover */}
                {dateFilter.dateFilterMode === "range" && (
                  <div className="toolbar-popover-date-row" style={{ marginTop: "6px" }}>
                    <input
                      type="date"
                      className="toolbar-date-input"
                      value={dateFilter.dateFilterRangeStart}
                      onChange={(e) => dateFilter.setDateFilterRangeStart(e.target.value)}
                      title={t("toolbar.rangeStartTitle")}
                      aria-label={t("toolbar.rangeStart")}
                    />
                    <span className="toolbar-date-sep" aria-hidden="true">→</span>
                    <input
                      type="date"
                      className="toolbar-date-input"
                      value={dateFilter.dateFilterRangeEnd}
                      onChange={(e) => dateFilter.setDateFilterRangeEnd(e.target.value)}
                      title={t("toolbar.rangeEndTitle")}
                      aria-label={t("toolbar.rangeEnd")}
                    />
                  </div>
                )}
              </div>
                );
              })()}

              <div className="toolbar-popover-divider" />

              {/* Band 2: Filter By — Progressive Rule Builder (mirrors Exclusions -> Exclude By) */}
              {(() => {
                const filterCriteriaCount =
                  (isPersonActive ? 1 : 0) +
                  (categoryFilter?.selectedCategories.length || 0) +
                  (attributeFilter?.activeAttributeRuleCount || 0);
                const canFilterPeople = typeof people.setSelectedPersonFilter === "function";
                const hasAssigneeConflict = Boolean(
                  canFilterPeople &&
                    (exclusions?.exclusions.assignees || []).some((key) =>
                      isAssigneeKeyConflictingWithPersonFilter(key, people.selectedPersonFilter, people.effectivePeople)
                    )
                );
                const hasCategoryConflict = Boolean(
                  exclusions &&
                    categoryFilter?.selectedCategories.some((k) => exclusions.exclusions.categories.includes(k))
                );
                const categoryOptions: SearchablePickerOption[] = categoryFilter
                  ? [
                      ...categoryFilter.categoryOptions.map((cat): SearchablePickerOption => {
                        const excluded = Boolean(exclusions?.exclusions.categories.includes(cat.key));
                        const active = categoryFilter.selectedCategories.includes(cat.key);
                        return {
                          key: cat.key,
                          label: cat.label,
                          color: cat.color,
                          count: cat.count,
                          oppositeBadge: excluded ? "Excluded" : null,
                          conflict: active && excluded
                        };
                      }),
                      ...(categoryFilter.uncategorizedCount > 0
                        ? [
                            {
                              key: UNCATEGORIZED_CATEGORY_FILTER,
                              label: "Uncategorized",
                              color: "#64748B",
                              count: categoryFilter.uncategorizedCount,
                              oppositeBadge: exclusions?.exclusions.categories.includes(UNCATEGORIZED_CATEGORY_FILTER)
                                ? ("Excluded" as const)
                                : null,
                              conflict: Boolean(
                                categoryFilter.selectedCategories.includes(UNCATEGORIZED_CATEGORY_FILTER) &&
                                  exclusions?.exclusions.categories.includes(UNCATEGORIZED_CATEGORY_FILTER)
                              )
                            }
                          ]
                        : [])
                    ]
                  : [];

                return (
                  <TaskRuleBuilder
                    mode="include"
                    activeCount={filterCriteriaCount}
                    hideCounts={hideCounts}
                    onClearAll={() => {
                      if (isPersonActive && canFilterPeople) people.setSelectedPersonFilter("all");
                      categoryFilter?.clearCategoryFilter();
                      attributeFilter?.clearAttributeFilter();
                    }}
                    includePeople={
                      canFilterPeople
                        ? {
                            people,
                            assigneeCounts,
                            unassignedCount,
                            isPersonActive,
                            hasConflict: hasAssigneeConflict,
                            onSelectSortAssignee: () => viewport?.setTaskSort?.(null)
                          }
                        : undefined
                    }
                    category={
                      categoryFilter && categoryOptions.length > 0
                        ? {
                            options: categoryOptions,
                            selectedKeys: categoryFilter.selectedCategories,
                            onToggle: categoryFilter.toggleCategoryFilter,
                            onClear: categoryFilter.clearCategoryFilter,
                            liveTaskCount,
                            hasConflict: hasCategoryConflict
                          }
                        : undefined
                    }
                    attributes={
                      attributeFilter
                        ? {
                            value: attributeFilter.attributeFilter,
                            opposite: exclusions?.exclusions.attributes,
                            summary: attributeFilter.attributeSummary,
                            onToggleStatus: attributeFilter.toggleStatusFilter,
                            onTogglePriority: attributeFilter.togglePriorityFilter,
                            onToggleFlag: attributeFilter.toggleFlagFilter,
                            onToggleTag: attributeFilter.toggleTagFilter,
                            onTogglePhase: attributeFilter.togglePhaseFilter,
                            onToggleCustomFieldValue: attributeFilter.toggleCustomFieldValueFilter,
                            onToggleCustomFieldPresence: attributeFilter.toggleCustomFieldPresenceFilter,
                            onRemoveCustomField: attributeFilter.removeCustomFieldFilter,
                            onClear: attributeFilter.clearAttributeFilter
                          }
                        : undefined
                    }
                  />
                );
              })()}

              <div className="toolbar-popover-divider" />

              {/* Band 3: Display (mirrors Exclusions -> Display at bottom) */}
              <div className="toolbar-popover-section">
                <div className="toolbar-popover-label">
                  <Eye size={12} style={{ color: "#10B981" }} />
                  <span>{t("rules.display")}</span>
                </div>

                {dateFilter.setCompletedFilterMode && (
                  <div className="toolbar-attr-subgroup">
                    <div className="toolbar-attr-sublabel">
                      <span>{t("toolbar.completedTasks")}</span>
                    </div>
                    <div className="toolbar-segmented-control" role="group" aria-label={t("toolbar.completedModeAria")}>
                      <Segment active={dateFilter.completedFilterMode === "show"}
                        onClick={() => dateFilter.setCompletedFilterMode?.("show")}
                        title={t("toolbar.completedShowTitle")}
                      >
                        <Eye size={11} />
                        <span>{t("common.show")}</span>
                      </Segment>
                      <Segment active={dateFilter.completedFilterMode === "dim"}
                        onClick={() => dateFilter.setCompletedFilterMode?.("dim")}
                        title={t("toolbar.completedDimTitle")}
                      >
                        <EyeOff size={11} style={{ color: "#F59E0B" }} />
                        <span>{t("common.dim")}</span>
                      </Segment>
                      <Segment active={dateFilter.completedFilterMode === "filter"} danger
                        onClick={() => dateFilter.setCompletedFilterMode?.("filter")}
                        title={t("toolbar.completedHideTitle")}
                      >
                        <Filter size={11} style={{ color: "#EF4444" }} />
                        <span>{t("common.hide")}</span>
                      </Segment>
                    </div>
                  </div>
                )}

                <div className="toolbar-attr-subgroup">
                  <div className="toolbar-attr-sublabel">
                    <span>{t("rules.nonMatching")}</span>
                  </div>
                  <div className="toolbar-segmented-control" role="group" aria-label={t("toolbar.nonMatchingAria")}>
                    <Segment active={dateFilter.dateFilterBehavior === "dim"}
                      onClick={() => dateFilter.setDateFilterBehavior("dim")}
                      title={t("toolbar.dimInContextTitle")}
                    >
                      <EyeOff size={11} style={{ color: "#F59E0B" }} />
                      <span>{t("toolbar.dimInContext")}</span>
                    </Segment>
                    <Segment active={dateFilter.dateFilterBehavior === "hide"}
                      onClick={() => dateFilter.setDateFilterBehavior("hide")}
                      title={t("toolbar.hideTitle")}
                    >
                      <Filter size={11} style={{ color: "#818CF8" }} />
                      <span>{t("common.hide")}</span>
                    </Segment>
                  </div>
                </div>
              </div>
              </>
              )}
              </div>

              {/* Popover Footer: Quick Reset */}
              {((isMobile && mobileFilterTab === "exclude" ? isExclusionActive : totalActiveFiltersCount > 0)) && (
                <div className="toolbar-popover-footer">
                  <button
                    type="button"
                    className="toolbar-popover-reset-btn"
                    onClick={isMobile && mobileFilterTab === "exclude" ? exclusions?.clearExclusions : clearIncludeFilters}
                  >
                    <RotateCcw size={11} />
                    <span>{isMobile && mobileFilterTab === "exclude" ? t("rules.clearExclusions") : t("toolbar.resetAllFilters")}</span>
                  </button>
                </div>
              )}
            </div>
            </ToolbarPanel>
          )}
        </div>

        {/* Exclusions (Negative Filter) Popover Trigger (desktop; mobile uses Exclusions tab in Filter sheet) */}
        {!isMobile && exclusions && (
          <div className="toolbar-popover-container">
            <button
              ref={exclusionsTriggerRef}
              type="button"
              className={`toolbar-btn toolbar-exclusions-btn ${isExclusionActive ? "is-active is-exclusion-active" : ""}`}
              onClick={() => {
                setIsFilterPopoverOpen(false);
                setIsSettingsPopoverOpen(false);
                setIsCriticalPopoverOpen(false);
                setIsExclusionsPopoverOpen((prev) => !prev);
              }}
              aria-expanded={isExclusionsPopoverOpen}
              aria-haspopup="dialog"
              title={t("rules.configureExclusions")}
            >
              <Ban size={12} style={isExclusionActive ? { color: "#F43F5E" } : undefined} />
              <span>{t("rules.exclusions")}</span>
              {activeExclusionCount > 0 && (
                <span className="toolbar-badge-count is-exclude">{activeExclusionCount}</span>
              )}
              <ChevronDown size={11} className={`toolbar-chevron ${isExclusionsPopoverOpen ? "is-open" : ""}`} />
            </button>

            {isExclusionsPopoverOpen && (
              <div
                ref={exclusionsPopoverRef}
                className="toolbar-popover-card toolbar-exclusions-card"
                role="dialog"
                aria-label={t("rules.exclusions")}
              >
                <div className="toolbar-popover-header">
                  <div className="toolbar-popover-title">
                    <Ban size={13} style={{ color: "#F43F5E" }} />
                    <span>{t("rules.exclusions")}</span>
                  </div>
                  <div className="toolbar-popover-header-actions">
                    {isExclusionActive && (
                      <button
                        type="button"
                        className="toolbar-popover-clear-btn is-exclude"
                        onClick={exclusions.clearExclusions}
                        title={t("rules.clearAllExclusions")}
                      >
                        {t("health.budget.clear")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="toolbar-popover-close"
                      onClick={() => setIsExclusionsPopoverOpen(false)}
                      aria-label={t("rules.closeExclusions")}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                <div className="toolbar-popover-body">
                  <ExclusionsPanel
                    exclusions={exclusions}
                    categoryFilter={categoryFilter}
                    people={people}
                    attributeFilter={attributeFilter}
                    dateFilter={dateFilter}
                    tasks={tasks}
                    liveTaskCount={liveTaskCount}
                    excludedTasksCount={dateFilter.excludedTasksCount ?? 0}
                    assigneeCounts={assigneeCounts}
                    unassignedCount={unassignedCount}
                    hideCounts={hideCounts}
                  />
                </div>

                {isExclusionActive && (
                  <div className="toolbar-popover-footer">
                    <button
                      type="button"
                      className="toolbar-popover-reset-btn"
                      onClick={exclusions.clearExclusions}
                    >
                      <RotateCcw size={11} />
                      <span>{t("rules.clearExclusions")}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Settings Popover */}
        {viewport && (
          <div className="toolbar-popover-container">
            {!isMobile && (
            <button
              ref={settingsTriggerRef}
              type="button"
              className={`toolbar-btn ${isSettingsPopoverOpen ? "is-active" : ""}`}
              onClick={() => {
                setIsFilterPopoverOpen(false);
                setIsExclusionsPopoverOpen(false);
                setIsCriticalPopoverOpen(false);
                setIsSettingsPopoverOpen((prev) => !prev);
              }}
              aria-expanded={isSettingsPopoverOpen}
              aria-haspopup="dialog"
              title={t("rules.chartSettingsHint")}
            >
              <SettingsIcon size={13} />
              <span>{t("toolbar.settings")}</span>
              {isAutoColorActive(viewport.autoColor) && (
                <span className="toolbar-filter-dot" aria-label={t("rules.autoColorActive")} />
              )}
            </button>
            )}

            {isStatusEditorOpen && canEditStatuses && plan && onCommitPlan && (
              <BoardStatusesModal plan={plan} onCommit={onCommitPlan} onClose={() => setIsStatusEditorOpen(false)} />
            )}

            {/* Chart Settings Popover Card */}
            {isSettingsPopoverOpen && (
              <ToolbarPanel mobile={isMobile} title={t("toolbar.chartSettings")} onClose={() => setIsSettingsPopoverOpen(false)}>
              <div
                ref={settingsPopoverRef}
                className="toolbar-popover-card toolbar-settings-card"
                role={isMobile ? undefined : "dialog"}
                aria-label={isMobile ? undefined : t("toolbar.chartSettingsAria")}
              >
                <div className="toolbar-popover-header">
                  <div className="toolbar-popover-title">
                    <SettingsIcon size={13} style={{ color: "#0284C7" }} />
                    <span>{t("toolbar.chartSettingsAria")}</span>
                  </div>
                  <button
                    type="button"
                    className="toolbar-popover-close"
                    onClick={() => setIsSettingsPopoverOpen(false)}
                    aria-label={t("toolbar.closeSettings")}
                  >
                    <X size={12} />
                  </button>
                </div>

                <div className="toolbar-popover-body">
                {/* Section 1: Time Clock (applies across timeline, tasks, and details) */}
                <div className="toolbar-popover-section">
                  <div className="toolbar-popover-label">
                    <span>{t("rules.timeDisplay")}</span>
                  </div>
                  <div className="toolbar-setting-row">
                    <span className="toolbar-setting-label">{t("rules.timeClock")}</span>
                    <div className="toolbar-segmented-control" role="group" aria-label={t("rules.timeFormat")}>
                      <Segment active={viewport.timeFormat === "12h"}
                        onClick={() => viewport.setTimeFormat("12h")}
                        title={t("rules.clock12Hint")}
                      >
                        {t("rules.clock12")}
                      </Segment>
                      <Segment active={viewport.timeFormat === "24h"}
                        onClick={() => viewport.setTimeFormat("24h")}
                        title={t("rules.clock24Hint")}
                      >
                        24h
                      </Segment>
                    </div>
                  </div>
                </div>

                {canEditStatuses && (
                  <>
                    <div className="toolbar-popover-divider" />
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>Board Statuses</span>
                      </div>
                      {statusRegistry.custom.length > 0 && (
                        <div className="toolbar-board-statuses" aria-label="This board's statuses">
                          {statusRegistry.custom.map((o) => (
                            <span key={o.id} className="toolbar-filter-chip">
                              <span className="toolbar-cat-dot" style={{ background: o.color }} aria-hidden="true" />
                              <span>{o.label}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        className="toolbar-segmented-btn"
                        onClick={() => {
                          setIsSettingsPopoverOpen(false);
                          setIsStatusEditorOpen(true);
                        }}
                      >
                        Edit board statuses
                      </button>
                    </div>
                  </>
                )}

                {viewport.setAutoColorStrategy && (() => {
                  const ac = normalizeAutoColorConfig(viewport.autoColor);
                  return (
                    <>
                      <div className="toolbar-popover-divider" />
                      <div className="toolbar-popover-section">
                        <div className="toolbar-popover-label">
                          <span>{t("rules.worksheetColoring")}</span>
                        </div>
                        <div className="toolbar-autocolor-grid" role="group" aria-label={t("rules.autoColorMode")}>
                          {AUTO_COLOR_STRATEGIES.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`toolbar-segmented-btn ${ac.strategy === opt.id ? "is-active" : ""}`}
                              aria-pressed={ac.strategy === opt.id}
                              title={t(`rules.autoColor.${opt.id}.description`)}
                              onClick={() => viewport.setAutoColorStrategy?.(opt.id as AutoColorStrategy)}
                            >
                              {t(`rules.autoColor.${opt.id}.label`)}
                            </button>
                          ))}
                        </div>
                        <p className="toolbar-autocolor-caption">
                          {t(`rules.autoColor.${ac.strategy}.description`)}{" "}
                          {ac.strategy !== "off" && t("rules.autoColorPreserved")}
                        </p>
                        {ac.strategy !== "off" && viewport.setAutoColorMuteCompleted && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={ac.muteCompleted}
                            aria-label={t("rules.muteDoneAria")}
                            className="toolbar-switch-row"
                            onClick={() => viewport.setAutoColorMuteCompleted?.(!ac.muteCompleted)}
                          >
                            <span className="toolbar-switch-info">
                              <span className="toolbar-switch-title">{t("rules.muteDone")}</span>
                              <span className="toolbar-switch-desc">{t("rules.muteDoneHint")}</span>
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
                          <span>{t("rules.dayShading")}</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ds.enabled}
                          aria-label={t("rules.shadeDays")}
                          className="toolbar-switch-row"
                          onClick={() =>
                            viewport.setDayShading((prev) => {
                              const cur = normalizeDayShadingConfig(prev);
                              return { ...cur, enabled: !cur.enabled };
                            })
                          }
                          title={t("rules.shadeDaysTitle")}
                        >
                          <span className="toolbar-switch-info">
                            <span className="toolbar-switch-title">{t("rules.shadeDays")}</span>
                            <span className="toolbar-switch-desc">{t("rules.shadeDaysHint")}</span>
                          </span>
                          <span className={`toolbar-toggle-switch ${ds.enabled ? "is-active" : ""}`} aria-hidden="true">
                            <span className="toolbar-toggle-thumb" />
                          </span>
                        </button>

                        {ds.enabled && (
                          <>
                            <div className="toolbar-dayshading-rules" role="group" aria-label={t("rules.dayShadingRules")}>
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${weekendsOn ? "is-active" : ""}`}
                                aria-pressed={weekendsOn}
                                title={t("rules.shadeWeekends")}
                                onClick={() => viewport.setDayShading((prev) => toggleWeekendsInConfig(prev))}
                              >
                                {t("rules.weekends")}
                              </button>
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${ds.oddDays ? "is-active" : ""}`}
                                aria-pressed={ds.oddDays}
                                title={t("rules.shadeOdd")}
                                onClick={() =>
                                  viewport.setDayShading((prev) => {
                                    const cur = normalizeDayShadingConfig(prev);
                                    return { ...cur, enabled: true, oddDays: !cur.oddDays };
                                  })
                                }
                              >
                                {t("rules.oddDays")}
                              </button>
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${ds.evenDays ? "is-active" : ""}`}
                                aria-pressed={ds.evenDays}
                                title={t("rules.shadeEven")}
                                onClick={() =>
                                  viewport.setDayShading((prev) => {
                                    const cur = normalizeDayShadingConfig(prev);
                                    return { ...cur, enabled: true, evenDays: !cur.evenDays };
                                  })
                                }
                              >
                                {t("rules.evenDays")}
                              </button>
                              <button
                                type="button"
                                className={`toolbar-segmented-btn ${ds.monthEnds ? "is-active" : ""}`}
                                aria-pressed={ds.monthEnds}
                                title={t("rules.shadeMonthEnd")}
                                onClick={() =>
                                  viewport.setDayShading((prev) => {
                                    const cur = normalizeDayShadingConfig(prev);
                                    return { ...cur, enabled: true, monthEnds: !cur.monthEnds };
                                  })
                                }
                              >
                                {t("rules.monthEnds")}
                              </button>
                            </div>

                            <div className="toolbar-weekday-strip" role="group" aria-label={t("rules.shadeCustom")}>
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
                        <span>{t("toolbar.timelineZoomRow")}</span>
                      </div>

                      {/* Day Width Slider */}
                      <div className="toolbar-setting-row">
                        <span className="toolbar-setting-label">{t("toolbar.dayWidth")}</span>
                        <div className="toolbar-slider-wrap">
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label={t("rules.decreaseDayWidth")}
                            onClick={() =>
                              viewport.setCurrentDayWidth(
                                Math.max(DAY_WIDTH_MIN, Math.round(((viewport.currentDayWidth || 26) / 1.25) * 10) / 10)
                              )
                            }
                            title={t("rules.zoomOutHint")}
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
                            aria-label={t("rules.zoomDensity")}
                          />
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label={t("rules.increaseDayWidth")}
                            onClick={() =>
                              viewport.setCurrentDayWidth(
                                Math.min(DAY_WIDTH_MAX, Math.round(((viewport.currentDayWidth || 26) * 1.25) * 10) / 10)
                              )
                            }
                            title={t("toolbar.zoomIn")}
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
                        <span className="toolbar-setting-label">{t("toolbar.rowHeight")}</span>
                        <div className="toolbar-slider-wrap">
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label={t("rules.decreaseRowHeight")}
                            disabled={viewport.rowHeightMode === "fit" || viewport.rowHeight <= MIN_ROW_HEIGHT}
                            onClick={() =>
                              viewport.setRowHeight(Math.max(MIN_ROW_HEIGHT, viewport.rowHeight - 2))
                            }
                            title={t("rules.decreaseRowHeightHint")}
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
                            aria-label={t("toolbar.rowHeightAria")}
                          />
                          <button
                            type="button"
                            className="toolbar-nudge-btn"
                            aria-label={t("rules.increaseRowHeight")}
                            disabled={viewport.rowHeightMode === "fit" || viewport.rowHeight >= MAX_ROW_HEIGHT}
                            onClick={() =>
                              viewport.setRowHeight(Math.min(MAX_ROW_HEIGHT, viewport.rowHeight + 2))
                            }
                            title={t("rules.increaseRowHeightHint")}
                          >
                            +
                          </button>
                          <span className="toolbar-slider-readout">
                            {viewport.rowHeightMode === "fit" ? "Fit" : `${viewport.rowHeight}px`}
                          </span>
                        </div>
                      </div>

                      {/* Row Density Presets */}
                      <div className="toolbar-segmented-control" role="group" aria-label={t("toolbar.rowDensity")}>
                        <Segment active={viewport.rowHeightMode === "custom" && viewport.rowHeight === 32}
                          onClick={() => {
                            viewport.setRowHeightMode("custom");
                            viewport.setRowHeight(32);
                          }}
                          title={t("toolbar.compactTitle")}
                        >
                          {t("toolbar.compact")}
                        </Segment>
                        <Segment active={viewport.rowHeightMode === "custom" && viewport.rowHeight === 46}
                          onClick={() => {
                            viewport.setRowHeightMode("custom");
                            viewport.setRowHeight(46);
                          }}
                          title={t("toolbar.defaultTitle")}
                        >
                          {t("toolbar.default")}
                        </Segment>
                        <Segment active={viewport.rowHeightMode === "custom" && viewport.rowHeight === 64}
                          onClick={() => {
                            viewport.setRowHeightMode("custom");
                            viewport.setRowHeight(64);
                          }}
                          title={t("toolbar.spaciousTitle")}
                        >
                          {t("toolbar.spacious")}
                        </Segment>
                        <Segment active={viewport.rowHeightMode === "fit"}
                          onClick={() => viewport.setRowHeightMode("fit")}
                          title={t("toolbar.fitTitle")}
                        >
                          {t("toolbar.fit")}
                        </Segment>
                      </div>
                    </div>

                    <div className="toolbar-popover-divider" />

                    {/* Section 3: Dependencies & Routing */}
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>{t("toolbar.dependencies")}</span>
                      </div>
                      <div className="toolbar-setting-row">
                        <span className="toolbar-setting-label">{t("toolbar.lineRouting")}</span>
                        <div className="toolbar-segmented-control" role="group" aria-label={t("toolbar.routingAria")}>
                          <Segment active={viewport.linkRouting === "orthogonal"}
                            onClick={() => viewport.setLinkRouting("orthogonal")}
                          >
                            {t("toolbar.orthogonal")}
                          </Segment>
                          <Segment active={viewport.linkRouting === "curved"}
                            onClick={() => viewport.setLinkRouting("curved")}
                          >
                            {t("toolbar.curved")}
                          </Segment>
                          <Segment active={viewport.linkRouting === "direct"}
                            onClick={() => viewport.setLinkRouting("direct")}
                          >
                            {t("toolbar.direct")}
                          </Segment>
                        </div>
                      </div>
                    </div>

                    <div className="toolbar-popover-divider" />

                    {/* Section 4: Scheduling Engine */}
                    <div className="toolbar-popover-section">
                      <div className="toolbar-popover-label">
                        <span>{t("toolbar.schedulingEngine")}</span>
                      </div>

                      {/* Auto-Cascade Toggle */}
                      <button
                        type="button" role="switch" aria-checked={viewport.autoCascade}
                        aria-label={t("toolbar.toggleAutoCascade")} disabled={readOnly}
                        className="toolbar-switch-row"
                        onClick={() => {
                          if (!readOnly) viewport.setAutoCascade((prev: boolean) => !prev);
                        }}
                        title={t("toolbar.autoCascadeTitle")}
                      >
                        <span className="toolbar-switch-info">
                          <span className="toolbar-switch-title">{t("toolbar.autoCascade")}</span>
                          <span className="toolbar-switch-desc">{t("toolbar.autoCascadeDesc")}</span>
                        </span>
                        <span className={`toolbar-toggle-switch ${viewport.autoCascade ? "is-active" : ""}`} aria-hidden="true"><span className="toolbar-toggle-thumb" /></span>
                      </button>

                      {/* Baselines Toggle */}
                      <button
                        type="button" role="switch" aria-checked={viewport.showBaselines}
                        aria-label={t("toolbar.toggleBaselines")}
                        className="toolbar-switch-row"
                        onClick={() => viewport.setShowBaselines((prev: boolean) => !prev)}
                        title={t("toolbar.baselinesTitle")}
                      >
                        <span className="toolbar-switch-info">
                          <span className="toolbar-switch-title">{t("toolbar.showBaselines")}</span>
                          <span className="toolbar-switch-desc">{t("toolbar.showBaselinesDesc")}</span>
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
                        <span>{t("toolbar.dataPersistence")}</span>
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
                          <span>{t("toolbar.autoSaveSettings")}</span>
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
                            <span>{t("toolbar.importJson")}</span>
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
                            <span>{t("toolbar.exportJson")}</span>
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
                            <span>{t("toolbar.exportCsv")}</span>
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
