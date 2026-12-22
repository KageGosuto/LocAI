// Everything that can be done to the points, edges and faces of a mesh. Each job returns a new mesh and what to pick afterwards.
import { add, cross, dot, len, lerp, mul, put, sub, unit, type M4, type V3 } from "./math.ts";
import { areaNormal, bounds, clean, clone, count, edgeEnds, edgeKey, edges, inside, linked, middle, MOST_FACES, normal, pt, weld, type Mesh } from "./mesh.ts";

export type Mode = "points" | "edges" | "faces";
export interface Made { mesh: Mesh; mode: Mode; pick: (number | string)[] }
const set = (m: Mesh, i: number, v: V3) => { m.p[i * 3] = v[0]; m.p[i * 3 + 1] = v[1]; m.p[i * 3 + 2] = v[2]; };
const push = (m: Mesh, v: V3) => m.p.push(v[0], v[1], v[2]) / 3 - 1;
const face = (m: Mesh, f: number[], slot = 0, uv: number[] | null = null) => { const i = m.f.push(f) - 1; if (m.m || slot) { m.m ??= new Array(i).fill(0); m.m[i] = slot; } if (m.uv) m.uv[i] = uv; return i; };
/** Tidies up and carries the picked parts over to their new numbers. */
function done(m: Mesh, mode: Mode, pick: (number | string)[]): Made {
  const c = clean(m), to = mode === "faces" ? pick.map((i) => c.faces[i as number]).filter((i) => i >= 0) : mode === "points" ? pick.map((i) => c.points[i as number]).filter((i) => i >= 0) : pick.flatMap((k) => { const [a, b] = edgeEnds(k as string); return c.points[a] >= 0 && c.points[b] >= 0 ? [edgeKey(c.points[a], c.points[b])] : []; });
  return { mesh: c.mesh, mode, pick: [...new Set<number | string>(to)] };
}
/** The points that belong to whatever is picked. */
export function pointsOf(m: Mesh, mode: Mode, pick: (number | string)[]): number[] {
  return [...new Set(mode === "points" ? (pick as number[]) : mode === "edges" ? pick.flatMap((k) => edgeEnds(k as string)) : pick.flatMap((i) => m.f[i as number] || []))];
}
export function movePoints(m: Mesh, points: number[], by: M4): Mesh { const o = { ...m, p: m.p.slice() }; for (const i of points) set(o, i, put(by, pt(m, i))); return o; }

