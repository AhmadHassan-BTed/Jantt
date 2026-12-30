import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  ElementRef,
  OnDestroy,
  ViewEncapsulation,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import { getTheme, type JanttData } from '@jantt/core';
import { toJantt } from '../adapter/project-adapter';
import {
  resolveJanttLabels,
  type JanttLocale,
  type NgxJanttLabels
} from '../i18n/messages';
import { injectJanttLocale, injectJanttStrings } from '../i18n/providers';
import {
  injectJanttThemeConfig,
  isTokenThemePreset,
  resolveForcedThemeMode,
  type JanttDensity,
  type JanttThemeMode
} from '../theme/theme';
import { inspectPlanSupport } from '../rules/schedule-rules';
import { JanttChartBridge } from './jantt-chart-bridge';
import {
  NgxJanttDialogComponent,
  type TaskDialogSaveEvent
} from '../dialog/ngx-jantt-dialog.component';
import {
  createNextTaskId,
  processChartCommit,
  processDialogSave
} from '../integration/change-pipeline';
import type {
  JanttFailureEvent,
  PlanRule,
  ProjectPlan,
  ProjectTask,
  RendererBridgeOptions
} from '../contracts/project-plan';

interface ActiveDialogState {
  mode: 'create' | 'edit';
  task: ProjectTask;
  predecessorIds: string[];
  externalDeleted?: boolean;
}

@Component({
  selector: 'ngx-jantt',
  standalone: true,
  imports: [NgxJanttDialogComponent],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: '../styles/ngx-jantt.css',
  template: `
    <div class="ngx-jantt-shell" data-testid="ngx-jantt-root">
      <div class="ngx-jantt-header" data-testid="ngx-jantt-header">
        <div class="ngx-jantt-header-info">
          <h2 class="ngx-jantt-title" data-testid="ngx-jantt-title">
            {{ plan().meta.title || plan().id }}
          </h2>
          @if (plan().meta.end) {
            <span class="ngx-jantt-meta-badge" data-testid="ngx-jantt-meta-end">
              {{ resolvedLabels().projectEnd }}: {{ projectEnd() }}
            </span>
          }
          <span class="ngx-jantt-meta-badge" data-testid="ngx-jantt-task-count">
            {{ plan().tasks.length }} {{ plan().tasks.length === 1 ? resolvedLabels().tasksCountOne : resolvedLabels().tasksCount }}
          </span>
          @if (effectiveReadOnly()) {
            <span
              class="ngx-jantt-status-badge ngx-jantt-status-readonly"
              data-testid="ngx-jantt-readonly-badge"
            >
              {{ resolvedLabels().readOnly }}
            </span>
          }
          @if (saving()) {
            <span
              class="ngx-jantt-status-badge ngx-jantt-status-saving"
              data-testid="ngx-jantt-saving-badge"
            >
              {{ resolvedLabels().saving }}
            </span>
          }
        </div>

        <div class="ngx-jantt-header-actions">
          @if (useBuiltInDialog()) {
            <button
              type="button"
              class="ngx-jantt-btn ngx-jantt-btn-primary"
              data-testid="ngx-jantt-add-task"
              [disabled]="effectiveReadOnly()"
              (click)="openCreateDialog()"
            >
              {{ resolvedLabels().addTask }}
            </button>
          }
        </div>
      </div>

      @if (!supportStatus().supported) {
        <div
          class="ngx-jantt-banner ngx-jantt-banner-warning"
          role="status"
          data-testid="ngx-jantt-unsupported-banner"
        >
          <div>
            <strong>{{ resolvedLabels().autoReadOnlyPrefix }}</strong>
            {{ supportStatus().readOnlyReasons.join(' ') }}
          </div>
        </div>
      }

      @if (errorBanner()) {
        <div
          class="ngx-jantt-banner ngx-jantt-banner-error"
          role="alert"
          data-testid="ngx-jantt-error-banner"
        >
          <span>{{ errorBanner() }}</span>
          <button
            type="button"
            class="ngx-jantt-banner-dismiss"
            [attr.aria-label]="resolvedLabels().dismissError"
            (click)="errorBanner.set(null)"
          >
            ✕
          </button>
        </div>
      }

      <div
        class="ngx-jantt-canvas-wrap"
        [class.is-saving]="saving()"
        [class.ngx-jantt-locks-fixed]="!canEditLocks()"
        [attr.aria-busy]="saving()"
      >
        <div #chartHost class="ngx-jantt-canvas" data-testid="ngx-jantt-canvas"></div>
      </div>

      @if (activeDialog(); as dlg) {
        <ngx-jantt-dialog
          [mode]="dlg.mode"
          [task]="dlg.task"
          [availablePredecessors]="availablePredecessors(dlg.task.id)"
          [initialPredecessorIds]="dlg.predecessorIds"
          [readOnly]="effectiveReadOnly()"
          [canEditLocks]="canEditLocks()"
          [errorMessage]="dialogError()"
          [categoryColor]="plan().categories?.[dlg.task.category ?? '']?.color"
          [categoryLabel]="plan().categories?.[dlg.task.category ?? '']?.label"
          [externalDeleted]="!!dlg.externalDeleted"
          [labels]="resolvedLabels()"
          (dirtyChange)="dialogDirty = $event"
          (saved)="handleDialogSave($event)"
          (cancelled)="closeDialog()"
        />
      }
    </div>
  `
})
export class NgxJanttComponent implements OnDestroy {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly saving = input<boolean>(false);
  readonly useBuiltInDialog = input<boolean>(true);
  readonly canEditLocks = input<boolean>(false);
  readonly theme = input<string | undefined>(undefined);
  readonly density = input<JanttDensity | undefined>(undefined);
  readonly brandColor = input<string | undefined>(undefined);
  readonly themeTokens = input<Readonly<Record<string, string>> | undefined>(undefined);
  readonly rule = input<PlanRule | undefined>(undefined);
  readonly autoCascade = input<boolean>(true);
  readonly locale = input<JanttLocale | undefined>(undefined);
  readonly labels = input<Partial<NgxJanttLabels> | undefined>(undefined);
  /** Tasks the chart leaves out, e.g. for a host-side filter. They stay in the plan and in every change. */
  readonly hiddenTaskIds = input<readonly string[]>([]);
  readonly dimmedTaskIds = input<readonly string[]>([]);

