import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  collectPlanAttributes,
  collectPlanCategories,
  countActiveExclusionRules,
  getStatusRegistry,
  hasActiveExclusions,
  isTaskMatchingAssignees,
  normalizeTaskDateScope,
  normalizeTaskExclusions,
  UNASSIGNED_PERSON_KEY,
  UNCATEGORIZED_CATEGORY_KEY,
  type JanttData,
  type NormalizedTaskExclusions,
  type PlanAttributeSummary,
  type TaskDateScopeFilter,
  type TaskExclusionConfig,
  type TaskFlagKey,
  type Team
} from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES, STORAGE_KEYS } from "../constants";
import type { EffectivePerson } from "../types";
import { storageService } from "../services/storage";
import {
  pruneAttributeFilterAgainstSummary,
  toggleCustomFieldPresenceInRules,
  toggleCustomFieldValueInRules,
  toggleStringInList
} from "./useWorksheetAttributeFilter";

export type ExclusionBehavior = "hide" | "dim";

export interface WorksheetExclusionControls {
  exclusions: NormalizedTaskExclusions;
  exclusionBehavior: ExclusionBehavior;
  setExclusionBehavior: (behavior: ExclusionBehavior) => void;
  isExclusionActive: boolean;
  activeExclusionCount: number;
  setExclusions: (
    next: TaskExclusionConfig | ((prev: NormalizedTaskExclusions) => TaskExclusionConfig)
  ) => void;
  toggleExcludedCategory: (categoryKey: string) => void;
  toggleExcludedAssignee: (assigneeKey: string) => void;
  toggleExcludedStatus: (statusId: string) => void;
  toggleExcludedPriority: (priorityId: string) => void;
  toggleExcludedFlag: (flag: TaskFlagKey) => void;
  toggleExcludedTag: (tag: string) => void;
  toggleExcludedPhase: (phase: string) => void;
  toggleExcludedCustomFieldValue: (fieldKey: string, value: string) => void;
  toggleExcludedCustomFieldPresence: (fieldKey: string) => void;
  removeExcludedCustomField: (fieldKey: string) => void;
  setExcludedDateScope: (scope: TaskDateScopeFilter) => void;
  clearExcludedDateScope: () => void;
  clearExclusions: () => void;
}

export function exclusionsStorageKey(projectId: string): string {
  return `${PROJECT_SCOPED_KEY_PREFIXES.EXCLUSIONS}${projectId || "default"}`;
}

export function loadWorksheetExclusions(projectId: string): NormalizedTaskExclusions {
  const saved = storageService.getItem<unknown>(exclusionsStorageKey(projectId));
  return normalizeTaskExclusions(saved);
}

function loadExclusionBehavior(): ExclusionBehavior {
  const saved = storageService.getItem<unknown>(STORAGE_KEYS.EXCLUSION_BEHAVIOR);
  return saved === "dim" ? "dim" : "hide";
}

function persistWorksheetExclusions(projectId: string, exclusions: NormalizedTaskExclusions): void {
  const key = exclusionsStorageKey(projectId);
  if (!hasActiveExclusions(exclusions)) {
    storageService.removeItem(key);
  } else {
    storageService.setItem(key, exclusions);
  }
}

/**
 * Manages per-worksheet negative Exclusions (Categories, People/Teams/Unassigned, Attributes,
 * and Time Scope) plus the global `exclusionBehavior` (`"hide"` default | `"dim"`).
 */
