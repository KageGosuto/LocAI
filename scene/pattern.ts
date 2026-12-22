// Patterns that LocAI draws itself. Each one meets its own edges, so it can repeat over any surface.
import type { PatternKind } from "./doc.ts";

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const chance = (x: number, y: number, s = 0) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Soft random hills that repeat after n steps. */
function hills(x: number, y: number, nx: number, ny: number, s: number) {
  const a = Math.floor(x * nx), b = Math.floor(y * ny), u = x * nx - a, v = y * ny - b, e = (t: number) => t * t * (3 - 2 * t), at = (i: number, j: number) => chance(((i % nx) + nx) % nx, ((j % ny) + ny) % ny, s);
  const p = at(a, b) + (at(a + 1, b) - at(a, b)) * e(u), q = at(a, b + 1) + (at(a + 1, b + 1) - at(a, b + 1)) * e(u); return p + (q - p) * e(v);
}
const rough = (x: number, y: number, n: number, s: number) => (hills(x, y, n, n, s) * 4 + hills(x, y, n * 2, n * 2, s + 1) * 2 + hills(x, y, n * 4, n * 4, s + 2)) / 7;
export const PATTERN_SIZE = 256;
/** Red, green, blue and full strength for each dot, from the top row down. */
export function drawPattern(kind: PatternKind, color: string, other: string): Uint8Array {
  const n = PATTERN_SIZE, out = new Uint8Array(n * n * 4), A = rgb(color), B = rgb(other);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i / n, y = j / n; let t = 0, light = 1;
    const wall = (rows: number, across: number, gap: number, shift: number) => { const r = Math.floor(y * rows), xs = (x + (r % 2) * shift) * across, c = Math.floor(xs) % across, u = xs % 1, v = (y * rows) % 1, w = gap / across * rows; t = u < w || v < gap ? 1 : 0; if (!t) light = 0.86 + chance(c, r, 7) * 0.24; return [c, r]; };
    if (kind === "checks") t = (Math.floor(x * 2) + Math.floor(y * 2)) % 2;
    else if (kind === "stripes") t = Math.floor(x * 4) % 2;
    else if (kind === "dots") t = Math.hypot(((x * 2) % 1) - 0.5, ((y * 2) % 1) - 0.5) < 0.24 ? 1 : 0;
    else if (kind === "bricks") { wall(8, 4, 0.1, 0.125); light *= 0.92 + rough(x, y, 16, 3) * 0.16; }
    else if (kind === "tiles") { wall(4, 4, 0.05, 0); light = 0.5 + light / 2; }
    else if (kind === "planks") { const [c, r] = wall(4, 1, 0.035, 0.37); if (!t) t = 0.55 * Math.pow(Math.abs(Math.sin((hills(x, y, 3, 24, 11 + r + c) * 3 + y * 8) * Math.PI)), 6); }
    else if (kind === "wood") t = 0.15 + 0.7 * Math.pow(Math.abs(Math.sin((hills(x, y, 2, 6, 5) * 2.2 + y * 6) * Math.PI)), 3) + (hills(x, y, 4, 128, 9) - 0.5) * 0.25;
    else if (kind === "stone") { t = rough(x, y, 5, 21); t = Math.max(0, Math.min(1, (t - 0.3) * 1.9)); light = 0.95 + chance(i, j) * 0.1; }
    else { t = rough(x, y, 9, 31) * 0.6 + chance(i, j >> 1, 5) * 0.4; light = 0.88 + chance(i, j >> 2, 6) * 0.24; }
    t = Math.max(0, Math.min(1, t));
    for (let k = 0; k < 3; k++) out[(j * n + i) * 4 + k] = Math.max(0, Math.min(255, (A[k] + (B[k] - A[k]) * t) * light));
    out[(j * n + i) * 4 + 3] = 255;
  }
  return out;
}
