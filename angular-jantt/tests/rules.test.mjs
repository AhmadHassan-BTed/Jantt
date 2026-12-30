import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkProject,
  inspectPlanSupport,
  resolveProjectSchedule
} from '../projects/ngx-jantt/src/lib/rules/schedule-rules.ts';
import { checkPlan, resolvePlanSchedule } from '../src/plan.ts';
import { toJantt } from '../projects/ngx-jantt/src/lib/adapter/project-adapter.ts';

function montageProject() {
  return {
    id: 'linie-04',
    revision: 1,
    meta: { title: 'Inbetriebnahme', start: '2027-01-10', end: '2027-01-29', defaultGapDays: 1 },
    tasks: [
      { id: 'A', title: 'Montage', start: '2027-01-10', end: '2027-01-13', category: 'bau' },
      { id: 'B', title: 'Probelauf', start: '2027-01-14', end: '2027-01-16', category: 'test' },
      { id: 'C', title: 'Endabnahme', start: '2027-01-17', end: '2027-01-19', category: 'abnahme' },
      { id: 'D', title: 'Doku (unabhängig)', start: '2027-01-11', end: '2027-01-12', category: 'test' }
    ],
    links: [
      { id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 },
      { id: 'L2', source: 'B', target: 'C', type: 'FS', lagDays: 0 }
    ]
  };
}

test('A2.1 Vorwärtsverschiebung betrifft nur abhängige Nachfolger, Eingabedaten bleiben unverändert', () => {
  const confirmed = montageProject();
  const candidate = structuredClone(confirmed);
  candidate.tasks[0].start = '2027-01-12';
  candidate.tasks[0].end = '2027-01-15';
  const candidateBefore = structuredClone(candidate);

  const res = checkProject(candidate, confirmed);
  assert.equal(res.ok, true, res.reason);
  assert.deepEqual(candidate, candidateBefore, 'Eingabeplan darf nicht mutiert werden');

  const byId = new Map(res.plan.tasks.map((t) => [t.id, t]));
  assert.equal(byId.get('B').start, '2027-01-16');
  assert.equal(byId.get('B').end, '2027-01-18');
  assert.equal(byId.get('C').start, '2027-01-19');
  assert.equal(byId.get('C').end, '2027-01-21');
  assert.equal(byId.get('D').start, '2027-01-11', 'Unabhängige Aufgabe darf nicht wandern');
  assert.equal(byId.get('D').end, '2027-01-12');
});

test('A2.2 Mehrere Vorgänger erzwingen spätesten Folgestart unter Erhalt der Dauer', () => {
  const plan = {
    id: 'multi-pred',
    revision: 1,
    meta: { end: '2027-02-10' },
    tasks: [
      { id: 'P1', title: 'Vorgänger 1', start: '2027-01-10', end: '2027-01-12' },
      { id: 'P2', title: 'Vorgänger 2', start: '2027-01-10', end: '2027-01-18' },
      { id: 'S', title: 'Nachfolger', start: '2027-01-13', end: '2027-01-15' }
    ],
    links: [
      { id: 'L1', source: 'P1', target: 'S', type: 'FS', lagDays: 0 },
      { id: 'L2', source: 'P2', target: 'S', type: 'FS', lagDays: 0 }
    ]
  };

  const res = checkProject(plan);
  assert.equal(res.ok, true, res.reason);
  const succ = res.plan.tasks.find((t) => t.id === 'S');
  assert.equal(succ.start, '2027-01-19');
  assert.equal(succ.end, '2027-01-21', 'Dauer von 3 Kalendertagen bleibt erhalten');
});

test('A2.3 Gesperrte Aufgabe: direkte Änderung und Verschiebung durch Vorgänger werden abgelehnt', () => {
  const confirmed = montageProject();
  confirmed.tasks[1].locked = true;

  // Direct move of locked task
  const directEdit = structuredClone(confirmed);
  directEdit.tasks[1].start = '2027-01-15';
  directEdit.tasks[1].end = '2027-01-17';
  const r1 = checkProject(directEdit, confirmed);
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 'LOCKED_TASK_MODIFIED');

  // Predecessor pushes into locked successor
  const pushed = structuredClone(confirmed);
  pushed.tasks[0].start = '2027-01-12';
  pushed.tasks[0].end = '2027-01-15';
  const r2 = checkProject(pushed, confirmed);
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'LOCKED_TASK_CONFLICT');
});

