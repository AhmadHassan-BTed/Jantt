import { getTaskStatusMeta, type WorkflowStatus } from "@jantt/core";
import type { MessageKey } from "./index";

const keys: Record<WorkflowStatus, MessageKey> = {
  "not-started": "status.notStarted",
  "in-progress": "status.inProgress",
  waiting: "status.waiting",
  "on-hold": "status.onHold",
  "attention-needed": "status.attentionNeeded",
  blocked: "status.blocked",
  submitted: "status.submitted",
  completed: "status.completed",
  skipped: "status.skipped",
  canceled: "status.canceled",
  aborted: "status.aborted"
};

export function taskStatusLabel(t: (key: MessageKey) => string, value: string): string {
  const meta = getTaskStatusMeta(value);
  return meta.isKnown ? t(keys[meta.id as WorkflowStatus]) : meta.label;
}

export function taskPriorityLabel(t: (key: MessageKey) => string, priority: string): string {
  switch (priority) {
    case "low": return t("timeline.priorityLow");
    case "medium": return t("timeline.priorityMedium");
    case "high": return t("timeline.priorityHigh");
    case "urgent": return t("timeline.priorityUrgent");
    default: return priority;
  }
}
