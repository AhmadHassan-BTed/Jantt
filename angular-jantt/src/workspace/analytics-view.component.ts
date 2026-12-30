import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, effect, inject, input, output, signal } from '@angular/core';
import '../i18n/register-de-workspace';
import {
  auditScheduleIntegrity,
  calculateCriticalPath,
  calculateEVM,
  calculatePertRisk,
  diffDays,
  getTodayISODate,
  runMonteCarloSimulation,
  type HistogramBin,
  type MonteCarloResult
} from '@jantt/core';
import { toJantt, type ProjectPlan } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { IsoDatePipe } from '../i18n/iso-date.pipe';
import { TranslatePipe } from '../i18n/t.pipe';
import type { MessageKey } from '../i18n/translate';
import { getStatusMessageKeys, normalizeWorkflowStatus } from './board-statuses';
import { ResourceLevelingPanelComponent } from './resource-leveling-panel.component';

type AnalyticsMode = 'essential' | 'advanced';
type QuickFilter = 'all' | 'ready' | 'blocked' | 'critical';
type UncertaintyPreset = 'low' | 'standard' | 'high';

interface DcmaCheckRow {
  id: string;
  label: string;
  count: number;
  limitPct: string;
  passed: boolean;
}

function readStoredMode(): AnalyticsMode {
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem('jantt.angular.analyticsMode');
      if (val === 'advanced' || val === 'essential') return val;
    }
  } catch {
    // ignore storage failures
  }
  return 'essential';
}

function computeHistogramOnTimeProbability(histogram: HistogramBin[], deadline: string | undefined): number {
  if (!deadline || histogram.length === 0) return 0;
  let total = 0;
  let onTime = 0;
  for (const bin of histogram) {
    const freq = Number(bin.frequency ?? 0);
    total += freq;
    if (bin.endDate <= deadline) {
      onTime += freq;
    } else if (bin.startDate <= deadline && bin.endDate > bin.startDate) {
      const span = Math.max(1, diffDays(bin.startDate, bin.endDate) + 1);
      const within = Math.max(0, diffDays(bin.startDate, deadline) + 1);
      onTime += freq * Math.min(1, within / span);
    }
  }
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((onTime / total) * 100)));
}