test('A2.4 Zyklus, ungültiges Datum, fehlender Vorgänger und Host-Regel liefern stabile Fehlercodes', () => {
  const base = montageProject();

  // Cycle
  const cyclic = structuredClone(base);
  cyclic.links.push({ id: 'L3', source: 'C', target: 'A', type: 'FS', lagDays: 0 });
  const rCycle = checkProject(cyclic, base);
  assert.equal(rCycle.ok, false);
  assert.equal(rCycle.code, 'CYCLE_DETECTED');

  // Invalid date
  const badDate = structuredClone(base);
  badDate.tasks[0].end = '2027-02-30';
  const rDate = checkProject(badDate, base);
  assert.equal(rDate.ok, false);
  assert.equal(rDate.code, 'INVALID_DATE');

  // Missing predecessor
  const missing = structuredClone(base);
  missing.links.push({ id: 'L4', source: 'GHOST', target: 'C', type: 'FS', lagDays: 0 });
  const rMissing = checkProject(missing, base);
  assert.equal(rMissing.ok, false);
  assert.equal(rMissing.code, 'MISSING_PREDECESSOR');

  // Custom host rule
  const rRule = checkProject(base, base, () => 'Freitagssperre aktiv');
  assert.equal(rRule.ok, false);
  assert.equal(rRule.code, 'CUSTOM_RULE_REJECTED');
  assert.equal(rRule.reason, 'Freitagssperre aktiv');
});

test('A2.5 Nicht unterstützte Beziehungstypen, Versatz und Kalender melden Lesemodus-Begründung', () => {
  const unsupported = montageProject();
  unsupported.links[0].type = 'SS';
  unsupported.links[1].lagDays = 2;
  unsupported.meta.useWorkingDays = true;

  const support = inspectPlanSupport(unsupported);
  assert.equal(support.supported, false);
  assert.equal(support.readOnlyReasons.length, 3);
});

test('A2.6 Identische Ergebnisse zwischen Paket-API (checkProject) und Beispiel-API (checkPlan)', () => {
  const ids = Array.from({ length: 30 }, (_, i) => String(30 - i));
  const project = {
    id: 'parity-30',
    revision: 1,
    meta: { title: 'Parität', end: '2027-01-29', defaultGapDays: 1 },
    tasks: ids.map((id) => ({
      id,
      title: `Task ${id}`,
      start: '2026-12-01',
      end: '2026-12-02',
      category: 'c'
    })),
    links: ids.slice(1).map((id, i) => ({
      id: `L${i + 1}`,
      source: ids[i],
      target: id,
      type: 'FS',
      lagDays: 0
    }))
  };

  const reversedProject = { ...project, tasks: [...project.tasks].reverse() };
  const pkgResult = checkProject(reversedProject);
  const pkgResolved = resolveProjectSchedule(reversedProject);

  const legacyJantt = toJantt(reversedProject);
  const legacyResolved = resolvePlanSchedule(legacyJantt);
  const legacyCheck = checkPlan(legacyResolved);

  assert.equal(pkgResult.ok, true);
  assert.equal(legacyCheck.ok, true);
  assert.deepEqual(
    pkgResolved.tasks.map((t) => [t.id, t.start, t.end]),
    legacyResolved.tasks.map((t) => [t.id, t.start, t.end]),
    'Paket und Beispiel liefern exakt identische Termine und Zeilenfolge'
  );
  assert.equal(pkgResolved.tasks.find((t) => t.id === '1').end, '2027-01-29');
});

test('A2.7 checkPlan und checkProject(autoResolve:false) lehnen verletzte FS-Abhängigkeiten ab', () => {
  const violated = montageProject();
  violated.tasks[1].start = '2027-01-10';
  violated.tasks[1].end = '2027-01-12';

  const legacyRes = checkPlan(violated);
  assert.equal(legacyRes.ok, false, 'checkPlan muss verletzte Abhängigkeit ablehnen');
  assert.equal(legacyRes.code, 'DEPENDENCY_VIOLATED');

  const strictRes = checkProject(violated, undefined, undefined, { autoResolve: false });
  assert.equal(strictRes.ok, false);
  assert.equal(strictRes.code, 'DEPENDENCY_VIOLATED');
});

test('A2.8 Abweichendes defaultGapDays (!== 1) und nicht unterstützte Links werden abgelehnt bzw. als Lesemodus erkannt', () => {
  const gapPlan = montageProject();
  gapPlan.meta.defaultGapDays = 2;

  const support = inspectPlanSupport(gapPlan);
  assert.equal(support.supported, false);
  assert.ok(support.readOnlyReasons.some((r) => r.includes('defaultGapDays')));

  const checkGap = checkProject(gapPlan);
  assert.equal(checkGap.ok, false);
  assert.equal(checkGap.code, 'UNSUPPORTED_FEATURE');

  const ssPlan = montageProject();
  ssPlan.links[0].type = 'SS';
  const checkSs = checkProject(ssPlan);
  assert.equal(checkSs.ok, false);
  assert.equal(checkSs.code, 'UNSUPPORTED_FEATURE');
});

