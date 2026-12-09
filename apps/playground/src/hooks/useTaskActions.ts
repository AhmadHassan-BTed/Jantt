import { notice, type Notice } from "../notices";
import { useState, useMemo, useEffect, useCallback } from "react";
import {
  type JanttData,
  type Task,
  type Team,
  type ValidationResult,
  getTodayISODate,
  addDays,
  resolveSchedule,
  resolveTaskAssignee,
  validate,
  reconcileTaskStatusAndProgress,
  syncTaskProgressAndStatus,
  getStatusRegistry,
  compareWbsHierarchy
} from "@jantt/core";
import type {
  DateFilterMode,
  KanbanSortRule,
  SummarySortConfig,
  EffectivePerson
} from "../types";
import { PRIORITY_ORDER, STORAGE_KEYS } from "../constants";
import { generateId, isAutoCascadeEnabled } from "../utils";
import { useI18n } from "../i18n/I18nProvider";
import { storageService } from "../services/storage";

interface UseTaskActionsOptions {
  parsedData: JanttData | null;
  setParsedData: (data: JanttData | null) => void;
  setJsonText: (text: string) => void;
  setValidationResult: (res: ValidationResult) => void;
  dateFilterMode: DateFilterMode;
  dateFilterBehavior: "dim" | "hide";
  isTaskMatchingDateFilter: (task: Task) => boolean;
  effectivePeople: EffectivePerson[];
  teams: Team[];
  initialKanbanSort: KanbanSortRule[];
  handleChartCommit?: (data: JanttData) => void;
  /**
   * Tasks the Summary table lists, already filtered exactly like the KPI tiles (date, person,
   * team and completed filters). When omitted, only the date filter is applied.
   */
  summaryBaseTasks?: Task[];
  /** Auto-Cascade toggle. When omitted, the persisted preference is used. */
  autoCascade?: boolean;
  compact?: boolean;
  /** Optional active include/exclude categories for placing new tasks visibly. */
  activeCategories?: readonly string[];
  excludedCategories?: readonly string[];
  /** Checks whether a newly created task is hidden by active Hide filters or exclusions. */
  isTaskHidden?: (task: Task) => boolean;
  /** Toast notifier for alerting the user if a newly created task is hidden. */
  showToast?: (message: Notice, isError?: boolean) => void;
}