  readonly planChange = output<ProjectPlan>();
  readonly taskSelected = output<ProjectTask>();
  readonly failed = output<JanttFailureEvent>();

  private readonly doc = inject(DOCUMENT);
  private readonly injectedLocale = injectJanttLocale();
  private readonly injectedStrings = injectJanttStrings();
  private readonly injectedThemeConfig = injectJanttThemeConfig();

  private readonly documentThemeMode = signal<JanttThemeMode>(this.readDocumentThemeMode());

  protected readonly effectiveLocale = computed<JanttLocale>(
    () => this.locale() ?? this.injectedLocale()
  );
  protected readonly effectiveTheme = computed<string>(
    () => this.theme() ?? this.injectedThemeConfig().preset ?? 'auto'
  );
  protected readonly effectiveDensity = computed<JanttDensity | undefined>(
    () => this.density() ?? this.injectedThemeConfig().density
  );
  protected readonly effectiveBrandColor = computed<string | undefined>(
    () => (this.brandColor() ?? this.injectedThemeConfig().brandColor)?.trim() || undefined
  );
  protected readonly effectiveThemeTokens = computed<Readonly<Record<string, string>>>(() => ({
    ...(this.injectedThemeConfig().tokens ?? {}),
    ...(this.themeTokens() ?? {})
  }));
  protected readonly effectiveThemeMode = computed<JanttThemeMode>(() => {
    const activeTheme = this.effectiveTheme();
    if (isTokenThemePreset(activeTheme)) {
      const forced = resolveForcedThemeMode(activeTheme, this.injectedThemeConfig().mode);
      return forced ?? this.documentThemeMode();
    }
    return getTheme(activeTheme)?.mode === 'dark' ? 'dark' : 'light';
  });

