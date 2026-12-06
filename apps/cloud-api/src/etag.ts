/**
 * The ETag the Realtime Database gives a value, computed here without asking it.
 *
 * The database's REST ETag is the node hash of its sync protocol (the hash the SDK sends when it
 * listens again): a leaf hashes "<type>:<value>" (a number as the hex of its IEEE 754 double), an
 * object hashes ":<key>:<child hash>" over its non-empty children in key order (keys that are 32-bit
 * integers first, by value), each as the base64 of a SHA-1. Checked against the emulator (6 of 6
 * shapes, 5 Dec 2026); the production database is not checked, by the rules of this work.
 *
 * It is only ever a guess sent to the database: as If-None-Match a wrong guess costs a full answer
 * (200 with the value) instead of 304, and as If-Match a 412 that carries the real ETag. It never makes
 * a read or a write wrong.
 */

const INTEGER_KEY = /^-?(0*)\d{1,10}$/;
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

function integerKey(key: string): number | null {
  if (!INTEGER_KEY.test(key)) return null;
  const value = Number(key);
  return value >= INT32_MIN && value <= INT32_MAX ? value : null;
}

/** The database's key order (the SDK's nameCompare without its MIN/MAX sentinels). */
function compareKeys(a: string, b: string): number {
  if (a === b) return 0;
  const ai = integerKey(a);
  const bi = integerKey(b);
  if (ai !== null) {
    if (bi !== null) return ai - bi === 0 ? a.length - b.length : ai - bi;
    return -1;
  }
  if (bi !== null) return 1;
  return a < b ? -1 : 1;
}

// ── SHA-1 (synchronous; the Workers runtime here has no node:crypto) ─────────────────────────────

const encoder = new TextEncoder();
const words = new Uint32Array(80);

function sha1Base64(text: string): string {
  const data = encoder.encode(text);
  const bitLength = data.length * 8;
  const padded = new Uint8Array((((data.length + 8) >> 6) + 1) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 80; i++) {
      const x = words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16];
      words[i] = (x << 1) | (x >>> 31);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const t = (((a << 5) | (a >>> 27)) + f + e + k + words[i]) >>> 0;
      e = d;
      d = c;
      c = (b << 30) | (b >>> 2);
      b = a;
      a = t;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  let binary = "";
  for (const h of [h0, h1, h2, h3, h4]) {
    binary += String.fromCharCode((h >>> 24) & 0xff, (h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff);
  }
  return btoa(binary);
}

const doubleView = new DataView(new ArrayBuffer(8));

function doubleHex(value: number): string {
  doubleView.setFloat64(0, value);
  let hex = "";
  for (let i = 0; i < 8; i++) hex += doubleView.getUint8(i).toString(16).padStart(2, "0");
  return hex;
}

/** The node hash of a JSON value ("" for an empty node: null, {} or [] with no non-empty child). */
function nodeHash(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const entries: Array<[string, unknown]> = Array.isArray(value)
      ? value.map((item, index) => [String(index), item] as [string, unknown])
      : Object.entries(value as Record<string, unknown>);
    entries.sort((x, y) => compareKeys(x[0], y[0]));
    let text = "";
    for (const [key, child] of entries) {
      const hash = nodeHash(child);
      if (hash !== "") text += `:${key}:${hash}`;
    }
    return text === "" ? "" : sha1Base64(text);
  }
  if (typeof value === "number") return sha1Base64(`number:${doubleHex(value)}`);
  if (typeof value === "boolean") return sha1Base64(`boolean:${value}`);
  if (typeof value === "string") return sha1Base64(`string:${value}`);
  return "";
}

/**
 * The ETag the database would give `value` once stored (null for an empty value, whose ETag this
 * code never guesses). The value is taken as JSON, as the database stores it.
 */
export function rtdbEtagOf(value: unknown): string | null {
  const hash = nodeHash(value);
  return hash === "" ? null : hash;
}
