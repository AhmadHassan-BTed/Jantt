# ngx-jantt

Angular 22 standalone Gantt component based on [`@jantt/core`](https://github.com/AhmadHassan-BTed/Jantt).

- **One import:** `<ngx-jantt>` brings its styles along, no extra CSS is needed.
- **Host-owned data:** the host keeps the confirmed plan. A change is reported once through `(planChange)`, after it passed the schedule rules.
- **Read-only fallback:** plans with features the editor does not support yet (`SS`/`FF`/`SF` links, lag, working calendars, times of day) open read-only with an explanation, without losing data.

| Dependency | Version |
| --- | --- |
| `@angular/core` (peer) | `^22.3.0` |
| `@jantt/core` | `^1.1.0`, with language packs (`@jantt/core/locales/*`) |

## Usage

```typescript
import { Component, signal } from '@angular/core';
import { NgxJanttComponent, type ProjectPlan } from 'ngx-jantt';

@Component({
  selector: 'app-project',
  imports: [NgxJanttComponent],
  template: `<ngx-jantt [(plan)]="plan" />`
})
export class ProjectComponent {
  readonly plan = signal<ProjectPlan>({
    id: 'line-04',
    revision: 1,
    meta: { title: 'Commissioning', end: '2027-01-29' },
    tasks: [
      { id: 'A', title: 'Assembly', start: '2027-01-10', end: '2027-01-13' },
      { id: 'B', title: 'Test run', start: '2027-01-14', end: '2027-01-16' }
    ],
    links: [{ id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 }]
  });
}
```

| Input / output | Purpose |
| --- | --- |
| `[plan]`, `(planChange)`, `[(plan)]` | The confirmed plan and accepted changes |
| `[readOnly]`, `[saving]` | Block all edits; task details stay readable |
| `[canEditLocks]` | Allow changing a task's lock (default `false`) |
| `[autoCascade]` | Shift successors automatically (default `true`) |
| `[hiddenTaskIds]`, `[dimmedTaskIds]` | Connect your own filter; the tasks stay in the plan |
| `[rule]` | Additional host rule that can reject a change |
| `[useBuiltInDialog]`, `(taskSelected)` | Replace the built-in task dialog with your own |
| `[theme]`, `[density]`, `[brandColor]`, `[themeTokens]` | Theming per instance |
| `[locale]`, `[labels]` | Language and single labels per instance |
| `(failed)` | Rejected changes and errors |
| `openTask(taskId)` | Opens the task dialog |

## Languages

The component, its dialog, the rule messages and the chart come in English and German. The language follows Angular's `LOCALE_ID`; everything other than German falls back to English. To follow your own language switch:

```typescript
import { inject } from '@angular/core';
import { provideJanttLocale, provideJanttStrings } from 'ngx-jantt';

export const appConfig = {
  providers: [
    provideJanttLocale(() => inject(MyI18nService).locale()), // 'en' | 'de', static or reactive
    provideJanttStrings(() => ({ addTask: '+ New work package' }))
  ]
};
```

## Theming

By default (`theme="auto"`) the component is styled by `--ds-*` design tokens and follows `<html data-theme="light|dark">`. Every token has a neutral fallback, and any token the page defines wins, so an external design system applies as soon as its stylesheet is loaded:

```css
@import 'my-design-system/tokens.css';
/* or single tokens */
:root {
  --ds-color-action-primary: #7c3aed;
  --ds-radius: 4px;
}
```

[`ngx-jantt.css`](https://github.com/AhmadHassan-BTed/Jantt/blob/main/angular-jantt/projects/ngx-jantt/src/lib/styles/ngx-jantt.css) lists all tokens. Fonts are not bundled, the page has to load them.

```typescript
import { provideJanttTheme } from 'ngx-jantt';

provideJanttTheme(() => ({
  preset: 'auto',        // 'auto' | 'light' | 'dark' | a @jantt/core theme such as 'swiss-dark'
  density: 'compact',    // 'compact' | 'standard' | 'comfortable'
  brandColor: '#7c3aed', // derives all accent colours from one colour
  tokens: { '--ds-radius': '4px' }
}));
```

`JanttThemeService` switches and stores `data-theme` and `data-density` for pages without their own switch.

## Rules without Angular

`ngx-jantt/rules` has no `@angular/*` dependency and runs in Node.js, backends and workers:

```typescript
import { checkProject } from 'ngx-jantt/rules';

const result = checkProject(candidatePlan, confirmedPlan, undefined, { locale: 'en' });
if (!result.ok) console.error(result.reason, result.issues);
```

It also exports `resolveProjectSchedule`, `inspectPlanSupport`, `toJantt`, `fromJantt`, `tryFromJantt` and the plan types.

## License

MIT, see `LICENSE`. Third-party notices: `THIRD_PARTY_NOTICES.md`.
