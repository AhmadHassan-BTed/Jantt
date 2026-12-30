import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild
} from '@angular/core';
import {
  calculateCriticalPath,
  decompressPlanFromUrlPayload,
  getAllThemes,
  getTheme
} from '@jantt/core';
import {
  NgxJanttComponent,
  fromJantt,
  inspectPlanSupport,
  isTokenThemePreset,
  resolveForcedThemeMode,
  toJantt,
  type JanttDensity,
  type JanttFailureEvent,
  type ProjectPlan,
  type ProjectTask
} from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { LANGUAGE_CHOICES } from '../i18n/locale';
import { IsoDatePipe } from '../i18n/iso-date.pipe';
import { TranslatePipe } from '../i18n/t.pipe';
import { AutofocusDirective } from '../workspace/autofocus.directive';
import {
  LocalTestPlanStore,
  type SimulatedFaultMode
} from '../persistence/local-plan-store';
import { PlanStateController, type PlanStateSnapshot } from '../state/plan-state';
import { AnalyticsViewComponent } from '../workspace/analytics-view.component';
import {
  WORKFLOW_STATUS_DEFS,
  type TaskWorkflowStatus
} from '../workspace/board-statuses';
import { CanvasViewComponent } from '../workspace/canvas-view.component';
import {
  CommandPaletteComponent,
  type PaletteCommand
} from '../workspace/command-palette.component';
import type { ExportFormat } from '../workspace/interop.service';
import { JsonEditorPaneComponent } from '../workspace/json-editor-pane.component';
import { KanbanViewComponent } from '../workspace/kanban-view.component';
import { NotesViewComponent } from '../workspace/notes-view.component';
import { ShareModalComponent } from '../workspace/share-modal.component';
import { ShortcutsModalComponent } from '../workspace/shortcuts-modal.component';
import { TasksViewComponent } from '../workspace/tasks-view.component';
import { WorkspaceFilterService } from '../workspace/workspace-filter.service';

const MONTAGE_PLAN_ID = 'linie-04';
const PROJEKTPLAN_ID = 'projektplan-jantt-angular';
const UNSUPPORTED_PLAN_ID = 'plan-mit-sonderregeln';
const ROADMAP_PLAN_ID = 'enterprise-roadmap';
const ANDEN_SEILBAHN_PLAN_ID = 'anden-seilbahn';

export type WorkspaceView = 'gantt' | 'canvas' | 'kanban' | 'tasks' | 'analytics' | 'notes';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    NgxJanttComponent,
    CanvasViewComponent,
    KanbanViewComponent,
    TasksViewComponent,
    AnalyticsViewComponent,
    NotesViewComponent,
    JsonEditorPaneComponent,
    CommandPaletteComponent,
    ShareModalComponent,
    ShortcutsModalComponent,
    AutofocusDirective,
    IsoDatePipe,
    TranslatePipe
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: '../app.html'
})
export class App implements OnInit, OnDestroy {
  readonly montagePlanId = MONTAGE_PLAN_ID;
  readonly projektplanId = PROJEKTPLAN_ID;
  readonly roadmapPlanId = ROADMAP_PLAN_ID;
  readonly andenSeilbahnPlanId = ANDEN_SEILBAHN_PLAN_ID;
  readonly unsupportedPlanId = UNSUPPORTED_PLAN_ID;
  readonly workflowStatuses = WORKFLOW_STATUS_DEFS;
  readonly languageChoices = LANGUAGE_CHOICES;
  readonly priorityFilters = [
    { id: 'urgent', labelKey: 'priority.urgentTitle' },
    { id: 'high', labelKey: 'priority.highTitle' },
    { id: 'medium', labelKey: 'priority.mediumTitle' },
    { id: 'low', labelKey: 'priority.lowTitle' }
  ] as const;

  readonly themes = getAllThemes();
  readonly darkThemes = this.themes.filter((t) => t.mode === 'dark');
  readonly lightThemes = this.themes.filter((t) => t.mode === 'light');

  readonly i18n = inject(I18nService);
  readonly filterService = inject(WorkspaceFilterService);

