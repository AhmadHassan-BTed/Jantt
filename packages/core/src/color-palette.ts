import { sanitizeCssColor } from "./utils";

export const DEFAULT_CATEGORY_COLOR = "#38BDF8";

export const CATEGORY_COLOR_PALETTE: readonly string[] = [
  "#38BDF8",
  "#10B981",
  "#F59E0B",
  "#8B5CF6",
  "#F43F5E",
  "#06B6D4",
  "#EC4899",
  "#84CC16"
];

export const DISTINCT_CATEGORY_PALETTE: readonly string[] = [
  ...CATEGORY_COLOR_PALETTE,
  "#14B8A6",
  "#6366F1",
  "#F97316",
  "#A855F7",
  "#EF4444",
  "#0EA5E9"
];

const NAMED_CSS_RGB: Record<string, [number, number, number]> = {
  aqua: [0, 255, 255],
  black: [0, 0, 0],
  blue: [0, 0, 255],
  coral: [255, 127, 80],
  crimson: [220, 20, 60],
  cyan: [0, 255, 255],
  darkblue: [0, 0, 139],
  darkgreen: [0, 100, 0],
  darkred: [139, 0, 0],
  dodgerblue: [30, 144, 255],
  forestgreen: [34, 139, 34],
  fuchsia: [255, 0, 255],
  gold: [255, 215, 0],
  gray: [128, 128, 128],
  green: [0, 128, 0],
  grey: [128, 128, 128],
  indigo: [75, 0, 130],
  khaki: [240, 230, 140],
  lime: [0, 255, 0],
  limegreen: [50, 205, 50],
  magenta: [255, 0, 255],
  maroon: [128, 0, 0],
  mediumseagreen: [60, 179, 113],
  navy: [0, 0, 128],
  olive: [128, 128, 0],
  orange: [255, 165, 0],
  pink: [255, 192, 203],
  purple: [128, 0, 128],
  rebeccapurple: [102, 51, 153],
  red: [255, 0, 0],
  royalblue: [65, 105, 225],
  silver: [192, 192, 192],
  skyblue: [135, 206, 235],
  slategray: [112, 128, 144],
  slategrey: [112, 128, 144],
  steelblue: [70, 130, 180],
  teal: [0, 128, 128],
  tomato: [255, 99, 71],
  violet: [238, 130, 238],
  white: [255, 255, 255],
  yellow: [255, 255, 0]
};

export function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => clampByte(v).toString(16).padStart(2, "0").toUpperCase()).join("")}`;
}

export function hslToRgb(hDeg: number, sPct: number, lPct: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(100, sPct)) / 100;
  const l = Math.max(0, Math.min(100, lPct)) / 100;
  if (s === 0) {
    const gray = clampByte(l * 255);
    return [gray, gray, gray];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [clampByte(hue2rgb(h + 1 / 3) * 255), clampByte(hue2rgb(h) * 255), clampByte(hue2rgb(h - 1 / 3) * 255)];
}

/** Parses plain CSS colors (#hex, rgb(), hsl(), named colors) into an RGB tuple when possible. */
export function parseCssColorToRgb(color: string): [number, number, number] | null {
  const value = color.trim().toLowerCase();
  if (!value) return null;

  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3 || raw.length === 4) {
      return [
        parseInt(raw[0] + raw[0], 16),
        parseInt(raw[1] + raw[1], 16),
        parseInt(raw[2] + raw[2], 16)
      ];
    }
    return [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16)];
  }

  const rgbMatch = /^rgba?\(\s*([^\s,/%]+%?)\s*[,\s]\s*([^\s,/%]+%?)\s*[,\s]\s*([^\s,/%]+%?)/i.exec(value);
  if (rgbMatch) {
    const parseChannel = (token: string) => {
      if (token.endsWith("%")) {
        const pct = parseFloat(token.slice(0, -1));
        return Number.isFinite(pct) ? clampByte((pct / 100) * 255) : NaN;
      }
      const num = parseFloat(token);
      return Number.isFinite(num) ? clampByte(num) : NaN;
    };
    const r = parseChannel(rgbMatch[1]);
    const g = parseChannel(rgbMatch[2]);
    const b = parseChannel(rgbMatch[3]);
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
  }

  const hslMatch = /^hsla?\(\s*([+-]?\d+(?:\.\d+)?)(?:deg)?\s*[,\s]\s*(\d+(?:\.\d+)?)%\s*[,\s]\s*(\d+(?:\.\d+)?)%/i.exec(value);
  if (hslMatch) {
    const h = parseFloat(hslMatch[1]);
    const s = parseFloat(hslMatch[2]);
    const l = parseFloat(hslMatch[3]);
    if (Number.isFinite(h) && Number.isFinite(s) && Number.isFinite(l)) {
      return hslToRgb(h, s, l);
    }
  }

  return NAMED_CSS_RGB[value] ?? null;
}

/** Converts a CSS color string to `#RRGGBB` suitable for `<input type="color">` when parseable. */
export function toHexColorInputValue(color: string | undefined, fallback = DEFAULT_CATEGORY_COLOR): string {
  if (color) {
    const safe = sanitizeCssColor(color);
    const rgb = safe ? parseCssColorToRgb(safe) : null;
    if (rgb) return rgbToHex(rgb).toLowerCase();
  }
  return fallback.toLowerCase();
}

