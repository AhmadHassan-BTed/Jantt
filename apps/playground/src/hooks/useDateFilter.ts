import { useState, useEffect, useMemo, useCallback } from "react";
import {
  type JanttData,
  type Task,
  type TaskAttributeFilter,
  type TaskExclusionConfig,
  type Team,
  type TimeScale,
  compileTaskFilterEvaluator,
  getTodayISODate,
  normalizeSelectedCategories
} from "@jantt/core";
import { isRowDone, useBoardStatuses } from "../board-statuses";
import type { DateFilterMode, CompletedFilterMode, ActiveView, EffectivePerson } from "../types";
import type { ExclusionBehavior } from "./useWorksheetExclusions";
import { STORAGE_KEYS } from "../constants";
import { sortTasksByAssignee } from "../utils";
import { storageService } from "../services/storage";

/** Date value, range and Dim/Hide behaviour (the mode itself is persisted under STORAGE_KEYS.DATE_FILTER_MODE). */
const DATE_FILTER_DETAILS_KEY = "jantt_date_filter_details";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

interface DateFilterDetails {
  value: string;
  rangeStart: string;
  rangeEnd: string;
  behavior: "dim" | "hide";
}

function loadDateFilterDetails(): DateFilterDetails {
  const fallback: DateFilterDetails = { value: getTodayISODate(), rangeStart: "", rangeEnd: "", behavior: "dim" };
  try {
    const parsed = storageService.getItem<Partial<DateFilterDetails>>(DATE_FILTER_DETAILS_KEY);
    if (!parsed || typeof parsed !== "object") return fallback;
    const date = (v: unknown, def: string) => (typeof v === "string" && (v === "" || ISO_DATE.test(v)) ? v : def);
    return {
      value: date(parsed.value, fallback.value) || fallback.value,
      rangeStart: date(parsed.rangeStart, ""),
      rangeEnd: date(parsed.rangeEnd, ""),
      behavior: parsed.behavior === "hide" ? "hide" : "dim"
    };
  } catch {
    return fallback;
  }
}

/** Gantt elements that carry a task id (bars, baseline ghost bars, label rows, grid rows). */
const TASK_ELEMENT_SELECTOR = "[data-task-id], [data-baseline-task-id], [data-row-id], [data-grid-row-id]";
const DIMMED_CLASS = "jantt-task-dimmed";

interface UseDateFilterOptions {
  initialMode: DateFilterMode;
  initialCompletedMode?: CompletedFilterMode;
  parsedData: JanttData | null;
  activeView: ActiveView;
  currentScale?: TimeScale;
  currentDayWidth?: number;
  selectedPersonFilter?: string;
  selectedCategoryFilter?: string | readonly string[];
  attributeFilter?: TaskAttributeFilter | null;
  exclusions?: TaskExclusionConfig | null;
  exclusionBehavior?: ExclusionBehavior;
  criticalTaskIds?: ReadonlySet<string> | null;
  hideNonCriticalTasks?: boolean;
  effectivePeople?: EffectivePerson[];
  teams?: Team[];
}

import { DateFilterStage, AssigneeFilterStage, CategoryFilterStage } from "../services/query";

const dateFilterStage = new DateFilterStage();
const assigneeFilterStage = new AssigneeFilterStage();
const categoryFilterStage = new CategoryFilterStage();

