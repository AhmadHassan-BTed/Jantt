import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  collectPlanCategories,
  normalizeSelectedCategories,
  type JanttData,
  type PlanCategoryOption
} from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES } from "../constants";
import { storageService } from "../services/storage";
import { UNCATEGORIZED_CATEGORY_FILTER } from "../utils";

export interface WorksheetCategoryFilterOption extends PlanCategoryOption {
  count: number;
}

export interface WorksheetCategoryMeta {
  key: string;
  label: string;
  color: string;
}

export interface WorksheetCategoryFilterControls {
  /** Active selected category keys (empty = all categories shown). */
  selectedCategories: string[];
  setSelectedCategories: (next: string[] | ((prev: string[]) => string[])) => void;
  toggleCategoryFilter: (categoryKey: string) => void;
  clearCategoryFilter: () => void;
  /** Backwards-compatible single-value view: "all" when empty, single key when 1 selected, or "__multi__". */
  selectedCategoryFilter: string;
  setSelectedCategoryFilter: (next: string) => void;
  categoryOptions: WorksheetCategoryFilterOption[];
  uncategorizedCount: number;
  isCategoryFiltering: boolean;
  /** First active category metadata (null when none selected). */
  activeCategoryMeta: WorksheetCategoryMeta | null;
  /** Metadata for every active category selection in display order. */
  activeCategoriesMeta: WorksheetCategoryMeta[];
}

/** Per-worksheet localStorage key storing only that sheet's active category filter. */
export function categoryFilterStorageKey(projectId: string): string {
  return `${PROJECT_SCOPED_KEY_PREFIXES.CATEGORY_FILTER}${projectId || "default"}`;
}

export function loadWorksheetSelectedCategories(projectId: string): string[] {
  const saved = storageService.getItem<unknown>(categoryFilterStorageKey(projectId));
  return normalizeSelectedCategories(saved);
}

export function loadWorksheetCategoryFilter(projectId: string): string {
  const keys = loadWorksheetSelectedCategories(projectId);
  return keys.length === 1 ? keys[0] : "all";
}

function persistWorksheetCategories(projectId: string, keys: string[]): void {
  const storageKey = categoryFilterStorageKey(projectId);
  if (keys.length === 0) {
    storageService.setItem(storageKey, "all");
  } else if (keys.length === 1) {
    storageService.setItem(storageKey, keys[0]);
  } else {
    storageService.setItem(storageKey, keys);
  }
}

/**
 * Manages a per-worksheet multi-select category filter state scoped strictly by `projectId`.
 * Switching worksheets restores each sheet's own remembered category filter(s) without
 * leaking categories from another worksheet.
 */
export function useWorksheetCategoryFilter(
  projectId: string,
  parsedData: JanttData | null
): WorksheetCategoryFilterControls {
  const normalizedProjectId = projectId || "default";
  const projectIdRef = useRef(normalizedProjectId);
  projectIdRef.current = normalizedProjectId;

  const [selection, setSelection] = useState<{ projectId: string; values: string[] }>(() => ({
    projectId: normalizedProjectId,
    values: loadWorksheetSelectedCategories(normalizedProjectId)
  }));

  useEffect(() => {
    setSelection({
      projectId: normalizedProjectId,
      values: loadWorksheetSelectedCategories(normalizedProjectId)
    });
  }, [normalizedProjectId]);

  const rawSelection = useMemo(
    () =>
      selection.projectId === normalizedProjectId
        ? selection.values
        : loadWorksheetSelectedCategories(normalizedProjectId),
    [selection, normalizedProjectId]
  );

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

  const selectedCategories = useMemo(() => {
    if (!parsedData || rawSelection.length === 0) return [];
    const validKeys = new Set(categoryOptions.map((opt) => opt.key));
    return rawSelection.filter((key) =>
      key === UNCATEGORIZED_CATEGORY_FILTER ? uncategorizedCount > 0 : validKeys.has(key)
    );
  }, [parsedData, rawSelection, categoryOptions, uncategorizedCount]);

  const validCategoryKeysRef = useRef<Set<string>>(new Set());
  validCategoryKeysRef.current = new Set([
    ...categoryOptions.map((opt) => opt.key),
    ...(uncategorizedCount > 0 ? [UNCATEGORIZED_CATEGORY_FILTER] : [])
  ]);

  const setSelectedCategories = useCallback(
    (next: string[] | ((prev: string[]) => string[])) => {
      const activeId = projectIdRef.current;
      setSelection((prev) => {
        const rawBase =
          prev.projectId === activeId
            ? prev.values
            : loadWorksheetSelectedCategories(activeId);
        const valid = validCategoryKeysRef.current;
        const base = valid.size > 0 ? rawBase.filter((k) => valid.has(k)) : rawBase;
        const resolved = normalizeSelectedCategories(typeof next === "function" ? next(base) : next);
        persistWorksheetCategories(activeId, resolved);
        return { projectId: activeId, values: resolved };
      });
    },
    []
  );

  const toggleCategoryFilter = useCallback(
    (categoryKey: string) => {
      const clean = typeof categoryKey === "string" ? categoryKey.trim() : "";
      if (!clean || clean === "all") {
        setSelectedCategories([]);
        return;
      }
      setSelectedCategories((prev) =>
        prev.includes(clean) ? prev.filter((k) => k !== clean) : [...prev, clean]
      );
    },
    [setSelectedCategories]
  );

  const clearCategoryFilter = useCallback(() => {
    setSelectedCategories([]);
  }, [setSelectedCategories]);

  const setSelectedCategoryFilter = useCallback(
    (next: string) => {
      const clean = typeof next === "string" && next.trim() ? next.trim() : "all";
      setSelectedCategories(clean === "all" ? [] : [clean]);
    },
    [setSelectedCategories]
  );

  const selectedCategoryFilter =
    selectedCategories.length === 0
      ? "all"
      : selectedCategories.length === 1
      ? selectedCategories[0]
      : "__multi__";

  const activeCategoriesMeta = useMemo<WorksheetCategoryMeta[]>(() => {
    if (selectedCategories.length === 0) return [];
    const byKey = new Map(categoryOptions.map((opt) => [opt.key, opt]));
    const metas: WorksheetCategoryMeta[] = [];
    for (const key of selectedCategories) {
      if (key === UNCATEGORIZED_CATEGORY_FILTER) {
        metas.push({ key: UNCATEGORIZED_CATEGORY_FILTER, label: "Uncategorized", color: "#64748B" });
      } else {
        const match = byKey.get(key);
        if (match) metas.push({ key: match.key, label: match.label, color: match.color });
      }
    }
    return metas;
  }, [selectedCategories, categoryOptions]);

  const activeCategoryMeta = activeCategoriesMeta[0] ?? null;

  return {
    selectedCategories,
    setSelectedCategories,
    toggleCategoryFilter,
    clearCategoryFilter,
    selectedCategoryFilter,
    setSelectedCategoryFilter,
    categoryOptions,
    uncategorizedCount,
    isCategoryFiltering: selectedCategories.length > 0,
    activeCategoryMeta,
    activeCategoriesMeta
  };
}