  protected readonly resolvedLabels = computed(() => {
    const inputLabels = this.labels();
    const diLabels = this.injectedStrings;
    const merged: Partial<NgxJanttLabels> | undefined =
      diLabels || inputLabels ? { ...(diLabels ?? {}), ...(inputLabels ?? {}) } : undefined;
    return resolveJanttLabels(this.effectiveLocale(), merged);
  });
  protected readonly supportStatus = computed(() =>
    inspectPlanSupport(this.plan(), this.effectiveLocale())
  );
  protected readonly effectiveReadOnly = computed(
    () => this.readOnly() || this.saving() || !this.supportStatus().supported
  );

  protected readonly projectEnd = computed(() => {
    const end = this.plan().meta.end ?? '';
    const date = new Date(`${end}T00:00:00Z`);
    return Number.isNaN(date.getTime())
      ? end
      : date.toLocaleDateString(this.effectiveLocale(), { dateStyle: 'medium', timeZone: 'UTC' });
  });

  protected readonly errorBanner = signal<string | null>(null);
  protected readonly dialogError = signal<string | null>(null);
  protected readonly activeDialog = signal<ActiveDialogState | null>(null);
  protected dialogDirty = false;

  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly autoCascadeDisabledByDrift = signal(false);
  private readonly effectiveAutoCascade = computed(
    () => this.autoCascade() && !this.autoCascadeDisabledByDrift()
  );

  private readonly bridgeOptions = computed<RendererBridgeOptions>(() => ({
    readOnly: this.effectiveReadOnly(),
    autoCascade: this.effectiveAutoCascade(),
    canEditLocks: this.canEditLocks(),
    theme: this.effectiveTheme(),
    locale: this.effectiveLocale(),
    hiddenTaskIds: this.hiddenTaskIds(),
    dimmedTaskIds: this.dimmedTaskIds()
  }));

  private readonly chartHostRef = viewChild<ElementRef<HTMLElement>>('chartHost');
  private bridge: JanttChartBridge | null = null;
  private themeObserver: MutationObserver | null = null;
  private appliedThemeVarKeys: string[] = [];
  private appliedTokenKeys: string[] = [];
  private isBrowserReady = false;
  private lastPlanId: string | null = null;
  private lastPlanRef: ProjectPlan | null = null;
  private pendingCommitPlan: ProjectPlan | null = null;
  private pendingCommitBase: ProjectPlan | null = null;
  private focusReturnTarget: HTMLElement | null = null;
  private focusReturnTaskId: string | null = null;

  constructor() {
    afterNextRender(() => {
      this.isBrowserReady = true;
      this.startDocumentThemeObserver();
      this.applyHostThemeVars(
        this.effectiveTheme(),
        this.effectiveDensity(),
        this.effectiveBrandColor(),
        this.effectiveThemeTokens()
      );
      this.mountChart();
    });

    effect(() => {
      const currentPlan = this.plan();
      const options = this.bridgeOptions();
      const isSaving = this.saving();
      const activeTheme = this.effectiveTheme();
      const activeDensity = this.effectiveDensity();
      const activeBrand = this.effectiveBrandColor();
      const activeTokens = this.effectiveThemeTokens();

      this.effectiveThemeMode(); // re-run on a light/dark switch so the bridge re-reads the host's tokens
      this.applyHostThemeVars(activeTheme, activeDensity, activeBrand, activeTokens);

      if (this.lastPlanId !== null && this.lastPlanId !== currentPlan.id) {
        this.activeDialog.set(null);
        this.dialogDirty = false;
        this.dialogError.set(null);
        this.errorBanner.set(null);
        this.autoCascadeDisabledByDrift.set(false);
        this.pendingCommitPlan = null;
        this.pendingCommitBase = null;
        this.focusReturnTarget = null;
        this.focusReturnTaskId = null;
      } else if (this.lastPlanRef !== null && this.lastPlanRef !== currentPlan) {
        untracked(() => this.reconcileOpenDialogWithPlan(currentPlan));
      }

      let chartPlan = currentPlan;
      if (this.pendingCommitPlan !== null) {
        if (currentPlan !== this.pendingCommitBase) {
          this.pendingCommitPlan = null;
          this.pendingCommitBase = null;
        } else if (isSaving) {
          chartPlan = this.pendingCommitPlan;
        } else {
          this.pendingCommitPlan = null;
          this.pendingCommitBase = null;
        }
      }

      this.lastPlanId = currentPlan.id;
      this.lastPlanRef = currentPlan;

      if (this.isBrowserReady && this.bridge) {
        this.bridge.update(toJantt(chartPlan), options);
      }
    });
  }

