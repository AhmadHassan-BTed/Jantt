import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalTestPlanStore, MemoryStorage } from '../src/persistence/local-plan-store.ts';
import { PlanStateController } from '../src/state/plan-state.ts';
import {
  MONTAGE_PLAN_ID,
  PROJEKTPLAN_ID,
  createAllDemoPlans
} from '../src/demo/demo-plans.ts';

test('A4.4 Versionskonflikt lädt Serverstand und erhält eigenen Entwurf zum Vergleich', async () => {
  const store = new LocalTestPlanStore(createAllDemoPlans, new MemoryStorage());
  const state = new PlanStateController(store);
  await state.loadPlan(MONTAGE_PLAN_ID);

  store.setFaultMode('version_conflict');
  const draft = structuredClone(state.getState().confirmedPlan);
  draft.tasks[0].title = 'Mein Entwurf';

  const saved = await state.saveDraft(draft);
  assert.equal(saved, false);
  const snap = state.getState();
  assert.ok(snap.conflict, 'Konfliktzustand muss gesetzt sein');
  assert.equal(snap.conflict.serverPlan.revision, 2);
  assert.equal(snap.conflict.localDraft.tasks[0].title, 'Mein Entwurf');
  assert.equal(snap.confirmedPlan.revision, 2);

  // Choosing to keep server version clears conflict
  state.keepServerVersion();
  assert.equal(state.getState().conflict, null);
  assert.equal(state.getState().confirmedPlan.revision, 2);
});

test('A4.5 Nach Zeitüberschreitung prüft der Client zuerst den Speicherstand (keine Doppelspeicherung)', async () => {
  const store = new LocalTestPlanStore(createAllDemoPlans, new MemoryStorage());
  const state = new PlanStateController(store);
  await state.loadPlan(MONTAGE_PLAN_ID);

  // Case A: Server actually committed before connection dropped
  store.setFaultMode('connection_lost_committed');
  const draft = structuredClone(state.getState().confirmedPlan);
  draft.tasks[0].title = 'Bereits gespeichert';
  await state.saveDraft(draft);

  assert.equal(store.getSaveCallCount(), 1);
  assert.ok(state.getState().uncertainSave);

  const recovery = await state.verifyAndRecoverAfterTimeout();
  assert.equal(recovery, 'already_saved');
  assert.equal(store.getSaveCallCount(), 1, 'Kein zweiter Schreibaufruf bei bereits gespeichertem Stand');
  assert.equal(state.getState().confirmedPlan.revision, 2);
  assert.equal(state.getState().confirmedPlan.tasks[0].title, 'Bereits gespeichert');

  // Case B: Server did NOT commit before connection dropped -> safe retry succeeds once
  store.setFaultMode('connection_lost_uncommitted');
  const draft2 = structuredClone(state.getState().confirmedPlan);
  draft2.tasks[0].title = 'Zweiter Versuch';
  await state.saveDraft(draft2);
  assert.equal(store.getSaveCallCount(), 2);

  const recovery2 = await state.verifyAndRecoverAfterTimeout();
  assert.equal(recovery2, 'retried_ok');
  assert.equal(store.getSaveCallCount(), 3);
  assert.equal(state.getState().confirmedPlan.revision, 3);
  assert.equal(state.getState().confirmedPlan.tasks[0].title, 'Zweiter Versuch');
});

test('A4.6 Verspätete Antwort nach Projektwechsel überschreibt das neu geladene Projekt nicht', async () => {
  const baseStore = new LocalTestPlanStore(createAllDemoPlans, new MemoryStorage());
  let resolveSlowLoad;
  const delayedAdapter = {
    isSimulated: true,
    load(id) {
      if (id === MONTAGE_PLAN_ID) {
        return new Promise((resolve) => {
          resolveSlowLoad = async () => resolve(await baseStore.load(id));
        });
      }
      return baseStore.load(id);
    },
    save(plan, rev) {
      return baseStore.save(plan, rev);
    }
  };

  const state = new PlanStateController(delayedAdapter);
  const p1 = state.loadPlan(MONTAGE_PLAN_ID);
  const p2 = state.loadPlan(PROJEKTPLAN_ID);
  await p2;
  assert.equal(state.getState().confirmedPlan.id, PROJEKTPLAN_ID);

  // Now resolve the stale first request
  await resolveSlowLoad();
  await p1;
  assert.equal(
    state.getState().confirmedPlan.id,
    PROJEKTPLAN_ID,
    'Veraltete Antwort darf aktuelles Projekt nicht überschreiben'
  );
});

