export type WorkflowStatus =
  | "not-started"
  | "in-progress"
  | "waiting"
  | "on-hold"
  | "attention-needed"
  | "blocked"
  | "submitted"
  | "completed"
  | "skipped"
  | "canceled"
  | "aborted";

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
  { id: "waiting", label: "Waiting", sidebarLabel: "Waiting", color: "#6366F1" },
  { id: "on-hold", label: "On Hold", sidebarLabel: "On Hold", color: "#8B5CF6" },
  { id: "attention-needed", label: "Attention Needed", sidebarLabel: "Attention Needed", color: "#F97316" },
  { id: "blocked", label: "Blocked", sidebarLabel: "Blocked", color: "#F43F5E" },
  { id: "submitted", label: "In Review", sidebarLabel: "Submitted", color: "#F59E0B" },
  { id: "completed", label: "Completed", sidebarLabel: "Completed", color: "#10B981" },
  { id: "skipped", label: "Skipped", sidebarLabel: "Skipped", color: "#0891B2" },
  { id: "canceled", label: "Canceled", sidebarLabel: "Canceled", color: "#78716C" },
  { id: "aborted", label: "Aborted", sidebarLabel: "Aborted", color: "#DC2626" }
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
  const canonical =
    raw === "done"
      ? "completed"
      : raw === "cancelled"
        ? "canceled"
        : raw || "not-started";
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

