import type { JanttData } from '@jantt/core';
import { fromJantt } from '#ngx-jantt/adapter';
import { checkProject, resolveProjectSchedule } from '#ngx-jantt/rules';
import type { PlanErrorCode, ProjectPlan } from '#ngx-jantt/contracts';

export interface CheckPlanResult {
  ok: boolean;
  reason?: string;
  code?: PlanErrorCode;
}

function janttDataToProjectPlan(data: JanttData): ProjectPlan {
  const skeleton: ProjectPlan = {
    id: typeof data.meta?.['id'] === 'string' ? (data.meta['id'] as string) : 'legacy-plan',
    revision: typeof data.meta?.revision === 'number' ? data.meta.revision : 1,
    meta: { ...(data.meta ?? {}) },
    tasks: [],
    links: []
  };
  return fromJantt(data, skeleton);
}

export function demoPlan(): JanttData {
  return {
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
        label: 'Montage',
        category: 'bau',
        color: '#13796C',
        start: '2027-01-10',
        end: '2027-01-13'
      },
      {
        id: 'B',
        label: 'Probelauf',
        category: 'test',
        color: '#365DC3',
        start: '2027-01-14',
        end: '2027-01-16',
        dependsOn: ['A']
      },
      {
        id: 'C',
        label: 'Endabnahme',
        category: 'abnahme',
        color: '#B45309',
        start: '2027-01-17',
        end: '2027-01-19',
        dependsOn: ['B']
      }
    ]
  };
}

export function resolvePlanSchedule(plan: JanttData): JanttData {
  const project = janttDataToProjectPlan(plan);
  const resolved = resolveProjectSchedule(project);
  const datesById = new Map(resolved.tasks.map((t) => [t.id, { start: t.start, end: t.end }]));
  const cloned = structuredClone(plan);
  cloned.tasks = cloned.tasks.map((task) => {
    const next = datesById.get(task.id);
    return next ? { ...task, start: next.start, end: next.end } : task;
  });
  return cloned;
}

export function checkPlan(candidate: JanttData | ProjectPlan): CheckPlanResult {
  try {
    const project: ProjectPlan =
      'links' in candidate && Array.isArray(candidate.links)
        ? (candidate as ProjectPlan)
        : janttDataToProjectPlan(candidate as JanttData);
    // Validate the passed snapshot as-is (do NOT silently shift violated dependencies)
    const result = checkProject(project, undefined, undefined, { autoResolve: false });
    return {
      ok: result.ok,
      reason: result.reason,
      code: result.code
    };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
      code: 'AMBIGUOUS_MAPPING'
    };
  }
}
