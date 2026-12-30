import { toJantt } from '../adapter/project-adapter';
import {
  DEMO_MONTAGE_PLAN,
  type ProjectPlan
} from '../contracts/project-plan';
import {
  createNextTaskId,
  processChartCommit,
  processDialogSave
} from './change-pipeline';

describe('change-pipeline (A5)', () => {
  it('erkennt No-Op-Commit bei minimalem Plan ohne defaultGapDays/categories als unverändert (changed: false)', () => {
    const minimal: ProjectPlan = {
      id: 'min',
      revision: 1,
      meta: { title: 'Minimal', end: '2027-01-29' },
      tasks: [
        { id: 'A', title: 'A', start: '2027-01-10', end: '2027-01-11' },
        { id: 'B', title: 'B', start: '2027-01-12', end: '2027-01-13' }
      ],
      links: [{ id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 }]
    };

    const outcome = processChartCommit(toJantt(minimal), minimal);
    expect(outcome.ok).toBe(true);
    expect(outcome.changed).toBe(false);
    expect(outcome.previewDrifted).toBe(false);
  });

  it('erkennt Vorschau-Abweichung (previewDrifted) und liefert autoritative A2-Termine', () => {
    const confirmed = structuredClone(DEMO_MONTAGE_PLAN);
    const draftJantt = toJantt(confirmed);
    // Simulate chart moving A +2 days WITHOUT cascading B/C
    draftJantt.tasks[0].start = '2027-01-12';
    draftJantt.tasks[0].end = '2027-01-15';

    const outcome = processChartCommit(draftJantt, confirmed);
    expect(outcome.ok).toBe(true);
    expect(outcome.changed).toBe(true);
    expect(outcome.previewDrifted).toBe(true);
    expect(outcome.plan?.tasks.find((t) => t.id === 'B')).toMatchObject({
      start: '2027-01-16',
      end: '2027-01-18'
    });
    expect(outcome.plan?.tasks.find((t) => t.id === 'C')).toMatchObject({
      start: '2027-01-19',
      end: '2027-01-21'
    });
  });

  it('blockiert Aufheben einer Terminsperre ohne allowLockChanges im Chart-Commit und Dialog', () => {
    const confirmed = structuredClone(DEMO_MONTAGE_PLAN);
    confirmed.tasks[1].locked = true;

    const draftJantt = toJantt(confirmed);
    draftJantt.tasks[1].locked = false;

    const chartDenied = processChartCommit(draftJantt, confirmed);
    expect(chartDenied.ok).toBe(false);
    expect(chartDenied.failure?.code).toBe('LOCKED_TASK_MODIFIED');

    const dialogDenied = processDialogSave(
      {
        mode: 'edit',
        task: { ...confirmed.tasks[1], locked: false },
        predecessorIds: ['A']
      },
      confirmed
    );
    expect(dialogDenied.ok).toBe(false);
    expect(dialogDenied.failure?.code).toBe('LOCKED_TASK_MODIFIED');

    const dialogAllowed = processDialogSave(
      {
        mode: 'edit',
        task: { ...confirmed.tasks[1], locked: false },
        predecessorIds: ['A']
      },
      confirmed,
      undefined,
      { allowLockChanges: true }
    );
    expect(dialogAllowed.ok).toBe(true);
    expect(dialogAllowed.plan?.tasks[1].locked).toBe(false);
  });

  it('erhält unveränderte Link-IDs bei Dialog-Speicherung und vergibt kollisionsfreie neue Aufgaben-IDs', () => {
    const confirmed = structuredClone(DEMO_MONTAGE_PLAN);
    const nextId = createNextTaskId(confirmed.tasks);
    expect(nextId).toBe('T-4');

    const outcome = processDialogSave(
      {
        mode: 'edit',
        task: structuredClone(confirmed.tasks[2]),
        predecessorIds: ['B', 'A']
      },
      confirmed
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.plan?.links.find((l) => l.source === 'A' && l.target === 'B')?.id).toBe('L1');
    expect(outcome.plan?.links.find((l) => l.source === 'B' && l.target === 'C')?.id).toBe('L2');
    expect(outcome.plan?.links.find((l) => l.source === 'A' && l.target === 'C')?.id).toBe('L3');
  });

  it('ersetzt die Aufgabe vollständig beim Dialog-Speichern, sodass geleerte Felder entfernt werden', () => {
    const confirmed: ProjectPlan = structuredClone(DEMO_MONTAGE_PLAN);
    confirmed.tasks[0] = {
      ...confirmed.tasks[0],
      assignee: 'Team Montage',
      estimatedCost: 5000,
      fields: { customTag: 'keep-me' }
    };

    const editedTask = structuredClone(confirmed.tasks[0]);
    delete editedTask.assignee;
    delete editedTask['estimatedCost'];

    const outcome = processDialogSave(
      {
        mode: 'edit',
        task: editedTask,
        predecessorIds: []
      },
      confirmed
    );

    expect(outcome.ok).toBe(true);
    expect(outcome.changed).toBe(true);
    const saved = outcome.plan?.tasks.find((t) => t.id === 'A')!;
    expect('assignee' in saved).toBe(false);
    expect('estimatedCost' in saved).toBe(false);
    expect(saved.fields?.['customTag']).toBe('keep-me');
  });
});
