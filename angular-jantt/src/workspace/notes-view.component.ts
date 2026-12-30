import { ChangeDetectionStrategy, Component, OnDestroy, ViewEncapsulation, computed, effect, inject, input, output, signal } from '@angular/core';
import '../i18n/register-de-workspace';
import { getTodayISODate } from '@jantt/core';
import type { ProjectPlan } from 'ngx-jantt';
import { I18nService } from '../i18n/i18n.service';
import { IsoDatePipe } from '../i18n/iso-date.pipe';
import { TranslatePipe } from '../i18n/t.pipe';

export interface ProjectNote {
  id: string;
  title: string;
  content: string;
  color?: string;
  pinned?: boolean;
  tags?: string[];
  taskIds?: string[];
  createdAt?: string;
  updatedAt: string;
}

const NOTE_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#8B5CF6', '#F43F5E', '#06B6D4', '#64748B'];

function renderSafeMarkdown(raw: string): string {
  const esc = raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  const lines = esc.split(/\r?\n/);
  const htmlLines = lines.map((line) => {
    const codeSpans: string[] = [];
    const protectedLine = line.replace(/`([^`]+)`/g, (_m, code: string) => {
      const idx = codeSpans.push(`<code class="ws-md-code">${code}</code>`) - 1;
      return `\u0000CODE${idx}\u0000`;
    });
    let out = protectedLine
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/(^|[\s(])(\/[A-Za-z0-9_-]+)/g, '$1<span class="ws-note-mention is-task">$2</span>')
      .replace(/(^|[\s(])(@[A-Za-zÀ-ÖØ-öø-ÿ0-9._-]+)/g, '$1<span class="ws-note-mention is-person">$2</span>')
      .replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeSpans[Number(idxStr)] ?? '');
    if (out.startsWith('### ')) return `<h4>${out.slice(4)}</h4>`;
    if (out.startsWith('## ')) return `<h3>${out.slice(3)}</h3>`;
    if (out.startsWith('# ')) return `<h2>${out.slice(2)}</h2>`;
    if (out.startsWith('&gt; ')) return `<blockquote>${out.slice(5)}</blockquote>`;
    if (out === '---') return '<hr />';
    if (out.startsWith('- ')) return `<li>${out.slice(2)}</li>`;
    if (!out.trim()) return '<br />';
    return `<p>${out}</p>`;
  });
  return htmlLines.join('\n');
}

function localTimestamp(): string {
  const now = new Date();
  return `${getTodayISODate(now)} ${now.toTimeString().slice(0, 5)}`;
}

@Component({
  selector: 'app-notes-view',
  standalone: true,
  imports: [IsoDatePipe, TranslatePipe],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './styles/notes-view.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ws-notes-workspace" data-testid="ws-notes-view">
      <!-- Left Sidebar -->
      <aside class="ws-notes-sidebar">
        <div class="ws-notes-side-head">
          <div class="ws-notes-side-title">
            <strong>{{ 'notes.title' | t }}</strong>
            <span class="ws-pill ws-small">{{ notes().length }}</span>
          </div>
          @if (!readOnly()) {
            <button
              type="button"
              class="ws-btn ws-btn-primary ws-btn-sm"
              data-testid="notes-new-btn"
              (click)="createNote()"
            >
              {{ 'notes.newBtn' | t }}
            </button>
          }
        </div>

        <input
          type="search"
          class="ws-search-input"
          [placeholder]="'notes.searchPlaceholder' | t"
          [value]="searchQuery()"
          (input)="searchQuery.set($any($event.target).value)"
        />

        <select
          class="ws-select-sm"
          [attr.aria-label]="'notes.filterTaskAria' | t"
          [value]="filterTaskId()"
          (change)="filterTaskId.set($any($event.target).value)"
        >
          <option value="all">{{ 'notes.allTasks' | t : { count: notes().length } }}</option>
          @for (t of plan().tasks; track t.id) {
            <option [value]="t.id">{{ t.id }} — {{ t.title }}</option>
          }
        </select>

        <!-- 7-Color Filter Strip -->
        <div class="ws-notes-color-strip">
          <button
            type="button"
            class="ws-color-all-btn"
            [class.is-active]="filterColor() === 'all'"
            (click)="filterColor.set('all')"
          >
            {{ 'common.all' | t }}
          </button>
          @for (c of NOTE_COLORS; track c) {
            <button
              type="button"
              class="ws-color-dot-btn"
              [class.is-active]="filterColor() === c"
              [style.background]="c"
              [attr.aria-label]="'notes.colorAria' | t : { color: c }"
              (click)="filterColor.set(filterColor() === c ? 'all' : c)"
            ></button>
          }
        </div>

        <!-- Scrollable Note List -->
        <div class="ws-notes-list">
          @for (note of filteredNotes(); track note.id) {
            <div
              class="ws-note-list-item"
              [class.is-selected]="selectedNote()?.id === note.id"
              [style.border-left-color]="note.color || '#3B82F6'"
              [attr.data-testid]="'note-item-' + note.id"
              (click)="selectNote(note.id)"
            >
              <div class="ws-note-item-top">
                <strong class="ws-note-item-title">{{ note.title || ('notes.untitled' | t) }}</strong>
                <div class="ws-note-item-icons">
                  @if (note.pinned) {
                    <span [title]="'notes.pinnedTitle' | t">📌</span>
                  }
                  @if (!readOnly()) {
                    <button
                      type="button"
                      class="ws-icon-danger-btn"
                      [title]="'notes.deleteNoteTitle' | t"
                      (click)="$event.stopPropagation(); deleteNote(note.id)"
                    >
                      🗑
                    </button>
                  }
                </div>
              </div>
              <p class="ws-note-item-preview">{{ (note.content || '').slice(0, 90) || ('notes.emptyPreview' | t) }}</p>
              @if (note.tags?.length) {
                <div class="kb-tags-row">
                  @for (tg of note.tags?.slice(0, 3) ?? []; track tg) {
                    <span class="kb-tag-pill">#{{ tg }}</span>
                  }
                </div>
              }
              <div class="ws-note-item-meta">
                <span>{{ note.updatedAt | isoDate }}</span>
                @if (note.taskIds?.length) {
                  <span>{{ 'notes.tasksCountShort' | t : { count: note.taskIds?.length ?? 0 } }}</span>
                }
              </div>
            </div>
          } @empty {
            <p class="ws-muted ws-small">{{ 'notes.emptyList' | t }}</p>
          }
        </div>
      </aside>

      <!-- Right Master Detail / Markdown Editor -->
      <div class="ws-notes-detail">
        @if (selectedNote(); as active) {
          <header class="ws-note-toolbar">
            <span class="ws-badge ws-badge-good" data-testid="notes-save-status">{{ 'notes.savedStatus' | t }}</span>
            <div class="ws-note-toolbar-actions">
              @if (!readOnly()) {
                <button type="button" class="ws-btn ws-btn-sm" (click)="insertTimestamp(active)">{{ 'notes.timestampBtn' | t }}</button>
                <button
                  type="button"
                  class="ws-btn ws-btn-sm"
                  [class.is-active]="!!active.pinned"
                  data-testid="notes-pin-btn"
                  (click)="togglePin(active)"
                >
                  📌 {{ active.pinned ? ('notes.pinned' | t) : ('notes.pin' | t) }}
                </button>
                <div class="ws-note-color-picker">
                  @for (c of NOTE_COLORS; track c) {
                    <button
                      type="button"
                      class="ws-color-dot-btn"
                      [class.is-active]="(active.color || '#3B82F6') === c"
                      [style.background]="c"
                      [attr.aria-label]="'notes.colorAria' | t : { color: c }"
                      (click)="setColor(active, c)"
                    ></button>
                  }
                </div>
              }
              <button
                type="button"
                class="ws-btn ws-btn-sm"
                [class.is-active]="previewMode()"
                data-testid="notes-preview-toggle"
                (click)="togglePreview()"
              >
                {{ previewMode() ? ('notes.editMode' | t) : ('notes.previewMode' | t) }}
              </button>
              @if (!readOnly()) {
                <button type="button" class="ws-btn ws-btn-sm ws-btn-danger-outline" (click)="deleteNote(active.id)">
                  {{ 'common.delete' | t }}
                </button>
              }
            </div>
          </header>

          <div class="ws-note-sheet">
            <input
              type="text"
              class="ws-note-title-input"
              [readOnly]="readOnly()"
              [value]="active.title"
              [placeholder]="'notes.titlePlaceholder' | t"
              data-testid="notes-title-input"
              (change)="updateActiveNote(active, { title: $any($event.target).value })"
            />

            <div class="ws-note-timestamps">
              <span class="ws-pill ws-small">{{ 'notes.updatedAt' | t : { date: (active.updatedAt | isoDate) } }}</span>
              @if (active.createdAt) {
                <span class="ws-muted ws-small">{{ 'notes.createdAt' | t : { date: (active.createdAt | isoDate) } }}</span>
              }
            </div>

            <!-- Tags Chips -->
            <div class="ws-note-tags-bar">
              <span class="ws-small ws-muted">{{ 'notes.tagsLabel' | t }}</span>
              @for (tg of active.tags ?? []; track tg) {
                <span class="kb-tag-pill">
                  #{{ tg }}
                  @if (!readOnly()) {
                    <button type="button" class="ws-tag-remove" (click)="removeTag(active, tg)">×</button>
                  }
                </span>
              }
              @if (!readOnly()) {
                <input
                  type="text"
                  class="ws-tag-input"
                  [placeholder]="'notes.tagPlaceholder' | t"
                  [value]="tagDraft()"
                  (input)="tagDraft.set($any($event.target).value)"
                  (keydown.enter)="$event.preventDefault(); addTag(active)"
                />
              }
            </div>

            <!-- Editor / Markdown Preview -->
            @if (previewMode()) {
              <div
                class="ws-note-md-preview"
                data-testid="notes-markdown-preview"
                [innerHTML]="renderedMarkdown()"
              ></div>
            } @else {
              <div class="ws-note-editor-wrap">
                <textarea
                  rows="12"
                  class="ws-textarea ws-note-body-area"
                  [readOnly]="readOnly()"
                  [value]="bodyDraft()"
                  [placeholder]="'notes.bodyPlaceholder' | t"
                  data-testid="notes-body-textarea"
                  (input)="onBodyInput(active, $any($event.target).value)"
                  (blur)="flushBodyDraft()"
                ></textarea>

                @if (mentionSuggestions().length > 0 && !readOnly()) {
                  <div class="ws-mention-popup">
                    @for (sug of mentionSuggestions(); track sug.value) {
                      <button type="button" class="ws-mention-opt" (click)="applyMention(active, sug.value)">
                        <strong>{{ sug.value }}</strong>
                        <span class="ws-muted ws-small">{{ sug.label }}</span>
                      </button>
                    }
                  </div>
                }
              </div>
            }

            <!-- Attached Tasks Drawer -->
            <div class="ws-note-attached">
              <div class="ws-note-attached-head">
                <strong>{{ 'notes.attachedHead' | t : { count: active.taskIds?.length ?? 0 } }}</strong>
                @if (!readOnly()) {
                  <select
                    class="ws-select-sm"
                    [attr.aria-label]="'notes.attachAria' | t"
                    (change)="attachTask(active, $any($event.target).value); $any($event.target).value = ''"
                  >
                    <option value="">{{ 'notes.attachPlaceholder' | t }}</option>
                    @for (t of unattachedTasks(active); track t.id) {
                      <option [value]="t.id">{{ t.id }} — {{ t.title }}</option>
                    }
                  </select>
                }
              </div>
              <div class="ws-note-attached-chips">
                @for (tid of active.taskIds ?? []; track tid) {
                  <span class="ws-attached-chip">
                    <button type="button" class="ws-btn-link" (click)="taskSelect.emit(tid)">
                      {{ tid }} — {{ taskTitle(tid) }}
                    </button>
                    @if (!readOnly()) {
                      <button type="button" class="ws-tag-remove" (click)="detachTask(active, tid)">×</button>
                    }
                  </span>
                } @empty {
                  <span class="ws-muted ws-small">{{ 'notes.noAttached' | t }}</span>
                }
              </div>
            </div>
          </div>
        } @else {
          <div class="ws-notes-empty">
            <p class="ws-muted">{{ 'notes.emptyDetail' | t }}</p>
          </div>
        }
      </div>
    </section>
  `
})
export class NotesViewComponent implements OnDestroy {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly planChange = output<ProjectPlan>();
  readonly taskSelect = output<string>();

