import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const artifactsDir = path.join(rootDir, 'artifacts');

if (!fs.existsSync(artifactsDir)) {
  console.error('artifacts/ fehlt. Bitte zuerst "npm run pack:lib" ausführen.');
  process.exit(1);
}

const tgzFiles = fs.readdirSync(artifactsDir).filter((f) => f.startsWith('ngx-jantt-') && f.endsWith('.tgz'));
if (tgzFiles.length === 0) {
  console.error('Kein .tgz-Archiv in artifacts/ gefunden.');
  process.exit(1);
}
const tgzPath = path.resolve(artifactsDir, tgzFiles[0]);
const consumerFolderName = 'ngx-jantt-consumer-verify';
const consumerRoot = path.join(os.tmpdir(), consumerFolderName);

console.log(`Erzeuge unabhängige Consumer-App außerhalb des Workspace: ${consumerRoot}`);
fs.rmSync(consumerRoot, { recursive: true, force: true });

const cleanEnv = { ...process.env };
delete cleanEnv['INIT_CWD'];
delete cleanEnv['npm_package_json'];
delete cleanEnv['npm_prefix'];

const nodeDir = path.dirname(process.execPath);
const npmCli = [
  process.env.npm_execpath,
  path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
].find((c) => c && fs.existsSync(c));
const npxCli = [
  path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
  path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js')
].find((c) => fs.existsSync(c));

function runNpm(args, cwd) {
  const opts = { cwd, env: cleanEnv, encoding: 'utf8', stdio: 'pipe' };
  if (npmCli) {
    return execFileSync(process.execPath, [npmCli, ...args], opts);
  }
  if (process.platform === 'win32') {
    return execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm', ...args], opts);
  }
  return execFileSync('npm', args, opts);
}

function runNpx(args, cwd) {
  const opts = { cwd, env: cleanEnv, encoding: 'utf8', stdio: 'pipe' };
  if (npxCli) {
    return execFileSync(process.execPath, [npxCli, ...args], opts);
  }
  if (process.platform === 'win32') {
    return execFileSync('cmd.exe', ['/d', '/s', '/c', 'npx', ...args], opts);
  }
  return execFileSync('npx', args, opts);
}

// The workspace's core, because the published 1.1.0 has no language packs yet.
const [corePack] = JSON.parse(
  runNpm(['pack', path.join(rootDir, '..', 'packages', 'core'), '--pack-destination', artifactsDir, '--json'], rootDir)
);
const coreTgzPath = path.join(artifactsDir, corePack.filename);

// 1. Scaffold fresh Angular standalone app outside the repository
runNpx(
  [
    '--yes',
    '@angular/cli@22.3.2',
    'new',
    'consumer-app',
    '--directory',
    consumerFolderName,
    '--routing=false',
    '--style=css',
    '--ssr=false',
    '--skip-git=true',
    '--skip-install=true',
    '--defaults=true',
    '--ai-config=none'
  ],
  os.tmpdir()
);

// Pin exact Angular versions matching workspace for reproducible consumer builds
const consumerPkgPath = path.join(consumerRoot, 'package.json');
const consumerPkg = JSON.parse(fs.readFileSync(consumerPkgPath, 'utf8'));
for (const dep of ['@angular/common', '@angular/compiler', '@angular/core', '@angular/forms', '@angular/platform-browser', '@angular/router']) {
  if (consumerPkg.dependencies?.[dep]) consumerPkg.dependencies[dep] = '22.3.3';
}
for (const dep of ['@angular/build', '@angular/cli']) {
  if (consumerPkg.devDependencies?.[dep]) consumerPkg.devDependencies[dep] = '22.3.2';
}
if (consumerPkg.devDependencies?.['@angular/compiler-cli']) {
  consumerPkg.devDependencies['@angular/compiler-cli'] = '22.3.3';
}
fs.writeFileSync(consumerPkgPath, JSON.stringify(consumerPkg, null, 2), 'utf8');

// Ensure strict template checking in tsconfig.json
const tsConfigPath = path.join(consumerRoot, 'tsconfig.json');
const tsConfig = JSON.parse(fs.readFileSync(tsConfigPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));
tsConfig.angularCompilerOptions = {
  ...(tsConfig.angularCompilerOptions ?? {}),
  strictTemplates: true,
  strictInjectionParameters: true,
  strictInputAccessModifiers: true
};
fs.writeFileSync(tsConfigPath, JSON.stringify(tsConfig, null, 2), 'utf8');

