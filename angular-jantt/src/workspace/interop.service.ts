import type { JanttData } from '@jantt/core';
import { fromJantt, toJantt, type ProjectPlan } from 'ngx-jantt';

export type ExportFormat = 'json' | 'csv' | 'svg' | 'xml' | 'xer' | 'html';

export async function exportPlanContent(
  plan: ProjectPlan,
  format: ExportFormat
): Promise<{ filename: string; mimeType: string; content: string }> {
  const slug = (plan.id || 'jantt-plan').replace(/[^a-zA-Z0-9_-]+/g, '-');
  if (format === 'json') {
    return {
      filename: `${slug}.json`,
      mimeType: 'application/json;charset=utf-8',
      content: JSON.stringify(plan, null, 2)
    };
  }

  const visualData = toJantt(plan);
  const cleanData = toCleanExportJanttData(plan);
  const interop = await import('@jantt/interop');

  switch (format) {
    case 'csv':
      return {
        filename: `${slug}.csv`,
        mimeType: 'text/csv;charset=utf-8',
        content: interop.exportSpreadsheetCsv(cleanData)
      };
    case 'svg':
      return {
        filename: `${slug}.svg`,
        mimeType: 'image/svg+xml;charset=utf-8',
        content: interop.exportExecutiveReportSvg(visualData.tasks, {
          title: plan.meta.title || plan.id,
          theme: 'light'
        })
      };
    case 'xml':
      return {
        filename: `${slug}-msproject.xml`,
        mimeType: 'application/xml;charset=utf-8',
        content: interop.exportMsProjectXml(cleanData)
      };
    case 'xer':
      return {
        filename: `${slug}-primavera.xer`,
        mimeType: 'text/plain;charset=utf-8',
        content: interop.exportPrimaveraXer(cleanData)
      };
    case 'html':
      return {
        filename: `${slug}-report.html`,
        mimeType: 'text/html;charset=utf-8',
        content: interop.exportExecutiveReportHtml(visualData.tasks, {
          title: plan.meta.title || plan.id,
          theme: 'light'
        })
      };
  }
}

/**
 * Produces a clean `JanttData` representation for lossless CSV/XML/XER exports:
 * uses real domain category keys (never internal `__ngx_color__*` sentinels)
 * and sets `defaultGapDays: 0` so FS lag-0 links export without a phantom +1 day lag.
 */
function toCleanExportJanttData(plan: ProjectPlan): JanttData {
  const categories: JanttData['categories'] = plan.categories
    ? structuredClone(plan.categories)
    : {};
  const linksByTarget = new Map<string, ProjectPlan['links']>();
  for (const link of plan.links ?? []) {
    const list = linksByTarget.get(link.target) ?? [];
    list.push(link);
    linksByTarget.set(link.target, list);
  }
  const tasks: JanttData['tasks'] = (plan.tasks ?? []).map((task) => {
    const cat = task.category?.trim() || 'general';
    if (!categories[cat]) {
      categories[cat] = { label: cat, color: task.color || '#3B82F6' };
    }
    const incoming = linksByTarget.get(task.id) ?? [];
    const dependsOn =
      incoming.length > 0
        ? incoming.map((l) => {
            const type = (l.type || 'FS').toUpperCase();
            const lag = l.lagDays ?? 0;
            return type === 'FS' && lag === 0
              ? l.source
              : { id: l.source, type: type as 'FS' | 'SS' | 'FF' | 'SF', lagDays: lag, lag };
          })
        : undefined;
    return {
      ...structuredClone(task),
      id: String(task.id),
      label: task.title,
      category: cat,
      ...(dependsOn ? { dependsOn } : {})
    };
  });
  return {
    meta: {
      ...structuredClone(plan.meta ?? {}),
      defaultGapDays: 0
    } as JanttData['meta'],
    categories,
    tasks
  };
}

export function triggerFileDownload(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Imports JSON (`ProjectPlan` or `JanttData`), MS Project XML, Primavera P6 XER, or CSV
 * into a normalized `ProjectPlan` preserving the active plan ID and revision.
 */
export async function importPlanFromFileText(
  filename: string,
  text: string,
  basePlan: ProjectPlan
): Promise<ProjectPlan> {
  const lower = filename.toLowerCase();

  if (lower.endsWith('.json')) {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (Array.isArray(parsed['tasks']) && Array.isArray(parsed['links'])) {
      const imported = parsed as unknown as ProjectPlan;
      return {
        ...imported,
        id: basePlan.id,
        revision: basePlan.revision,
        meta: imported.meta && typeof imported.meta === 'object' ? imported.meta : {}
      };
    }
    if (Array.isArray(parsed['tasks'])) {
      return janttToImportedPlan(parsed as unknown as JanttData, basePlan);
    }
    throw new Error('JSON enthält keine gültige Aufgabenliste ("tasks").');
  }

  const interop = await import('@jantt/interop');

  if (lower.endsWith('.xml')) {
    return janttToImportedPlan(interop.importMsProjectXml(text), basePlan);
  }

  if (lower.endsWith('.xer')) {
    return janttToImportedPlan(interop.importPrimaveraXer(text), basePlan);
  }

  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    return janttToImportedPlan(interop.importSpreadsheetCsv(text), basePlan);
  }

  throw new Error(`Nicht unterstütztes Dateiformat: ${filename} (erlaubt: .json, .xml, .xer, .csv).`);
}

function janttToImportedPlan(janttData: JanttData, basePlan: ProjectPlan): ProjectPlan {
  const cleanMeta: Record<string, unknown> = { ...(janttData.meta ?? {}) };
  if (cleanMeta['defaultGapDays'] === 0) {
    delete cleanMeta['defaultGapDays'];
  }
  const skeleton: ProjectPlan = {
    id: basePlan.id,
    revision: basePlan.revision,
    meta: cleanMeta as ProjectPlan['meta'],
    tasks: [],
    links: []
  };
  const imported = fromJantt(janttData, skeleton);
  imported.links = imported.links.map((l) => ({
    ...l,
    type: (l.type || 'FS').toUpperCase(),
    lagDays: l.lagDays ?? 0
  }));
  return imported;
}
