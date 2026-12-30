import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, demoPlan, resolvePlanSchedule } from '../src/plan.ts';

test('Bestandstest 1: Standard-Montageplan ist gültig', () => {
  const plan = demoPlan();
  const result = checkPlan(plan);
  assert.equal(result.ok, true, result.reason);
});

test('Bestandstest 2: Montage +2 Tage verschiebt Probelauf (16.-18.01.) und Endabnahme (19.-21.01.)', () => {
  const plan = demoPlan();
  const shifted = {
    ...plan,
    tasks: plan.tasks.map((t) =>
      t.id === 'A' ? { ...t, start: '2027-01-12', end: '2027-01-15' } : { ...t }
    )
  };
  const resolved = resolvePlanSchedule(shifted);
  const result = checkPlan(resolved);
  assert.equal(result.ok, true, result.reason);
  const probelauf = resolved.tasks.find((t) => t.id === 'B');
  const endabnahme = resolved.tasks.find((t) => t.id === 'C');
  assert.equal(probelauf.start, '2027-01-16');
  assert.equal(probelauf.end, '2027-01-18');
  assert.equal(endabnahme.start, '2027-01-19');
  assert.equal(endabnahme.end, '2027-01-21');
});

test('Bestandstest 3: Zyklus (Endabnahme als Vorgänger der Montage) wird abgelehnt', () => {
  const plan = demoPlan();
  const cyclic = {
    ...plan,
    tasks: plan.tasks.map((t) => (t.id === 'A' ? { ...t, dependsOn: ['C'] } : { ...t }))
  };
  const result = checkPlan(cyclic);
  assert.equal(result.ok, false);
});

test('Bestandstest 4: Überschreitung des Projektendes 29.01.2027 wird abgelehnt', () => {
  const plan = demoPlan();
  const late = {
    ...plan,
    tasks: plan.tasks.map((t) =>
      t.id === 'C' ? { ...t, start: '2027-01-28', end: '2027-01-31' } : { ...t }
    )
  };
  const result = checkPlan(late);
  assert.equal(result.ok, false);
});

test('Bestandstest 5: Fehlender Vorgänger wird abgelehnt', () => {
  const plan = demoPlan();
  const dangling = {
    ...plan,
    tasks: plan.tasks.map((t) => (t.id === 'B' ? { ...t, dependsOn: ['UNBEKANNT'] } : { ...t }))
  };
  const result = checkPlan(dangling);
  assert.equal(result.ok, false);
});