  readonly activeView = signal<WorkspaceView>('gantt');
  readonly activeTheme = signal<string>('light');
  readonly activeDensity = signal<JanttDensity>('compact');
  readonly activeBrand = signal<string>('');
  readonly showJsonPane = signal<boolean>(false);
  readonly jsonPaneWidth = signal<number>(390);
  readonly isResizingSplitter = signal<boolean>(false);

  readonly showFiltersPopover = signal<boolean>(false);
  readonly showExclusionsPopover = signal<boolean>(false);
  readonly showCommandPalette = signal<boolean>(false);
  readonly showShareModal = signal<boolean>(false);
  readonly showShortcutsModal = signal<boolean>(false);
  readonly quickCreateStatus = signal<TaskWorkflowStatus | null>(null);
  readonly quickTaskTitle = signal<string>('');
  readonly quickTaskStart = signal<string>('2027-01-10');
  readonly quickTaskEnd = signal<string>('2027-01-12');
  readonly quickTaskPriority = signal<string>('medium');
  readonly quickTaskAssignee = signal<string>('');

  readonly selectedPlanId = signal<string>(MONTAGE_PLAN_ID);
  readonly manualReadOnly = signal<boolean>(false);
  readonly faultMode = signal<SimulatedFaultMode>('normal');
  readonly lastFailure = signal<JanttFailureEvent | null>(null);
  readonly lastSelectedTask = signal<ProjectTask | null>(null);
  /** `sticky` keeps the notice on screen until the next action. */
  readonly interopNotice = signal<{ text: string; sticky?: boolean } | null>(null);

  private readonly janttComp = viewChild<NgxJanttComponent>('janttComp');

  private readonly undoStack = signal<ProjectPlan[]>([]);
  private readonly redoStack = signal<ProjectPlan[]>([]);
  readonly canUndo = computed(() => this.undoStack().length > 0 && !this.effectiveReadOnly());
  readonly canRedo = computed(() => this.redoStack().length > 0 && !this.effectiveReadOnly());

  private seedCache: Record<string, ProjectPlan> = {};
  private seedPromise: Promise<Record<string, ProjectPlan>> | null = null;
  private readonly store = new LocalTestPlanStore(() => this.seedCache);
  private readonly controller = new PlanStateController(this.store);
  readonly state = signal<PlanStateSnapshot>(this.controller.getState());
  readonly sharedSnapshotPlan = signal<ProjectPlan | null>(null);

  readonly activePlan = computed(() => this.sharedSnapshotPlan() ?? this.state().confirmedPlan);
  readonly effectiveReadOnly = computed(() => {
    if (this.sharedSnapshotPlan() !== null) return true;
    const plan = this.activePlan();
    if (!plan) return true;
    return (
      this.manualReadOnly() ||
      this.state().saving ||
      !inspectPlanSupport(plan, this.i18n.locale()).supported
    );
  });

  readonly notesCount = computed(() => {
    const raw = this.activePlan()?.['notes'];
    return Array.isArray(raw) ? raw.length : 0;
  });

  readonly criticalIds = computed<ReadonlySet<string>>(() => {
    const p = this.activePlan();
    if (!p) return new Set();
    try {
      const jd = toJantt(p);
      return calculateCriticalPath(jd.tasks, { defaultGapDays: jd.meta?.defaultGapDays ?? 1 }).criticalTaskIds;
    } catch {
      return new Set();
    }
  });

  readonly filterEval = computed(() => {
    const p = this.activePlan();
    if (!p) {
      return {
        visibleTasks: [],
        dimmedMap: new Map<string, string>(),
        hiddenCount: 0,
        activeFilterCount: 0,
        activeExclusionCount: 0,
        conflictCount: 0,
        activeChips: []
      };
    }
    return this.filterService.evaluateTasks(p, this.criticalIds());
  });

  readonly dimmedTaskIds = computed(() => [...this.filterEval().dimmedMap.keys()]);
  readonly hiddenTaskIds = computed(() => {
    const visible = new Set(this.filterEval().visibleTasks.map((t) => t.id));
    return (this.activePlan()?.tasks ?? []).map((t) => t.id).filter((id) => !visible.has(id));
  });

