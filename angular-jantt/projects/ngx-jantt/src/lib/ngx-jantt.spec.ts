import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { toJantt } from './adapter/project-adapter';
import { JanttChartBridge } from './chart/jantt-chart-bridge';
import { NgxJanttComponent } from './chart/ngx-jantt.component';
import {
  DEMO_MONTAGE_PLAN,
  type JanttFailureEvent,
  type JanttLocale,
  type PlanRule,
  type ProjectPlan,
  type ProjectTask
} from './contracts/project-plan';
import { provideJanttLocale, provideJanttStrings } from './i18n/providers';
import { provideJanttTheme, type JanttDensity, type JanttThemeConfig } from './theme/theme';

@Component({
  standalone: true,
  imports: [NgxJanttComponent],
  template: `
    <ngx-jantt
      [plan]="plan()"
      [readOnly]="readOnly()"
      [saving]="saving()"
      [useBuiltInDialog]="useBuiltInDialog()"
      [canEditLocks]="canEditLocks()"
      [theme]="theme()"
      [locale]="locale()"
      [rule]="rule()"
      (planChange)="onPlanChange($event)"
      (taskSelected)="onTaskSelected($event)"
      (failed)="onFailed($event)"
    />
  `
})
class TestHostComponent {
  readonly plan = signal<ProjectPlan>(structuredClone(DEMO_MONTAGE_PLAN));
  readonly readOnly = signal(false);
  readonly saving = signal(false);
  readonly useBuiltInDialog = signal(true);
  readonly canEditLocks = signal(false);
  readonly theme = signal('swiss-light');
  readonly locale = signal<JanttLocale>('de');
  readonly rule = signal<PlanRule | undefined>(undefined);

  readonly emittedPlans: ProjectPlan[] = [];
  readonly selectedTasks: ProjectTask[] = [];
  readonly failures: JanttFailureEvent[] = [];

  onPlanChange(next: ProjectPlan): void {
    this.emittedPlans.push(next);
    this.plan.set(next);
  }

  onTaskSelected(task: ProjectTask): void {
    this.selectedTasks.push(task);
  }

  onFailed(event: JanttFailureEvent): void {
    this.failures.push(event);
  }
}

@Component({
  standalone: true,
  imports: [NgxJanttComponent],
  template: `<ngx-jantt [(plan)]="plan" />`
})
class TwoWayHostComponent {
  readonly plan = signal<ProjectPlan>(structuredClone(DEMO_MONTAGE_PLAN));
}