  protected readonly NOTE_COLORS = NOTE_COLORS;
  private readonly i18n = inject(I18nService);

  readonly searchQuery = signal('');
  readonly filterTaskId = signal<string>('all');
  readonly filterColor = signal<string>('all');
  readonly selectedId = signal<string | null>(null);
  readonly previewMode = signal(false);
  readonly tagDraft = signal('');
  readonly bodyDraft = signal('');
  readonly mentionTrigger = signal<{ kind: 'person' | 'task'; query: string } | null>(null);

  private lastPlanId = '';
  private lastSyncedNoteId: string | null = null;
  private bodySaveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingBodyNoteId: string | null = null;

  constructor() {
    effect(() => {
      const p = this.plan();
      if (this.lastPlanId !== p.id) {
        this.cancelBodyTimer();
        this.lastPlanId = p.id;
        this.previewMode.set(false);
        this.selectedId.set(this.notes()[0]?.id ?? null);
        this.lastSyncedNoteId = null;
      }
      const active = this.selectedNote();
      if (active) {
        if (this.lastSyncedNoteId !== active.id || this.pendingBodyNoteId !== active.id) {
          this.lastSyncedNoteId = active.id;
          this.bodyDraft.set(active.content ?? '');
        }
      } else {
        this.lastSyncedNoteId = null;
        this.bodyDraft.set('');
      }
    });
  }

