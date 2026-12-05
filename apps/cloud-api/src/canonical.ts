/**
 * The canonical content hash of a plan, returned as `savedHash` by the write routes so a writer can
 * check what was saved without reading the room again.
 *
 * It must stay byte-identical with Coldimail's `boards/canonical.py`: both run the same golden
 * vectors (tests/fixtures/board-canonical-vectors.json). The form:
 * - kept: meta keys in META_KEYS, the whole `categories` map, and the keys in TASK_KEYS of every live
 *   task (a task with a truthy `_deleted` is left out), tasks in their order; nothing else;
 * - a whole number becomes an integer; any other number is rounded half away from zero to 4
 *   decimals (on its exact value, as Number.prototype.toFixed does);
 * - null, "", {} and [] are the same as an absent key and are dropped (in arrays too);
 * - object keys sorted by UTF-16 code units; compact JSON, strings quoted as JSON.stringify does;
 * - the hash is the lowercase hex SHA-256 of the UTF-8 text.
 */
import { sha256Hex } from "./crypto";

export const CANONICAL_META_KEYS = [
  "title",
  "description",
  "autoCascade",
  "autoColor",
  "hideCounts",
  "scale",
  "start",
  "end",
  "coldimailBoard"
] as const;

export const CANONICAL_TASK_KEYS = [
  "id",
  "label",
  "category",
  "start",
  "end",
  "status",
  "progress",
  "wbs",
  "fields",
  "notes"
] as const;

const ABSENT = Symbol("absent");
type Normal = typeof ABSENT | null | boolean | number | string | Normal[] | { [key: string]: Normal };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeNumber(value: number): number | typeof ABSENT {
  if (!Number.isFinite(value)) return ABSENT;
  if (Number.isInteger(value)) return value;
  if (Math.abs(value) >= 1e21) return value; // every such double is whole; kept for completeness
  const rounded = Number(value.toFixed(4));
  return rounded;
}

function normalize(value: unknown): Normal {
  if (value === null || value === undefined) return ABSENT;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return normalizeNumber(value);
  if (typeof value === "string") return value === "" ? ABSENT : value;
  if (Array.isArray(value)) {
    const items = value.map(normalize).filter((item) => item !== ABSENT);
    return items.length ? items : ABSENT;
  }
  if (isRecord(value)) {
    const out: { [key: string]: Normal } = {};
    for (const key of Object.keys(value)) {
      const item = normalize(value[key]);
      if (item !== ABSENT) out[key] = item;
    }
    return Object.keys(out).length ? out : ABSENT;
  }
  return ABSENT;
}

function pick(record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (Object.hasOwn(record, key)) out[key] = record[key];
  return out;
}

/** A dense list from an array or the index-keyed object RTDB returns for a sparse array. */
function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return [];
  const indexes = Object.keys(value);
  if (!indexes.every((index) => /^\d+$/.test(index))) return [];
  return indexes.sort((a, b) => Number(a) - Number(b)).map((index) => value[index]);
}

function serialize(value: Normal): string {
  if (value === ABSENT || value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (Number.isInteger(value)) return Math.abs(value) < 1e21 ? String(value === 0 ? 0 : value) : BigInt(value).toString();
    return String(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(serialize).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${serialize(value[key])}`).join(",")}}`;
}

/** The canonical JSON text of a plan (see the module comment). */
export function canonicalPlanText(plan: unknown): string {
  const source = isRecord(plan) ? plan : {};
  const top: Record<string, unknown> = {};
  if (isRecord(source.meta)) top.meta = pick(source.meta, CANONICAL_META_KEYS);
  if (isRecord(source.categories)) top.categories = source.categories;
  top.tasks = listOf(source.tasks)
    .filter((task): task is Record<string, unknown> => isRecord(task) && !task._deleted)
    .map((task) => pick(task, CANONICAL_TASK_KEYS));
  const normal = normalize(top);
  return serialize(normal === ABSENT ? {} : normal);
}

/** Lowercase hex SHA-256 of the plan's canonical text. */
export async function canonicalPlanHash(plan: unknown): Promise<string> {
  return sha256Hex(canonicalPlanText(plan));
}
