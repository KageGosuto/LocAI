// Small vector and matrix helpers for the 3D page. z points up, turns are degrees around x, then y, then z.
export type V3 = [number, number, number];
export type M4 = number[]; // 16 numbers, column by column

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, n: number): V3 => [a[0] * n, a[1] * n, a[2] * n];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: V3): V3 => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
export const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const rad = Math.PI / 180;
export function compose(at: V3, turn: V3, scale: V3): M4 {
  const [a, b, c] = turn.map((t) => Math.cos(t * rad)), [d, e, f] = turn.map((t) => Math.sin(t * rad));
  // Around x first, then y, then z.
  const r = [c * b, f * b, -e, c * e * d - f * a, f * e * d + c * a, b * d, c * e * a + f * d, f * e * a - c * d, b * a];
  return [r[0] * scale[0], r[1] * scale[0], r[2] * scale[0], 0, r[3] * scale[1], r[4] * scale[1], r[5] * scale[1], 0, r[6] * scale[2], r[7] * scale[2], r[8] * scale[2], 0, at[0], at[1], at[2], 1];
}
export const same: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function times(a: M4, b: M4): M4 {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
export const put = (m: M4, v: V3): V3 => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]];
export const det = (m: M4) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
export function inverse(m: M4): M4 {
  const d = det(m) || 1e-30, [a, b, c, , e, f, g, , i, j, k, , x, y, z] = m;
  const r = [(f * k - g * j) / d, (c * j - b * k) / d, (b * g - c * f) / d, (g * i - e * k) / d, (a * k - c * i) / d, (c * e - a * g) / d, (e * j - f * i) / d, (b * i - a * j) / d, (a * f - b * e) / d];
  return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, -(r[0] * x + r[3] * y + r[6] * z), -(r[1] * x + r[4] * y + r[7] * z), -(r[2] * x + r[5] * y + r[8] * z), 1];
}
const tidy = (n: number) => { const r = Math.round(n * 1e5) / 1e5; return r === 0 ? 0 : r; };
export const neat = (v: V3): V3 => [tidy(v[0]), tidy(v[1]), tidy(v[2])];
/** Takes a matrix apart again. A slanted one comes back as close as place, turn and size allow. */
export function decompose(m: M4): { at: V3; turn: V3; scale: V3 } {
  const x: V3 = [m[0], m[1], m[2]], y: V3 = [m[4], m[5], m[6]], z: V3 = [m[8], m[9], m[10]], s: V3 = [len(x), len(y), len(z)];
  if (det(m) < 0) s[0] = -s[0];
  const a = mul(x, 1 / (s[0] || 1)), b = mul(y, 1 / (s[1] || 1)), c = mul(z, 1 / (s[2] || 1));
  const up = Math.asin(Math.max(-1, Math.min(1, -a[2])));
  const t: V3 = Math.abs(a[2]) < 0.999999 ? [Math.atan2(b[2], c[2]), up, Math.atan2(a[1], a[0])] : [Math.atan2(-c[1], b[1]), up, 0];
  return { at: neat([m[12], m[13], m[14]]), turn: neat(mul(t, 1 / rad)), scale: neat(s) };
}
export type Q4 = [number, number, number, number]; // x, y, z, w
export function toQuat(turn: V3): Q4 {
  const [a, b, c] = turn.map((t) => Math.cos(t * rad / 2)), [d, e, f] = turn.map((t) => Math.sin(t * rad / 2));
  return [d * b * c - a * e * f, a * e * c + d * b * f, a * b * f - d * e * c, a * b * c + d * e * f];
}
export function fromQuat([x, y, z, w]: Q4): V3 {
  return decompose([1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1]).turn;
}
