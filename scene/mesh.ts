// A mesh is a list of points and a list of faces with any number of corners. The app and the server share this file.
import { add, cross, dot, len, mul, sub, unit, type V3 } from "./math.ts";

export interface Mesh {
  /** x, y, z of every point, one after the other. */
  p: number[];
  /** The points around each face, turning left when seen from outside. */
  f: number[][];
  /** Which of the object's materials each face has. Left out when it is always the first. */
  m?: number[];
  /** Where each corner sits on a picture, as u, v, u, v. A face without this gets it from its direction. */
  uv?: (number[] | null)[];
}
export const MOST_FACES = 600000;
export const pt = (m: Mesh, i: number): V3 => [m.p[i * 3], m.p[i * 3 + 1], m.p[i * 3 + 2]];
export const count = (m: Mesh) => m.p.length / 3;
export const clone = (m: Mesh): Mesh => ({ p: m.p.slice(), f: m.f.map((f) => f.slice()), ...(m.m ? { m: m.m.slice() } : {}), ...(m.uv ? { uv: m.uv.map((u) => u && u.slice()) } : {}) });

/** The direction a face looks in, not yet cut to length 1. Its length is twice the area. */
export function areaNormal(m: Mesh, f: number[]): V3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < f.length; i++) {
    const a = f[i] * 3, b = f[(i + 1) % f.length] * 3, p = m.p;
    x += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]); y += (p[a + 2] - p[b + 2]) * (p[a] + p[b]); z += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
  }
  return [x, y, z];
}
export const normal = (m: Mesh, f: number[]) => unit(areaNormal(m, f));
export function middle(m: Mesh, points: Iterable<number>): V3 { let s: V3 = [0, 0, 0], n = 0; for (const i of points) { s = add(s, pt(m, i)); n++; } return n ? mul(s, 1 / n) : s; }
export function bounds(m: Mesh, at?: (v: V3) => V3): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.p.length; i += 3) { let v: V3 = [m.p[i], m.p[i + 1], m.p[i + 2]]; if (at) v = at(v); for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; } }
  return m.p.length ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] };
}

export const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
export const edgeEnds = (k: string) => k.split("_").map(Number) as [number, number];
/** Every edge with the faces on its sides. */
export function edges(m: Mesh) {
  const out = new Map<string, number[]>();
  m.f.forEach((f, i) => f.forEach((a, k) => { const key = edgeKey(a, f[(k + 1) % f.length]), l = out.get(key); if (l) l.push(i); else out.set(key, [i]); }));
  return out;
}

