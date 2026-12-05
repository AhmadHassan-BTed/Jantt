import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Ban,
  ChevronDown,
  CircleDot,
  Flag,
  Layers,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Users,
  X
} from "lucide-react";
import {
  NO_PRIORITY_KEY,
  UNASSIGNED_PERSON_KEY,
  type NormalizedTaskAttributeFilter,
  type PlanAttributeSummary,
  type TaskFlagKey
} from "@jantt/core";
import type { usePeopleTeams } from "../../hooks/usePeopleTeams";
import { SearchableMultiSelectPicker, type SearchablePickerOption } from "./SearchableMultiSelectPicker";

export type RuleDimensionId =
  | "people"
  | "category"
  | "status"
  | "priority"
  | "flags"
  | "tags"
  | "phases"
  | "customFields";

export interface IncludePeopleRuleConfig {
  people: ReturnType<typeof usePeopleTeams>;
  assigneeCounts: Map<string, number>;
  unassignedCount: number;
  isPersonActive: boolean;
  hasConflict: boolean;
  onSelectSortAssignee?: () => void;
}

export interface ExcludePeopleRuleConfig {
  options: SearchablePickerOption[];
  selectedKeys: string[];
  onToggle: (key: string) => void;
  onClear: () => void;
  hasConflict: boolean;
}

export interface CategoryRuleConfig {
  options: SearchablePickerOption[];
  selectedKeys: string[];
  onToggle: (key: string) => void;
  onClear: () => void;
  liveTaskCount: number;
  hasConflict: boolean;
}

export interface AttributeRuleConfig {
  value: NormalizedTaskAttributeFilter;
  opposite?: NormalizedTaskAttributeFilter;
  summary: PlanAttributeSummary;
  onToggleStatus: (statusId: string) => void;
  onTogglePriority: (priorityId: string) => void;
  onToggleFlag: (flag: TaskFlagKey) => void;
  onToggleTag: (tag: string) => void;
  onTogglePhase: (phase: string) => void;
  onToggleCustomFieldValue: (fieldKey: string, val: string) => void;
  onToggleCustomFieldPresence: (fieldKey: string) => void;
  onRemoveCustomField: (fieldKey: string) => void;
  onClear: () => void;
}

export interface TaskRuleBuilderProps {
  mode: "include" | "exclude";
  activeCount: number;
  onClearAll: () => void;
  includePeople?: IncludePeopleRuleConfig;
  excludePeople?: ExcludePeopleRuleConfig;
  category?: CategoryRuleConfig;
  attributes?: AttributeRuleConfig;
  /** Leaves out every task count (people, picker rows, custom fields) for a view-only viewer of a plan with meta.hideCounts. */
  hideCounts?: boolean;
}

const CUSTOM_FIELD_ANY_KEY = "__any_custom_field_value__";
const caseInsensitiveEquals = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function orderUsedFirst<T>(items: readonly T[], isUsedOrSelected: (item: T) => boolean): T[] {
  const used: T[] = [];
  const unused: T[] = [];
  for (const item of items) {
    if (isUsedOrSelected(item)) used.push(item);
    else unused.push(item);
  }
  return [...used, ...unused];
}

