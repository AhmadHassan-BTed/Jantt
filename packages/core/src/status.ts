export type WorkflowStatus = "not-started" | "in-progress" | "blocked" | "submitted" | "completed";

export interface WorkflowStatusOption {
  id: WorkflowStatus;
  /** Concise board/checklist display label. */
  label: string;
  /** Full sidebar inspector label. */
  sidebarLabel: string;
  /** Semantic status accent hex color (dot, tint, border). */
  color: string;
}

/** Canonical workflow statuses and colors shared across Gantt sidebar, Kanban, and Tasks views. */
export const WORKFLOW_STATUS_OPTIONS: ReadonlyArray<WorkflowStatusOption> = [
  { id: "not-started", label: "To Do", sidebarLabel: "Not Started", color: "#64748B" },
  { id: "in-progress", label: "In Progress", sidebarLabel: "In Progress", color: "#0EA5E9" },
  { id: "blocked", label: "Blocked", sidebarLabel: "Blocked", color: "#F43F5E" },
  { id: "submitted", label: "In Review", sidebarLabel: "Submitted", color: "#F59E0B" },
  { id: "completed", label: "Completed", sidebarLabel: "Completed", color: "#10B981" }
];

const STATUS_META_BY_ID = new Map<string, WorkflowStatusOption>(
  WORKFLOW_STATUS_OPTIONS.map((opt) => [opt.id, opt])
);

export interface ResolvedStatusMeta {
  id: string;
  label: string;
  sidebarLabel: string;
  color: string;
  isKnown: boolean;
}

/** Resolves status labels and semantic color, mapping `"done"` to `"completed"` and keeping unknown values. */
export function getTaskStatusMeta(status: string | undefined | null): ResolvedStatusMeta {
  const raw = typeof status === "string" ? status.trim() : "";
  const canonical = raw === "done" ? "completed" : raw || "not-started";
  const match = STATUS_META_BY_ID.get(canonical);
  if (match) {
    return { ...match, isKnown: true };
  }
  return {
    id: raw,
    label: raw || "None",
    sidebarLabel: raw || "(none)",
    color: "#64748B",
    isKnown: false
  };
}

