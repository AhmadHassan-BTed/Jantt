import { t } from '#app-i18n/translate';
import type {
  PersistenceError,
  PlanPersistenceAdapter,
  ProjectPlan
} from '#ngx-jantt/contracts';

export interface ConflictState {
  message: string;
  serverPlan: ProjectPlan;
  localDraft: ProjectPlan;
}

export interface UncertainSaveState {
  message: string;
  localDraft: ProjectPlan;
}

export interface PlanStateSnapshot {
  confirmedPlan: ProjectPlan | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  statusMessage: string | null;
  conflict: ConflictState | null;
  uncertainSave: UncertainSaveState | null;
  isSimulatedPersistence: boolean;
}

function planContentSignature(plan: ProjectPlan): string {
  const { revision: _rev, ...rest } = plan;
  return JSON.stringify(rest);
}

/**
 * Pure, framework-agnostic state coordinator for loading, saving,
 * conflict handling, timeout recovery (check-before-retry), and stale-response protection.
 */
export class PlanStateController {
  private snapshot: PlanStateSnapshot;
  private generation = 0;
  private readonly listeners = new Set<(state: PlanStateSnapshot) => void>();
  private readonly store: PlanPersistenceAdapter;

  constructor(store: PlanPersistenceAdapter) {
    this.store = store;
    this.snapshot = {
      confirmedPlan: null,
      loading: false,
      saving: false,
      error: null,
      statusMessage: null,
      conflict: null,
      uncertainSave: null,
      isSimulatedPersistence: store.isSimulated
    };
  }