/** Splits picked faces into groups that touch along an edge. */
function groups(m: Mesh, faces: number[]) {
  const by = edges(m), left = new Set(faces), out: number[][] = [];
  for (const first of faces) {
    if (!left.delete(first)) continue;
    const g = [first];
    for (let i = 0; i < g.length; i++) { const f = m.f[g[i]]; f.forEach((a, k) => { for (const n of by.get(edgeKey(a, f[(k + 1) % f.length]))!) if (left.delete(n)) g.push(n); }); }
    out.push(g);
  }
  return out;
}
/** Lifts a group of faces off and closes the gap with a strip of new faces. where says how far each point of the group goes. */
function lift(o: Mesh, group: number[], open: Set<string>, where: (rim: Map<number, { into?: [number, number, V3]; out?: [number, number, V3] }>) => (i: number) => V3) {
  const has = new Set(group), sides = new Map<string, number>(), rim = new Map<number, { into?: [number, number, V3]; out?: [number, number, V3] }>(), strip: [number, number, number][] = [];
  for (const i of has) o.f[i].forEach((a, k) => sides.set(`${a}>${o.f[i][(k + 1) % o.f[i].length]}`, i));
  for (const i of has) { const f = o.f[i], n = normal(o, f); f.forEach((a, k) => { const b = f[(k + 1) % f.length]; if (sides.has(`${b}>${a}`)) return; strip.push([a, b, i]); rim.set(a, { ...rim.get(a), out: [a, b, n] }); rim.set(b, { ...rim.get(b), into: [a, b, n] }); }); }
  const whole = strip.length > 0 && strip.every(([a, b]) => open.has(edgeKey(a, b))), before = whole ? group.map((i) => [...o.f[i]]) : [];
  const at = where(rim), to = new Map<number, number>(), moved = new Map<number, V3>();
  for (const i of has) for (const a of o.f[i]) if (!moved.has(a)) moved.set(a, at(a));
  const others = new Set<number>(); if (whole) before.forEach((f) => f.forEach((a) => others.add(a))); else o.f.forEach((f, i) => { if (!has.has(i)) f.forEach((a) => others.add(a)); });
  for (const [a, v] of moved) if (rim.has(a) || others.has(a)) to.set(a, push(o, v)); else set(o, a, v);
  for (const i of has) o.f[i] = o.f[i].map((a) => to.get(a) ?? a);
  for (const [a, b, i] of strip) face(o, [a, b, to.get(b)!, to.get(a)!], o.m?.[i]);
  // A loose sheet gets an underside, so that it becomes a solid.
  before.forEach((f, k) => face(o, f.reverse(), o.m?.[group[k]]));
}
const openEdges = (m: Mesh) => new Set([...edges(m)].filter(([, l]) => l.length === 1).map(([k]) => k));
/** Pulls faces out, or pushes them in with a number below zero. With each, every face goes its own way. */
export function extrude(m: Mesh, faces: number[], by: number, each = false): Made {
  const o = clone(m), open = openEdges(m);
  for (const g of each ? faces.map((f) => [f]) : groups(m, faces)) lift(o, g, open, () => {
    const sum = new Map<number, V3[]>();
    for (const i of g) { const n = normal(o, o.f[i]); for (const a of o.f[i]) { const l = sum.get(a); if (l) l.push(n); else sum.set(a, [n]); } }
    return (a) => { const l = sum.get(a)!, n = unit(l.reduce(add, [0, 0, 0] as V3)), c = l.reduce((s, x) => s + dot(x, n), 0) / l.length; return add(pt(o, a), mul(n, by / Math.max(0.35, c || 1))); };
  });
  return done(o, "faces", faces);
}
/** Makes a smaller copy of the faces inside themselves. */
export function inset(m: Mesh, faces: number[], by: number, each = false): Made {
  const o = clone(m), none = new Set<string>();
  for (const g of each ? faces.map((f) => [f]) : groups(m, faces)) lift(o, g, none, (rim) => (a) => {
    const r = rim.get(a), v = pt(o, a); if (!r) return v;
    const way = ([x, y, n]: [number, number, V3]) => unit(cross(n, sub(pt(o, y), pt(o, x)))), p = r.into && way(r.into), q = r.out && way(r.out);
    if (!p || !q) return add(v, mul(p || q!, by));
    return add(v, mul(add(p, q), by / Math.max(0.2, 1 + dot(p, q))));
  });
  return done(o, "faces", faces);
}

