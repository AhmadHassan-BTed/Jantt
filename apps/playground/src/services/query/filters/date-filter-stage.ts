import { isTaskDateScopeActive, isTaskInDateScope, type Task, type TaskDateScopeFilter } from "@jantt/core";
import type { ITaskFilterStage, TaskQueryContext } from "../contracts";

export class DateFilterStage implements ITaskFilterStage {
  public readonly id = "date-filter";

  public matches(task: Task, context: TaskQueryContext): boolean {
    if (task._deleted) return false;
    const scope: TaskDateScopeFilter = {
      mode: context.dateFilterMode,
      date: context.dateFilterValue,
      rangeStart: context.dateFilterRangeStart,
      rangeEnd: context.dateFilterRangeEnd,
    };
    return !isTaskDateScopeActive(scope) || isTaskInDateScope(task, scope);
  }
}
