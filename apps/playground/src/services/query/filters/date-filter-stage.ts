import { Task, getDatePart, getTodayISODate, isTaskInDateScope, isTaskOnDate } from "@jantt/core";
import { ITaskFilterStage, TaskQueryContext } from "../contracts";

export class DateFilterStage implements ITaskFilterStage {
  public readonly id = "date-filter";

  public matches(task: Task, context: TaskQueryContext): boolean {
    if (task._deleted) return false;
    const mode = context.dateFilterMode;

    if (mode === "all") return true;

    if (mode === "overdue") {
      return isTaskInDateScope(task, { mode: "overdue" });
    }

    if (mode === "today") {
      return isTaskOnDate(task.start, task.end, getTodayISODate());
    }

    if (mode === "week") {
      const taskStart = getDatePart(task.start || task.end);
      const taskEnd = getDatePart(task.end || task.start);
      if (!taskStart || !taskEnd) return false;
      const now = new Date();
      const dayOfWeek = now.getDay();
      const distanceToMonday = (dayOfWeek + 6) % 7;
      const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - distanceToMonday);
      const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
      const weekStart = `${mon.getFullYear()}-${String(mon.getMonth() + 1).padStart(2, "0")}-${String(mon.getDate()).padStart(2, "0")}`;
      const weekEnd = `${sun.getFullYear()}-${String(sun.getMonth() + 1).padStart(2, "0")}-${String(sun.getDate()).padStart(2, "0")}`;
      return taskStart <= weekEnd && taskEnd >= weekStart;
    }

    if (mode === "date") {
      if (!context.dateFilterValue) return true;
      return isTaskOnDate(task.start, task.end, context.dateFilterValue);
    }

    if (mode === "range") {
      const { dateFilterRangeStart, dateFilterRangeEnd } = context;
      if (!dateFilterRangeStart && !dateFilterRangeEnd) return true;
      const taskStart = getDatePart(task.start || task.end);
      const taskEnd = getDatePart(task.end || task.start);
      if (!taskStart || !taskEnd) return false;
      // A missing bound is open-ended, exactly as the "Start" / "End" placeholders suggest
      const start = dateFilterRangeStart || "0000-01-01";
      const end = dateFilterRangeEnd || "9999-12-31";
      return taskStart <= end && taskEnd >= start;
    }

    return true;
  }
}