  ngOnDestroy(): void {
    this.flushBodyDraft();
  }

  readonly notes = computed<ProjectNote[]>(() => {
    const raw = this.plan()['notes'];
    if (!Array.isArray(raw)) return [];
    return (raw as ProjectNote[]).map((n) => ({
      ...n,
      taskIds: Array.isArray(n.taskIds)
        ? n.taskIds
        : Array.isArray((n as unknown as { task_ids?: string[] }).task_ids)
          ? (n as unknown as { task_ids?: string[] }).task_ids
          : []
    }));
  });

  readonly filteredNotes = computed<ProjectNote[]>(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const tid = this.filterTaskId();
    const col = this.filterColor();
    return [...this.notes()]
      .filter((n) => {
        if (tid !== 'all' && !(n.taskIds ?? []).includes(tid)) return false;
        if (col !== 'all' && (n.color || '#3B82F6') !== col) return false;
        if (!q) return true;
        const hay = `${n.title} ${n.content} ${(n.tags ?? []).join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
  });

  readonly selectedNote = computed<ProjectNote | null>(() => {
    const id = this.selectedId();
    const list = this.filteredNotes();
    if (id) {
      const found = this.notes().find((n) => n.id === id);
      if (found) return found;
    }
    return list[0] ?? this.notes()[0] ?? null;
  });

  readonly renderedMarkdown = computed(() =>
    renderSafeMarkdown(this.bodyDraft())
  );

  readonly mentionSuggestions = computed(() => {
    const trig = this.mentionTrigger();
    if (!trig) return [];
    const q = trig.query.toLowerCase();
    if (trig.kind === 'task') {
      return this.plan()
        .tasks.filter((t) => `${t.id} ${t.title}`.toLowerCase().includes(q))
        .slice(0, 5)
        .map((t) => ({ value: `/${t.id}`, label: t.title }));
    }
    const people = new Set<string>();
    for (const t of this.plan().tasks) {
      if (t['assignee']) people.add(String(t['assignee']));
    }
    return [...people]
      .filter((p) => p.toLowerCase().includes(q))
      .slice(0, 5)
      .map((p) => ({ value: `@${p.replace(/\s+/g, '')}`, label: p }));
  });

  selectNote(id: string): void {
    this.flushBodyDraft();
    this.selectedId.set(id);
    this.mentionTrigger.set(null);
  }

  togglePreview(): void {
    this.flushBodyDraft();
    this.previewMode.set(!this.previewMode());
  }

  createNote(): void {
    if (this.readOnly()) return;
    this.flushBodyDraft();
    const now = localTimestamp();
    const newNote: ProjectNote = {
      id: `note-${Date.now()}`,
      title: this.i18n.t('notes.newNoteDefaultTitle'),
      content: '',
      color: '#3B82F6',
      pinned: false,
      tags: [],
      taskIds: [],
      createdAt: now,
      updatedAt: now
    };
    const draft = structuredClone(this.plan());
    const list = Array.isArray(draft['notes']) ? [...(draft['notes'] as ProjectNote[])] : [];
    list.unshift(newNote);
    draft['notes'] = list;
    this.selectedId.set(newNote.id);
    this.bodyDraft.set('');
    this.lastSyncedNoteId = newNote.id;
    this.previewMode.set(false);
    this.planChange.emit(draft);
  }

  deleteNote(id: string): void {
    if (this.readOnly()) return;
    if (this.pendingBodyNoteId === id) this.cancelBodyTimer();
    const draft = structuredClone(this.plan());
    const list = Array.isArray(draft['notes']) ? (draft['notes'] as ProjectNote[]) : [];
    draft['notes'] = list.filter((n) => n.id !== id);
    if (this.selectedId() === id) this.selectedId.set(null);
    this.planChange.emit(draft);
  }

  togglePin(note: ProjectNote): void {
    this.updateActiveNote(note, { pinned: !note.pinned });
  }

  setColor(note: ProjectNote, color: string): void {
    this.updateActiveNote(note, { color });
  }

  insertTimestamp(note: ProjectNote): void {
    const stamp = localTimestamp();
    const current = this.bodyDraft();
    const next = current ? `${current}\n\n[${stamp}] ` : `[${stamp}] `;
    this.bodyDraft.set(next);
    this.cancelBodyTimer();
    this.updateActiveNote(note, { content: next });
  }

  addTag(note: ProjectNote): void {
    const raw = this.tagDraft().trim().replace(/^#/, '');
    this.tagDraft.set('');
    if (!raw || (note.tags ?? []).includes(raw)) return;
    this.updateActiveNote(note, { tags: [...(note.tags ?? []), raw] });
  }

  removeTag(note: ProjectNote, tag: string): void {
    this.updateActiveNote(note, { tags: (note.tags ?? []).filter((t) => t !== tag) });
  }

  onBodyInput(note: ProjectNote, value: string): void {
    const matchTask = /(?:^|[\s(])\/([A-Za-z0-9_-]*)$/.exec(value);
    const matchPerson = /(?:^|[\s(])@([A-Za-zÀ-ÖØ-öø-ÿ0-9._-]*)$/.exec(value);
    if (matchTask) {
      this.mentionTrigger.set({ kind: 'task', query: matchTask[1] });
    } else if (matchPerson) {
      this.mentionTrigger.set({ kind: 'person', query: matchPerson[1] });
    } else {
      this.mentionTrigger.set(null);
    }
    this.bodyDraft.set(value);
    if (this.readOnly()) return;
    this.pendingBodyNoteId = note.id;
    if (this.bodySaveTimer !== null) clearTimeout(this.bodySaveTimer);
    this.bodySaveTimer = setTimeout(() => {
      this.flushBodyDraft();
    }, 350);
  }

  flushBodyDraft(): void {
    const noteId = this.pendingBodyNoteId;
    this.cancelBodyTimer();
    if (!noteId || this.readOnly()) return;
    const note = this.notes().find((n) => n.id === noteId);
    const draftContent = this.bodyDraft();
    if (note && note.content !== draftContent) {
      this.updateActiveNote(note, { content: draftContent });
    }
  }

  private cancelBodyTimer(): void {
    if (this.bodySaveTimer !== null) {
      clearTimeout(this.bodySaveTimer);
      this.bodySaveTimer = null;
    }
    this.pendingBodyNoteId = null;
  }

  applyMention(note: ProjectNote, insertion: string): void {
    const next = this.bodyDraft().replace(/(?:^|[\s(])([@/][A-Za-zÀ-ÖØ-öø-ÿ0-9._-]*)$/, (full, token) =>
      full.replace(token, `${insertion} `)
    );
    this.mentionTrigger.set(null);
    this.bodyDraft.set(next);
    this.cancelBodyTimer();
    this.updateActiveNote(note, { content: next });
  }

  attachTask(note: ProjectNote, taskId: string): void {
    if (!taskId || (note.taskIds ?? []).includes(taskId)) return;
    this.updateActiveNote(note, { taskIds: [...(note.taskIds ?? []), taskId] });
  }

  detachTask(note: ProjectNote, taskId: string): void {
    this.updateActiveNote(note, { taskIds: (note.taskIds ?? []).filter((id) => id !== taskId) });
  }

  unattachedTasks(note: ProjectNote) {
    const attached = new Set(note.taskIds ?? []);
    return this.plan().tasks.filter((t) => !attached.has(t.id));
  }

  taskTitle(taskId: string): string {
    return this.plan().tasks.find((t) => t.id === taskId)?.title ?? taskId;
  }

  updateActiveNote(note: ProjectNote, patch: Partial<ProjectNote>): void {
    if (this.readOnly()) return;
    const now = localTimestamp();
    const draft = structuredClone(this.plan());
    const list = Array.isArray(draft['notes']) ? [...(draft['notes'] as ProjectNote[])] : [];
    draft['notes'] = list.map((n) => (n.id === note.id ? { ...n, ...patch, updatedAt: now } : n));
    this.planChange.emit(draft);
  }
}