/** Cuts edges off at a slant, or rounds them with more steps. */
export function bevel(m: Mesh, keys: string[], width: number, steps = 1): Made {
  const by = edges(m), hit = new Set(keys.filter((k) => by.get(k)?.length === 2));
  if (!hit.size) throw new Error("Pick edges that have a face on both sides.");
  const o: Mesh = { p: m.p.slice(), f: [], ...(m.m ? { m: [] } : {}), ...(m.uv ? { uv: [] } : {}) }, from = Array.from({ length: count(m) }, (_, i) => i), slid = new Map<string, number>();
  const fresh = (v: V3, origin: number) => { from.push(origin); return push(o, v); };
  const touched = new Set([...hit].flatMap(edgeEnds));
  // First the new points on edges that stay sharp. Faces on both sides share them.
  m.f.forEach((f) => f.forEach((v, k) => {
    const prev = f[(k + f.length - 1) % f.length], next = f[(k + 1) % f.length], a = hit.has(edgeKey(prev, v)), b = hit.has(edgeKey(v, next));
    if (a === b) return;
    const far = a ? next : prev, cut = a ? prev : next, key = `${edgeKey(v, far)}@${v}`; if (slid.has(key)) return;
    const d = sub(pt(m, far), pt(m, v)), e = unit(sub(pt(m, cut), pt(m, v))), sin = len(cross(unit(d), e)), room = len(d) * (touched.has(far) ? 0.49 : 0.98);
    slid.set(key, fresh(add(pt(m, v), mul(unit(d), Math.min(room, width / Math.max(0.15, sin)))), v));
  }));
  const corner = new Map<string, number>();
  m.f.forEach((f, i) => {
    const n = normal(m, f), out: number[] = [];
    f.forEach((v, k) => {
      const prev = f[(k + f.length - 1) % f.length], next = f[(k + 1) % f.length], a = hit.has(edgeKey(prev, v)), b = hit.has(edgeKey(v, next));
      if (a && b) {
        const p = unit(cross(n, sub(pt(m, v), pt(m, prev)))), q = unit(cross(n, sub(pt(m, next), pt(m, v)))), most = Math.min(len(sub(pt(m, v), pt(m, prev))), len(sub(pt(m, v), pt(m, next)))) * 0.49;
        const id = fresh(add(pt(m, v), mul(add(p, q), Math.min(width, most) / Math.max(0.2, 1 + dot(p, q)))), v); out.push(id); corner.set(`${i}@${v}`, id);
      } else if (a || b) { const id = slid.get(`${edgeKey(v, a ? next : prev)}@${v}`)!; out.push(id); corner.set(`${i}@${v}`, id); }
      else { const x = slid.get(`${edgeKey(prev, v)}@${v}`), y = slid.get(`${edgeKey(v, next)}@${v}`); if (x !== undefined) out.push(x); if (x === undefined || y === undefined) out.push(v); if (y !== undefined) out.push(y); }
    });
    face(o, out, m.m?.[i], out.length === f.length ? m.uv?.[i] ?? null : null);
  });
  const pick: number[] = [];
  steps = Math.max(1, Math.min(16, Math.round(steps)));
  for (const k of hit) {
    const [a, b] = edgeEnds(k), [f, g] = by.get(k)!, turned = m.f[f][(m.f[f].indexOf(a) + 1) % m.f[f].length] !== b, [s, e] = turned ? [b, a] : [a, b];
    const row = (v: number) => { const x = corner.get(`${f}@${v}`)!, y = corner.get(`${g}@${v}`)!, l = [x]; for (let i = 1; i < steps; i++) { const t = i / steps; l.push(fresh(lerp(lerp(pt(o, x), pt(m, v), t), lerp(pt(m, v), pt(o, y), t), t), v)); } return [...l, y]; };
    const p = row(s), q = row(e);
    for (let i = 0; i < steps; i++) pick.push(face(o, [q[i], p[i], p[i + 1], q[i + 1]], m.m?.[f]));
  }
  // What is left open around each corner is closed with one face.
  const ways = new Set<string>(), next = new Map<number, number[]>();
  for (const f of o.f) f.forEach((a, k) => { const b = f[(k + 1) % f.length]; if (a !== b) ways.add(`${a}>${b}`); });
  for (const w of ways) { const [a, b] = w.split(">").map(Number); if (from[a] === from[b] && !ways.has(`${b}>${a}`)) { const l = next.get(b); if (l) l.push(a); else next.set(b, [a]); } }
  for (const start of [...next.keys()]) while (next.get(start)?.length) {
    const loop = [start]; let at = next.get(start)!.pop()!;
    while (at !== start && loop.length < 500) { loop.push(at); const l = next.get(at); if (!l?.length) break; at = l.pop()!; }
    if (at !== start || loop.length < 3) continue;
    const slot = m.m?.[by.get([...hit].find((k) => edgeEnds(k).includes(from[start]))!)![0]];
    if (steps < 2 || loop.length < 5) { pick.push(face(o, loop, slot)); continue; }
    // A rounded corner bulges a little, so it gets a point in its middle.
    const c = middle(o, loop), v = pt(m, from[start]), far = Math.max(...loop.map((i) => len(sub(pt(o, i), c)))), mid = fresh(add(c, mul(unit(sub(v, c)), Math.min(far * 0.28, len(sub(v, c)) * 0.5))), from[start]);
    loop.forEach((a, k) => pick.push(face(o, [a, loop[(k + 1) % loop.length], mid], slot)));
  }
  return done(o, "faces", pick);
}

