// The basic shapes. Each stands on the ground around the point 0, 0 and keeps its numbers until its points are edited.
import type { Mesh } from "./mesh.ts";

export const kinds = ["box", "cylinder", "cone", "sphere", "capsule", "tube", "ring", "prism", "ramp", "stairs", "sheet", "outline", "lathe"] as const;
export type Kind = (typeof kinds)[number];
export interface Shape { kind: Kind; width?: number; depth?: number; height?: number; diameter?: number; top?: number; wall?: number; sides?: number; round?: number; steps?: number; points?: [number, number][] }
export const names: Record<Kind, string> = { box: "Box", cylinder: "Cylinder", cone: "Cone", sphere: "Sphere", capsule: "Capsule", tube: "Tube", ring: "Ring", prism: "Prism", ramp: "Ramp", stairs: "Stairs", sheet: "Sheet", outline: "Outline", lathe: "Turned shape" };
/** The numbers each shape has, with what a new one starts with. */
export const numbers: Record<Kind, Partial<Record<Exclude<keyof Shape, "kind" | "points">, number>>> = {
  box: { width: 1, depth: 1, height: 1, round: 0 }, cylinder: { diameter: 1, height: 1, sides: 32 }, cone: { diameter: 1, top: 0, height: 1, sides: 32 }, sphere: { diameter: 1, sides: 32 }, capsule: { diameter: 0.6, height: 1.6, sides: 24 },
  tube: { diameter: 1, wall: 0.1, height: 1, sides: 32 }, ring: { diameter: 1, wall: 0.25, sides: 32 }, prism: { diameter: 1, height: 1, sides: 6 }, ramp: { width: 1, depth: 2, height: 1 }, stairs: { width: 1, depth: 2, height: 1, steps: 5 }, sheet: { width: 1, depth: 1 }, outline: { height: 0.5 }, lathe: { sides: 32 },
};
export const fresh = (kind: Kind, size = 1): Shape => ({ kind, ...Object.fromEntries(Object.entries(numbers[kind]).map(([k, v]) => [k, k === "sides" || k === "steps" ? v : v! * size])), ...(kind === "outline" ? { points: ([[-0.5, -0.5], [0.5, -0.5], [0.5, 0], [0, 0], [0, 0.5], [-0.5, 0.5]] as [number, number][]).map(([x, y]) => [x * size, y * size]) } : kind === "lathe" ? { points: ([[0, 0], [0.4, 0], [0.45, 0.1], [0.2, 0.5], [0.3, 0.9], [0.25, 0.9], [0.15, 0.5], [0, 0.45]] as [number, number][]).map(([x, y]) => [x * size, y * size]) } : {}) });

const whole = ["sides", "steps"], wide: (keyof Shape)[] = ["width", "depth", "height", "diameter"];
/** Checks the numbers of a shape and says in plain words what is wrong. most is the largest size in the scene's unit. */
export function readShape(x: any, most = 1e5): Shape {
  const kind = x?.kind as Kind;
  if (!kinds.includes(kind)) throw new Error(`Use one of these shapes: ${kinds.join(", ")}.`);
  const out: any = { kind };
  for (const [k, usual] of Object.entries(numbers[kind])) {
    const v = x[k] === undefined || x[k] === null || x[k] === "" ? usual : Number(x[k]);
    if (!Number.isFinite(v)) throw new Error(`${k} has to be a number.`);
    if (whole.includes(k)) out[k] = Math.max(k === "sides" ? 3 : 1, Math.min(k === "sides" ? 128 : 200, Math.round(v)));
    else { if (v < 0 || v > most || (v === 0 && wide.includes(k as any))) throw new Error(`${k} has to be more than 0 and at most ${most}.`); out[k] = v; }
  }
  if ((kind === "tube" || kind === "ring") && (out.wall * 2 >= out.diameter || out.wall <= 0)) throw new Error("wall has to be more than 0 and less than half the diameter.");
  if (kind === "capsule") out.height = Math.max(out.height, out.diameter);
  if (kind === "outline" || kind === "lathe") {
    const pts = (Array.isArray(x.points) ? x.points : []).map((q: any) => (Array.isArray(q) ? [Number(q[0]), Number(q[1])] : [Number(q?.x ?? q?.r), Number(q?.y ?? q?.z)]));
    if (pts.length < (kind === "lathe" ? 2 : 3) || pts.length > 500 || pts.some((q: number[]) => q.some((v) => !Number.isFinite(v) || Math.abs(v) > most))) throw new Error("points needs at least three corners, such as [[0,0],[2,0],[1,1.5]].");
    if (kind === "lathe" && pts.some((q: number[]) => q[0] < 0)) throw new Error("The first number of each point is the distance from the middle, so it can't be below 0.");
    out.points = pts.filter((q: number[], i: number) => i === 0 || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1]);
    const a = out.points[0], b = out.points.at(-1);
    if (out.points.length > 3 && a[0] === b[0] && a[1] === b[1]) out.points.pop();
  }
  return out;
}

