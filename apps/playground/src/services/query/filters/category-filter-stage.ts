import { Task } from "@jantt/core";
import { ITaskFilterStage, TaskQueryContext } from "../contracts";
import { isTaskMatchingCategoryFilter } from "../../../utils";

export class CategoryFilterStage implements ITaskFilterStage {
  public readonly id = "category-filter";

  public matches(task: Task, context: TaskQueryContext): boolean {
    if (task._deleted) return false;
    return isTaskMatchingCategoryFilter(task, context.selectedCategoryFilter);
  }
}