export function useTaskActions({
  parsedData,
  setParsedData,
  setJsonText,
  setValidationResult,
  dateFilterMode,
  dateFilterBehavior,
  isTaskMatchingDateFilter,
  effectivePeople,
  teams,
  initialKanbanSort,
  handleChartCommit,
  summaryBaseTasks,
  compact = false,
  autoCascade,
  activeCategories,
  excludedCategories,
  isTaskHidden,
  showToast
}: UseTaskActionsOptions) {
  const { t } = useI18n();
  const [tasksViewMode, setTasksViewMode] = useState<"cards" | "todo">(() => {
    const saved = storageService.getItem<{ tasksViewMode?: string }>(STORAGE_KEYS.TASKS_VIEW_STATE);
    return saved?.tasksViewMode === "cards" || saved?.tasksViewMode === "todo" ? saved.tasksViewMode : compact ? "todo" : "cards";
  });
  const [tasksSearchQuery, setTasksSearchQuery] = useState<string>("");
  const [summarySortConfig, setSummarySortConfig] = useState<SummarySortConfig>(() => {
    const saved = storageService.getItem<{ sortConfig?: SummarySortConfig }>(STORAGE_KEYS.SUMMARY_VIEW_STATE);
    if (saved?.sortConfig && typeof saved.sortConfig.column === "string") {
      return saved.sortConfig;
    }
    return { column: "", direction: null };
  });
  const [kanbanSortRules, setKanbanSortRules] = useState<KanbanSortRule[]>(initialKanbanSort);

  useEffect(() => {
    const prev = storageService.getItem<Record<string, unknown>>(STORAGE_KEYS.TASKS_VIEW_STATE) || {};
    storageService.setItem(STORAGE_KEYS.TASKS_VIEW_STATE, { ...prev, tasksViewMode });
  }, [tasksViewMode]);

  useEffect(() => {
    const prev = storageService.getItem<Record<string, unknown>>(STORAGE_KEYS.SUMMARY_VIEW_STATE) || {};
    storageService.setItem(STORAGE_KEYS.SUMMARY_VIEW_STATE, { ...prev, sortConfig: summarySortConfig });
  }, [summarySortConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.KANBAN_SORT, JSON.stringify(kanbanSortRules));
    } catch {}
  }, [kanbanSortRules]);

  const sortedSummaryTasks = useMemo(() => {
    if (!parsedData) return [];
    let baseTasks: Task[];
    if (summaryBaseTasks) {
      baseTasks = summaryBaseTasks;
    } else {
      baseTasks = (parsedData.tasks || []).filter((t) => !t._deleted);
      if (dateFilterMode !== "all" && dateFilterBehavior === "hide") {
        baseTasks = baseTasks.filter(isTaskMatchingDateFilter);
      }
    }
    // Reconcile 100% progress / completed status without downgrading 1.0 -> 0.99
    const statusRegistry = getStatusRegistry(parsedData);
    let tasks = baseTasks.map((t) => {
      const synced = reconcileTaskStatusAndProgress(t, statusRegistry);
      return Object.keys(synced).length > 0 ? { ...t, ...synced } : t;
    });
    if (!summarySortConfig.column || !summarySortConfig.direction) return tasks;
    const { column, direction } = summarySortConfig;
    const dir = direction === "asc" ? 1 : -1;
    return [...tasks].sort((a, b) => {
      let va: any, vb: any;
      switch (column) {
        case "wbs": return compareWbsHierarchy(a, b) * dir;
        case "name": va = (a.label || a.name || a.id).toLowerCase(); vb = (b.label || b.name || b.id).toLowerCase(); break;
        case "category": va = a.category; vb = b.category; break;
        case "assignee": {
          const aInfo = resolveTaskAssignee(a, effectivePeople, teams);
          const bInfo = resolveTaskAssignee(b, effectivePeople, teams);
          va = aInfo.displayName.toLowerCase();
          vb = bInfo.displayName.toLowerCase();
          break;
        }
        case "start": va = a.start; vb = b.start; break;
        case "end": va = a.end; vb = b.end; break;
        case "budget": va = a.estimatedCost || 0; vb = b.estimatedCost || 0; break;
        case "status": va = a.status || "not-started"; vb = b.status || "not-started"; break;
        case "progress": va = a.progress ?? 0; vb = b.progress ?? 0; break;
        default: return 0;
      }
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va).localeCompare(String(vb)) * dir;
    });
  }, [parsedData, summaryBaseTasks, dateFilterMode, dateFilterBehavior, isTaskMatchingDateFilter, summarySortConfig, effectivePeople, teams]);

  const handleSummarySort = useCallback((column: string) => {
    setSummarySortConfig((prev) => {
      if (prev.column === column) {
        if (prev.direction === "asc") return { column, direction: "desc" };
        if (prev.direction === "desc") return { column: "", direction: null };
      }
      return { column, direction: "asc" };
    });
  }, []);

  const kanbanMultiSort = useCallback(
    (tasks: Task[]): Task[] => {
      if (kanbanSortRules.length === 0) return tasks;
      return [...tasks].sort((a, b) => {
        for (const rule of kanbanSortRules) {
          let va: any, vb: any;
          const dir = rule.direction === "asc" ? 1 : -1;
          switch (rule.field) {
            case "priority":
              va = PRIORITY_ORDER[a.priority || ""] || 0;
              vb = PRIORITY_ORDER[b.priority || ""] || 0;
              break;
            case "start": va = a.start; vb = b.start; break;
            case "end": va = a.end; vb = b.end; break;
            case "wbs": {
              const cmp = compareWbsHierarchy(a, b) * dir;
              if (cmp !== 0) return cmp;
              continue;
            }
            case "assignee": {
              const aInfo = resolveTaskAssignee(a, effectivePeople, teams);
              const bInfo = resolveTaskAssignee(b, effectivePeople, teams);
              va = aInfo.displayName.toLowerCase();
              vb = bInfo.displayName.toLowerCase();
              break;
            }
            case "progress": va = a.progress ?? 0; vb = b.progress ?? 0; break;
            case "name": va = (a.label || a.name || "").toLowerCase(); vb = (b.label || b.name || "").toLowerCase(); break;
            default: continue;
          }
          const cmp = typeof va === "number" ? (va - vb) * dir : String(va).localeCompare(String(vb)) * dir;
          if (cmp !== 0) return cmp;
        }
        return 0;
      });
    },
    [kanbanSortRules, effectivePeople, teams]
  );

  const createTask = useCallback((draft?: { title: string; start: string; milestone: boolean; status?: string; color?: string }) => {
    if (!parsedData) return;
    const allTasks = parsedData.tasks || [];
    const activeTasks = allTasks.filter((t) => !t._deleted);
    const today = getTodayISODate();
    let lastEnd = today;
    if (activeTasks.length > 0) {
      lastEnd = activeTasks[activeTasks.length - 1].end || today;
    }
    const catKeys = Object.keys(parsedData.categories || {});
    const excludedCatSet = new Set(excludedCategories || []);
    const activeVisibleCat = (activeCategories || []).find((k) => catKeys.includes(k) && !excludedCatSet.has(k));
    const firstNonExcludedCat = catKeys.find((k) => !excludedCatSet.has(k));
    const defaultCat = activeVisibleCat || firstNonExcludedCat || (catKeys.length > 0 ? catKeys[0] : "general");
    const nextIdx = activeTasks.length + 1;
    const safeColor = typeof draft?.color === "string" ? draft.color.trim() : "";
    // Placed after the last task but not linked to it: dependencies are always explicit.
    // Field stamps are applied by the commit pipeline.
    const newTask: Task = {
      id: generateId("task"),
      wbs: `${nextIdx}.0`,
      label: draft?.title.trim() || t("timeline.newTaskLabel", { number: nextIdx }),
      category: defaultCat,
      start: draft?.start || lastEnd,
      end: draft?.milestone ? draft.start : addDays(draft?.start || lastEnd, 7),
      ...(draft?.milestone ? { milestone: true } : {}),
      ...(safeColor ? { color: safeColor } : {}),
      progress: 0,
      status: "not-started",
      gapDays: parsedData.meta?.defaultGapDays ?? 2
    };

    if (draft?.status) Object.assign(newTask, syncTaskProgressAndStatus({ status: draft.status }, newTask, getStatusRegistry(parsedData)));

    // Soft-deleted tombstone tasks are kept so the deletion keeps propagating to collaborators
    const cascade = autoCascade ?? isAutoCascadeEnabled();
    const liveTasks = [...activeTasks, newTask];
    const scheduled = cascade ? resolveSchedule(liveTasks, parsedData.meta?.defaultGapDays ?? 2) : liveTasks;
    const updated: JanttData = {
      ...parsedData,
      tasks: [...scheduled, ...allTasks.filter((t) => t._deleted)]
    };
    if (handleChartCommit) {
      handleChartCommit(updated);
    } else {
      setParsedData(updated);
      setJsonText(JSON.stringify(updated, null, 2));
      setValidationResult(validate(updated));
    }
    const createdScheduled = scheduled.find((t) => t.id === newTask.id) || newTask;
    if (isTaskHidden?.(createdScheduled)) {
      showToast?.(notice("rules.createHidden", { task: createdScheduled.label || createdScheduled.id }));
    }
  }, [
    parsedData,
    autoCascade,
    activeCategories,
    excludedCategories,
    isTaskHidden,
    showToast,
    setParsedData,
    setJsonText,
    setValidationResult,
    handleChartCommit
  ]);

  const handleAddNewTask = useCallback(() => createTask(), [createTask]);

  return {
    createTask,
    tasksViewMode,
    setTasksViewMode,
    tasksSearchQuery,
    setTasksSearchQuery,
    summarySortConfig,
    setSummarySortConfig,
    kanbanSortRules,
    setKanbanSortRules,
    sortedSummaryTasks,
    handleSummarySort,
    kanbanMultiSort,
    handleAddNewTask
  };
}
