import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collectPlanCategories, type JanttData, type PlanCategoryOption } from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES } from "../constants";
import { storageService } from "../services/storage";
import { UNCATEGORIZED_CATEGORY_FILTER } from "../utils";

export interface WorksheetCategoryFilterOption extends PlanCategoryOption {
  count: number;
}

export interface WorksheetCategoryFilterControls {
  selectedCategoryFilter: string;
  setSelectedCategoryFilter: (next: string) => void;
  categoryOptions: WorksheetCategoryFilterOption[];
  uncategorizedCount: number;
  isCategoryFiltering: boolean;
  activeCategoryMeta: { key: string; label: string; color: string } | null;
}

/** Per-worksheet localStorage key storing only that sheet's active category filter. */
export function categoryFilterStorageKey(projectId: string): string {
  return `${PROJECT_SCOPED_KEY_PREFIXES.CATEGORY_FILTER}${projectId || "default"}`;
}

export function loadWorksheetCategoryFilter(projectId: string): string {
  const saved = storageService.getItem<unknown>(categoryFilterStorageKey(projectId));
  if (typeof saved !== "string") return "all";
  const trimmed = saved.trim();
  return trimmed || "all";
}

/**
 * Manages a per-worksheet category filter dropdown state scoped strictly by `projectId`.
 * Switching worksheets restores each sheet's own remembered category filter without
 * leaking categories from another worksheet.
 */
export function useWorksheetCategoryFilter(
  projectId: string,
  parsedData: JanttData | null
): WorksheetCategoryFilterControls {
  const normalizedProjectId = projectId || "default";
  const projectIdRef = useRef(normalizedProjectId);
  projectIdRef.current = normalizedProjectId;

  const [selection, setSelection] = useState<{ projectId: string; value: string }>(() => ({
    projectId: normalizedProjectId,
    value: loadWorksheetCategoryFilter(normalizedProjectId)
  }));

  useEffect(() => {
    setSelection({
      projectId: normalizedProjectId,
      value: loadWorksheetCategoryFilter(normalizedProjectId)
    });
  }, [normalizedProjectId]);

  const rawSelection =
    selection.projectId === normalizedProjectId
      ? selection.value
      : loadWorksheetCategoryFilter(normalizedProjectId);

  const { categoryOptions, uncategorizedCount } = useMemo(() => {
    if (!parsedData) {
      return { categoryOptions: [] as WorksheetCategoryFilterOption[], uncategorizedCount: 0 };
    }
    const liveTasks = (parsedData.tasks || []).filter((t) => t && !t._deleted);
    const counts = new Map<string, number>();
    let missing = 0;
    for (const task of liveTasks) {
      const key = typeof task.category === "string" ? task.category.trim() : "";
      if (!key) {
        missing += 1;
      } else {
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    const baseOptions = collectPlanCategories(parsedData.categories, liveTasks);
    return {
      categoryOptions: baseOptions.map((opt) => ({
        ...opt,
        count: counts.get(opt.key) || 0
      })),
      uncategorizedCount: missing
    };
  }, [parsedData]);

  const selectedCategoryFilter = useMemo(() => {
    if (!parsedData || !rawSelection || rawSelection === "all") return "all";
    if (rawSelection === UNCATEGORIZED_CATEGORY_FILTER) {
      return uncategorizedCount > 0 ? UNCATEGORIZED_CATEGORY_FILTER : "all";
    }
    return categoryOptions.some((opt) => opt.key === rawSelection) ? rawSelection : "all";
  }, [parsedData, rawSelection, categoryOptions, uncategorizedCount]);

  const setSelectedCategoryFilter = useCallback((next: string) => {
    const clean = typeof next === "string" && next.trim() ? next.trim() : "all";
    const activeId = projectIdRef.current;
    setSelection({ projectId: activeId, value: clean });
    storageService.setItem(categoryFilterStorageKey(activeId), clean);
  }, []);

  const activeCategoryMeta = useMemo(() => {
    if (selectedCategoryFilter === "all") return null;
    if (selectedCategoryFilter === UNCATEGORIZED_CATEGORY_FILTER) {
      return { key: UNCATEGORIZED_CATEGORY_FILTER, label: "Uncategorized", color: "#64748B" };
    }
    const match = categoryOptions.find((opt) => opt.key === selectedCategoryFilter);
    return match ? { key: match.key, label: match.label, color: match.color } : null;
  }, [selectedCategoryFilter, categoryOptions]);

  return {
    selectedCategoryFilter,
    setSelectedCategoryFilter,
    categoryOptions,
    uncategorizedCount,
    isCategoryFiltering: selectedCategoryFilter !== "all",
    activeCategoryMeta
  };
}