export const TaskRuleBuilder: React.FC<TaskRuleBuilderProps> = ({
  mode,
  activeCount,
  onClearAll,
  includePeople,
  excludePeople,
  category,
  attributes,
  hideCounts = false
}) => {
  const isExclude = mode === "exclude";
  const iconColor = isExclude ? "var(--jantt-icon-exclude, #FB7185)" : "var(--jantt-icon-attr, #C4B5FD)";

  const [stagedField, setStagedField] = useState<RuleDimensionId | null>(null);
  const [autoOpenField, setAutoOpenField] = useState<RuleDimensionId | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [selectedFieldKey, setSelectedFieldKey] = useState<string>("");

  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const morePopupRef = useRef<HTMLDivElement>(null);
  const includePeopleSelectRef = useRef<HTMLSelectElement>(null);
  const [morePortalHost, setMorePortalHost] = useState<HTMLElement | null>(null);
  const [morePopupStyle, setMorePopupStyle] = useState<React.CSSProperties>({});

  const attrVal = attributes?.value;
  const attrOpp = attributes?.opposite;
  const summary = attributes?.summary;

  const selectedStatusesLower = useMemo(
    () => new Set((attrVal?.statuses || []).map((s) => s.toLowerCase())),
    [attrVal?.statuses]
  );
  const oppositeStatusesLower = useMemo(
    () => new Set((attrOpp?.statuses || []).map((s) => s.toLowerCase())),
    [attrOpp?.statuses]
  );
  const selectedPrioritiesLower = useMemo(
    () => new Set((attrVal?.priorities || []).map((p) => p.toLowerCase())),
    [attrVal?.priorities]
  );
  const oppositePrioritiesLower = useMemo(
    () => new Set((attrOpp?.priorities || []).map((p) => p.toLowerCase())),
    [attrOpp?.priorities]
  );
  const selectedFlags = useMemo(() => new Set<string>(attrVal?.flags || []), [attrVal?.flags]);
  const oppositeFlags = useMemo(() => new Set<string>(attrOpp?.flags || []), [attrOpp?.flags]);
  const selectedTagsLower = useMemo(
    () => new Set((attrVal?.tags || []).map((t) => t.toLowerCase())),
    [attrVal?.tags]
  );
  const oppositeTagsLower = useMemo(
    () => new Set((attrOpp?.tags || []).map((t) => t.toLowerCase())),
    [attrOpp?.tags]
  );
  const selectedPhasesLower = useMemo(
    () => new Set((attrVal?.phases || []).map((p) => p.toLowerCase())),
    [attrVal?.phases]
  );
  const oppositePhasesLower = useMemo(
    () => new Set((attrOpp?.phases || []).map((p) => p.toLowerCase())),
    [attrOpp?.phases]
  );

  const buildPickerOptions = useCallback(
    <T,>(
      items: readonly T[],
      getMeta: (item: T) => { key: string; label: string; color?: string; count: number },
      selectedSet: ReadonlySet<string>,
      oppositeSet: ReadonlySet<string>,
      normalizeKey: (key: string) => string = (k) => k.toLowerCase()
    ): SearchablePickerOption[] =>
      items.map((item) => {
        const { key, label, color, count } = getMeta(item);
        const norm = normalizeKey(key);
        const active = selectedSet.has(norm);
        const opp = oppositeSet.has(norm);
        return {
          key,
          label,
          color,
          count,
          oppositeBadge: opp ? (isExclude ? "Included" : "Excluded") : null,
          conflict: active && opp
        };
      }),
    [isExclude]
  );

  const statusOptions = useMemo(() => {
    if (!summary) return [];
    const ordered = orderUsedFirst(
      summary.statuses,
      (st) => st.count > 0 || selectedStatusesLower.has(st.id.toLowerCase())
    );
    return buildPickerOptions(
      ordered,
      (st) => ({ key: st.id, label: st.label, color: st.color, count: st.count }),
      selectedStatusesLower,
      oppositeStatusesLower
    );
  }, [summary, selectedStatusesLower, oppositeStatusesLower, buildPickerOptions]);

  const priorityOptions = useMemo(() => {
    if (!summary) return [];
    return buildPickerOptions(
      summary.priorities,
      (prio) => ({
        key: prio.id,
        label: prio.id === NO_PRIORITY_KEY ? "No Priority" : prio.label,
        color: prio.color,
        count: prio.count
      }),
      selectedPrioritiesLower,
      oppositePrioritiesLower
    );
  }, [summary, selectedPrioritiesLower, oppositePrioritiesLower, buildPickerOptions]);

  const flagOptions = useMemo(() => {
    if (!summary) return [];
    const ordered = orderUsedFirst(summary.flags, (f) => f.count > 0 || selectedFlags.has(f.id));
    return buildPickerOptions(
      ordered,
      (flag) => ({ key: flag.id, label: flag.label, color: flag.color, count: flag.count }),
      selectedFlags,
      oppositeFlags,
      (k) => k
    );
  }, [summary, selectedFlags, oppositeFlags, buildPickerOptions]);

  const tagOptions = useMemo(() => {
    if (!summary) return [];
    return buildPickerOptions(
      summary.tags,
      (item) => ({ key: item.tag, label: `#${item.tag}`, count: item.count }),
      selectedTagsLower,
      oppositeTagsLower
    );
  }, [summary, selectedTagsLower, oppositeTagsLower, buildPickerOptions]);

  const phaseOptions = useMemo(() => {
    if (!summary) return [];
    return buildPickerOptions(
      summary.phases,
      (item) => ({ key: item.phase, label: item.phase, count: item.count }),
      selectedPhasesLower,
      oppositePhasesLower
    );
  }, [summary, selectedPhasesLower, oppositePhasesLower, buildPickerOptions]);

  const activeFieldKey = useMemo(() => {
    if (!summary) return "";
    if (selectedFieldKey && summary.customFields.some((f) => f.key === selectedFieldKey)) {
      return selectedFieldKey;
    }
    if (attrVal && attrVal.customFields.length > 0) {
      const firstActive = summary.customFields.find(
        (f) => f.key.toLowerCase() === attrVal.customFields[0].key.toLowerCase()
      );
      if (firstActive) return firstActive.key;
    }
    return summary.customFields[0]?.key || "";
  }, [selectedFieldKey, summary, attrVal]);

  const activeCustomFieldMeta = useMemo(
    () => summary?.customFields.find((f) => f.key === activeFieldKey) || null,
    [summary, activeFieldKey]
  );

  const activeCustomFieldRule = useMemo(
    () =>
      activeCustomFieldMeta && attrVal
        ? attrVal.customFields.find((r) => r.key.toLowerCase() === activeCustomFieldMeta.key.toLowerCase()) || null
        : null,
    [attrVal, activeCustomFieldMeta]
  );

  const oppositeCustomFieldRule = useMemo(
    () =>
      activeCustomFieldMeta && attrOpp?.customFields
        ? attrOpp.customFields.find((r) => r.key.toLowerCase() === activeCustomFieldMeta.key.toLowerCase()) || null
        : null,
    [activeCustomFieldMeta, attrOpp?.customFields]
  );

  const customFieldValueOptions = useMemo<SearchablePickerOption[]>(() => {
    if (!activeCustomFieldMeta) return [];
    const anyActive = Boolean(activeCustomFieldRule && activeCustomFieldRule.values.length === 0);
    const anyOpposite = Boolean(oppositeCustomFieldRule);
    return [
      {
        key: CUSTOM_FIELD_ANY_KEY,
        label: "Any value",
        count: activeCustomFieldMeta.count,
        oppositeBadge: anyOpposite ? (isExclude ? "Included" : "Excluded") : null,
        conflict: anyActive && anyOpposite
      },
      ...activeCustomFieldMeta.values.map((valItem): SearchablePickerOption => {
        const lower = valItem.value.toLowerCase();
        const active = Boolean(
          activeCustomFieldRule && activeCustomFieldRule.values.some((v) => v.toLowerCase() === lower)
        );
        const opp = Boolean(
          oppositeCustomFieldRule &&
            (oppositeCustomFieldRule.values.length === 0 ||
              oppositeCustomFieldRule.values.some((v) => v.toLowerCase() === lower))
        );
        return {
          key: valItem.value,
          label: valItem.value,
          count: valItem.count,
          oppositeBadge: opp ? (isExclude ? "Included" : "Excluded") : null,
          conflict: active && opp
        };
      })
    ];
  }, [activeCustomFieldMeta, activeCustomFieldRule, oppositeCustomFieldRule, isExclude]);

  const selectedCustomFieldValueKeys = useMemo(() => {
    if (!activeCustomFieldRule) return [];
    return activeCustomFieldRule.values.length === 0 ? [CUSTOM_FIELD_ANY_KEY] : activeCustomFieldRule.values;
  }, [activeCustomFieldRule]);

  const hasCustomFieldOverlap = useMemo(() => {
    if (!attrOpp?.customFields?.length || !attrVal?.customFields?.length) return false;
    for (const rule of attrVal.customFields) {
      const keyLower = rule.key.toLowerCase();
      const oppRule = attrOpp.customFields.find((r) => r.key.toLowerCase() === keyLower);
      if (!oppRule) continue;
      if (rule.values.length === 0 || oppRule.values.length === 0) return true;
      const oppVals = new Set(oppRule.values.map((v) => v.toLowerCase()));
      if (rule.values.some((v) => oppVals.has(v.toLowerCase()))) return true;
    }
    return false;
  }, [attrOpp?.customFields, attrVal?.customFields]);

  const hasAttributeOverlap = useMemo(() => {
    if (!attrOpp || !attrVal) return false;
    return (
      attrVal.statuses.some((s) => oppositeStatusesLower.has(s.toLowerCase())) ||
      attrVal.priorities.some((p) => oppositePrioritiesLower.has(p.toLowerCase())) ||
      attrVal.flags.some((f) => oppositeFlags.has(f)) ||
      attrVal.tags.some((t) => oppositeTagsLower.has(t.toLowerCase())) ||
      attrVal.phases.some((p) => oppositePhasesLower.has(p.toLowerCase())) ||
      hasCustomFieldOverlap
    );
  }, [
    attrOpp,
    attrVal,
    oppositeStatusesLower,
    oppositePrioritiesLower,
    oppositeFlags,
    oppositeTagsLower,
    oppositePhasesLower,
    hasCustomFieldOverlap
  ]);

  const hasPeopleAvailable = isExclude
    ? Boolean(excludePeople && excludePeople.options.length > 0)
    : Boolean(includePeople);
  const hasCategoryAvailable = Boolean(category && category.options.length > 0);
  const hasStatusAvailable = Boolean(attributes && (statusOptions.length > 0 || (attrVal?.statuses.length || 0) > 0));
  const hasPriorityAvailable = Boolean(
    attributes && (priorityOptions.length > 0 || (attrVal?.priorities.length || 0) > 0)
  );
  const hasFlagsAvailable = Boolean(attributes && (flagOptions.length > 0 || (attrVal?.flags.length || 0) > 0));
  const hasTagsAvailable = Boolean(attributes && ((summary?.tags.length || 0) > 0 || (attrVal?.tags.length || 0) > 0));
  const hasPhasesAvailable = Boolean(
    attributes && ((summary?.phases.length || 0) > 0 || (attrVal?.phases.length || 0) > 0)
  );
  const hasCustomFieldsAvailable = Boolean(attributes && summary && summary.customFields.length > 0 && activeCustomFieldMeta);

  const isDimensionActive = useCallback(
    (dim: RuleDimensionId): boolean => {
      switch (dim) {
        case "people":
          return isExclude
            ? (excludePeople?.selectedKeys.length || 0) > 0
            : Boolean(
                includePeople?.people.selectedPersonFilter && includePeople.people.selectedPersonFilter !== "all"
              );
        case "category":
          return (category?.selectedKeys.length || 0) > 0;
        case "status":
          return (attrVal?.statuses.length || 0) > 0;
        case "priority":
          return (attrVal?.priorities.length || 0) > 0;
        case "flags":
          return (attrVal?.flags.length || 0) > 0;
        case "tags":
          return (attrVal?.tags.length || 0) > 0;
        case "phases":
          return (attrVal?.phases.length || 0) > 0;
        case "customFields":
          return (attrVal?.customFields.length || 0) > 0;
      }
    },
    [isExclude, excludePeople, includePeople, category, attrVal]
  );

  const isDimensionVisible = useCallback(
    (dim: RuleDimensionId) => isDimensionActive(dim) || stagedField === dim,
    [isDimensionActive, stagedField]
  );

  const clearSelectionList = useCallback((keys: readonly string[], toggleFn: (key: string) => void) => {
    for (const key of [...keys]) {
      toggleFn(key);
    }
  }, []);

  const clearDimension = useCallback(
    (dim: RuleDimensionId) => {
      switch (dim) {
        case "people":
          if (isExclude) excludePeople?.onClear();
          else includePeople?.people.setSelectedPersonFilter("all");
          break;
        case "category":
          category?.onClear();
          break;
        case "status":
          if (attributes) clearSelectionList(attributes.value.statuses, attributes.onToggleStatus);
          break;
        case "priority":
          if (attributes) clearSelectionList(attributes.value.priorities, attributes.onTogglePriority);
          break;
        case "flags":
          if (attributes) clearSelectionList(attributes.value.flags, (k) => attributes.onToggleFlag(k as TaskFlagKey));
          break;
        case "tags":
          if (attributes) clearSelectionList(attributes.value.tags, attributes.onToggleTag);
          break;
        case "phases":
          if (attributes) clearSelectionList(attributes.value.phases, attributes.onTogglePhase);
          break;
        case "customFields":
          if (attributes) {
            for (const rule of [...attributes.value.customFields]) {
              attributes.onRemoveCustomField(rule.key);
            }
          }
          break;
      }
      setStagedField((prev) => (prev === dim ? null : prev));
      setAutoOpenField((prev) => (prev === dim ? null : prev));
    },
    [isExclude, excludePeople, includePeople, category, attributes, clearSelectionList]
  );

  const handleAddDimension = useCallback(
    (dim: RuleDimensionId) => {
      setMoreOpen(false);
      setStagedField(dim);
      const shouldAutoOpen = dim !== "customFields" && !(dim === "people" && !isExclude);
      setAutoOpenField(shouldAutoOpen ? dim : null);
      if (dim === "people" && !isExclude) {
        requestAnimationFrame(() => includePeopleSelectRef.current?.focus());
      }
    },
    [isExclude]
  );

  const handlePickerOpenChange = useCallback(
    (dim: RuleDimensionId, isOpen: boolean) => {
      if (!isOpen) {
        setAutoOpenField((prev) => (prev === dim ? null : prev));
        if (!isDimensionActive(dim)) {
          setStagedField((prev) => (prev === dim ? null : prev));
        }
      }
    },
    [isDimensionActive]
  );

  // Position & outside-click/Escape handling for the "+ More" menu
  const updateMorePosition = useCallback(() => {
    if (!moreOpen || !moreTriggerRef.current) return;
    const appHost = moreTriggerRef.current.closest<HTMLElement>(".playground-app");
    if (!appHost) {
      setMorePortalHost(null);
      setMorePopupStyle({});
      return;
    }
    setMorePortalHost(appHost);
    const rect = moreTriggerRef.current.getBoundingClientRect();
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const width = Math.min(264, Math.max(210, vw - 16));
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const availHeight = openUp ? spaceAbove : spaceBelow;
    const popupMaxHeight = Math.max(140, Math.min(340, availHeight - 4));
    setMorePopupStyle(
      openUp
        ? {
            position: "fixed",
            left,
            right: "auto",
            top: "auto",
            width,
            bottom: Math.max(8, vh - rect.top + 4),
            maxHeight: popupMaxHeight,
            zIndex: 11500
          }
        : {
            position: "fixed",
            left,
            right: "auto",
            bottom: "auto",
            width,
            top: Math.max(8, rect.bottom + 4),
            maxHeight: popupMaxHeight,
            zIndex: 11500
          }
    );
  }, [moreOpen]);

  useLayoutEffect(() => {
    if (moreOpen) updateMorePosition();
  }, [moreOpen, updateMorePosition]);

  useEffect(() => {
    if (!moreOpen) return;
    const handlePointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (morePopupRef.current?.contains(target) || moreTriggerRef.current?.contains(target)) return;
      setMoreOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMoreOpen(false);
        moreTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", updateMorePosition);
    window.addEventListener("scroll", updateMorePosition, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", updateMorePosition);
      window.removeEventListener("scroll", updateMorePosition, true);
    };
  }, [moreOpen, updateMorePosition]);

  const primaryQuickAdds: Array<{ id: RuleDimensionId; label: string; icon: React.ReactNode; ariaLabel: string }> =
    [
      hasPeopleAvailable && !isDimensionVisible("people")
        ? {
            id: "people" as const,
            label: "People",
            icon: <Users size={11} strokeWidth={2.1} aria-hidden="true" />,
            ariaLabel: isExclude ? "Add people exclusion" : "Add people filter"
          }
        : null,
      hasCategoryAvailable && !isDimensionVisible("category")
        ? {
            id: "category" as const,
            label: "Category",
            icon: <Tag size={11} strokeWidth={2.1} aria-hidden="true" />,
            ariaLabel: isExclude ? "Add category exclusion" : "Add category filter"
          }
        : null,
      hasStatusAvailable && !isDimensionVisible("status")
        ? {
            id: "status" as const,
            label: "Status",
            icon: <CircleDot size={11} strokeWidth={2.1} aria-hidden="true" />,
            ariaLabel: isExclude ? "Add status exclusion" : "Add status filter"
          }
        : null,
      hasPriorityAvailable && !isDimensionVisible("priority")
        ? {
            id: "priority" as const,
            label: "Priority",
            icon: <Flag size={11} strokeWidth={2.1} aria-hidden="true" />,
            ariaLabel: isExclude ? "Add priority exclusion" : "Add priority filter"
          }
        : null
    ].filter((item): item is NonNullable<typeof item> => item !== null);

  const secondaryMoreOptions: Array<{
    id: RuleDimensionId;
    label: string;
    hint: string;
    count: number;
    icon: React.ReactNode;
  }> = [
    hasFlagsAvailable && !isDimensionVisible("flags")
      ? {
          id: "flags" as const,
          label: "Traits & Flags",
          hint: "Milestones, Locked, Critical…",
          count: summary?.flags.filter((f) => f.count > 0).length || flagOptions.length,
          icon: <SlidersHorizontal size={12} strokeWidth={2} style={{ color: iconColor }} aria-hidden="true" />
        }
      : null,
    hasTagsAvailable && !isDimensionVisible("tags")
      ? {
          id: "tags" as const,
          label: "Tags",
          hint: "#labels attached to tasks",
          count: summary?.tags.length || 0,
          icon: <Tag size={12} strokeWidth={2} style={{ color: iconColor }} aria-hidden="true" />
        }
      : null,
    hasPhasesAvailable && !isDimensionVisible("phases")
      ? {
          id: "phases" as const,
          label: "Phase",
          hint: "Project phases",
          count: summary?.phases.length || 0,
          icon: <Layers size={12} strokeWidth={2} style={{ color: iconColor }} aria-hidden="true" />
        }
      : null,
    hasCustomFieldsAvailable && !isDimensionVisible("customFields")
      ? {
          id: "customFields" as const,
          label: "Custom Fields",
          hint: (summary?.customFields || [])
            .slice(0, 2)
            .map((f) => f.key)
            .join(", "),
          count: summary?.customFields.length || 0,
          icon: <Sparkles size={12} strokeWidth={2} style={{ color: iconColor }} aria-hidden="true" />
        }
      : null
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  const renderRuleCard = (
    dim: RuleDimensionId,
    title: string,
    icon: React.ReactNode,
    body: React.ReactNode,
    conflictNote?: string | null
  ) => (
    <div key={dim} className={`toolbar-rule-card${isExclude ? " is-exclude" : ""}`}>
      <div className="toolbar-rule-card-header">
        <span className="toolbar-rule-card-title">
          {icon}
          <span>{title}</span>
        </span>
        <button
          type="button"
          className="toolbar-rule-remove-btn"
          onClick={() => clearDimension(dim)}
          aria-label={isExclude ? `Remove ${title.toLowerCase()} exclusion` : `Remove ${title.toLowerCase()} filter`}
          title={isExclude ? `Clear & remove ${title} exclusion` : `Clear & remove ${title} filter`}
        >
          <X size={11} />
        </button>
      </div>
      {conflictNote && (
        <div className="toolbar-conflict-hint" role="note">
          {conflictNote}
        </div>
      )}
      {body}
    </div>
  );

  const visibleAttributePickers = attributes
    ? [
        {
          id: "status" as const,
          visible: hasStatusAvailable && isDimensionVisible("status"),
          title: "Status",
          icon: <CircleDot size={11} strokeWidth={2.1} style={{ color: iconColor }} aria-hidden="true" />,
          options: statusOptions,
          selectedKeys: attributes.value.statuses,
          onToggleKey: attributes.onToggleStatus,
          placeholder: isExclude ? "Exclude statuses..." : "All Statuses",
          pluralLabel: "Statuses",
          searchPlaceholder: "Search statuses...",
          emptySearchText: "No matching statuses",
          resetRowLabel: isExclude ? "No Status Exclusions" : "All Statuses",
          triggerAriaLabel: isExclude ? "Exclude statuses" : "Filter by status",
          searchAriaLabel: isExclude ? "Search statuses to exclude" : "Search statuses",
          listAriaLabel: isExclude ? "Exclude statuses list" : "Statuses list",
          selectedPillsAriaLabel: isExclude ? "Selected excluded statuses" : "Selected statuses",
          keyEquals: caseInsensitiveEquals
        },
        {
          id: "priority" as const,
          visible: hasPriorityAvailable && isDimensionVisible("priority"),
          title: "Priority",
          icon: <Flag size={11} strokeWidth={2.1} style={{ color: iconColor }} aria-hidden="true" />,
          options: priorityOptions,
          selectedKeys: attributes.value.priorities,
          onToggleKey: attributes.onTogglePriority,
          placeholder: isExclude ? "Exclude priorities..." : "All Priorities",
          pluralLabel: "Priorities",
          searchPlaceholder: "Search priorities...",
          emptySearchText: "No matching priorities",
          resetRowLabel: isExclude ? "No Priority Exclusions" : "All Priorities",
          triggerAriaLabel: isExclude ? "Exclude priorities" : "Filter by priority",
          searchAriaLabel: isExclude ? "Search priorities to exclude" : "Search priorities",
          listAriaLabel: isExclude ? "Exclude priorities list" : "Priorities list",
          selectedPillsAriaLabel: isExclude ? "Selected excluded priorities" : "Selected priorities",
          keyEquals: caseInsensitiveEquals
        },
        {
          id: "flags" as const,
          visible: hasFlagsAvailable && isDimensionVisible("flags"),
          title: "Traits & Flags",
          icon: <SlidersHorizontal size={11} strokeWidth={2.1} style={{ color: iconColor }} aria-hidden="true" />,
          options: flagOptions,
          selectedKeys: attributes.value.flags,
          onToggleKey: (key: string) => attributes.onToggleFlag(key as TaskFlagKey),
          placeholder: isExclude ? "Exclude traits & flags..." : "All Traits & Flags",
          pluralLabel: "Traits",
          searchPlaceholder: "Search traits & flags...",
          emptySearchText: "No matching traits & flags",
          resetRowLabel: isExclude ? "No Trait Exclusions" : "All Traits & Flags",
          triggerAriaLabel: isExclude ? "Exclude task traits and flags" : "Filter by task traits and flags",
          searchAriaLabel: isExclude ? "Search traits and flags to exclude" : "Search traits and flags",
          listAriaLabel: isExclude ? "Exclude traits and flags list" : "Traits and flags list",
          selectedPillsAriaLabel: isExclude ? "Selected excluded traits and flags" : "Selected traits and flags",
          keyEquals: undefined
        },
        {
          id: "tags" as const,
          visible: hasTagsAvailable && isDimensionVisible("tags"),
          title: "Tags",
          icon: <Tag size={11} strokeWidth={2.1} style={{ color: iconColor }} aria-hidden="true" />,
          options: tagOptions,
          selectedKeys: attributes.value.tags,
          onToggleKey: attributes.onToggleTag,
          placeholder: isExclude ? "Exclude tags..." : "All Tags",
          pluralLabel: "Tags",
          searchPlaceholder: "Search tags...",
          emptySearchText: "No matching tags",
          resetRowLabel: isExclude ? "No Tag Exclusions" : "All Tags",
          triggerAriaLabel: isExclude ? "Exclude tags" : "Filter by tags",
          searchAriaLabel: isExclude ? "Search tags to exclude" : "Search tags",
          listAriaLabel: isExclude ? "Exclude tags list" : "Tags list",
          selectedPillsAriaLabel: isExclude ? "Selected excluded tags" : "Selected tags",
          keyEquals: caseInsensitiveEquals
        },
        {
          id: "phases" as const,
          visible: hasPhasesAvailable && isDimensionVisible("phases"),
          title: "Phase",
          icon: <Layers size={11} strokeWidth={2.1} style={{ color: iconColor }} aria-hidden="true" />,
          options: phaseOptions,
          selectedKeys: attributes.value.phases,
          onToggleKey: attributes.onTogglePhase,
          placeholder: isExclude ? "Exclude phases..." : "All Phases",
          pluralLabel: "Phases",
          searchPlaceholder: "Search phases...",
          emptySearchText: "No matching phases",
          resetRowLabel: isExclude ? "No Phase Exclusions" : "All Phases",
          triggerAriaLabel: isExclude ? "Exclude phases" : "Filter by phase",
          searchAriaLabel: isExclude ? "Search phases to exclude" : "Search phases",
          listAriaLabel: isExclude ? "Exclude phases list" : "Phases list",
          selectedPillsAriaLabel: isExclude ? "Selected excluded phases" : "Selected phases",
          keyEquals: caseInsensitiveEquals
        }
      ].filter((cfg) => cfg.visible)
    : [];

  const hasVisibleRuleCard =
    (hasPeopleAvailable && isDimensionVisible("people")) ||
    (hasCategoryAvailable && isDimensionVisible("category")) ||
    visibleAttributePickers.length > 0 ||
    (hasCustomFieldsAvailable && isDimensionVisible("customFields"));

  const morePopupContent = moreOpen ? (
    <div
      ref={morePopupRef}
      data-nested-picker-popup="true"
      className={`toolbar-popover-card toolbar-rule-more-menu${isExclude ? " is-exclude" : ""}`}
      role="dialog"
      aria-label={isExclude ? "More exclusion fields menu" : "More filter fields menu"}
      style={morePortalHost ? morePopupStyle : undefined}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="toolbar-rule-more-list" role="group" aria-label={isExclude ? "More exclusion fields" : "More filter fields"}>
        {secondaryMoreOptions.map((item) => (
          <button
            key={item.id}
            type="button"
            className="toolbar-rule-more-item"
            onClick={() => handleAddDimension(item.id)}
          >
            <span className="toolbar-rule-more-item-main">
              {item.icon}
              <span className="toolbar-rule-more-item-copy">
                <span className="toolbar-rule-more-item-label">{item.label}</span>
                {item.hint && <span className="toolbar-rule-more-item-hint">{item.hint}</span>}
              </span>
            </span>
            <span className="toolbar-category-row-count">{item.count}</span>
          </button>
        ))}
      </div>
    </div>
  ) : null;

  return (
    <div className={`toolbar-popover-section toolbar-criteria-section${isExclude ? " is-exclude" : ""}`}>
      <div className="toolbar-popover-label">
        {isExclude ? (
          <Ban size={12} style={{ color: iconColor }} />
        ) : (
          <SlidersHorizontal size={13} strokeWidth={2.1} style={{ color: iconColor }} />
        )}
        <span>{isExclude ? "Exclude By" : "Filter By"}</span>
        {activeCount > 0 && (
          <>
            <span className={`toolbar-category-subbadge${isExclude ? " is-exclude" : ""}`}>
              {activeCount} {isExclude ? "excluded" : "selected"}
            </span>
            <button
              type="button"
              className={`toolbar-popover-clear-btn${isExclude ? " is-exclude" : ""}`}
              style={{ marginLeft: "4px" }}
              onClick={() => {
                setStagedField(null);
                setAutoOpenField(null);
                onClearAll();
              }}
              title={isExclude ? "Clear field exclusions" : "Clear field filters"}
            >
              Clear
            </button>
          </>
        )}
      </div>

      {/* Quick-add bar (Linear / Notion style) — anchored above rule cards so pills never jump on close */}
      {(primaryQuickAdds.length > 0 || secondaryMoreOptions.length > 0) && (
        <div
          className="toolbar-rule-add-bar"
          data-rule-add-bar="true"
          role="group"
          aria-label={isExclude ? "Add exclusion rule" : "Add filter rule"}
        >
          {primaryQuickAdds.map((btn) => (
            <button
              key={btn.id}
              type="button"
              className={`toolbar-rule-add-pill${isExclude ? " is-exclude" : ""}`}
              onClick={() => handleAddDimension(btn.id)}
              aria-label={btn.ariaLabel}
            >
              <Plus size={10} strokeWidth={2.5} aria-hidden="true" />
              {btn.icon}
              <span>{btn.label}</span>
            </button>
          ))}
          {secondaryMoreOptions.length > 0 && (
            <div className="toolbar-rule-more-anchor">
              <button
                ref={moreTriggerRef}
                type="button"
                className={`toolbar-rule-add-pill is-more${isExclude ? " is-exclude" : ""}${moreOpen ? " is-open" : ""}`}
                onClick={() => setMoreOpen((prev) => !prev)}
                aria-expanded={moreOpen}
                aria-haspopup="dialog"
                aria-label={isExclude ? "More exclusions" : "More filters"}
              >
                <Plus size={10} strokeWidth={2.5} aria-hidden="true" />
                <span>More</span>
                <ChevronDown size={10} strokeWidth={2.4} className={`toolbar-picker-chevron${moreOpen ? " is-open" : ""}`} aria-hidden="true" />
              </button>
              {morePopupContent && (morePortalHost ? createPortal(morePopupContent, morePortalHost) : morePopupContent)}
            </div>
          )}
        </div>
      )}

      {hasAttributeOverlap && (
        <div className="toolbar-conflict-hint" role="note">
          Overlapping rules detected — Exclusions take priority over Filters.
        </div>
      )}

      {/* Active & staged rule cards (only shown for added fields) */}
      {hasVisibleRuleCard && (
        <div className="toolbar-rule-list">
          {/* 1. People & Teams */}
          {hasPeopleAvailable && isDimensionVisible("people") && (
            <>
              {!isExclude && includePeople
                ? renderRuleCard(
                    "people",
                    "People & Teams",
                    <Users size={11} strokeWidth={2.1} style={{ color: "#38BDF8" }} aria-hidden="true" />,
                    <div className={`toolbar-select-wrap${includePeople.hasConflict ? " has-conflict" : ""}`}>
                      <select
                        ref={includePeopleSelectRef}
                        className="toolbar-select"
                        value={includePeople.people.selectedPersonFilter || "all"}
                        onChange={(e) => {
                          const val = e.target.value;
                          includePeople.people.setSelectedPersonFilter(val);
                          if (val === "sort:assignee") includePeople.onSelectSortAssignee?.();
                        }}
                        aria-label="Select assignee or team filter"
                      >
                        <option value="all">All People &amp; Teams</option>
                        <option value="sort:assignee">Sort by Assignee (A-Z)</option>
                        {includePeople.unassignedCount > 0 && (
                          <option value={UNASSIGNED_PERSON_KEY}>
                            {hideCounts ? "Unassigned" : `Unassigned (${includePeople.unassignedCount} tasks)`}
                          </option>
                        )}
                        {includePeople.people.teams && includePeople.people.teams.length > 0 && (
                          <optgroup label="Teams / Squads">
                            {includePeople.people.teams.map((tm) => {
                              const count = includePeople.assigneeCounts.get(`team:${tm.id}`) || 0;
                              return (
                                <option key={tm.id} value={`team:${tm.id}`}>
                                  Team: {tm.name}
                                  {count > 0 && !hideCounts ? ` (${count} tasks)` : ""}
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                        {includePeople.people.effectivePeople && includePeople.people.effectivePeople.length > 0 && (
                          <optgroup label="Team Members">
                            {includePeople.people.effectivePeople.map((p) => {
                              const count = includePeople.assigneeCounts.get(p.id) || 0;
                              return (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                  {count > 0 && !hideCounts ? ` (${count} tasks)` : ""}
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                      </select>
                    </div>,
                    includePeople.hasConflict
                      ? "Selected assignee/team is also excluded — Exclusions take priority."
                      : null
                  )
                : isExclude && excludePeople
                ? renderRuleCard(
                    "people",
                    "People & Teams",
                    <Users size={11} strokeWidth={2.1} style={{ color: iconColor }} aria-hidden="true" />,
                    <SearchableMultiSelectPicker
                      mode="exclude"
                      hideCounts={hideCounts}
                      options={excludePeople.options}
                      selectedKeys={excludePeople.selectedKeys}
                      onToggleKey={excludePeople.onToggle}
                      onClearAll={excludePeople.onClear}
                      placeholder="Exclude people or teams..."
                      pluralLabel="People & Teams"
                      searchPlaceholder="Search people & teams..."
                      emptySearchText="No matching people or teams"
                      resetRowLabel="No People Exclusions"
                      triggerAriaLabel="Exclude people and teams"
                      searchAriaLabel="Search people and teams to exclude"
                      listAriaLabel="Exclude people and teams list"
                      selectedPillsAriaLabel="Excluded people and teams"
                      defaultOpen={autoOpenField === "people"}
                      onOpenChange={(open) => handlePickerOpenChange("people", open)}
                    />,
                    excludePeople.hasConflict
                      ? "Selected assignee/team is also in Filters — Exclusions take priority."
                      : null
                  )
                : null}
            </>
          )}

          {/* 2. Category */}
          {hasCategoryAvailable && category && isDimensionVisible("category") &&
            renderRuleCard(
              "category",
              "Category",
              <Tag size={11} strokeWidth={2.1} style={{ color: isExclude ? iconColor : "var(--jantt-icon-cat, #D8B4FE)" }} aria-hidden="true" />,
              <SearchableMultiSelectPicker
                mode={mode}
                hideCounts={hideCounts}
                options={category.options}
                selectedKeys={category.selectedKeys}
                onToggleKey={category.onToggle}
                onClearAll={category.onClear}
                placeholder={isExclude ? "Exclude categories..." : "All Categories"}
                pluralLabel="Categories"
                searchPlaceholder="Search categories..."
                emptySearchText="No matching categories"
                resetRowLabel={isExclude ? "No Category Exclusions" : "All Categories"}
                resetRowCount={category.liveTaskCount}
                triggerAriaLabel={isExclude ? "Exclude categories" : "Filter by category"}
                searchAriaLabel={isExclude ? "Search categories to exclude" : "Search categories"}
                listAriaLabel={isExclude ? "Exclude worksheet categories" : "Worksheet categories"}
                selectedPillsAriaLabel={isExclude ? "Excluded categories" : "Selected categories"}
                defaultOpen={autoOpenField === "category"}
                onOpenChange={(open) => handlePickerOpenChange("category", open)}
              />,
              category.hasConflict
                ? isExclude
                  ? "Same category is also in Filters — Exclusions take priority."
                  : "Same category is also in Exclusions — Exclusions take priority."
                : null
            )}

          {/* 3–7. Status, Priority, Traits & Flags, Tags, Phase */}
          {visibleAttributePickers.map((cfg) =>
            renderRuleCard(
              cfg.id,
              cfg.title,
              cfg.icon,
              <SearchableMultiSelectPicker
                mode={mode}
                hideCounts={hideCounts}
                options={cfg.options}
                selectedKeys={cfg.selectedKeys}
                onToggleKey={cfg.onToggleKey}
                onClearAll={() => clearSelectionList(cfg.selectedKeys, cfg.onToggleKey)}
                placeholder={cfg.placeholder}
                pluralLabel={cfg.pluralLabel}
                searchPlaceholder={cfg.searchPlaceholder}
                emptySearchText={cfg.emptySearchText}
                resetRowLabel={cfg.resetRowLabel}
                triggerAriaLabel={cfg.triggerAriaLabel}
                searchAriaLabel={cfg.searchAriaLabel}
                listAriaLabel={cfg.listAriaLabel}
                selectedPillsAriaLabel={cfg.selectedPillsAriaLabel}
                keyEquals={cfg.keyEquals}
                defaultOpen={autoOpenField === cfg.id}
                onOpenChange={(open) => handlePickerOpenChange(cfg.id, open)}
              />
            )
          )}

          {/* 8. Custom Fields */}
          {hasCustomFieldsAvailable && attributes && summary && activeCustomFieldMeta && isDimensionVisible("customFields") &&
            renderRuleCard(
              "customFields",
              "Custom Fields",
              <Sparkles size={11} strokeWidth={2.1} style={{ color: iconColor }} aria-hidden="true" />,
              <>
                <div className="toolbar-custom-field-stack">
                  <div className="toolbar-select-wrap">
                    <select
                      className="toolbar-select"
                      value={activeCustomFieldMeta.key}
                      onChange={(e) => setSelectedFieldKey(e.target.value)}
                      aria-label={isExclude ? "Select custom field to exclude" : "Select custom field to filter"}
                    >
                      {summary.customFields.map((cf) => (
                        <option key={cf.key} value={cf.key}>
                          {hideCounts ? cf.key : `${cf.key} (${cf.count} ${cf.count === 1 ? "task" : "tasks"})`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <SearchableMultiSelectPicker
                    mode={mode}
                    hideCounts={hideCounts}
                    options={customFieldValueOptions}
                    selectedKeys={selectedCustomFieldValueKeys}
                    onToggleKey={(valKey) => {
                      if (valKey === CUSTOM_FIELD_ANY_KEY) {
                        attributes.onToggleCustomFieldPresence(activeCustomFieldMeta.key);
                      } else {
                        attributes.onToggleCustomFieldValue(activeCustomFieldMeta.key, valKey);
                      }
                    }}
                    onClearAll={() => attributes.onRemoveCustomField(activeCustomFieldMeta.key)}
                    placeholder={
                      isExclude
                        ? `Exclude ${activeCustomFieldMeta.key} values...`
                        : `All ${activeCustomFieldMeta.key} values`
                    }
                    pluralLabel="Values"
                    searchPlaceholder={`Search ${activeCustomFieldMeta.key} values...`}
                    emptySearchText="No matching values"
                    resetRowLabel={
                      isExclude
                        ? `No ${activeCustomFieldMeta.key} exclusions`
                        : `All ${activeCustomFieldMeta.key} values`
                    }
                    triggerAriaLabel={
                      isExclude
                        ? `Exclude ${activeCustomFieldMeta.key} values`
                        : `Filter by ${activeCustomFieldMeta.key} values`
                    }
                    searchAriaLabel={`Search ${activeCustomFieldMeta.key} values`}
                    listAriaLabel={
                      isExclude
                        ? `Exclude ${activeCustomFieldMeta.key} values list`
                        : `Filter by ${activeCustomFieldMeta.key} values list`
                    }
                    selectedPillsAriaLabel={
                      isExclude
                        ? `Selected excluded ${activeCustomFieldMeta.key} values`
                        : `Selected ${activeCustomFieldMeta.key} values`
                    }
                    keyEquals={caseInsensitiveEquals}
                  />
                </div>

                {attributes.value.customFields.length > 0 && (
                  <div className="toolbar-attr-active-cf-list">
                    {attributes.value.customFields.map((rule) => (
                      <span key={rule.key} className={`toolbar-attr-cf-tag${isExclude ? " is-exclude" : ""}`}>
                        <button
                          type="button"
                          className="toolbar-attr-cf-focus"
                          onClick={() => setSelectedFieldKey(rule.key)}
                          title={`Select ${rule.key} attribute filter`}
                        >
                          {rule.key}
                          {rule.values.length > 0 ? ` = ${rule.values.join(", ")}` : " (any)"}
                        </button>
                        <button
                          type="button"
                          onClick={() => attributes.onRemoveCustomField(rule.key)}
                          aria-label={
                            isExclude
                              ? `Remove excluded custom field ${rule.key}`
                              : `Remove custom field filter ${rule.key}`
                          }
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
        </div>
      )}
    </div>
  );
};