/** Cuts a face into triangles, given as positions within the face. Works for faces that bend inwards. */
export function triangles(m: Mesh, f: number[]): [number, number, number][] {
  const n = f.length;
  if (n === 3) return [[0, 1, 2]];
  const N = areaNormal(m, f), k = Math.abs(N[0]) > Math.abs(N[1]) ? (Math.abs(N[0]) > Math.abs(N[2]) ? 0 : 2) : Math.abs(N[1]) > Math.abs(N[2]) ? 1 : 2, s = N[k] < 0 ? -1 : 1;
  const [u, v] = [[1, 2], [2, 0], [0, 1]][k], x = f.map((i) => m.p[i * 3 + u] * s), y = f.map((i) => m.p[i * 3 + v]);
  const turn = (a: number, b: number, c: number) => (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
  if (n === 4) {
    const ok = (a: number, b: number, c: number, d: number) => Math.min(turn(a, b, c), turn(a, c, d));
    return ok(0, 1, 2, 3) >= ok(1, 2, 3, 0) - 1e-12 ? [[0, 1, 2], [0, 2, 3]] : [[1, 2, 3], [1, 3, 0]];
  }
  // A face without inward corners needs no search. Most large ones, such as the ends of a cylinder, are like that.
  let round = true;
  for (let i = 0; i < n && round; i++) if (turn(i, (i + 1) % n, (i + 2) % n) < -1e-12) round = false;
  const out: [number, number, number][] = [];
  if (round) { for (let i = 1; i < n - 1; i++) out.push([0, i, i + 1]); return out; }
  const left = f.map((_, i) => i);
  while (left.length > 3) {
    let best = -1;
    for (let i = 0; i < left.length; i++) {
      const a = left[(i + left.length - 1) % left.length], b = left[i], c = left[(i + 1) % left.length];
      if (turn(a, b, c) <= 1e-14) continue;
      if (left.some((q) => q !== a && q !== b && q !== c && !(x[q] === x[a] && y[q] === y[a]) && !(x[q] === x[b] && y[q] === y[b]) && !(x[q] === x[c] && y[q] === y[c]) && turn(a, b, q) >= 0 && turn(b, c, q) >= 0 && turn(c, a, q) >= 0)) continue;
      best = i; break;
    }
    // Nothing fits when a face crosses itself or lies in a line, so any corner is as good as another.
    if (best < 0) best = 1;
    out.push([left[(best + left.length - 1) % left.length], left[best], left[(best + 1) % left.length]]);
    left.splice(best, 1);
  }
  out.push([left[0], left[1], left[2]]);
  return out;
}

/** Drops faces that have collapsed and points that no face uses. Says where each point went. */
export function clean(m: Mesh): { mesh: Mesh; points: number[]; faces: number[] } {
  const f: number[][] = [], s: number[] = [], uv: (number[] | null)[] = [], faces: number[] = [];
  m.f.forEach((face, i) => {
    faces.push(-1);
    const keep = face.map((_, k) => k).filter((k) => face[k] !== face[(k + 1) % face.length]);
    if (new Set(keep.map((k) => face[k])).size < 3) return;
    faces[i] = f.length;
    f.push(keep.map((k) => face[k])); s.push(m.m?.[i] ?? 0);
    const u = m.uv?.[i]; uv.push(u ? keep.flatMap((k) => [u[k * 2], u[k * 2 + 1]]) : null);
  });
  const points = new Array(count(m)).fill(-1), p: number[] = [];
  for (const face of f) for (let k = 0; k < face.length; k++) { const i = face[k]; if (points[i] < 0) { points[i] = p.length / 3; p.push(m.p[i * 3], m.p[i * 3 + 1], m.p[i * 3 + 2]); } face[k] = points[i]; }
  return { mesh: { p, f, ...(s.some(Boolean) ? { m: s } : {}), ...(uv.some(Boolean) ? { uv } : {}) }, points, faces };
}
/** Joins points that lie closer together than a distance. */
export function weld(m: Mesh, near = 1e-5): Mesh {
  const cell = Math.max(near, 1e-9), seen = new Map<string, number[]>(), to: number[] = [], n = count(m);
  for (let i = 0; i < n; i++) {
    const v = pt(m, i), c = v.map((x) => Math.floor(x / cell));
    let hit = -1;
    for (let a = -1; a < 2 && hit < 0; a++) for (let b = -1; b < 2 && hit < 0; b++) for (let d = -1; d < 2 && hit < 0; d++) for (const j of seen.get(`${c[0] + a},${c[1] + b},${c[2] + d}`) || []) if (len(sub(v, pt(m, j))) <= near) { hit = j; break; }
    to.push(hit < 0 ? i : hit);
    if (hit < 0) { const k = c.join(","), l = seen.get(k); if (l) l.push(i); else seen.set(k, [i]); }
  }
  return clean({ ...m, f: m.f.map((f) => f.map((i) => to[i])) }).mesh;
}
/** Six times the space inside. Below zero means that the faces look inwards. */
export const inside = (m: Mesh) => m.f.reduce((s, f) => { for (let i = 1; i < f.length - 1; i++) s += dot(pt(m, f[0]), cross(pt(m, f[i]), pt(m, f[i + 1]))); return s; }, 0);
export const isClosed = (m: Mesh) => { for (const l of edges(m).values()) if (l.length !== 2) return false; return m.f.length > 0; };

/** The faces around one that lie in the same plane and touch it. Picking them together makes triangles feel like one side. */
export function flatArea(m: Mesh, face: number, by = edges(m), angle = 1): number[] {
  const n = normal(m, m.f[face]), most = Math.cos(angle * Math.PI / 180), seen = new Set([face]), todo = [face];
  while (todo.length) { const f = m.f[todo.pop()!]; f.forEach((a, k) => { for (const g of by.get(edgeKey(a, f[(k + 1) % f.length])) || []) if (!seen.has(g) && dot(n, normal(m, m.f[g])) > most) { seen.add(g); todo.push(g); } }); }
  return [...seen];
}
/** Everything that hangs together with the given faces. */
export function linked(m: Mesh, faces: number[]): number[] {
  const by: number[][] = Array.from({ length: count(m) }, () => []);
  m.f.forEach((f, i) => f.forEach((a) => by[a].push(i)));
  const seen = new Set(faces), todo = [...faces];
  while (todo.length) for (const a of m.f[todo.pop()!]) for (const g of by[a]) if (!seen.has(g)) { seen.add(g); todo.push(g); }
  return [...seen];
}

export type Side = "top" | "bottom" | "front" | "back" | "left" | "right" | "all";
export const sides: Record<Exclude<Side, "all">, V3> = { top: [0, 0, 1], bottom: [0, 0, -1], front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0] };
/** The outermost faces that look one way, for people and models who name a side instead of picking faces. */
export function facesOn(m: Mesh, side: Side): number[] {
  if (side === "all") return m.f.map((_, i) => i);
  const d = sides[side], hits = m.f.flatMap((f, i) => (dot(normal(m, f), d) > 0.7 ? [{ i, far: dot(middle(m, f), d) }] : []));
  if (!hits.length) return [];
  const far = Math.max(...hits.map((h) => h.far)), b = bounds(m), near = Math.max(1e-6, len(sub(b.max, b.min)) * 0.01);
  return hits.filter((h) => h.far > far - near).map((h) => h.i);
}

