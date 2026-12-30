import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalTestPlanStore, MemoryStorage } from '../src/persistence/local-plan-store.ts';
import {
  MONTAGE_PLAN_ID,
  PROJEKTPLAN_ID,
  createAllDemoPlans
} from '../src/demo/demo-plans.ts';

test('A4.1 Gespeicherter Plan übersteht Neuladen (neue Store-Instanz auf demselben Speicher)', async () => {
  const storage = new MemoryStorage();
  const store1 = new LocalTestPlanStore(createAllDemoPlans, storage);
  assert.equal(store1.isSimulated, true, 'Testadapter muss klar als Simulation gekennzeichnet sein');

  const loaded = await store1.load(MONTAGE_PLAN_ID);
  assert.equal(loaded.ok, true);
  const edited = structuredClone(loaded.value);
  edited.tasks[0].start = '2027-01-12';
  edited.tasks[0].end = '2027-01-15';

  const saved = await store1.save(edited, 1);
  assert.equal(saved.ok, true);
  assert.equal(saved.value.revision, 2);
  assert.equal(saved.value.tasks.find((t) => t.id === 'B').start, '2027-01-16');

  // Simulate full browser reload with a brand-new adapter instance reading the same storage
  const store2 = new LocalTestPlanStore(createAllDemoPlans, storage);
  const reloaded = await store2.load(MONTAGE_PLAN_ID);
  assert.equal(reloaded.ok, true);
  assert.equal(reloaded.value.revision, 2);
  assert.equal(reloaded.value.tasks.find((t) => t.id === 'A').start, '2027-01-12');
  assert.equal(reloaded.value.tasks.find((t) => t.id === 'C').end, '2027-01-21');
});

test('A4.2 Zwei konkurrierende Schreibversuche auf derselben Version: veraltete Version überschreibt keine neuere', async () => {
  const storage = new MemoryStorage();
  const store = new LocalTestPlanStore(createAllDemoPlans, storage);

  const userA = (await store.load(MONTAGE_PLAN_ID)).value;
  const userB = (await store.load(MONTAGE_PLAN_ID)).value;

  userA.tasks[0].title = 'Montage durch A';
  userB.tasks[0].title = 'Montage durch B';

  const saveA = await store.save(userA, 1);
  assert.equal(saveA.ok, true);
  assert.equal(saveA.value.revision, 2);

  // User B still sends expectedRevision 1 -> must fail with VERSION_CONFLICT
  const saveB = await store.save(userB, 1);
  assert.equal(saveB.ok, false);
  assert.equal(saveB.error.kind, 'VERSION_CONFLICT');
  assert.equal(saveB.error.serverPlan.revision, 2);
  assert.equal(saveB.error.serverPlan.tasks[0].title, 'Montage durch A');
  assert.equal(saveB.error.localDraft.tasks[0].title, 'Montage durch B');

  // Persisted plan must still hold User A's committed change
  const current = (await store.load(MONTAGE_PLAN_ID)).value;
  assert.equal(current.tasks[0].title, 'Montage durch A');
  assert.equal(current.revision, 2);
});

test('A4.3 Abgelehnte Speicherversuche (FORBIDDEN / RULE_VIOLATION) lassen gesamten Plan unberührt', async () => {
  const storage = new MemoryStorage();
  const store = new LocalTestPlanStore(createAllDemoPlans, storage);
  const initial = (await store.load(PROJEKTPLAN_ID)).value;

  // Simulated 403 Forbidden
  store.setFaultMode('forbidden');
  const draft1 = structuredClone(initial);
  draft1.tasks[0].title = 'Unzulässige Änderung';
  const rForbidden = await store.save(draft1, 1);
  assert.equal(rForbidden.ok, false);
  assert.equal(rForbidden.error.kind, 'FORBIDDEN');

  // Real rule violation (cycle)
  store.setFaultMode('normal');
  const draftCycle = structuredClone(initial);
  draftCycle.links.push({ id: 'L-BAD', source: 'AP8', target: 'AP1', type: 'FS', lagDays: 0 });
  const rRule = await store.save(draftCycle, 1);
  assert.equal(rRule.ok, false);
  assert.equal(rRule.error.kind, 'RULE_VIOLATION');

  const unchanged = (await store.load(PROJEKTPLAN_ID)).value;
  assert.deepEqual(unchanged, initial);
  assert.equal(unchanged.tasks.length, 8);
  assert.equal(unchanged.meta.end, '2027-02-19');
});

test('A4.3b Speicheradapter lehnt nicht unterstützte Pläne (SS, Versatz, Kalender, defaultGapDays != 1) ab', async () => {
  const storage = new MemoryStorage();
  const store = new LocalTestPlanStore(createAllDemoPlans, storage);
  const initial = (await store.load(MONTAGE_PLAN_ID)).value;

  const ssDraft = structuredClone(initial);
  ssDraft.links[0].type = 'SS';
  const rSs = await store.save(ssDraft, 1);
  assert.equal(rSs.ok, false);
  assert.equal(rSs.error.kind, 'RULE_VIOLATION');
  assert.equal(rSs.error.code, 'UNSUPPORTED_FEATURE');

  const gapDraft = structuredClone(initial);
  gapDraft.meta.defaultGapDays = 2;
  const rGap = await store.save(gapDraft, 1);
  assert.equal(rGap.ok, false);
  assert.equal(rGap.error.code, 'UNSUPPORTED_FEATURE');

  // Existing unsupported read-only plan cannot be overwritten either
  const roPlan = (await store.load('plan-mit-sonderregeln')).value;
  roPlan.tasks[0].title = 'Darf nicht gespeichert werden';
  const rRo = await store.save(roPlan, 1);
  assert.equal(rRo.ok, false);
  assert.equal(rRo.error.code, 'UNSUPPORTED_FEATURE');
});

