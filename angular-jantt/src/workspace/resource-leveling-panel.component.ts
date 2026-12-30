import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, effect, input, output, signal } from '@angular/core';
import {
  detectOverAllocations,
  levelResources,
  type LevelingResult,
  type ResourceAllocation
} from '@jantt/core';
import { toJantt, type ProjectPlan } from 'ngx-jantt';
import { IsoDatePipe } from '../i18n/iso-date.pipe';
import { TranslatePipe } from '../i18n/t.pipe';

@Component({
  selector: 'app-resource-leveling-panel',
  standalone: true,
  imports: [IsoDatePipe, TranslatePipe],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './styles/leveling-panel.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ws-leveling-card" data-testid="ws-leveling-panel">
      <div class="ws-leveling-head">
        <div>
          <h4>{{ 'leveling.title' | t }}</h4>
          <p class="ws-muted ws-small">{{ 'leveling.subtitle' | t }}</p>
        </div>
        <div class="ws-leveling-controls">
          <label class="ws-inline-control ws-small">
            <span>{{ 'leveling.capacityLabel' | t }}</span>
            <input
              type="number"
              class="ws-cap-input"
              min="50"
              max="200"
              step="25"
              [value]="capacityPercent()"
              (change)="capacityPercent.set(clampCap($any($event.target).value))"
            />
          </label>
          <button
            type="button"
            class="ws-btn ws-btn-primary ws-btn-sm"
            data-testid="leveling-preview-btn"
            (click)="runPreview()"
          >
            {{ 'leveling.simulateBtn' | t }}
          </button>
          @if (preview(); as res) {
            @if (res.adjustments.length > 0 && !readOnly()) {
              <button
                type="button"
                class="ws-btn ws-btn-sm"
                data-testid="leveling-apply-btn"
                (click)="applyPreview()"
              >
                {{ 'leveling.applyBtn' | t : { count: res.adjustments.length } }}
              </button>
            }
          }
        </div>
      </div>

      <!-- Current Overallocation Heatmap Summary -->
      <div class="ws-leveling-heatmap">
        @if (overallocatedResources().length === 0) {
          <div class="ws-badge ws-badge-good">
            {{ 'leveling.noOverload' | t : { cap: capacityPercent() } }}
          </div>
        } @else {
          <div class="ws-leveling-res-grid">
            @for (entry of overallocatedResources(); track entry.resourceId) {
              <div class="ws-leveling-res-card">
                <div class="ws-leveling-res-top">
                  <strong>{{ entry.resourceId }}</strong>
                  <span class="ws-badge ws-badge-warn">{{ 'leveling.overloadedDays' | t : { count: entry.days } }}</span>
                </div>
                <div class="ws-small ws-muted">
                  {{ 'leveling.peakLoad' | t : { peak: (entry.peakUnits * 100).toFixed(0), cap: capacityPercent() } }}
                </div>
              </div>
            }
          </div>
        }
      </div>

      <!-- Leveling Simulation Preview -->
      @if (preview(); as res) {
        <div class="ws-leveling-preview" data-testid="ws-leveling-preview">
          <div class="ws-leveling-summary-row">
            <span><strong>{{ 'leveling.previewLabel' | t }}</strong> {{ 'leveling.adjustmentsCount' | t : { count: res.adjustments.length } }}</span>
            <span>
              {{ 'leveling.durationLabel' | t }}
              @if (res.projectDurationChanged) {
                <span class="ws-badge ws-badge-warn">{{ 'leveling.daysAdded' | t : { count: res.daysAdded } }}</span>
              } @else {
                <span class="ws-badge ws-badge-good">{{ 'leveling.endUnchanged' | t }}</span>
              }
            </span>
            <span>{{ 'leveling.remainingConflicts' | t : { count: res.remainingOverallocations.length } }}</span>
          </div>

          @if (res.adjustments.length > 0) {
            <div class="ws-table-wrap">
              <table class="ws-table">
                <thead>
                  <tr>
                    <th>{{ 'leveling.colTask' | t }}</th>
                    <th>{{ 'leveling.colResource' | t }}</th>
                    <th>{{ 'leveling.colBefore' | t }}</th>
                    <th>{{ 'leveling.colAfter' | t }}</th>
                    <th>{{ 'leveling.colDelta' | t }}</th>
                    <th>{{ 'leveling.colReason' | t }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (adj of res.adjustments; track adj.taskId) {
                    <tr>
                      <td><strong>{{ adj.taskId }}</strong></td>
                      <td>{{ adj.resourceId }}</td>
                      <td class="ws-mono">{{ adj.previousStart | isoDate }} → {{ adj.previousEnd | isoDate }}</td>
                      <td class="ws-mono">{{ adj.newStart | isoDate }} → {{ adj.newEnd | isoDate }}</td>
                      <td>+{{ adj.delayDays }}{{ 'leveling.daySuffix' | t }}</td>
                      <td class="ws-small">{{ adj.reason }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }
    </section>
  `
})
export class ResourceLevelingPanelComponent {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly planChange = output<ProjectPlan>();

  readonly capacityPercent = signal(100);
  readonly preview = signal<LevelingResult | null>(null);
  private lastSig = '';

  constructor() {
    effect(() => {
      const p = this.plan();
      const cap = this.capacityPercent();
      const sig = `${p.id}::${p.revision}::${cap}`;
      if (this.lastSig && this.lastSig !== sig) {
        this.preview.set(null);
      }
      this.lastSig = sig;
    });
  }

  protected readonly overAllocations = computed<ResourceAllocation[]>(() => {
    try {
      const jd = toJantt(this.plan());
      return detectOverAllocations(jd.tasks, {
        defaultCapacity: this.capacityPercent() / 100,
        defaultGapDays: jd.meta?.defaultGapDays ?? 1
      });
    } catch {
      return [];
    }
  });

  protected readonly overallocatedResources = computed(() => {
    const map = new Map<string, { resourceId: string; days: number; peakUnits: number }>();
    for (const rec of this.overAllocations()) {
      if (!rec.isOverallocated) continue;
      const cur = map.get(rec.resourceId) ?? { resourceId: rec.resourceId, days: 0, peakUnits: 0 };
      cur.days += 1;
      if (rec.totalUnits > cur.peakUnits) cur.peakUnits = rec.totalUnits;
      map.set(rec.resourceId, cur);
    }
    return [...map.values()].sort((a, b) => b.days - a.days);
  });

  clampCap(raw: unknown): number {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 100;
    return Math.max(50, Math.min(200, Math.round(n)));
  }

  runPreview(): void {
    try {
      const jd = toJantt(this.plan());
      const result = levelResources(jd.tasks, {
        defaultCapacity: this.capacityPercent() / 100,
        defaultGapDays: jd.meta?.defaultGapDays ?? 1
      });
      this.preview.set(result);
    } catch {
      this.preview.set(null);
    }
  }

  applyPreview(): void {
    const res = this.preview();
    if (!res || this.readOnly()) return;
    const byId = new Map(res.tasks.map((t) => [t.id, t]));
    const draft = structuredClone(this.plan());
    draft.tasks = draft.tasks.map((orig) => {
      const leveled = byId.get(orig.id);
      if (!leveled) return orig;
      return {
        ...orig,
        start: leveled.start,
        end: leveled.end
      };
    });
    this.preview.set(null);
    this.planChange.emit(draft);
  }
}