export function useDateFilter({
  initialMode,
  initialCompletedMode = "show",
  parsedData,
  activeView,
  currentScale,
  currentDayWidth,
  selectedPersonFilter = "all",
  selectedCategoryFilter = "all",
  attributeFilter = null,
  exclusions = null,
  exclusionBehavior = "hide",
  criticalTaskIds = null,
  hideNonCriticalTasks = false,
  effectivePeople = [],
  teams = []
}: UseDateFilterOptions) {
  const [initialDetails] = useState(loadDateFilterDetails);
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>(initialMode);
  const [dateFilterValue, setDateFilterValue] = useState<string>(initialDetails.value);
  const [dateFilterRangeStart, setDateFilterRangeStart] = useState<string>(initialDetails.rangeStart);
  const [dateFilterRangeEnd, setDateFilterRangeEnd] = useState<string>(initialDetails.rangeEnd);
  const [dateFilterBehavior, setDateFilterBehavior] = useState<"dim" | "hide">(initialDetails.behavior);
  const [completedFilterMode, setCompletedFilterMode] = useState<CompletedFilterMode>(initialCompletedMode);

  const handleSetRangeStart = useCallback((newStart: string) => {
    setDateFilterRangeStart(newStart);
    if (newStart && dateFilterRangeEnd && newStart > dateFilterRangeEnd) {
      setDateFilterRangeEnd(newStart);
    }
  }, [dateFilterRangeEnd]);

  const handleSetRangeEnd = useCallback((newEnd: string) => {
    setDateFilterRangeEnd(newEnd);
    if (newEnd && dateFilterRangeStart && newEnd < dateFilterRangeStart) {
      setDateFilterRangeStart(newEnd);
    }
  }, [dateFilterRangeStart]);

  useEffect(() => {
    storageService.setItem(STORAGE_KEYS.DATE_FILTER_MODE, dateFilterMode);
  }, [dateFilterMode]);

  useEffect(() => {
    storageService.setItem(STORAGE_KEYS.COMPLETED_FILTER_MODE, completedFilterMode);
  }, [completedFilterMode]);

  useEffect(() => {
    const details: DateFilterDetails = {
      value: dateFilterValue,
      rangeStart: dateFilterRangeStart,
      rangeEnd: dateFilterRangeEnd,
      behavior: dateFilterBehavior
    };
    storageService.setItem(DATE_FILTER_DETAILS_KEY, details);
  }, [dateFilterValue, dateFilterRangeStart, dateFilterRangeEnd, dateFilterBehavior]);

  const dateFilterActiveDate = useMemo(() => {
    if (dateFilterMode === "today") return getTodayISODate();
    if (dateFilterMode === "date") return dateFilterValue || null;
    return null;
  }, [dateFilterMode, dateFilterValue]);

  const isPersonFiltering =
    selectedPersonFilter !== "all" && !selectedPersonFilter.startsWith("sort:");
  const isPersonSorting = selectedPersonFilter === "sort:assignee";
  const normalizedCategoryKeys = useMemo(
    () => normalizeSelectedCategories(selectedCategoryFilter),
    [selectedCategoryFilter]
  );
  const isCategoryFiltering = normalizedCategoryKeys.length > 0;

  const knownTaskIds = useMemo(
    () => new Set((parsedData?.tasks || []).filter((t) => t && !t._deleted).map((t) => t.id)),
    [parsedData]
  );

  const boardStatuses = useBoardStatuses(parsedData);
  const statusRegistry = boardStatuses.registry;

  const filterEvaluator = useMemo(
    () =>
      compileTaskFilterEvaluator({
        includeAttributes: attributeFilter,
        exclusions,
        people: effectivePeople,
        teams,
        criticalTaskIds,
        knownTaskIds,
        statusRegistry: boardStatuses.registry,
        tasksById: boardStatuses.tasksById
      }),
    [attributeFilter, exclusions, effectivePeople, teams, criticalTaskIds, knownTaskIds, boardStatuses]
  );

  const isAttributeFiltering = filterEvaluator.hasIncludeAttributes;
  const isExclusionFiltering = filterEvaluator.hasExclusions;
  const hasActiveIncludeFilter =
    dateFilterMode !== "all" || isPersonFiltering || isCategoryFiltering || isAttributeFiltering;
  const hasActiveFilter = hasActiveIncludeFilter || isExclusionFiltering;
  const isCriticalOnlyActive = Boolean(hideNonCriticalTasks);
  const isHideActive =
    completedFilterMode === "filter" ||
    (isExclusionFiltering && exclusionBehavior === "hide") ||
    (hasActiveIncludeFilter && dateFilterBehavior === "hide") ||
    isCriticalOnlyActive;

  const isTaskMatchingDateFilter = useCallback(
    (task: Task): boolean => {
      return dateFilterStage.matches(task, {
        dateFilterMode,
        dateFilterValue,
        dateFilterRangeStart,
        dateFilterRangeEnd,
        selectedPersonFilter,
        completedFilterMode
      });
    },
    [dateFilterMode, dateFilterValue, dateFilterRangeStart, dateFilterRangeEnd, selectedPersonFilter, completedFilterMode]
  );

  const isTaskMatchingPerson = useCallback(
    (task: Task): boolean => {
      return assigneeFilterStage.matches(task, {
        dateFilterMode,
        selectedPersonFilter,
        effectivePeople,
        teams,
        completedFilterMode
      });
    },
    [selectedPersonFilter, effectivePeople, teams, dateFilterMode, completedFilterMode]
  );

  const isTaskMatchingCategory = useCallback(
    (task: Task): boolean => {
      return categoryFilterStage.matches(task, {
        dateFilterMode,
        selectedPersonFilter,
        selectedCategoryFilter,
        completedFilterMode
      });
    },
    [selectedCategoryFilter, dateFilterMode, selectedPersonFilter, completedFilterMode]
  );

  const isTaskMatchingAttributes = useCallback(
    (task: Task): boolean => filterEvaluator.matchesIncludeAttributes(task),
    [filterEvaluator]
  );

  const isTaskExcluded = useCallback(
    (task: Task): boolean => filterEvaluator.isExcluded(task),
    [filterEvaluator]
  );

  const getTaskExclusionReason = useCallback(
    (task: Task): string | null => filterEvaluator.getExclusionMatch(task)?.label ?? null,
    [filterEvaluator]
  );

  const isTaskMatchingInclude = useCallback(
    (task: Task): boolean =>
      isTaskMatchingDateFilter(task) &&
      isTaskMatchingPerson(task) &&
      isTaskMatchingCategory(task) &&
      isTaskMatchingAttributes(task),
    [isTaskMatchingDateFilter, isTaskMatchingPerson, isTaskMatchingCategory, isTaskMatchingAttributes]
  );

  /** Final boolean decision: passes all positive Include filters AND is NOT excluded. */
  const isTaskMatchingActiveFilter = useCallback(
    (task: Task): boolean => isTaskMatchingInclude(task) && !isTaskExcluded(task),
    [isTaskMatchingInclude, isTaskExcluded]
  );

  const isTaskHidden = useCallback(
    (task: Task): boolean => {
      if (completedFilterMode === "filter" && isRowDone(task, statusRegistry)) return true;
      if (isExclusionFiltering && exclusionBehavior === "hide" && isTaskExcluded(task)) return true;
      if (hasActiveIncludeFilter && dateFilterBehavior === "hide" && !isTaskMatchingInclude(task)) return true;
      if (isCriticalOnlyActive && (!criticalTaskIds || !criticalTaskIds.has(task.id))) return true;
      return false;
    },
    [
      completedFilterMode,
      statusRegistry,
      isExclusionFiltering,
      exclusionBehavior,
      isTaskExcluded,
      hasActiveIncludeFilter,
      dateFilterBehavior,
      isTaskMatchingInclude,
      isCriticalOnlyActive,
      criticalTaskIds
    ]
  );

  const isTaskDimmed = useCallback(
    (task: Task): boolean => {
      if (isTaskHidden(task)) return false;
      if (completedFilterMode === "dim" && isRowDone(task, statusRegistry)) return true;
      if (isExclusionFiltering && exclusionBehavior === "dim" && isTaskExcluded(task)) return true;
      if (hasActiveIncludeFilter && dateFilterBehavior === "dim" && !isTaskMatchingInclude(task)) return true;
      return false;
    },
    [
      isTaskHidden,
      completedFilterMode,
      statusRegistry,
      isExclusionFiltering,
      exclusionBehavior,
      isTaskExcluded,
      hasActiveIncludeFilter,
      dateFilterBehavior,
      isTaskMatchingInclude
    ]
  );

  const matchingTasksCount = useMemo(() => {
    if (!parsedData) return 0;
    return (parsedData.tasks || [])
      .filter((t) => !t._deleted)
      .filter((t) => {
        if (completedFilterMode === "filter" && isRowDone(t, statusRegistry)) return false;
        return isTaskMatchingActiveFilter(t);
      }).length;
  }, [parsedData, completedFilterMode, isTaskMatchingActiveFilter, statusRegistry]);

  const excludedTasksCount = useMemo(() => {
    if (!parsedData || !isExclusionFiltering) return 0;
    return (parsedData.tasks || []).filter((t) => !t._deleted && isTaskExcluded(t)).length;
  }, [parsedData, isExclusionFiltering, isTaskExcluded]);

  const summaryKpiTasks = useMemo(() => {
    if (!parsedData) return [];
    const tasks = (parsedData.tasks || []).filter((t) => !t._deleted);
    return isHideActive ? tasks.filter((t) => !isTaskHidden(t)) : tasks;
  }, [parsedData, isHideActive, isTaskHidden]);

  const ganttFilteredTasks = useMemo(() => {
    if (!parsedData) return [];
    let tasks = (parsedData.tasks || []).filter((t) => !t._deleted);
    if (isHideActive) {
      tasks = tasks.filter((t) => !isTaskHidden(t));
    }
    if (isPersonSorting) {
      tasks = sortTasksByAssignee(tasks, effectivePeople, teams);
    }
    return tasks;
  }, [parsedData, isHideActive, isTaskHidden, isPersonSorting, effectivePeople, teams]);

  const dateFilterActiveSummary = useMemo(() => {
    if (
      dateFilterMode === "all" &&
      !isPersonFiltering &&
      !isCategoryFiltering &&
      !isAttributeFiltering &&
      !isExclusionFiltering &&
      completedFilterMode === "show"
    ) {
      return null;
    }
    const total = (parsedData?.tasks || []).filter((t) => !t._deleted).length;
    const countText = `${matchingTasksCount} of ${total} tasks active`;
    const parts: string[] = [];

    if (dateFilterMode === "today") parts.push(`Today (${getTodayISODate()})`);
    else if (dateFilterMode === "week") parts.push("This Week");
    else if (dateFilterMode === "overdue") parts.push("Overdue");
    else if (dateFilterMode === "date") parts.push(dateFilterValue || "Selected Date");
    else if (dateFilterMode === "range") {
      const from = dateFilterRangeStart || "Start";
      const to = dateFilterRangeEnd || "End";
      parts.push(`${from} → ${to}`);
    }

    if (isPersonFiltering) {
      const personName =
        selectedPersonFilter === "__unassigned__"
          ? "Unassigned"
          : teams.find((t) => `team:${t.id}` === selectedPersonFilter)?.name ||
            effectivePeople.find((p) => p.id === selectedPersonFilter)?.name ||
            selectedPersonFilter;
      parts.push(personName);
    }

    if (isCategoryFiltering) {
      parts.push(
        normalizedCategoryKeys.length === 1
          ? `Category`
          : `${normalizedCategoryKeys.length} Categories`
      );
    }

    if (isAttributeFiltering) {
      parts.push("Attributes");
    }

    if (isExclusionFiltering) {
      parts.push(`${excludedTasksCount} Excluded`);
    }

    if (completedFilterMode === "filter") {
      parts.push("Hide Completed");
    } else if (completedFilterMode === "dim") {
      parts.push("Dim Completed");
    }

    return { label: parts.join(" • "), countText };
  }, [
    dateFilterMode,
    dateFilterValue,
    dateFilterRangeStart,
    dateFilterRangeEnd,
    isPersonFiltering,
    isCategoryFiltering,
    normalizedCategoryKeys,
    isAttributeFiltering,
    isExclusionFiltering,
    excludedTasksCount,
    selectedPersonFilter,
    completedFilterMode,
    matchingTasksCount,
    parsedData,
    teams,
    effectivePeople
  ]);

  const tasksById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const task of parsedData?.tasks || []) map.set(task.id, task);
    return map;
  }, [parsedData]);

  // Apply Gantt date/person/category/attribute/exclusion/completed dimming to the rendered chart.
  // Scoped to the chart container, O(elements) per pass, and re-applied when the engine
  // re-renders rows (virtualisation, zoom, edits, sorting) instead of relying on timers.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root: ParentNode = document.querySelector(".chart-container-card") || document;
    const isAnyDimActive =
      (hasActiveIncludeFilter && dateFilterBehavior === "dim") ||
      (isExclusionFiltering && exclusionBehavior === "dim") ||
      completedFilterMode === "dim";

    if (activeView !== "gantt" || !isAnyDimActive) {
      root.querySelectorAll(`.${DIMMED_CLASS}`).forEach((el) => el.classList.remove(DIMMED_CLASS));
      return;
    }

    const dimCache = new Map<string, boolean>();
    const isDimmed = (taskId: string | null | undefined): boolean => {
      if (!taskId) return false;
      const cached = dimCache.get(taskId);
      if (cached !== undefined) return cached;
      const task = tasksById.get(taskId);
      const result = Boolean(task && isTaskDimmed(task));
      dimCache.set(taskId, result);
      return result;
    };

    const applyGanttDimming = () => {
      root.querySelectorAll<HTMLElement>(TASK_ELEMENT_SELECTOR).forEach((el) => {
        const taskId = el.dataset.taskId || el.dataset.baselineTaskId || el.dataset.rowId || el.dataset.gridRowId;
        el.classList.toggle(DIMMED_CLASS, isDimmed(taskId));
      });
      root.querySelectorAll<SVGElement>(".jantt-dep-path").forEach((path) => {
        const dim = isDimmed(path.getAttribute("data-from")) || isDimmed(path.getAttribute("data-to"));
        path.classList.toggle(DIMMED_CLASS, dim);
      });
    };

    // Apply immediately so newly sorted or re-rendered rows never flash undimmed for a frame.
    applyGanttDimming();
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        applyGanttDimming();
      });
    };
    // childList only: our own class toggles are attribute mutations and cannot retrigger this.
    // Applying synchronously in the MutationObserver microtask runs before browser paint (zero flicker).
    const observer =
      typeof MutationObserver !== "undefined" && root !== document
        ? new MutationObserver(() => {
            applyGanttDimming();
            schedule();
          })
        : null;
    observer?.observe(root as Node, { childList: true, subtree: true });

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [
    activeView,
    currentScale,
    currentDayWidth,
    completedFilterMode,
    dateFilterBehavior,
    exclusionBehavior,
    hasActiveIncludeFilter,
    isExclusionFiltering,
    tasksById,
    isTaskDimmed
  ]);

  const dimmedTaskIds = useMemo<ReadonlySet<string>>(() => {
    const isAnyDimActive =
      (hasActiveIncludeFilter && dateFilterBehavior === "dim") ||
      (isExclusionFiltering && exclusionBehavior === "dim") ||
      completedFilterMode === "dim";
    if (!parsedData || !isAnyDimActive) {
      return new Set<string>();
    }
    const dimmed = new Set<string>();
    for (const task of parsedData.tasks || []) {
      if (task._deleted) continue;
      if (isTaskDimmed(task)) {
        dimmed.add(task.id);
      }
    }
    return dimmed;
  }, [
    parsedData,
    hasActiveIncludeFilter,
    isExclusionFiltering,
    dateFilterBehavior,
    exclusionBehavior,
    completedFilterMode,
    isTaskDimmed
  ]);

  return {
    dateFilterMode,
    setDateFilterMode,
    dateFilterValue,
    setDateFilterValue,
    dateFilterRangeStart,
    setDateFilterRangeStart: handleSetRangeStart,
    dateFilterRangeEnd,
    setDateFilterRangeEnd: handleSetRangeEnd,
    dateFilterBehavior,
    setDateFilterBehavior,
    completedFilterMode,
    setCompletedFilterMode,
    dateFilterActiveDate,
    isTaskMatchingDateFilter,
    isTaskMatchingPerson,
    isTaskMatchingCategory,
    isTaskMatchingAttributes,
    isTaskMatchingInclude,
    isTaskExcluded,
    getTaskExclusionReason,
    isTaskMatchingActiveFilter,
    isTaskHidden,
    isTaskDimmed,
    hasActiveIncludeFilter,
    isAttributeFiltering,
    isExclusionFiltering,
    hasActiveFilter,
    isHideActive,
    matchingTasksCount,
    excludedTasksCount,
    summaryKpiTasks,
    ganttFilteredTasks,
    dimmedTaskIds,
    dateFilterActiveSummary
  };
}
