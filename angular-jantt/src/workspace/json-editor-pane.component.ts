import { ChangeDetectionStrategy, Component, OnDestroy, ViewEncapsulation, computed, effect, inject, input, output, signal } from '@angular/core';
import '../i18n/register-de-workspace';
import { checkProject, type ProjectPlan } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { TranslatePipe } from '../i18n/t.pipe';

@Component({
  selector: 'app-json-editor-pane',
  standalone: true,
  imports: [TranslatePipe],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './styles/json-editor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="ws-json-pane" data-testid="ws-json-pane">
      <div class="ws-json-header">
        <div class="ws-json-title-row">
          <span class="ws-json-brace">&#123; &#125;</span>
          <strong>{{ 'jsonEditor.title' | t }}</strong>
          <span class="ws-live-dot" [title]="'jsonEditor.syncedTitle' | t"></span>
        </div>
        <div class="ws-json-actions">
          <button type="button" class="ws-btn ws-btn-sm" [title]="'jsonEditor.formatTitle' | t" (click)="formatJson()">
            {{ 'common.format' | t }}
          </button>
          <button type="button" class="ws-btn ws-btn-sm" [title]="'jsonEditor.copyTitle' | t" (click)="copyJson()">
            {{ copied() ? ('jsonEditor.copied' | t) : ('common.copy' | t) }}
          </button>
          <button
            type="button"
            class="ws-btn ws-btn-sm"
            [disabled]="!isDirty()"
            (click)="resetBuffer()"
          >
            {{ 'common.reset' | t }}
          </button>
          <button
            type="button"
            class="ws-btn ws-btn-primary ws-btn-sm"
            data-testid="ws-json-apply"
            [disabled]="readOnly() || !validation().valid || !isDirty()"
            (click)="applyJson()"
          >
            {{ 'common.apply' | t }}
          </button>
          <button
            type="button"
            class="ws-btn ws-btn-sm"
            [title]="'jsonEditor.collapseTitle' | t"
            data-testid="ws-json-collapse"
            (click)="collapseRequest.emit()"
          >
            ‹
          </button>
        </div>
      </div>

      <textarea
        class="ws-json-textarea"
        spellcheck="false"
        [attr.aria-label]="'nav.jsonToggle' | t"
        data-testid="ws-json-textarea"
        [readOnly]="readOnly()"
        [value]="text()"
        (input)="onInput($any($event.target).value)"
      ></textarea>

      <div class="ws-json-footer">
        @if (readOnly() && !isDirty()) {
          <span class="ws-badge ws-badge-info" data-testid="ws-json-readonly">
            {{ 'jsonEditor.readOnly' | t }}
          </span>
        } @else if (validation().valid) {
          <span class="ws-badge ws-badge-good" data-testid="ws-json-valid">
            {{ 'jsonEditor.valid' | t : { count: plan().tasks.length, revision: plan().revision } }}
          </span>
        } @else {
          <span class="ws-badge ws-badge-bad" data-testid="ws-json-invalid">
            {{ validation().message }}
          </span>
        }
        @if (validation().error && (!readOnly() || isDirty())) {
          <div class="ws-banner ws-banner-error ws-small" data-testid="ws-json-error">
            {{ validation().error }}
          </div>
        }
      </div>
    </aside>
  `
})
export class JsonEditorPaneComponent implements OnDestroy {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly planApply = output<ProjectPlan>();
  readonly collapseRequest = output<void>();

  private readonly i18n = inject(I18nService);
  readonly text = signal('');
  readonly isDirty = signal(false);
  readonly copied = signal(false);
  private lastPlanId = '';
  private pendingApplyBase: ProjectPlan | null = null;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const p = this.plan();
      if (this.lastPlanId && this.lastPlanId !== p.id) {
        this.isDirty.set(false);
        this.pendingApplyBase = null;
      } else if (this.pendingApplyBase !== null && p !== this.pendingApplyBase) {
        this.isDirty.set(false);
        this.pendingApplyBase = null;
      }
      this.lastPlanId = p.id;
      if (!this.isDirty()) {
        this.text.set(JSON.stringify(p, null, 2));
      }
    });
  }

  ngOnDestroy(): void {
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  readonly validation = computed<{
    valid: boolean;
    message: string;
    error: string | null;
    parsed: ProjectPlan | null;
  }>(() => {
    const raw = this.text();
    const locale = this.i18n.locale();
    try {
      const parsed = JSON.parse(raw) as ProjectPlan;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.links)) {
        return {
          valid: false,
          message: this.i18n.t('jsonEditor.schemaInvalid'),
          error: this.i18n.t('jsonEditor.schemaError'),
          parsed: null
        };
      }
      if (parsed.id !== this.plan().id) {
        return {
          valid: false,
          message: this.i18n.t('jsonEditor.idImmutable'),
          error: this.i18n.t('jsonEditor.idImmutableError', { id: this.plan().id }),
          parsed: null
        };
      }
      const check = checkProject(parsed, this.plan(), undefined, {
        autoResolve: false,
        allowLockChanges: false,
        locale
      });
      if (!check.ok) {
        return {
          valid: false,
          message: check.issues[0]?.code || this.i18n.t('jsonEditor.ruleError'),
          error: check.issues[0]?.message || this.i18n.t('jsonEditor.ruleErrorFallback'),
          parsed: null
        };
      }
      return { valid: true, message: 'OK', error: null, parsed };
    } catch (err) {
      return {
        valid: false,
        message: this.i18n.t('jsonEditor.syntaxError'),
        error: err instanceof Error ? err.message : String(err),
        parsed: null
      };
    }
  });

  onInput(value: string): void {
    this.text.set(value);
    this.isDirty.set(true);
  }

  formatJson(): void {
    try {
      const obj = JSON.parse(this.text());
      this.text.set(JSON.stringify(obj, null, 2));
    } catch {
      // ignore parse errors during format click
    }
  }

  async copyJson(): Promise<void> {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(this.text());
        this.copied.set(true);
        if (this.copyTimer !== null) clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() => {
          this.copied.set(false);
          this.copyTimer = null;
        }, 1800);
      }
    } catch {
      // ignore clipboard restrictions
    }
  }

  resetBuffer(): void {
    this.isDirty.set(false);
    this.pendingApplyBase = null;
    this.text.set(JSON.stringify(this.plan(), null, 2));
  }

  applyJson(): void {
    if (this.readOnly()) return;
    const v = this.validation();
    if (!v.valid || !v.parsed) return;
    const current = this.plan();
    const candidate: ProjectPlan = {
      ...v.parsed,
      id: current.id,
      revision: current.revision
    };
    this.pendingApplyBase = current;
    this.planApply.emit(candidate);
  }
}
