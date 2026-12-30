/** Supported UI languages. German is bundled, English loads on demand. */
export type Locale = 'de' | 'en';
export type Region = 'AT' | 'DE';
export type LanguageChoice = 'de-AT' | 'de-DE' | 'en';

export const LOCALES: readonly Locale[] = ['de', 'en'];
export const REGIONS: readonly Region[] = ['AT', 'DE'];
export const DEFAULT_LOCALE: Locale = 'de';
export const DEFAULT_REGION: Region = 'AT';
export const LOCALE_STORAGE_KEY = 'jantt.locale';
export const REGION_STORAGE_KEY = 'jantt.region';

/**
 * Intl locale for numbers and currency: `de-DE` groups thousands with `.` in both Austria
 * and Germany (avoiding browser `de-AT` non-breaking space grouping), `en-US` in English.
 */
export const INTL_LOCALES: Record<Locale, string> = {
  de: 'de-DE',
  en: 'en-US'
};

export const LANGUAGE_CHOICES: readonly {
  value: LanguageChoice;
  locale: Locale;
  region?: Region;
  label: string;
}[] = [
  { value: 'de-AT', locale: 'de', region: 'AT', label: 'Deutsch (Österreich)' },
  { value: 'de-DE', locale: 'de', region: 'DE', label: 'Deutsch (Deutschland)' },
  { value: 'en', locale: 'en', label: 'English' }
];

/** The first supported browser language, used until the visitor picks one. English if none is supported. */
export function preferredLanguage(languages: readonly string[]): { locale: Locale; region?: Region } {
  for (const language of languages) {
    const parsed = parseLanguageChoice(language);
    if (parsed) return parsed;
  }
  return { locale: 'en' };
}

export function parseLanguageChoice(
  value: unknown
): { locale: Locale; region?: Region } | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'en' || normalized.startsWith('en-')) {
    return { locale: 'en' };
  }
  if (normalized === 'de-de') {
    return { locale: 'de', region: 'DE' };
  }
  if (normalized === 'de' || normalized.startsWith('de-')) {
    return { locale: 'de', region: 'AT' };
  }
  return null;
}

export function languageChoice(locale: Locale, region: Region): LanguageChoice {
  return locale === 'en' ? 'en' : region === 'DE' ? 'de-DE' : 'de-AT';
}

export function languageTag(locale: Locale, region: Region): string {
  return locale === 'en' ? 'en' : `de-${region}`;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function readLocale(storage: StorageLike | undefined, languages: readonly string[]): Locale {
  let stored: unknown;
  try {
    stored = storage?.getItem(LOCALE_STORAGE_KEY);
  } catch {
    // Ignore storage errors (private mode / blocked site data)
  }
  return LOCALES.find((locale) => locale === stored) ?? preferredLanguage(languages).locale;
}

export function writeLocale(storage: StorageLike | undefined, locale: Locale): void {
  try {
    storage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage errors (private mode / blocked site data)
  }
}

export function readRegion(storage: StorageLike | undefined, languages: readonly string[]): Region {
  let stored: unknown;
  try {
    stored = storage?.getItem(REGION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return REGIONS.find((region) => region === stored) ?? preferredLanguage(languages).region ?? DEFAULT_REGION;
}

export function writeRegion(storage: StorageLike | undefined, region: Region): void {
  try {
    storage?.setItem(REGION_STORAGE_KEY, region);
  } catch {
    // Ignore storage errors
  }
}

let current: Locale = DEFAULT_LOCALE;
let currentReg: Region = DEFAULT_REGION;

export function currentLocale(): Locale {
  return current;
}

export function setCurrentLocale(locale: Locale): void {
  current = locale;
}

export function currentRegion(): Region {
  return currentReg;
}

export function setCurrentRegion(region: Region): void {
  currentReg = region;
}

export function intlLocale(locale: Locale = current): string {
  return INTL_LOCALES[locale];
}

export function dateLocale(locale: Locale = current, inRegion: Region = currentReg): string {
  return locale === 'de' ? `de-${inRegion}` : INTL_LOCALES[locale];
}
