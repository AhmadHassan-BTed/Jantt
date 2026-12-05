import React, { useMemo } from "react";
import { Ban, Calendar, EyeOff, Filter } from "lucide-react";
import {
  countActiveAttributeRules,
  getTodayISODate,
  isTaskDateScopeActive,
  isTaskMatchingAssignees,
  UNASSIGNED_PERSON_KEY,
  type Task
} from "@jantt/core";
import type { WorksheetCategoryFilterControls } from "../../hooks/useWorksheetCategoryFilter";
import type { WorksheetAttributeFilterControls } from "../../hooks/useWorksheetAttributeFilter";
import type { WorksheetExclusionControls } from "../../hooks/useWorksheetExclusions";
import type { useDateFilter } from "../../hooks/useDateFilter";
import type { usePeopleTeams } from "../../hooks/usePeopleTeams";
import {
  doesDateFilterOverlapExclusions,
  isAssigneeKeyConflictingWithPersonFilter,
  UNCATEGORIZED_CATEGORY_FILTER
} from "../../utils";
import type { SearchablePickerOption } from "./SearchableMultiSelectPicker";
import { TaskRuleBuilder } from "./TaskRuleBuilder";

export interface ExclusionsPanelProps {
  exclusions: WorksheetExclusionControls;
  categoryFilter?: WorksheetCategoryFilterControls;
  people: ReturnType<typeof usePeopleTeams>;
  attributeFilter?: WorksheetAttributeFilterControls;
  dateFilter?: Pick<
    ReturnType<typeof useDateFilter>,
    "dateFilterMode" | "dateFilterValue" | "dateFilterRangeStart" | "dateFilterRangeEnd"
  >;
  tasks: Task[];
  liveTaskCount: number;
  excludedTasksCount: number;
  assigneeCounts: Map<string, number>;
  unassignedCount: number;
  /** Leaves out every task count for a view-only viewer of a plan with meta.hideCounts. */
  hideCounts?: boolean;
}

