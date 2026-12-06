import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { rtdbEtagOf } from "../src/etag";

/** ETags the Realtime Database emulator (firebase-tools 15.37.0) answered for these values, 5 Dec 2026. */
const EMULATOR_ETAGS: Array<[string, unknown, string]> = [
  [
    "a plan-like object",
    { tasks: [{ id: "x", label: "A é ✓", progress: 0.5, n: 3, done: false }], meta: { title: "T", b: true, "10": 1, "9": 2, "a-b": "z" } },
    "qBh5oB6vTibos3SMJDf3hSdatJo="
  ],
  ["a number", 42, "bQ5XV5L9riGZgerGMb/8Z87RxeI="],
  ["a string", "hello", "z6sRbrNLwbHX5fdjpvsTtWgXUFc="],
  ["a boolean", true, "E5z61QM0lN/U2WsOnusszCTkR8M="],
  ["an array with empty members", [1, 2, 3, { a: [], b: {}, c: null, d: "" }], "lsLFQl/Iznxfm/ZdQCY8oSZqXsg="],
  ["large and negative numbers", { n: 1e21, neg: -0.0001, int: -2147483649 }, "A6eIUaT+lrTz7qYdSckIkd1H+bI="],
  [
    "keys in the database's order",
    { "007": "a", "7": "b", "-1": "c", a: "d", B: "e", "2147483648": "f", "ä": "g", "10": 1.25, "9": -3 },
    "E9NKR4RkL+UeOCTaFYiDi/KHXuE="
  ],
  [
    "a list of twelve rows",
    Array.from({ length: 12 }, (_, i) => ({ id: `cm-${i}`, progress: i / 7, done: i % 2 === 0 })),
    "k/+nD646aLH8YKEKwZ2YyiFpaiM="
  ]
];

describe("the database's ETag, computed", () => {
  it.each(EMULATOR_ETAGS)("equals the emulator's for %s", (_name, value, etag) => {
    expect(rtdbEtagOf(value)).toBe(etag);
  });

  it("is null for an empty value (the database answers null_etag, never guessed)", () => {
    expect(rtdbEtagOf(null)).toBeNull();
    expect(rtdbEtagOf({})).toBeNull();
    expect(rtdbEtagOf({ a: null, b: [] })).toBeNull();
  });

  it("hashes with a SHA-1 equal to node's at every block boundary and in any alphabet", () => {
    const expected = (text: string) => createHash("sha1").update(`string:${text}`, "utf8").digest("base64");
    for (const length of [0, 1, 47, 48, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 70_000]) {
      const text = "ab✓€😀".repeat(length).slice(0, length);
      expect(rtdbEtagOf(text)).toBe(expected(text));
    }
  });
});
