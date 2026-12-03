import type { JanttOptions, TimelineLabels } from "./types";

/** English fallback messages for standalone host/viewer shells (CLI open viewer, Python HTML embed). */
export const DEFAULT_VIEWER_MESSAGES = {
  pageTitle: "Jantt Timeline",
  errorTitle: "Jantt - error",
  loadPlan: "Jantt could not load the plan",
  fixFile: "Fix the file and reload this page.",
  loadDisk: "Load disk version",
  keepChanges: "Keep my changes",
  synced: "Synced with disk",
  conflict: "The file changed on disk. Load the disk version, or keep your changes?",
  saving: "Saving...",
  expired: "Session expired (was the jantt CLI restarted?). Reload this page.",
  saveFailed: "Save failed: ",
  retry: " Your next edit will retry.",
  unreachable: "Save failed: the jantt CLI is not reachable. Your next edit will retry.",
  saved: "Saved to disk",
  savedIssues: "Saved to disk ({count} validation issue(s))",
  loadFailed: "Viewer failed to load",
  bundle: "The Jantt engine bundle did not load. Reinstall @jantt/cli or rebuild @jantt/standalone, then restart 'jantt open'.",
  renderFailed: "Viewer failed to render",
  renderPlan: "Could not render this plan: ",
  reloaded: "Reloaded changes from disk",
  disconnected: "Disconnected from the jantt CLI. Reload this page to reconnect.",
  reconnecting: "Reconnecting to the jantt CLI...",
  embedRenderError: "Jantt could not render this plan: ",
  embedLoadError: "Failed to load the Jantt engine from {url}. Check your network connection, proxy, or content security policy."
};

export type JanttViewerMessageKey = keyof typeof DEFAULT_VIEWER_MESSAGES;
export type JanttViewerMessages = typeof DEFAULT_VIEWER_MESSAGES;

export interface JanttLanguagePack {
  id: string;
  nativeLabel: string;
  /** Optional explicit BCP-47 tag for `Intl` date/number formatting when `id` is custom. */
  intlLocale?: string;
  dir?: "ltr" | "rtl";
  aliases?: readonly string[];
  labels: Partial<TimelineLabels>;
  toolbar?: Partial<Record<Parameters<NonNullable<JanttOptions["translateToolbar"]>>[0], string>>;
  sidebar?: Partial<Record<Parameters<NonNullable<JanttOptions["translateTaskSidebar"]>>[0], string>>;
  /** Optional translations for standalone HTML hosts (CLI viewer, Python embed). */
  viewer?: Partial<Record<JanttViewerMessageKey, string>>;
}

export type JanttLocale = string | JanttLanguagePack;

const packs = new Map<string, JanttLanguagePack>();
const ids = new Map<string, JanttLanguagePack>();
const english: JanttLanguagePack = { id: "en", nativeLabel: "English", labels: {} };
const keyOf = (id: string) => id.trim().replace(/_/g, "-").toLowerCase();

export function registerLocale(pack: JanttLanguagePack): void {
  if (!pack || typeof pack.id !== "string" || !pack.id.trim()) {
    throw new Error("A Jantt language pack requires a non-empty id.");
  }
  if (!pack.labels || typeof pack.labels !== "object" || Array.isArray(pack.labels)) {
    throw new Error(`Language pack "${pack.id}" requires a labels object.`);
  }
  const id = keyOf(pack.id);
  const previous = packs.get(id);
  if (previous) {
    for (const [key, value] of ids) if (value === previous) ids.delete(key);
  }
  packs.set(id, pack);
  ids.set(id, pack);
  for (const alias of pack.aliases ?? []) {
    if (typeof alias === "string" && alias.trim()) {
      ids.set(keyOf(alias), pack);
    }
  }
}

registerLocale(english);

/** Looks up a registered ID or alias, case-insensitively. */
export function getLocale(id: string): JanttLanguagePack | undefined {
  if (typeof id !== "string" || !id.trim()) return undefined;
  const key = keyOf(id);
  const exact = packs.get(key) ?? ids.get(key);
  if (exact) return exact;
  // A script alias such as zh-Hans can also carry a region without selecting a different script.
  const parts = key.split("-");
  if (parts[1]?.length === 4) {
    const scriptMatch = ids.get(parts.slice(0, 2).join("-"));
    if (scriptMatch) return scriptMatch;
  }
  // Fall back to a canonical pack whose ID equals the base language tag (e.g. "fr-CA" -> "fr").
  return parts[0] ? packs.get(parts[0]) : undefined;
}

export function listLocales(): JanttLanguagePack[] {
  return [...packs.values()];
}

export function resolveJanttLocale(value: JanttLocale | undefined): JanttLanguagePack | undefined {
  return typeof value === "string" ? getLocale(value) ?? english : value;
}