describe('NgxJanttComponent (A3)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent, TwoWayHostComponent]
    }).compileComponents();
  });

  it('rendert Titel, Projektende und Aufgabenzahl aus den Plandaten ohne planChange auszulösen', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('[data-testid="ngx-jantt-title"]')?.textContent?.trim()).toBe(
      'Inbetriebnahme Linie 04'
    );
    expect(el.querySelector('[data-testid="ngx-jantt-meta-end"]')?.textContent).toContain(
      '29.01.2027'
    );
    expect(fixture.componentInstance.emittedPlans.length).toBe(0);
  });

  it('Abbruch beim Anlegen einer neuen Aufgabe hinterlässt keine verwaiste Aufgabe', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    const addBtn = el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]');
    expect(addBtn).toBeTruthy();
    addBtn!.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="ngx-jantt-dialog"]')).toBeTruthy();
    const cancelBtn = el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-cancel"]');
    cancelBtn!.click();
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="ngx-jantt-dialog"]')).toBeNull();
    expect(fixture.componentInstance.plan().tasks.length).toBe(3);
    expect(fixture.componentInstance.emittedPlans.length).toBe(0);
  });

  it('öffnet bei nicht unterstützten Beziehungstypen automatisch im begründeten Lesemodus', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    const unsupported = structuredClone(DEMO_MONTAGE_PLAN);
    unsupported.links[0].type = 'SS';
    unsupported.links[0].lagDays = 2;
    fixture.componentInstance.plan.set(unsupported);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[data-testid="ngx-jantt-unsupported-banner"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="ngx-jantt-readonly-badge"]')).toBeTruthy();
    const addBtn = el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]');
    expect(addBtn?.disabled).toBe(true);
  });

  it('Dialog-Speicherung mit Zyklus oder ablehnender Host-Regel emittiert failed statt planChange', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    const cmp = fixture.debugElement.children[0].componentInstance as NgxJanttComponent;
    cmp.openTask('A');
    fixture.detectChanges();

    // Check predecessor C in DOM dialog -> creates cycle A -> B -> C -> A
    const predC = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-pred-C"]')!;
    predC.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.emittedPlans.length).toBe(0);
    expect(fixture.componentInstance.failures.length).toBe(1);
    expect(fixture.componentInstance.failures[0].code).toBe('CYCLE_DETECTED');

    // Close and test host rule rejection
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-cancel"]')!.click();
    fixture.detectChanges();

    fixture.componentInstance.rule.set(() => 'Änderung durch Fachbereich gesperrt');
    fixture.detectChanges();
    cmp.openTask('A');
    fixture.detectChanges();

    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')!;
    titleInput.value = 'Montage neu';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.emittedPlans.length).toBe(0);
    expect(fixture.componentInstance.failures.length).toBe(2);
    expect(fixture.componentInstance.failures[1].code).toBe('CUSTOM_RULE_REJECTED');
  });

  it('unterstützt readOnly und saving ohne Schreibzugriff', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.componentInstance.readOnly.set(true);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')?.disabled).toBe(true);

    fixture.componentInstance.readOnly.set(false);
    fixture.componentInstance.saving.set(true);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="ngx-jantt-saving-badge"]')).toBeTruthy();
    expect(el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')?.disabled).toBe(true);
  });

  it('zeigt Validierungshinweis bei leerem Titel im Dialog und sperrt Lock-Checkbox ohne canEditLocks', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')!.click();
    fixture.detectChanges();

    const lockCheckbox = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-locked"]')!;
    expect(lockCheckbox.disabled).toBe(true);

    // Submit empty title -> visible validation message, no planChange
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="ngx-jantt-dialog-error"]')?.textContent).toContain('Titel');
    expect(fixture.componentInstance.emittedPlans.length).toBe(0);

    // Enabling canEditLocks unlocks the checkbox
    fixture.componentInstance.canEditLocks.set(true);
    fixture.detectChanges();
    expect(lockCheckbox.disabled).toBe(false);
  });

  it('öffnet Pläne mit defaultGapDays !== 1 automatisch im Lesemodus', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    const customGap = structuredClone(DEMO_MONTAGE_PLAN);
    customGap.meta.defaultGapDays = 2;
    fixture.componentInstance.plan.set(customGap);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[data-testid="ngx-jantt-unsupported-banner"]')?.textContent).toContain(
      'defaultGapDays'
    );
    expect(el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')?.disabled).toBe(true);
  });

  it('unterstützt Two-Way-Binding [(plan)] direkt', () => {
    const fixture = TestBed.createComponent(TwoWayHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')!.click();
    fixture.detectChanges();

    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')!;
    titleInput.value = 'Two-Way Aufgabe';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.plan().tasks.length).toBe(4);
    expect(fixture.componentInstance.plan().tasks[3].title).toBe('Two-Way Aufgabe');
  });

  it('wendet [theme]="swiss-dark" direkt als CSS-Variablen auf das Host-Element <ngx-jantt> an', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.componentInstance.theme.set('swiss-dark');
    fixture.detectChanges();

    const hostEl = fixture.nativeElement.querySelector('ngx-jantt') as HTMLElement;
    expect(hostEl.dataset['ngxJanttTheme']).toBe('swiss-dark');
    expect(hostEl.dataset['ngxJanttMode']).toBe('dark');
    expect(hostEl.style.getPropertyValue('--jantt-bg')).toBeTruthy();
    expect(hostEl.style.getPropertyValue('--jantt-surface')).toBeTruthy();
  });

  it('aktualisiert einen offenen Dialog, wenn [plan] extern geändert wird, und schließt ihn bei Entfernen', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const cmp = fixture.debugElement.children[0].componentInstance as NgxJanttComponent;

    cmp.openTask('A');
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')?.value).toBe(
      'Montage'
    );

    // External update of same plan id with renamed task A
    const updated = structuredClone(DEMO_MONTAGE_PLAN);
    updated.revision = 2;
    updated.tasks[0].title = 'Montage (Server-Update)';
    fixture.componentInstance.plan.set(updated);
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')?.value).toBe(
      'Montage (Server-Update)'
    );

    // External removal of task A closes dialog
    const removed = structuredClone(updated);
    removed.tasks = removed.tasks.filter((t) => t.id !== 'A');
    removed.links = [];
    fixture.componentInstance.plan.set(removed);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="ngx-jantt-dialog"]')).toBeNull();
  });

  it('löscht geleerte Felder (Verantwortlich, Budget) beim Speichern im Dialog wirklich', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    const planWithFields = structuredClone(DEMO_MONTAGE_PLAN);
    planWithFields.tasks[0] = {
      ...planWithFields.tasks[0],
      assignee: 'Team Alpha',
      estimatedCost: 12000
    };
    fixture.componentInstance.plan.set(planWithFields);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const cmp = fixture.debugElement.children[0].componentInstance as NgxJanttComponent;
    cmp.openTask('A');
    fixture.detectChanges();

    const assigneeInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-assignee"]')!;
    const costInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-cost"]')!;
    assigneeInput.value = '';
    assigneeInput.dispatchEvent(new Event('input'));
    costInput.value = '';
    costInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();

    const savedA = fixture.componentInstance.plan().tasks.find((t) => t.id === 'A')!;
    expect('assignee' in savedA).toBe(false);
    expect('estimatedCost' in savedA).toBe(false);
  });

  it('bewahrt ungespeicherte Eingaben bei externem Plan-Update, ignoriert fremde Task-Updates und warnt bei Löschen', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const cmp = fixture.debugElement.children[0].componentInstance as NgxJanttComponent;

    cmp.openTask('A');
    fixture.detectChanges();

    // User starts typing in dialog
    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')!;
    titleInput.value = 'Mein getippter Titel';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Unrelated update to task B -> no banner, typed text preserved
    const bUpdated = structuredClone(DEMO_MONTAGE_PLAN);
    bUpdated.tasks[1].title = 'Probelauf extern';
    fixture.componentInstance.plan.set(bUpdated);
    fixture.detectChanges();
    expect(titleInput.value).toBe('Mein getippter Titel');
    expect(el.querySelector('[data-testid="ngx-jantt-dialog-external-update"]')).toBeNull();

    // Update to task A -> typed text preserved + warning banner shown
    const aUpdated = structuredClone(bUpdated);
    aUpdated.tasks[0].title = 'Montage extern';
    fixture.componentInstance.plan.set(aUpdated);
    fixture.detectChanges();
    expect(titleInput.value).toBe('Mein getippter Titel');
    expect(el.querySelector('[data-testid="ngx-jantt-dialog-external-update"]')).toBeTruthy();

    // Applying external version loads it
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-apply-external"]')!.click();
    fixture.detectChanges();
    expect(titleInput.value).toBe('Montage extern');
    expect(el.querySelector('[data-testid="ngx-jantt-dialog-external-update"]')).toBeNull();

    // Make dirty again, then delete task A externally -> keeps dialog open with error and disables Save
    titleInput.value = 'Wieder geändert';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const aDeleted = structuredClone(aUpdated);
    aDeleted.tasks = aDeleted.tasks.filter((t) => t.id !== 'A');
    aDeleted.links = [];
    fixture.componentInstance.plan.set(aDeleted);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="ngx-jantt-dialog"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="ngx-jantt-dialog-external-deleted"]')).toBeTruthy();
    expect(el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')?.disabled).toBe(true);
  });

  it('erhält Kategoriefarbe (kein color) und Nachkomma-Fortschritt (0.333) beim Speichern ohne Änderung', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    const plan = structuredClone(DEMO_MONTAGE_PLAN);
    delete plan.tasks[0].color;
    plan.tasks[0].progress = 0.333;
    fixture.componentInstance.plan.set(plan);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const cmp = fixture.debugElement.children[0].componentInstance as NgxJanttComponent;

    // 1. Save untouched -> 0 planChange events
    cmp.openTask('A');
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="ngx-jantt-color-reset"]')).toBeNull();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.emittedPlans.length).toBe(0);

    // 2. Rename only -> color stays undefined, progress stays 0.333
    cmp.openTask('A');
    fixture.detectChanges();
    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')!;
    titleInput.value = 'Montage umbenannt';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();

    const afterRename = fixture.componentInstance.plan().tasks.find((t) => t.id === 'A')!;
    expect(afterRename.color).toBeUndefined();
    expect(afterRename.progress).toBe(0.333);

    // 3. Reset custom color removes color property
    cmp.openTask('B');
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-color-reset"]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.plan().tasks.find((t) => t.id === 'B')!.color).toBeUndefined();
  });

  it('öffnet Pläne mit Uhrzeiten (ISO-DateTime) automatisch im Lesemodus', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    const withTime = structuredClone(DEMO_MONTAGE_PLAN);
    withTime.tasks[0].start = '2027-01-10T08:00';
    fixture.componentInstance.plan.set(withTime);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[data-testid="ngx-jantt-unsupported-banner"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="ngx-jantt-readonly-badge"]')).toBeTruthy();
    expect(el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')?.disabled).toBe(true);
  });

  it('rendert englische Oberflächen- und Validierungstexte bei [locale]="en"', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.componentInstance.locale.set('en');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[data-testid="ngx-jantt-meta-end"]')?.textContent).toContain('Project end');
    expect(el.querySelector('[data-testid="ngx-jantt-add-task"]')?.textContent).toContain('New task');

    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="ngx-jantt-dialog-error"]')?.textContent).toContain(
      'Please enter a title'
    );
  });

  it('verhindert Zurückspringen auf alte Balkentermine während asynchronem Speichern und rollt bei Fehler zurück', async () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    const host = fixture.componentInstance;
    const updateSpy = vi.spyOn(JanttChartBridge.prototype, 'update');
    fixture.detectChanges();

    const cmp = fixture.debugElement.children[0].componentInstance as any;
    const draft = toJantt(host.plan());
    draft.tasks[0].start = '2027-01-12';
    draft.tasks[0].end = '2027-01-15';

    // Simulate async host: sets saving=true synchronously inside planChange without updating plan yet
    const origOnPlanChange = host.onPlanChange.bind(host);
    host.onPlanChange = (next: ProjectPlan) => {
      host.emittedPlans.push(next);
      host.saving.set(true);
    };

    updateSpy.mockClear();
    cmp.handleChartCommit(draft);
    fixture.detectChanges();
    await Promise.resolve();

    // Every update during saving must show the pending dragged date, NEVER snapping back to 2027-01-10
    expect(updateSpy).toHaveBeenCalled();
    for (const [dataArg] of updateSpy.mock.calls) {
      expect(dataArg.tasks.find((t) => t.id === 'A')?.start).toBe('2027-01-12');
    }

    // Async save fails: saving returns to false without updating plan -> rolls back to 2027-01-10
    updateSpy.mockClear();
    host.saving.set(false);
    fixture.detectChanges();
    expect(updateSpy).toHaveBeenCalled();
    const lastData = updateSpy.mock.calls[updateSpy.mock.calls.length - 1][0];
    expect(lastData.tasks.find((t) => t.id === 'A')?.start).toBe('2027-01-10');

    host.onPlanChange = origOnPlanChange;
    updateSpy.mockRestore();
  });

  it('führt beim Speichern eines offenen Dialogs Feld-Merge durch: eigene Änderung + fremde Änderungen bleiben beide erhalten', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    const initial = structuredClone(DEMO_MONTAGE_PLAN);
    initial.tasks[0] = {
      ...initial.tasks[0],
      assignee: 'Team Alt',
      end: '2027-01-13',
      notes: 'Alt'
    };
    fixture.componentInstance.plan.set(initial);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const cmp = fixture.debugElement.children[0].componentInstance as NgxJanttComponent;

    cmp.openTask('A');
    fixture.detectChanges();

    // User edits ONLY title
    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')!;
    titleInput.value = 'Montage Nord';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // External update changes assignee, end, and notes of the same task A
    const external = structuredClone(initial);
    external.revision = 2;
    external.tasks[0].assignee = 'Team Extern';
    external.tasks[0].end = '2027-01-15';
    external.tasks[0].notes = 'Extern aktualisiert';
    fixture.componentInstance.plan.set(external);
    fixture.detectChanges();

    // Banner is shown, user's title stays, untouched fields sync live
    expect(el.querySelector('[data-testid="ngx-jantt-dialog-external-update"]')).toBeTruthy();
    expect(titleInput.value).toBe('Montage Nord');
    expect(el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-assignee"]')?.value).toBe(
      'Team Extern'
    );
    expect(el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-end"]')?.value).toBe(
      '2027-01-15'
    );

    // Save merges user's title with external assignee, end, and notes
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();

    const merged = fixture.componentInstance.plan().tasks.find((t) => t.id === 'A')!;
    expect(merged.title).toBe('Montage Nord');
    expect(merged.assignee).toBe('Team Extern');
    expect(merged.end).toBe('2027-01-15');
    expect(merged.notes).toBe('Extern aktualisiert');
  });

  it('vergibt beim Speichern einer neuen Aufgabe automatisch eine kollisionsfreie ID nach externem Update', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    // Open create dialog (allocates T-4 initially)
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-add-task"]')!.click();
    fixture.detectChanges();
    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="ngx-jantt-input-title"]')!;
    titleInput.value = 'Meine neue Aufgabe';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // External update simultaneously inserts a task with ID T-4
    const external = structuredClone(DEMO_MONTAGE_PLAN);
    external.revision = 2;
    external.tasks.push({
      id: 'T-4',
      title: 'Extern angelegte Aufgabe',
      start: '2027-01-20',
      end: '2027-01-21'
    });
    fixture.componentInstance.plan.set(external);
    fixture.detectChanges();

    // Save still succeeds with a newly allocated ID (T-5) and preserves both tasks
    el.querySelector<HTMLButtonElement>('[data-testid="ngx-jantt-dialog-save"]')!.click();
    fixture.detectChanges();

    const tasks = fixture.componentInstance.plan().tasks;
    expect(tasks.length).toBe(5);
    expect(tasks.find((t) => t.id === 'T-4')?.title).toBe('Extern angelegte Aufgabe');
    expect(tasks.find((t) => t.id === 'T-5')?.title).toBe('Meine neue Aufgabe');
  });
});

