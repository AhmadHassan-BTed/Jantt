import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, effect, inject, input, output, signal } from '@angular/core';
import '../i18n/register-de-workspace';
import { addDays, calculateCriticalPath } from '@jantt/core';
import { toJantt, type ProjectPlan, type ProjectTask } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { IsoDatePipe } from '../i18n/iso-date.pipe';
import { TranslatePipe } from '../i18n/t.pipe';
import {
  WORKFLOW_STATUS_DEFS,
  applyStatusToTask,
  getInitials,
  getPriorityInfo,
  getPriorityMessageKey,
  getStatusDef,
  getStatusMessageKeys,
  getTaskTags,
  normalizeWorkflowStatus
} from './board-statuses';
import { ResourceLevelingPanelComponent } from './resource-leveling-panel.component';
import { WorkspaceFilterService } from './workspace-filter.service';

@Component({
  selector: 'app-tasks-view',
  standalone: true,
  imports: [IsoDatePipe, ResourceLevelingPanelComponent, TranslatePipe],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './styles/tasks-view.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ws-panel ws-tasks-shell" data-testid="ws-tasks-view">
      <!-- Playground Summary Header Card -->
      <div class="ws-tasks-hero">
        <div class="ws-tasks-hero-left">
          <h3 class="ws-section-title">{{ 'tasks.title' | t }}</h3>
          <p class="ws-muted ws-small">
            {{ 'tasks.summary' | t : { filtered: filteredTasks().length, total: plan().tasks.length, completed: completedCount(), inProgress: inProgressCount() } }}
          </p>
        </div>

        <div class="ws-tasks-hero-actions">
          <button
            type="button"
            class="ws-btn ws-btn-sm"
            [class.is-active]="showLeveling()"
            data-testid="tasks-toggle-leveling"
            (click)="showLeveling.set(!showLeveling())"
          >
            {{ 'tasks.leveling' | t }}
          </button>

          <input
            type="search"
            class="ws-search-input"
            [placeholder]="'tasks.searchPlaceholder' | t"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
          />

          <div class="ws-seg-group" role="group" [attr.aria-label]="'tasks.layoutAria' | t">
            <button
              type="button"
              class="ws-seg-btn"
              [class.is-active]="layoutMode() === 'table'"
              data-testid="tasks-layout-table"
              (click)="layoutMode.set('table')"
            >
              {{ 'tasks.layoutTable' | t }}
            </button>
            <button
              type="button"
              class="ws-seg-btn"
              [class.is-active]="layoutMode() === 'cards'"
              data-testid="tasks-layout-cards"
              (click)="layoutMode.set('cards')"
            >
              {{ 'tasks.layoutCards' | t }}
            </button>
          </div>

          @if (!readOnly()) {
            <button
              type="button"
              class="ws-btn ws-btn-primary ws-btn-sm"
              data-testid="tasks-add-btn"
              (click)="addTaskRequest.emit()"
            >
              {{ 'common.add' | t }}
            </button>
          }
        </div>
      </div>

      <!-- Inline Resource Leveling Panel -->
      @if (showLeveling()) {
        <app-resource-leveling-panel
          [plan]="plan()"
          [readOnly]="readOnly()"
          (planChange)="planChange.emit($event)"
        />
      }

      <!-- Category Filter Pills -->
      <div class="ws-filter-pills">
        <button
          type="button"
          class="ws-filter-pill"
          [class.is-active]="selectedCategory() === 'all'"
          (click)="selectedCategory.set('all')"
        >
          {{ 'tasks.allFilter' | t : { count: plan().tasks.length } }}
        </button>
        @for (cat of categoryEntries(); track cat.key) {
          <button
            type="button"
            class="ws-filter-pill"
            [class.is-active]="selectedCategory() === cat.key"
            (click)="selectedCategory.set(cat.key)"
          >
            <span class="ws-dot" [style.background]="cat.color"></span>
            {{ cat.label }}
          </button>
        }
      </div>

      <!-- Bulk Action Bar (visible when tasks are selected) -->
      @if (selectedIds().length > 0 && !readOnly()) {
        <div class="ws-bulk-bar" data-testid="tasks-bulk-bar">
          <div class="ws-bulk-left">
            <strong>{{ 'tasks.selectedCount' | t : { count: selectedIds().length } }}</strong>
            <button type="button" class="ws-btn ws-btn-sm" (click)="selectAllVisible()">{{ 'tasks.selectAllVisible' | t }}</button>
            <button type="button" class="ws-btn ws-btn-sm" (click)="selectedIds.set([])">{{ 'tasks.clearSelection' | t }}</button>
          </div>
          <div class="ws-bulk-right">
            <select
              class="ws-select-sm"
              [attr.aria-label]="'tasks.bulkStatusAria' | t"
              (change)="bulkSetStatus($any($event.target).value); $any($event.target).value = ''"
            >
              <option value="">{{ 'tasks.bulkStatusPlaceholder' | t }}</option>
              @for (opt of WORKFLOW_STATUS_DEFS; track opt.id) {
                <option [value]="opt.id">{{ getStatusMessageKeys(opt.id).labelKey | t }}</option>
              }
            </select>
            <button type="button" class="ws-btn ws-btn-sm" (click)="bulkShiftDates(-1)">{{ 'tasks.shiftMinus' | t }}</button>
            <button type="button" class="ws-btn ws-btn-sm" (click)="bulkShiftDates(1)">{{ 'tasks.shiftPlus' | t }}</button>
            <button type="button" class="ws-btn ws-btn-sm ws-btn-danger-outline" (click)="bulkDelete()">
              {{ 'common.delete' | t }}
            </button>
          </div>
        </div>
      }

      @if (layoutMode() === 'table') {
        <!-- Checklist / Table Layout -->
        <div class="ws-table-wrap">
          <table class="ws-table">
            <thead>
              <tr>
                @if (!readOnly()) {
                  <th style="width: 32px;">
                    <input
                      type="checkbox"
                      [attr.aria-label]="'tasks.selectAllAria' | t"
                      [checked]="allVisibleSelected()"
                      (change)="toggleSelectAll()"
                    />
                  </th>
                }
                <th style="width: 36px;">✓</th>
                <th>{{ 'tasks.colWbs' | t }}</th>
                <th>{{ 'tasks.colTask' | t }}</th>
                <th>{{ 'tasks.colCategory' | t }}</th>
                <th>{{ 'tasks.colPriority' | t }}</th>
                <th>{{ 'tasks.colAssignee' | t }}</th>
                <th>{{ 'tasks.colDates' | t }}</th>
                <th>{{ 'tasks.colStatus' | t }}</th>
                <th>{{ 'tasks.colProgress' | t }}</th>
                @if (!readOnly()) {
                  <th style="width: 44px;"></th>
                }
              </tr>
            </thead>
            <tbody>
              @for (task of filteredTasks(); track task.id) {
                @let statusDef = getStatusDef(task['status']);
                @let prio = getPriorityInfo(task['priority']);
                @let prioKey = getPriorityMessageKey(task['priority']);
                @let progPct = Math.round(Number(task['progress'] ?? 0) * 100);
                @let catColor = task.color || plan().categories?.[task.category ?? '']?.color || '#036A9E';
                @let dimReason = evalResult().dimmedMap.get(task.id);
                <tr [class.is-dimmed]="!!dimReason">
                  @if (!readOnly()) {
                    <td>
                      <input
                        type="checkbox"
                        [attr.aria-label]="'tasks.selectRowAria' | t : { title: task.title }"
                        [checked]="selectedIds().includes(task.id)"
                        (change)="toggleRowSelection(task.id)"
                      />
                    </td>
                  }
                  <td>
                    <button
                      type="button"
                      class="ws-check-btn"
                      [class.is-checked]="statusDef.id === 'completed'"
                      [disabled]="readOnly()"
                      [title]="statusDef.id === 'completed' ? ('tasks.markOpen' | t) : ('tasks.markDone' | t)"
                      [attr.data-testid]="'tasks-toggle-done-' + task.id"
                      (click)="toggleCompletion(task)"
                    >
                      {{ statusDef.id === 'completed' ? '✓' : '' }}
                    </button>
                  </td>
                  <td>
                    <span class="ws-mono">{{ task['wbs'] || task.id }}</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="ws-btn-link"
                      [class.is-struck]="statusDef.id === 'completed'"
                      [attr.data-testid]="'tasks-open-' + task.id"
                      (click)="taskSelect.emit(task.id)"
                    >
                      {{ task.title }}
                    </button>
                    @if (task['locked']) {
                      <span class="ws-pill-mini" [title]="'kanban.lockedTitle' | t">🔒</span>
                    }
                    @if (dimReason) {
                      <span class="kb-dim-tag">{{ dimReason }}</span>
                    }
                  </td>
                  <td>
                    <span class="ws-cat-pill">
                      <span class="ws-dot" [style.background]="catColor"></span>
                      {{ categoryLabel(task.category) }}
                    </span>
                  </td>
                  <td>
                    <span class="kb-prio-pill" [class]="prio.cls">{{ prioKey | t }}</span>
                  </td>
                  <td>
                    <span class="ws-assignee-inline">
                      @if (task['assignee'] || task.role) {
                        <span class="kb-avatar" [style.background]="catColor">{{ getInitials(task['assignee'] || task.role) }}</span>
                      }
                      <span>{{ task['assignee'] || task.role || '—' }}</span>
                    </span>
                  </td>
                  <td class="ws-mono">{{ task.start | isoDate }} → {{ task.end | isoDate }}</td>
                  <td>
                    <select
                      class="ws-select-sm kb-status-select"
                      [disabled]="readOnly()"
                      [style.--status-accent]="statusDef.accent"
                      [value]="statusDef.id"
                      (change)="updateStatus(task, $any($event.target).value); $any($event.target).value = statusDef.id"
                    >
                      @for (opt of WORKFLOW_STATUS_DEFS; track opt.id) {
                        <option [value]="opt.id" [selected]="statusDef.id === opt.id">{{ getStatusMessageKeys(opt.id).labelKey | t }}</option>
                      }
                    </select>
                  </td>
                  <td>
                    <div class="ws-prog-cell">
                      <div class="kb-prog-track" style="width: 68px;">
                        <div class="kb-prog-fill" [style.width.%]="progPct" [style.background]="catColor"></div>
                      </div>
                      <span class="ws-mono">{{ progPct }}%</span>
                    </div>
                  </td>
                  @if (!readOnly()) {
                    <td>
                      <button
                        type="button"
                        class="ws-icon-danger-btn"
                        [title]="'tasks.deleteTitle' | t"
                        (click)="deleteTask(task.id)"
                      >
                        🗑
                      </button>
                    </td>
                  }
                </tr>
              } @empty {
                <tr>
                  <td colspan="11" class="ws-muted">{{ 'tasks.empty' | t }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <!-- Cards Grid Layout (matches live Playground Cards view) -->
        <div class="ws-tasks-card-grid">
          @for (task of filteredTasks(); track task.id) {
            @let statusDef = getStatusDef(task['status']);
            @let prio = getPriorityInfo(task['priority']);
            @let prioKey = getPriorityMessageKey(task['priority']);
            @let progPct = Math.round(Number(task['progress'] ?? 0) * 100);
            @let catColor = task.color || plan().categories?.[task.category ?? '']?.color || '#036A9E';
            @let dimReason = evalResult().dimmedMap.get(task.id);
            @let tags = getTaskTags(task);
            <article
              class="ws-task-card"
              [class.is-dimmed]="!!dimReason"
              [style.border-top-color]="catColor"
              [attr.data-testid]="'task-grid-card-' + task.id"
            >
              <div class="ws-task-card-head">
                <span class="ws-cat-pill">
                  <span class="ws-dot" [style.background]="catColor"></span>
                  {{ categoryLabel(task.category) }}
                </span>
                <div class="ws-task-card-badges">
                  <span class="kb-wbs-pill">{{ task['wbs'] || task.id }}</span>
                  <span class="kb-prio-pill" [class]="prio.cls">{{ prioKey | t }}</span>
                  <button
                    type="button"
                    class="ws-quick-done-btn"
                    [class.is-done]="statusDef.id === 'completed'"
                    [disabled]="readOnly()"
                    (click)="toggleCompletion(task)"
                  >
                    {{ statusDef.id === 'completed' ? ('tasks.doneShort' | t) : ('tasks.markDoneShort' | t) }}
                  </button>
                </div>
              </div>

              <button
                type="button"
                class="ws-task-card-title"
                [class.is-struck]="statusDef.id === 'completed'"
                [attr.data-testid]="'tasks-open-' + task.id"
                (click)="taskSelect.emit(task.id)"
              >
                {{ task.title }}
              </button>

              <div class="kb-card-meta">
                <span class="kb-dates">{{ task.start | isoDate }} → {{ task.end | isoDate }}</span>
                @if (task['assignee'] || task.role) {
                  <span class="kb-assignee">
                    <span class="kb-avatar" [style.background]="catColor">{{ getInitials(task['assignee'] || task.role) }}</span>
                    <span>{{ task['assignee'] || task.role }}</span>
                  </span>
                }
              </div>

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

              @if (tags.length > 0) {
                <div class="kb-tags-row">
                  @for (tg of tags.slice(0, 4); track tg) {
                    <span class="kb-tag-pill">#{{ tg }}</span>
                  }
                </div>
              }

              <div class="ws-task-card-foot">
                <select
                  class="ws-select-sm kb-status-select"
                  [disabled]="readOnly()"
                  [style.--status-accent]="statusDef.accent"
                  [value]="statusDef.id"
                  (change)="updateStatus(task, $any($event.target).value); $any($event.target).value = statusDef.id"
                >
                  @for (opt of WORKFLOW_STATUS_DEFS; track opt.id) {
                    <option [value]="opt.id" [selected]="statusDef.id === opt.id">● {{ getStatusMessageKeys(opt.id).labelKey | t }}</option>
                  }
                </select>
                @if (!readOnly()) {
                  <button type="button" class="ws-icon-danger-btn" [title]="'common.delete' | t" (click)="deleteTask(task.id)">
                    🗑
                  </button>
                }
              </div>
            </article>
          } @empty {
            <p class="ws-muted">{{ 'tasks.empty' | t }}</p>
          }
        </div>
      }
    </section>
  `
})
export class TasksViewComponent {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly planChange = output<ProjectPlan>();
  readonly taskSelect = output<string>();
  readonly addTaskRequest = output<void>();

  protected readonly Math = Math;
  protected readonly Number = Number;
  protected readonly WORKFLOW_STATUS_DEFS = WORKFLOW_STATUS_DEFS;
  protected readonly getStatusDef = getStatusDef;
  protected readonly getStatusMessageKeys = getStatusMessageKeys;
  protected readonly getPriorityInfo = getPriorityInfo;
  protected readonly getPriorityMessageKey = getPriorityMessageKey;
  protected readonly getInitials = getInitials;
  protected readonly getTaskTags = getTaskTags;

  private readonly i18n = inject(I18nService);
  private readonly filterService = inject(WorkspaceFilterService);

  readonly query = signal('');
  readonly selectedCategory = signal<string>('all');
  readonly layoutMode = signal<'table' | 'cards'>('table');
  readonly showLeveling = signal(false);
  readonly selectedIds = signal<string[]>([]);
  private lastPlanId = '';

  constructor() {
    effect(() => {
      const p = this.plan();
      if (this.lastPlanId && this.lastPlanId !== p.id) {
        this.selectedCategory.set('all');
        this.query.set('');
        this.selectedIds.set([]);
      } else {
        const validIds = new Set(p.tasks.map((t) => t.id));
        const cur = this.selectedIds();
        if (cur.some((id) => !validIds.has(id))) {
          this.selectedIds.set(cur.filter((id) => validIds.has(id)));
        }
      }
      this.lastPlanId = p.id;
    });
  }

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

  readonly categoryEntries = computed(() => {
    const cats = this.plan().categories ?? {};
    return Object.entries(cats).map(([key, val]) => ({
      key,
      label: val.label || key,
      color: val.color
    }));
  });

  readonly completedCount = computed(
    () => this.plan().tasks.filter((t) => normalizeWorkflowStatus(t['status']) === 'completed').length
  );

  readonly inProgressCount = computed(
    () => this.plan().tasks.filter((t) => normalizeWorkflowStatus(t['status']) === 'in-progress').length
  );

  readonly filteredTasks = computed<ProjectTask[]>(() => {
    const q = this.query().trim().toLowerCase();
    const cat = this.selectedCategory();
    return this.evalResult().visibleTasks.filter((t) => {
      if (cat !== 'all' && t.category !== cat) return false;
      if (!q) return true;
      const hay = `${t.id} ${t['wbs'] ?? ''} ${t.title} ${t['assignee'] ?? ''} ${t.category ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  });

  readonly allVisibleSelected = computed(() => {
    const vis = this.filteredTasks();
    if (vis.length === 0) return false;
    const sel = new Set(this.selectedIds());
    return vis.every((t) => sel.has(t.id));
  });

  categoryLabel(key?: string): string {
    if (!key) return this.i18n.t('common.general');
    return this.plan().categories?.[key]?.label ?? key;
  }

  toggleCompletion(task: ProjectTask): void {
    if (this.readOnly()) return;
    const isDone = normalizeWorkflowStatus(task['status']) === 'completed';
    const nextStatus = isDone ? 'in-progress' : 'completed';
    this.updateStatus(task, nextStatus);
  }

  updateStatus(task: ProjectTask, nextStatus: string): void {
    if (this.readOnly()) return;
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.map((t) => (t.id === task.id ? applyStatusToTask(t, nextStatus) : t));
    this.planChange.emit(draft);
  }

  deleteTask(taskId: string): void {
    if (this.readOnly()) return;
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.filter((t) => t.id !== taskId);
    draft.links = draft.links.filter((l) => l.source !== taskId && l.target !== taskId);
    this.selectedIds.update((ids) => ids.filter((id) => id !== taskId));
    this.planChange.emit(draft);
  }

  toggleRowSelection(taskId: string): void {
    this.selectedIds.update((ids) =>
      ids.includes(taskId) ? ids.filter((id) => id !== taskId) : [...ids, taskId]
    );
  }

  toggleSelectAll(): void {
    if (this.allVisibleSelected()) {
      this.selectedIds.set([]);
    } else {
      this.selectAllVisible();
    }
  }

  selectAllVisible(): void {
    this.selectedIds.set(this.filteredTasks().map((t) => t.id));
  }

  bulkSetStatus(rawStatus: string): void {
    if (!rawStatus || this.readOnly()) return;
    const sel = new Set(this.selectedIds());
    if (sel.size === 0) return;
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.map((t) => (sel.has(t.id) ? applyStatusToTask(t, rawStatus) : t));
    this.planChange.emit(draft);
  }

  bulkShiftDates(deltaDays: number): void {
    if (this.readOnly()) return;
    const sel = new Set(this.selectedIds());
    if (sel.size === 0) return;
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.map((t) =>
      sel.has(t.id) && !t['locked']
        ? { ...t, start: addDays(t.start, deltaDays), end: addDays(t.end, deltaDays) }
        : t
    );
    this.planChange.emit(draft);
  }

  bulkDelete(): void {
    if (this.readOnly()) return;
    const sel = new Set(this.selectedIds());
    if (sel.size === 0) return;
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.filter((t) => !sel.has(t.id));
    draft.links = draft.links.filter((l) => !sel.has(l.source) && !sel.has(l.target));
    this.selectedIds.set([]);
    this.planChange.emit(draft);
  }
}