  readonly availableAssignees = computed<string[]>(() => {
    const p = this.activePlan();
    if (!p) return [];
    const set = new Set<string>();
    for (const t of p.tasks) {
      const a = String(t['assignee'] ?? t.role ?? '').trim();
      if (a) set.add(a);
    }
    return [...set].sort((a, b) => a.localeCompare(b, this.i18n.locale()));
  });

  readonly availableCategories = computed(() => {
    const cats = this.activePlan()?.categories ?? {};
    return Object.entries(cats).map(([id, def]) => ({
      id,
      label: def.label || id,
      color: def.color
    }));
  });

  readonly paletteCommands = computed<PaletteCommand[]>(() => {
    const t = this.i18n.t;
    return [
      { id: 'view-gantt', group: t('palette.groupView'), label: t('views.gantt'), hint: t('palette.hintKey', { key: '1' }), action: () => this.setView('gantt') },
      { id: 'view-canvas', group: t('palette.groupView'), label: t('palette.cmdCanvas'), hint: t('palette.hintKey', { key: '2' }), action: () => this.setView('canvas') },
      { id: 'view-kanban', group: t('palette.groupView'), label: t('views.kanban'), hint: t('palette.hintKey', { key: '3' }), action: () => this.setView('kanban') },
      { id: 'view-tasks', group: t('palette.groupView'), label: t('palette.cmdTasks'), hint: t('palette.hintKey', { key: '4' }), action: () => this.setView('tasks') },
      { id: 'view-analytics', group: t('palette.groupView'), label: t('palette.cmdAnalytics'), hint: t('palette.hintKey', { key: '5' }), action: () => this.setView('analytics') },
      { id: 'view-notes', group: t('palette.groupView'), label: t('palette.cmdNotes'), hint: t('palette.hintKey', { key: '6' }), action: () => this.setView('notes') },
      { id: 'plan-anden', group: t('palette.groupProject'), label: t('plans.andenFull'), action: () => void this.selectPlan(this.andenSeilbahnPlanId) },
      { id: 'plan-roadmap', group: t('palette.groupProject'), label: t('plans.roadmapFull'), action: () => void this.selectPlan(this.roadmapPlanId) },
      { id: 'plan-pilot', group: t('palette.groupProject'), label: t('plans.pilotFull'), action: () => void this.selectPlan(this.projektplanId) },
      { id: 'plan-montage', group: t('palette.groupProject'), label: t('plans.montageFull'), action: () => void this.selectPlan(this.montagePlanId) },
      { id: 'act-json', group: t('palette.groupTool'), label: t('palette.cmdJson'), hint: `${t('common.ctrl')}+B`, action: () => this.showJsonPane.set(!this.showJsonPane()) },
      { id: 'act-share', group: t('palette.groupTool'), label: t('palette.cmdShare'), action: () => this.showShareModal.set(true) },
      { id: 'act-keys', group: t('palette.groupTool'), label: t('palette.cmdShortcuts'), hint: '?', action: () => this.showShortcutsModal.set(true) },
      { id: 'theme-light', group: t('palette.groupTheme'), label: t('palette.cmdThemeLight'), action: () => this.setTheme('light') },
      { id: 'theme-dark', group: t('palette.groupTheme'), label: t('palette.cmdThemeDark'), action: () => this.setTheme('dark') },
      { id: 'theme-swiss-light', group: t('palette.groupTheme'), label: t('palette.cmdThemeSwissLight'), action: () => this.setTheme('swiss-light') },
      { id: 'theme-swiss-dark', group: t('palette.groupTheme'), label: t('palette.cmdThemeSwissDark'), action: () => this.setTheme('swiss-dark') },
      { id: 'density-compact', group: t('palette.groupDensity'), label: t('palette.cmdDensityCompact'), action: () => this.setDensity('compact') },
      { id: 'density-standard', group: t('palette.groupDensity'), label: t('palette.cmdDensityStandard'), action: () => this.setDensity('standard') },
      { id: 'density-comfortable', group: t('palette.groupDensity'), label: t('palette.cmdDensityComfortable'), action: () => this.setDensity('comfortable') },
      { id: 'lang-de-at', group: t('palette.groupLanguage'), label: t('palette.cmdLangDeAt'), action: () => void this.setLanguage('de-AT') },
      { id: 'lang-de-de', group: t('palette.groupLanguage'), label: t('palette.cmdLangDeDe'), action: () => void this.setLanguage('de-DE') },
      { id: 'lang-en', group: t('palette.groupLanguage'), label: t('palette.cmdLangEn'), action: () => void this.setLanguage('en') }
    ];
  });

