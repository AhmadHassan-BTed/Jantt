import type { NoteItem, Task } from "./types";

/** Trims and collapses repeated whitespace in a single tag label. */
export function normalizeTag(raw: unknown): string {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  return String(raw).trim().replace(/\s+/g, " ");
}

/** Normalizes a tag list into unique, non-empty strings (case-insensitive dedupe, preserving first casing). */
export function normalizeTagsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const clean = normalizeTag(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

/** Order-preserving, case-sensitive equality check for two normalized tag arrays. */
export function areTagListsEqual(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = normalizeTagsList(a);
  const right = normalizeTagsList(b);
  if (left.length !== right.length) return false;
  return left.every((tag, idx) => tag === right[idx]);
}

/** Collects all unique existing tags across live tasks and notes (plus any extra tags), sorted A–Z. */
export function collectPlanTags(
  data: { tasks?: readonly Task[] | null; notes?: readonly NoteItem[] | null } | null | undefined,
  extraTags?: Iterable<string>
): string[] {
  const seen = new Map<string, string>();
  const addFrom = (raw: unknown) => {
    for (const tag of normalizeTagsList(raw)) {
      const key = tag.toLowerCase();
      if (!seen.has(key)) seen.set(key, tag);
    }
  };

  if (data) {
    for (const task of data.tasks || []) {
      if (task && !task._deleted) addFrom(task.tags);
    }
    for (const note of data.notes || []) {
      if (note && !note._deleted) addFrom(note.tags);
    }
  }
  if (extraTags) {
    for (const item of extraTags) {
      const clean = normalizeTag(item);
      if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
    }
  }

  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export interface TagSuggestionsResult {
  matches: string[];
  canCreate: boolean;
  draftTag: string;
}

/**
 * Filters existing tags not yet selected on the current item, keeping prefix matches first,
 * and signals whether the typed input represents a brand-new tag that can be created.
 */
export function filterTagSuggestions(
  existingTags: readonly string[],
  selectedTags: readonly string[],
  query: string
): TagSuggestionsResult {
  const selectedLower = new Set(normalizeTagsList(selectedTags).map((tag) => tag.toLowerCase()));
  const available = normalizeTagsList(existingTags).filter((tag) => !selectedLower.has(tag.toLowerCase()));
  const draftTag = normalizeTag(query);
  const q = draftTag.toLowerCase();

  if (!q) {
    return { matches: available, canCreate: false, draftTag: "" };
  }

  const prefix: string[] = [];
  const substring: string[] = [];
  let exactExisting = false;

  for (const tag of normalizeTagsList(existingTags)) {
    if (tag.toLowerCase() === q) {
      exactExisting = true;
      break;
    }
  }

  for (const tag of available) {
    const lower = tag.toLowerCase();
    if (lower.startsWith(q)) prefix.push(tag);
    else if (lower.includes(q)) substring.push(tag);
  }

  const canCreate = Boolean(draftTag) && !selectedLower.has(q) && !exactExisting;
  return { matches: [...prefix, ...substring], canCreate, draftTag };
}

/** Resolves typed text to the canonical existing tag if matched case-insensitively, else a new tag. */
export function resolveTagToAdd(rawText: string, existingTags: readonly string[]): string {
  const clean = normalizeTag(rawText);
  if (!clean) return "";
  const lower = clean.toLowerCase();
  for (const existing of existingTags) {
    const norm = normalizeTag(existing);
    if (norm && norm.toLowerCase() === lower) return norm;
  }
  return clean;
}

/**
 * Commits any leftover tag text (supports comma-separated entry) onto `currentTags` without duplicates.
 * Returns a new normalized array when modified, or the normalized current list when nothing changed.
 */
export function commitPendingTagInput(
  currentTags: readonly string[],
  rawInput: string,
  existingTags: readonly string[]
): string[] {
  const base = normalizeTagsList(currentTags);
  const parts = String(rawInput || "")
    .split(",")
    .map((part) => resolveTagToAdd(part, existingTags))
    .filter(Boolean);

  if (parts.length === 0) return base;

  const seen = new Set(base.map((tag) => tag.toLowerCase()));
  const next = [...base];
  for (const tag of parts) {
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      next.push(tag);
    }
  }
  return next;
}

