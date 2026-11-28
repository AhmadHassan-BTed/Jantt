import type { CategoriesMap, Category, Person, Task, Team } from "./types";
import { resolvePersonById, resolveTeamById } from "./team-resolver";
import { sanitizeCssColor } from "./layout";
import {
  CATEGORY_COLOR_PALETTE,
  createCollisionFreeColorPicker,
  DEFAULT_CATEGORY_COLOR
} from "./color-palette";

export { CATEGORY_COLOR_PALETTE, DEFAULT_CATEGORY_COLOR };

export interface PlanCategoryOption {
  key: string;
  label: string;
  color: string;
  defined: boolean;
}

export interface CategorySelectionResolution {
  key: string;
  label: string;
  color: string;
  isNew: boolean;
}

export interface PlanAssigneeOption {
  value: string;
  label: string;
  subtitle?: string;
  username?: string;
  color: string;
}

export interface PriorityMetaOption {
  id: string;
  label: string;
  color: string;
}

export const PRIORITY_META_OPTIONS: readonly PriorityMetaOption[] = [
  { id: "", label: "None", color: "#64748B" },
  { id: "low", label: "Low", color: "#475569" },
  { id: "medium", label: "Medium", color: "#0EA5E9" },
  { id: "high", label: "High", color: "#F59E0B" },
  { id: "urgent", label: "Urgent (Critical)", color: "#F43F5E" }
];

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Returns color metadata for a priority level, falling back safely for unknown values. */
export function getTaskPriorityMeta(priority: unknown): PriorityMetaOption {
  const raw = typeof priority === "string" ? priority.trim() : "";
  const lower = raw.toLowerCase();
  const found = PRIORITY_META_OPTIONS.find((opt) => opt.id === lower);
  if (found) return found;
  return raw ? { id: raw, label: raw, color: "#64748B" } : PRIORITY_META_OPTIONS[0];
}

function claimExistingCategoryColors(
  categories: CategoriesMap | null | undefined,
  extraUsedColors?: Iterable<string>
) {
  const picker = createCollisionFreeColorPicker();
  if (categories && typeof categories === "object") {
    for (const [key, cat] of Object.entries(categories)) {
      if (!key || UNSAFE_KEYS.has(key)) continue;
      const safe = sanitizeCssColor(cat?.color);
      if (safe) picker.claim(safe);
    }
  }
  if (extraUsedColors) {
    for (const color of extraUsedColors) {
      const safe = sanitizeCssColor(color);
      if (safe) picker.claim(safe);
    }
  }
  return picker;
}

/**
 * Picks a distinct, collision-free accent color that does not collide with declared categories
 * or any additional colors already allocated in the chart (even past the 8-color palette).
 */
export function pickCategoryColor(
  categories: CategoriesMap | null | undefined,
  seed = "",
  extraUsedColors?: Iterable<string>
): string {
  return claimExistingCategoryColors(categories, extraUsedColors).allocate(seed);
}

/**
 * Collects all categories from `categories` plus any undeclared `task.category` values found on
 * live tasks, ensuring every category gets a distinct, collision-free accent color.
 */
export function collectPlanCategories(
  categories: CategoriesMap | null | undefined,
  tasks?: readonly Task[] | null
): PlanCategoryOption[] {
  const byKey = new Map<string, PlanCategoryOption>();
  const picker = createCollisionFreeColorPicker();
  const pendingColor: Array<{ key: string; label: string; defined: boolean }> = [];

  if (categories && typeof categories === "object") {
    for (const [rawKey, cat] of Object.entries(categories)) {
      if (!rawKey || UNSAFE_KEYS.has(rawKey)) continue;
      const label = typeof cat?.label === "string" && cat.label.trim() ? cat.label.trim() : rawKey;
      const uniqueColor = picker.reserveIfUnique(cat?.color);
      if (uniqueColor) {
        byKey.set(rawKey, { key: rawKey, label, color: uniqueColor, defined: true });
      } else {
        pendingColor.push({ key: rawKey, label, defined: true });
      }
    }
  }

  const seenLower = new Set<string>(Array.from(byKey.keys(), (k) => k.toLowerCase()));
  for (const item of pendingColor) seenLower.add(item.key.toLowerCase());

  if (tasks) {
    for (const task of tasks) {
      if (!task || task._deleted || typeof task.category !== "string") continue;
      const raw = task.category.trim();
      const lower = raw.toLowerCase();
      if (!raw || UNSAFE_KEYS.has(raw) || byKey.has(raw) || seenLower.has(lower)) continue;
      seenLower.add(lower);
      pendingColor.push({ key: raw, label: raw, defined: false });
    }
  }

  for (const item of pendingColor) {
    byKey.set(item.key, {
      key: item.key,
      label: item.label,
      color: picker.allocate(item.key),
      defined: item.defined
    });
  }

  return Array.from(byKey.values()).sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" })
  );
}