  private unsubscribe: (() => void) | null = null;
  private splitterAbort: AbortController | null = null;
  private appliedLegacyThemeVars: string[] = [];
  private initializedUrl = false;

  constructor() {
    effect(() => {
      const themeId = this.activeTheme();
      const density = this.activeDensity();
      const brand = this.activeBrand();
      const view = this.activeView();
      const planId = this.selectedPlanId();
      const lang = this.i18n.choice();
      this.applyDocumentTheme(themeId, density, brand);
      if (this.initializedUrl) {
        this.syncUrlParams(planId, view, themeId, density, lang);
      }
    });
  }

  ngOnInit(): void {
    const initialPlanId = this.readInitialUrlParams();
    this.initializedUrl = true;
    this.syncUrlParams(
      initialPlanId,
      this.activeView(),
      this.activeTheme(),
      this.activeDensity(),
      this.i18n.choice()
    );
    this.unsubscribe = this.controller.subscribe((next) => {
      this.state.set(next);
    });
    void this.loadInitialPlan(initialPlanId);
  }

  ngOnDestroy(): void {
    this.splitterAbort?.abort();
    this.splitterAbort = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  @HostListener('window:keydown', ['$event'])
  onGlobalKeydown(ev: KeyboardEvent): void {
    const target = ev.target as HTMLElement | null;
    const isInput =
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA' ||
      target?.tagName === 'SELECT' ||
      target?.isContentEditable;

    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      this.showCommandPalette.set(!this.showCommandPalette());
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'b') {
      ev.preventDefault();
      this.showJsonPane.set(!this.showJsonPane());
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !isInput) {
      ev.preventDefault();
      if (ev.shiftKey) void this.redo();
      else void this.undo();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y' && !isInput) {
      ev.preventDefault();
      void this.redo();
      return;
    }
    if (ev.key === 'Escape') {
      this.showCommandPalette.set(false);
      this.showFiltersPopover.set(false);
      this.showExclusionsPopover.set(false);
      this.showShareModal.set(false);
      this.showShortcutsModal.set(false);
      this.quickCreateStatus.set(null);
      return;
    }
    if (isInput || ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector('[aria-modal="true"]')) return;

    if (ev.key === '?') {
      ev.preventDefault();
      this.showShortcutsModal.set(true);
    } else if (ev.key === '1') {
      this.setView('gantt');
    } else if (ev.key === '2') {
      this.setView('canvas');
    } else if (ev.key === '3') {
      this.setView('kanban');
    } else if (ev.key === '4') {
      this.setView('tasks');
    } else if (ev.key === '5') {
      this.setView('analytics');
    } else if (ev.key === '6') {
      this.setView('notes');
    }
  }

  @HostListener('document:click', ['$event.target'])
  closePopoversOutside(target: EventTarget | null): void {
    if (target instanceof Element && target.closest('.ws-popover-anchor')) return;
    this.showFiltersPopover.set(false);
    this.showExclusionsPopover.set(false);
  }

  startSplitterDrag(ev: PointerEvent): void {
    ev.preventDefault();
    this.splitterAbort?.abort();
    const controller = new AbortController();
    this.splitterAbort = controller;
    this.isResizingSplitter.set(true);
    const startX = ev.clientX;
    const startW = this.jsonPaneWidth();
    const onMove = (moveEv: PointerEvent) => {
      const next = Math.max(260, Math.min(720, startW + (moveEv.clientX - startX)));
      this.jsonPaneWidth.set(next);
    };
    const onUp = () => {
      this.isResizingSplitter.set(false);
      controller.abort();
      if (this.splitterAbort === controller) {
        this.splitterAbort = null;
      }
      window.dispatchEvent(new Event('resize'));
    };
    window.addEventListener('pointermove', onMove, { signal: controller.signal });
    window.addEventListener('pointerup', onUp, { signal: controller.signal });
    window.addEventListener('pointercancel', onUp, { signal: controller.signal });
  }