export interface Drawn { position: Float32Array; normal: Float32Array; uv: Float32Array; /** Which face each triangle came from. */ face: Uint32Array; groups: { start: number; count: number; slot: number }[] }
/** Turns a mesh into triangles for drawing and for files. Edges flatter than smooth degrees look round. scale is the object's size, so that pictures keep theirs. */
export function draw(m: Mesh, smooth = 30, fit = false, scale: V3 = [1, 1, 1]): Drawn {
  const area = m.f.map((f) => areaNormal(m, f)), dirs = area.map(unit), limit = Math.cos(Math.min(180, smooth) * Math.PI / 180) - 1e-6;
  const tris = m.f.map((f) => triangles(m, f)), total = tris.reduce((n, t) => n + t.length, 0);
  const at: number[][] = Array.from({ length: count(m) }, () => []);
  if (smooth > 0) m.f.forEach((f, i) => f.forEach((a) => at[a].push(i)));
  const order = m.f.map((_, i) => i);
  if (m.m) order.sort((a, b) => m.m![a] - m.m![b]);
  const out: Drawn = { position: new Float32Array(total * 9), normal: new Float32Array(total * 9), uv: new Float32Array(total * 6), face: new Uint32Array(total), groups: [] };
  let t = 0;
  for (const i of order) {
    const f = m.f[i], d = dirs[i], slot = m.m?.[i] ?? 0, own = fit ? m.uv?.[i] : null, last = out.groups.at(-1);
    if (last?.slot === slot) last.count += tris[i].length * 3; else out.groups.push({ start: t * 3, count: tris[i].length * 3, slot });
    const look = f.map((a) => { if (smooth <= 0 || at[a].length < 2) return d; let s: V3 = [0, 0, 0]; for (const g of at[a]) if (g === i || dot(dirs[g], d) >= limit) s = add(s, area[g]); const u = unit(s); return len(u) ? u : d; });
    const k = Math.abs(d[2]) > 0.7 ? 2 : Math.abs(d[0]) > Math.abs(d[1]) ? 0 : 1;
    const place = (c: number) => { if (own) return [own[c * 2], own[c * 2 + 1]]; const a = f[c] * 3, x = m.p[a] * scale[0], y = m.p[a + 1] * scale[1], z = m.p[a + 2] * scale[2]; return k === 2 ? [d[2] > 0 ? x : -x, y] : k === 0 ? [d[0] > 0 ? y : -y, z] : [d[1] > 0 ? -x : x, z]; };
    for (const tri of tris[i]) {
      tri.forEach((c, j) => { const o = t * 9 + j * 3, a = f[c] * 3, u = place(c); for (let q = 0; q < 3; q++) { out.position[o + q] = m.p[a + q]; out.normal[o + q] = look[c][q]; } out.uv[t * 6 + j * 2] = u[0]; out.uv[t * 6 + j * 2 + 1] = u[1]; });
      out.face[t++] = i;
    }
  }
  return out;
}

/** Refuses anything that isn't a sound mesh, because it can come from a file or a model. */
export function checkMesh(x: any): Mesh {
  if (!x || !Array.isArray(x.p) || !Array.isArray(x.f) || x.p.length % 3 || !x.f.length) throw new Error("There is no shape in it.");
  if (x.f.length > MOST_FACES || x.p.length > MOST_FACES * 6) throw new Error(`That shape has more than ${MOST_FACES.toLocaleString("en")} faces, which is too many to edit.`);
  const n = x.p.length / 3;
  if (!x.p.every((v: any) => Number.isFinite(v) && Math.abs(v) < 1e7)) throw new Error("Some points of the shape aren't numbers.");
  if (!x.f.every((f: any) => Array.isArray(f) && f.length > 2 && f.every((i: any) => Number.isInteger(i) && i >= 0 && i < n))) throw new Error("Some faces of the shape point to nothing.");
  const uv = Array.isArray(x.uv) && x.uv.length === x.f.length ? x.uv.map((u: any, i: number) => (Array.isArray(u) && u.length === x.f[i].length * 2 && u.every(Number.isFinite) ? u : null)) : null;
  return clean({ p: x.p, f: x.f, ...(Array.isArray(x.m) && x.m.length === x.f.length ? { m: x.m.map((s: any) => Math.max(0, Math.min(63, s | 0))) } : {}), ...(uv ? { uv } : {}) }).mesh;
}
