import {
  DOCUMENT,
  Injectable,
  InjectionToken,
  Injector,
  computed,
  effect,
  inject,
  runInInjectionContext,
  signal,
  type Provider,
  type Signal
} from '@angular/core';

export type JanttThemeMode = 'light' | 'dark';
export type JanttDensity = 'compact' | 'standard' | 'comfortable';
export type JanttThemePreset =
  | 'auto'
  | 'light'
  | 'dark'
  | (string & {});

export interface JanttThemeConfig {
  /** Theme preset (`'auto'` default, `'light'`, `'dark'`, or a `@jantt/core` theme ID). */
  preset?: JanttThemePreset;
  /** Optional explicit mode for `'auto'` when not following `<html data-theme>`. */
  mode?: JanttThemeMode;
  /** Density preset (`'compact'` default, `'standard'`, or `'comfortable'`). */
  density?: JanttDensity;
  /** Optional single brand token (`--ds-brand`) from which all accent tokens are derived. */
  brandColor?: string;
  /** Optional CSS custom property overrides (e.g. `{ '--ds-radius': '2px', '--jantt-bar-radius': '4px' }`). */
  tokens?: Readonly<Record<string, string>>;
}

export type JanttThemeSource = () => JanttThemeConfig;

export interface JanttThemeServiceOptions {
  /** localStorage key for light/dark theme; `null` disables persistence. */
  themeStorageKey?: string | null;
  /** localStorage key for density; `null` disables persistence. */
  densityStorageKey?: string | null;
  /** Default mode when nothing is stored. Defaults to `'light'`. */
  defaultTheme?: JanttThemeMode;
  /** Default density when nothing is stored. Defaults to `'compact'`. */
  defaultDensity?: JanttDensity;
}

const DEFAULT_CONFIG_SIGNAL: Signal<JanttThemeConfig> = signal<JanttThemeConfig>({}).asReadonly();
const DEFAULT_SERVICE_OPTIONS: Required<JanttThemeServiceOptions> = {
  themeStorageKey: 'jantt.theme',
  densityStorageKey: 'jantt.density',
  defaultTheme: 'light',
  defaultDensity: 'compact'
};

const MODES: readonly JanttThemeMode[] = ['light', 'dark'];
const DENSITIES: readonly JanttDensity[] = ['compact', 'standard', 'comfortable'];

export const JANTT_THEME_CONFIG = new InjectionToken<Signal<JanttThemeConfig>>(
  'JANTT_THEME_CONFIG',
  {
    providedIn: 'root',
    factory: () => DEFAULT_CONFIG_SIGNAL
  }
);

export const JANTT_THEME_SERVICE_OPTIONS = new InjectionToken<JanttThemeServiceOptions>(
  'JANTT_THEME_SERVICE_OPTIONS',
  {
    providedIn: 'root',
    factory: () => ({})
  }
);

/** True for presets styled by `--ds-*` design tokens (`auto`, `light`, `dark`), false for `@jantt/core` themes. */
export function isTokenThemePreset(theme: string | undefined): boolean {
  return ['', 'auto', 'light', 'dark'].includes((theme ?? '').trim().toLowerCase());
}

/**
 * Resolves the forced light/dark mode of a token preset, or `undefined` when the preset
 * should inherit `data-theme` from an ancestor element or `<html>`.
 */
export function resolveForcedThemeMode(
  theme: string | undefined,
  explicitMode?: JanttThemeMode
): JanttThemeMode | undefined {
  const normalized = theme?.trim().toLowerCase();
  return normalized === 'dark' || normalized === 'light' ? normalized : explicitMode;
}

/**
 * Configures `<ngx-jantt>` theming for the injector subtree using a static object or reactive getter.
 */
export function provideJanttTheme(config: JanttThemeConfig | JanttThemeSource): Provider {
  if (typeof config !== 'function') {
    return {
      provide: JANTT_THEME_CONFIG,
      useValue: signal<JanttThemeConfig>({ ...config }).asReadonly()
    };
  }
  return {
    provide: JANTT_THEME_CONFIG,
    useFactory: () => {
      const injector = inject(Injector);
      return computed(() => runInInjectionContext(injector, config) ?? {});
    }
  };
}

/** Reads the injected theme configuration signal in an injection context. */
export function injectJanttThemeConfig(): Signal<JanttThemeConfig> {
  return inject(JANTT_THEME_CONFIG);
}

function readStored<T extends string>(
  key: string | null,
  allowed: readonly T[],
  fallback: T,
  storage?: Storage
): T {
  if (!key) return fallback;
  try {
    const value = storage?.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string | null, value: string, storage?: Storage): void {
  if (!key) return;
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage blocked or unavailable: choice still applies for this session.
  }
}

/**
 * Optional root service that manages `data-theme`, `data-density`, and `--ds-brand` on `document.documentElement`.
 */
@Injectable({ providedIn: 'root' })
export class JanttThemeService {
  private readonly options = { ...DEFAULT_SERVICE_OPTIONS, ...inject(JANTT_THEME_SERVICE_OPTIONS) };
  private readonly doc = inject(DOCUMENT);
  private readonly root = this.doc.documentElement;
  private readonly storage = this.safeStorage();

  private readonly themeState = signal<JanttThemeMode>(
    readStored(this.options.themeStorageKey, MODES, this.options.defaultTheme, this.storage)
  );
  private readonly densityState = signal<JanttDensity>(
    readStored(this.options.densityStorageKey, DENSITIES, this.options.defaultDensity, this.storage)
  );
  private readonly brandColorState = signal<string | null>(null);

  readonly theme = this.themeState.asReadonly();
  readonly density = this.densityState.asReadonly();
  readonly brandColor = this.brandColorState.asReadonly();

  constructor() {
    effect(() => {
      if (!this.root) return;
      this.root.setAttribute('data-theme', this.themeState());
    });
    effect(() => {
      if (!this.root) return;
      this.root.setAttribute('data-density', this.densityState());
    });
    effect(() => {
      if (!this.root?.style) return;
      const brand = this.brandColorState();
      if (brand) {
        this.root.style.setProperty('--ds-brand', brand);
      } else {
        this.root.style.removeProperty('--ds-brand');
      }
    });
  }

  setTheme(mode: JanttThemeMode): void {
    this.themeState.set(mode);
    writeStored(this.options.themeStorageKey, mode, this.storage);
  }

  toggleTheme(): void {
    this.setTheme(this.themeState() === 'dark' ? 'light' : 'dark');
  }

  setDensity(density: JanttDensity): void {
    this.densityState.set(density);
    writeStored(this.options.densityStorageKey, density, this.storage);
  }

  setBrandColor(color: string | null): void {
    const trimmed = color?.trim() || null;
    this.brandColorState.set(trimmed);
  }

  private safeStorage(): Storage | undefined {
    try {
      return this.doc.defaultView?.localStorage;
    } catch {
      return undefined;
    }
  }
}