// 2. Install dependencies + the exact .tgz archive by absolute path (no npm link, no workspace aliases)
console.log('Installiere Consumer-Abhängigkeiten...');
runNpm(['install'], consumerRoot);

console.log(`Installiere Archiv: ${tgzPath}`);
runNpm(['install', coreTgzPath, tgzPath], consumerRoot);

const npmLsOutput = runNpm(['ls', '@angular/core', '@jantt/core', 'ngx-jantt'], consumerRoot);
console.log('=== npm ls ===\n' + npmLsOutput);

// 2b. Verify Angular-free sub-entrypoint ngx-jantt/rules in a SEPARATE temp dir with ZERO @angular/* installed
const rulesRoot = path.join(os.tmpdir(), 'ngx-jantt-rules-only-verify');
fs.rmSync(rulesRoot, { recursive: true, force: true });
fs.mkdirSync(rulesRoot, { recursive: true });
fs.writeFileSync(
  path.join(rulesRoot, 'package.json'),
  JSON.stringify({ name: 'rules-only-probe', private: true, type: 'module' }, null, 2),
  'utf8'
);
runNpm(['install', '--omit=peer', coreTgzPath, tgzPath], rulesRoot);
if (fs.existsSync(path.join(rulesRoot, 'node_modules', '@angular'))) {
  throw new Error('Unerwartetes @angular/* in isolierter ngx-jantt/rules-Installation gefunden.');
}
const rulesProbe = execFileSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    "import { checkProject, toJantt, fromJantt } from 'ngx-jantt/rules'; const p = { id: 'node-rules', revision: 1, meta: { end: '2027-01-29' }, tasks: [{ id: 'A', title: 'A', start: '2027-01-10', end: '2027-01-12' }], links: [] }; const r = checkProject(p); if (!r.ok) process.exit(1); const rt = fromJantt(toJantt(p), p); if (JSON.stringify(rt) !== JSON.stringify(p)) process.exit(2); console.log('ngx-jantt/rules plain Node (ohne @angular/*) OK');"
  ],
  { cwd: rulesRoot, env: cleanEnv, encoding: 'utf8', stdio: 'pipe' }
);
console.log(rulesProbe.trim());

