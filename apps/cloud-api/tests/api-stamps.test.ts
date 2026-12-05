import { describe, expect, it } from "vitest";
import type { JanttData } from "@jantt/core";
import { planManifest } from "../src/canonical";
import { recordApiChanges } from "../src/plans";

const NOW = "2026-12-05T12:00:00.000Z";
const STAMPED = "2026-12-01T00:00:00.000Z";

function room(task: Record<string, unknown>, notes?: unknown[]): JanttData {
  return { meta: { title: "Board" }, tasks: [task], ...(notes ? { notes } : {}) } as unknown as JanttData;
}

describe("recordApiChanges and rows checked by fingerprint", () => {
  const stored = {
    id: "t1",
    label: "Apply",
    category: "uni",
    start: "2026-12-01",
    end: "2026-12-02",
    fieldTimestamps: { label: `${STAMPED}#@bot` },
    updatedAt: STAMPED,
    updatedBy: "@bot"
  };

  it.each([
    ["status written out as not-started", { status: "not-started" }],
    ["progress written out as 0", { progress: 0 }]
  ])("writes a row whose only change is %s, under the room's stamps, so its fingerprint is the one sent", async (_name, extra) => {
    const remote = room(stored);
    const { fieldTimestamps: _f, updatedAt: _u, updatedBy: _b, ...content } = stored;
    const sent = { ...content, ...extra };
    const written = recordApiChanges(remote, room(sent), NOW, "@engine");
    expect(written.tasks[0]).toEqual({ ...sent, fieldTimestamps: stored.fieldTimestamps, updatedAt: STAMPED, updatedBy: "@bot" });
    expect((await planManifest(written)).rows).toEqual((await planManifest(room(sent))).rows);
  });

  it("writes a row whose only change is a default left out, under the room's stamps", async () => {
    const remote = room({ ...stored, progress: 0 });
    const { fieldTimestamps: _f, updatedAt: _u, updatedBy: _b, ...content } = stored;
    const written = recordApiChanges(remote, room(content), NOW, "@engine");
    expect(written.tasks[0]).toEqual({ ...content, fieldTimestamps: stored.fieldTimestamps, updatedAt: STAMPED, updatedBy: "@bot" });
    expect((await planManifest(written)).rows).toEqual((await planManifest(room(content))).rows);
  });

  it("keeps the room's record for a row sent back with the same content, whatever its stamps or key order", () => {
    const remote = room(stored);
    const { fieldTimestamps: _f, updatedAt: _u, updatedBy: _b, ...content } = stored;
    const reordered = Object.fromEntries(Object.entries(content).reverse());
    const written = recordApiChanges(remote, room({ ...reordered, updatedAt: NOW }), NOW, "@engine");
    expect(written.tasks[0]).toBe(remote.tasks[0]);
  });

  it("stamps a real change and keeps the notes list as sent when no note changed", () => {
    const notes = [{ id: "n1", text: "Kept", updatedAt: STAMPED }];
    const remote = room(stored, notes);
    const next = { ...remote, tasks: [{ ...stored, label: "Apply now" }] } as JanttData;
    const written = recordApiChanges(remote, next, NOW, "@engine");
    expect(written.tasks[0].fieldTimestamps?.label).toBe(`${NOW}#@engine`);
    expect(written.notes).toBe(remote.notes);
  });
});