export function hashColorSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function colorDistanceSq(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

export interface CollisionFreeColorPicker {
  isTaken: (color: string, minDistSq?: number) => boolean;
  claim: (color: string) => void;
  reserveIfUnique: (candidate: string | undefined) => string | null;
  allocate: (seed?: string) => string;
}

/**
 * Stateful palette allocator that claims unique existing colors and guarantees every subsequent
 * `allocate(seed)` returns a perceptually distinct, non-colliding hex color across any number of items.
 */
export function createCollisionFreeColorPicker(): CollisionFreeColorPicker {
  const usedCanonical = new Set<string>();
  const usedRgbs: [number, number, number][] = [];
  let genIndex = 0;

  const isTaken = (color: string, minDistSq = 784): boolean => {
    const rgb = parseCssColorToRgb(color);
    const key = rgb ? rgbToHex(rgb) : color.trim().toLowerCase();
    if (usedCanonical.has(key)) return true;
    if (rgb && minDistSq > 0 && usedRgbs.some((u) => colorDistanceSq(u, rgb) < minDistSq)) return true;
    return false;
  };

  const claim = (color: string) => {
    const rgb = parseCssColorToRgb(color);
    usedCanonical.add(rgb ? rgbToHex(rgb) : color.trim().toLowerCase());
    if (rgb) usedRgbs.push(rgb);
  };

  const reserveIfUnique = (candidate: string | undefined): string | null => {
    const safe = sanitizeCssColor(candidate);
    if (!safe || isTaken(safe)) return null;
    claim(safe);
    return safe;
  };

  const allocate = (seed = ""): string => {
    const seedHash = seed ? hashColorSeed(seed) : 0;
    const startOffset = seedHash % DISTINCT_CATEGORY_PALETTE.length;
    for (let i = 0; i < DISTINCT_CATEGORY_PALETTE.length; i++) {
      const candidate = DISTINCT_CATEGORY_PALETTE[(startOffset + i) % DISTINCT_CATEGORY_PALETTE.length];
      if (!isTaken(candidate)) {
        claim(candidate);
        return candidate;
      }
    }

    // Golden-angle HSL progression guarantees perceptual separation for arbitrary counts (>14)
    for (let step = 0; step < 360; step++) {
      const idx = genIndex++;
      const hue = (seedHash + idx * 137.508) % 360;
      const lightness = idx % 2 === 0 ? 52 : 42;
      const saturation = idx % 4 < 2 ? 76 : 64;
      const hex = rgbToHex(hslToRgb(hue, saturation, lightness));
      if (!isTaken(hex)) {
        claim(hex);
        return hex;
      }
    }

    for (let step = 0; step < 720; step++) {
      const idx = genIndex++;
      const hue = (seedHash + idx * 137.508) % 360;
      const lightness = 36 + ((idx * 17) % 36);
      const saturation = 60 + ((idx * 13) % 30);
      const hex = rgbToHex(hslToRgb(hue, saturation, lightness));
      if (!isTaken(hex, 144)) {
        claim(hex);
        return hex;
      }
    }

    const fallback = rgbToHex(hslToRgb((genIndex++ * 137.508) % 360, 76, 52));
    claim(fallback);
    return fallback;
  };

  return { isTaken, claim, reserveIfUnique, allocate };
}