// 3. Replace consumer app with strict public-API-only consumer (ZERO copied CSS, ZERO demo imports)
const consumerAppTs = `import { Component, computed, signal } from '@angular/core';
import {
  NgxJanttComponent,
  checkProject,
  provideJanttLocale,
  resolveProjectSchedule,
  type JanttFailureEvent,
  type PlanRule,
  type ProjectPlan,
  type ProjectTask
} from 'ngx-jantt';

function makeMontagePlan(): ProjectPlan {
  return {
    id: 'linie-04',
    revision: 1,
    meta: { title: 'Inbetriebnahme Linie 04', start: '2027-01-10', end: '2027-01-29', defaultGapDays: 1 },
    categories: {
      bau: { label: 'Montage', color: '#13796C' },
      test: { label: 'Prüfung', color: '#365DC3' },
      abnahme: { label: 'Abnahme', color: '#B45309' }
    },
    tasks: [
      { id: 'A', title: 'Montage', start: '2027-01-10', end: '2027-01-13', category: 'bau', color: '#13796C' },
      { id: 'B', title: 'Probelauf', start: '2027-01-14', end: '2027-01-16', category: 'test', color: '#365DC3' },
      { id: 'C', title: 'Endabnahme', start: '2027-01-17', end: '2027-01-19', category: 'abnahme', color: '#B45309' }
    ],
    links: [
      { id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 },
      { id: 'L2', source: 'B', target: 'C', type: 'FS', lagDays: 0 }
    ]
  };
}

function makeSecondPlan(): ProjectPlan {
  return {
    id: 'projektplan-8ap',
    revision: 1,
    meta: { title: 'Jantt in Angular · Pilotplan', start: '2027-01-11', end: '2027-02-19', defaultGapDays: 1 },
    tasks: [
      { id: 'AP1', title: 'AP1 Umfang', start: '2027-01-11', end: '2027-01-12', category: 'planung', color: '#0F766E', fields: { aufwandPT: 2 } },
      { id: 'AP2', title: 'AP2 Terminberechnung', start: '2027-01-13', end: '2027-01-15', category: 'frontend', color: '#1D4ED8', fields: { aufwandPT: 3 } },
      { id: 'AP3', title: 'AP3 Komponente', start: '2027-01-18', end: '2027-01-22', category: 'frontend', color: '#2563EB', fields: { aufwandPT: 5 } },
      { id: 'AP4', title: 'AP4 API', start: '2027-01-18', end: '2027-01-29', category: 'backend', color: '#7C3AED', fields: { aufwandPT: 6 } },
      { id: 'AP5', title: 'AP5 Regeln', start: '2027-01-25', end: '2027-01-29', category: 'frontend', color: '#3B82F6', fields: { aufwandPT: 5 } },
      { id: 'AP6', title: 'AP6 Integration', start: '2027-02-01', end: '2027-02-05', category: 'integration', color: '#D97706', fields: { aufwandPT: 5 } },
      { id: 'AP7', title: 'AP7 Abnahmetests', start: '2027-02-08', end: '2027-02-12', category: 'abnahme', color: '#059669', fields: { aufwandPT: 5 } },
      { id: 'AP8', title: 'AP8 Pilot', start: '2027-02-15', end: '2027-02-19', category: 'abnahme', color: '#047857', fields: { aufwandPT: 3 } }
    ],
    links: [
      { id: 'LP1', source: 'AP1', target: 'AP2', type: 'FS', lagDays: 0 },
      { id: 'LP2', source: 'AP2', target: 'AP3', type: 'FS', lagDays: 0 },
      { id: 'LP3', source: 'AP2', target: 'AP4', type: 'FS', lagDays: 0 },
      { id: 'LP4', source: 'AP3', target: 'AP5', type: 'FS', lagDays: 0 },
      { id: 'LP5', source: 'AP4', target: 'AP6', type: 'FS', lagDays: 0 },
      { id: 'LP6', source: 'AP5', target: 'AP6', type: 'FS', lagDays: 0 },
      { id: 'LP7', source: 'AP6', target: 'AP7', type: 'FS', lagDays: 0 },
      { id: 'LP8', source: 'AP7', target: 'AP8', type: 'FS', lagDays: 0 }
    ]
  };
}

function makeLockedPlan(): ProjectPlan {
  const plan = makeMontagePlan();
  plan.id = 'linie-04-locked';
  plan.meta.title = 'Montageplan (Probelauf gesperrt)';
  plan.tasks[1].locked = true;
  return plan;
}

function makeLargePlan(taskCount = 500, linkCount = 750): ProjectPlan {
  const tasks: ProjectTask[] = [];
  const baseMs = Date.UTC(2027, 0, 1);
  const fmt = (days: number) => {
    const d = new Date(baseMs + days * 86_400_000);
    return d.toISOString().slice(0, 10);
  };
  for (let i = 0; i < taskCount; i += 1) {
    const startOffset = Math.floor(i / 5) * 3;
    tasks.push({
      id: \`L-\${i + 1}\`,
      title: \`Lastaufgabe \${i + 1}\`,
      start: fmt(startOffset),
      end: fmt(startOffset + 1),
      category: i % 2 === 0 ? 'bau' : 'test',
      color: i % 2 === 0 ? '#2563EB' : '#059669'
    });
  }
  const links: ProjectPlan['links'] = [];
  let linkIdx = 1;
  for (let i = 5; i < taskCount && links.length < linkCount; i += 1) {
    const prevBlockStart = Math.floor(i / 5) * 5 - 5;
    links.push({
      id: \`LL-\${linkIdx++}\`,
      source: tasks[prevBlockStart + (i % 5)].id,
      target: tasks[i].id,
      type: 'FS',
      lagDays: 0
    });
    if (links.length < linkCount) {
      links.push({
        id: \`LL-\${linkIdx++}\`,
        source: tasks[prevBlockStart + ((i + 1) % 5)].id,
        target: tasks[i].id,
        type: 'FS',
        lagDays: 0
      });
    }
  }
  return {
    id: 'load-500',
    revision: 1,
    meta: { title: 'Lasttest 500 Aufgaben / 750 Links', start: '2027-01-01', end: '2028-12-31', defaultGapDays: 1 },
    tasks,
    links
  };
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [NgxJanttComponent],
  providers: [provideJanttLocale('de')],
  template: \`
    <main style="max-width: 1240px; margin: 0 auto; padding: 16px; font-family: sans-serif;">
      <h1>Unabhängige Consumer-App (ngx-jantt aus .tgz)</h1>

      <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;">
        <button type="button" data-testid="btn-plan-montage" (click)="loadMontage()">Montageplan</button>
        <button type="button" data-testid="btn-plan-second" (click)="loadSecond()">Pilotplan (8 AP)</button>
        <button type="button" data-testid="btn-plan-locked" (click)="loadLocked()">Gesperrter Nachfolger</button>
        <button type="button" data-testid="btn-plan-large" (click)="loadLarge()">Lasttest (500/750)</button>
        <button type="button" data-testid="btn-toggle-view" (click)="showPrimary.set(!showPrimary())">Ansicht umschalten</button>
        <button type="button" data-testid="btn-run-chain-check" (click)="runChainChecks()">Ketten & Grenzen prüfen</button>
        <label><input type="checkbox" data-testid="chk-readonly" [checked]="readOnly()" (change)="readOnly.set($any($event.target).checked)" /> readOnly</label>
        <label><input type="checkbox" data-testid="chk-saving" [checked]="saving()" (change)="saving.set($any($event.target).checked)" /> saving</label>
        <label><input type="checkbox" data-testid="chk-host-dialog" [checked]="!useBuiltInDialog()" (change)="useBuiltInDialog.set(!$any($event.target).checked)" /> Eigener Host-Dialog</label>
        <label><input type="checkbox" data-testid="chk-reject-rule" [checked]="rejectRuleEnabled()" (change)="rejectRuleEnabled.set($any($event.target).checked)" /> Ablehnende Regel</label>
        <label><input type="checkbox" data-testid="chk-chart2-dark" [checked]="secondChartTheme() === 'swiss-dark'" (change)="secondChartTheme.set($any($event.target).checked ? 'swiss-dark' : 'swiss-light')" /> Chart 2 Dark</label>
      </div>

      <div style="display: flex; gap: 16px; font-size: 13px; margin-bottom: 10px;">
        <span>planChangeCount: <strong data-testid="plan-change-count">{{ planChangeCount() }}</strong></span>
        <span>taskSelectedCount: <strong data-testid="task-selected-count">{{ taskSelectedCount() }}</strong></span>
        <span>failedCount: <strong data-testid="failed-count">{{ failures().length }}</strong></span>
        <span>lastFailureCode: <strong data-testid="last-failure-code">{{ lastFailureCode() }}</strong></span>
      </div>

      @if (chainSummary()) {
        <pre data-testid="chain-summary">{{ chainSummary() }}</pre>
      }

      @if (hostDialogTask(); as hostTask) {
        <div data-testid="consumer-host-dialog" role="dialog" style="padding: 12px; border: 2px solid #0284c7; margin-bottom: 12px;">
          Eigener Host-Dialog für: {{ hostTask.title }} ({{ hostTask.id }})
          <button type="button" data-testid="consumer-host-dialog-close" (click)="hostDialogTask.set(null)">Schließen</button>
        </div>
      }

      @if (showPrimary()) {
        <section data-testid="consumer-chart-1" style="margin-bottom: 24px;">
          <ngx-jantt
            [plan]="plan()"
            [readOnly]="readOnly()"
            [saving]="saving()"
            [useBuiltInDialog]="useBuiltInDialog()"
            [rule]="activeRule()"
            (planChange)="onPrimaryPlanChange($event)"
            (taskSelected)="onTaskSelected($event)"
            (failed)="onFailed($event)"
          />
        </section>
      }

      <section data-testid="consumer-chart-2" style="margin-bottom: 24px;">
        <ngx-jantt [(plan)]="secondChartPlan" [theme]="secondChartTheme()" />
      </section>

      <pre data-testid="consumer-plan-json" style="font-size: 11px; max-height: 160px; overflow: auto;">{{ planJson() }}</pre>
      <pre data-testid="consumer-chart2-json" style="font-size: 11px; max-height: 120px; overflow: auto;">{{ secondChartJson() }}</pre>
    </main>
  \`
})
export class App {
  readonly plan = signal<ProjectPlan>(makeMontagePlan());
  readonly secondChartPlan = signal<ProjectPlan>(makeMontagePlan());
  readonly secondChartTheme = signal<string>('swiss-light');
  readonly showPrimary = signal(true);
  readonly readOnly = signal(false);
  readonly saving = signal(false);
  readonly useBuiltInDialog = signal(true);
  readonly rejectRuleEnabled = signal(false);

  readonly planChangeCount = signal(0);
  readonly taskSelectedCount = signal(0);
  readonly failures = signal<JanttFailureEvent[]>([]);
  readonly hostDialogTask = signal<ProjectTask | null>(null);
  readonly chainSummary = signal<string | null>(null);

  readonly lastFailureCode = computed(() => {
    const list = this.failures();
    return list.length > 0 ? list[list.length - 1].code : '';
  });

  readonly activeRule = computed<PlanRule | undefined>(() =>
    this.rejectRuleEnabled() ? () => 'Host-Regel: Änderungen gesperrt' : undefined
  );

  readonly planJson = computed(() => JSON.stringify(this.plan()));
  readonly secondChartJson = computed(() => JSON.stringify(this.secondChartPlan()));

  loadMontage(): void {
    this.plan.set(makeMontagePlan());
  }

  loadSecond(): void {
    this.plan.set(makeSecondPlan());
  }

  loadLocked(): void {
    this.plan.set(makeLockedPlan());
  }

  loadLarge(): void {
    this.plan.set(makeLargePlan(500, 750));
  }

  onPrimaryPlanChange(next: ProjectPlan): void {
    this.planChangeCount.update((n) => n + 1);
    this.plan.set(next);
  }

  onTaskSelected(task: ProjectTask): void {
    this.taskSelectedCount.update((n) => n + 1);
    if (!this.useBuiltInDialog()) {
      this.hostDialogTask.set(task);
    }
  }

  onFailed(event: JanttFailureEvent): void {
    this.failures.update((list) => [...list, event]);
  }

  runChainChecks(): void {
    const makeChain = (ids: string[], metaEnd = '2027-01-29'): ProjectPlan => ({
      id: 'chain',
      revision: 1,
      meta: { end: metaEnd, defaultGapDays: 1 },
      tasks: ids.map((id) => ({ id, title: id, start: '2026-12-01', end: '2026-12-02', category: 'c' })),
      links: ids.slice(1).map((id, i) => ({ id: \`L\${i + 1}\`, source: ids[i], target: id, type: 'FS', lagDays: 0 }))
    });
    const mix = (p: ProjectPlan): ProjectPlan => ({
      ...p,
      tasks: [
        ...p.tasks.filter((_, i) => i % 2 === 1).reverse(),
        ...p.tasks.filter((_, i) => i % 2 === 0).reverse()
      ]
    });
    const rev = (p: ProjectPlan): ProjectPlan => ({ ...p, tasks: [...p.tasks].reverse() });
    const nIds = Array.from({ length: 30 }, (_, i) => \`N\${30 - i}\`);
    const numIds = Array.from({ length: 30 }, (_, i) => String(30 - i));

    const chains = [
      ['N-normal', makeChain(nIds), 'N1'],
      ['N-rev', rev(makeChain(nIds)), 'N1'],
      ['N-mix', mix(makeChain(nIds)), 'N1'],
      ['num-normal', makeChain(numIds), '1'],
      ['num-rev', rev(makeChain(numIds)), '1'],
      ['num-mix', mix(makeChain(numIds)), '1']
    ] as const;

    const chainResults = chains.map(([name, p, lastId]) => {
      const resolved = resolveProjectSchedule(p);
      const checked = checkProject(resolved);
      const last = resolved.tasks.find((t) => t.id === lastId);
      return { name, ok: checked.ok, end: last?.end };
    });

    const febOk = checkProject(makeSecondPlan()).ok;
    const tightRejected = !checkProject(makeChain(['N30', 'N29'], '2026-12-03')).ok;

    this.chainSummary.set(JSON.stringify({ chainResults, febOk, tightRejected }));
  }
}
`;

