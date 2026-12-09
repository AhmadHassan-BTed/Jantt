import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  collectPlanAttributes,
  countActiveAttributeRules,
  getStatusRegistry,
  hasActiveAttributeFilter,
  normalizeTaskAttributeFilter,
  type JanttData,
  type NormalizedTaskAttributeFilter,
  type PlanAttributeSummary,
  type TaskAttributeFilter,
  type TaskFlagKey
} from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES } from "../constants";
import { storageService } from "../services/storage";

export interface WorksheetAttributeFilterControls {
  attributeFilter: NormalizedTaskAttributeFilter;
  attributeSummary: PlanAttributeSummary;
  isAttributeFiltering: boolean;
  activeAttributeRuleCount: number;
  setAttributeFilter: (
    next: TaskAttributeFilter | ((prev: NormalizedTaskAttributeFilter) => TaskAttributeFilter)
  ) => void;
  toggleStatusFilter: (statusId: string) => void;
  togglePriorityFilter: (priorityId: string) => void;
  toggleFlagFilter: (flag: TaskFlagKey) => void;
  toggleTagFilter: (tag: string) => void;
  togglePhaseFilter: (phase: string) => void;
  toggleCustomFieldValueFilter: (fieldKey: string, value: string) => void;
  toggleCustomFieldPresenceFilter: (fieldKey: string) => void;
  removeCustomFieldFilter: (fieldKey: string) => void;
  clearAttributeFilter: () => void;
}

export function attributeFilterStorageKey(projectId: string): string {
  return `${PROJECT_SCOPED_KEY_PREFIXES.ATTRIBUTE_FILTER}${projectId || "default"}`;
}

export function loadWorksheetAttributeFilter(projectId: string): NormalizedTaskAttributeFilter {
  const saved = storageService.getItem<unknown>(attributeFilterStorageKey(projectId));
  return normalizeTaskAttributeFilter(saved);
}

function persistWorksheetAttributeFilter(projectId: string, filter: NormalizedTaskAttributeFilter): void {
  const key = attributeFilterStorageKey(projectId);
  if (!hasActiveAttributeFilter(filter)) {
    storageService.removeItem(key);
  } else {
    storageService.setItem(key, filter);
  }
}

export function toggleStringInList(list: readonly string[], item: string): string[] {
  const clean = item.trim();
  if (!clean) return [...list];
  const lower = clean.toLowerCase();
  const exists = list.some((v) => v.toLowerCase() === lower);
  return exists ? list.filter((v) => v.toLowerCase() !== lower) : [...list, clean];
}

export function toggleCustomFieldValueInRules(
  rules: NormalizedTaskAttributeFilter["customFields"],
  fieldKey: string,
  value: string
): NormalizedTaskAttributeFilter["customFields"] {
  const cleanKey = fieldKey.trim();
  const cleanVal = value.trim();
  if (!cleanKey || !cleanVal) return rules;
  const keyLower = cleanKey.toLowerCase();
  const valLower = cleanVal.toLowerCase();
  const idx = rules.findIndex((r) => r.key.toLowerCase() === keyLower);
  if (idx < 0) {
    return [...rules, { key: cleanKey, values: [cleanVal] }];
  }
  const existing = rules[idx];
  const hasVal = existing.values.some((v) => v.toLowerCase() === valLower);
  const nextValues = hasVal
    ? existing.values.filter((v) => v.toLowerCase() !== valLower)
    : [...existing.values, cleanVal];
  if (nextValues.length === 0) {
    return rules.filter((_, i) => i !== idx);
  }
  return rules.map((r, i) => (i === idx ? { ...r, values: nextValues } : r));
}

export function toggleCustomFieldPresenceInRules(
  rules: NormalizedTaskAttributeFilter["customFields"],
  fieldKey: string
): NormalizedTaskAttributeFilter["customFields"] {
  const cleanKey = fieldKey.trim();
  if (!cleanKey) return rules;
  const keyLower = cleanKey.toLowerCase();
  const idx = rules.findIndex((r) => r.key.toLowerCase() === keyLower);
  if (idx >= 0 && rules[idx].values.length === 0) {
    return rules.filter((_, i) => i !== idx);
  }
  if (idx >= 0) {
    return rules.map((r, i) => (i === idx ? { key: cleanKey, values: [] } : r));
  }
  return [...rules, { key: cleanKey, values: [] }];
}

export function pruneAttributeFilterAgainstSummary(
  filter: NormalizedTaskAttributeFilter,
  summary: PlanAttributeSummary
): NormalizedTaskAttributeFilter {
  const validTags = new Set(summary.tags.map((t) => t.tag.toLowerCase()));
  const validPhases = new Set(summary.phases.map((p) => p.phase.toLowerCase()));
  const cfMap = new Map(
    summary.customFields.map((cf) => [cf.key.toLowerCase(), new Set(cf.values.map((v) => v.value.toLowerCase()))])
  );

  const tags = filter.tags.filter((t) => validTags.has(t.toLowerCase()));
  const phases = filter.phases.filter((p) => validPhases.has(p.toLowerCase()));
  const customFields = filter.customFields
    .filter((r) => cfMap.has(r.key.toLowerCase()))
    .map((r) => {
      if (r.values.length === 0) return r;
      const validVals = cfMap.get(r.key.toLowerCase())!;
      return { ...r, values: r.values.filter((v) => validVals.has(v.toLowerCase())) };
    })
    .filter((r, idx, arr) => {
      const orig = filter.customFields.find((o) => o.key.toLowerCase() === r.key.toLowerCase());
      if (orig && orig.values.length > 0 && r.values.length === 0) return false;
      return arr.findIndex((x) => x.key.toLowerCase() === r.key.toLowerCase()) === idx;
    });

  return {
    statuses: filter.statuses,
    priorities: filter.priorities,
    flags: filter.flags,
    tags,
    phases,
    customFields
  };
}

