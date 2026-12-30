import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, resolvePlanSchedule } from '../src/plan.ts';

function buildChain(ids, metaEnd = '2027-01-29') {
  const tasks = ids.map((id, index) => ({
    id,
    label: `Aufgabe ${id}`,
    category: 'kette',
    start: '2026-12-01',
    end: '2026-12-02',
    ...(index > 0 ? { dependsOn: [ids[index - 1]] } : {})
  }));
  return {
    meta: { title: 'Terminkette 30', end: metaEnd, defaultGapDays: 1 },
    categories: { kette: { label: 'Kette', color: '#2563EB' } },
    tasks
  };
}

function reverseOrder(plan) {
  return { ...plan, tasks: [...plan.tasks].reverse() };
}

function mixedOrder(plan) {
  // Deterministic non-topological shuffle that reverses many adjacent links
  const evens = [];
  const odds = [];
  plan.tasks.forEach((t, idx) => {
    if (idx % 2 === 0) evens.push(t);
    else odds.push(t);
  });
  return { ...plan, tasks: [...odds.reverse(), ...evens.reverse()] };
}

const alphaDescIds = Array.from({ length: 30 }, (_, i) => `N${30 - i}`);
const numericDescIds = Array.from({ length: 30 }, (_, i) => String(30 - i));

function assertChainValid(plan, lastId) {
  const resolved = resolvePlanSchedule(plan);
  const check = checkPlan(resolved);
  assert.equal(check.ok, true, `Erwartet gültigen Plan, erhielt: ${check.reason ?? 'unbekannt'}`);
  const last = resolved.tasks.find((t) => t.id === lastId);
  assert.ok(last, `Endaufgabe ${lastId} muss vorhanden sein`);
  assert.equal(last.start, '2027-01-28', `Endaufgabe ${lastId} muss am 2027-01-28 starten`);
  assert.equal(last.end, '2027-01-29', `Endaufgabe ${lastId} muss am 2027-01-29 enden`);
}

test('1. 30 Aufgaben N30..N1 in normaler Eingabefolge enden am 29.01.2027', () => {
  assertChainValid(buildChain(alphaDescIds), 'N1');
});

test('2. 30 Aufgaben N30..N1 in umgekehrter Eingabefolge enden am 29.01.2027', () => {
  assertChainValid(reverseOrder(buildChain(alphaDescIds)), 'N1');
});

test('3. 30 Aufgaben N30..N1 in gemischter Eingabefolge enden am 29.01.2027', () => {
  assertChainValid(mixedOrder(buildChain(alphaDescIds)), 'N1');
});

test('4. 30 Aufgaben 30..1 in normaler Eingabefolge enden am 29.01.2027', () => {
  assertChainValid(buildChain(numericDescIds), '1');
});

test('5. 30 Aufgaben 30..1 in umgekehrter Eingabefolge enden am 29.01.2027', () => {
  assertChainValid(reverseOrder(buildChain(numericDescIds)), '1');
});

test('6. 30 Aufgaben 30..1 in gemischter Eingabefolge enden am 29.01.2027', () => {
  assertChainValid(mixedOrder(buildChain(numericDescIds)), '1');
});

test('7. Zweiter Plan mit Endtermin 19.02.2027 wird anhand meta.end akzeptiert', () => {
  const secondPlan = {
    meta: { title: 'Projektplan 8 AP', end: '2027-02-19', defaultGapDays: 1 },
    categories: { ap: { label: 'Arbeitspaket', color: '#059669' } },
    tasks: [
      { id: 'AP1', label: 'Start', category: 'ap', start: '2027-01-11', end: '2027-01-15' },
      { id: 'AP8', label: 'Pilot und Freigabe', category: 'ap', start: '2027-02-15', end: '2027-02-19', dependsOn: ['AP1'] }
    ]
  };
  const resolved = resolvePlanSchedule(secondPlan);
  const check = checkPlan(resolved);
  assert.equal(check.ok, true, `Plan bis 19.02.2027 muss akzeptiert werden: ${check.reason ?? ''}`);
});

test('8. Zwei Aufgaben ab 01.12.2026 mit Endgrenze 03.12.2026 werden abgelehnt', () => {
  const tightPlan = buildChain(['N30', 'N29'], '2026-12-03');
  const resolved = resolvePlanSchedule(tightPlan);
  const check = checkPlan(resolved);
  assert.equal(check.ok, false, 'Überschreitung von meta.end 2026-12-03 muss abgelehnt werden');
});
