import { Injectable, computed, inject, signal } from '@angular/core';
import { getTodayISODate } from '@jantt/core';
import type { ProjectPlan, ProjectTask } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import type { MessageKey } from '../i18n/translate';
import { getPriorityInfo, getStatusMessageKeys, getTaskTags, normalizeWorkflowStatus } from './board-statuses';

export type DateFocusPreset = 'all' | 'today' | 'week' | 'overdue' | 'date' | 'range';
export type NonMatchingDisplayMode = 'dim' | 'hide';
export type CompletedDisplayMode = 'show' | 'dim' | 'hide';

export interface ActiveFilterChip {
  readonly id: string;
  readonly label: string;
  readonly kind: 'filter' | 'exclusion' | 'date' | 'search';
  readonly remove: () => void;
}

export interface EvaluatedTasksResult {
  readonly visibleTasks: ProjectTask[];
  readonly dimmedMap: Map<string, string>;
  readonly hiddenCount: number;
  readonly activeFilterCount: number;
  readonly activeExclusionCount: number;
  readonly conflictCount: number;
  readonly activeChips: ActiveFilterChip[];
}

const FLAG_LABEL_KEYS = {
  critical: 'toolbar.flagCritical',
  locked: 'toolbar.flagLocked',
  overdue: 'toolbar.flagOverdue'
} as const;