/** Cuts a ring around the shape, starting across one edge and going on through faces with four corners. */
export function loopCut(m: Mesh, key: string, cuts = 1, at = 0.5): Made {
  const by = edges(m), [a0, b0] = edgeEnds(key); cuts = Math.max(1, Math.min(50, Math.round(cuts)));
  if (!by.has(key)) throw new Error("Pick one edge first.");
  const o = clone(m), made = new Map<string, { from: number; ids: number[] }>(), split = new Map<number, [number, number]>();
  const cut = (a: number, b: number) => { const k = edgeKey(a, b), had = made.get(k); if (had) return; made.set(k, { from: a, ids: Array.from({ length: cuts }, (_, i) => push(o, lerp(pt(m, a), pt(m, b), cuts === 1 ? at : (i + 1) / (cuts + 1)))) }); };
  const ids = (a: number, b: number) => { const e = made.get(edgeKey(a, b))!; return e.from === a ? e.ids : [...e.ids].reverse(); };
  cut(a0, b0);
  for (const first of by.get(key)!) {
    let f = first, a = a0, b = b0;
    while (m.f[f].length === 4 && !split.has(f)) {
      const q = m.f[f]; let k = q.indexOf(a); if (q[(k + 1) % 4] !== b) k = q.indexOf(b);
      split.set(f, [q[k], q[(k + 1) % 4]]);
      // The far edge runs the other way around the face.
      const flip = q[k] !== a, c = q[(k + 2) % 4], d = q[(k + 3) % 4], na = flip ? c : d, nb = flip ? d : c;
      cut(na, nb); a = na; b = nb;
      const on = by.get(edgeKey(a, b))!.find((g) => g !== f); if (on === undefined) break; f = on;
    }
  }
  const pick: string[] = [], mix = (u: number[], i: number, j: number, t: number) => [u[i * 2] + (u[j * 2] - u[i * 2]) * t, u[i * 2 + 1] + (u[j * 2 + 1] - u[i * 2 + 1]) * t];
  for (const [i, [a, b]] of split) {
    const q = m.f[i], k = q.indexOf(a), c = q[(k + 2) % 4], d = q[(k + 3) % 4], x = [a, ...ids(a, b), b], y = [d, ...ids(d, c), c], u = m.uv?.[i], ts = [0, ...ids(a, b).map((_, j) => (cuts === 1 ? (made.get(edgeKey(a, b))!.from === a ? at : 1 - at) : (j + 1) / (cuts + 1))), 1];
    for (let j = 0; j <= cuts; j++) {
      const f = [x[j], x[j + 1], y[j + 1], y[j]], uv = u ? [...mix(u, k, (k + 1) % 4, ts[j]), ...mix(u, k, (k + 1) % 4, ts[j + 1]), ...mix(u, (k + 3) % 4, (k + 2) % 4, ts[j + 1]), ...mix(u, (k + 3) % 4, (k + 2) % 4, ts[j])] : null;
      if (j === 0) { o.f[i] = f; if (o.uv) o.uv[i] = uv; } else face(o, f, m.m?.[i], uv);
      if (j < cuts) pick.push(edgeKey(x[j + 1], y[j + 1]));
    }
  }
  // Faces where the ring ends only get the new points on their edge.
  m.f.forEach((f, i) => { if (split.has(i) || !f.some((a, k) => made.has(edgeKey(a, f[(k + 1) % f.length])))) return; o.f[i] = f.flatMap((a, k) => { const b = f[(k + 1) % f.length]; return made.has(edgeKey(a, b)) ? [a, ...ids(a, b)] : [a]; }); if (o.uv) o.uv[i] = null; });
  return done(o, "edges", pick);
}

