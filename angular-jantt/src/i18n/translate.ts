import { de, type AppMessages } from '#app-i18n/de';
import { currentLocale, type Locale } from '#app-i18n/locale';
import type { Leaves, Params } from './types';

export type MessageKey = Leaves<AppMessages>;

const DICTIONARIES: Partial<Record<Locale, unknown>> = { de };
const DE_AREAS: Record<string, unknown> = {};
const listeners = new Set<() => void>();

/** Registers additional German area messages loaded lazily with workspace views . */
export function registerDeAreas(areas: Record<string, unknown>): void {
  Object.assign(DE_AREAS, areas);
  for (const listener of listeners) listener();
}

/** Registers a loaded language dictionary (used by the lazy loader and tests). */
export function registerDictionary(locale: Locale, dictionary: unknown): void {
  DICTIONARIES[locale] = dictionary;
  for (const listener of listeners) listener();
}

export function onTextsLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isLocaleLoaded(locale: Locale): boolean {
  return DICTIONARIES[locale] !== undefined;
}

let englishPending: Promise<void> | undefined;

/** Loads English lazily as a separate chunk so it adds 0 bytes to the initial bundle. */
export function loadEnglish(): Promise<void> {
  if (DICTIONARIES.en !== undefined) return Promise.resolve();
  englishPending ??= import('./messages/en').then(
    (mod) => registerDictionary('en', mod.en),
    (error: unknown) => {
      englishPending = undefined;
      throw error;
    }
  );
  return englishPending;
}

export function loadLocale(locale: Locale): Promise<void> {
  if (isLocaleLoaded(locale)) return Promise.resolve();
  return loadEnglish();
}

function lookup(dictionary: unknown, key: string): string | undefined {
  let node = dictionary;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Replaces `{name}` placeholders while leaving missing placeholders visible. */
export function interpolate(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole
  );
}

/** Prefers the plural variant of a key, e.g. `daysCount_one`, when `params.count` is a number. */
function lookupPlural(dictionary: unknown, key: string, locale: Locale, params?: Params): string | undefined {
  const count = params?.['count'];
  const variant =
    typeof count === 'number'
      ? lookup(dictionary, `${key}_${new Intl.PluralRules(locale).select(count)}`)
      : undefined;
  return variant ?? lookup(dictionary, key);
}

/** Translates a key for the given locale; falls back to German (incl. lazy areas), then to the raw key. */
export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  const text =
    lookupPlural(DICTIONARIES[locale], key, locale, params) ??
    lookupPlural(de, key, 'de', params) ??
    lookupPlural(DE_AREAS, key, 'de', params) ??
    key;
  return interpolate(text, params);
}

/** Translates using the currently active global locale (safe outside Angular / in Node). */
export function t(key: MessageKey, params?: Params): string {
  return translate(currentLocale(), key, params);
}

/** Lists all leaf dotted keys of a nested dictionary (for parity tests). */
export function keysOf(dictionary: unknown, prefix = ''): string[] {
  if (typeof dictionary !== 'object' || dictionary === null) return [];
  return Object.entries(dictionary).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefix}${k}`] : keysOf(v, `${prefix}${k}.`)
  );
}