export const ExclusionsPanel: React.FC<ExclusionsPanelProps> = ({
  exclusions,
  categoryFilter,
  people,
  attributeFilter,
  dateFilter,
  tasks,
  liveTaskCount,
  excludedTasksCount,
  unassignedCount,
  hideCounts = false
}) => {
  const excl = exclusions.exclusions;
  const includedCatSet = new Set(categoryFilter?.selectedCategories || []);
  const hasCategories = Boolean(
    categoryFilter && (categoryFilter.categoryOptions.length > 0 || categoryFilter.uncategorizedCount > 0)
  );
  const hasPeopleOrTeams = Boolean(
    (people.teams && people.teams.length > 0) ||
      (people.effectivePeople && people.effectivePeople.length > 0) ||
      unassignedCount > 0
  );
  const hasCategoryOverlap = excl.categories.some((k) => includedCatSet.has(k));
  const hasAssigneeOverlap = excl.assignees.some((key) =>
    isAssigneeKeyConflictingWithPersonFilter(key, people.selectedPersonFilter, people.effectivePeople)
  );
  const dateScope = excl.dateScope;
  const dateActive = isTaskDateScopeActive(dateScope);
  const hasDateOverlap = Boolean(
    dateFilter &&
      doesDateFilterOverlapExclusions(
        dateFilter.dateFilterMode,
        dateFilter.dateFilterValue,
        dateFilter.dateFilterRangeStart,
        dateFilter.dateFilterRangeEnd,
        dateScope
      )
  );

  const excludeCriteriaCount =
    excl.assignees.length + excl.categories.length + countActiveAttributeRules(excl.attributes);

  const peopleOptions = useMemo<SearchablePickerOption[]>(() => {
    const opts: SearchablePickerOption[] = [];
    const teamsList = people.teams || [];
    const membersList = people.effectivePeople || [];
    const useGroups = teamsList.length > 0 && membersList.length > 0;
    const liveTasks = tasks.filter((t) => !t._deleted);

    for (const tm of teamsList) {
      const key = `team:${tm.id}`;
      const active = excl.assignees.includes(key);
      const included = isAssigneeKeyConflictingWithPersonFilter(
        key,
        people.selectedPersonFilter,
        people.effectivePeople
      );
      const count = liveTasks.filter((t) =>
        isTaskMatchingAssignees(t, [key], people.effectivePeople, people.teams)
      ).length;
      opts.push({
        key,
        label: `Team: ${tm.name}`,
        color: tm.color || "#0EA5E9",
        count,
        group: useGroups ? "Teams" : undefined,
        oppositeBadge: included ? "Included" : null,
        conflict: active && included
      });
    }

    for (const p of membersList) {
      const active = excl.assignees.includes(p.id);
      const included = isAssigneeKeyConflictingWithPersonFilter(
        p.id,
        people.selectedPersonFilter,
        people.effectivePeople
      );
      const count = liveTasks.filter((t) =>
        isTaskMatchingAssignees(t, [p.id], people.effectivePeople, people.teams)
      ).length;
      opts.push({
        key: p.id,
        label: p.name,
        color: p.color || "#38BDF8",
        count,
        group: useGroups ? "Team Members" : undefined,
        oppositeBadge: included ? "Included" : null,
        conflict: active && included
      });
    }

    if (unassignedCount > 0) {
      const active = excl.assignees.includes(UNASSIGNED_PERSON_KEY);
      const included = isAssigneeKeyConflictingWithPersonFilter(
        UNASSIGNED_PERSON_KEY,
        people.selectedPersonFilter,
        people.effectivePeople
      );
      opts.push({
        key: UNASSIGNED_PERSON_KEY,
        label: "Unassigned",
        color: "#94A3B8",
        count: unassignedCount,
        group: useGroups ? "Other" : undefined,
        oppositeBadge: included ? "Included" : null,
        conflict: active && included
      });
    }

    return opts;
  }, [people.teams, people.effectivePeople, people.selectedPersonFilter, tasks, excl.assignees, unassignedCount]);

  return (
    <>
      {exclusions.isExclusionActive && (
        <div className="toolbar-exclusion-summary-bar" role="status" aria-live="polite">
          <Ban size={12} aria-hidden="true" />
          <span>
            {exclusions.exclusionBehavior === "hide" ? "Hiding" : "Dimming"}{" "}
            {hideCounts ? (
              "excluded tasks"
            ) : (
              <>
                <strong>
                  {excludedTasksCount} of {liveTaskCount}
                </strong>{" "}
                {liveTaskCount === 1 ? "task" : "tasks"}
              </>
            )}
          </span>
        </div>
      )}

      {/* Band 1: Exclude Time Scope (mirrors Filters -> Time Scope at top) */}
      <div className="toolbar-popover-section">
        <div className="toolbar-popover-label">
          <Calendar size={12} style={{ color: "var(--jantt-icon-exclude, #FB7185)" }} />
          <span>Exclude Time Scope</span>
          {dateActive && (
            <button
              type="button"
              className="toolbar-popover-clear-btn is-exclude"
              style={{ marginLeft: "auto" }}
              onClick={exclusions.clearExcludedDateScope}
            >
              Clear
            </button>
          )}
        </div>
        {hasDateOverlap && (
          <div className="toolbar-conflict-hint" role="note">
            Date scope overlaps active Filters — Exclusions take priority.
          </div>
        )}
        <div className="toolbar-segmented-control is-grid-3" role="group" aria-label="Exclude date presets">
          <button
            type="button"
            className={`toolbar-segmented-btn${dateScope.mode === "all" ? " is-active" : ""}`}
            aria-pressed={dateScope.mode === "all"}
            onClick={() => exclusions.clearExcludedDateScope()}
          >
            None
          </button>
          <button
            type="button"
            className={`toolbar-segmented-btn${dateScope.mode === "today" ? ` is-active is-danger${hasDateOverlap ? " has-conflict" : ""}` : ""}`}
            aria-pressed={dateScope.mode === "today"}
            onClick={() => exclusions.setExcludedDateScope({ mode: "today" })}
            title={`Exclude tasks active today (${getTodayISODate()})`}
          >
            Today
          </button>
          <button
            type="button"
            className={`toolbar-segmented-btn${dateScope.mode === "week" ? ` is-active is-danger${hasDateOverlap ? " has-conflict" : ""}` : ""}`}
            aria-pressed={dateScope.mode === "week"}
            onClick={() => exclusions.setExcludedDateScope({ mode: "week" })}
            title="Exclude tasks active this week"
          >
            This Week
          </button>
          <button
            type="button"
            className={`toolbar-segmented-btn${dateScope.mode === "overdue" ? ` is-active is-danger${hasDateOverlap ? " has-conflict" : ""}` : ""}`}
            aria-pressed={dateScope.mode === "overdue"}
            onClick={() => exclusions.setExcludedDateScope({ mode: "overdue" })}
            title="Exclude overdue unfinished tasks"
          >
            Overdue
          </button>
          <button
            type="button"
            className={`toolbar-segmented-btn${dateScope.mode === "date" ? ` is-active is-danger${hasDateOverlap ? " has-conflict" : ""}` : ""}`}
            aria-pressed={dateScope.mode === "date"}
            onClick={() => {
              if (dateScope.mode === "date") {
                exclusions.clearExcludedDateScope();
              } else {
                exclusions.setExcludedDateScope({
                  mode: "date",
                  date: dateScope.date || getTodayISODate()
                });
              }
            }}
            title="Exclude tasks active on a specific date"
          >
            Date
          </button>
          <button
            type="button"
            className={`toolbar-segmented-btn${dateScope.mode === "range" ? ` is-active is-danger${hasDateOverlap ? " has-conflict" : ""}` : ""}`}
            aria-pressed={dateScope.mode === "range"}
            onClick={() => {
              if (dateScope.mode === "range") {
                exclusions.clearExcludedDateScope();
              } else {
                exclusions.setExcludedDateScope({
                  mode: "range",
                  rangeStart: dateScope.rangeStart || getTodayISODate(),
                  rangeEnd: dateScope.rangeEnd || ""
                });
              }
            }}
            title="Exclude tasks overlapping a custom date range"
          >
            Custom
          </button>
        </div>

        {dateScope.mode === "date" && (
          <div className="toolbar-popover-date-row" style={{ marginTop: "6px" }}>
            <input
              type="date"
              className="toolbar-date-input"
              value={dateScope.date}
              onChange={(e) =>
                exclusions.setExcludedDateScope({
                  mode: "date",
                  date: e.target.value
                })
              }
              title="Exclude Specific Date"
              aria-label="Exclude specific date"
            />
          </div>
        )}

        {dateScope.mode === "range" && (
          <div className="toolbar-popover-date-row" style={{ marginTop: "6px" }}>
            <input
              type="date"
              className="toolbar-date-input"
              value={dateScope.rangeStart}
              onChange={(e) =>
                exclusions.setExcludedDateScope({
                  mode: "range",
                  rangeStart: e.target.value,
                  rangeEnd: dateScope.rangeEnd
                })
              }
              title="Exclude Range Start Date"
              aria-label="Exclude range start date"
            />
            <span className="toolbar-date-sep" aria-hidden="true">
              →
            </span>
            <input
              type="date"
              className="toolbar-date-input"
              value={dateScope.rangeEnd}
              onChange={(e) =>
                exclusions.setExcludedDateScope({
                  mode: "range",
                  rangeStart: dateScope.rangeStart,
                  rangeEnd: e.target.value
                })
              }
              title="Exclude Range End Date"
              aria-label="Exclude range end date"
            />
          </div>
        )}
      </div>

      <div className="toolbar-popover-divider" />

      {/* Band 2: Exclude By — Progressive Rule Builder (mirrors Filters -> Filter By) */}
      <TaskRuleBuilder
        mode="exclude"
        activeCount={excludeCriteriaCount}
        hideCounts={hideCounts}
        onClearAll={() =>
          exclusions.setExclusions((prev) => ({
            ...prev,
            assignees: [],
            categories: [],
            attributes: {}
          }))
        }
        excludePeople={
          hasPeopleOrTeams
            ? {
                options: peopleOptions,
                selectedKeys: excl.assignees,
                onToggle: exclusions.toggleExcludedAssignee,
                onClear: () => exclusions.setExclusions((prev) => ({ ...prev, assignees: [] })),
                hasConflict: hasAssigneeOverlap
              }
            : undefined
        }
        category={
          hasCategories && categoryFilter
            ? {
                options: [
                  ...categoryFilter.categoryOptions.map((cat): SearchablePickerOption => {
                    const included = includedCatSet.has(cat.key);
                    const active = excl.categories.includes(cat.key);
                    return {
                      key: cat.key,
                      label: cat.label,
                      color: cat.color,
                      count: cat.count,
                      oppositeBadge: included ? "Included" : null,
                      conflict: active && included
                    };
                  }),
                  ...(categoryFilter.uncategorizedCount > 0
                    ? [
                        {
                          key: UNCATEGORIZED_CATEGORY_FILTER,
                          label: "Uncategorized",
                          color: "#64748B",
                          count: categoryFilter.uncategorizedCount,
                          oppositeBadge: includedCatSet.has(UNCATEGORIZED_CATEGORY_FILTER)
                            ? ("Included" as const)
                            : null,
                          conflict:
                            excl.categories.includes(UNCATEGORIZED_CATEGORY_FILTER) &&
                            includedCatSet.has(UNCATEGORIZED_CATEGORY_FILTER)
                        }
                      ]
                    : [])
                ],
                selectedKeys: excl.categories,
                onToggle: exclusions.toggleExcludedCategory,
                onClear: () => exclusions.setExclusions((prev) => ({ ...prev, categories: [] })),
                liveTaskCount,
                hasConflict: hasCategoryOverlap
              }
            : undefined
        }
        attributes={
          attributeFilter
            ? {
                value: excl.attributes,
                opposite: attributeFilter.attributeFilter,
                summary: attributeFilter.attributeSummary,
                onToggleStatus: exclusions.toggleExcludedStatus,
                onTogglePriority: exclusions.toggleExcludedPriority,
                onToggleFlag: exclusions.toggleExcludedFlag,
                onToggleTag: exclusions.toggleExcludedTag,
                onTogglePhase: exclusions.toggleExcludedPhase,
                onToggleCustomFieldValue: exclusions.toggleExcludedCustomFieldValue,
                onToggleCustomFieldPresence: exclusions.toggleExcludedCustomFieldPresence,
                onRemoveCustomField: exclusions.removeExcludedCustomField,
                onClear: () => exclusions.setExclusions((prev) => ({ ...prev, attributes: {} }))
              }
            : undefined
        }
      />

      <div className="toolbar-popover-divider" />

      {/* Band 3: Display (mirrors Filters -> Display at bottom) */}
      <div className="toolbar-popover-section">
        <div className="toolbar-popover-label">
          <EyeOff size={12} style={{ color: "var(--jantt-icon-exclude, #FB7185)" }} />
          <span>Display</span>
        </div>
        <div className="toolbar-attr-subgroup">
          <div className="toolbar-attr-sublabel">
            <span>Excluded Tasks</span>
          </div>
          <div className="toolbar-segmented-control" role="group" aria-label="Excluded tasks display mode">
            <button
              type="button"
              className={`toolbar-segmented-btn${exclusions.exclusionBehavior === "hide" ? " is-active is-danger" : ""}`}
              aria-pressed={exclusions.exclusionBehavior === "hide"}
              onClick={() => exclusions.setExclusionBehavior("hide")}
              title="Hide: completely remove excluded tasks from view (default)"
            >
              <Filter size={11} style={{ color: "var(--jantt-icon-exclude, #FB7185)" }} />
              <span>Hide</span>
            </button>
            <button
              type="button"
              className={`toolbar-segmented-btn${exclusions.exclusionBehavior === "dim" ? " is-active" : ""}`}
              aria-pressed={exclusions.exclusionBehavior === "dim"}
              onClick={() => exclusions.setExclusionBehavior("dim")}
              title="Dim: keep excluded tasks visible but faded in context"
            >
              <EyeOff size={11} style={{ color: "#F59E0B" }} />
              <span>Dim in Context</span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