/** Filters categories by label or key (prefix first), signaling when typed input is a new category. */
export function filterCategorySuggestions(
  options: readonly PlanCategoryOption[],
  query: string,
  filterActive = true
): { matches: PlanCategoryOption[]; canCreate: boolean; draft: string; draftColor: string } {
  const draft = query.trim();
  const allocateDraftColor = (seed: string) => {
    const picker = createCollisionFreeColorPicker();
    for (const opt of options) {
      const safe = sanitizeCssColor(opt.color);
      if (safe) picker.claim(safe);
    }
    return picker.allocate(seed);
  };

  if (!filterActive || !draft) {
    return { matches: [...options], canCreate: false, draft: "", draftColor: DEFAULT_CATEGORY_COLOR };
  }

  const q = draft.toLowerCase();
  const prefix: PlanCategoryOption[] = [];
  const substring: PlanCategoryOption[] = [];
  let exactMatch = false;

  for (const opt of options) {
    const labelLower = opt.label.toLowerCase();
    const keyLower = opt.key.toLowerCase();
    if (labelLower === q || keyLower === q) exactMatch = true;
    if (labelLower.startsWith(q) || keyLower.startsWith(q)) prefix.push(opt);
    else if (labelLower.includes(q) || keyLower.includes(q)) substring.push(opt);
  }

  const canCreate = Boolean(draft) && !UNSAFE_KEYS.has(draft) && !exactMatch;
  return {
    matches: [...prefix, ...substring],
    canCreate,
    draft,
    draftColor: canCreate ? allocateDraftColor(draft) : DEFAULT_CATEGORY_COLOR
  };
}

/**
 * Resolves user-entered category text or key to an existing category key (exact or case-insensitive
 * match on key or label) or prepares a new category entry with a unique collision-free accent color.
 */
export function resolveCategoryChoice(
  rawInput: string,
  categories: CategoriesMap | null | undefined,
  tasks?: readonly Task[] | null
): CategorySelectionResolution | null {
  const clean = rawInput.trim();
  if (!clean || UNSAFE_KEYS.has(clean)) return null;

  const options = collectPlanCategories(categories, tasks);
  const exactKey = options.find((opt) => opt.key === clean);
  if (exactKey) return { key: exactKey.key, label: exactKey.label, color: exactKey.color, isNew: !exactKey.defined };

  const lower = clean.toLowerCase();
  const ciMatch = options.find((opt) => opt.key.toLowerCase() === lower || opt.label.toLowerCase() === lower);
  if (ciMatch) return { key: ciMatch.key, label: ciMatch.label, color: ciMatch.color, isNew: !ciMatch.defined };

  return {
    key: clean,
    label: clean,
    color: pickCategoryColor(categories, clean, options.map((opt) => opt.color)),
    isNew: true
  };
}

/**
 * Returns an updated `CategoriesMap` with `categoryKey` registered if missing (or assigned a distinct
 * non-colliding color if missing/colliding), keeping existing unique category entries intact.
 */
export function ensureCategoryInMap(
  categories: CategoriesMap | undefined,
  categoryKey: string,
  tasks?: readonly Task[] | null
): CategoriesMap | undefined {
  const clean = categoryKey.trim();
  if (!clean || UNSAFE_KEYS.has(clean)) return categories;

  const resolved = resolveCategoryChoice(clean, categories, tasks);
  const targetKey = resolved?.key || clean;
  const existing =
    categories && Object.prototype.hasOwnProperty.call(categories, targetKey)
      ? categories[targetKey]
      : undefined;

  if (existing && (!resolved || sanitizeCssColor(existing.color)?.toLowerCase() === resolved.color.toLowerCase())) {
    return categories;
  }

  const nextEntry: Category = {
    label: existing?.label?.trim() || resolved?.label || clean,
    color: resolved?.color || pickCategoryColor(categories, clean)
  };
  return {
    ...(categories || {}),
    [targetKey]: nextEntry
  };
}

