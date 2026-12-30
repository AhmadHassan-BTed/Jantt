import { ChangeDetectionStrategy, Component, OnDestroy, computed, input, output, signal } from '@angular/core';
import '../i18n/register-de-workspace';
import { compressPlanToUrlPayload } from '@jantt/core';
import { toJantt, type ProjectPlan } from 'ngx-jantt';
import { TranslatePipe } from '../i18n/t.pipe';

@Component({
  selector: 'app-share-modal',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .ws-copy-row, .ws-copy-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
    .ws-copy-row input { flex: 1; }
  `],
  template: `
    <div class="ws-modal-backdrop" (click)="closed.emit()">
      <div
        class="ws-modal-card"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="'share.ariaLabel' | t"
        data-testid="ws-share-modal"
        (click)="$event.stopPropagation()"
        (keydown.escape)="closed.emit()"
      >
        <div class="ws-modal-head">
          <h3>{{ 'share.title' | t }}</h3>
          <button type="button" class="ws-btn ws-btn-sm" (click)="closed.emit()">{{ 'common.close' | t }}</button>
        </div>

        <div class="ws-modal-section">
          <label class="ws-small"><strong>{{ 'share.snapshotLabel' | t }}</strong></label>
          <p class="ws-muted ws-small">{{ 'share.snapshotHint' | t }}</p>
          <div class="ws-copy-row">
            <input type="text" readonly class="ws-search-input ws-mono" [attr.aria-label]="'share.snapshotLabel' | t" [value]="shareUrl()" />
            <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" (click)="copy(shareUrl(), 'url')">
              {{ copiedKey() === 'url' ? ('share.copied' | t) : ('share.copyLink' | t) }}
            </button>
          </div>
        </div>

        <div class="ws-modal-section">
          <label class="ws-small"><strong>{{ 'share.snippetLabel' | t }}</strong></label>
          <textarea rows="5" readonly class="ws-textarea ws-mono" [attr.aria-label]="'share.snippetLabel' | t">{{ angularSnippet }}</textarea>
          <div class="ws-copy-actions">
            <button type="button" class="ws-btn ws-btn-sm" (click)="copy(angularSnippet, 'ngx')">
              {{ copiedKey() === 'ngx' ? ('share.copiedSnippet' | t) : ('share.copySnippet' | t) }}
            </button>
            <button type="button" class="ws-btn ws-btn-sm" (click)="copy(jsonText(), 'json')">
              {{ copiedKey() === 'json' ? ('share.copiedJson' | t) : ('share.copyJson' | t) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  `
})
export class ShareModalComponent implements OnDestroy {
  readonly plan = input.required<ProjectPlan>();
  readonly closed = output<void>();

  readonly copiedKey = signal<string | null>(null);
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  readonly angularSnippet = `import { NgxJanttComponent } from 'ngx-jantt';\n\n<ngx-jantt [(plan)]="plan" [theme]="'auto'" />`;

  readonly jsonText = computed(() => JSON.stringify(this.plan(), null, 2));

  readonly shareUrl = computed(() => {
    try {
      const encoded = compressPlanToUrlPayload(toJantt(this.plan()));
      const base =
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}`
          : 'http://localhost:4200/';
      return `${base}#data=${encoded}`;
    } catch {
      return typeof window !== 'undefined' ? window.location.href : 'http://localhost:4200/';
    }
  });

  ngOnDestroy(): void {
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  async copy(text: string, key: string): Promise<void> {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        this.copiedKey.set(key);
        if (this.copyTimer !== null) clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() => {
          this.copiedKey.set(null);
          this.copyTimer = null;
        }, 1800);
      }
    } catch {
      // ignore clipboard error
    }
  }
}
