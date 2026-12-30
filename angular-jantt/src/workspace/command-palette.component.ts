import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { ProjectPlan } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { TranslatePipe } from '../i18n/t.pipe';
import { AutofocusDirective } from './autofocus.directive';

export interface PaletteCommand {
  id: string;
  group: string;
  label: string;
  hint?: string;
  action: () => void;
}

@Component({
  selector: 'app-command-palette',
  standalone: true,
  imports: [AutofocusDirective, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .ws-palette-modal { width: 100%; max-width: 540px; border-radius: 12px; border: 1px solid var(--jantt-border); background: var(--jantt-surface-solid); color: var(--jantt-text); box-shadow: 0 20px 44px rgba(15,23,42,.2); overflow: hidden; }
    .ws-palette-search { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--jantt-border); background: var(--jantt-surface); }
    .ws-palette-input { flex: 1; border: none; background: transparent; color: var(--jantt-text); font-size: 14px; outline: none; }
    .ws-palette-list { max-height: 360px; overflow-y: auto; display: flex; flex-direction: column; }
    .ws-palette-item { display: flex; align-items: center; gap: 10px; padding: 9px 14px; border: none; border-bottom: 1px solid var(--jantt-border-subtle); background: transparent; color: var(--jantt-text); cursor: pointer; text-align: left; }
    .ws-palette-item:hover { background: var(--jantt-surface-hover); }
    .ws-palette-group { padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 700; background: var(--jantt-surface-hover); color: var(--jantt-text-muted); }
    .ws-palette-label { flex: 1; font-size: 13px; }
  `],
  template: `
    <div class="ws-modal-backdrop" (click)="closed.emit()">
      <div
        class="ws-palette-modal"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="'palette.ariaLabel' | t"
        data-testid="ws-command-palette"
        (click)="$event.stopPropagation()"
        (keydown.escape)="closed.emit()"
      >
        <div class="ws-palette-search">
          <span class="ws-small">{{ 'common.ctrl' | t }}+K</span>
          <input
            type="text"
            class="ws-palette-input"
            [placeholder]="'palette.placeholder' | t"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
            (keydown.enter)="runFirst()"
            autofocus
          />
          <button type="button" class="ws-btn ws-btn-sm" (click)="closed.emit()">Esc</button>
        </div>

        <div class="ws-palette-list">
          @for (cmd of filtered(); track cmd.id) {
            <button type="button" class="ws-palette-item" (click)="execute(cmd)">
              <span class="ws-palette-group">{{ cmd.group }}</span>
              <strong class="ws-palette-label">{{ cmd.label }}</strong>
              @if (cmd.hint) {
                <span class="ws-muted ws-small">{{ cmd.hint }}</span>
              }
            </button>
          } @empty {
            <p class="ws-muted ws-small" style="padding: 16px;">{{ 'palette.empty' | t }}</p>
          }
        </div>
      </div>
    </div>
  `
})
export class CommandPaletteComponent {
  readonly plan = input.required<ProjectPlan>();
  readonly extraCommands = input<PaletteCommand[]>([]);
  readonly selectTask = output<string>();
  readonly closed = output<void>();

  private readonly i18n = inject(I18nService);
  readonly query = signal('');

  readonly allCommands = computed<PaletteCommand[]>(() => {
    const groupTask = this.i18n.t('palette.groupTask');
    const taskCmds: PaletteCommand[] = this.plan().tasks.map((t) => ({
      id: `task-${t.id}`,
      group: groupTask,
      label: `${t.id} — ${t.title}`,
      hint: `${this.i18n.formatDate(t.start)} → ${this.i18n.formatDate(t.end)}`,
      action: () => this.selectTask.emit(t.id)
    }));
    return [...this.extraCommands(), ...taskCmds];
  });

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = this.allCommands();
    if (!q) return list.slice(0, 18);
    return list
      .filter((c) => `${c.group} ${c.label} ${c.hint ?? ''}`.toLowerCase().includes(q))
      .slice(0, 18);
  });

  execute(cmd: PaletteCommand): void {
    this.closed.emit();
    cmd.action();
  }

  runFirst(): void {
    const first = this.filtered()[0];
    if (first) this.execute(first);
  }
}
