import { currentLocale } from '#app-i18n/locale';
import { t } from '#app-i18n/translate';
import { checkProject, inspectPlanSupport } from '#ngx-jantt/rules';
import type {
  PersistenceResult,
  PlanPersistenceAdapter,
  ProjectPlan
} from '#ngx-jantt/contracts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type SimulatedFaultMode =
  | 'normal'
  | 'forbidden'
  | 'rule_violation'
  | 'version_conflict'
  | 'connection_lost_committed'
  | 'connection_lost_uncommitted';

const DEFAULT_STORAGE_KEY = 'ngx-jantt.demo.plans.v1';

export class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

/**
 * Explicitly marked local test persistence adapter for synthetic demo data.
 * Simulates atomic save of tasks + links, optimistic locking via revision numbers,
 * permission checks, rule validation, and network drops.
 */
export class LocalTestPlanStore implements PlanPersistenceAdapter {
  readonly isSimulated = true;

  private faultMode: SimulatedFaultMode = 'normal';
  private saveCallCount = 0;
  private readonly storage: StorageLike;
  private readonly storageKey: string;
  private readonly seedFactory: () => Record<string, ProjectPlan>;

  constructor(
    seedFactory: () => Record<string, ProjectPlan>,
    storage?: StorageLike,
    storageKey = DEFAULT_STORAGE_KEY
  ) {
    this.seedFactory = seedFactory;
    this.storage = storage ?? (typeof globalThis !== 'undefined' && 'localStorage' in globalThis ? globalThis.localStorage : new MemoryStorage());
    this.storageKey = storageKey;
    this.ensureSeeded();
  }

  setFaultMode(mode: SimulatedFaultMode): void {
    this.faultMode = mode;
  }

  getFaultMode(): SimulatedFaultMode {
    return this.faultMode;
  }

  getSaveCallCount(): number {
    return this.saveCallCount;
  }

  resetDemo(): void {
    const seeded = this.seedFactory();
    this.writeAll(seeded);
    this.faultMode = 'normal';
  }

  async load(id: string): Promise<PersistenceResult<ProjectPlan>> {
    const all = this.readAll();
    const found = all[id];
    if (!found) {
      return {
        ok: false,
        error: {
          kind: 'NOT_FOUND',
          message: t('persistence.notFound', { id })
        }
      };
    }
    return { ok: true, value: structuredClone(found) };
  }

  async save(
    plan: ProjectPlan,
    expectedRevision: number
  ): Promise<PersistenceResult<ProjectPlan>> {
    this.saveCallCount += 1;
    const all = this.readAll();
    const current = all[plan.id];

    if (!current) {
      return {
        ok: false,
        error: {
          kind: 'NOT_FOUND',
          message: t('persistence.saveNotFound', { id: plan.id })
        }
      };
    }

    const activeFault = this.faultMode;

    if (activeFault === 'forbidden') {
      return {
        ok: false,
        error: {
          kind: 'FORBIDDEN',
          message: t('persistence.forbidden')
        }
      };
    }

    if (activeFault === 'rule_violation') {
      return {
        ok: false,
        error: {
          kind: 'RULE_VIOLATION',
          message: t('persistence.ruleViolation')
        }
      };
    }

    if (activeFault === 'version_conflict') {
      // Simulate concurrent edit by another user on the server without overwriting it
      const simulatedRemote = structuredClone(current);
      simulatedRemote.revision = Math.max(current.revision, expectedRevision) + 1;
      if (simulatedRemote.tasks.length > 0) {
        const suffix = ' (Server-Update)';
        if (!simulatedRemote.tasks[0].title.endsWith(suffix)) {
          simulatedRemote.tasks[0].title = `${simulatedRemote.tasks[0].title}${suffix}`;
        }
      }
      all[plan.id] = simulatedRemote;
      this.writeAll(all);
      this.faultMode = 'normal';
      return {
        ok: false,
        error: {
          kind: 'VERSION_CONFLICT',
          message: t('persistence.versionConflictSimulated', {
            expected: expectedRevision,
            actual: simulatedRemote.revision
          }),
          serverPlan: structuredClone(simulatedRemote),
          localDraft: structuredClone(plan)
        }
      };
    }

    // Real optimistic-concurrency check on stored revision
    if (current.revision !== expectedRevision) {
      return {
        ok: false,
        error: {
          kind: 'VERSION_CONFLICT',
          message: t('persistence.versionConflict', {
            expected: expectedRevision,
            actual: current.revision
          }),
          serverPlan: structuredClone(current),
          localDraft: structuredClone(plan)
        }
      };
    }

    // Reject edits to plans that contain unsupported features (read-only only)
    const locale = currentLocale();
    const existingSupport = inspectPlanSupport(current, locale);
    if (!existingSupport.supported) {
      return {
        ok: false,
        error: {
          kind: 'RULE_VIOLATION',
          code: 'UNSUPPORTED_FEATURE',
          message: t('persistence.readOnlyBlocked', {
            reasons: existingSupport.readOnlyReasons.join(' ')
          })
        }
      };
    }

    // Server-side rule validation of tasks + links together (incl. unsupported feature check)
    const validation = checkProject(plan, current, undefined, {
      rejectUnsupported: true,
      allowLockChanges: false,
      locale
    });
    if (!validation.ok) {
      return {
        ok: false,
        error: {
          kind: 'RULE_VIOLATION',
          code: validation.code,
          message: validation.reason ?? t('persistence.ruleRejected')
        }
      };
    }

    if (activeFault === 'connection_lost_uncommitted') {
      this.faultMode = 'normal';
      return {
        ok: false,
        error: {
          kind: 'CONNECTION_LOST',
          message: t('persistence.timeoutUncommitted'),
          localDraft: structuredClone(plan)
        }
      };
    }

    // Atomic commit of tasks + links + incremented revision
    const committed: ProjectPlan = {
      ...structuredClone(validation.plan),
      revision: current.revision + 1
    };
    all[plan.id] = committed;
    this.writeAll(all);

    if (activeFault === 'connection_lost_committed') {
      this.faultMode = 'normal';
      return {
        ok: false,
        error: {
          kind: 'CONNECTION_LOST',
          message: t('persistence.timeoutCommitted'),
          localDraft: structuredClone(validation.plan)
        }
      };
    }

    return { ok: true, value: structuredClone(committed) };
  }

  private ensureSeeded(): void {
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) {
      const seeded = this.seedFactory();
      if (Object.keys(seeded).length > 0) {
        this.writeAll(seeded);
      }
    }
  }

  private readAll(): Record<string, ProjectPlan> {
    const seeded = this.seedFactory();
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) {
      this.writeAll(seeded);
      return seeded;
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, ProjectPlan>;
      let mergedNewSeed = false;
      for (const [id, plan] of Object.entries(seeded)) {
        if (!parsed[id]) {
          parsed[id] = plan;
          mergedNewSeed = true;
        }
      }
      if (mergedNewSeed) {
        this.writeAll(parsed);
      }
      return parsed;
    } catch {
      this.writeAll(seeded);
      return seeded;
    }
  }

  private writeAll(plans: Record<string, ProjectPlan>): void {
    this.storage.setItem(this.storageKey, JSON.stringify(plans));
  }
}
