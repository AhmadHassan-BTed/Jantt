import { levelResources, type ResourceLevelingOptions } from "../../../../packages/core/src/resource-leveler";
import { getStatusRegistry } from "../../../../packages/core/src/custom-status";
import type { Task } from "@jantt/core";

export interface ResourceLevelingWorkerMessage {
  tasks: Task[];
  options: ResourceLevelingOptions;
  /** The plan's `meta.statuses`: the registry (it carries functions) is built here, not sent. */
  statuses?: unknown;
}

/** Levels the message's tasks, reading the board's custom statuses as their base statuses. */
export function levelFromWorkerMessage(data: ResourceLevelingWorkerMessage) {
  const statusRegistry = getStatusRegistry({ meta: { statuses: data.statuses } });
  return levelResources(data.tasks, { ...data.options, statusRegistry });
}

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<ResourceLevelingWorkerMessage>) => void) | null;
  postMessage: (message: unknown) => void;
};

worker.onmessage = ({ data }) => {
  try {
    worker.postMessage({ result: levelFromWorkerMessage(data) });
  } catch (error) {
    worker.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
