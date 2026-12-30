import { getTheme, renderJantt } from '@jantt/core';
import type { JanttData, JanttInstance, JanttOptions, Task } from '@jantt/core';
import type { RendererBridgeCallbacks, RendererBridgeOptions } from '../contracts/project-plan';
import { isTokenThemePreset } from '../theme/theme';
import { de } from '@jantt/core/locales/de';

const HOVER_CARD_TOKENS = [
  '--jantt-accent', '--jantt-bg', '--jantt-border', '--jantt-border-strong', '--jantt-border-subtle',
  '--jantt-font-mono', '--jantt-font-sans', '--jantt-surface', '--jantt-text', '--jantt-text-dim',
  '--jantt-text-muted'
];

/**
 * Encapsulates `@jantt/core`'s `renderJantt`, `update()`, and `destroy()`
 * strictly for browser execution (invoked only after `afterNextRender`) with safe teardown,
 * suppressed built-in sidebar drawer, and keyboard task opening.
 */
export class JanttChartBridge {
  private instance: JanttInstance | null = null;
  private sidebarSink: HTMLElement | null = null;
  private lifecycle = new AbortController();
  private destroyed = false;
  private syncing = false;
  private suppressNextAddCommit = false;
  private lastData: JanttData | null = null;
  private currentOptions: RendererBridgeOptions;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: RendererBridgeCallbacks,
    options: RendererBridgeOptions
  ) {
    this.currentOptions = { ...options };
  }

  mount(initialData: JanttData): void {
    if (this.destroyed) return;
    this.lastData = structuredClone(initialData);
    this.destroyInstanceOnly();

    // Isolated hidden sidebar sink per chart instance so multiple charts never collide
    const sink = document.createElement('div');
    sink.className = 'ngx-jantt-hidden-sidebar';
    sink.setAttribute('aria-hidden', 'true');
    this.container.parentElement?.appendChild(sink);
    this.sidebarSink = sink;

    const janttOptions = this.buildJanttOptions();
    this.syncing = true;
    try {
      this.instance = renderJantt(this.container, structuredClone(this.lastData), janttOptions);
      this.releaseChartTokens();
      this.decorateKeyboardTargets();
    } finally {
      this.syncing = false;
    }

    this.attachDelegatedListeners();
  }

  update(data: JanttData, options?: Partial<RendererBridgeOptions>): void {
    if (this.destroyed) return;
    this.lastData = structuredClone(data);
    if (options) {
      this.currentOptions = { ...this.currentOptions, ...options };
    }
    if (!this.instance) return;

    this.syncing = true;
    try {
      this.instance.update(structuredClone(this.lastData), this.buildJanttOptions());
      this.releaseChartTokens();
      this.decorateKeyboardTargets();
    } finally {
      this.syncing = false;
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.lifecycle.abort();
    this.destroyInstanceOnly();
  }

  private destroyInstanceOnly(): void {
    if (this.instance) {
      try {
        this.instance.destroy();
      } catch {
        // Ignore teardown errors on already detached DOM
      }
      this.instance = null;
    }
    if (this.sidebarSink) {
      this.sidebarSink.remove();
      this.sidebarSink = null;
    }
  }

  /** Hover cards mount on `<body>`, outside the host, so core needs the host's resolved tokens for them. */
  private readHoverCardTokens(): Record<string, string> {
    const style = getComputedStyle(this.container);
    const tokens = Object.fromEntries(HOVER_CARD_TOKENS.map((name) => [name, style.getPropertyValue(name)]));
    // The card uses the accent for small text, where a fill colour is too dark in dark mode.
    return { ...tokens, '--jantt-accent': tokens['--jantt-text'] };
  }

  /** Core also pins those tokens on the chart itself, which must keep following the page's live tokens. */
  private releaseChartTokens(): void {
    if (!isTokenThemePreset(this.currentOptions.theme)) return;
    const chart = this.container.querySelector<HTMLElement>('.jantt-container');
    for (const name of HOVER_CARD_TOKENS) chart?.style.removeProperty(name);
  }

  private buildJanttOptions(): JanttOptions {
    const themeId = this.currentOptions.theme;
    const usesTokens = isTokenThemePreset(themeId);
    const themeDef = usesTokens ? undefined : getTheme(themeId ?? '');
    return {
      locale: this.currentOptions.locale === 'de' ? de : 'en',
      readOnly: this.currentOptions.readOnly,
      autoCascade: this.currentOptions.autoCascade,
      theme: usesTokens ? this.readHoverCardTokens() : themeDef?.vars,
      // A core theme class would overwrite the design tokens the chart inherits from its host.
      themeClassName: usesTokens ? '' : (themeDef?.className ?? 'jantt-theme-light'),
      viewport: {
        autoCascade: this.currentOptions.autoCascade
      },
      sidebarContainer: this.sidebarSink ?? undefined,
      renderDetail: (task: Task, _container: HTMLElement, api) => {
        // Immediately close @jantt/core's built-in sidebar so only the Angular dialog opens.
        // Using renderDetail handles editable, readOnly, and locked bar/row clicks uniformly.
        api.close();
        if (this.destroyed) return;
        const knownTask = this.lastData?.tasks.some((t) => t.id === task.id);
        if (knownTask) {
          this.callbacks.onTaskSelected(task.id);
        }
      },
      onTaskAdd: () => {
        if (this.destroyed) return;
        // Intercept built-in "+ Add Task" to open Angular's create dialog without committing an orphan
        this.suppressNextAddCommit = true;
        this.callbacks.onTaskAddRequested();
      },
      onCommit: (draft: JanttData) => {
        if (this.destroyed || this.syncing) return;
        if (this.suppressNextAddCommit) {
          this.suppressNextAddCommit = false;
          if (this.lastData) {
            this.update(this.lastData);
          }
          return;
        }
        this.callbacks.onCommit(structuredClone(draft));
      },
      onError: (error: Error) => {
        if (this.destroyed) return;
        this.callbacks.onError(error);
      }
    };
  }

  private attachDelegatedListeners(): void {
    this.lifecycle.abort();
    this.lifecycle = new AbortController();
    const signal = this.lifecycle.signal;

    this.container.addEventListener(
      'keydown',
      (event: KeyboardEvent) => {
        if (this.destroyed) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (target.closest('button, input, select, textarea, a')) return;
        const taskEl = target.closest<HTMLElement>('[data-task-id], [data-row-id]');
        const taskId = taskEl?.getAttribute('data-task-id') || taskEl?.getAttribute('data-row-id');
        if (taskId) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.callbacks.onTaskSelected(taskId);
        }
      },
      { capture: true, signal }
    );
  }

  private decorateKeyboardTargets(): void {
    const elements = this.container.querySelectorAll<HTMLElement>(
      '.jantt-task-bar[data-task-id], .jantt-label-row[data-task-id], .jantt-label-row[data-row-id]'
    );
    elements.forEach((el) => {
      if (!el.hasAttribute('tabindex')) {
        el.setAttribute('tabindex', '0');
      }
      if (!el.hasAttribute('role')) {
        el.setAttribute('role', 'button');
      }
    });
  }
}