test('A2.9 Sperrstatus (locked) darf ohne allowLockChanges nicht aufgehoben oder gesetzt werden', () => {
  const confirmed = montageProject();
  confirmed.tasks[1].locked = true;

  const unlockedAttempt = structuredClone(confirmed);
  unlockedAttempt.tasks[1].locked = false;

  const denied = checkProject(unlockedAttempt, confirmed);
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'LOCKED_TASK_MODIFIED');

  const allowed = checkProject(unlockedAttempt, confirmed, undefined, { allowLockChanges: true });
  assert.equal(allowed.ok, true, allowed.reason);
});

test('A2.10 Umbenennen oder Ändern von A verschiebt keine unabhängige, vorab überlappende Kette (X -> Y)', () => {
  const confirmed = {
    id: 'unrelated-overlap',
    revision: 1,
    meta: { end: '2027-04-30' },
    tasks: [
      { id: 'A', title: 'Montage', start: '2027-03-01', end: '2027-03-03' },
      { id: 'X', title: 'Vorlauf', start: '2027-03-05', end: '2027-03-10' },
      { id: 'Y', title: 'Abgeschlossen', start: '2027-03-08', end: '2027-03-09', status: 'completed' }
    ],
    links: [{ id: 'LXY', source: 'X', target: 'Y', type: 'FS', lagDays: 0 }]
  };

  // Rename only A -> X and Y must remain completely untouched
  const renamedA = structuredClone(confirmed);
  renamedA.tasks[0].title = 'Montage umbenannt';
  const rRename = checkProject(renamedA, confirmed);
  assert.equal(rRename.ok, true, rRename.reason);
  const yAfterRename = rRename.plan.tasks.find((t) => t.id === 'Y');
  assert.equal(yAfterRename.start, '2027-03-08');
  assert.equal(yAfterRename.end, '2027-03-09');

  // Move X -> now Y IS in the affected subgraph and shifts forward
  const movedX = structuredClone(confirmed);
  movedX.tasks[1].end = '2027-03-12';
  const rMoveX = checkProject(movedX, confirmed);
  assert.equal(rMoveX.ok, true, rMoveX.reason);
  const yAfterMoveX = rMoveX.plan.tasks.find((t) => t.id === 'Y');
  assert.equal(yAfterMoveX.start, '2027-03-13');
  assert.equal(yAfterMoveX.end, '2027-03-14');
});

test('A2.11 Bereits verspätete Projekte erlauben Umbenennen anderer Aufgaben und Verkürzen der späten Aufgabe', () => {
  const confirmed = {
    id: 'late-project',
    revision: 1,
    meta: { end: '2027-01-29' },
    tasks: [
      { id: 'A', title: 'Früh', start: '2027-01-10', end: '2027-01-15' },
      { id: 'LATE', title: 'Verspätet', start: '2027-01-25', end: '2027-02-10' }
    ],
    links: []
  };

  // Rename unrelated task A -> allowed
  const renameA = structuredClone(confirmed);
  renameA.tasks[0].title = 'Früh (neu)';
  const rRename = checkProject(renameA, confirmed);
  assert.equal(rRename.ok, true, rRename.reason);

  // Shorten LATE from 2027-02-10 to 2027-02-05 (still > 2027-01-29) -> allowed
  const shortenLate = structuredClone(confirmed);
  shortenLate.tasks[1].end = '2027-02-05';
  const rShorten = checkProject(shortenLate, confirmed);
  assert.equal(rShorten.ok, true, rShorten.reason);

  // Extend LATE further from 2027-02-10 to 2027-02-12 -> rejected
  const extendLate = structuredClone(confirmed);
  extendLate.tasks[1].end = '2027-02-12';
  const rExtend = checkProject(extendLate, confirmed);
  assert.equal(rExtend.ok, false);
  assert.equal(rExtend.code, 'PROJECT_END_EXCEEDED');

  // Push on-time task A past meta.end -> rejected
  const pushOnTime = structuredClone(confirmed);
  pushOnTime.tasks[0].end = '2027-02-02';
  const rPush = checkProject(pushOnTime, confirmed);
  assert.equal(rPush.ok, false);
  assert.equal(rPush.code, 'PROJECT_END_EXCEEDED');
});