/**
 * Manages per-worksheet positive Attribute filter state (Status, Priority, Flags, Tags, Phases,
 * Custom Fields `task.fields`), scoped strictly by `projectId`.
 */
export function useWorksheetAttributeFilter(
  projectId: string,
  parsedData: JanttData | null,
  criticalTaskIds?: ReadonlySet<string> | null
): WorksheetAttributeFilterControls {
  const normalizedProjectId = projectId || "default";
  const projectIdRef = useRef(normalizedProjectId);
  projectIdRef.current = normalizedProjectId;

  const [state, setState] = useState<{ projectId: string; value: NormalizedTaskAttributeFilter }>(() => ({
    projectId: normalizedProjectId,
    value: loadWorksheetAttributeFilter(normalizedProjectId)
  }));

  useEffect(() => {
    setState({
      projectId: normalizedProjectId,
      value: loadWorksheetAttributeFilter(normalizedProjectId)
    });
  }, [normalizedProjectId]);

  const rawFilter = useMemo(
    () =>
      state.projectId === normalizedProjectId
        ? state.value
        : loadWorksheetAttributeFilter(normalizedProjectId),
    [state, normalizedProjectId]
  );

  const attributeSummary = useMemo(
    () => collectPlanAttributes(parsedData?.tasks, criticalTaskIds, getStatusRegistry(parsedData)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parsedData?.tasks, parsedData?.meta?.statuses, criticalTaskIds]
  );

  const attributeFilter = useMemo(() => {
    if (!parsedData) return normalizeTaskAttributeFilter(null);
    return pruneAttributeFilterAgainstSummary(rawFilter, attributeSummary);
  }, [parsedData, rawFilter, attributeSummary]);

  const setAttributeFilter = useCallback(
    (next: TaskAttributeFilter | ((prev: NormalizedTaskAttributeFilter) => TaskAttributeFilter)) => {
      const activeId = projectIdRef.current;
      setState((prev) => {
        const base = prev.projectId === activeId ? prev.value : loadWorksheetAttributeFilter(activeId);
        const resolved = normalizeTaskAttributeFilter(typeof next === "function" ? next(base) : next);
        persistWorksheetAttributeFilter(activeId, resolved);
        return { projectId: activeId, value: resolved };
      });
    },
    []
  );

  const toggleStatusFilter = useCallback(
    (statusId: string) => {
      setAttributeFilter((prev) => ({ ...prev, statuses: toggleStringInList(prev.statuses, statusId) }));
    },
    [setAttributeFilter]
  );

  const togglePriorityFilter = useCallback(
    (priorityId: string) => {
      setAttributeFilter((prev) => ({ ...prev, priorities: toggleStringInList(prev.priorities, priorityId) }));
    },
    [setAttributeFilter]
  );

  const toggleFlagFilter = useCallback(
    (flag: TaskFlagKey) => {
      setAttributeFilter((prev) => ({
        ...prev,
        flags: prev.flags.includes(flag) ? prev.flags.filter((f) => f !== flag) : [...prev.flags, flag]
      }));
    },
    [setAttributeFilter]
  );

  const toggleTagFilter = useCallback(
    (tag: string) => {
      setAttributeFilter((prev) => ({ ...prev, tags: toggleStringInList(prev.tags, tag) }));
    },
    [setAttributeFilter]
  );

  const togglePhaseFilter = useCallback(
    (phase: string) => {
      setAttributeFilter((prev) => ({ ...prev, phases: toggleStringInList(prev.phases, phase) }));
    },
    [setAttributeFilter]
  );

  const toggleCustomFieldValueFilter = useCallback(
    (fieldKey: string, value: string) => {
      setAttributeFilter((prev) => ({
        ...prev,
        customFields: toggleCustomFieldValueInRules(prev.customFields, fieldKey, value)
      }));
    },
    [setAttributeFilter]
  );

  const toggleCustomFieldPresenceFilter = useCallback(
    (fieldKey: string) => {
      setAttributeFilter((prev) => ({
        ...prev,
        customFields: toggleCustomFieldPresenceInRules(prev.customFields, fieldKey)
      }));
    },
    [setAttributeFilter]
  );

  const removeCustomFieldFilter = useCallback(
    (fieldKey: string) => {
      const lower = fieldKey.trim().toLowerCase();
      setAttributeFilter((prev) => ({
        ...prev,
        customFields: prev.customFields.filter((r) => r.key.toLowerCase() !== lower)
      }));
    },
    [setAttributeFilter]
  );

  const clearAttributeFilter = useCallback(() => {
    setAttributeFilter({});
  }, [setAttributeFilter]);

  const activeAttributeRuleCount = useMemo(() => countActiveAttributeRules(attributeFilter), [attributeFilter]);

  return {
    attributeFilter,
    attributeSummary,
    isAttributeFiltering: activeAttributeRuleCount > 0,
    activeAttributeRuleCount,
    setAttributeFilter,
    toggleStatusFilter,
    togglePriorityFilter,
    toggleFlagFilter,
    toggleTagFilter,
    togglePhaseFilter,
    toggleCustomFieldValueFilter,
    toggleCustomFieldPresenceFilter,
    removeCustomFieldFilter,
    clearAttributeFilter
  };
}
