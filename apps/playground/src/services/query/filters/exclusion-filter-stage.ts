import { compileTaskFilterEvaluator, hasActiveExclusions, type Task } from "@jantt/core";
import type { ITaskFilterStage, TaskQueryContext } from "../contracts";

export class ExclusionFilterStage implements ITaskFilterStage {
  public readonly id = "exclusion-filter";

  public matches(task: Task, context: TaskQueryContext): boolean {
    if (task._deleted) return false;
    if (!hasActiveExclusions(context.exclusions)) return true;
    const evaluator = compileTaskFilterEvaluator({
      exclusions: context.exclusions,
      people: context.effectivePeople || [],
      teams: context.teams || [],
      criticalTaskIds: context.criticalTaskIds,
      statusRegistry: context.statusRegistry,
      tasksById: context.tasksById
    });
    return !evaluator.isExcluded(task);
  }
}