@Component({
  selector: 'app-analytics-view',
  standalone: true,
  imports: [IsoDatePipe, ResourceLevelingPanelComponent, TranslatePipe],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './styles/analytics-view.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ws-panel ws-analytics-shell" data-testid="ws-analytics-view">
      <!-- Playground Mode Bar -->
      <div class="pm-mode-bar">
        <div class="pm-mode-left">
          <span class="pm-mode-label">{{ 'analytics.dashboardLabel' | t }}</span>
          <div class="ws-seg-group" role="group" [attr.aria-label]="'analytics.modeAria' | t">
            <button
              type="button"
              class="ws-seg-btn"
              [class.is-active]="mode() === 'essential'"
              data-testid="analytics-mode-essential"
              (click)="setMode('essential')"
            >
              {{ 'analytics.modeEssential' | t }}
            </button>
            <button
              type="button"
              class="ws-seg-btn"
              [class.is-active]="mode() === 'advanced'"
              data-testid="analytics-mode-advanced"
              (click)="setMode('advanced')"
            >
              {{ 'analytics.modeAdvanced' | t }}
            </button>
          </div>
          <span class="ws-pill ws-small" [title]="'analytics.tasksLinksTitle' | t">
            {{ 'analytics.tasksLinksValue' | t : { tasks: plan().tasks.length, links: plan().links.length } }}
          </span>
        </div>

        <div class="pm-mode-right">
          <span
            class="ws-badge"
            [class.ws-badge-good]="metrics().evm.scheduleStatus === 'ahead' || metrics().evm.scheduleStatus === 'on-track'"
            [class.ws-badge-warn]="metrics().evm.scheduleStatus === 'behind'"
          >
            {{ 'analytics.paceLabel' | t : { status: statusText(metrics().evm.scheduleStatus) } }}
          </span>
          <span
            class="ws-badge"
            [class.ws-badge-good]="metrics().evm.costStatus !== 'over-budget'"
            [class.ws-badge-bad]="metrics().evm.costStatus === 'over-budget'"
          >
            {{ 'analytics.costLabel' | t : { status: statusText(metrics().evm.costStatus) } }}
          </span>
          <button
            type="button"
            class="ws-btn ws-btn-sm"
            [class.is-active]="showLeveling()"
            data-testid="analytics-toggle-leveling"
            (click)="showLeveling.set(!showLeveling())"
          >
            {{ 'tasks.leveling' | t }}
          </button>
          <button
            type="button"
            class="ws-btn ws-btn-primary ws-btn-sm"
            data-testid="ws-run-montecarlo"
            (click)="runMonteCarlo()"
          >
            {{ 'analytics.monteCarloBtn' | t : { iterations: mcIterations() } }}
          </button>
        </div>
      </div>

      @if (showLeveling()) {
        <app-resource-leveling-panel
          [plan]="plan()"
          [readOnly]="readOnly()"
          (planChange)="planChange.emit($event)"
        />
      }

      @if (mode() === 'essential') {
        <!-- ESSENTIAL MODE: 4 Collapsible KPI Accordions -->
        <div class="pm-accordion-list">
          <!-- 1. Verbleibende Zeit -->
          <div class="pm-accordion-item">
            <button type="button" class="pm-acc-head" (click)="toggleAcc('time')">
              <span class="pm-acc-title">{{ 'analytics.accTime' | t }}</span>
              <span class="pm-acc-right">
                <strong class="ws-mono">{{ 'analytics.daysCount' | t : { count: metrics().durationDays } }}</strong>
                <span class="ws-badge" [class]="metrics().onSchedule ? 'ws-badge-good' : 'ws-badge-bad'">
                  {{ metrics().onSchedule ? ('analytics.onSchedule' | t) : ('analytics.delayed' | t) }}
                </span>
                <span>{{ openAcc()['time'] ? '▾' : '▸' }}</span>
              </span>
            </button>
            @if (openAcc()['time']) {
              <div class="pm-acc-body">
                <div class="pm-acc-grid">
                  <div><span class="ws-muted">{{ 'analytics.earlyFinish' | t }}</span><strong>{{ metrics().cpm.projectEarlyFinish | isoDate }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.deadline' | t }}</span><strong>{{ plan().meta.end | isoDate }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.totalFloat' | t }}</span><strong>{{ 'analytics.daysCount' | t : { count: metrics().cpm.projectTotalFloat } }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.paceStatus' | t }}</span><strong>{{ statusText(metrics().evm.scheduleStatus) }} (SPI {{ formatDecimal(metrics().evm.spi, 2) }})</strong></div>
                </div>
              </div>
            }
          </div>

          <!-- 2. Budget & Kosten -->
          <div class="pm-accordion-item">
            <button type="button" class="pm-acc-head" (click)="toggleAcc('budget')">
              <span class="pm-acc-title">{{ 'analytics.accBudget' | t }}</span>
              <span class="pm-acc-right">
                <strong class="ws-mono">{{ formatCurrency(metrics().evm.bac) }}</strong>
                <span class="ws-badge" [class]="metrics().evm.cpi >= 0.95 ? 'ws-badge-good' : 'ws-badge-warn'">
                  {{ metrics().evm.cpi >= 0.95 ? ('analytics.withinBudget' | t) : ('analytics.overBudget' | t) }}
                </span>
                <span>{{ openAcc()['budget'] ? '▾' : '▸' }}</span>
              </span>
            </button>
            @if (openAcc()['budget']) {
              <div class="pm-acc-body">
                <div class="pm-acc-grid">
                  <div><span class="ws-muted">{{ 'analytics.bac' | t }}</span><strong>{{ formatCurrency(metrics().evm.bac) }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.ac' | t }}</span><strong>{{ formatCurrency(metrics().evm.ac) }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.ev' | t }}</span><strong>{{ formatCurrency(metrics().evm.ev) }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.eac' | t }}</span><strong>{{ formatCurrency(metrics().evm.eac) }}</strong></div>
                </div>
              </div>
            }
          </div>

          <!-- 3. Arbeit & Fortschritt -->
          <div class="pm-accordion-item">
            <button type="button" class="pm-acc-head" (click)="toggleAcc('work')">
              <span class="pm-acc-title">{{ 'analytics.accWork' | t }}</span>
              <span class="pm-acc-right">
                <strong class="ws-mono">{{ Math.round(metrics().evm.projectProgressPercent) }}% ({{ plan().tasks.length }} / {{ plan().links.length }})</strong>
                <span class="ws-badge ws-badge-info">{{ 'analytics.inProgressBadge' | t }}</span>
                <span>{{ openAcc()['work'] ? '▾' : '▸' }}</span>
              </span>
            </button>
            @if (openAcc()['work']) {
              <div class="pm-acc-body">
                <div class="pm-acc-grid">
                  <div><span class="ws-muted">{{ 'analytics.tasksLinksLabel' | t }}</span><strong>{{ plan().tasks.length }} / {{ plan().links.length }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.completed' | t }}</span><strong>{{ metrics().evm.taskCountCompleted }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.inProgress' | t }}</span><strong>{{ metrics().evm.taskCountInProgress }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.blocked' | t }}</span><strong>{{ metrics().evm.taskCountBlocked }}</strong></div>
                </div>
              </div>
            }
          </div>

          <!-- 4. Kritische Engpässe -->
          <div class="pm-accordion-item">
            <button type="button" class="pm-acc-head" (click)="toggleAcc('bottlenecks')">
              <span class="pm-acc-title">{{ 'analytics.accBottlenecks' | t }}</span>
              <span class="pm-acc-right">
                <strong class="ws-mono">{{ 'analytics.criticalCount' | t : { count: metrics().cpm.criticalTaskIds.size } }}</strong>
                <span class="ws-badge ws-badge-bad">{{ 'analytics.gradeLabel' | t : { grade: metrics().health.grade, score: metrics().health.healthScore } }}</span>
                <span>{{ openAcc()['bottlenecks'] ? '▾' : '▸' }}</span>
              </span>
            </button>
            @if (openAcc()['bottlenecks']) {
              <div class="pm-acc-body">
                <div class="pm-acc-grid">
                  <div><span class="ws-muted">{{ 'analytics.criticalTasks' | t }}</span><strong>{{ metrics().cpm.criticalTaskIds.size }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.missingLogic' | t }}</span><strong>{{ metrics().health.missingLogicCount }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.negativeFloat' | t }}</span><strong>{{ metrics().health.negativeFloatCount }}</strong></div>
                  <div><span class="ws-muted">{{ 'analytics.highFloat' | t }}</span><strong>{{ metrics().health.highFloatCount }}</strong></div>
                </div>
              </div>
            }
          </div>
        </div>
      } @else {
        <!-- ADVANCED PM MODE: EVM KPI Cards + S-Curve + DCMA Health + PERT -->
        <div class="ws-kpi-grid" data-testid="analytics-advanced-panel">
          <div class="ws-kpi-card">
            <span class="ws-kpi-label">{{ 'analytics.tasksLinksLabel' | t }}</span>
            <strong class="ws-kpi-value">{{ plan().tasks.length }} / {{ plan().links.length }}</strong>
            <span class="ws-muted">{{ 'analytics.progressLabel' | t : { pct: Math.round(metrics().evm.projectProgressPercent) } }}</span>
          </div>
          <div class="ws-kpi-card">
            <span class="ws-kpi-label">{{ 'analytics.evmIndices' | t }}</span>
            <strong class="ws-kpi-value">{{ formatDecimal(metrics().evm.spi, 2) }} / {{ formatDecimal(metrics().evm.cpi, 2) }}</strong>
            <span class="ws-muted">CR: {{ formatDecimal(metrics().evm.criticalRatio, 2) }}</span>
          </div>
          <div class="ws-kpi-card">
            <span class="ws-kpi-label">{{ 'analytics.budgetForecast' | t }}</span>
            <strong class="ws-kpi-value">{{ formatCurrency(metrics().evm.bac) }}</strong>
            <span class="ws-muted">EAC: {{ formatCurrency(metrics().evm.eac) }} (VAC {{ formatCurrency(metrics().evm.vac) }})</span>
          </div>
          <div class="ws-kpi-card">
            <span class="ws-kpi-label">{{ 'analytics.dcmaHealth' | t }}</span>
            <strong class="ws-kpi-value">{{ metrics().health.grade }} ({{ metrics().health.healthScore }}/100)</strong>
            <span class="ws-muted">{{ metrics().health.summary }}</span>
          </div>
        </div>

        <!-- Full EVM Matrix + S-Curve SVG -->
        <div class="pm-adv-grid">
          <div class="ws-subcard">
            <h4>{{ 'analytics.evmTitle' | t }}</h4>
            <div class="pm-evm-metrics-grid">
              <div><span>{{ 'analytics.pv' | t }}</span><strong>{{ formatCurrency(metrics().evm.pv) }}</strong></div>
              <div><span>{{ 'analytics.evShort' | t }}</span><strong>{{ formatCurrency(metrics().evm.ev) }}</strong></div>
              <div><span>{{ 'analytics.acShort' | t }}</span><strong>{{ formatCurrency(metrics().evm.ac) }}</strong></div>
              <div><span>{{ 'analytics.sv' | t }}</span><strong>{{ formatCurrency(metrics().evm.sv) }}</strong></div>
              <div><span>{{ 'analytics.cv' | t }}</span><strong>{{ formatCurrency(metrics().evm.cv) }}</strong></div>
              <div><span>TCPI</span><strong>{{ formatDecimal(metrics().evm.tcpi, 2) }}</strong></div>
              <div><span>{{ 'analytics.pertExpected' | t }}</span><strong>{{ formatDecimal(metrics().pert.expectedProjectDurationDays, 1) }} {{ 'analytics.dayUnit' | t }}</strong></div>
              <div><span>PERT σ</span><strong>{{ formatDecimal(metrics().pert.standardDeviationDays, 1) }} {{ 'analytics.dayUnit' | t }}</strong></div>
            </div>
            <!-- SVG S-Curve -->
            <div class="pm-scurve-wrap" data-testid="analytics-scurve">
              <div class="ws-small ws-muted">{{ 'analytics.sCurveTitle' | t }}</div>
              <svg viewBox="0 0 420 150" class="pm-svg-chart" role="img" [attr.aria-label]="'analytics.sCurveAria' | t">
                <line x1="32" y1="18" x2="404" y2="18" stroke="var(--jantt-border-strong)" stroke-dasharray="4 3" />
                <text x="36" y="13" fill="var(--jantt-text-muted)" font-size="9">BAC {{ formatCurrency(metrics().evm.bac) }}</text>
                <polyline
                  fill="none"
                  stroke="var(--jantt-accent)"
                  stroke-width="2.5"
                  [attr.points]="sCurvePoints()"
                />
                <circle cx="230" [attr.cy]="sCurveEvY()" r="4.5" fill="#10B981" />
                <text x="238" [attr.y]="sCurveEvY() + 3" fill="#10B981" font-size="9">EV</text>
                <circle cx="230" [attr.cy]="sCurveAcY()" r="4.5" fill="#F59E0B" />
                <text x="238" [attr.y]="sCurveAcY() + 3" fill="#F59E0B" font-size="9">AC</text>
              </svg>
            </div>
          </div>

          <div class="ws-subcard">
            <h4>{{ 'analytics.dcmaTitle' | t }}</h4>
            <div class="ws-table-wrap">
              <table class="ws-table">
                <thead>
                  <tr>
                    <th>{{ 'analytics.colCheck' | t }}</th>
                    <th>{{ 'analytics.colCount' | t }}</th>
                    <th>{{ 'analytics.colTarget' | t }}</th>
                    <th>{{ 'analytics.colStatus' | t }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of dcmaRows(); track row.id) {
                    <tr>
                      <td>{{ row.label }}</td>
                      <td class="ws-mono">{{ row.count }}</td>
                      <td class="ws-mono">{{ row.limitPct }}</td>
                      <td>
                        <span class="ws-badge" [class]="row.passed ? 'ws-badge-good' : 'ws-badge-warn'">
                          {{ row.passed ? ('analytics.checkOk' | t) : ('analytics.checkVerify' | t) }}
                        </span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      }

      <!-- Monte Carlo Interactive Simulation Panel -->
      <div class="ws-mc-controls">
        <label class="ws-inline-control ws-small">
          <span>{{ 'analytics.mcIterations' | t }}</span>
          <select class="ws-select-sm" (change)="mcIterations.set(Number($any($event.target).value))">
            @for (count of [500, 1000, 2000, 5000]; track count) {
              <option [value]="count" [selected]="mcIterations() === count">{{ formatDecimal(count, 0) }}</option>
            }
          </select>
        </label>
        <label class="ws-inline-control ws-small">
          <span>{{ 'analytics.mcUncertainty' | t }}</span>
          <select class="ws-select-sm" [value]="mcPreset()" (change)="mcPreset.set($any($event.target).value)">
            <option value="low">{{ 'analytics.mcLow' | t }}</option>
            <option value="standard">{{ 'analytics.mcStandard' | t }}</option>
            <option value="high">{{ 'analytics.mcHigh' | t }}</option>
          </select>
        </label>
      </div>

      @if (simulation(); as mc) {
        <div class="ws-mc-box" data-testid="ws-montecarlo-result">
          <div class="pm-mc-kpis">
            <div><span>{{ 'analytics.mcBaseline' | t }}</span><strong>{{ 'analytics.mcBaselineValue' | t : { count: mc.baselineDurationDays, date: (mc.baselineCompletionDate | isoDate) } }}</strong></div>
            <div><span>P50</span><strong>{{ mc.percentiles['P50']?.completionDate | isoDate }}</strong></div>
            <div><span>P80</span><strong>{{ mc.percentiles['P80']?.completionDate | isoDate }}</strong></div>
            <div><span>P90</span><strong>{{ mc.percentiles['P90']?.completionDate | isoDate }}</strong></div>
            <div><span>{{ 'analytics.mcOnTime' | t : { date: plan().meta.end ? (plan().meta.end | isoDate) : ('analytics.mcTargetFallback' | t) } }}</span><strong>{{ onTimeProbability() }}%</strong></div>
            <div><span>{{ 'analytics.mcBuffer' | t }}</span><strong>{{ 'analytics.mcBufferValue' | t : { count: recommendedBufferDays() } }}</strong></div>
          </div>

          <div class="pm-mc-visual-grid">
            <!-- SVG Histogram -->
            <div class="pm-mc-chart-box">
              <div class="ws-small ws-muted">{{ 'analytics.mcHistogramTitle' | t : { count: mc.iterations } }}</div>
              <svg viewBox="0 0 420 130" class="pm-svg-chart" role="img" [attr.aria-label]="'analytics.mcHistogramAria' | t">
                @for (bar of histogramBars(); track bar.idx) {
                  <rect
                    [attr.x]="bar.x"
                    [attr.y]="bar.y"
                    [attr.width]="bar.w"
                    [attr.height]="bar.h"
                    rx="2"
                    [attr.fill]="bar.withinDeadline ? 'var(--jantt-accent)' : '#F59E0B'"
                  />
                }
              </svg>
            </div>

            <!-- Top 7 Risk Drivers -->
            <div class="pm-mc-drivers">
              <div class="ws-small ws-muted">{{ 'analytics.mcRiskDrivers' | t }}</div>
              @for (drv of mc.taskCriticality.slice(0, 7); track drv.taskId) {
                <div class="pm-driver-row">
                  <span class="ws-mono">{{ drv.taskId }}</span>
                  <div class="kb-prog-track" style="flex: 1;">
                    <div class="kb-prog-fill" [style.width.%]="Math.min(100, Math.max(0, Math.round(drv.criticalityIndex)))" style="background: #F43F5E;"></div>
                  </div>
                  <span class="ws-mono">{{ Math.min(100, Math.max(0, Math.round(drv.criticalityIndex))) }}%</span>
                </div>
              }
            </div>
          </div>
        </div>
      }

      <!-- Quick Filter & Work Breakdown Table -->
      <div class="ws-subcard">
        <div class="pm-breakdown-head">
          <h4>{{ 'analytics.breakdownTitle' | t }}</h4>
          <div class="ws-filter-pills">
            <button type="button" class="ws-filter-pill" [class.is-active]="quickFilter() === 'all'" (click)="quickFilter.set('all')">
              {{ 'analytics.filterAll' | t : { count: plan().tasks.length } }}
            </button>
            <button type="button" class="ws-filter-pill" [class.is-active]="quickFilter() === 'ready'" (click)="quickFilter.set('ready')">
              {{ 'analytics.filterReady' | t : { count: breakdownCounts().ready } }}
            </button>
            <button type="button" class="ws-filter-pill" [class.is-active]="quickFilter() === 'blocked'" (click)="quickFilter.set('blocked')">
              {{ 'analytics.filterBlocked' | t : { count: breakdownCounts().blocked } }}
            </button>
            <button type="button" class="ws-filter-pill" [class.is-active]="quickFilter() === 'critical'" (click)="quickFilter.set('critical')">
              {{ 'analytics.filterCritical' | t : { count: breakdownCounts().critical } }}
            </button>
          </div>
        </div>

        <div class="ws-table-wrap">
          <table class="ws-table">
            <thead>
              <tr>
                <th>{{ 'kanban.sortWbs' | t }}</th>
                <th>{{ 'tasks.colTask' | t }}</th>
                <th>{{ 'analytics.colDates' | t }}</th>
                <th>{{ 'analytics.colFloat' | t }}</th>
                <th>{{ 'analytics.colBudget' | t }}</th>
                <th>{{ 'tasks.colStatus' | t }}</th>
                <th>{{ 'tasks.colProgress' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (row of breakdownRows(); track row.task.id) {
                <tr>
                  <td class="ws-mono">{{ row.task['wbs'] || row.task.id }}</td>
                  <td>
                    <strong>{{ row.task.title }}</strong>
                    @if (row.critical) {
                      <span class="ws-badge ws-badge-bad" style="margin-left: 6px;">{{ 'analytics.criticalPill' | t }}</span>
                    }
                  </td>
                  <td class="ws-mono">{{ row.task.start | isoDate }} → {{ row.task.end | isoDate }}</td>
                  <td class="ws-mono">{{ row.floatDays }} {{ 'analytics.dayUnit' | t }}</td>
                  <td class="ws-mono">{{ formatCurrency(Number(row.task['estimatedCost'] ?? 0)) }}</td>
                  <td>{{ getStatusMessageKeys(row.task['status']).labelKey | t }}</td>
                  <td class="ws-mono">{{ Math.round(Number(row.task['progress'] ?? 0) * 100) }}%</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </section>
  `
})
export class AnalyticsViewComponent {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly planChange = output<ProjectPlan>();

  protected readonly Math = Math;
  protected readonly Number = Number;
  protected readonly getStatusMessageKeys = getStatusMessageKeys;
  private readonly i18n = inject(I18nService);

  readonly mode = signal<AnalyticsMode>(readStoredMode());
  readonly showLeveling = signal(false);
  readonly quickFilter = signal<QuickFilter>('all');
  readonly mcIterations = signal<number>(2000);
  readonly mcPreset = signal<UncertaintyPreset>('standard');
  readonly openAcc = signal<Record<string, boolean>>({
    time: true,
    budget: true,
    work: true,
    bottlenecks: true
  });

  readonly simulation = signal<MonteCarloResult | null>(null);
  private lastPlanSig = '';

  constructor() {
    effect(() => {
      const p = this.plan();
      const sig = `${p.id}::${p.revision}`;
      if (this.lastPlanSig && this.lastPlanSig !== sig) {
        this.simulation.set(null);
      }
      this.lastPlanSig = sig;
    });
  }

  setMode(next: AnalyticsMode): void {
    this.mode.set(next);
    try {
      localStorage.setItem('jantt.angular.analyticsMode', next);
    } catch {
      // ignore storage errors
    }
  }

  toggleAcc(key: string): void {
    this.openAcc.update((cur) => ({ ...cur, [key]: !cur[key] }));
  }

  readonly metrics = computed(() => {
    const p = this.plan();
    const jd = toJantt(p);
    const gap = jd.meta?.defaultGapDays ?? 1;
    const cpm = calculateCriticalPath(jd.tasks, { defaultGapDays: gap });
    const start = p.meta.start || jd.tasks[0]?.start || cpm.projectEarlyFinish;
    const horizonEnd = p.meta.end || cpm.projectEarlyFinish || start;
    const today = getTodayISODate();
    const statusDate =
      today >= start && today <= horizonEnd
        ? today
        : start && horizonEnd
          ? new Date(
              Math.floor(
                (Date.parse(`${start}T00:00:00Z`) + Date.parse(`${horizonEnd}T00:00:00Z`)) / 2
              )
            )
              .toISOString()
              .slice(0, 10)
          : start;
    const evm = calculateEVM(jd.tasks, { defaultGapDays: gap, statusDate });
    const health = auditScheduleIntegrity(jd.tasks, cpm, {
      translate: (key) => {
        const messageKey = `analytics.health.${key}` as MessageKey;
        const text = this.i18n.t(messageKey);
        return text === messageKey ? undefined : text;
      }
    });
    const pert = calculatePertRisk(jd.tasks, cpm, p.meta.end);
    const durationDays = start && cpm.projectEarlyFinish ? Math.max(1, diffDays(start, cpm.projectEarlyFinish) + 1) : 1;
    const onSchedule = !p.meta.end || cpm.projectEarlyFinish <= p.meta.end;
    return { jd, cpm, evm, health, pert, durationDays, onSchedule };
  });

  readonly dcmaRows = computed<DcmaCheckRow[]>(() => {
    const { jd, health, cpm } = this.metrics();
    const tasks = jd.tasks;
    const lockedCount = tasks.filter((t) => Boolean(t.locked)).length;
    const highDurationCount = tasks.filter((t) => diffDays(t.start, t.end) + 1 > 44).length;
    let nonFs = 0;
    let lags = 0;
    let leads = 0;
    for (const t of tasks) {
      const deps = Array.isArray(t.dependsOn) ? t.dependsOn : t.dependsOn ? [t.dependsOn] : [];
      for (const d of deps) {
        if (typeof d === 'object' && d !== null) {
          if (d.type && d.type !== 'FS') nonFs++;
          if ((d.lagDays ?? 0) > 0) lags++;
          if ((d.lagDays ?? 0) < 0) leads++;
        }
      }
    }
    const outOfSeq = health.issues.filter((i) => i.type === 'out-of-sequence').length;
    const broken = health.issues.filter((i) => i.type === 'broken-chain').length;
    const t = this.i18n.t;
    return [
      { id: 'dcma1', label: t('analytics.dcma1'), count: health.missingLogicCount, limitPct: '≤ 5%', passed: health.missingLogicCount <= Math.max(1, Math.floor(tasks.length * 0.05)) },
      { id: 'dcma2', label: t('analytics.dcma2'), count: leads, limitPct: '0%', passed: leads === 0 },
      { id: 'dcma3', label: t('analytics.dcma3'), count: lags, limitPct: '≤ 5%', passed: lags === 0 },
      { id: 'dcma4', label: t('analytics.dcma4'), count: nonFs, limitPct: '≤ 10%', passed: nonFs === 0 },
      { id: 'dcma5', label: t('analytics.dcma5'), count: lockedCount, limitPct: '≤ 5%', passed: lockedCount <= Math.max(2, Math.floor(tasks.length * 0.1)) },
      { id: 'dcma6', label: t('analytics.dcma6'), count: health.highFloatCount, limitPct: '≤ 5%', passed: health.highFloatCount === 0 },
      { id: 'dcma7', label: t('analytics.dcma7'), count: health.negativeFloatCount, limitPct: '0%', passed: health.negativeFloatCount === 0 },
      { id: 'dcma8', label: t('analytics.dcma8'), count: highDurationCount, limitPct: '≤ 5%', passed: highDurationCount === 0 },
      { id: 'oos', label: t('analytics.dcmaOos'), count: outOfSeq, limitPct: '0', passed: outOfSeq === 0 },
      { id: 'broken', label: t('analytics.dcmaBroken'), count: broken, limitPct: t('analytics.dcmaPaths', { count: cpm.criticalPaths.length }), passed: broken === 0 }
    ];
  });

  readonly sCurvePoints = computed(() => {
    const bac = Math.max(1, this.metrics().evm.bac);
    const points: string[] = [];
    for (let i = 0; i <= 15; i++) {
      const t = i / 15;
      // Smooth logistic S-curve
      const s = 1 / (1 + Math.exp(-8 * (t - 0.5)));
      const sMin = 1 / (1 + Math.exp(4));
      const sMax = 1 / (1 + Math.exp(-4));
      const norm = (s - sMin) / (sMax - sMin);
      const x = 32 + t * 372;
      const y = 132 - norm * 114;
      points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    void bac;
    return points.join(' ');
  });

  readonly sCurveEvY = computed(() => {
    const bac = Math.max(1, this.metrics().evm.bac);
    const ratio = Math.max(0, Math.min(1, this.metrics().evm.ev / bac));
    return 132 - ratio * 114;
  });

  readonly sCurveAcY = computed(() => {
    const bac = Math.max(1, this.metrics().evm.bac);
    const ratio = Math.max(0, Math.min(1.15, this.metrics().evm.ac / bac));
    return Math.max(8, 132 - ratio * 114);
  });

  readonly onTimeProbability = computed(() => {
    const sim = this.simulation();
    if (!sim) return 0;
    return computeHistogramOnTimeProbability(sim.histogram ?? [], this.plan().meta.end);
  });

  readonly recommendedBufferDays = computed(() => {
    const sim = this.simulation();
    if (!sim) return 0;
    const p90 = sim.percentiles['P90']?.durationDays ?? sim.baselineDurationDays;
    return Math.max(0, Math.round(p90 - sim.baselineDurationDays));
  });

  readonly histogramBars = computed(() => {
    const sim = this.simulation();
    if (!sim || !sim.histogram.length) return [];
    const maxFreq = Math.max(0.01, ...sim.histogram.map((b) => b.frequency));
    const bw = 380 / sim.histogram.length;
    const endLimit = this.plan().meta.end;
    return sim.histogram.map((b, idx) => {
      const h = Math.max(3, (b.frequency / maxFreq) * 105);
      return {
        idx,
        x: 20 + idx * bw + 1,
        y: 120 - h,
        w: Math.max(4, bw - 3),
        h,
        withinDeadline: !endLimit || b.endDate <= endLimit
      };
    });
  });

  readonly breakdownCounts = computed(() => {
    const tasks = this.plan().tasks;
    const cpm = this.metrics().cpm;
    const doneIds = new Set(tasks.filter((t) => normalizeWorkflowStatus(t['status']) === 'completed').map((t) => t.id));
    let ready = 0;
    let blocked = 0;
    for (const t of tasks) {
      const st = normalizeWorkflowStatus(t['status']);
      if (st === 'blocked') blocked++;
      const preds = this.plan().links.filter((l) => l.target === t.id).map((l) => l.source);
      if (st === 'not-started' && preds.every((pid) => doneIds.has(pid))) ready++;
    }
    return { ready, blocked, critical: cpm.criticalTaskIds.size };
  });

  readonly breakdownRows = computed(() => {
    const p = this.plan();
    const cpm = this.metrics().cpm;
    const qf = this.quickFilter();
    const doneIds = new Set(p.tasks.filter((t) => normalizeWorkflowStatus(t['status']) === 'completed').map((t) => t.id));
    return p.tasks
      .map((task) => {
        const floatDays = cpm.metrics.get(task.id)?.totalFloat ?? 0;
        const critical = cpm.criticalTaskIds.has(task.id);
        const st = normalizeWorkflowStatus(task['status']);
        const preds = p.links.filter((l) => l.target === task.id).map((l) => l.source);
        const ready = st === 'not-started' && preds.every((pid) => doneIds.has(pid));
        return { task, floatDays, critical, ready, blocked: st === 'blocked' };
      })
      .filter((r) => {
        if (qf === 'critical') return r.critical;
        if (qf === 'blocked') return r.blocked;
        if (qf === 'ready') return r.ready;
        return true;
      });
  });

  runMonteCarlo(): void {
    try {
      const jd = toJantt(this.plan());
      const varianceMap: Record<UncertaintyPreset, { opt: number; pes: number }> = {
        low: { opt: 0.08, pes: 0.14 },
        standard: { opt: 0.2, pes: 0.35 },
        high: { opt: 0.32, pes: 0.56 }
      };
      const v = varianceMap[this.mcPreset()];
      const result = runMonteCarloSimulation(jd.tasks, {
        iterations: this.mcIterations(),
        defaultOptimisticVariance: v.opt,
        defaultPessimisticVariance: v.pes,
        seed: 42
      });
      this.simulation.set(result);
    } catch {
      this.simulation.set(null);
    }
  }

  statusText(status: 'ahead' | 'on-track' | 'behind' | 'under-budget' | 'on-budget' | 'over-budget'): string {
    return this.i18n.t(`analytics.evmStatus.${status}`);
  }

  formatDecimal(value: number, digits: number): string {
    return this.i18n.formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  formatCurrency(amount: number): string {
    return this.i18n.formatCurrency(amount);
  }
}
