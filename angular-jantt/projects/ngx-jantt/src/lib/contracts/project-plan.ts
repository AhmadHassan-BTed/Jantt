import type { JanttLocale } from '../i18n/messages';

export type { JanttLocale };

export type ProjectLinkType = 'FS' | 'SS' | 'FF' | 'SF' | (string & {});

export interface ProjectMeta {
  title?: string;
  start?: string;
  end?: string;
  defaultGapDays?: number;
  calendar?: unknown;
  useWorkingDays?: boolean;
  [key: string]: unknown;
}

export interface ProjectTask {
  id: string;
  title: string;
  start: string;
  end: string;
  category?: string;
  color?: string;
  locked?: boolean;
  assignee?: string;
  role?: string;
  status?: 'not-started' | 'in-progress' | 'blocked' | 'completed' | (string & {});
  progress?: number | null;
  milestone?: boolean;
  estimatedCost?: number;
  actualCost?: number;
  notes?: string;
  fields?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ProjectLink {
  id: string;
  source: string;
  target: string;
  type: ProjectLinkType;
  lagDays: number;
  [key: string]: unknown;
}

export interface ProjectPlan {
  id: string;
  revision: number;
  meta: ProjectMeta;
  tasks: ProjectTask[];
  links: ProjectLink[];
  categories?: Record<string, { label: string; color: string; soft?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

export type PlanErrorCode =
  | 'INVALID_DATE'
  | 'INVALID_DATE_RANGE'
  | 'DUPLICATE_TASK_ID'
  | 'DUPLICATE_LINK_ID'
  | 'MISSING_PREDECESSOR'
  | 'MISSING_LINK_TARGET'
  | 'SELF_DEPENDENCY'
  | 'CYCLE_DETECTED'
  | 'LOCKED_TASK_MODIFIED'
  | 'LOCKED_TASK_CONFLICT'
  | 'PROJECT_END_EXCEEDED'
  | 'DEPENDENCY_VIOLATED'
  | 'UNSUPPORTED_FEATURE'
  | 'AMBIGUOUS_MAPPING'
  | 'CUSTOM_RULE_REJECTED'
  | 'RENDERER_ERROR';

export interface PlanValidationIssue {
  code: PlanErrorCode;
  message: string;
  taskIds?: string[];
  linkIds?: string[];
}

export interface PlanSupportStatus {
  supported: boolean;
  readOnlyReasons: string[];
}

export interface PlanCheckResult {
  ok: boolean;
  plan: ProjectPlan;
  issues: PlanValidationIssue[];
  reason?: string;
  code?: PlanErrorCode;
  affectedTaskIds?: string[];
  affectedLinkIds?: string[];
  support: PlanSupportStatus;
}

export type PlanRule = (
  candidate: ProjectPlan,
  confirmed: ProjectPlan
) => string | null | undefined;

export interface JanttFailureEvent {
  code: PlanErrorCode;
  message: string;
  taskIds?: string[];
  linkIds?: string[];
}

export type CreateLinkIdFn = (source: string, target: string, existingIds: ReadonlySet<string>) => string;

export interface AdapterConversionResult {
  ok: boolean;
  plan?: ProjectPlan;
  error?: PlanValidationIssue;
}

export interface PersistenceError {
  kind: 'FORBIDDEN' | 'RULE_VIOLATION' | 'VERSION_CONFLICT' | 'CONNECTION_LOST' | 'NOT_FOUND';
  message: string;
  serverPlan?: ProjectPlan;
  localDraft?: ProjectPlan;
  code?: PlanErrorCode;
}

export type PersistenceResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: PersistenceError };

export interface PlanPersistenceAdapter {
  readonly isSimulated: boolean;
  load(id: string): Promise<PersistenceResult<ProjectPlan>>;
  save(plan: ProjectPlan, expectedRevision: number): Promise<PersistenceResult<ProjectPlan>>;
}

export interface PlanCheckOptions {
  /** When true (default), forward-shifts unlocked successors for supported FS lag-0 links. When false, validates candidate dates as-is. */
  autoResolve?: boolean;
  /** When true, rejects plans containing unsupported features (non-FS, lagDays != 0, working calendars, defaultGapDays != 1). */
  rejectUnsupported?: boolean;
  /** When true, allows changing a task's `locked` flag relative to `confirmed`. Defaults to false. */
  allowLockChanges?: boolean;
  /** Locale for validation and read-only messages. Defaults to `'en'`. */
  locale?: JanttLocale;
}

export interface RendererBridgeOptions {
  readOnly: boolean;
  autoCascade: boolean;
  canEditLocks: boolean;
  theme?: string;
  locale: JanttLocale;
  hiddenTaskIds: readonly string[];
  dimmedTaskIds: readonly string[];
}

export interface RendererBridgeCallbacks {
  onCommit: (draftData: unknown) => void;
  onTaskSelected: (taskId: string) => void;
  onTaskAddRequested: () => void;
  onError: (error: Error) => void;
}

export const DEMO_MONTAGE_PLAN: ProjectPlan = {
  id: 'linie-04',
  revision: 1,
  meta: {
    title: 'Inbetriebnahme Linie 04',
    start: '2027-01-10',
    end: '2027-01-29',
    defaultGapDays: 1
  },
  categories: {
    bau: { label: 'Montage', color: '#13796C' },
    test: { label: 'Prüfung', color: '#365DC3' },
    abnahme: { label: 'Abnahme', color: '#B45309' }
  },
  tasks: [
    {
      id: 'A',
      title: 'Montage',
      start: '2027-01-10',
      end: '2027-01-13',
      category: 'bau',
      color: '#13796C',
      assignee: 'Team Montage'
    },
    {
      id: 'B',
      title: 'Probelauf',
      start: '2027-01-14',
      end: '2027-01-16',
      category: 'test',
      color: '#365DC3',
      assignee: 'Team Prüfung'
    },
    {
      id: 'C',
      title: 'Endabnahme',
      start: '2027-01-17',
      end: '2027-01-19',
      category: 'abnahme',
      color: '#B45309',
      assignee: 'Abnahmeleitung'
    }
  ],
  links: [
    { id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 },
    { id: 'L2', source: 'B', target: 'C', type: 'FS', lagDays: 0 }
  ]
};

export const INVALID_CYCLE_EXAMPLE_PLAN: ProjectPlan = {
  ...DEMO_MONTAGE_PLAN,
  id: 'linie-04-invalid-cycle',
  links: [
    ...DEMO_MONTAGE_PLAN.links,
    { id: 'L3', source: 'C', target: 'A', type: 'FS', lagDays: 0 }
  ]
};
