import {
  DOCUMENT,
  DestroyRef,
  Injectable,
  computed,
  inject,
  makeEnvironmentProviders,
  provideAppInitializer,
  signal,
  type EnvironmentProviders
} from '@angular/core';
import { provideJanttLocale } from 'ngx-jantt';
import {
  dateLocale,
  intlLocale,
  languageChoice,
  languageTag,
  parseLanguageChoice,
  readLocale,
  readRegion,
  setCurrentLocale,
  setCurrentRegion,
  writeLocale,
  writeRegion,
  type LanguageChoice,
  type Locale,
  type Region
} from './locale';
import { isLocaleLoaded, loadLocale, onTextsLoaded, translate, type MessageKey } from './translate';
import type { Params } from './types';

/**
 * Signal-based i18n service for the Jantt Angular workspace.
 * - Starts in the stored language, else the browser's, else English.
 * - German ships built-in; English loads lazily as its own chunk.
 * - Syncs `<html lang>`, `Intl` locales (`dateLocale` / `intlLocale`), and `ngx-jantt` via `provideJanttLocale`.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly doc = inject(DOCUMENT);
  private readonly localeState = signal<Locale>(readLocale(this.storage(), this.browserLanguages()));
  private readonly regionState = signal<Region>(readRegion(this.storage(), this.browserLanguages()));
  private readonly readyState = signal(false);
  private readonly textsVersion = signal(0);
  private readonly loaded: Promise<void>;

  readonly locale = this.localeState.asReadonly();
  readonly region = this.regionState.asReadonly();
  readonly ready = this.readyState.asReadonly();
  readonly choice = computed<LanguageChoice>(() => languageChoice(this.locale(), this.region()));
  readonly languageTag = computed(() => languageTag(this.locale(), this.region()));
  readonly dateLocale = computed(() => dateLocale(this.locale(), this.region()));
  readonly intlLocale = computed(() => intlLocale(this.locale()));

  constructor() {
    const initialLocale = this.locale();
    setCurrentLocale(initialLocale);
    setCurrentRegion(this.region());
    this.applyLanguageTag();

    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(onTextsLoaded(() => this.textsVersion.update((v) => v + 1)));

    this.readyState.set(isLocaleLoaded(initialLocale));
    this.loaded = this.readyState()
      ? Promise.resolve()
      : loadLocale(initialLocale)
          .catch(() => undefined)
          .then(() => this.readyState.set(true));
  }

  whenReady(): Promise<void> {
    return this.loaded;
  }

  async setLanguageChoice(choice: LanguageChoice | string): Promise<void> {
    const parsed = parseLanguageChoice(choice);
    if (!parsed) return;
    if (parsed.region) {
      this.setRegion(parsed.region);
    }
    await this.setLocale(parsed.locale);
  }

  async setLocale(next: Locale): Promise<void> {
    writeLocale(this.storage(), next);
    if (!isLocaleLoaded(next)) {
      try {
        await loadLocale(next);
      } catch {
        // Fall back to German if chunk load fails
      }
    }
    setCurrentLocale(next);
    this.localeState.set(next);
    this.applyLanguageTag();
  }

  setRegion(next: Region): void {
    writeRegion(this.storage(), next);
    setCurrentRegion(next);
    this.regionState.set(next);
    this.applyLanguageTag();
  }

  /** Reactive translate function: reads locale, region, and lazy-load version signals. */
  readonly t = (key: MessageKey, params?: Params): string => {
    this.textsVersion();
    this.region();
    return translate(this.locale(), key, params);
  };

  formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(this.intlLocale(), options).format(value);
  }

  formatCurrency(amount: number): string {
    return new Intl.NumberFormat(this.intlLocale(), {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0
    }).format(amount);
  }

  private readonly mediumDate = computed(
    () => new Intl.DateTimeFormat(this.dateLocale(), { dateStyle: 'medium', timeZone: 'UTC' })
  );

  /** Formats `YYYY-MM-DD` and keeps a time that follows it, e.g. `2027-01-05 09:30`. */
  formatDate(iso: string): string {
    const parsed = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(parsed.getTime()) ? iso : this.mediumDate().format(parsed) + iso.slice(10);
  }

  private applyLanguageTag(): void {
    if (this.doc?.documentElement) {
      this.doc.documentElement.lang = languageTag(this.localeState(), this.regionState());
    }
  }

  private browserLanguages(): readonly string[] {
    return this.doc.defaultView?.navigator.languages ?? [];
  }

  private storage(): Storage | undefined {
    try {
      return this.doc.defaultView?.localStorage;
    } catch {
      return undefined;
    }
  }
}

/** Provides i18n for the workspace and wires `ngx-jantt` to follow the active locale. */
export function provideI18n(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideJanttLocale(() => inject(I18nService).locale()),
    provideAppInitializer(() => inject(I18nService).whenReady())
  ]);
}
