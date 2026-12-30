import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, inject, input, output, signal } from '@angular/core';
import '../i18n/register-de-workspace';
import { calculateCriticalPath } from '@jantt/core';
import { toJantt, type ProjectPlan, type ProjectTask } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { IsoDatePipe } from '../i18n/iso-date.pipe';
import { TranslatePipe } from '../i18n/t.pipe';
import type { MessageKey } from '../i18n/translate';
import {
  WORKFLOW_STATUS_DEFS,
  applyStatusToTask,
  getInitials,
  getPriorityInfo,
  getPriorityMessageKey,
  getStatusDef,
  getStatusMessageKeys,
  getTaskTags,
  normalizeWorkflowStatus,
  type TaskWorkflowStatus
} from './board-statuses';
import { AutofocusDirective } from './autofocus.directive';
import { WorkspaceFilterService } from './workspace-filter.service';

type SortField = 'priority' | 'start' | 'end' | 'wbs' | 'assignee' | 'progress' | 'title';
interface SortRule {
  field: SortField;
  dir: 'asc' | 'desc';
}

const SORT_FIELD_KEYS: Record<SortField, MessageKey> = {
  priority: 'kanban.sortPriority',
  start: 'kanban.sortStart',
  end: 'kanban.sortEnd',
  wbs: 'kanban.sortWbs',
  assignee: 'kanban.sortAssignee',
  progress: 'kanban.sortProgress',
  title: 'kanban.sortTitle'
};

