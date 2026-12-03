import type { JanttOptions, TimelineLabels } from "./types";

export interface JanttLanguagePack {
  id: string;
  nativeLabel: string;
  dir?: "ltr" | "rtl";
  aliases?: readonly string[];
  labels: Partial<TimelineLabels>;
  toolbar?: Partial<Record<Parameters<NonNullable<JanttOptions["translateToolbar"]>>[0], string>>;
  sidebar?: Partial<Record<Parameters<NonNullable<JanttOptions["translateTaskSidebar"]>>[0], string>>;
}

export type JanttLocale = string | JanttLanguagePack;

const packs = new Map<string, JanttLanguagePack>();
const ids = new Map<string, JanttLanguagePack>();
const english: JanttLanguagePack = { id: "en", nativeLabel: "English", labels: {} };
const keyOf = (id: string) => id.trim().toLowerCase();

export function registerLocale(pack: JanttLanguagePack): void {
  const id = keyOf(pack.id);
  const previous = packs.get(id);
  if (previous) {
    for (const [key, value] of ids) if (value === previous) ids.delete(key);
  }
  packs.set(id, pack);
  ids.set(id, pack);
  for (const alias of pack.aliases ?? []) ids.set(keyOf(alias), pack);
}

registerLocale(english);

/** Looks up a registered ID or alias, case-insensitively. */
export function getLocale(id: string): JanttLanguagePack | undefined {
  const key = keyOf(id);
  const exact = packs.get(key) ?? ids.get(key);
  if (exact) return exact;
  // A script alias such as zh-Hans can also carry a region without selecting a different script.
  const parts = key.split("-");
  if (parts[1]?.length === 4) return ids.get(parts.slice(0, 2).join("-"));
  return parts[0] === "en" ? packs.get("en") : undefined;
}

export function listLocales(): JanttLanguagePack[] {
  return [...packs.values()];
}

export function resolveJanttLocale(value: JanttLocale | undefined): JanttLanguagePack | undefined {
  return typeof value === "string" ? getLocale(value) ?? english : value;
}
