import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdapterMappingError,
  fromJantt,
  toJantt,
  tryFromJantt
} from '../projects/ngx-jantt/src/lib/adapter/project-adapter.ts';

function samplePlan() {
  return {
    id: 'p-adapter',
    revision: 3,
    meta: { title: 'Adaptertest', start: '2027-01-10', end: '2027-01-29', defaultGapDays: 1 },
    categories: {
      bau: { label: 'Montage', color: '#13796C' },
      test: { label: 'Prüfung', color: '#365DC3' }
    },
    tasks: [
      {
        id: '01',
        title: 'Vorbereitung',
        start: '2027-01-10',
        end: '2027-01-11',
        category: 'bau',
        color: '#13796C',
        role: 'Bauleitung',
        assignee: 'Anna',
        fields: { aufwandPT: 2, kostenstelle: 'K-100' }
      },
      {
        id: '1',
        title: 'Montage',
        start: '2027-01-12',
        end: '2027-01-14',
        category: 'bau',
        color: '#13796C',
        role: 'Technik',
        assignee: 'Bernd',
        fields: { aufwandPT: 3, kostenstelle: 'K-200' }
      },
      {
        id: 'T3',
        title: 'Abnahme',
        start: '2027-01-15',
        end: '2027-01-16',
        category: 'test',
        color: '#365DC3',
        role: 'QS',
        locked: true,
        fields: { aufwandPT: 1 }
      }
    ],
    links: [
      { id: 'L-orig-1', source: '01', target: '1', type: 'FS', lagDays: 0 },
      { id: 'L-orig-2', source: '1', target: 'T3', type: 'FS', lagDays: 0 }
    ]
  };
}

test('A1.1 Hin- und Rückumwandlung ohne Bearbeitung erhält alle Fachdaten inkl. IDs "01" und "1"', () => {
  const original = samplePlan();
  const snapshotBefore = structuredClone(original);

  const jantt = toJantt(original);
  assert.deepEqual(original, snapshotBefore, 'Eingabeplan darf nicht mutiert werden');

  const roundTripped = fromJantt(jantt, original);
  assert.deepEqual(roundTripped.tasks.map((t) => t.id), ['01', '1', 'T3']);
  assert.equal(roundTripped.tasks[0].role, 'Bauleitung');
  assert.deepEqual(roundTripped.tasks[0].fields, { aufwandPT: 2, kostenstelle: 'K-100' });
  assert.equal(roundTripped.tasks[1].category, 'bau');
  assert.deepEqual(roundTripped.tasks[1].fields, { aufwandPT: 3, kostenstelle: 'K-200' });
  assert.equal(roundTripped.tasks[2].locked, true);
  assert.deepEqual(roundTripped.links, original.links);
});

test('A1.2 Farbwechsel an einer Aufgabe verändert keine zweite Aufgabe derselben Fachkategorie', () => {
  const original = samplePlan();
  const jantt = toJantt(original);

  // Separate display categories must be created for tasks with custom color
  assert.notEqual(jantt.tasks[0].category, jantt.tasks[1].category);
  assert.notEqual(jantt.tasks[0].category, 'bau');

  // Change color only on task "01"
  jantt.tasks[0].color = '#E11D48';
  jantt.categories[jantt.tasks[0].category].color = '#E11D48';

  const updated = fromJantt(jantt, original);
  assert.equal(updated.tasks[0].color, '#E11D48');
  assert.equal(updated.tasks[0].category, 'bau', 'Fachkategorie bleibt erhalten');
  assert.equal(updated.tasks[1].color, '#13796C', 'Zweite Aufgabe bleibt unverändert');
  assert.equal(updated.tasks[1].category, 'bau');
});

test('A1.3 Hinzufügen und Entfernen von Links erhält die IDs unveränderter Links', () => {
  const original = samplePlan();
  const jantt = toJantt(original);

  // Remove link 01->1, keep 1->T3, add 01->T3
  jantt.tasks[1].dependsOn = [];
  jantt.tasks[2].dependsOn = ['1', '01'];

  const updated = fromJantt(jantt, original, (src, tgt) => `NEW-${src}-${tgt}`);
  const kept = updated.links.find((l) => l.source === '1' && l.target === 'T3');
  const added = updated.links.find((l) => l.source === '01' && l.target === 'T3');
  const removed = updated.links.find((l) => l.source === '01' && l.target === '1');

  assert.equal(kept?.id, 'L-orig-2', 'Unveränderter Link behält seine ID');
  assert.equal(added?.id, 'NEW-01-T3', 'Neuer Link erhält ID über createLinkId');
  assert.equal(removed, undefined, 'Entfernter Link ist nicht mehr enthalten');
});

