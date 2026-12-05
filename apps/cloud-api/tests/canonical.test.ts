import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalPlanHash, canonicalPlanText, planManifest } from "../src/canonical";

// The same vectors run in Coldimail (tests/modules/integrations/boards/canonical_vectors.json): the two
// implementations must give the same text and hash, or a writer would see every save as a mismatch.
const vectors = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "fixtures/board-canonical-vectors.json"), "utf8")
) as { name: string; plan: unknown; text: string; hash: string; manifest: unknown }[];

describe("canonical plan hash (shared golden vectors)", () => {
  it("has vectors", () => expect(vectors.length).toBeGreaterThan(10));
  for (const vector of vectors) {
    it(vector.name, async () => {
      expect(canonicalPlanText(vector.plan)).toBe(vector.text);
      expect(await canonicalPlanHash(vector.plan)).toBe(vector.hash);
      expect(await planManifest(Array.isArray(vector.plan) ? {} : vector.plan)).toEqual(vector.manifest);
    });
  }
});
