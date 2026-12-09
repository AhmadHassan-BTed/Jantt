import type { StatusRegistry, Task, TaskAttributeFilter, TaskExclusionConfig, Team } from "@jantt/core";
import type { DateFilterMode, CompletedFilterMode, EffectivePerson } from "../../types";

export interface TaskQueryContext {
  dateFilterMode: DateFilterMode;
  dateFilterValue?: string;
  dateFilterRangeStart?: string;
  dateFilterRangeEnd?: string;
  selectedPersonFilter: string;
  selectedCategoryFilter?: string | readonly string[];
  attributeFilter?: TaskAttributeFilter | null;
  exclusions?: TaskExclusionConfig | null;
  criticalTaskIds?: ReadonlySet<string> | null;
  effectivePeople?: EffectivePerson[];
  teams?: Team[];
  completedFilterMode: CompletedFilterMode;
  searchQuery?: string;
  /** The board's statuses (getStatusRegistry(plan)): custom statuses filter by their own id and meaning. */
  statusRegistry?: StatusRegistry;
  /** Live rows by id, so an automatic status filters under what it resolves to now. */
  tasksById?: ReadonlyMap<string, Task>;
}

/**
 * Contract for individual task filter stages.
 */
export interface ITaskFilterStage {
  readonly id: string;
  matches(task: Task, context: TaskQueryContext): boolean;
}

/**
 * Contract for task ordering stages.
 */
export interface ITaskSorter {
  readonly id: string;
  sort(tasks: Task[], context: TaskQueryContext): Task[];
}