/** Cuts every picked face into smaller ones. With smooth, the whole shape becomes rounder on the way. */
export function subdivide(m: Mesh, faces: number[] | null, smooth = false): Made {
  const hit = new Set(faces && faces.length && !smooth ? faces : m.f.map((_, i) => i));
  if ([...hit].reduce((n, i) => n + m.f[i].length, 0) > MOST_FACES) throw new Error("That would make more faces than LocAI can edit.");
  const by = edges(m), o: Mesh = { p: m.p.slice(), f: [], ...(m.m ? { m: [] } : {}), ...(m.uv ? { uv: [] } : {}) }, mids = new Map<number, V3>(), cuts = new Map<string, number>(), pick: number[] = [];
  for (const i of hit) mids.set(i, middle(m, m.f[i]));
  for (const [k, l] of by) if (l.some((i) => hit.has(i))) { const [a, b] = edgeEnds(k), half = lerp(pt(m, a), pt(m, b), 0.5); cuts.set(k, push(o, smooth && l.length === 2 ? mul(add(add(mids.get(l[0])!, mids.get(l[1])!), mul(half, 2)), 0.25) : half)); }
  if (smooth) {
    const near: { faces: V3[]; edges: V3[]; rim: V3[] }[] = Array.from({ length: count(m) }, () => ({ faces: [], edges: [], rim: [] }));
    m.f.forEach((f, i) => f.forEach((a) => near[a].faces.push(mids.get(i)!)));
    for (const [k, l] of by) { const [a, b] = edgeEnds(k), h = lerp(pt(m, a), pt(m, b), 0.5); for (const x of [a, b]) { near[x].edges.push(h); if (l.length !== 2) near[x].rim.push(h); } }
    near.forEach((n, i) => {
      const v = pt(m, i), avg = (l: V3[]) => mul(l.reduce(add, [0, 0, 0] as V3), 1 / l.length), c = n.edges.length;
      if (!c) return;
      if (n.rim.length) { if (n.rim.length === 2) set(o, i, add(mul(v, 0.5), mul(add(n.rim[0], n.rim[1]), 0.25))); return; }
      set(o, i, mul(add(add(avg(n.faces), mul(avg(n.edges), 2)), mul(v, c - 3)), 1 / c));
    });
  }
  m.f.forEach((f, i) => {
    const u = m.uv?.[i], n = f.length;
    if (!hit.has(i)) { const g = f.flatMap((a, k) => { const c = cuts.get(edgeKey(a, f[(k + 1) % n])); return c === undefined ? [a] : [a, c]; }); face(o, g, m.m?.[i], g.length === n ? u ?? null : null); return; }
    const c = push(o, mids.get(i)!), uc = u ? [f.reduce((s, _, k) => s + u[k * 2], 0) / n, f.reduce((s, _, k) => s + u[k * 2 + 1], 0) / n] : null, half = (a: number, b: number) => [(u![a * 2] + u![b * 2]) / 2, (u![a * 2 + 1] + u![b * 2 + 1]) / 2];
    f.forEach((a, k) => { const nx = (k + 1) % n, pv = (k + n - 1) % n; pick.push(face(o, [a, cuts.get(edgeKey(a, f[nx]))!, c, cuts.get(edgeKey(f[pv], a))!], m.m?.[i], u && uc ? [u[k * 2], u[k * 2 + 1], ...half(k, nx), ...uc, ...half(pv, k)] : null)); });
  });
  return done(o, "faces", pick);
}