test('A1.4 dependsOn als Einzelwert, Liste und Beziehungsobjekt werden korrekt übersetzt', () => {
  const original = samplePlan();
  const jantt = toJantt(original);

  // Single string on task "1"
  jantt.tasks[1].dependsOn = '01';
  // Relationship object on task "T3"
  jantt.tasks[2].dependsOn = { id: '1', type: 'SS', lagDays: 2 };

  const updated = fromJantt(jantt, original);
  const link1 = updated.links.find((l) => l.source === '01' && l.target === '1');
  const link2 = updated.links.find((l) => l.source === '1' && l.target === 'T3');

  assert.equal(link1?.id, 'L-orig-1');
  assert.equal(link1?.type, 'FS');
  assert.equal(link1?.lagDays, 0);
  assert.equal(link2?.id, 'L-orig-2');
  assert.equal(link2?.type, 'SS');
  assert.equal(link2?.lagDays, 2);

  // Array mixing string and object
  jantt.tasks[2].dependsOn = ['01', { id: '1', type: 'FF', lag: -1 }];
  const updated2 = fromJantt(jantt, original);
  assert.equal(updated2.links.find((l) => l.source === '01' && l.target === 'T3')?.type, 'FS');
  assert.equal(updated2.links.find((l) => l.source === '1' && l.target === 'T3')?.type, 'FF');
  assert.equal(updated2.links.find((l) => l.source === '1' && l.target === 'T3')?.lagDays, -1);
});

test('A1.5 Fehlende oder mehrdeutige Zuordnungen werden nachvollziehbar abgelehnt', () => {
  const original = samplePlan();
  const jantt = toJantt(original);

  // Duplicate task ID in draft
  const dup = structuredClone(jantt);
  dup.tasks.push({ ...dup.tasks[0] });
  assert.throws(
    () => fromJantt(dup, original),
    (err) => err instanceof AdapterMappingError && err.code === 'AMBIGUOUS_MAPPING'
  );

  // Malformed dependency object without id
  const badDep = structuredClone(jantt);
  badDep.tasks[1].dependsOn = [{ type: 'FS' }];
  const res = tryFromJantt(badDep, original);
  assert.equal(res.ok, false);
  assert.equal(res.error?.code, 'AMBIGUOUS_MAPPING');
});

test('A1.6 Minimaler Plan ohne defaultGapDays und ohne Kategorien bleibt im Round-Trip unverändert', () => {
  const minimal = {
    id: 'p-min',
    revision: 1,
    meta: { title: 'Minimal', end: '2027-01-29' },
    tasks: [
      { id: 'A', title: 'Aufgabe A', start: '2027-01-10', end: '2027-01-11' },
      { id: 'B', title: 'Aufgabe B', start: '2027-01-12', end: '2027-01-13' }
    ],
    links: [{ id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 }]
  };

  const back = fromJantt(toJantt(minimal), minimal);
  assert.deepEqual(back.meta, minimal.meta, 'meta darf kein defaultGapDays hinzufügen');
  assert.equal(back.categories, undefined, 'categories darf nicht künstlich erzeugt werden');
  assert.deepEqual(back.tasks, minimal.tasks, 'tasks dürfen kein category:"general" erhalten');
  assert.deepEqual(back.links, minimal.links);
});

test('A1.7 Kleingeschriebene Link-Typen (ss, fs) bleiben im Round-Trip erhalten und ohne synthetische Kategorie-Lecks', () => {
  const plan = {
    id: 'p-lower',
    revision: 1,
    meta: { title: 'Lowercase', end: '2027-01-29' },
    tasks: [
      { id: 'A', title: 'A', start: '2027-01-10', end: '2027-01-11', category: 'ops' },
      { id: 'B', title: 'B', start: '2027-01-10', end: '2027-01-12', category: 'ops' }
    ],
    links: [
      { id: 'L1', source: 'A', target: 'B', type: 'ss', lagDays: 0 },
      { id: 'L2', source: 'A', target: 'B', type: 'fs', lagDays: 1 }
    ]
  };

  const jantt = toJantt(plan);
  const back = fromJantt(jantt, plan);
  assert.equal(back.categories, undefined, 'Synthetisierte Fallback-Kategorie darf nicht zurückfließen');
  assert.equal(back.links.find((l) => l.id === 'L1')?.type, 'SS');
  assert.equal(back.links.find((l) => l.id === 'L2')?.type, 'FS');
});