@Component({
  standalone: true,
  imports: [NgxJanttComponent],
  template: `
    <ngx-jantt
      [plan]="plan()"
      [density]="density()"
      [brandColor]="brandColor()"
      [themeTokens]="themeTokens()"
    />
  `
})
class DiConfiguredHostComponent {
  readonly plan = signal<ProjectPlan>(structuredClone(DEMO_MONTAGE_PLAN));
  readonly density = signal<JanttDensity | undefined>(undefined);
  readonly brandColor = signal<string | undefined>(undefined);
  readonly themeTokens = signal<Readonly<Record<string, string>> | undefined>(undefined);
}

describe('NgxJanttComponent (DI i18n & external theming)', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-density');
  });

  it('folgt provideJanttLocale, provideJanttStrings und provideJanttTheme reaktiv über Signals', async () => {
    const extLocale = signal<JanttLocale>('en');
    const extAddLabel = signal('+ Custom Add');
    const extTheme = signal<JanttThemeConfig>({
      preset: 'auto',
      density: 'standard',
      brandColor: '#1d55f0',
      tokens: { '--ds-radius': '4px' }
    });

    await TestBed.configureTestingModule({
      imports: [DiConfiguredHostComponent],
      providers: [
        provideJanttLocale(() => extLocale()),
        provideJanttStrings(() => ({ addTask: extAddLabel() })),
        provideJanttTheme(() => extTheme())
      ]
    }).compileComponents();

    const fixture = TestBed.createComponent(DiConfiguredHostComponent);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const hostEl = el.querySelector('ngx-jantt') as HTMLElement;
    expect(el.querySelector('[data-testid="ngx-jantt-meta-end"]')?.textContent).toContain('Project end');
    expect(el.querySelector('[data-testid="ngx-jantt-add-task"]')?.textContent?.trim()).toBe('+ Custom Add');
    expect(hostEl.dataset['ngxJanttTokens']).toBe('true');
    expect(hostEl.hasAttribute('data-theme')).toBe(false);
    expect(hostEl.getAttribute('data-density')).toBe('standard');
    expect(hostEl.style.getPropertyValue('--ds-brand')).toBe('#1d55f0');
    expect(hostEl.dataset['ngxJanttBrand']).toBe('true');
    expect(hostEl.style.getPropertyValue('--ds-radius')).toBe('4px');

    // Reactively switch upstream signals
    extLocale.set('de');
    extAddLabel.set('+ Eigene Aufgabe');
    extTheme.set({ preset: 'dark', density: 'comfortable' });
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="ngx-jantt-meta-end"]')?.textContent).toContain('Projektende');
    expect(el.querySelector('[data-testid="ngx-jantt-add-task"]')?.textContent?.trim()).toBe('+ Eigene Aufgabe');
    expect(hostEl.getAttribute('data-theme')).toBe('dark');
    expect(hostEl.dataset['ngxJanttMode']).toBe('dark');
    expect(hostEl.getAttribute('data-density')).toBe('comfortable');
    // Removed brandColor and custom tokens must be cleaned up
    expect(hostEl.style.getPropertyValue('--ds-brand')).toBe('');
    expect(hostEl.dataset['ngxJanttBrand']).toBeUndefined();
    expect(hostEl.style.getPropertyValue('--ds-radius')).toBe('');
  });

  it('reagiert per MutationObserver auf Änderungen von document.documentElement[data-theme]', async () => {
    await TestBed.configureTestingModule({
      imports: [DiConfiguredHostComponent]
    }).compileComponents();

    document.documentElement.setAttribute('data-theme', 'light');
    const fixture = TestBed.createComponent(DiConfiguredHostComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl = fixture.nativeElement.querySelector('ngx-jantt') as HTMLElement;
    expect(hostEl.dataset['ngxJanttTokens']).toBe('true');
    expect(hostEl.dataset['ngxJanttMode']).toBe('light');

    document.documentElement.setAttribute('data-theme', 'dark');
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();

    expect(hostEl.dataset['ngxJanttMode']).toBe('dark');
  });

  it('räumt Inline-Theme-Variablen beim Wechsel zwischen Core-Theme und Design-Tokens sauber auf', async () => {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.componentInstance.theme.set('swiss-dark');
    fixture.detectChanges();

    const hostEl = fixture.nativeElement.querySelector('ngx-jantt') as HTMLElement;
    expect(hostEl.style.getPropertyValue('--jantt-bg')).toBeTruthy();

    fixture.componentInstance.theme.set('light');
    fixture.detectChanges();

    expect(hostEl.dataset['ngxJanttTokens']).toBe('true');
    expect(hostEl.getAttribute('data-theme')).toBe('light');
    expect(hostEl.style.getPropertyValue('--jantt-bg')).toBe('');
  });
});