export function remove(m: Mesh, mode: Mode, pick: (number | string)[]): Made {
  const gone = new Set<number>();
  if (mode === "faces") pick.forEach((i) => gone.add(i as number));
  else if (mode === "points") { const p = new Set(pick as number[]); m.f.forEach((f, i) => { if (f.some((a) => p.has(a))) gone.add(i); }); }
  else { const by = edges(m); pick.forEach((k) => by.get(k as string)?.forEach((i) => gone.add(i))); }
  if (gone.size >= m.f.length) throw new Error("That would remove the whole shape. Remove the object instead.");
  const keep = (_: any, i: number) => !gone.has(i);
  return done({ p: m.p, f: m.f.filter(keep), ...(m.m ? { m: m.m.filter(keep) } : {}), ...(m.uv ? { uv: m.uv.filter(keep) } : {}) }, mode, []);
}
/** Walks around the outside of some faces. Gives nothing when they have a hole or fall apart. */
function outline(m: Mesh, faces: number[]): number[] | null {
  const ways = new Map<string, [number, number]>(), next = new Map<number, number>();
  for (const i of faces) m.f[i].forEach((a, k) => { const b = m.f[i][(k + 1) % m.f[i].length]; ways.set(`${a}>${b}`, [a, b]); });
  let n = 0;
  for (const [a, b] of ways.values()) if (!ways.has(`${b}>${a}`)) { if (next.has(a)) return null; next.set(a, b); n++; }
  if (!n) return null;
  const first = next.keys().next().value!, loop = [first];
  for (let at = next.get(first); at !== first; at = next.get(at)) { if (at === undefined || loop.length > n) return null; loop.push(at); }
  return loop.length === n ? loop : null;
}
/** Turns neighbouring faces into one. */
export function joinFaces(m: Mesh, faces: number[]): Made {
  const o = clone(m), pick: number[] = [], gone = new Set<number>();
  for (const g of groups(m, faces)) { if (g.length < 2) { pick.push(g[0]); continue; } const loop = outline(m, g); if (!loop) throw new Error("These faces go around a hole, so they can't become one."); g.forEach((i) => gone.add(i)); pick.push(face(o, loop, m.m?.[g[0]])); }
  for (const i of gone) o.f[i] = [];
  return done(o, "faces", pick);
}
/** Takes edges out by joining the faces beside them. */
export const dissolve = (m: Mesh, keys: string[]): Made => { const by = edges(m); return { ...joinFaces(m, [...new Set(keys.flatMap((k) => (by.get(k)?.length === 2 ? by.get(k)! : [])))]) }; };
/** Turns triangles that lie flat side by side back into larger faces, which are easier to edit. */
export function mergeFlat(m: Mesh, same: (a: number, b: number) => boolean = () => true): Mesh {
  const by = edges(m), dirs = m.f.map((f) => normal(m, f)), seen = new Set<number>(), o: Mesh = { p: m.p, f: [], ...(m.m ? { m: [] } : {}) };
  for (let i = 0; i < m.f.length; i++) {
    if (seen.has(i)) continue;
    const g = [i]; seen.add(i);
    for (let j = 0; j < g.length; j++) { const f = m.f[g[j]]; f.forEach((a, k) => { for (const n of by.get(edgeKey(a, f[(k + 1) % f.length]))!) if (!seen.has(n) && (m.m?.[n] ?? 0) === (m.m?.[i] ?? 0) && dot(dirs[i], dirs[n]) > 0.999999 && same(i, n)) { seen.add(n); g.push(n); } }); }
    const loop = g.length > 1 ? outline(m, g) : null;
    if (loop) face(o, loop, m.m?.[i]); else g.forEach((x) => face(o, m.f[x], m.m?.[x]));
  }
  return clean(o).mesh;
}
export function mergePoints(m: Mesh, points: number[]): Made { const o = clone(m), keep = points[0]; if (points.length < 2) throw new Error("Pick two or more points."); set(o, keep, middle(m, points)); const all = new Set(points); o.f = o.f.map((f) => f.map((a) => (all.has(a) ? keep : a))); return done(o, "points", [keep]); }
/** Closes openings. With picked points, only those they go around. */
export function fill(m: Mesh, points: number[] | null): Made {
  const o = clone(m), near = points?.length ? new Set(points) : null, ways = new Set<string>(), next = new Map<number, number>(), pick: number[] = [];
  m.f.forEach((f) => f.forEach((a, k) => ways.add(`${a}>${f[(k + 1) % f.length]}`)));
  for (const w of ways) { const [a, b] = w.split(">").map(Number); if (!ways.has(`${b}>${a}`) && (!near || (near.has(a) && near.has(b)))) next.set(b, a); }
  while (next.size) { const first = next.keys().next().value!, loop = [first]; let at = next.get(first); next.delete(first); while (at !== undefined && at !== first) { loop.push(at); const n = next.get(at); next.delete(at); at = n; } if (at === first && loop.length > 2) pick.push(face(o, loop)); }
  if (!pick.length) throw new Error(near ? "The picked points don't go all the way around an opening." : "There is no opening to close.");
  return done(o, "faces", pick);
}
/** Connects two faces with a tunnel. */
export function bridge(m: Mesh, faces: number[]): Made {
  if (faces.length !== 2 || m.f[faces[0]]?.length !== m.f[faces[1]]?.length) throw new Error("Pick two faces with the same number of corners.");
  const o = clone(m), a = m.f[faces[0]], b = [...m.f[faces[1]]].reverse(), n = a.length, pick: number[] = [];
  let best = 0, least = Infinity;
  for (let s = 0; s < n; s++) { const d = a.reduce((t, x, i) => t + len(sub(pt(m, x), pt(m, b[(i + s) % n]))), 0); if (d < least) { least = d; best = s; } }
  a.forEach((x, i) => { const k = (i + 1) % n; pick.push(face(o, [x, a[k], b[(k + best) % n], b[(i + best) % n]], m.m?.[faces[0]])); });
  for (const i of faces) o.f[i] = [];
  return done(o, "faces", pick);
}
export function flip(m: Mesh, faces: number[] | null): Mesh { const hit = faces?.length ? new Set(faces) : null; return { ...m, f: m.f.map((f, i) => (!hit || hit.has(i) ? [...f].reverse() : f)), ...(m.uv ? { uv: m.uv.map((u, i) => (u && (!hit || hit.has(i)) ? Array.from({ length: u.length / 2 }, (_, k) => [u[u.length - 2 - k * 2], u[u.length - 1 - k * 2]]).flat() : u)) } : {}) }; }
/** Makes all faces of each closed part look outwards. */
export function outward(m: Mesh): Mesh {
  const left = new Set(m.f.map((_, i) => i)), by = edges(m), turn = new Set<number>();
  while (left.size) {
    const part = linked(m, [left.values().next().value!]); part.forEach((i) => left.delete(i));
    // Neighbours agree when they run along their shared edge in opposite ways.
    const seen = new Set([part[0]]), todo = [part[0]];
    const runs = (i: number, a: number, b: number) => { const f = m.f[i]; return f[(f.indexOf(a) + 1) % f.length] === b; };
    while (todo.length) { const i = todo.pop()!, f = m.f[i]; f.forEach((a, k) => { const b = f[(k + 1) % f.length], l = by.get(edgeKey(a, b))!; if (l.length !== 2) return; const n = l[0] === i ? l[1] : l[0]; if (seen.has(n)) return; seen.add(n); todo.push(n); if (runs(n, a, b) !== turn.has(i)) turn.add(n); }); }
    const signed = part.reduce((s, i) => { const f = m.f[i]; let v = 0; for (let k = 1; k < f.length - 1; k++) v += dot(pt(m, f[0]), cross(pt(m, f[k]), pt(m, f[k + 1]))); return s + (turn.has(i) ? -v : v); }, 0);
    if (signed < 0) part.forEach((i) => { if (!turn.delete(i)) turn.add(i); });
  }
  return turn.size ? flip(m, [...turn]) : m;
}
/** Adds a mirrored copy and joins it where it meets the middle. */
export function mirror(m: Mesh, axis: 0 | 1 | 2, at = 0): Mesh {
  const n = count(m), b = bounds(m), near = Math.max(1e-6, len(sub(b.max, b.min)) * 1e-4), p = m.p.slice(), other = m.p.map((v, i) => (i % 3 === axis ? 2 * at - v : v)), to = Array.from({ length: n }, (_, i) => (Math.abs(m.p[i * 3 + axis] - at) < near ? i : n + i));
  // A face that lies in the middle would end up inside.
  const keep = m.f.map((f, i) => i).filter((i) => !m.f[i].every((a) => to[a] === a));
  for (let i = 0; i < n; i++) if (to[i] === i) p[i * 3 + axis] = at;
  return clean({ p: [...p, ...other], f: [...keep.map((i) => m.f[i]), ...keep.map((i) => m.f[i].map((a) => to[a]).reverse())], ...(m.m ? { m: [...keep, ...keep].map((i) => m.m![i]) } : {}), ...(m.uv ? { uv: [...keep.map((i) => m.uv![i]), ...keep.map((i) => { const u = m.uv![i]; return u && Array.from({ length: u.length / 2 }, (_, k) => [u[u.length - 2 - k * 2], u[u.length - 1 - k * 2]]).flat(); })] } : {}) }).mesh;
}
/** Gives a thin surface walls of a certain thickness. On a closed shape it makes it hollow. */
export function thicken(m: Mesh, by: number): Mesh {
  const n = count(m), sum: V3[] = Array.from({ length: n }, () => [0, 0, 0] as V3), all: V3[][] = Array.from({ length: n }, () => []);
  m.f.forEach((f) => { const a = areaNormal(m, f), u = unit(a); f.forEach((i) => { sum[i] = add(sum[i], a); all[i].push(u); }); });
  const inner = sum.flatMap((s, i) => { const u = unit(s), c = all[i].reduce((t, x) => t + dot(x, u), 0) / (all[i].length || 1); return sub(pt(m, i), mul(u, by / Math.max(0.35, c || 1))); });
  const o: Mesh = { p: [...m.p, ...inner], f: [...m.f.map((f) => [...f]), ...m.f.map((f) => f.map((a) => a + n).reverse())], ...(m.m ? { m: [...m.m, ...m.m] } : {}) };
  for (const [k, l] of edges(m)) if (l.length === 1) { let [a, b] = edgeEnds(k); const f = m.f[l[0]]; if (f[(f.indexOf(a) + 1) % f.length] !== b) [a, b] = [b, a]; face(o, [b, a, a + n, b + n], m.m?.[l[0]]); }
  return inside(m) < 0 && by > 0 ? outward(clean(o).mesh) : clean(o).mesh;
}
/** Moves each point toward its neighbours, which softens bumps. */
export function relax(m: Mesh, points: number[] | null, strength = 0.5): Mesh {
  const near: Set<number>[] = Array.from({ length: count(m) }, () => new Set()), o = { ...m, p: m.p.slice() };
  m.f.forEach((f) => f.forEach((a, k) => { const b = f[(k + 1) % f.length]; near[a].add(b); near[b].add(a); }));
  for (const i of points?.length ? points : near.keys()) if (near[i].size) set(o, i, lerp(pt(m, i), middle(m, near[i]), strength));
  return o;
}

