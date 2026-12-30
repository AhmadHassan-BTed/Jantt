# `ngx-jantt` and the Jantt Angular Workspace

An Angular 22 workspace with two parts:

- [`projects/ngx-jantt`](./projects/ngx-jantt/README.md): the installable library with the `<ngx-jantt>` component, the task dialog and the Angular-free `ngx-jantt/rules` entry point.
- `src/`: a demo application with six synchronized views (Timeline, Canvas, Kanban, Tasks, Analytics, Notes), a JSON editor, undo/redo, a command palette and import/export through `@jantt/interop`.

It is not one of the root npm workspaces: Angular 22 needs its own TypeScript version and lock file. It uses `@jantt/core` and `@jantt/interop` from this repository through `file:` links.

## Getting started

Requires Node.js as pinned in the root `package.json`.

```sh
# in the repository root, once and after every change to the core
npm ci
npm run build -w @jantt/core -w @jantt/interop

cd angular-jantt
npm ci
npm run build:lib
npm start          # http://localhost:4200/?plan=anden-seilbahn
```

URL parameters: `plan` (`linie-04`, `projektplan-jantt-angular`, `enterprise-roadmap`, `anden-seilbahn`, `plan-mit-sonderregeln`), `view` (`gantt`, `canvas`, `kanban`, `tasks`, `analytics`, `notes`), `theme`, `density` and `lang`. The demo stores plans in `localStorage`; there is no backend.

## Loading an external design system

The components are styled with `--ds-*` design tokens. [`src/styles/tokens.css`](./src/styles/tokens.css) holds neutral defaults and lists every token in use. A design system that defines tokens with the same names replaces them without changes to this repository:

1. Link the design system folder to `external-theme` (ignored by git). It has to contain `tokens/primitive.css` and `tokens/semantic.css`.

   ```sh
   ln -s /path/to/design-system external-theme            # macOS, Linux
   cmd /c mklink /J external-theme C:\path\to\design-system   # Windows
   ```

2. Run `npm run start:external-theme`, or build with `npx ng build angular-jantt --configuration production,external-theme`.

Light and dark mode follow `<html data-theme="light|dark">`, density follows `<html data-density="compact|standard|comfortable">`. The seven `@jantt/core` themes stay available in the theme menu.

## Languages

The demo starts in the stored language, else in the browser's, else in English. German is bundled, English is loaded on demand. Texts live in `src/i18n/messages/`; a unit test checks that both languages have the same keys and placeholders.

A key can have plural variants, named after the [`Intl.PluralRules`](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules) category of the `count` parameter:

```ts
daysCount: '{count} days',
daysCount_one: '{count} day',
```

Numbers, currencies and dates are formatted with `Intl`. The chart itself uses the language packs of `@jantt/core`.

## Checks

```sh
npm test                 # Node tests: adapter, rules, persistence, state
npm run test:unit        # Angular unit tests of the library and the demo
npm run build            # library and demo
npm run pack:lib         # artifacts/ngx-jantt-0.1.0.tgz
npm run test:consumer    # installs the archive in a fresh Angular app and builds it
npx playwright install chromium
npm run test:e2e         # browser tests against the consumer app and the demo
```
