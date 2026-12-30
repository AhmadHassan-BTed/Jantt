import type { JanttData } from '@jantt/core';
import {
  AdapterMappingError,
  defaultCreateLinkId,
  fromJantt
} from '../adapter/project-adapter';
import { checkProject, getRuleMessages } from '../rules/schedule-rules';
import type { JanttLocale } from '../i18n/messages';
import type {
  CreateLinkIdFn,
  JanttFailureEvent,
  PlanRule,
  ProjectLink,
  ProjectPlan,
  ProjectTask
} from '../contracts/project-plan';
import type { TaskDialogSaveEvent } from '../dialog/ngx-jantt-dialog.component';

export interface PipelineOutcome {
  ok: boolean;
  plan?: ProjectPlan;
  changed?: boolean;
  previewDrifted?: boolean;
  failure?: JanttFailureEvent;
}

export interface PipelineOptions {
  allowLockChanges?: boolean;
  createLinkId?: CreateLinkIdFn;
  locale?: JanttLocale;
}

export function createNextTaskId(tasks: readonly ProjectTask[]): string {
  const existing = new Set(tasks.map((t) => t.id));
  let index = tasks.length + 1;
  while (existing.has(`T-${index}`)) {
    index += 1;
  }
  return `T-${index}`;
}

function plansAreEqual(a: ProjectPlan, b: ProjectPlan): boolean {
  return JSON.stringify({
    meta: a.meta,
    categories: a.categories,
    tasks: a.tasks,
    links: a.links
  }) === JSON.stringify({
    meta: b.meta,
    categories: b.categories,
    tasks: b.tasks,
    links: b.links
  });
}

function datesDiffer(a: ProjectPlan, b: ProjectPlan): boolean {
  if (a.tasks.length !== b.tasks.length) return true;
  const bById = new Map(b.tasks.map((t) => [t.id, t]));
  for (const task of a.tasks) {
    const other = bById.get(task.id);
    if (!other || task.start !== other.start || task.end !== other.end) {
      return true;
    }
  }
  return false;
}

/**
 * Unified processing of a `@jantt/core` `onCommit` working copy:
 * converts back via A1, validates and resolves via A2, detects preview drift,
 * enforces lock-edit permissions, and evaluates any optional host rule.
 */
export function processChartCommit(
  janttDraft: JanttData,
  confirmed: ProjectPlan,
  rule?: PlanRule,
  options?: PipelineOptions
): PipelineOutcome {
  const createLinkId = options?.createLinkId ?? defaultCreateLinkId;
  const allowLockChanges = options?.allowLockChanges ?? false;
  const locale: JanttLocale = options?.locale ?? 'en';
  const msg = getRuleMessages(locale);

  let candidate: ProjectPlan;
  try {
    candidate = fromJantt(janttDraft, confirmed, createLinkId);
  } catch (error) {
    if (error instanceof AdapterMappingError) {
      return {
        ok: false,
        failure: {
          code: error.code,
          message: error.message,
          taskIds: error.taskIds,
          linkIds: error.linkIds
        }
      };
    }
    return {
      ok: false,
      failure: {
        code: 'AMBIGUOUS_MAPPING',
        message: error instanceof Error ? error.message : String(error)
      }
    };
  }

  const check = checkProject(candidate, confirmed, rule, {
    autoResolve: true,
    rejectUnsupported: true,
    allowLockChanges,
    locale
  });
  const previewDrifted = check.ok && datesDiffer(candidate, check.plan);

  if (!check.ok) {
    return {
      ok: false,
      previewDrifted,
      failure: {
        code: check.code ?? 'DEPENDENCY_VIOLATED',
        message: check.reason ?? msg.invalidPlanChange,
        taskIds: check.affectedTaskIds,
        linkIds: check.affectedLinkIds
      }
    };
  }

  return {
    ok: true,
    plan: check.plan,
    changed: !plansAreEqual(confirmed, check.plan),
    previewDrifted
  };
}

/**
 * Unified processing of a built-in dialog save (edit or create mode).
 * Preserves all unrelated tasks, colors, fields, and link IDs.
 */
export function processDialogSave(
  event: TaskDialogSaveEvent,
  confirmed: ProjectPlan,
  rule?: PlanRule,
  options?: PipelineOptions
): PipelineOutcome {
  const createLinkId = options?.createLinkId ?? defaultCreateLinkId;
  const allowLockChanges = options?.allowLockChanges ?? false;
  const locale: JanttLocale = options?.locale ?? 'en';
  const msg = getRuleMessages(locale);

  const draft = structuredClone(confirmed);
  const taskId = event.task.id;

  if (event.mode === 'create') {
    draft.tasks.push(structuredClone(event.task));
  } else {
    const idx = draft.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) {
      return {
        ok: false,
        failure: {
          code: 'AMBIGUOUS_MAPPING',
          message: msg.taskMissingInConfirmed(taskId),
          taskIds: [taskId]
        }
      };
    }
    draft.tasks[idx] = structuredClone(event.task);
  }

  // Reconcile predecessors for taskId while keeping all other links and existing IDs untouched
  const desiredPreds = Array.from(new Set(event.predecessorIds));
  const usedIds = new Set(draft.links.map((l) => l.id));
  const preservedOtherLinks: ProjectLink[] = [];
  const existingIncomingBySource = new Map<string, ProjectLink>();

  for (const link of draft.links) {
    if (link.target === taskId) {
      if (!existingIncomingBySource.has(link.source)) {
        existingIncomingBySource.set(link.source, link);
      }
    } else {
      preservedOtherLinks.push(link);
    }
  }

  const nextIncomingLinks: ProjectLink[] = desiredPreds.map((sourceId) => {
    const existing = existingIncomingBySource.get(sourceId);
    if (existing) {
      return existing;
    }
    const newId = createLinkId(sourceId, taskId, usedIds);
    usedIds.add(newId);
    return {
      id: newId,
      source: sourceId,
      target: taskId,
      type: 'FS',
      lagDays: 0
    };
  });

  draft.links = [...preservedOtherLinks, ...nextIncomingLinks];

  const check = checkProject(draft, confirmed, rule, {
    autoResolve: true,
    rejectUnsupported: true,
    allowLockChanges,
    locale
  });
  if (!check.ok) {
    return {
      ok: false,
      failure: {
        code: check.code ?? 'DEPENDENCY_VIOLATED',
        message: check.reason ?? msg.invalidDialogChange,
        taskIds: check.affectedTaskIds,
        linkIds: check.affectedLinkIds
      }
    };
  }

  return {
    ok: true,
    plan: check.plan,
    changed: !plansAreEqual(confirmed, check.plan)
  };
}