  ngOnDestroy(): void {
    this.themeObserver?.disconnect();
    this.themeObserver = null;
    this.bridge?.destroy();
    this.bridge = null;
  }

  /** Programmatically selects a task and opens the built-in detail dialog when enabled. */
  openTask(taskId: string): void {
    this.handleTaskSelected(taskId);
  }

  protected availablePredecessors(excludeTaskId: string): ProjectTask[] {
    return this.plan().tasks.filter((t) => t.id !== excludeTaskId);
  }

  protected openCreateDialog(): void {
    if (this.effectiveReadOnly() || !this.useBuiltInDialog()) {
      return;
    }
    this.captureFocusOrigin(null);
    const current = this.plan();
    const defaultStart =
      current.tasks[0]?.start || current.meta.start || '2027-01-10';
    const defaultEnd = defaultStart;
    const newTask: ProjectTask = {
      id: createNextTaskId(current.tasks),
      title: '',
      start: defaultStart,
      end: defaultEnd,
      category: Object.keys(current.categories ?? {})[0] || undefined
    };
    this.dialogDirty = false;
    this.dialogError.set(null);
    this.activeDialog.set({
      mode: 'create',
      task: newTask,
      predecessorIds: [],
      externalDeleted: false
    });
  }

  protected closeDialog(): void {
    this.activeDialog.set(null);
    this.dialogDirty = false;
    this.dialogError.set(null);
    this.restoreFocusOrigin();
  }

  protected handleDialogSave(event: TaskDialogSaveEvent): void {
    if (this.effectiveReadOnly()) {
      this.emitFailure({
        code: 'UNSUPPORTED_FEATURE',
        message: this.resolvedLabels().readOnlyWriteBlocked
      });
      return;
    }

    const confirmed = this.plan();
    const effectiveEvent: TaskDialogSaveEvent =
      event.mode === 'create' && confirmed.tasks.some((t) => t.id === event.task.id)
        ? {
            ...event,
            task: { ...event.task, id: createNextTaskId(confirmed.tasks) }
          }
        : event;
    const outcome = processDialogSave(effectiveEvent, confirmed, this.rule(), {
      allowLockChanges: this.canEditLocks(),
      locale: this.effectiveLocale()
    });
    if (!outcome.ok) {
      const failure = outcome.failure ?? {
        code: 'DEPENDENCY_VIOLATED',
        message: this.resolvedLabels().chartChangeRejected
      };
      this.dialogError.set(failure.message);
      this.emitFailure(failure);
      this.resyncConfirmedChart();
      return;
    }

    this.errorBanner.set(null);
    this.dialogError.set(null);
    this.dialogDirty = false;
    this.activeDialog.set(null);

    if (outcome.changed && outcome.plan) {
      this.planChange.emit(outcome.plan);
    }
    this.restoreFocusOrigin();
  }

  private readDocumentThemeMode(): JanttThemeMode {
    const attr = this.doc?.documentElement?.getAttribute('data-theme')?.toLowerCase();
    return attr === 'dark' ? 'dark' : 'light';
  }