/** Turns a line of [distance from the middle, height] around the upright axis. Going up means looking outwards. */
function spin(line: [number, number][], n: number, loop: boolean, start = 0): Mesh {
  const p: number[] = [], f: number[][] = [], uv: number[][] = [], at: number[][] = [], far = Math.max(...line.map((l) => l[0])) || 1;
  line.forEach(([r, z]) => { const row: number[] = []; for (let j = 0; j < n; j++) { if (r < 1e-9 && j) { row.push(row[0]); continue; } const a = start + (j / n) * Math.PI * 2; row.push(p.length / 3); p.push(r < 1e-9 ? 0 : Math.cos(a) * r, r < 1e-9 ? 0 : Math.sin(a) * r, z); } at.push(row); });
  const long = [0], m = line.length;
  for (let i = 1; i <= (loop ? m : m - 1); i++) long.push(long[i - 1] + Math.hypot(line[i % m][0] - line[i - 1][0], line[i % m][1] - line[i - 1][1]));
  const all = long.at(-1) || 1;
  for (let i = 0; i < (loop ? m : m - 1); i++) for (let j = 0; j < n; j++) {
    const a = at[i], b = at[(i + 1) % m], k = (j + 1) % n, u0 = j / n, u1 = (j + 1) / n, v0 = long[i] / all, v1 = long[i + 1] / all;
    if (line[i][0] < 1e-9 && line[(i + 1) % m][0] < 1e-9) continue;
    if (line[i][0] < 1e-9) { f.push([a[j], b[k], b[j]]); uv.push([(u0 + u1) / 2, v0, u1, v1, u0, v1]); }
    else if (line[(i + 1) % m][0] < 1e-9) { f.push([a[j], a[k], b[j]]); uv.push([u0, v0, u1, v0, (u0 + u1) / 2, v1]); }
    else { f.push([a[j], a[k], b[k], b[j]]); uv.push([u0, v0, u1, v0, u1, v1, u0, v1]); }
  }
  const cap = (row: number[], up: boolean) => { const c = up ? row : [...row].reverse(); f.push(c); uv.push(c.flatMap((i) => [0.5 + (up ? 1 : -1) * p[i * 3] / far / 2, 0.5 + p[i * 3 + 1] / far / 2])); };
  if (!loop) { if (line[0][0] > 1e-9) cap(at[0], false); if (line.at(-1)![0] > 1e-9) cap(at.at(-1)!, true); }
  return { p, f, uv };
}
/** Makes a flat drawing thick. */
function rise(pts: [number, number][], h: number): Mesh {
  const turn = pts.reduce((s, q, k) => { const o = pts[(k + 1) % pts.length]; return s + q[0] * o[1] - o[0] * q[1]; }, 0), c = turn < 0 ? [...pts].reverse() : pts, n = c.length;
  const xs = c.map((q) => q[0]), ys = c.map((q) => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), big = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) || 1;
  const p = [...c.flatMap(([x, y]) => [x, y, 0]), ...c.flatMap(([x, y]) => [x, y, h])], up = c.map((_, i) => n + i), down = c.map((_, i) => n - 1 - i), flat = (l: number[], s: number) => l.flatMap((i) => [s > 0 ? (p[i * 3] - x0) / big : 1 - (p[i * 3] - x0) / big, (p[i * 3 + 1] - y0) / big]);
  return { p, f: [down, up, ...c.map((_, i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i])], uv: [flat(down, -1), flat(up, 1), ...c.map((_, i) => [i / n, 0, (i + 1) / n, 0, (i + 1) / n, 1, i / n, 1])] };
}
const square = [0, 0, 1, 0, 1, 1, 0, 1];
/** Pulls a side view of [y, z] points along x. */
function along(side: [number, number][], w: number): Mesh {
  const n = side.length, p = [...side.flatMap(([y, z]) => [-w / 2, y, z]), ...side.flatMap(([y, z]) => [w / 2, y, z])];
  return { p, f: [side.map((_, i) => n - 1 - i), side.map((_, i) => n + i), ...side.map((_, i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i])], uv: [null, null, ...side.map(() => square)] };
}