@Component({
  selector: 'app-kanban-view',
  standalone: true,
  imports: [AutofocusDirective, IsoDatePipe, TranslatePipe],
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['./styles/kanban-view.css', './styles/kanban-card.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="kb-shell" data-testid="ws-kanban-view">
      <!-- Multi-Rule Sort Bar & Workflow Mode Toggle -->
      <div class="kb-sort-bar">
        <div class="kb-sort-left">
          <span class="kb-sort-label">{{ 'kanban.sortLabel' | t }}</span>
          @for (rule of sortRules(); track $index; let i = $index) {
            <div class="kb-sort-chip" [attr.data-testid]="'kanban-sort-chip-' + i">
              <select
                class="kb-sort-select"
                [attr.aria-label]="'kanban.sortFieldAria' | t : { index: i + 1 }"
                (change)="updateSortField(i, $any($event.target).value)"
              >
                @for (opt of sortFieldKeys; track opt) {
                  <option [value]="opt" [selected]="rule.field === opt">{{ sortLabelKeys[opt] | t }}</option>
                }
              </select>
              <button
                type="button"
                class="kb-sort-dir-btn"
                [title]="'kanban.sortDirTitle' | t"
                (click)="toggleSortDir(i)"
              >
                {{ rule.dir === 'asc' ? '↑' : '↓' }}
              </button>
              @if (sortRules().length > 1) {
                <button type="button" class="kb-sort-del-btn" [title]="'kanban.sortRemoveTitle' | t" (click)="removeSortRule(i)">
                  ×
                </button>
              }
            </div>
          }
          @if (sortRules().length < 4) {
            <button
              type="button"
              class="kb-sort-add-btn"
              data-testid="kanban-add-sort"
              (click)="addSortRule()"
            >
              {{ 'kanban.sortAdd' | t }}
            </button>
          }
        </div>

        <div class="kb-sort-right">
          <span class="kb-col-mode-label">{{ 'kanban.columnsLabel' | t }}</span>
          <div class="ws-seg-group" role="group" [attr.aria-label]="'kanban.columnsAria' | t">
            <button
              type="button"
              class="ws-seg-btn"
              [class.is-active]="!showAllWorkflowCols()"
              data-testid="kanban-mode-core"
              (click)="showAllWorkflowCols.set(false)"
            >
              {{ 'kanban.columnsCore' | t }}
            </button>
            <button
              type="button"
              class="ws-seg-btn"
              [class.is-active]="showAllWorkflowCols()"
              data-testid="kanban-mode-all"
              (click)="showAllWorkflowCols.set(true)"
            >
              {{ 'kanban.columnsAll' | t }}
            </button>
          </div>
        </div>
      </div>

      <!-- Kanban Columns Strip -->
      <div class="kb-board" [class.is-all-cols]="showAllWorkflowCols()">
        @for (col of columns(); track col.id) {
          @let colTasks = tasksForColumn(col.id);
          @let wipLimit = wipLimits()[col.id] ?? 0;
          @let isOverWip = wipLimit > 0 && colTasks.length > wipLimit;
          @let colKeys = getStatusMessageKeys(col.id);
          <div
            class="kb-col"
            [class.is-drop-target]="dragOverStatus() === col.id"
            [attr.data-testid]="'kanban-col-' + col.id"
            (dragover)="onDragOver($event, col.id)"
            (dragleave)="onDragLeave($event, col.id)"
            (drop)="onDrop($event, col.id)"
          >
            <header class="kb-col-head">
              <div class="kb-col-title-wrap">
                <span class="ws-dot" [style.background]="col.accent"></span>
                <span class="kb-col-title">{{ colKeys.shortKey | t }}</span>
              </div>
              <div class="kb-col-actions">
                <button
                  type="button"
                  class="kb-wip-btn"
                  [class.is-over]="isOverWip"
                  [disabled]="readOnly()"
                  [title]="wipLimit > 0 ? ('kanban.wipEdit' | t : { limit: wipLimit }) : ('kanban.wipSet' | t)"
                  (click)="editWipLimit(col.id, wipLimit)"
                >
                  {{ colTasks.length }}@if (wipLimit > 0) {/{{ wipLimit }}}
                </button>
                @if (!readOnly()) {
                  <button
                    type="button"
                    class="kb-quick-add-btn"
                    [title]="'kanban.addInColTitle' | t"
                    [attr.data-testid]="'kanban-add-' + col.id"
                    (click)="quickAdd.emit(col.id)"
                  >
                    +
                  </button>
                }
              </div>
            </header>

            <div class="kb-cards">
              @if (dragOverStatus() === col.id) {
                <div class="kb-drop-slot">{{ 'kanban.dropHere' | t : { label: (colKeys.labelKey | t) } }}</div>
              }
              @for (task of colTasks; track task.id) {
                @let statusDef = getStatusDef(task['status']);
                @let prio = getPriorityInfo(task['priority']);
                @let prioKey = getPriorityMessageKey(task['priority']);
                @let progPct = Math.round((Number(task['progress'] ?? 0)) * 100);
                @let catColor = task.color || plan().categories?.[task.category ?? '']?.color || '#036A9E';
                @let dimReason = evalResult().dimmedMap.get(task.id);
                @let tags = getTaskTags(task);
                <article
                  class="kb-card"
                  [class.is-dimmed]="!!dimReason"
                  [class.is-dragging]="draggingId() === task.id"
                  [attr.draggable]="!readOnly() && editingTitleTaskId() !== task.id"
                  [attr.data-testid]="'kanban-card-' + task.id"
                  (dragstart)="onDragStart($event, task.id)"
                  (dragend)="onDragEnd()"
                >
                  <!-- Top Row -->
                  <div class="kb-card-top">
                    <div class="kb-card-cat">
                      <span class="ws-dot" [style.background]="catColor"></span>
                      <span class="kb-cat-label">{{ categoryLabel(task.category) }}</span>
                    </div>
                    <div class="kb-card-badges">
                      @if (dimReason) {
                        <span class="kb-dim-tag">{{ dimReason }}</span>
                      }
                      <span class="kb-prio-pill" [class]="prio.cls">{{ prioKey | t }}</span>
                      @if (task['locked']) {
                        <span class="kb-lock-badge" [title]="'kanban.lockedTitle' | t">🔒</span>
                      }
                      <button
                        type="button"
                        class="kb-open-btn"
                        [title]="'kanban.openDetailsTitle' | t"
                        [attr.data-testid]="'kanban-open-' + task.id"
                        (click)="taskSelect.emit(task.id)"
                      >
                        ›
                      </button>
                    </div>
                  </div>

                  <!-- Title Row with WBS + Inline Edit -->
                  <div class="kb-card-title-row">
                    <span class="kb-wbs-pill">{{ task['wbs'] || task.id }}</span>
                    @if (editingTitleTaskId() === task.id && !readOnly()) {
                      <input
                        type="text"
                        class="kb-inline-title-input"
                        [value]="inlineTitleDraft()"
                        (input)="inlineTitleDraft.set($any($event.target).value)"
                        (keydown.enter)="commitInlineTitle(task)"
                        (keydown.escape)="editingTitleTaskId.set(null)"
                        (blur)="commitInlineTitle(task)"
                        autofocus
                      />
                    } @else {
                      <button
                        type="button"
                        class="kb-card-title-btn"
                        [title]="'kanban.renameTitle' | t"
                        (click)="startInlineTitle(task)"
                      >
                        {{ task.title }}
                      </button>
                    }
                  </div>

                  <!-- Meta Row: Dates & Assignee Avatar -->
                  <div class="kb-card-meta">
                    <span class="kb-dates">{{ task.start | isoDate }} → {{ task.end | isoDate }}</span>
                    @if (task['assignee']) {
                      <span class="kb-assignee" [title]="String(task['assignee'])">
                        <span class="kb-avatar" [style.background]="catColor">{{ getInitials(task['assignee']) }}</span>
                        <span class="kb-assignee-name">{{ task['assignee'] }}</span>
                      </span>
                    }
                  </div>

                  <!-- Progress / Complete Row -->
                  @if (statusDef.id === 'completed') {
                    <div class="kb-complete-badge">{{ 'kanban.completedBadge' | t }}</div>
                  } @else {
                    <div class="kb-prog-row">
                      <div class="kb-prog-track">
                        <div class="kb-prog-fill" [style.width.%]="progPct" [style.background]="catColor"></div>
                      </div>
                      <span class="kb-prog-pct">{{ progPct }}%</span>
                    </div>
                  }

                  <!-- Tags Row -->
                  @if (tags.length > 0) {
                    <div class="kb-tags-row">
                      @for (tg of tags.slice(0, 4); track tg) {
                        <span class="kb-tag-pill">#{{ tg }}</span>
                      }
                      @if (tags.length > 4) {
                        <span class="kb-tag-pill">+{{ tags.length - 4 }}</span>
                      }
                    </div>
                  }

                  <!-- Footer Status Select -->
                  <div class="kb-card-footer">
                    <select
                      class="ws-select-sm kb-status-select"
                      [id]="'kanban-status-' + task.id"
                      [disabled]="readOnly()"
                      [style.--status-accent]="statusDef.accent"
                      [value]="statusDef.id"
                      (change)="changeStatus(task, $any($event.target).value); $any($event.target).value = statusDef.id"
                    >
                      @for (opt of WORKFLOW_STATUS_DEFS; track opt.id) {
                        <option [value]="opt.id" [selected]="statusDef.id === opt.id">
                          ● {{ getStatusMessageKeys(opt.id).labelKey | t }}
                        </option>
                      }
                    </select>
                  </div>
                </article>
              } @empty {
                <div class="kb-empty">{{ 'kanban.emptyCol' | t }}</div>
              }
            </div>
          </div>
        }
      </div>
    </section>
  `
})
export class KanbanViewComponent {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly planChange = output<ProjectPlan>();
  readonly taskSelect = output<string>();
  readonly quickAdd = output<TaskWorkflowStatus>();

  protected readonly Math = Math;
  protected readonly Number = Number;
  protected readonly String = String;
  protected readonly WORKFLOW_STATUS_DEFS = WORKFLOW_STATUS_DEFS;
  protected readonly getStatusDef = getStatusDef;
  protected readonly getStatusMessageKeys = getStatusMessageKeys;
  protected readonly getPriorityInfo = getPriorityInfo;
  protected readonly getPriorityMessageKey = getPriorityMessageKey;
  protected readonly getInitials = getInitials;
  protected readonly getTaskTags = getTaskTags;
  protected readonly sortLabelKeys = SORT_FIELD_KEYS;
  protected readonly sortFieldKeys: SortField[] = ['priority', 'start', 'end', 'wbs', 'assignee', 'progress', 'title'];

  private readonly i18n = inject(I18nService);
  private readonly filterService = inject(WorkspaceFilterService);

  readonly showAllWorkflowCols = signal(false);
  readonly sortRules = signal<SortRule[]>([
    { field: 'priority', dir: 'desc' },
    { field: 'start', dir: 'asc' }
  ]);
  readonly draggingId = signal<string | null>(null);
  readonly dragOverStatus = signal<TaskWorkflowStatus | null>(null);
  readonly editingTitleTaskId = signal<string | null>(null);
  readonly inlineTitleDraft = signal('');

  protected readonly criticalIds = computed<ReadonlySet<string>>(() => {
    try {
      const jd = toJantt(this.plan());
      return calculateCriticalPath(jd.tasks, { defaultGapDays: jd.meta?.defaultGapDays ?? 1 }).criticalTaskIds;
    } catch {
      return new Set();
    }
  });

  protected readonly evalResult = computed(() =>
    this.filterService.evaluateTasks(this.plan(), this.criticalIds())
  );

  /** The short board still shows other columns that hold tasks, so no task disappears. */
  protected readonly columns = computed(() => {
    const used = new Set(this.plan().tasks.map((t) => normalizeWorkflowStatus(t['status'])));
    return WORKFLOW_STATUS_DEFS.filter((s) => s.core || this.showAllWorkflowCols() || used.has(s.id));
  });

  protected readonly wipLimits = computed<Record<string, number>>(() => {
    const raw = (this.plan().meta as Record<string, unknown>)['kanbanWipLimits'];
    return raw && typeof raw === 'object' ? (raw as Record<string, number>) : {};
  });

  tasksForColumn(colId: TaskWorkflowStatus): ProjectTask[] {
    const tasks = this.evalResult().visibleTasks.filter(
      (t) => normalizeWorkflowStatus(t['status']) === colId
    );
    const rules = this.sortRules();
    return [...tasks].sort((a, b) => {
      for (const r of rules) {
        const cmp = this.compareByField(a, b, r.field);
        if (cmp !== 0) return r.dir === 'asc' ? cmp : -cmp;
      }
      return a.id.localeCompare(b.id);
    });
  }

  private compareByField(a: ProjectTask, b: ProjectTask, field: SortField): number {
    switch (field) {
      case 'priority':
        return getPriorityInfo(a['priority']).rank - getPriorityInfo(b['priority']).rank;
      case 'start':
        return a.start.localeCompare(b.start);
      case 'end':
        return a.end.localeCompare(b.end);
      case 'wbs':
        return String(a['wbs'] ?? a.id).localeCompare(String(b['wbs'] ?? b.id), this.i18n.locale(), { numeric: true });
      case 'assignee':
        return String(a['assignee'] ?? '').localeCompare(String(b['assignee'] ?? ''), this.i18n.locale());
      case 'progress':
        return Number(a['progress'] ?? 0) - Number(b['progress'] ?? 0);
      case 'title':
        return a.title.localeCompare(b.title, this.i18n.locale());
    }
  }

  categoryLabel(categoryKey?: string): string {
    if (!categoryKey) return this.i18n.t('common.general');
    return this.plan().categories?.[categoryKey]?.label ?? categoryKey;
  }

  updateSortField(index: number, nextField: string): void {
    const field = nextField as SortField;
    this.sortRules.update((rules) =>
      rules.map((r, i) => (i === index ? { ...r, field } : r))
    );
  }

  toggleSortDir(index: number): void {
    this.sortRules.update((rules) =>
      rules.map((r, i) => (i === index ? { ...r, dir: r.dir === 'asc' ? 'desc' : 'asc' } : r))
    );
  }

  removeSortRule(index: number): void {
    this.sortRules.update((rules) => (rules.length <= 1 ? rules : rules.filter((_, i) => i !== index)));
  }

  addSortRule(): void {
    const cur = this.sortRules();
    if (cur.length >= 4) return;
    const used = new Set(cur.map((r) => r.field));
    const next = this.sortFieldKeys.find((f) => !used.has(f)) ?? 'end';
    this.sortRules.set([...cur, { field: next, dir: 'asc' }]);
  }

  editWipLimit(colId: TaskWorkflowStatus, current: number): void {
    if (this.readOnly() || typeof window === 'undefined') return;
    const inputVal = window.prompt(
      this.i18n.t('kanban.wipPrompt', { col: this.i18n.t(getStatusMessageKeys(colId).labelKey) }),
      String(current)
    );
    if (inputVal === null) return;
    const parsed = Math.max(0, Math.min(99, Math.round(Number(inputVal) || 0)));
    const draft = structuredClone(this.plan());
    const meta = draft.meta as Record<string, unknown>;
    const limits = { ...((meta['kanbanWipLimits'] as Record<string, number>) ?? {}) };
    if (parsed === 0) delete limits[colId];
    else limits[colId] = parsed;
    meta['kanbanWipLimits'] = limits;
    this.planChange.emit(draft);
  }

  startInlineTitle(task: ProjectTask): void {
    if (this.readOnly()) {
      this.taskSelect.emit(task.id);
      return;
    }
    this.editingTitleTaskId.set(task.id);
    this.inlineTitleDraft.set(task.title);
  }

  commitInlineTitle(task: ProjectTask): void {
    if (this.editingTitleTaskId() !== task.id) return;
    const nextTitle = this.inlineTitleDraft().trim();
    this.editingTitleTaskId.set(null);
    if (!nextTitle || nextTitle === task.title || this.readOnly()) return;
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.map((t) => (t.id === task.id ? { ...t, title: nextTitle } : t));
    this.planChange.emit(draft);
  }

  changeStatus(task: ProjectTask, nextStatus: string): void {
    if (this.readOnly()) return;
    const status = normalizeWorkflowStatus(nextStatus);
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.map((t) => (t.id === task.id ? applyStatusToTask(t, status) : t));
    this.planChange.emit(draft);
  }

  onDragStart(event: DragEvent, taskId: string): void {
    if (this.readOnly()) return;
    this.draggingId.set(taskId);
    event.dataTransfer?.setData('text/plain', taskId);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  onDragOver(event: DragEvent, status: TaskWorkflowStatus): void {
    if (this.readOnly()) return;
    event.preventDefault();
    this.dragOverStatus.set(status);
  }

  onDragLeave(event: DragEvent, status: TaskWorkflowStatus): void {
    const current = event.currentTarget as HTMLElement | null;
    const related = event.relatedTarget as Node | null;
    if (current && related && current.contains(related)) return;
    if (this.dragOverStatus() === status) this.dragOverStatus.set(null);
  }

  onDrop(event: DragEvent, status: TaskWorkflowStatus): void {
    event.preventDefault();
    this.dragOverStatus.set(null);
    const id = this.draggingId() || event.dataTransfer?.getData('text/plain');
    this.draggingId.set(null);
    if (!id || this.readOnly()) return;
    const task = this.plan().tasks.find((t) => t.id === id);
    if (!task || normalizeWorkflowStatus(task['status']) === status) return;
    this.changeStatus(task, status);
  }

  onDragEnd(): void {
    this.draggingId.set(null);
    this.dragOverStatus.set(null);
  }
}
