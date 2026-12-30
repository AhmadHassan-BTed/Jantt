import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewEncapsulation,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild
} from '@angular/core';
import '../i18n/register-de-workspace';
import { calculateCriticalPath, diffDays, type CriticalPathResult } from '@jantt/core';
import { toJantt, type ProjectPlan, type ProjectTask } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { IsoDatePipe } from '../i18n/iso-date.pipe';
import { TranslatePipe } from '../i18n/t.pipe';
import { WorkspaceFilterService } from './workspace-filter.service';

const headerH = 44;
const rowH = 34;

interface BarRect {
  task: ProjectTask;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  progress: number;
  dimmed: boolean;
  dimReason?: string;
  critical: boolean;
}

@Component({
  selector: 'app-canvas-view',
  standalone: true,
  imports: [IsoDatePipe, TranslatePipe],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './styles/canvas-view.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ws-canvas-shell" data-testid="ws-canvas-view">
      <div class="ws-canvas-bar">
        <div class="ws-canvas-bar-left">
          <span class="ws-canvas-engine-badge">
            {{ 'canvas.badge' | t }}
          </span>
          <span class="ws-muted ws-small">
            {{ 'canvas.hint' | t : { count: evalResult().visibleTasks.length } }}
          </span>
        </div>
        <div class="ws-canvas-bar-right">
          <button type="button" class="ws-btn ws-btn-sm" (click)="zoomBy(1.25)">{{ 'canvas.zoomIn' | t }}</button>
          <button type="button" class="ws-btn ws-btn-sm" (click)="zoomBy(0.8)">{{ 'canvas.zoomOut' | t }}</button>
          <span class="ws-mono-pill">{{ 'canvas.unitPerDay' | t : { px: dayWidth().toFixed(0) } }}</span>
          <button type="button" class="ws-btn ws-btn-sm" (click)="jumpToday()">{{ 'canvas.today' | t }}</button>
          <button type="button" class="ws-btn ws-btn-sm" (click)="fitHorizon()">{{ 'canvas.fit' | t }}</button>
          <button
            type="button"
            class="ws-btn ws-btn-sm"
            [class.is-active]="showRadar()"
            data-testid="canvas-toggle-radar"
            (click)="showRadar.set(!showRadar())"
          >
            {{ 'canvas.radar' | t }}
          </button>
          <button type="button" class="ws-btn ws-btn-sm" (click)="resetView()">{{ 'common.reset' | t }}</button>
          <button
            type="button"
            class="ws-btn ws-btn-sm"
            [class.is-active-danger]="showCriticalPath()"
            data-testid="canvas-toggle-critical"
            (click)="showCriticalPath.set(!showCriticalPath())"
          >
            {{ 'canvas.criticalPath' | t : { count: criticalIds().size } }}
          </button>
        </div>
      </div>

      <div class="ws-canvas-viewport" #viewportRef>
        <canvas
          #mainCanvas
          class="ws-main-canvas"
          (pointerdown)="onCanvasPointerDown($event)"
          (pointermove)="onCanvasPointerMove($event)"
          (pointerup)="onCanvasPointerUp($event)"
          (pointercancel)="onCanvasPointerUp($event)"
          (pointerleave)="hoveredBar.set(null)"
          (wheel)="onCanvasWheel($event)"
        ></canvas>

        @if (hoveredBar(); as hb) {
          <div
            class="ws-canvas-tooltip"
            [style.left.px]="tooltipPos().x"
            [style.top.px]="tooltipPos().y"
          >
            <div class="ws-canvas-tt-head">
              <span class="ws-dot" [style.background]="hb.color"></span>
              <strong>{{ hb.task.title }}</strong>
              @if (hb.critical && showCriticalPath()) {
                <span class="ws-badge ws-badge-bad">{{ 'canvas.criticalBadge' | t }}</span>
              }
            </div>
            <div class="ws-canvas-tt-meta">
              <span>{{ hb.task.id }}</span>
              <span>{{ hb.task.start | isoDate }} → {{ hb.task.end | isoDate }}</span>
              <span>{{ Math.round(hb.progress * 100) }}%</span>
            </div>
            @if (hb.task['assignee']) {
              <div class="ws-canvas-tt-sub">{{ hb.task['assignee'] }}</div>
            }
          </div>
        }

        @if (showRadar()) {
          <div class="ws-radar-card" data-testid="ws-canvas-radar">
            <div class="ws-radar-head">
              <span>{{ 'canvas.radarTitle' | t }}</span>
              <span>{{ 'canvas.radarTasks' | t : { count: evalResult().visibleTasks.length } }}</span>
            </div>
            <canvas
              #radarCanvas
              width="220"
              height="104"
              class="ws-radar-canvas"
              (pointerdown)="onRadarPointer($event)"
              (pointermove)="onRadarPointerMove($event)"
            ></canvas>
          </div>
        }
      </div>
    </section>
  `
})
export class CanvasViewComponent implements AfterViewInit, OnDestroy {
  readonly plan = input.required<ProjectPlan>();
  readonly theme = input<string>('swiss-light');
  readonly taskSelect = output<string>();

  protected readonly Math = Math;
  protected readonly filterService = inject(WorkspaceFilterService);
  private readonly i18n = inject(I18nService);

  private readonly viewportRef = viewChild<ElementRef<HTMLElement>>('viewportRef');
  private readonly mainCanvasRef = viewChild<ElementRef<HTMLCanvasElement>>('mainCanvas');
  private readonly radarCanvasRef = viewChild<ElementRef<HTMLCanvasElement>>('radarCanvas');

  readonly showRadar = signal(true);
  readonly showCriticalPath = signal(true);
  readonly dayWidth = signal(18);
  readonly scrollX = signal(0);
  readonly scrollY = signal(0);
  readonly hoveredBar = signal<BarRect | null>(null);
  readonly tooltipPos = signal({ x: 16, y: 16 });

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private barRects: BarRect[] = [];
  private isPanning = false;
  private didDragPan = false;
  private panStartX = 0;
  private panStartY = 0;
  private originScrollX = 0;
  private originScrollY = 0;
  private isRadarDragging = false;
  private radarAbort: AbortController | null = null;
  private lastPlanId = '';

  protected readonly criticalResult = computed<CriticalPathResult | null>(() => {
    try {
      const jd = toJantt(this.plan());
      return calculateCriticalPath(jd.tasks, {
        defaultGapDays: jd.meta?.defaultGapDays ?? 1
      });
    } catch {
      return null;
    }
  });

  protected readonly criticalIds = computed<ReadonlySet<string>>(
    () => this.criticalResult()?.criticalTaskIds ?? new Set<string>()
  );

  protected readonly evalResult = computed(() =>
    this.filterService.evaluateTasks(this.plan(), this.criticalIds())
  );

  protected readonly horizon = computed(() => {
    const p = this.plan();
    const tasks = p.tasks;
    let minDate = p.meta.start || tasks[0]?.start || '2027-01-01';
    let maxDate = p.meta.end || tasks[0]?.end || '2027-02-28';
    for (const t of tasks) {
      if (t.start < minDate) minDate = t.start;
      if (t.end > maxDate) maxDate = t.end;
    }
    const spanDays = Math.max(14, diffDays(minDate, maxDate) + 6);
    return { minDate, maxDate, spanDays };
  });

  constructor() {
    effect(() => {
      const p = this.plan();
      this.theme();
      this.i18n.dateLocale();
      this.evalResult();
      this.dayWidth();
      this.scrollX();
      this.scrollY();
      this.showCriticalPath();
      this.showRadar();

      if (p.id !== this.lastPlanId) {
        this.lastPlanId = p.id;
        queueMicrotask(() => this.fitHorizon());
      } else {
        this.scheduleDraw();
      }
    });
  }

  ngAfterViewInit(): void {
    const vp = this.viewportRef()?.nativeElement;
    if (vp && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleDraw());
      this.resizeObserver.observe(vp);
    }
    queueMicrotask(() => this.fitHorizon());
  }

  ngOnDestroy(): void {
    this.radarAbort?.abort();
    this.radarAbort = null;
    this.resizeObserver?.disconnect();
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
  }

  zoomBy(factor: number): void {
    const next = Math.max(2, Math.min(80, this.dayWidth() * factor));
    this.dayWidth.set(next);
  }

  fitHorizon(): void {
    const vp = this.viewportRef()?.nativeElement;
    const width = vp ? Math.max(360, vp.clientWidth - 48) : 900;
    const span = this.horizon().spanDays;
    this.dayWidth.set(Math.max(2.5, Math.min(48, width / span)));
    this.scrollX.set(-20);
    this.scrollY.set(0);
    this.scheduleDraw();
  }

  resetView(): void {
    this.dayWidth.set(18);
    this.scrollX.set(-20);
    this.scrollY.set(0);
    this.scheduleDraw();
  }

  jumpToday(): void {
    const today = this.filterService.referenceDate();
    const { minDate } = this.horizon();
    const offsetDays = diffDays(minDate, today);
    const vpWidth = this.viewportRef()?.nativeElement.clientWidth ?? 900;
    this.scrollX.set(offsetDays * this.dayWidth() - vpWidth / 3);
    this.scheduleDraw();
  }

  onCanvasPointerDown(ev: PointerEvent): void {
    const canvas = this.mainCanvasRef()?.nativeElement;
    if (!canvas) return;
    canvas.setPointerCapture(ev.pointerId);
    this.isPanning = true;
    this.didDragPan = false;
    this.panStartX = ev.clientX;
    this.panStartY = ev.clientY;
    this.originScrollX = this.scrollX();
    this.originScrollY = this.scrollY();
  }

  onCanvasPointerMove(ev: PointerEvent): void {
    const canvas = this.mainCanvasRef()?.nativeElement;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;

    if (this.isPanning) {
      const dx = ev.clientX - this.panStartX;
      const dy = ev.clientY - this.panStartY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this.didDragPan = true;
      this.panTo(this.originScrollX - dx, this.originScrollY - dy);
      return;
    }

    const hit =
      my >= 44
        ? this.barRects.find((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h)
        : undefined;
    this.hoveredBar.set(hit ?? null);
    if (hit) {
      this.tooltipPos.set({
        x: Math.min(rect.width - 260, Math.max(12, mx + 14)),
        y: Math.min(rect.height - 96, Math.max(46, my + 14))
      });
    }
  }

  onCanvasPointerUp(ev: PointerEvent): void {
    const canvas = this.mainCanvasRef()?.nativeElement;
    if (canvas?.hasPointerCapture(ev.pointerId)) {
      canvas.releasePointerCapture(ev.pointerId);
    }
    const wasClick = !this.didDragPan;
    this.isPanning = false;
    if (wasClick && canvas) {
      const rect = canvas.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const hit =
        my >= 44
          ? this.barRects.find((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h)
          : undefined;
      if (hit) this.taskSelect.emit(hit.task.id);
    }
  }

  onCanvasWheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) {
      const factor = ev.deltaY < 0 ? 1.15 : 0.87;
      this.zoomBy(factor);
      return;
    }
    if (ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) {
      this.panTo(this.scrollX() + (ev.shiftKey ? ev.deltaY : ev.deltaX), this.scrollY());
    } else {
      this.panTo(this.scrollX(), this.scrollY() + ev.deltaY);
    }
  }

  /** Keeps part of the plan in view, otherwise panning ends on an empty canvas. */
  private panTo(x: number, y: number): void {
    const viewWidth = this.viewportRef()?.nativeElement.clientWidth ?? 0;
    const planWidth = this.horizon().spanDays * this.dayWidth();
    this.scrollX.set(Math.min(planWidth - 120, Math.max(120 - viewWidth, x)));
    this.scrollY.set(this.clampScrollY(y));
  }

  private clampScrollY(y: number): number {
    const viewHeight = this.viewportRef()?.nativeElement.clientHeight ?? 0;
    const planHeight = headerH + 24 + this.evalResult().visibleTasks.length * rowH;
    return Math.max(0, Math.min(planHeight - viewHeight, y));
  }

  onRadarPointer(ev: PointerEvent): void {
    this.radarAbort?.abort();
    const controller = new AbortController();
    this.radarAbort = controller;
    this.isRadarDragging = true;
    this.panToRadarPoint(ev);
    const onUp = () => {
      this.isRadarDragging = false;
      controller.abort();
      if (this.radarAbort === controller) {
        this.radarAbort = null;
      }
    };
    window.addEventListener('pointerup', onUp, { signal: controller.signal });
    window.addEventListener('pointercancel', onUp, { signal: controller.signal });
  }

  onRadarPointerMove(ev: PointerEvent): void {
    if (this.isRadarDragging) this.panToRadarPoint(ev);
  }

  private panToRadarPoint(ev: PointerEvent): void {
    const radar = this.radarCanvasRef()?.nativeElement;
    const vp = this.viewportRef()?.nativeElement;
    if (!radar || !vp) return;
    const rect = radar.getBoundingClientRect();
    const fracX = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const totalW = this.horizon().spanDays * this.dayWidth();
    this.scrollX.set(fracX * totalW - vp.clientWidth / 2);
  }

  private scheduleDraw(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.drawAll();
    });
  }

  private drawAll(): void {
    const canvas = this.mainCanvasRef()?.nativeElement;
    const vp = this.viewportRef()?.nativeElement;
    if (!canvas || !vp) return;

    const width = Math.max(320, vp.clientWidth);
    const height = Math.max(340, vp.clientHeight);
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const style = getComputedStyle(document.documentElement);
    const bg = style.getPropertyValue('--jantt-bg').trim() || '#ffffff';
    const surface = style.getPropertyValue('--jantt-surface').trim() || '#f8fafc';
    const border = style.getPropertyValue('--jantt-border-subtle').trim() || '#e2e8f0';
    const text = style.getPropertyValue('--jantt-text').trim() || '#0f172a';
    const muted = style.getPropertyValue('--jantt-text-muted').trim() || '#64748b';
    const accent = style.getPropertyValue('--jantt-accent').trim() || '#036a9e';
    const critColor = style.getPropertyValue('--jantt-critical').trim() || '#dc2626';
    const font = style.getPropertyValue('--jantt-font-sans').trim() || 'system-ui, sans-serif';
    const todayColor = style.getPropertyValue('--jantt-today').trim() || '#f43f5e';

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const barH = 20;
    const dw = this.dayWidth();
    const sx = this.scrollX();
    const sy = this.clampScrollY(this.scrollY());
    const { minDate, spanDays } = this.horizon();
    const { visibleTasks, dimmedMap } = this.evalResult();
    const critIds = this.criticalIds();
    const p = this.plan();

    // Weekend & month gridlines
    ctx.save();
    for (let d = 0; d < spanDays; d++) {
      const x = d * dw - sx;
      if (x + dw < 0 || x > width) continue;
      const dt = new Date(`${minDate}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() + d);
      const dayOfWeek = dt.getUTCDay();
      if ((dayOfWeek === 0 || dayOfWeek === 6) && dw >= 5) {
        ctx.fillStyle = surface;
        ctx.fillRect(x, headerH, dw, height - headerH);
      }
      if (dt.getUTCDate() === 1) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, headerH);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Task coordinates & links
    const taskRectMap = new Map<string, BarRect>();
    this.barRects = [];

    visibleTasks.forEach((task, idx) => {
      const startOff = diffDays(minDate, task.start);
      const durDays = Math.max(1, diffDays(task.start, task.end) + 1);
      const x = startOff * dw - sx;
      const w = Math.max(10, durDays * dw);
      const y = headerH + 12 + idx * rowH - sy + (rowH - barH) / 2;
      const catColor = task.color || p.categories?.[task.category ?? '']?.color || accent;
      const prog = Math.max(0, Math.min(1, Number(task['progress'] ?? 0)));
      const dimReason = dimmedMap.get(task.id);
      const rect: BarRect = {
        task,
        x,
        y,
        w,
        h: barH,
        color: catColor,
        progress: prog,
        dimmed: Boolean(dimReason),
        dimReason,
        critical: critIds.has(task.id)
      };
      this.barRects.push(rect);
      taskRectMap.set(task.id, rect);
    });

    // Orthogonal dependency connectors
    ctx.save();
    for (const link of p.links) {
      const src = taskRectMap.get(link.source);
      const dst = taskRectMap.get(link.target);
      if (!src || !dst) continue;
      if (Math.max(src.y, dst.y) < headerH - 20 || Math.min(src.y, dst.y) > height + 20) continue;

      const x1 = src.x + src.w;
      const y1 = src.y + src.h / 2;
      const x2 = dst.x;
      const y2 = dst.y + dst.h / 2;
      const isCritLink = this.showCriticalPath() && src.critical && dst.critical;

      ctx.strokeStyle = isCritLink ? critColor : accent;
      ctx.globalAlpha = src.dimmed || dst.dimmed ? 0.25 : 0.72;
      ctx.lineWidth = isCritLink ? 1.8 : 1.2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      const midX = x1 + 10;
      if (x2 >= midX) {
        ctx.lineTo(midX, y1);
        ctx.lineTo(midX, y2);
        ctx.lineTo(x2, y2);
      } else {
        const jogY = y2 > y1 ? y1 + rowH * 0.45 : y1 - rowH * 0.45;
        ctx.lineTo(midX, y1);
        ctx.lineTo(midX, jogY);
        ctx.lineTo(x2 - 10, jogY);
        ctx.lineTo(x2 - 10, y2);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();

      // Arrowhead
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 5, y2 - 3);
      ctx.lineTo(x2 - 5, y2 + 3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Task bars
    ctx.font = `600 11px ${font}`;
    for (const r of this.barRects) {
      if (r.y + r.h < headerH || r.y > height) continue;
      ctx.save();
      ctx.globalAlpha = r.dimmed ? 0.3 : 1;

      const isMilestone = r.task.start === r.task.end && Boolean(r.task['locked']);
      if (isMilestone) {
        const cx = r.x + Math.min(r.w / 2, 8);
        const cy = r.y + r.h / 2;
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.moveTo(cx, cy - 8);
        ctx.lineTo(cx + 8, cy);
        ctx.lineTo(cx, cy + 8);
        ctx.lineTo(cx - 8, cy);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = text;
        ctx.fillText(r.task.title, cx + 14, cy + 4);
      } else {
        // Base rounded bar
        ctx.fillStyle = r.color;
        ctx.globalAlpha = r.dimmed ? 0.2 : 0.24;
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, 5);
        ctx.fill();

        // Progress fill
        if (r.progress > 0) {
          ctx.globalAlpha = r.dimmed ? 0.3 : 0.92;
          ctx.beginPath();
          ctx.roundRect(r.x, r.y, Math.max(6, r.w * r.progress), r.h, 5);
          ctx.fill();
        }

        // Border / critical ring
        ctx.globalAlpha = r.dimmed ? 0.35 : 1;
        ctx.strokeStyle = this.showCriticalPath() && r.critical ? critColor : r.color;
        ctx.lineWidth = this.showCriticalPath() && r.critical ? 2 : 1;
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, 5);
        ctx.stroke();

        // Task label
        ctx.fillStyle = text;
        const label = `${r.task['wbs'] ? r.task['wbs'] + ' ' : ''}${r.task.title}`;
        const labelX = r.x + r.w + 8;
        ctx.fillText(label, labelX, r.y + 14);
      }
      ctx.restore();
    }

    // Vertical Today line
    const todayOff = diffDays(minDate, this.filterService.referenceDate());
    const todayX = todayOff * dw - sx;
    if (todayX >= 0 && todayX <= width) {
      ctx.save();
      ctx.strokeStyle = todayColor;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(todayX, headerH);
      ctx.lineTo(todayX, height);
      ctx.stroke();
      ctx.restore();
    }

    // Sticky top header strip (Month labels)
    ctx.save();
    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, width, headerH);
    ctx.strokeStyle = border;
    ctx.beginPath();
    ctx.moveTo(0, headerH);
    ctx.lineTo(width, headerH);
    ctx.stroke();

    ctx.fillStyle = muted;
    ctx.font = `600 11px ${font}`;
    const monthLabel = new Intl.DateTimeFormat(this.i18n.dateLocale(), { month: 'short', year: 'numeric', timeZone: 'UTC' });
    let lastMonthKey = '';
    for (let d = 0; d < spanDays; d++) {
      const x = d * dw - sx;
      if (x < -120 || x > width) continue;
      const dt = new Date(`${minDate}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() + d);
      const mKey = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      if (mKey !== lastMonthKey && (dt.getUTCDate() <= 3 || d === 0)) {
        lastMonthKey = mKey;
        ctx.fillText(monthLabel.format(dt), Math.max(8, x + 6), 26);
      }
    }
    ctx.restore();

    if (this.showRadar()) {
      this.drawRadar(width, height, headerH, spanDays, visibleTasks, critIds, bg, accent, critColor);
    }
  }

  private drawRadar(
    vpWidth: number,
    vpHeight: number,
    headerH: number,
    spanDays: number,
    tasks: ProjectTask[],
    critIds: ReadonlySet<string>,
    bg: string,
    accent: string,
    critColor: string
  ): void {
    const radar = this.radarCanvasRef()?.nativeElement;
    if (!radar) return;
    const ctx = radar.getContext('2d');
    if (!ctx) return;

    const rw = radar.width;
    const rh = radar.height;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, rw, rh);

    const { minDate } = this.horizon();
    const scaleX = rw / Math.max(1, spanDays);
    const scaleY = rh / Math.max(1, tasks.length * 34 + headerH + 24);

    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      const x = diffDays(minDate, t.start) * scaleX;
      const w = Math.max(3, (diffDays(t.start, t.end) + 1) * scaleX);
      const y = (headerH + 12 + i * 34) * scaleY;
      ctx.fillStyle = this.showCriticalPath() && critIds.has(t.id) ? critColor : accent;
      ctx.fillRect(x, y, w, Math.max(2, 16 * scaleY));
    }

    // Viewport frame
    const dw = this.dayWidth();
    const vx = (this.scrollX() / dw) * scaleX;
    const vw = (vpWidth / dw) * scaleX;
    const vy = this.scrollY() * scaleY;
    const vh = vpHeight * scaleY;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(Math.max(1, vx), Math.max(1, vy), Math.min(rw - 2, vw), Math.min(rh - 2, vh));
  }
}