test('A4.7 Projektwechsel während laufendem Speichervorgang lässt saving nicht hängen', async () => {
  const baseStore = new LocalTestPlanStore(createAllDemoPlans, new MemoryStorage());
  let releaseSave;
  const slowSaveAdapter = {
    isSimulated: true,
    load: (id) => baseStore.load(id),
    save: (plan, rev) =>
      new Promise((resolve) => {
        releaseSave = async () => resolve(await baseStore.save(plan, rev));
      })
  };

  const state = new PlanStateController(slowSaveAdapter);
  await state.loadPlan(MONTAGE_PLAN_ID);
  const draft = structuredClone(state.getState().confirmedPlan);
  draft.tasks[0].title = 'Langsames Speichern';

  const pendingSave = state.saveDraft(draft);
  assert.equal(state.getState().saving, true);

  // Switch to another project while save is still in-flight
  await state.loadPlan(PROJEKTPLAN_ID);
  assert.equal(state.getState().saving, false, 'Projektwechsel muss saving sofort zurücksetzen');
  assert.equal(state.getState().confirmedPlan.id, PROJEKTPLAN_ID);

  // Stale save finally resolves -> saving must stay false and new plan stays active
  await releaseSave();
  await pendingSave;
  assert.equal(state.getState().saving, false);
  assert.equal(state.getState().confirmedPlan.id, PROJEKTPLAN_ID);
});

test('A4.8 Timeout-Prüfung erkennt reine Notiz-Änderungen (kein falsches already_saved)', async () => {
  const store = new LocalTestPlanStore(createAllDemoPlans, new MemoryStorage());
  const state = new PlanStateController(store);
  await state.loadPlan(MONTAGE_PLAN_ID);

  store.setFaultMode('connection_lost_uncommitted');
  const draft = structuredClone(state.getState().confirmedPlan);
  draft.notes = [{ id: 'n1', title: 'Neu', content: 'Unbestätigte Notiz', updatedAt: '2027-01-10 10:00' }];

  const ok = await state.saveDraft(draft);
  assert.equal(ok, false);
  assert.ok(state.getState().uncertainSave);

  const outcome = await state.verifyAndRecoverAfterTimeout();
  assert.equal(outcome, 'retried_ok', 'Nicht gespeicherte Notiz darf nicht als already_saved verworfen werden');
  assert.equal(state.getState().confirmedPlan.notes?.length, 1);
});

test('A4.9 overwriteWithLocalDraft verwirft conflict nicht, wenn bereits ein Speichervorgang läuft', async () => {
  const baseStore = new LocalTestPlanStore(createAllDemoPlans, new MemoryStorage());
  const state = new PlanStateController(baseStore);
  await state.loadPlan(MONTAGE_PLAN_ID);
  const localDraft = structuredClone(state.getState().confirmedPlan);
  localDraft.tasks[0].title = 'Lokaler Entwurf';

  baseStore.setFaultMode('version_conflict');
  await state.saveDraft(localDraft);
  assert.ok(state.getState().conflict, 'Vorbedingung: Konflikt muss bestehen');

  // Simulate saving in progress while a conflict is active
  state.snapshot = { ...state.snapshot, saving: true };

  const result = await state.overwriteWithLocalDraft();
  assert.equal(result, false);
  assert.ok(state.getState().conflict, 'Konflikt darf während laufendem Speichern nicht verworfen werden');
});