export function shapeMesh(s: Shape): Mesh {
  const w = s.width ?? 1, d = s.depth ?? 1, h = s.height ?? 1, r = (s.diameter ?? 1) / 2, n = s.sides ?? 32;
  switch (s.kind) {
    case "box": {
      const e = Math.min(s.round ?? 0, w / 2 - 1e-6, d / 2 - 1e-6);
      if (e > 1e-9) return rise([[w / 2 - e, -d / 2 + e, -90], [w / 2 - e, d / 2 - e, 0], [-w / 2 + e, d / 2 - e, 90], [-w / 2 + e, -d / 2 + e, 180]].flatMap(([x, y, a]) => Array.from({ length: 7 }, (_, i) => { const t = (a + i * 15) * Math.PI / 180; return [x + Math.cos(t) * e, y + Math.sin(t) * e] as [number, number]; })), h);
      const x = w / 2, y = d / 2;
      return { p: [-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0, -x, -y, h, x, -y, h, x, y, h, -x, y, h], f: [[1, 0, 3, 2], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], uv: Array(6).fill(square) };
    }
    case "cylinder": return spin([[r, 0], [r, h]], n, false);
    case "prism": return spin([[r, 0], [r, h]], n, false, n === 4 ? Math.PI / 4 : 0);
    case "cone": return spin([[r, 0], [(s.top ?? 0) / 2, h]], n, false, n === 4 ? Math.PI / 4 : 0);
    case "sphere": { const k = Math.max(4, Math.round(n / 2)); return spin(Array.from({ length: k + 1 }, (_, i) => { const a = (i / k) * Math.PI; return [i === 0 || i === k ? 0 : Math.sin(a) * r, r - Math.cos(a) * r]; }), n, false); }
    case "capsule": { const k = Math.max(3, Math.round(n / 4)), arc = (from: number, z: number) => Array.from({ length: k + 1 }, (_, i) => { const a = (from + (i / k) * 90) * Math.PI / 180; return [Math.max(0, Math.sin(a) * r) < 1e-9 ? 0 : Math.sin(a) * r, z - Math.cos(a) * r] as [number, number]; }); return spin([...arc(0, r), ...(h - r * 2 > 1e-9 ? arc(90, h - r) : arc(90, h - r).slice(1))], n, false); }
    case "tube": { const q = r - (s.wall ?? 0.1); return spin([[r, 0], [r, h], [q, h], [q, 0]], n, true); }
    case "ring": { const t = (s.wall ?? 0.25) / 2, k = Math.max(8, Math.round(n / 2)); return spin(Array.from({ length: k }, (_, i) => { const a = (i / k) * Math.PI * 2; return [r - t + Math.cos(a) * t, t + Math.sin(a) * t]; }), n, true); }
    case "ramp": return along([[-d / 2, 0], [d / 2, 0], [d / 2, h]], w);
    case "stairs": { const k = s.steps ?? 5, side: [number, number][] = [[d / 2, 0]]; side.push([d / 2, h]); for (let i = k; i > 0; i--) { side.push([-d / 2 + ((i - 1) * d) / k, (i * h) / k]); side.push([-d / 2 + ((i - 1) * d) / k, ((i - 1) * h) / k]); } return along(side, w); }
    case "sheet": return { p: [-w / 2, -d / 2, 0, w / 2, -d / 2, 0, w / 2, d / 2, 0, -w / 2, d / 2, 0], f: [[0, 1, 2, 3]], uv: [square] };
    case "outline": return rise(s.points!, h);
    case "lathe": { const l = s.points!, a = l[0], b = l.at(-1)!, loop = l.length > 2 && a[0] > 1e-9 && b[0] > 1e-9; const turn = [...l, ...(loop ? [] : [[0, b[1]], [0, a[1]]] as [number, number][])].reduce((v, q, i, all) => { const o = all[(i + 1) % all.length]; return v + q[0] * o[1] - o[0] * q[1]; }, 0); return spin(turn < 0 ? [...l].reverse() : l, n, loop); }
  }
}