  private startDocumentThemeObserver(): void {
    if (typeof MutationObserver === 'undefined' || !this.doc?.documentElement) return;
    this.documentThemeMode.set(this.readDocumentThemeMode());
    this.themeObserver?.disconnect();
    this.themeObserver = new MutationObserver(() => {
      const nextMode = this.readDocumentThemeMode();
      if (this.documentThemeMode() !== nextMode) {
        this.documentThemeMode.set(nextMode);
      }
    });
    this.themeObserver.observe(this.doc.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  private applyHostThemeVars(
    themeId: string,
    density?: JanttDensity,
    brandColor?: string,
    customTokens?: Readonly<Record<string, string>>
  ): void {
    const el = this.hostRef.nativeElement;
    if (!el?.style) return;

    // 1. Clean up any previously applied legacy @jantt/core inline vars
    for (const key of this.appliedThemeVarKeys) {
      el.style.removeProperty(key);
    }
    this.appliedThemeVarKeys = [];

    // 2. Clean up any previously applied custom token overrides
    for (const key of this.appliedTokenKeys) {
      el.style.removeProperty(key);
    }
    this.appliedTokenKeys = [];

    const normalizedTheme = themeId || 'auto';
    if (isTokenThemePreset(normalizedTheme)) {
      const forcedMode = resolveForcedThemeMode(normalizedTheme, this.injectedThemeConfig().mode);
      const effectiveMode = forcedMode ?? this.documentThemeMode();
      el.dataset['ngxJanttTokens'] = 'true';
      el.dataset['ngxJanttTheme'] = normalizedTheme;
      el.dataset['ngxJanttMode'] = effectiveMode;
      if (forcedMode) {
        el.setAttribute('data-theme', forcedMode);
      } else {
        el.removeAttribute('data-theme');
      }
    } else {
      delete el.dataset['ngxJanttTokens'];
      el.removeAttribute('data-theme');
      const themeDef = getTheme(normalizedTheme);
      if (themeDef) {
        for (const [key, value] of Object.entries(themeDef.vars)) {
          el.style.setProperty(key, value);
          this.appliedThemeVarKeys.push(key);
        }
        el.dataset['ngxJanttTheme'] = themeDef.id;
        el.dataset['ngxJanttMode'] = themeDef.mode;
      }
    }

    // 3. Density attribute: set only when explicitly provided, otherwise inherit from ancestor/html
    if (density) {
      el.setAttribute('data-density', density);
    } else {
      el.removeAttribute('data-density');
    }

    // 4. Optional single-token brand ramp
    if (brandColor) {
      el.style.setProperty('--ds-brand', brandColor);
      el.dataset['ngxJanttBrand'] = 'true';
    } else {
      el.style.removeProperty('--ds-brand');
      delete el.dataset['ngxJanttBrand'];
    }

    // 5. Optional custom CSS token overrides (applied last so they win over presets)
    if (customTokens) {
      for (const [key, value] of Object.entries(customTokens)) {
        if (value !== undefined && value !== null && value !== '') {
          el.style.setProperty(key, value);
          this.appliedTokenKeys.push(key);
        }
      }
    }
  }

  private reconcileOpenDialogWithPlan(nextPlan: ProjectPlan): void {
    const open = this.activeDialog();
    if (!open || open.mode !== 'edit') return;
    const latestTask = nextPlan.tasks.find((t) => t.id === open.task.id);
    if (!latestTask) {
      if (!this.dialogDirty) {
        this.activeDialog.set(null);
        this.dialogDirty = false;
        this.dialogError.set(null);
      } else if (!open.externalDeleted) {
        this.activeDialog.set({
          ...open,
          externalDeleted: true
        });
      }
      return;
    }
    const latestPreds = nextPlan.links
      .filter((l) => l.target === latestTask.id)
      .map((l) => l.source);
    const prevSig = JSON.stringify({ task: open.task, preds: open.predecessorIds });
    const nextSig = JSON.stringify({ task: latestTask, preds: latestPreds });
    if (prevSig === nextSig && !open.externalDeleted) {
      return;
    }
    this.activeDialog.set({
      mode: 'edit',
      task: structuredClone(latestTask),
      predecessorIds: latestPreds,
      externalDeleted: false
    });
  }

  private captureFocusOrigin(taskId: string | null): void {
    this.focusReturnTaskId = taskId;
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      this.focusReturnTarget = document.activeElement;
    } else {
      this.focusReturnTarget = null;
    }
  }

  private restoreFocusOrigin(): void {
    const target = this.focusReturnTarget;
    const taskId = this.focusReturnTaskId;
    this.focusReturnTarget = null;
    this.focusReturnTaskId = null;

    queueMicrotask(() => {
      if (target && target.isConnected) {
        target.focus();
        return;
      }
      if (taskId) {
        const host = this.chartHostRef()?.nativeElement;
        const bar = host?.querySelector<HTMLElement>(
          `.jantt-task-bar[data-task-id="${CSS.escape(taskId)}"]`
        );
        bar?.focus();
      }
    });
  }

  private mountChart(): void {
    const hostEl = this.chartHostRef()?.nativeElement;
    if (!hostEl) return;

    this.bridge?.destroy();
    this.bridge = new JanttChartBridge(
      hostEl,
      {
        onCommit: (draft) => this.handleChartCommit(draft as JanttData),
        onTaskSelected: (taskId) => this.handleTaskSelected(taskId),
        onTaskAddRequested: () => this.openCreateDialog(),
        onError: (err) => {
          this.emitFailure({
            code: 'RENDERER_ERROR',
            message: err.message
          });
        }
      },
      this.bridgeOptions()
    );

    this.bridge.mount(toJantt(this.plan()));
  }

  private handleTaskSelected(taskId: string): void {
    const current = this.plan();
    const task = current.tasks.find((t) => t.id === taskId);
    if (!task) return;

    this.taskSelected.emit(structuredClone(task));

    if (!this.useBuiltInDialog()) {
      return;
    }

    this.captureFocusOrigin(task.id);
    const predIds = current.links
      .filter((l) => l.target === task.id)
      .map((l) => l.source);

    this.dialogDirty = false;
    this.dialogError.set(null);
    this.activeDialog.set({
      mode: 'edit',
      task: structuredClone(task),
      predecessorIds: predIds,
      externalDeleted: false
    });
  }

  private handleChartCommit(draft: JanttData): void {
    if (this.effectiveReadOnly()) {
      this.resyncConfirmedChart();
      return;
    }

    const confirmed = this.plan();
    const outcome = processChartCommit(draft, confirmed, this.rule(), {
      allowLockChanges: this.canEditLocks(),
      locale: this.effectiveLocale()
    });

    if (outcome.previewDrifted) {
      this.autoCascadeDisabledByDrift.set(true);
    }

    if (!outcome.ok) {
      const failure = outcome.failure ?? {
        code: 'DEPENDENCY_VIOLATED',
        message: this.resolvedLabels().chartChangeRejected
      };
      this.emitFailure(failure);
      this.resyncConfirmedChart();
      return;
    }

    this.errorBanner.set(null);
    if (outcome.changed && outcome.plan) {
      // Keep the validated draft visible during async saves so the bar does not snap back.
      // If the host ignores the draft (without entering saving mode), restore on the next microtask.
      const pendingPlan = outcome.plan;
      this.pendingCommitPlan = pendingPlan;
      this.pendingCommitBase = confirmed;
      this.planChange.emit(pendingPlan);
      queueMicrotask(() => {
        if (this.pendingCommitPlan === pendingPlan && this.plan() === confirmed && !this.saving()) {
          this.pendingCommitPlan = null;
          this.pendingCommitBase = null;
          this.resyncConfirmedChart();
        }
      });
    } else {
      this.resyncConfirmedChart();
    }
  }

  private emitFailure(failure: JanttFailureEvent): void {
    this.errorBanner.set(failure.message);
    this.failed.emit(failure);
  }

  private resyncConfirmedChart(): void {
    if (!this.bridge) return;
    this.bridge.update(toJantt(this.plan()), this.bridgeOptions());
  }
}
