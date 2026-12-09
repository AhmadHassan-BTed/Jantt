import { Task, isTaskDone } from "@jantt/core";
import { ITaskFilterStage, TaskQueryContext } from "../contracts";
import { isRowDone } from "../../../board-statuses";

export class CompletionFilterStage implements ITaskFilterStage {
  public readonly id = "completion-filter";

  public matches(task: Task, context: TaskQueryContext): boolean {
    if (task._deleted) return false;
    if (context.completedFilterMode === "filter") {
      return !(context.statusRegistry ? isRowDone(task, context.statusRegistry) : isTaskDone(task));
    }
    return true;
  }
}