export const jobs = ["extrude", "inset", "bevel", "ring", "subdivide", "smooth", "remove", "join", "dissolve", "merge", "weld", "fill", "bridge", "flip", "outward", "mirror", "thicken", "relax", "flatten", "move", "slot"] as const;
export type Job = (typeof jobs)[number];
export interface Edit { do: Job; mode?: Mode; pick?: (number | string)[]; by?: number; steps?: number; at?: number; each?: boolean; axis?: number; matrix?: M4; slot?: number }
/** Runs one job. The page uses it to show a change while it is being made, and the server to keep it. */
export function edit(m: Mesh, e: Edit): Made {
  const mode = e.mode || "faces", pick = e.pick || [], by = e.by ?? 0, some = () => { if (!pick.length) throw new Error(`Pick some ${mode} first.`); }, faces = () => { some(); if (mode !== "faces") { const p = new Set(pointsOf(m, mode, pick)), l = m.f.flatMap((f, i) => (f.every((a) => p.has(a)) ? [i] : [])); if (!l.length) throw new Error("Pick faces for this."); return l; } return pick as number[]; };
  const keep = (mesh: Mesh): Made => ({ mesh, mode, pick }), points = () => pointsOf(m, mode, pick);
  // Edges of picked faces count as the edges around them.
  const lines = () => { some(); if (mode === "edges") return pick as string[]; const p = new Set(points()), f = mode === "faces" ? new Set(pick as number[]) : null; return [...edges(m)].filter(([k, l]) => (f ? l.some((i) => f.has(i)) && !l.every((i) => f.has(i)) : edgeEnds(k).every((a) => p.has(a)))).map(([k]) => k); };
  if (pick.some((x) => (mode === "edges" ? typeof x !== "string" || edgeEnds(x).some((a) => !(a >= 0 && a < count(m))) : !Number.isInteger(x) || (x as number) < 0 || (x as number) >= (mode === "faces" ? m.f.length : count(m))))) throw new Error("The shape has changed since those parts were picked. Pick them again.");
  switch (e.do) {
    case "extrude": return extrude(m, faces(), by, e.each);
    case "inset": return inset(m, faces(), by, e.each);
    case "bevel": { let l = lines(); if (mode === "faces" && !l.length) l = [...edges(m).keys()]; return bevel(m, l, by, e.steps); }
    case "ring": some(); return loopCut(m, mode === "edges" ? (pick[0] as string) : "", e.steps, e.at);
    case "subdivide": return subdivide(m, pick.length ? faces() : null);
    case "smooth": return subdivide(m, null, true);
    case "remove": some(); return remove(m, mode, pick);
    case "join": return joinFaces(m, faces());
    case "dissolve": return dissolve(m, lines());
    case "merge": some(); return mergePoints(m, points());
    case "weld": return { mesh: weld(m, by || 1e-4), mode, pick: [] };
    case "fill": return fill(m, pick.length ? points() : null);
    case "bridge": return bridge(m, faces());
    case "flip": return keep(flip(m, pick.length && mode === "faces" ? (pick as number[]) : null));
    case "outward": return keep(outward(m));
    case "mirror": return { mesh: mirror(m, ([0, 1, 2].includes(e.axis as number) ? e.axis : 0) as 0 | 1 | 2, e.at || 0), mode, pick: [] };
    case "thicken": return { mesh: thicken(m, by), mode, pick: [] };
    case "relax": return keep(relax(m, pick.length ? points() : null, e.by ?? 0.5));
    case "flatten": { some(); const l = points(), axis = [0, 1, 2].includes(e.axis as number) ? e.axis! : 2, at = middle(m, l)[axis], o = { ...m, p: m.p.slice() }; for (const i of l) o.p[i * 3 + axis] = at; return keep(o); }
    case "move": { if (!Array.isArray(e.matrix) || e.matrix.length !== 16 || !e.matrix.every(Number.isFinite)) throw new Error("Say where to move it."); some(); return keep(movePoints(m, points(), e.matrix)); }
    case "slot": { const l = faces(), s = Math.max(0, Math.min(63, Math.round(e.slot ?? 0))), slots = m.m ? m.m.slice() : new Array(m.f.length).fill(0); for (const i of l) slots[i] = s; return keep({ ...m, m: slots }); }
  }
  throw new Error("LocAI can't do that to a shape.");
}
