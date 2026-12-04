import en from "./locales/en.json";

import { registerLocale } from "@jantt/core";

const localeManifest = [
  { id: "en", nativeLabel: "English", aliases: [], load: undefined },
  {
    id: "zh-CN", nativeLabel: "简体中文", aliases: ["zh", "zh-Hans"],
    load: async () => {
      const [{ default: messages }, { default: chart }] = await Promise.all([
        import("./locales/zh-CN.json"),
        import("@jantt/core/locales/zh-CN")
      ]);
      registerLocale(chart);
      return messages;
    }
  }
] as const;

export type Locale = (typeof localeManifest)[number]["id"];
export const LOCALES = localeManifest.map(({ id, nativeLabel }) => ({ id, nativeLabel }));

/** Every message key is derived from the English dictionary, so missing keys fail at compile time. */
export type MessageKey = keyof typeof en;
export type MessageParams = Record<string, string | number>;
export type Messages = Record<string, string>;

const enMessages = en as Messages;
const packages = new Map<string, (typeof localeManifest)[number]>(localeManifest.map(entry => [entry.id, entry]));
const loaded = new Map<Locale, Messages>([["en", enMessages]]);
const loading = new Map<Locale, Promise<Messages>>();

export const LOCALE_STORAGE_KEY = "jantt_ui_locale";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && LOCALES.some((locale) => locale.id === value);
}

/** The language of the browser, mapped onto the locales we ship. */
export function browserLocale(): Locale {
  if (typeof navigator === "undefined") return "en";
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of tags) {
    const parts = String(tag || "").toLowerCase().split("-");
    while (parts.length) {
      const candidate = parts.join("-");
      const supported = localeManifest.find(entry => [entry.id, ...entry.aliases].some(id => id.toLowerCase() === candidate));
      if (supported) return supported.id;
      parts.pop();
    }
  }
  return "en";
}

export function getStoredLocale(): Locale | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function storeLocale(locale: Locale): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Private mode / storage disabled: the choice still applies for this session.
  }
}

/**
 * Saved preference first, then the browser language, then English. The preference is personal:
 * it lives on this device and never travels with a shared plan.
 */
export function detectLocale(): Locale {
  return getStoredLocale() ?? browserLocale();
}

/** Translated messages for a locale, or English until its chunk has loaded. */
export function getMessages(locale: Locale): Messages {
  return loaded.get(locale) ?? enMessages;
}

/** Loads a locale once and caches it. English is always available synchronously. */
export async function preloadLocale(locale: Locale): Promise<Messages> {
  const cached = loaded.get(locale);
  if (cached) return cached;
  const load = packages.get(locale)?.load;
  if (!load) return enMessages;
  const pending = loading.get(locale);
  if (pending) return pending;
  const request = load().then(messages => {
    loaded.set(locale, messages);
    return messages;
  }).finally(() => loading.delete(locale));
  loading.set(locale, request);
  return request;
}

/** Warms the saved/browser locale before the first render so the app never flashes another language. */
export async function bootstrapI18n(): Promise<void> {
  try {
    await preloadLocale(detectLocale());
  } catch {
    // A failed chunk keeps the English fallback; the app still starts.
  }
}

/**
 * Resolves `key` in `messages`, falling back to English and finally to the key itself.
 * `{name}` placeholders are replaced from `params`; unknown placeholders stay untouched.
 */
export function translate(messages: Messages, key: MessageKey, params?: MessageParams): string {
  const template = messages[key] ?? enMessages[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = Object.prototype.hasOwnProperty.call(params, name) ? params[name] : undefined;
    return value === undefined ? match : String(value);
  });
}

/** Locale-aware date formatting; invalid input is returned unchanged. */
export function formatLocaleDate(
  value: string | Date,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "UTC" }
): string {
  const date = value instanceof Date ? value : new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(date);
}

export function translateEnglish(key: MessageKey, params?: MessageParams): string {
  return translate(enMessages, key, params);
}