test('A2.12 Aufgaben mit Uhrzeit werden als UNSUPPORTED_FEATURE (Lesemodus) erkannt, echte Fehldaten bleiben INVALID_DATE', () => {
  const withTime = montageProject();
  withTime.tasks[0].start = '2027-01-10T08:00';
  const support = inspectPlanSupport(withTime, 'de');
  assert.equal(support.supported, false);
  assert.ok(support.readOnlyReasons.some((r) => r.includes('Uhrzeit')));

  const checkTime = checkProject(withTime);
  assert.equal(checkTime.ok, false);
  assert.equal(checkTime.code, 'UNSUPPORTED_FEATURE');

  const invalid = montageProject();
  invalid.tasks[0].end = '2027-02-30';
  const checkInvalid = checkProject(invalid);
  assert.equal(checkInvalid.ok, false);
  assert.equal(checkInvalid.code, 'INVALID_DATE');
});

test('A2.13 Löschen einer gesperrten Aufgabe wird von checkProject abgelehnt', () => {
  const confirmed = montageProject();
  confirmed.tasks[1].locked = true;

  const deletedLocked = structuredClone(confirmed);
  deletedLocked.tasks = deletedLocked.tasks.filter((t) => t.id !== 'B');
  deletedLocked.links = [];

  const res = checkProject(deletedLocked, confirmed);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'LOCKED_TASK_MODIFIED');
  assert.deepEqual(res.affectedTaskIds, ['B']);
});

test('A2.14 Lokalisierung (locale: en) liefert englische Prüf- und Lesemodus-Meldungen', () => {
  const withTime = montageProject();
  withTime.tasks[0].start = '2027-01-10T08:00';
  const supportEn = inspectPlanSupport(withTime, 'en');
  assert.equal(supportEn.supported, false);
  assert.ok(supportEn.readOnlyReasons[0].includes('read-only'));

  const cyclic = montageProject();
  cyclic.links.push({ id: 'L3', source: 'C', target: 'A', type: 'FS', lagDays: 0 });
  const checkEn = checkProject(cyclic, montageProject(), undefined, { locale: 'en' });
  assert.equal(checkEn.ok, false);
  assert.equal(checkEn.code, 'CYCLE_DETECTED');
  assert.ok(checkEn.reason?.includes('Circular dependency'));
});

test('A2.15 Entsperren + Verschieben in einem Schritt ist mit allowLockChanges erlaubt; neu gesperrte Aufgabe ohne Recht wird abgelehnt', () => {
  const confirmed = montageProject();
  confirmed.tasks[1].locked = true;

  // Unlock + reschedule in one save with allowLockChanges: true -> allowed
  const unlockAndMove = structuredClone(confirmed);
  unlockAndMove.tasks[1].locked = false;
  unlockAndMove.tasks[1].start = '2027-01-15';
  unlockAndMove.tasks[1].end = '2027-01-17';
  const rAllowed = checkProject(unlockAndMove, confirmed, undefined, { allowLockChanges: true });
  assert.equal(rAllowed.ok, true, rAllowed.reason);

  // Creating a new locked task without permission -> rejected
  const createLocked = structuredClone(montageProject());
  createLocked.tasks.push({
    id: 'NEW_LOCKED',
    title: 'Gesperrt neu',
    start: '2027-01-12',
    end: '2027-01-13',
    locked: true
  });
  const rDenied = checkProject(createLocked, montageProject(), undefined, { allowLockChanges: false });
  assert.equal(rDenied.ok, false);
  assert.equal(rDenied.code, 'LOCKED_TASK_MODIFIED');
});

test('A2.16 BFS in computeAffectedTaskIds stoppt an gesperrten Aufgaben und verschiebt deren vorab überlappende Nachfolger nicht', () => {
  const confirmed = {
    id: 'locked-barrier',
    revision: 1,
    meta: { end: '2027-02-10' },
    tasks: [
      { id: 'A', title: 'A', start: '2027-01-10', end: '2027-01-13' },
      { id: 'B', title: 'B (gesperrt)', start: '2027-01-14', end: '2027-01-16', locked: true },
      { id: 'C', title: 'C (vorab überlappend)', start: '2027-01-15', end: '2027-01-17' }
    ],
    links: [
      { id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 },
      { id: 'L2', source: 'B', target: 'C', type: 'FS', lagDays: 0 }
    ]
  };

  // Shorten A -> B does not move, so C must remain pinned at 2027-01-15..2027-01-17
  const shortenedA = structuredClone(confirmed);
  shortenedA.tasks[0].end = '2027-01-12';
  const res = checkProject(shortenedA, confirmed);
  assert.equal(res.ok, true, res.reason);
  const taskC = res.plan.tasks.find((t) => t.id === 'C');
  assert.equal(taskC.start, '2027-01-15');
  assert.equal(taskC.end, '2027-01-17');
});