  setView(view: WorkspaceView): void {
    this.activeView.set(view);
    this.showFiltersPopover.set(false);
    this.showExclusionsPopover.set(false);
    if (view === 'gantt' && typeof window !== 'undefined') {
      queueMicrotask(() => window.dispatchEvent(new Event('resize')));
    }
  }

  setTheme(themeId: string): void {
    this.activeTheme.set(themeId);
  }

  setDensity(density: string): void {
    if (density === 'compact' || density === 'standard' || density === 'comfortable') {
      this.activeDensity.set(density);
    }
  }

  async setLanguage(choice: string): Promise<void> {
    await this.i18n.setLanguageChoice(choice);
  }

  openTaskFromWorkspace(taskId: string): void {
    this.janttComp()?.openTask(taskId);
  }

  openAddTaskModal(status: TaskWorkflowStatus = 'not-started'): void {
    if (this.effectiveReadOnly()) return;
    if (this.activeView() === 'gantt' && status === 'not-started' && typeof document !== 'undefined') {
      const btn = document.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]');
      if (btn) {
        btn.click();
        return;
      }
    }
    const p = this.activePlan();
    const baseStart = p?.tasks[0]?.start || p?.meta.start || '2027-01-10';
    this.quickTaskTitle.set('');
    this.quickTaskStart.set(baseStart);
    this.quickTaskEnd.set(baseStart);
    this.quickTaskPriority.set('medium');
    this.quickTaskAssignee.set('');
    this.quickCreateStatus.set(status);
  }

  async submitQuickTask(event: Event): Promise<void> {
    event.preventDefault();
    const status = this.quickCreateStatus();
    const p = this.activePlan();
    const title = this.quickTaskTitle().trim();
    if (!status || !p || !title || this.effectiveReadOnly()) return;

    const existingIds = new Set(p.tasks.map((t) => t.id));
    let n = p.tasks.length + 1;
    while (existingIds.has(`T-${n}`)) n++;
    const newId = `T-${n}`;
    const firstCat = Object.keys(p.categories ?? {})[0];
    const catColor = (firstCat ? p.categories?.[firstCat]?.color : undefined) ?? '#036A9E';
    const progress = status === 'completed' ? 1 : status === 'in-progress' ? 0.5 : 0;

    const newTask: ProjectTask = {
      id: newId,
      title,
      start: this.quickTaskStart(),
      end: this.quickTaskEnd(),
      category: firstCat,
      color: catColor,
      status,
      progress,
      priority: this.quickTaskPriority(),
      assignee: this.quickTaskAssignee().trim() || undefined
    };

    const draft = structuredClone(p);
    draft.tasks.push(newTask);
    const saved = await this.onPlanChange(draft);
    if (saved) {
      this.quickCreateStatus.set(null);
    }
  }

  async selectPlan(id: string): Promise<void> {
    this.clearShareSnapshotHash();
    await this.ensureDemoSeedsLoaded();
    this.selectedPlanId.set(id);
    this.lastFailure.set(null);
    this.interopNotice.set(null);
    this.undoStack.set([]);
    this.redoStack.set([]);
    this.filterService.resetAll();
    await this.controller.loadPlan(id);
  }

  onFaultModeChange(mode: string): void {
    const typed = mode as SimulatedFaultMode;
    this.faultMode.set(typed);
    this.store.setFaultMode(typed);
  }

  async onPlanChange(draft: ProjectPlan, recordUndo = true): Promise<boolean> {
    if (this.sharedSnapshotPlan() !== null || this.effectiveReadOnly()) {
      return false;
    }
    const prev = this.activePlan();
    this.lastFailure.set(null);
    this.interopNotice.set(null);
    const saved = await this.controller.saveDraft(draft);
    if (saved && recordUndo && prev) {
      this.undoStack.update((stack) => [...stack.slice(-29), structuredClone(prev)]);
      this.redoStack.set([]);
    }
    this.faultMode.set(this.store.getFaultMode());
    return saved;
  }

  async undo(): Promise<void> {
    const stack = this.undoStack();
    const current = this.activePlan();
    if (stack.length === 0 || !current || this.effectiveReadOnly()) return;
    const previous = stack[stack.length - 1];
    const saved = await this.controller.saveDraft({
      ...structuredClone(previous),
      revision: current.revision
    });
    if (saved) {
      this.undoStack.set(stack.slice(0, -1));
      this.redoStack.update((r) => [...r, structuredClone(current)]);
    }
    this.faultMode.set(this.store.getFaultMode());
  }

  async redo(): Promise<void> {
    const stack = this.redoStack();
    const current = this.activePlan();
    if (stack.length === 0 || !current || this.effectiveReadOnly()) return;
    const next = stack[stack.length - 1];
    const saved = await this.controller.saveDraft({
      ...structuredClone(next),
      revision: current.revision
    });
    if (saved) {
      this.redoStack.set(stack.slice(0, -1));
      this.undoStack.update((u) => [...u, structuredClone(current)]);
    }
    this.faultMode.set(this.store.getFaultMode());
  }

  async onExport(format: string): Promise<void> {
    const plan = this.activePlan();
    if (!plan || !format) return;
    const { exportPlanContent, triggerFileDownload } = await import('../workspace/interop.service');
    const file = await exportPlanContent(plan, format as ExportFormat);
    triggerFileDownload(file.filename, file.mimeType, file.content);
    this.interopNotice.set({ text: this.i18n.t('banners.exportCreated', { filename: file.filename }) });
  }

  async onImportFile(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    const current = this.activePlan();
    if (!file || !current || this.effectiveReadOnly()) return;

    try {
      const text = await file.text();
      const { importPlanFromFileText } = await import('../workspace/interop.service');
      const imported = await importPlanFromFileText(file.name, text, current);
      const saved = await this.onPlanChange(imported);
      if (saved) {
        this.interopNotice.set({
          text: this.i18n.t('banners.importSuccess', {
            filename: file.name,
            count: imported.tasks.length
          })
        });
      }
    } catch (error) {
      this.interopNotice.set({
        text: this.i18n.t('banners.importFailed', {
          error: error instanceof Error ? error.message : String(error)
        }),
        sticky: true
      });
    }
  }

  onTaskSelected(task: ProjectTask): void {
    this.lastSelectedTask.set(task);
  }

  onFailed(event: JanttFailureEvent): void {
    this.lastFailure.set(event);
  }

  keepServerVersion(): void {
    this.controller.keepServerVersion();
    this.undoStack.set([]);
    this.redoStack.set([]);
  }

  async applyLocalDraft(): Promise<void> {
    if (this.effectiveReadOnly()) return;
    await this.controller.overwriteWithLocalDraft();
    this.redoStack.set([]);
    this.faultMode.set(this.store.getFaultMode());
  }

  async recoverAfterTimeout(): Promise<void> {
    if (this.effectiveReadOnly()) return;
    await this.controller.verifyAndRecoverAfterTimeout();
    this.redoStack.set([]);
    this.faultMode.set(this.store.getFaultMode());
  }

  async resetDemoData(): Promise<void> {
    this.clearShareSnapshotHash();
    await this.ensureDemoSeedsLoaded();
    this.store.resetDemo();
    this.faultMode.set('normal');
    this.lastFailure.set(null);
    this.interopNotice.set(null);
    this.undoStack.set([]);
    this.redoStack.set([]);
    this.filterService.resetAll();
    await this.controller.loadPlan(this.selectedPlanId());
  }

  private async ensureDemoSeedsLoaded(): Promise<void> {
    if (Object.keys(this.seedCache).length > 0) return;
    this.seedPromise ??= import('../demo/demo-plans').then((mod) => {
      this.seedCache = mod.createAllDemoPlans();
      return this.seedCache;
    });
    await this.seedPromise;
  }

  private clearShareSnapshotHash(): void {
    const hadSnapshot = this.sharedSnapshotPlan() !== null;
    this.sharedSnapshotPlan.set(null);
    if (hadSnapshot) {
      this.manualReadOnly.set(false);
    }
    if (
      typeof window !== 'undefined' &&
      window.location.hash.startsWith('#data=') &&
      window.history?.replaceState
    ) {
      try {
        const url = new URL(window.location.href);
        url.hash = '';
        window.history.replaceState({}, '', url.toString());
      } catch {
        // Ignore in restricted environments
      }
    }
  }

  private async loadInitialPlan(planId: string): Promise<void> {
    await this.ensureDemoSeedsLoaded();
    this.selectedPlanId.set(planId);
    this.lastFailure.set(null);
    this.interopNotice.set(null);
    this.undoStack.set([]);
    this.redoStack.set([]);
    this.filterService.resetAll();
    await this.controller.loadPlan(planId);
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#data=')) {
      try {
        const encoded = window.location.hash.slice('#data='.length);
        const decoded = decompressPlanFromUrlPayload(encoded);
        if (decoded && Array.isArray(decoded.tasks)) {
          const skeleton: ProjectPlan = {
            id: 'shared-snapshot',
            revision: 0,
            meta: { ...(decoded.meta ?? {}) },
            categories: decoded.categories ? structuredClone(decoded.categories) : {},
            tasks: [],
            links: []
          };
          const snapshot = fromJantt(decoded, skeleton);
          this.sharedSnapshotPlan.set(snapshot);
          this.interopNotice.set({ text: this.i18n.t('banners.sharedSnapshotNotice'), sticky: true });
        }
      } catch {
        // Ignore malformed share hash
      }
    }
  }

  private readInitialUrlParams(): string {
    if (typeof window === 'undefined') return MONTAGE_PLAN_ID;
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view');
    if (view === 'summary') {
      this.activeView.set('analytics');
    } else if (
      view === 'gantt' ||
      view === 'canvas' ||
      view === 'kanban' ||
      view === 'tasks' ||
      view === 'analytics' ||
      view === 'notes'
    ) {
      this.activeView.set(view);
    }
    const theme = params.get('theme');
    if (theme && (isTokenThemePreset(theme) || this.themes.some((t) => t.id === theme))) {
      this.activeTheme.set(theme);
    }
    const density = params.get('density');
    if (density === 'compact' || density === 'standard' || density === 'comfortable') {
      this.activeDensity.set(density);
    }
    const lang = params.get('lang');
    if (lang) {
      void this.i18n.setLanguageChoice(lang);
    }
    const planParam = params.get('plan');
    const validPlans = new Set([
      MONTAGE_PLAN_ID,
      PROJEKTPLAN_ID,
      ROADMAP_PLAN_ID,
      ANDEN_SEILBAHN_PLAN_ID,
      UNSUPPORTED_PLAN_ID
    ]);
    return planParam && validPlans.has(planParam) ? planParam : MONTAGE_PLAN_ID;
  }

  private syncUrlParams(
    planId: string,
    view: WorkspaceView,
    theme: string,
    density: JanttDensity,
    lang: string
  ): void {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('plan', planId);
      url.searchParams.set('view', view);
      url.searchParams.set('theme', theme);
      url.searchParams.set('density', density);
      url.searchParams.set('lang', lang);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore in restricted environments
    }
  }

  private applyDocumentTheme(themeId: string, density: JanttDensity, brand: string): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;

    for (const key of this.appliedLegacyThemeVars) {
      root.style.removeProperty(key);
    }
    this.appliedLegacyThemeVars = [];

    if (isTokenThemePreset(themeId)) {
      const mode = resolveForcedThemeMode(themeId) ?? 'light';
      root.dataset['janttTokens'] = 'true';
      root.dataset['janttTheme'] = themeId;
      root.dataset['janttMode'] = mode;
      root.setAttribute('data-theme', mode);
    } else {
      delete root.dataset['janttTokens'];
      const def = getTheme(themeId) ?? this.themes[0];
      if (!def) return;
      for (const [key, value] of Object.entries(def.vars)) {
        root.style.setProperty(key, value);
        this.appliedLegacyThemeVars.push(key);
      }
      root.dataset['janttTheme'] = def.id;
      root.dataset['janttMode'] = def.mode;
      root.setAttribute('data-theme', def.mode);
    }

    root.setAttribute('data-density', density);
    const trimmedBrand = brand.trim();
    if (trimmedBrand) {
      root.style.setProperty('--ds-brand', trimmedBrand);
      root.dataset['ngxJanttBrand'] = 'true';
    } else {
      root.style.removeProperty('--ds-brand');
      delete root.dataset['ngxJanttBrand'];
    }
  }
}
