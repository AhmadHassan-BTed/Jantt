import { compileTaskFilterEvaluator, hasActiveAttributeFilter, type Task } from "@jantt/core";
import type { ITaskFilterStage, TaskQueryContext } from "../contracts";

export class AttributeFilterStage implements ITaskFilterStage {
  public readonly id = "attribute-filter";

  public matches(task: Task, context: TaskQueryContext): boolean {
    if (task._deleted) return false;
    if (!hasActiveAttributeFilter(context.attributeFilter)) return true;
    const evaluator = compileTaskFilterEvaluator({
      includeAttributes: context.attributeFilter,
      people: context.effectivePeople || [],
      teams: context.teams || [],
      criticalTaskIds: context.criticalTaskIds,
      statusRegistry: context.statusRegistry,
      tasksById: context.tasksById
    });
    return evaluator.matchesIncludeAttributes(task);
  }
}
