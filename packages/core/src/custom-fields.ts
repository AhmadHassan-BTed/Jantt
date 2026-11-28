import type { Task } from "./types";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface PlanCustomAttributesCatalog {
  keys: string[];
  valuesByKey: Record<string, string[]>;
}

export interface CustomAttributeSuggestionsResult {
  matches: string[];
  canCreate: boolean;
  draft: string;
}

/** Formats any task custom attribute value into a compact editable string representation. */
export function formatCustomFieldValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Converts edited text back to the type the custom field originally had (number, boolean, object). */
export function parseCustomFieldValue(text: string, original: unknown): unknown {
  if (typeof original === "number") {
    const n = Number(text);
    return text.trim() !== "" && Number.isFinite(n) ? n : text;
  }
  if (typeof original === "boolean") {
    if (text.trim() === "true") return true;
    if (text.trim() === "false") return false;
    return text;
  }
  if (original !== null && typeof original === "object") {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

function addAttributeEntry(
  buckets: Map<string, { key: string; values: Map<string, string> }>,
  rawKey: string,
  rawValue: unknown,
  hasValue: boolean
): void {
  const key = rawKey.trim();
  if (!key || UNSAFE_KEYS.has(key)) return;
  const lowerKey = key.toLowerCase();
  let entry = buckets.get(lowerKey);
  if (!entry) {
    entry = { key, values: new Map<string, string>() };
    buckets.set(lowerKey, entry);
  }
  if (!hasValue) return;
  const formatted = formatCustomFieldValue(rawValue).trim();
  if (!formatted) return;
  const lowerVal = formatted.toLowerCase();
  if (!entry.values.has(lowerVal)) entry.values.set(lowerVal, formatted);
}

/**
 * Collects all distinct custom attribute names and their distinct values across live tasks
 * (plus any host-provided suggestions), sorted naturally for dropdown presentation.
 */
export function collectPlanCustomAttributes(
  tasks: readonly Task[] | null | undefined,
  extraFields?: Record<string, readonly string[]> | null
): PlanCustomAttributesCatalog {
  const buckets = new Map<string, { key: string; values: Map<string, string> }>();

  if (tasks) {
    for (const task of tasks) {
      if (!task || task._deleted || !task.fields || typeof task.fields !== "object") continue;
      for (const [k, v] of Object.entries(task.fields)) {
        addAttributeEntry(buckets, k, v, true);
      }
    }
  }

  if (extraFields && typeof extraFields === "object") {
    for (const [k, vals] of Object.entries(extraFields)) {
      if (Array.isArray(vals) && vals.length > 0) {
        for (const v of vals) addAttributeEntry(buckets, k, v, true);
      } else {
        addAttributeEntry(buckets, k, undefined, false);
      }
    }
  }

  const keys = Array.from(buckets.values())
    .map((entry) => entry.key)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

  const valuesByKey: Record<string, string[]> = {};
  for (const key of keys) {
    const entry = buckets.get(key.toLowerCase());
    if (!entry) continue;
    valuesByKey[key] = Array.from(entry.values.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
    );
  }

  return { keys, valuesByKey };
}

/** Looks up collected existing values for a given custom attribute name (case-insensitive key match). */
export function getCustomAttributeValues(
  catalog: PlanCustomAttributesCatalog,
  fieldKey: string
): string[] {
  const clean = fieldKey.trim();
  if (!clean) return [];
  if (Object.prototype.hasOwnProperty.call(catalog.valuesByKey, clean)) {
    return catalog.valuesByKey[clean];
  }
  const lower = clean.toLowerCase();
  for (const [k, vals] of Object.entries(catalog.valuesByKey)) {
    if (k.toLowerCase() === lower) return vals;
  }
  return [];
}

function rankAndFilterOptions(
  candidates: readonly string[],
  query: string,
  allKnownForExactCheck: readonly string[],
  blockedLower: Set<string> | null,
  filterActive: boolean
): CustomAttributeSuggestionsResult {
  const draft = query.trim();
  if (!filterActive || !draft) {
    return { matches: [...candidates], canCreate: false, draft: "" };
  }

  const q = draft.toLowerCase();
  const prefix: string[] = [];
  const substring: string[] = [];
  for (const item of candidates) {
    const lower = item.toLowerCase();
    if (lower.startsWith(q)) prefix.push(item);
    else if (lower.includes(q)) substring.push(item);
  }

  const exactKnown = allKnownForExactCheck.some((item) => item.toLowerCase() === q);
  const blocked = blockedLower ? blockedLower.has(q) : false;
  return {
    matches: [...prefix, ...substring],
    canCreate: Boolean(draft) && !exactKnown && !blocked,
    draft
  };
}

/**
 * Filters existing plan attribute names not yet on the task, ranking prefix matches first
 * and indicating when the typed name would create a brand-new custom attribute.
 */
export function filterCustomAttributeKeySuggestions(
  existingPlanKeys: readonly string[],
  presentKeysOnTask: Iterable<string>,
  query: string
): CustomAttributeSuggestionsResult {
  const presentLower = new Set<string>();
  for (const k of presentKeysOnTask) {
    const clean = k.trim();
    if (clean) presentLower.add(clean.toLowerCase());
  }
  const available = existingPlanKeys.filter((k) => !presentLower.has(k.toLowerCase()));
  return rankAndFilterOptions(available, query, existingPlanKeys, presentLower, true);
}

/**
 * Filters existing values recorded for a custom attribute across the plan, ranking prefix
 * matches first. When `filterActive` is false (e.g., initial focus on a populated input),
 * returns all known options instead of hiding alternatives behind the current value.
 */
export function filterCustomAttributeValueSuggestions(
  knownValues: readonly string[],
  query: string,
  filterActive = true
): CustomAttributeSuggestionsResult {
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of knownValues) {
    const clean = raw.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    deduped.push(clean);
  }
  return rankAndFilterOptions(deduped, query, deduped, null, filterActive);
}