export function useWorksheetExclusions(
  projectId: string,
  parsedData: JanttData | null,
  effectivePeople: readonly EffectivePerson[] = [],
  teams: readonly Team[] = [],
  attributeSummary?: PlanAttributeSummary,
  criticalTaskIds?: ReadonlySet<string> | null
): WorksheetExclusionControls {
  const normalizedProjectId = projectId || "default";
  const projectIdRef = useRef(normalizedProjectId);
  projectIdRef.current = normalizedProjectId;

  const [state, setState] = useState<{ projectId: string; value: NormalizedTaskExclusions }>(() => ({
    projectId: normalizedProjectId,
    value: loadWorksheetExclusions(normalizedProjectId)
  }));
  const [exclusionBehavior, setExclusionBehaviorState] = useState<ExclusionBehavior>(loadExclusionBehavior);

  useEffect(() => {
    setState({
      projectId: normalizedProjectId,
      value: loadWorksheetExclusions(normalizedProjectId)
    });
  }, [normalizedProjectId]);

  const setExclusionBehavior = useCallback((next: ExclusionBehavior) => {
    const clean: ExclusionBehavior = next === "dim" ? "dim" : "hide";
    setExclusionBehaviorState(clean);
    storageService.setItem(STORAGE_KEYS.EXCLUSION_BEHAVIOR, clean);
  }, []);

  const rawExclusions = useMemo(
    () =>
      state.projectId === normalizedProjectId
        ? state.value
        : loadWorksheetExclusions(normalizedProjectId),
    [state, normalizedProjectId]
  );

  const resolvedSummary = useMemo(
    () => attributeSummary ?? collectPlanAttributes(parsedData?.tasks, criticalTaskIds, getStatusRegistry(parsedData)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attributeSummary, parsedData?.tasks, parsedData?.meta?.statuses, criticalTaskIds]
  );

  const { validCategories, hasUncategorized, validAssignees } = useMemo(() => {
    if (!parsedData) {
      return {
        validCategories: new Set<string>(),
        hasUncategorized: false,
        validAssignees: new Set<string>()
      };
    }
    const liveTasks = (parsedData.tasks || []).filter((t) => t && !t._deleted);
    const cats = new Set(collectPlanCategories(parsedData.categories, liveTasks).map((c) => c.key));
    const missingCat = liveTasks.some((t) => !t.category || !String(t.category).trim());
    const assignees = new Set<string>();
    for (const tm of teams) assignees.add(`team:${tm.id}`);
    for (const p of effectivePeople) {
      assignees.add(p.id);
      if (p.name) assignees.add(p.name);
      if (p.username) assignees.add(p.username);
    }
    for (const t of liveTasks) {
      if (typeof t.assignee === "string" && t.assignee.trim()) assignees.add(t.assignee.trim());
      if (typeof t.person === "string" && t.person.trim()) assignees.add(t.person.trim());
      if (Array.isArray(t.assignees)) {
        for (const a of t.assignees) {
          if (typeof a === "string" && a.trim()) assignees.add(a.trim());
        }
      }
      if (typeof t.teamId === "string" && t.teamId.trim()) assignees.add(`team:${t.teamId.trim()}`);
    }
    if (liveTasks.some((t) => isTaskMatchingAssignees(t, [UNASSIGNED_PERSON_KEY], effectivePeople, teams))) {
      assignees.add(UNASSIGNED_PERSON_KEY);
    }
    return { validCategories: cats, hasUncategorized: missingCat, validAssignees: assignees };
  }, [parsedData, effectivePeople, teams]);

  const exclusions = useMemo<NormalizedTaskExclusions>(() => {
    if (!parsedData) return normalizeTaskExclusions(null);
    return {
      categories: rawExclusions.categories.filter((key) =>
        key === UNCATEGORIZED_CATEGORY_KEY ? hasUncategorized : validCategories.has(key)
      ),
      assignees: rawExclusions.assignees.filter((key) => validAssignees.has(key)),
      attributes: pruneAttributeFilterAgainstSummary(rawExclusions.attributes, resolvedSummary),
      dateScope: rawExclusions.dateScope
    };
  }, [parsedData, rawExclusions, validCategories, hasUncategorized, validAssignees, resolvedSummary]);

  const setExclusions = useCallback(
    (next: TaskExclusionConfig | ((prev: NormalizedTaskExclusions) => TaskExclusionConfig)) => {
      const activeId = projectIdRef.current;
      setState((prev) => {
        const base = prev.projectId === activeId ? prev.value : loadWorksheetExclusions(activeId);
        const resolved = normalizeTaskExclusions(typeof next === "function" ? next(base) : next);
        persistWorksheetExclusions(activeId, resolved);
        return { projectId: activeId, value: resolved };
      });
    },
    []
  );

  const toggleExcludedCategory = useCallback(
    (categoryKey: string) => {
      const clean = categoryKey.trim();
      if (!clean || clean === "all") return;
      setExclusions((prev) => ({
        ...prev,
        categories: prev.categories.includes(clean)
          ? prev.categories.filter((k) => k !== clean)
          : [...prev.categories, clean]
      }));
    },
    [setExclusions]
  );

  const toggleExcludedAssignee = useCallback(
    (assigneeKey: string) => {
      const clean = assigneeKey.trim();
      if (!clean || clean === "all" || clean.startsWith("sort:")) return;
      setExclusions((prev) => ({
        ...prev,
        assignees: prev.assignees.includes(clean)
          ? prev.assignees.filter((a) => a !== clean)
          : [...prev.assignees, clean]
      }));
    },
    [setExclusions]
  );

  const toggleExcludedStatus = useCallback(
    (statusId: string) => {
      setExclusions((prev) => ({
        ...prev,
        attributes: { ...prev.attributes, statuses: toggleStringInList(prev.attributes.statuses, statusId) }
      }));
    },
    [setExclusions]
  );

  const toggleExcludedPriority = useCallback(
    (priorityId: string) => {
      setExclusions((prev) => ({
        ...prev,
        attributes: { ...prev.attributes, priorities: toggleStringInList(prev.attributes.priorities, priorityId) }
      }));
    },
    [setExclusions]
  );

  const toggleExcludedFlag = useCallback(
    (flag: TaskFlagKey) => {
      setExclusions((prev) => ({
        ...prev,
        attributes: {
          ...prev.attributes,
          flags: prev.attributes.flags.includes(flag)
            ? prev.attributes.flags.filter((f) => f !== flag)
            : [...prev.attributes.flags, flag]
        }
      }));
    },
    [setExclusions]
  );

  const toggleExcludedTag = useCallback(
    (tag: string) => {
      setExclusions((prev) => ({
        ...prev,
        attributes: { ...prev.attributes, tags: toggleStringInList(prev.attributes.tags, tag) }
      }));
    },
    [setExclusions]
  );

  const toggleExcludedPhase = useCallback(
    (phase: string) => {
      setExclusions((prev) => ({
        ...prev,
        attributes: { ...prev.attributes, phases: toggleStringInList(prev.attributes.phases, phase) }
      }));
    },
    [setExclusions]
  );

  const toggleExcludedCustomFieldValue = useCallback(
    (fieldKey: string, value: string) => {
      setExclusions((prev) => ({
        ...prev,
        attributes: {
          ...prev.attributes,
          customFields: toggleCustomFieldValueInRules(prev.attributes.customFields, fieldKey, value)
        }
      }));
    },
    [setExclusions]
  );

  const toggleExcludedCustomFieldPresence = useCallback(
    (fieldKey: string) => {
      setExclusions((prev) => ({
        ...prev,
        attributes: {
          ...prev.attributes,
          customFields: toggleCustomFieldPresenceInRules(prev.attributes.customFields, fieldKey)
        }
      }));
    },
    [setExclusions]
  );

  const removeExcludedCustomField = useCallback(
    (fieldKey: string) => {
      const lower = fieldKey.trim().toLowerCase();
      setExclusions((prev) => ({
        ...prev,
        attributes: {
          ...prev.attributes,
          customFields: prev.attributes.customFields.filter((r) => r.key.toLowerCase() !== lower)
        }
      }));
    },
    [setExclusions]
  );

  const setExcludedDateScope = useCallback(
    (scope: TaskDateScopeFilter) => {
      setExclusions((prev) => ({ ...prev, dateScope: normalizeTaskDateScope(scope) }));
    },
    [setExclusions]
  );

  const clearExcludedDateScope = useCallback(() => {
    setExclusions((prev) => ({ ...prev, dateScope: { mode: "all" } }));
  }, [setExclusions]);

  const clearExclusions = useCallback(() => {
    setExclusions({});
  }, [setExclusions]);

  const activeExclusionCount = useMemo(() => countActiveExclusionRules(exclusions), [exclusions]);

  return {
    exclusions,
    exclusionBehavior,
    setExclusionBehavior,
    isExclusionActive: activeExclusionCount > 0,
    activeExclusionCount,
    setExclusions,
    toggleExcludedCategory,
    toggleExcludedAssignee,
    toggleExcludedStatus,
    toggleExcludedPriority,
    toggleExcludedFlag,
    toggleExcludedTag,
    toggleExcludedPhase,
    toggleExcludedCustomFieldValue,
    toggleExcludedCustomFieldPresence,
    removeExcludedCustomField,
    setExcludedDateScope,
    clearExcludedDateScope,
    clearExclusions
  };
}
