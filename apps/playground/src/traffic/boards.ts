import type { JanttData } from "@jantt/core";

/**
 * Synthetic boards of a given JSON size, shaped like the real ones: the team board (about 450 KB,
 * about 150 tasks with long notes) and a client board (about 60 KB, about 60 universities).
 */
export function makeBoard(targetBytes: number, bytesPerTask: number, title = "Board", tombstones = 0): JanttData {
  const filler = "Professor replied about the funding call; documents listed in the portal; follow up after the interview. ";
  const tasks: JanttData["tasks"] = [];
  // A real board's meta keeps a tombstone per deleted task (up to 1000, never purged yet).
  const stones: Record<string, { deletedAt: string; entityType: string }> = {};
  for (let i = 0; i < tombstones; i++) stones[`gone-${String(i).padStart(4, "0")}`] = { deletedAt: "2026-11-30T10:00:00.000Z", entityType: "task" };
  const plan = {
    meta: { title, autoCascade: false, scale: "week", ...(tombstones ? { tombstones: stones } : {}) },
    categories: {
      apply: { label: "Applying", color: "#0EA5E9" },
      wait: { label: "Awaiting", color: "#6366F1" },
      done: { label: "Decided", color: "#10B981" }
    },
    tasks
  } as unknown as JanttData;
  const noteLength = Math.max(0, bytesPerTask - 420);
  for (let i = 0; JSON.stringify(plan).length < targetBytes; i++) {
    const month = 1 + (i % 9);
    tasks.push({
      id: `t-${String(i).padStart(4, "0")}`,
      label: `University ${i}: application and professor emails`,
      category: ["apply", "wait", "done"][i % 3],
      start: `2026-${String(month).padStart(2, "0")}-01`,
      end: `2026-${String(month).padStart(2, "0")}-20`,
      status: ["in-progress", "waiting", "completed"][i % 3],
      progress: (i % 10) / 10,
      wbs: `${1 + Math.floor(i / 20)}.${1 + (i % 20)}`,
      fields: { country: "Somewhere", deadline: `2026-${String(month).padStart(2, "0")}-15`, portal: `https://example.org/apply/${i}` },
      notes: filler.repeat(Math.ceil(noteLength / filler.length)).slice(0, noteLength)
    } as JanttData["tasks"][number]);
  }
  return plan;
}

export function bytesOf(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