function addCalendarDays(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function taskMatchesDatePreset(
  task: ProjectTask,
  preset: DateFocusPreset,
  customDate: string,
  rangeStart: string,
  rangeEnd: string,
  refDate: string
): boolean {
  if (preset === 'all') return true;
  const status = normalizeWorkflowStatus(task['status']);
  if (preset === 'today') {
    return task.start <= refDate && task.end >= refDate;
  }
  if (preset === 'week') {
    const weekEnd = addCalendarDays(refDate, 6);
    return task.start <= weekEnd && task.end >= refDate;
  }
  if (preset === 'overdue') {
    return task.end < refDate && status !== 'completed';
  }
  if (preset === 'date' && customDate) {
    return task.start <= customDate && task.end >= customDate;
  }
  if (preset === 'range') {
    const s = rangeStart || '0000-01-01';
    const e = rangeEnd || '9999-12-31';
    return task.start <= e && task.end >= s;
  }
  return true;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceFilterService {
  private readonly i18n = inject(I18nService);
  readonly searchQuery = signal('');
  readonly datePreset = signal<DateFocusPreset>('all');
  readonly customDate = signal('');
  readonly rangeStart = signal('');
  readonly rangeEnd = signal('');
  readonly nonMatchingMode = signal<NonMatchingDisplayMode>('dim');
  readonly completedMode = signal<CompletedDisplayMode>('show');

  readonly categories = signal<string[]>([]);
  readonly statuses = signal<string[]>([]);
  readonly priorities = signal<string[]>([]);
  readonly assignees = signal<string[]>([]);
  readonly flags = signal<Array<'critical' | 'locked' | 'overdue'>>([]);

  readonly excludeCategories = signal<string[]>([]);
  readonly excludeStatuses = signal<string[]>([]);
  readonly excludePriorities = signal<string[]>([]);
  readonly exclusionMode = signal<NonMatchingDisplayMode>('hide');

  readonly referenceDate = signal<string>(getTodayISODate());

  readonly hasAnyActive = computed(
    () =>
      this.searchQuery().trim().length > 0 ||
      this.datePreset() !== 'all' ||
      this.completedMode() !== 'show' ||
      this.categories().length > 0 ||
      this.statuses().length > 0 ||
      this.priorities().length > 0 ||
      this.assignees().length > 0 ||
      this.flags().length > 0 ||
      this.excludeCategories().length > 0 ||
      this.excludeStatuses().length > 0 ||
      this.excludePriorities().length > 0
  );

  resetAll(): void {
    this.searchQuery.set('');
    this.datePreset.set('all');
    this.customDate.set('');
    this.rangeStart.set('');
    this.rangeEnd.set('');
    this.completedMode.set('show');
    this.categories.set([]);
    this.statuses.set([]);
    this.priorities.set([]);
    this.assignees.set([]);
    this.flags.set([]);
    this.excludeCategories.set([]);
    this.excludeStatuses.set([]);
    this.excludePriorities.set([]);
  }

  toggleInList<T extends string>(sig: { (): T[]; set: (next: T[]) => void }, value: T): void {
    const cur = sig();
    sig.set(cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value]);
  }

  evaluateTasks(plan: ProjectPlan, criticalIds: ReadonlySet<string> = new Set()): EvaluatedTasksResult {
    const refDate = this.referenceDate();
    const query = this.searchQuery().trim().toLowerCase();
    const preset = this.datePreset();
    const cDate = this.customDate();
    const rStart = this.rangeStart();
    const rEnd = this.rangeEnd();
    const nonMatch = this.nonMatchingMode();
    const completedMod = this.completedMode();
    const cats = this.categories();
    const stats = this.statuses();
    const prios = this.priorities();
    const assign = this.assignees();
    const flgs = this.flags();

    const exCats = this.excludeCategories();
    const exStats = this.excludeStatuses();
    const exPrios = this.excludePriorities();
    const exMode = this.exclusionMode();

    const conflictCount =
      cats.filter((c) => exCats.includes(c)).length +
      stats.filter((s) => exStats.includes(s)).length +
      prios.filter((p) => exPrios.includes(p)).length;

    const dimmedMap = new Map<string, string>();
    const visibleTasks: ProjectTask[] = [];
    let hiddenCount = 0;

    for (const task of plan.tasks) {
      const status = normalizeWorkflowStatus(task['status']);
      const prio = getPriorityInfo(task['priority']).id;
      const cat = task.category ?? '';
      const assignee = String(task['assignee'] ?? task.role ?? '').trim();
      const isOverdue = task.end < refDate && status !== 'completed';
      const isCritical = criticalIds.has(task.id);
      const isLocked = Boolean(task['locked']);

      // Exclusions first
      const excluded =
        (exCats.length > 0 && exCats.includes(cat)) ||
        (exStats.length > 0 && exStats.includes(status)) ||
        (exPrios.length > 0 && exPrios.includes(prio));

      if (excluded) {
        if (exMode === 'hide') {
          hiddenCount++;
          continue;
        }
        dimmedMap.set(task.id, this.i18n.t('filter.excluded'));
        visibleTasks.push(task);
        continue;
      }

      // Completed filter mode
      if (status === 'completed') {
        if (completedMod === 'hide') {
          hiddenCount++;
          continue;
        }
        if (completedMod === 'dim') {
          dimmedMap.set(task.id, this.i18n.t('filter.completed'));
        }
      }

      // Positive filters & date focus & search
      let mismatchReason: string | null = null;
      if (query) {
        const hay = `${task.id} ${task.title} ${task['wbs'] ?? ''} ${cat} ${assignee} ${getTaskTags(task).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) mismatchReason = this.i18n.t('filter.search');
      }
      if (!mismatchReason && !taskMatchesDatePreset(task, preset, cDate, rStart, rEnd, refDate)) {
        mismatchReason = this.i18n.t('filter.outsideFocus');
      }
      if (!mismatchReason && cats.length > 0 && !cats.includes(cat)) {
        mismatchReason = this.i18n.t('filter.category');
      }
      if (!mismatchReason && stats.length > 0 && !stats.includes(status)) {
        mismatchReason = this.i18n.t('filter.status');
      }
      if (!mismatchReason && prios.length > 0 && !prios.includes(prio)) {
        mismatchReason = this.i18n.t('filter.priority');
      }
      if (!mismatchReason && assign.length > 0 && !assign.includes(assignee)) {
        mismatchReason = this.i18n.t('filter.assignee');
      }
      if (!mismatchReason && flgs.length > 0) {
        const okFlag = flgs.every(
          (f) => (f === 'critical' && isCritical) || (f === 'locked' && isLocked) || (f === 'overdue' && isOverdue)
        );
        if (!okFlag) mismatchReason = this.i18n.t('filter.flag');
      }

      if (mismatchReason) {
        if (nonMatch === 'hide') {
          hiddenCount++;
          continue;
        }
        dimmedMap.set(task.id, mismatchReason);
      }

      visibleTasks.push(task);
    }

    const activeFilterCount =
      cats.length + stats.length + prios.length + assign.length + flgs.length + (completedMod !== 'show' ? 1 : 0);
    const activeExclusionCount = exCats.length + exStats.length + exPrios.length;

    const statusLabel = (s: string) => this.i18n.t(getStatusMessageKeys(s).labelKey);
    const priorityLabel = (p: string) => this.i18n.t(`priority.${p}Title` as MessageKey);
    const activeChips: ActiveFilterChip[] = [];
    if (query) {
      activeChips.push({
        id: 'search',
        label: this.i18n.t('filter.chipSearch', { query: this.searchQuery().trim() }),
        kind: 'search',
        remove: () => this.searchQuery.set('')
      });
    }
    if (preset !== 'all') {
      const presetLabels: Record<DateFocusPreset, string> = {
        all: this.i18n.t('toolbar.focusAll'),
        today: this.i18n.t('toolbar.focusToday'),
        week: this.i18n.t('filter.weekPreset'),
        overdue: this.i18n.t('toolbar.focusOverdue'),
        date: this.i18n.t('filter.chipDate', { value: cDate || '—' }),
        range: `${rStart || '…'} → ${rEnd || '…'}`
      };
      activeChips.push({
        id: 'date',
        label: this.i18n.t('filter.chipFocus', { value: presetLabels[preset] }),
        kind: 'date',
        remove: () => this.datePreset.set('all')
      });
    }
    for (const c of cats) {
      activeChips.push({
        id: `cat-${c}`,
        label: this.i18n.t('filter.chipCategory', { value: plan.categories?.[c]?.label ?? c }),
        kind: 'filter',
        remove: () => this.toggleInList(this.categories, c)
      });
    }
    for (const s of stats) {
      activeChips.push({
        id: `st-${s}`,
        label: this.i18n.t('filter.chipStatus', { value: statusLabel(s) }),
        kind: 'filter',
        remove: () => this.toggleInList(this.statuses, s)
      });
    }
    for (const p of prios) {
      activeChips.push({
        id: `pr-${p}`,
        label: this.i18n.t('filter.chipPriority', { value: priorityLabel(p) }),
        kind: 'filter',
        remove: () => this.toggleInList(this.priorities, p)
      });
    }
    for (const a of assign) {
      activeChips.push({
        id: `as-${a}`,
        label: this.i18n.t('filter.chipAssignee', { value: a }),
        kind: 'filter',
        remove: () => this.toggleInList(this.assignees, a)
      });
    }
    for (const f of flgs) {
      activeChips.push({
        id: `fl-${f}`,
        label: this.i18n.t('filter.chipFlag', { value: this.i18n.t(FLAG_LABEL_KEYS[f]) }),
        kind: 'filter',
        remove: () => this.toggleInList(this.flags, f)
      });
    }
    for (const ec of exCats) {
      activeChips.push({
        id: `excat-${ec}`,
        label: this.i18n.t('filter.chipExcludeCategory', { value: plan.categories?.[ec]?.label ?? ec }),
        kind: 'exclusion',
        remove: () => this.toggleInList(this.excludeCategories, ec)
      });
    }
    for (const es of exStats) {
      activeChips.push({
        id: `exst-${es}`,
        label: this.i18n.t('filter.chipExcludeStatus', { value: statusLabel(es) }),
        kind: 'exclusion',
        remove: () => this.toggleInList(this.excludeStatuses, es)
      });
    }
    for (const ep of exPrios) {
      activeChips.push({
        id: `expr-${ep}`,
        label: this.i18n.t('filter.chipExcludePriority', { value: priorityLabel(ep) }),
        kind: 'exclusion',
        remove: () => this.toggleInList(this.excludePriorities, ep)
      });
    }

    return {
      visibleTasks,
      dimmedMap,
      hiddenCount,
      activeFilterCount,
      activeExclusionCount,
      conflictCount,
      activeChips
    };
  }
}