  getState(): PlanStateSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (state: PlanStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  async loadPlan(id: string): Promise<boolean> {
    const reqGen = ++this.generation;
    // Switching plans supersedes any in-flight save, so saving must be cleared immediately
    this.patch({
      loading: true,
      saving: false,
      error: null,
      statusMessage: null,
      conflict: null,
      uncertainSave: null
    });

    try {
      const res = await this.store.load(id);
      if (reqGen !== this.generation) {
        return false;
      }

      if (!res.ok) {
        this.patch({ loading: false, error: res.error.message });
        return false;
      }

      this.patch({
        confirmedPlan: structuredClone(res.value),
        loading: false,
        saving: false,
        error: null,
        statusMessage: t('state.loaded', {
          title: res.value.meta.title || res.value.id,
          revision: res.value.revision
        })
      });
      return true;
    } catch (error) {
      if (reqGen === this.generation) {
        this.patch({
          loading: false,
          error: error instanceof Error ? error.message : String(error)
        });
      }
      return false;
    }
  }

  async saveDraft(draft: ProjectPlan): Promise<boolean> {
    const current = this.snapshot.confirmedPlan;
    if (!current || this.snapshot.saving) {
      return false;
    }

    const reqGen = ++this.generation;
    const expectedRevision = current.revision;
    this.patch({
      saving: true,
      error: null,
      statusMessage: null,
      conflict: null,
      uncertainSave: null
    });

    try {
      const res = await this.store.save(structuredClone(draft), expectedRevision);
      if (reqGen !== this.generation) {
        return false;
      }

      if (res.ok) {
        this.patch({
          confirmedPlan: structuredClone(res.value),
          saving: false,
          error: null,
          statusMessage: t('state.saved', { revision: res.value.revision })
        });
        return true;
      }

      this.handlePersistenceFailure(res.error, draft);
      return false;
    } catch (error) {
      if (reqGen === this.generation) {
        this.patch({
          saving: false,
          error: error instanceof Error ? error.message : String(error)
        });
      }
      return false;
    } finally {
      if (reqGen === this.generation && this.snapshot.saving) {
        this.patch({ saving: false });
      }
    }
  }

  /**
   * Resolves an uncertain timeout by querying the server first.
   * If the draft is already persisted on the server, adopts it WITHOUT re-sending (no double save).
   * If the server still has the old revision, retries once.
   * If the server moved to a different revision, transitions into conflict comparison state.
   */
  async verifyAndRecoverAfterTimeout(): Promise<'already_saved' | 'retried_ok' | 'conflict' | 'failed'> {
    const uncertain = this.snapshot.uncertainSave;
    const current = this.snapshot.confirmedPlan;
    if (!uncertain || !current || this.snapshot.saving) {
      return 'failed';
    }

    const reqGen = ++this.generation;
    this.patch({ saving: true, error: null });

    try {
      const latestRes = await this.store.load(current.id);
      if (reqGen !== this.generation) {
        return 'failed';
      }
      if (!latestRes.ok) {
        this.patch({ saving: false, error: latestRes.error.message });
        return 'failed';
      }

      const serverPlan = latestRes.value;
      if (planContentSignature(serverPlan) === planContentSignature(uncertain.localDraft)) {
        this.patch({
          confirmedPlan: structuredClone(serverPlan),
          saving: false,
          uncertainSave: null,
          error: null,
          statusMessage: t('state.timeoutAlreadySaved', { revision: serverPlan.revision })
        });
        return 'already_saved';
      }

      if (serverPlan.revision !== current.revision) {
        this.patch({
          confirmedPlan: structuredClone(serverPlan),
          saving: false,
          uncertainSave: null,
          conflict: {
            message: t('state.timeoutConflict', { revision: serverPlan.revision }),
            serverPlan: structuredClone(serverPlan),
            localDraft: structuredClone(uncertain.localDraft)
          }
        });
        return 'conflict';
      }

      // Server still on old revision and does not have our draft: safe to retry once
      const retryRes = await this.store.save(structuredClone(uncertain.localDraft), serverPlan.revision);
      if (reqGen !== this.generation) {
        return 'failed';
      }
      if (retryRes.ok) {
        this.patch({
          confirmedPlan: structuredClone(retryRes.value),
          saving: false,
          uncertainSave: null,
          error: null,
          statusMessage: t('state.timeoutRetried', { revision: retryRes.value.revision })
        });
        return 'retried_ok';
      }

      this.handlePersistenceFailure(retryRes.error, uncertain.localDraft);
      return 'failed';
    } catch (error) {
      if (reqGen === this.generation) {
        this.patch({
          saving: false,
          error: error instanceof Error ? error.message : String(error)
        });
      }
      return 'failed';
    } finally {
      if (reqGen === this.generation && this.snapshot.saving) {
        this.patch({ saving: false });
      }
    }
  }

  keepServerVersion(): void {
    const conflict = this.snapshot.conflict;
    if (!conflict) return;
    this.patch({
      confirmedPlan: structuredClone(conflict.serverPlan),
      conflict: null,
      error: null,
      statusMessage: t('state.keptServer', { revision: conflict.serverPlan.revision })
    });
  }

  async overwriteWithLocalDraft(): Promise<boolean> {
    const conflict = this.snapshot.conflict;
    if (!conflict || this.snapshot.saving) return false;
    const draftOnServerRevision: ProjectPlan = {
      ...structuredClone(conflict.localDraft),
      revision: conflict.serverPlan.revision
    };
    this.patch({
      confirmedPlan: structuredClone(conflict.serverPlan),
      conflict: null
    });
    return this.saveDraft(draftOnServerRevision);
  }

  private handlePersistenceFailure(error: PersistenceError, draft: ProjectPlan): void {
    if (error.kind === 'VERSION_CONFLICT' && error.serverPlan) {
      this.patch({
        confirmedPlan: structuredClone(error.serverPlan),
        saving: false,
        error: error.message,
        conflict: {
          message: error.message,
          serverPlan: structuredClone(error.serverPlan),
          localDraft: structuredClone(draft)
        }
      });
      return;
    }

    if (error.kind === 'CONNECTION_LOST') {
      this.patch({
        saving: false,
        error: error.message,
        uncertainSave: {
          message: error.message,
          localDraft: structuredClone(error.localDraft ?? draft)
        }
      });
      return;
    }

    // FORBIDDEN / RULE_VIOLATION / NOT_FOUND: keep confirmedPlan intact
    this.patch({
      saving: false,
      error: error.message
    });
  }

  private patch(partial: Partial<PlanStateSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}
