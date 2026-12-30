import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import '../i18n/register-de-workspace';
import { TranslatePipe } from '../i18n/t.pipe';

@Component({
  selector: 'app-shortcuts-modal',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .ws-shortcuts-grid { display: flex; flex-direction: column; gap: 8px; }
    .ws-shortcut-row { display: flex; align-items: center; gap: 4px; padding: 6px 0; border-bottom: 1px solid var(--jantt-border-subtle); font-size: 12.5px; }
    .ws-shortcut-row span { margin-inline-start: auto; }
    kbd { padding: 2px 6px; border-radius: 5px; border: 1px solid var(--jantt-border); background: var(--jantt-surface); font-family: var(--jantt-font-mono); font-size: 11px; font-weight: 700; }
  `],
  template: `
    <div class="ws-modal-backdrop" (click)="closed.emit()">
      <div
        class="ws-modal-card"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="'shortcuts.ariaLabel' | t"
        data-testid="ws-shortcuts-modal"
        (click)="$event.stopPropagation()"
        (keydown.escape)="closed.emit()"
      >
        <div class="ws-modal-head">
          <h3>{{ 'shortcuts.title' | t }}</h3>
          <button type="button" class="ws-btn ws-btn-sm" (click)="closed.emit()">{{ 'common.close' | t }}</button>
        </div>

        <div class="ws-shortcuts-grid">
          <div class="ws-shortcut-row"><kbd>1</kbd> – <kbd>6</kbd><span>{{ 'shortcuts.views' | t }}</span></div>
          <div class="ws-shortcut-row"><kbd>{{ 'common.ctrl' | t }}</kbd> + <kbd>K</kbd><span>{{ 'shortcuts.palette' | t }}</span></div>
          <div class="ws-shortcut-row"><kbd>{{ 'common.ctrl' | t }}</kbd> + <kbd>B</kbd><span>{{ 'shortcuts.json' | t }}</span></div>
          <div class="ws-shortcut-row"><kbd>{{ 'common.ctrl' | t }}</kbd> + <kbd>Z</kbd><span>{{ 'shortcuts.undo' | t }}</span></div>
          <div class="ws-shortcut-row"><kbd>{{ 'common.ctrl' | t }}</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd><span>{{ 'shortcuts.redo' | t }}</span></div>
          <div class="ws-shortcut-row"><kbd>Enter</kbd><span>{{ 'shortcuts.openTask' | t }}</span></div>
          <div class="ws-shortcut-row"><kbd>?</kbd><span>{{ 'shortcuts.help' | t }}</span></div>
          <div class="ws-shortcut-row"><kbd>Esc</kbd><span>{{ 'shortcuts.escape' | t }}</span></div>
        </div>
      </div>
    </div>
  `
})
export class ShortcutsModalComponent {
  readonly closed = output<void>();
}
