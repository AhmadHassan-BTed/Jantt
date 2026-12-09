import { normalizePlanStatuses, sanitizePlanForJson, type JanttData } from "@jantt/core";

const MAX_GATE_ID_LENGTH = 256;

/**
 * A plan as every room write stores it: `sanitizePlanForJson`, then the board's custom statuses
 * (`meta.statuses`) cleaned the way every reader cleans them. The database rules refuse a list the
 * client would accept (an extra key, more than 40 entries, a long label, a bad id), and one such
 * entry would make every later whole-plan write fail. An empty result drops the key.
 */
export function sanitizeRoomPlan(data: JanttData): JanttData {
  const result = sanitizePlanForJson(data);
  const meta = result && typeof result === "object" ? (result.meta as Record<string, unknown> | undefined) : undefined;
  if (meta && typeof meta === "object" && "statuses" in meta) {
    const cleaned = normalizePlanStatuses(meta.statuses).map((def) => {
      // The rules cap a gate row id at 256 characters (no row id is that long).
      if (!def.auto?.gates || def.auto.gates.every((g) => g.length <= MAX_GATE_ID_LENGTH)) return def;
      const gates = def.auto.gates.filter((g) => g.length <= MAX_GATE_ID_LENGTH);
      return { ...def, auto: { readyStatus: def.auto.readyStatus, ...(gates.length > 0 ? { gates } : {}) } };
    });
    if (cleaned.length > 0) meta.statuses = cleaned;
    else delete meta.statuses;
  }
  return result;
}