/** Collects project members (`people`) plus any free-text assignees referenced on live tasks. */
export function collectPlanAssignees(
  tasks: readonly Task[] | null | undefined,
  people?: readonly Person[] | null,
  teams?: readonly Team[] | null
): PlanAssigneeOption[] {
  const teamList = teams ? [...teams] : undefined;
  const peopleList = people ? [...people] : undefined;
  const result: PlanAssigneeOption[] = [];
  const seenLower = new Set<string>();

  if (peopleList) {
    for (const person of peopleList) {
      if (!person || typeof person.id !== "string" || !person.id.trim()) continue;
      const id = person.id.trim();
      const label = typeof person.name === "string" && person.name.trim() ? person.name.trim() : id;
      const team = resolveTeamById(teamList, person.teamId);
      const handle = typeof person.username === "string" && person.username.trim()
        ? `@${person.username.trim().replace(/^@+/, "")}`
        : undefined;
      const subtitleParts = [handle, typeof person.role === "string" ? person.role.trim() : "", typeof team?.name === "string" ? team.name.trim() : ""]
        .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx);
      const color = sanitizeCssColor(person.color) ?? sanitizeCssColor(team?.color) ?? DEFAULT_CATEGORY_COLOR;

      seenLower.add(id.toLowerCase());
      seenLower.add(label.toLowerCase());
      if (handle) seenLower.add(handle.toLowerCase());

      result.push({
        value: id,
        label,
        subtitle: subtitleParts.join(" · ") || undefined,
        username: handle,
        color
      });
    }
  }

  if (tasks) {
    for (const task of tasks) {
      if (!task || task._deleted || typeof task.assignee !== "string") continue;
      const raw = task.assignee.trim();
      if (!raw || UNSAFE_KEYS.has(raw)) continue;
      if (resolvePersonById(peopleList, raw)) continue;
      const lower = raw.toLowerCase();
      if (seenLower.has(lower)) continue;
      seenLower.add(lower);
      result.push({
        value: raw,
        label: raw,
        color: DEFAULT_CATEGORY_COLOR
      });
    }
  }

  return result.sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" })
  );
}

/** Filters assignees by display name, id, username, or role/team subtitle. */
export function filterAssigneeSuggestions(
  options: readonly PlanAssigneeOption[],
  query: string,
  filterActive = true
): { matches: PlanAssigneeOption[]; canCreate: boolean; draft: string } {
  const draft = query.trim();
  if (!filterActive || !draft) {
    return { matches: [...options], canCreate: false, draft: "" };
  }

  const q = draft.toLowerCase();
  const normalizedHandle = draft.replace(/^@+/, "").toLowerCase();
  const prefix: PlanAssigneeOption[] = [];
  const substring: PlanAssigneeOption[] = [];
  let exactMatch = false;

  for (const opt of options) {
    const labelLower = opt.label.toLowerCase();
    const valLower = opt.value.toLowerCase();
    const userLower = opt.username?.replace(/^@+/, "").toLowerCase() || "";
    const subLower = opt.subtitle?.toLowerCase() || "";

    if (labelLower === q || valLower === q || (userLower && userLower === normalizedHandle)) {
      exactMatch = true;
    }
    if (
      labelLower.startsWith(q) ||
      valLower.startsWith(q) ||
      (normalizedHandle && userLower.startsWith(normalizedHandle))
    ) {
      prefix.push(opt);
    } else if (
      labelLower.includes(q) ||
      valLower.includes(q) ||
      userLower.includes(normalizedHandle) ||
      subLower.includes(q)
    ) {
      substring.push(opt);
    }
  }

  return {
    matches: [...prefix, ...substring],
    canCreate: Boolean(draft) && !UNSAFE_KEYS.has(draft) && !exactMatch,
    draft
  };
}

