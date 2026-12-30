import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  effect,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import { JANTT_LABELS_DE, type NgxJanttLabels } from '../i18n/messages';
import type { ProjectTask } from '../contracts/project-plan';

export interface TaskDialogSaveEvent {
  mode: 'create' | 'edit';
  task: ProjectTask;
  predecessorIds: string[];
}

const COLOR_SWATCHES = [
  '#38BDF8',
  '#13796C',
  '#365DC3',
  '#2563EB',
  '#7C3AED',
  '#059669',
  '#F59E0B',
  '#B45309',
  '#E11D48',
  '#0F766E'
];

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

@Component({
  selector: 'ngx-jantt-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="ngx-jantt-dialog-backdrop"
      data-testid="ngx-jantt-dialog-backdrop"
      (click)="onBackdropClick($event)"
      (keydown)="onDialogKeydown($event)"
    >
      <aside
        #dialogEl
        class="ngx-jantt-dialog"
        [style.width.px]="drawerWidth()"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="mode() === 'create' ? labels().createTaskAria : labels().editTaskAria"
        data-testid="ngx-jantt-dialog"
        (click)="$event.stopPropagation()"
      >
        <!-- Left-edge resizer handle -->
        <div
          class="ngx-jantt-drawer-resizer"
          role="separator"
          aria-orientation="vertical"
          [attr.aria-label]="labels().resizeWidthAria"
          (pointerdown)="startDrawerResize($event)"
        >
          <span class="ngx-jantt-drawer-grip"></span>
        </div>

        <!-- Drawer Header -->
        <header class="ngx-jantt-dialog-header">
          <div class="ngx-jantt-drawer-head-info">
            <div class="ngx-jantt-drawer-pills">
              @if (task().category) {
                <span class="ngx-jantt-drawer-cat-pill">
                  <span class="ngx-jantt-drawer-dot" [style.background]="color()"></span>
                  {{ categoryLabel() || task().category }}
                </span>
              }
              <span class="ngx-jantt-drawer-id">#{{ task().id }}</span>
              @if (locked()) {
                <span class="ngx-jantt-drawer-lock-pill">{{ labels().lockedBadge }}</span>
              }
            </div>
            <h3>{{ mode() === 'create' ? labels().newTaskTitle : (title().trim() || labels().taskDetailsFallback) }}</h3>
          </div>
          <button
            type="button"
            class="ngx-jantt-drawer-close"
            [attr.aria-label]="labels().closeDialogAria"
            data-testid="ngx-jantt-dialog-close"
            (click)="onCancel()"
          >
            ✕
          </button>
        </header>

        <form class="ngx-jantt-drawer-form" (submit)="onSubmit($event)" novalidate>
          <div class="ngx-jantt-drawer-body">
            @if (externalDeleted()) {
              <div
                class="ngx-jantt-banner ngx-jantt-banner-error"
                role="alert"
                data-testid="ngx-jantt-dialog-external-deleted"
              >
                <span>{{ labels().externalDeletedMessage }}</span>
              </div>
            } @else if (externalUpdateAvailable()) {
              <div
                class="ngx-jantt-banner ngx-jantt-banner-warning"
                role="status"
                data-testid="ngx-jantt-dialog-external-update"
              >
                <span>{{ labels().externalUpdateMessage }}</span>
                <button
                  type="button"
                  class="ngx-jantt-btn ngx-jantt-btn-sm"
                  data-testid="ngx-jantt-dialog-apply-external"
                  (click)="applyExternalUpdate()"
                >
                  {{ labels().applyExternalUpdate }}
                </button>
              </div>
            }

            @if (displayedError()) {
              <div class="ngx-jantt-banner ngx-jantt-banner-error" role="alert" data-testid="ngx-jantt-dialog-error">
                <span>{{ displayedError() }}</span>
              </div>
            }

            <div class="ngx-jantt-field">
              <label for="ngx-jantt-task-title">{{ labels().titleLabel }}</label>
              <input
                #titleInput
                id="ngx-jantt-task-title"
                data-testid="ngx-jantt-input-title"
                type="text"
                [value]="title()"
                [disabled]="readOnly()"
                (input)="onTitleInput($any($event.target).value)"
              />
            </div>

            <!-- Boxed Schedule Card -->
            <div class="ngx-jantt-schedule-card">
              <div class="ngx-jantt-row-2">
                <div class="ngx-jantt-field">
                  <label for="ngx-jantt-task-start">{{ labels().startDateLabel }}</label>
                  <input
                    id="ngx-jantt-task-start"
                    data-testid="ngx-jantt-input-start"
                    type="date"
                    [value]="start()"
                    [disabled]="readOnly() || locked()"
                    (input)="onStartInput($any($event.target).value)"
                  />
                </div>
                <div class="ngx-jantt-field">
                  <label for="ngx-jantt-task-end">{{ labels().endDateLabel }}</label>
                  <input
                    id="ngx-jantt-task-end"
                    data-testid="ngx-jantt-input-end"
                    type="date"
                    [value]="end()"
                    [disabled]="readOnly() || locked()"
                    (input)="onEndInput($any($event.target).value)"
                  />
                </div>
              </div>
              <div class="ngx-jantt-schedule-span">
                <span>{{ labels().calculatedDuration }}</span>
                <strong>{{ durationDays() }} {{ durationDays() === 1 ? labels().calendarDaysOne : labels().calendarDays }}</strong>
              </div>
            </div>

            <!-- Status & Fortschritt -->
            <div class="ngx-jantt-row-2">
              <div class="ngx-jantt-field">
                <label for="ngx-jantt-task-status">{{ labels().statusLabel }}</label>
                <select
                  id="ngx-jantt-task-status"
                  data-testid="ngx-jantt-input-status"
                  [value]="status()"
                  [disabled]="readOnly()"
                  (change)="onStatusChange($any($event.target).value)"
                >
                  <option value="not-started" [selected]="status() === 'not-started'">{{ labels().statusNotStarted }}</option>
                  <option value="in-progress" [selected]="status() === 'in-progress'">{{ labels().statusInProgress }}</option>
                  <option value="blocked" [selected]="status() === 'blocked'">{{ labels().statusBlocked }}</option>
                  <option value="completed" [selected]="status() === 'completed'">{{ labels().statusCompleted }}</option>
                </select>
              </div>
              <div class="ngx-jantt-field">
                <label for="ngx-jantt-task-progress">
                  {{ labels().progressLabel }} <span class="ngx-jantt-mono-accent">{{ progressDisplay() }}%</span>
                </label>
                <input
                  id="ngx-jantt-task-progress"
                  data-testid="ngx-jantt-input-progress"
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  [value]="progressPercent()"
                  [disabled]="readOnly()"
                  (input)="onProgressInput(+$any($event.target).value)"
                />
              </div>
            </div>

            <!-- Verantwortlich & Priorität -->
            <div class="ngx-jantt-row-2">
              <div class="ngx-jantt-field">
                <label for="ngx-jantt-task-assignee">{{ labels().assigneeLabel }}</label>
                <input
                  id="ngx-jantt-task-assignee"
                  data-testid="ngx-jantt-input-assignee"
                  type="text"
                  [placeholder]="labels().assigneePlaceholder"
                  [value]="assignee()"
                  [disabled]="readOnly()"
                  (input)="onAssigneeInput($any($event.target).value)"
                />
              </div>
              <div class="ngx-jantt-field">
                <label for="ngx-jantt-task-priority">{{ labels().priorityLabel }}</label>
                <select
                  id="ngx-jantt-task-priority"
                  data-testid="ngx-jantt-input-priority"
                  [value]="priority()"
                  [disabled]="readOnly()"
                  (change)="onPriorityChange($any($event.target).value)"
                >
                  <option value="" [selected]="priority() === ''">{{ labels().priorityDefault }}</option>
                  <option value="low" [selected]="priority() === 'low'">{{ labels().priorityLow }}</option>
                  <option value="medium" [selected]="priority() === 'medium'">{{ labels().priorityMedium }}</option>
                  <option value="high" [selected]="priority() === 'high'">{{ labels().priorityHigh }}</option>
                  <option value="urgent" [selected]="priority() === 'urgent'">{{ labels().priorityUrgent }}</option>
                </select>
              </div>
            </div>

            <!-- WBS & Planbudget -->
            <div class="ngx-jantt-row-2">
              <div class="ngx-jantt-field">
                <label for="ngx-jantt-task-wbs">{{ labels().wbsLabel }}</label>
                <input
                  id="ngx-jantt-task-wbs"
                  data-testid="ngx-jantt-input-wbs"
                  type="text"
                  [placeholder]="labels().wbsPlaceholder"
                  [value]="wbs()"
                  [disabled]="readOnly()"
                  (input)="onWbsInput($any($event.target).value)"
                />
              </div>
              <div class="ngx-jantt-field">
                <label for="ngx-jantt-task-cost">{{ labels().budgetLabel }}</label>
                <input
                  id="ngx-jantt-task-cost"
                  data-testid="ngx-jantt-input-cost"
                  type="number"
                  min="0"
                  step="100"
                  placeholder="0"
                  [value]="estimatedCost()"
                  [disabled]="readOnly()"
                  (input)="onCostInput($any($event.target).value)"
                />
              </div>
            </div>

            <!-- Balkenfarbe -->
            <div class="ngx-jantt-field">
              <label for="ngx-jantt-task-color">{{ labels().colorLabel }}</label>
              <div class="ngx-jantt-color-row">
                @for (swatch of swatches; track swatch) {
                  <button
                    type="button"
                    class="ngx-jantt-color-swatch"
                    [class.is-selected]="hasCustomColor() && color().toLowerCase() === swatch.toLowerCase()"
                    [style.backgroundColor]="swatch"
                    [disabled]="readOnly()"
                    [attr.aria-label]="labels().colorAriaPrefix + ' ' + swatch"
                    [attr.data-testid]="'ngx-jantt-swatch-' + swatch.slice(1)"
                    (click)="onColorChange(swatch)"
                  ></button>
                }
                <input
                  id="ngx-jantt-task-color"
                  data-testid="ngx-jantt-input-color"
                  type="color"
                  [value]="color()"
                  [disabled]="readOnly()"
                  (input)="onColorChange($any($event.target).value)"
                />
                @if (hasCustomColor()) {
                  <span class="ngx-jantt-hex-readout">{{ color().toUpperCase() }}</span>
                  @if (!readOnly()) {
                    <button
                      type="button"
                      class="ngx-jantt-color-reset"
                      data-testid="ngx-jantt-color-reset"
                      (click)="resetColor()"
                    >
                      {{ labels().colorReset }}
                    </button>
                  }
                } @else {
                  <span class="ngx-jantt-hex-readout">{{ labels().colorCategoryFallback }}</span>
                }
              </div>
            </div>

            <!-- Vorgänger -->
            <div class="ngx-jantt-field">
              <label>{{ labels().predecessorsLabel }} · {{ selectedPredecessors().length }})</label>
              <div class="ngx-jantt-predecessors" data-testid="ngx-jantt-predecessors">
                @for (candidate of availablePredecessors(); track candidate.id) {
                  <label class="ngx-jantt-predecessor-item">
                    <input
                      type="checkbox"
                      [checked]="isPredecessorSelected(candidate.id)"
                      [disabled]="readOnly()"
                      [attr.data-testid]="'ngx-jantt-pred-' + candidate.id"
                      (change)="togglePredecessor(candidate.id, $any($event.target).checked)"
                    />
                    <span>{{ candidate.title }} ({{ candidate.id }})</span>
                  </label>
                } @empty {
                  <span>{{ labels().noOtherTasks }}</span>
                }
              </div>
            </div>

            <!-- Terminsperre -->
            <label class="ngx-jantt-checkbox-row ngx-jantt-lock-card">
              <input
                type="checkbox"
                data-testid="ngx-jantt-input-locked"
                [checked]="locked()"
                [disabled]="readOnly() || !canEditLocks()"
                (change)="onLockedChange($any($event.target).checked)"
              />
              <span>
                {{ labels().lockedCheckboxLabel }}
                @if (!canEditLocks() && !readOnly()) {
                  <small class="ngx-jantt-muted-note"> {{ labels().lockedPermissionNote }}</small>
                }
              </span>
            </label>
          </div>

          <!-- Sticky Drawer Footer -->
          <footer class="ngx-jantt-dialog-actions">
            <button
              type="button"
              class="ngx-jantt-btn"
              data-testid="ngx-jantt-dialog-cancel"
              (click)="onCancel()"
            >
              {{ readOnly() ? labels().close : labels().cancel }}
            </button>
            @if (!readOnly()) {
              <button
                type="submit"
                class="ngx-jantt-btn ngx-jantt-btn-primary"
                data-testid="ngx-jantt-dialog-save"
                [disabled]="externalDeleted()"
              >
                {{ labels().save }}
              </button>
            }
          </footer>
        </form>
      </aside>
    </div>
  `
})
export class NgxJanttDialogComponent implements OnDestroy {
  readonly mode = input.required<'create' | 'edit'>();
  readonly task = input.required<ProjectTask>();
  readonly availablePredecessors = input<ProjectTask[]>([]);
  readonly initialPredecessorIds = input<string[]>([]);
  readonly readOnly = input<boolean>(false);
  readonly canEditLocks = input<boolean>(false);
  readonly errorMessage = input<string | null>(null);
  readonly categoryColor = input<string | undefined>(undefined);
  readonly categoryLabel = input<string | undefined>(undefined);
  readonly externalDeleted = input<boolean>(false);
  readonly labels = input<NgxJanttLabels>(JANTT_LABELS_DE);

  readonly saved = output<TaskDialogSaveEvent>();
  readonly cancelled = output<void>();
  readonly dirtyChange = output<boolean>();

  readonly swatches = COLOR_SWATCHES;
  readonly drawerWidth = signal<number>(500);
  readonly title = signal('');
  readonly start = signal('');
  readonly end = signal('');
  readonly status = signal<string>('not-started');
  readonly progressPercent = signal<number>(0);
  readonly assignee = signal('');
  readonly priority = signal('');
  readonly wbs = signal('');
  readonly estimatedCost = signal('');
  readonly color = signal('#2563EB');
  readonly locked = signal(false);
  readonly selectedPredecessors = signal<string[]>([]);
  readonly localError = signal<string | null>(null);
  readonly dirty = signal(false);
  readonly externalUpdateAvailable = signal(false);
  readonly hasCustomColor = signal(false);
  readonly progressTouched = signal(false);

  private readonly loadedBaseTaskSignal = signal<ProjectTask | null>(null);
  private loadedTaskId: string | null = null;
  private loadedSignature: string | null = null;
  private resizeAbort: AbortController | null = null;
  private titleTouched = false;
  private startTouched = false;
  private endTouched = false;
  private colorTouched = false;
  private predecessorsTouched = false;
  private statusTouched = false;
  private assigneeTouched = false;
  private priorityTouched = false;
  private wbsTouched = false;
  private estimatedCostTouched = false;
  private lockedTouched = false;

  readonly displayedError = computed(() => this.localError() || this.errorMessage());

  readonly progressDisplay = computed(() => {
    const base = this.loadedBaseTaskSignal();
    if (!this.progressTouched() && typeof base?.progress === 'number') {
      return Math.round(base.progress * 1000) / 10;
    }
    return this.progressPercent();
  });

  readonly durationDays = computed(() => {
    const s = this.start();
    const e = this.end();
    if (!s || !e) return 1;
    const ms = Date.parse(`${e}T00:00:00Z`) - Date.parse(`${s}T00:00:00Z`);
    if (!Number.isFinite(ms)) return 1;
    return Math.max(1, Math.round(ms / 86_400_000) + 1);
  });

  private readonly titleInputRef = viewChild<ElementRef<HTMLInputElement>>('titleInput');
  private readonly dialogElRef = viewChild<ElementRef<HTMLElement>>('dialogEl');

  constructor() {
    effect(() => {
      const current = this.task();
      const preds = this.initialPredecessorIds();
      const catColor = this.categoryColor();
      const sig = JSON.stringify({ task: current, preds });

      if (this.loadedTaskId !== current.id) {
        this.loadFromInputs(current, preds, catColor);
        return;
      }

      if (sig !== this.loadedSignature) {
        if (!untracked(() => this.dirty())) {
          this.loadFromInputs(current, preds, catColor);
        } else {
          this.syncUntouchedFromExternal(current, preds, catColor);
          this.externalUpdateAvailable.set(true);
        }
        return;
      }

      if (!untracked(() => this.hasCustomColor())) {
        this.color.set(catColor || '#2563EB');
      }
    });

    afterNextRender(() => {
      const titleEl = this.titleInputRef()?.nativeElement;
      if (titleEl && !titleEl.disabled) {
        titleEl.focus();
      } else {
        const firstFocusable = this.dialogElRef()?.nativeElement.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        firstFocusable?.focus();
      }
    });
  }

  applyExternalUpdate(): void {
    this.loadFromInputs(this.task(), this.initialPredecessorIds(), this.categoryColor());
  }

  private loadFromInputs(
    current: ProjectTask,
    preds: readonly string[],
    catColor: string | undefined
  ): void {
    const baseClone = structuredClone(current);
    this.loadedBaseTaskSignal.set(baseClone);
    this.loadedTaskId = current.id;
    this.loadedSignature = JSON.stringify({ task: current, preds });

    const customColor = typeof current.color === 'string' && current.color.trim().length > 0;
    this.hasCustomColor.set(customColor);
    this.title.set(current.title ?? '');
    this.start.set(current.start ?? '');
    this.end.set(current.end ?? '');
    this.status.set(current.status ?? 'not-started');
    this.progressPercent.set(
      typeof current.progress === 'number' ? Math.round(current.progress * 100) : 0
    );
    this.assignee.set(typeof current['assignee'] === 'string' ? String(current['assignee']) : '');
    this.priority.set(typeof current['priority'] === 'string' ? String(current['priority']) : '');
    this.wbs.set(typeof current['wbs'] === 'string' ? String(current['wbs']) : '');
    this.estimatedCost.set(
      typeof current['estimatedCost'] === 'number' ? String(current['estimatedCost']) : ''
    );
    this.color.set(customColor ? current.color! : (catColor || '#2563EB'));
    this.locked.set(Boolean(current.locked));
    this.selectedPredecessors.set([...preds]);
    this.localError.set(null);

    this.progressTouched.set(false);
    this.titleTouched = false;
    this.startTouched = false;
    this.endTouched = false;
    this.colorTouched = false;
    this.predecessorsTouched = false;
    this.statusTouched = false;
    this.assigneeTouched = false;
    this.priorityTouched = false;
    this.wbsTouched = false;
    this.estimatedCostTouched = false;
    this.lockedTouched = false;
    this.externalUpdateAvailable.set(false);
    const wasDirty = untracked(() => this.dirty());
    this.dirty.set(false);
    if (wasDirty) {
      this.dirtyChange.emit(false);
    }
  }

  private syncUntouchedFromExternal(
    current: ProjectTask,
    preds: readonly string[],
    catColor: string | undefined
  ): void {
    this.loadedBaseTaskSignal.set(structuredClone(current));
    this.loadedSignature = JSON.stringify({ task: current, preds });

    if (!this.titleTouched) {
      this.title.set(current.title ?? '');
    }
    if (!this.startTouched) {
      this.start.set(current.start ?? '');
    }
    if (!this.endTouched) {
      this.end.set(current.end ?? '');
    }
    if (!this.statusTouched) {
      this.status.set(current.status ?? 'not-started');
    }
    if (!untracked(() => this.progressTouched())) {
      this.progressPercent.set(
        typeof current.progress === 'number' ? Math.round(current.progress * 100) : 0
      );
    }
    if (!this.assigneeTouched) {
      this.assignee.set(typeof current['assignee'] === 'string' ? String(current['assignee']) : '');
    }
    if (!this.priorityTouched) {
      this.priority.set(typeof current['priority'] === 'string' ? String(current['priority']) : '');
    }
    if (!this.wbsTouched) {
      this.wbs.set(typeof current['wbs'] === 'string' ? String(current['wbs']) : '');
    }
    if (!this.estimatedCostTouched) {
      this.estimatedCost.set(
        typeof current['estimatedCost'] === 'number' ? String(current['estimatedCost']) : ''
      );
    }
    if (!this.colorTouched) {
      const customColor = typeof current.color === 'string' && current.color.trim().length > 0;
      this.hasCustomColor.set(customColor);
      this.color.set(customColor ? current.color! : (catColor || '#2563EB'));
    }
    if (!this.lockedTouched) {
      this.locked.set(Boolean(current.locked));
    }
    if (!this.predecessorsTouched) {
      this.selectedPredecessors.set([...preds]);
    }
  }

  private markDirty(): void {
    if (!this.dirty()) {
      this.dirty.set(true);
      this.dirtyChange.emit(true);
    }
  }

  ngOnDestroy(): void {
    this.resizeAbort?.abort();
    this.resizeAbort = null;
  }

  startDrawerResize(event: PointerEvent): void {
    event.preventDefault();
    this.resizeAbort?.abort();
    const controller = new AbortController();
    this.resizeAbort = controller;
    const startX = event.clientX;
    const startWidth = this.drawerWidth();
    const onMove = (moveEv: PointerEvent) => {
      const maxW = typeof window !== 'undefined' ? Math.min(760, Math.floor(window.innerWidth * 0.94)) : 760;
      const next = Math.max(360, Math.min(maxW, startWidth + (startX - moveEv.clientX)));
      this.drawerWidth.set(next);
    };
    const onUp = () => {
      controller.abort();
      if (this.resizeAbort === controller) {
        this.resizeAbort = null;
      }
    };
    window.addEventListener('pointermove', onMove, { signal: controller.signal });
    window.addEventListener('pointerup', onUp, { signal: controller.signal });
    window.addEventListener('pointercancel', onUp, { signal: controller.signal });
  }

  onTitleInput(value: string): void {
    this.title.set(value);
    this.titleTouched = true;
    this.markDirty();
    if (this.localError() && value.trim().length > 0) {
      this.localError.set(null);
    }
  }

  onStartInput(value: string): void {
    this.start.set(value);
    this.startTouched = true;
    this.markDirty();
  }

  onEndInput(value: string): void {
    this.end.set(value);
    this.endTouched = true;
    this.markDirty();
  }

  onStatusChange(value: string): void {
    this.status.set(value);
    this.statusTouched = true;
    this.markDirty();
  }

  onProgressInput(value: number): void {
    this.progressPercent.set(value);
    this.progressTouched.set(true);
    this.markDirty();
  }

  onAssigneeInput(value: string): void {
    this.assignee.set(value);
    this.assigneeTouched = true;
    this.markDirty();
  }

  onPriorityChange(value: string): void {
    this.priority.set(value);
    this.priorityTouched = true;
    this.markDirty();
  }

  onWbsInput(value: string): void {
    this.wbs.set(value);
    this.wbsTouched = true;
    this.markDirty();
  }

  onCostInput(value: string): void {
    this.estimatedCost.set(value);
    this.estimatedCostTouched = true;
    this.markDirty();
  }

  onColorChange(value: string): void {
    this.color.set(value);
    this.hasCustomColor.set(true);
    this.colorTouched = true;
    this.markDirty();
  }

  resetColor(): void {
    this.hasCustomColor.set(false);
    this.color.set(this.categoryColor() || '#2563EB');
    this.colorTouched = true;
    this.markDirty();
  }

  onLockedChange(checked: boolean): void {
    this.locked.set(checked);
    this.lockedTouched = true;
    this.markDirty();
  }

  isPredecessorSelected(taskId: string): boolean {
    return this.selectedPredecessors().includes(taskId);
  }

  togglePredecessor(taskId: string, checked: boolean): void {
    if (this.readOnly()) return;
    const current = new Set(this.selectedPredecessors());
    if (checked) {
      current.add(taskId);
    } else {
      current.delete(taskId);
    }
    this.selectedPredecessors.set(Array.from(current));
    this.predecessorsTouched = true;
    this.markDirty();
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.onCancel();
    }
  }

  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.onCancel();
      return;
    }

    if (event.key !== 'Tab') return;
    const dialogEl = this.dialogElRef()?.nativeElement;
    if (!dialogEl) return;

    const focusables = Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (event.shiftKey) {
      if (!active || active === first || !dialogEl.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialogEl.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  onCancel(): void {
    this.cancelled.emit();
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    if (this.readOnly() || this.externalDeleted()) return;

    const isCreate = this.mode() === 'create';
    const base = this.task();
    const effectiveTitle =
      isCreate || this.titleTouched ? this.title().trim() : (base.title ?? '').trim();
    if (!effectiveTitle) {
      this.localError.set(this.labels().titleRequiredError);
      this.titleInputRef()?.nativeElement?.focus();
      return;
    }

    this.localError.set(null);
    const updated: ProjectTask = structuredClone(base);

    if (isCreate || this.titleTouched) {
      updated.title = effectiveTitle;
    }

    if (isCreate || this.startTouched) {
      updated.start = this.start();
    }

    if (isCreate || this.endTouched) {
      updated.end = this.end();
    }

    if (isCreate || this.colorTouched) {
      if (this.hasCustomColor()) {
        updated.color = this.color();
      } else {
        delete updated.color;
      }
    }

    if (this.canEditLocks() && this.lockedTouched) {
      updated.locked = this.locked();
    }

    if (this.statusTouched) {
      updated.status = this.status();
    }

    if (this.progressTouched()) {
      updated.progress = this.progressPercent() / 100;
    }

    if (this.assigneeTouched) {
      const nextAssignee = this.assignee().trim();
      if (nextAssignee) updated['assignee'] = nextAssignee;
      else delete updated['assignee'];
    }

    if (this.priorityTouched) {
      const nextPrio = this.priority().trim();
      if (nextPrio) updated['priority'] = nextPrio;
      else delete updated['priority'];
    }

    if (this.wbsTouched) {
      const nextWbs = this.wbs().trim();
      if (nextWbs) updated['wbs'] = nextWbs;
      else delete updated['wbs'];
    }

    if (this.estimatedCostTouched) {
      const rawCost = this.estimatedCost().trim();
      const parsedCost = Number(rawCost);
      if (rawCost && Number.isFinite(parsedCost)) updated['estimatedCost'] = parsedCost;
      else delete updated['estimatedCost'];
    }

    this.saved.emit({
      mode: this.mode(),
      task: updated,
      predecessorIds:
        isCreate || this.predecessorsTouched
          ? [...this.selectedPredecessors()]
          : [...this.initialPredecessorIds()]
    });
  }
}