fs.writeFileSync(path.join(consumerRoot, 'src', 'app', 'app.ts'), consumerAppTs, 'utf8');
fs.writeFileSync(path.join(consumerRoot, 'src', 'styles.css'), '/* Intentionally empty: ngx-jantt brings its own styles */\n', 'utf8');

// 4. Production build with strict template checking
console.log('Starte Produktionsbuild der unabhängigen Consumer-App...');
const buildStart = Date.now();
const ngCliJs = path.join(consumerRoot, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');
const buildOutput = execFileSync(
  process.execPath,
  [ngCliJs, 'build', '--configuration', 'production'],
  { cwd: consumerRoot, env: cleanEnv, encoding: 'utf8', stdio: 'pipe' }
);
const buildDurationMs = Date.now() - buildStart;
console.log(buildOutput);

const distBrowserDir = path.join(consumerRoot, 'dist', 'consumer-app', 'browser');
if (!fs.existsSync(path.join(distBrowserDir, 'index.html'))) {
  console.error(`Consumer-Build-Ausgabe nicht gefunden unter ${distBrowserDir}`);
  process.exit(1);
}

const meta = {
  consumerRoot,
  distBrowserDir,
  tgzPath,
  npmLsOutput: npmLsOutput.trim(),
  buildDurationMs,
  builtAt: new Date().toISOString()
};
fs.writeFileSync(path.join(artifactsDir, 'consumer-meta.json'), JSON.stringify(meta, null, 2), 'utf8');
console.log(`Consumer-App erfolgreich gebaut in ${buildDurationMs} ms -> ${distBrowserDir}`);
