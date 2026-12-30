import type { ProjectTask } from 'ngx-jantt';

export type TaskWorkflowStatus =
  | 'not-started'
  | 'in-progress'
  | 'waiting'
  | 'on-hold'
  | 'attention-needed'
  | 'blocked'
  | 'submitted'
  | 'completed'
  | 'skipped'
  | 'canceled'
  | 'aborted';

export interface WorkflowStatusDef {
  readonly id: TaskWorkflowStatus;
  readonly label: string;
  readonly shortLabel: string;
  readonly accent: string;
  readonly softBg: string;
  readonly core: boolean;
}

export const WORKFLOW_STATUS_DEFS: readonly WorkflowStatusDef[] = [
  { id: 'not-started', label: 'Nicht gestartet', shortLabel: 'OFFEN', accent: '#64748B', softBg: 'rgba(100,116,139,0.12)', core: true },
  { id: 'in-progress', label: 'In Arbeit', shortLabel: 'IN ARBEIT', accent: '#0EA5E9', softBg: 'rgba(14,165,233,0.14)', core: true },
  { id: 'waiting', label: 'Wartend', shortLabel: 'WARTEND', accent: '#8B5CF6', softBg: 'rgba(139,92,246,0.14)', core: false },
  { id: 'on-hold', label: 'Pausiert', shortLabel: 'PAUSIERT', accent: '#6366F1', softBg: 'rgba(99,102,241,0.14)', core: false },
  { id: 'attention-needed', label: 'Prüfung nötig', shortLabel: 'PRÜFUNG', accent: '#F59E0B', softBg: 'rgba(245,158,11,0.16)', core: false },
  { id: 'blocked', label: 'Blockiert', shortLabel: 'BLOCKIERT', accent: '#EF4444', softBg: 'rgba(239,68,68,0.14)', core: true },
  { id: 'submitted', label: 'Review', shortLabel: 'REVIEW', accent: '#06B6D4', softBg: 'rgba(6,182,212,0.14)', core: false },
  { id: 'completed', label: 'Abgeschlossen', shortLabel: 'ERLEDIGT', accent: '#10B981', softBg: 'rgba(16,185,129,0.15)', core: true },
  { id: 'skipped', label: 'Übersprungen', shortLabel: 'ÜBERSPR.', accent: '#94A3B8', softBg: 'rgba(148,163,184,0.14)', core: false },
  { id: 'canceled', label: 'Storniert', shortLabel: 'STORNIERT', accent: '#F43F5E', softBg: 'rgba(244,63,94,0.13)', core: false },
  { id: 'aborted', label: 'Abgebrochen', shortLabel: 'ABGEBR.', accent: '#BE123C', softBg: 'rgba(190,18,60,0.13)', core: false }
];

export const CORE_WORKFLOW_STATUSES = WORKFLOW_STATUS_DEFS.filter((s) => s.core);

export function getStatusDef(raw: unknown): WorkflowStatusDef {
  const norm = normalizeWorkflowStatus(raw);
  return WORKFLOW_STATUS_DEFS.find((s) => s.id === norm) ?? WORKFLOW_STATUS_DEFS[0];
}

export function normalizeWorkflowStatus(raw: unknown): TaskWorkflowStatus {
  const text = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  const match = WORKFLOW_STATUS_DEFS.find((s) => s.id === text);
  if (match) return match.id;
  if (text === 'pending' || text === 'to-do' || text === 'todo') return 'not-started';
  if (text === 'done') return 'completed';
  if (text === 'review') return 'submitted';
  return 'not-started';
}

export function applyStatusToTask(task: ProjectTask, rawStatus: unknown): ProjectTask {
  const status = normalizeWorkflowStatus(rawStatus);
  const currentProg = Number(task['progress'] ?? 0);
  let nextProgress = currentProg;
  if (status === 'completed') {
    nextProgress = 1;
  } else if (status === 'not-started' || status === 'canceled' || status === 'aborted' || status === 'skipped') {
    nextProgress = 0;
  } else if (status === 'in-progress' || status === 'submitted') {
    nextProgress = currentProg === 0 || currentProg === 1 ? 0.5 : currentProg;
  } else if (currentProg === 1) {
    nextProgress = 0.5;
  }
  return {
    ...task,
    status,
    progress: nextProgress
  };
}

export function getInitials(name: unknown): string {
  const str = typeof name === 'string' ? name.trim() : '';
  if (!str) return '??';
  const parts = str.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function getPriorityInfo(raw: unknown): {
  id: string;
  label: string;
  rank: number;
  cls: string;
} {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : 'medium';
  switch (val) {
    case 'urgent':
      return { id: 'urgent', label: 'DRINGEND', rank: 4, cls: 'is-urgent' };
    case 'high':
      return { id: 'high', label: 'HOCH', rank: 3, cls: 'is-high' };
    case 'low':
      return { id: 'low', label: 'NIEDRIG', rank: 1, cls: 'is-low' };
    default:
      return { id: 'medium', label: 'MITTEL', rank: 2, cls: 'is-medium' };
  }
}

export function getStatusMessageKeys(raw: unknown): {
  labelKey:
    | 'status.notStarted'
    | 'status.inProgress'
    | 'status.waiting'
    | 'status.onHold'
    | 'status.attentionNeeded'
    | 'status.blocked'
    | 'status.submitted'
    | 'status.completed'
    | 'status.skipped'
    | 'status.canceled'
    | 'status.aborted';
  shortKey:
    | 'status.notStartedShort'
    | 'status.inProgressShort'
    | 'status.waitingShort'
    | 'status.onHoldShort'
    | 'status.attentionNeededShort'
    | 'status.blockedShort'
    | 'status.submittedShort'
    | 'status.completedShort'
    | 'status.skippedShort'
    | 'status.canceledShort'
    | 'status.abortedShort';
} {
  switch (normalizeWorkflowStatus(raw)) {
    case 'in-progress':
      return { labelKey: 'status.inProgress', shortKey: 'status.inProgressShort' };
    case 'waiting':
      return { labelKey: 'status.waiting', shortKey: 'status.waitingShort' };
    case 'on-hold':
      return { labelKey: 'status.onHold', shortKey: 'status.onHoldShort' };
    case 'attention-needed':
      return { labelKey: 'status.attentionNeeded', shortKey: 'status.attentionNeededShort' };
    case 'blocked':
      return { labelKey: 'status.blocked', shortKey: 'status.blockedShort' };
    case 'submitted':
      return { labelKey: 'status.submitted', shortKey: 'status.submittedShort' };
    case 'completed':
      return { labelKey: 'status.completed', shortKey: 'status.completedShort' };
    case 'skipped':
      return { labelKey: 'status.skipped', shortKey: 'status.skippedShort' };
    case 'canceled':
      return { labelKey: 'status.canceled', shortKey: 'status.canceledShort' };
    case 'aborted':
      return { labelKey: 'status.aborted', shortKey: 'status.abortedShort' };
    default:
      return { labelKey: 'status.notStarted', shortKey: 'status.notStartedShort' };
  }
}

export function getPriorityMessageKey(
  raw: unknown
): 'priority.urgent' | 'priority.high' | 'priority.medium' | 'priority.low' {
  switch (getPriorityInfo(raw).id) {
    case 'urgent':
      return 'priority.urgent';
    case 'high':
      return 'priority.high';
    case 'low':
      return 'priority.low';
    default:
      return 'priority.medium';
  }
}

export function getTaskTags(task: ProjectTask): string[] {
  const raw = task['tags'];
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}
