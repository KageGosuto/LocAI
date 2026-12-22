// What a 3D scene is: things in a tree, the materials they wear and how they are placed. Points and pictures are kept apart and named by their contents.
import { compose, decompose, inverse, neat, same, times, type M4, type V3 } from "./math.ts";
import { readShape, type Shape } from "./shapes.ts";

export interface Thing {
  id: string; name: string; in?: string;
  /** Numbers of a basic shape, or the name of a stored mesh. A thing with neither only holds others together. */
  shape?: Shape; mesh?: string;
  at: V3; turn: V3; scale: V3;
  /** Materials, in the order in which faces count them. */
  skins?: string[];
  hidden?: boolean; locked?: boolean;
  /** Edges flatter than this many degrees look round. */
  smooth?: number;
  /** Lays pictures around the thing once, instead of repeating them at their own size. */
  fit?: boolean;
}
export const patterns = ["checks", "stripes", "bricks", "tiles", "planks", "wood", "stone", "grass", "dots"] as const;
export type PatternKind = (typeof patterns)[number];
export interface Skin { id: string; name: string; color: string; rough: number; metal: number; glow: number; clear: number;
  picture?: string; pattern?: { kind: PatternKind; other: string };
  /** How wide the picture is, in the scene's unit. */
  tile: number;
  /** Made for one color choice. It goes away when nothing wears it any more. */
  auto?: boolean }
export type Unit = "m" | "cm" | "mm";
export const metres: Record<Unit, number> = { m: 1, cm: 0.01, mm: 0.001 };
export interface Doc { v: 1; unit: Unit; things: Thing[]; skins: Skin[] }
export const emptyDoc = (unit: Unit = "m"): Doc => ({ v: 1, unit, things: [], skins: [] });
export const usualSkin: Omit<Skin, "id" | "name"> = { color: "#b9c4cc", rough: 0.7, metal: 0, glow: 0, clear: 0, tile: 1 };
export const MOST_THINGS = 3000;

export const find = (d: Doc, id: string) => d.things.find((t) => t.id === id);
/** The things inside the given ones, at any depth, together with those themselves. */
export function withInside(d: Doc, ids: string[]) { const out = new Set(ids); for (let grew = true; grew; ) { grew = false; for (const t of d.things) if (t.in && out.has(t.in) && !out.has(t.id)) { out.add(t.id); grew = true; } } return out; }
/** Leaves out what moves along anyway because the thing around it is also in the list. */
export function topmost(d: Doc, ids: string[]) { const all = new Set(ids); return ids.filter((id) => { for (let t = find(d, id); t?.in; t = find(d, t.in)) if (all.has(t.in)) return false; return !!find(d, id); }); }
export const own = (t: Pick<Thing, "at" | "turn" | "scale">): M4 => compose(t.at, t.turn, t.scale);
export function world(d: Doc, id?: string): M4 { let m = same; for (let t = id ? find(d, id) : undefined, n = 0; t && n < 100; t = t.in ? find(d, t.in) : undefined, n++) m = times(own(t), m); return m; }
/** Puts a thing into another one, or into none, without moving it. */
export function moveInto(d: Doc, t: Thing, into?: string) { const w = world(d, t.id); if (into) t.in = into; else delete t.in; Object.assign(t, decompose(times(inverse(world(d, into)), w))); }
export const isShown = (d: Doc, t: Thing) => { for (let x: Thing | undefined = t, n = 0; x && n < 100; x = x.in ? find(d, x.in) : undefined, n++) if (x.hidden) return false; return true; };
export function freeName(d: Doc, want: string, but?: string) {
  const name = want.trim().replace(/\s+/g, " ").slice(0, 80) || "Object", used = new Set(d.things.filter((t) => t.id !== but).map((t) => t.name.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const base = name.replace(/ \d+$/, ""); let n = 2; while (used.has(`${base} ${n}`.toLowerCase())) n++; return `${base} ${n}`;
}

const words: Record<string, string> = { red: "#c8362f", orange: "#e27b2c", yellow: "#ecc33b", green: "#3f8f4a", lime: "#8cc63f", teal: "#2a8f8b", cyan: "#3bbcd4", blue: "#2f6fc4", navy: "#1f3560", purple: "#7a4bb0", violet: "#8b5fc7", pink: "#e58aa8", magenta: "#c43f8e", brown: "#7a4f2e", tan: "#c9a877", beige: "#dfd0b0", wood: "#a5713f", white: "#f4f4f1", black: "#1d1f21", grey: "#8b9196", gray: "#8b9196", silver: "#c3c8cc", gold: "#d9a92e", copper: "#b8693d", bronze: "#96683a", steel: "#a3abb2", stone: "#94918a", brick: "#a34c38", grass: "#5b8f3b", sand: "#d8c08a", sky: "#87bfe6", cream: "#f1e6c8", skin: "#d9a07c" };
/** Reads "#aabbcc", "dark red" or [255, 0, 0]. Gives nothing when it isn't a color. */
export function readColor(v: unknown): string | undefined {
  if (Array.isArray(v) && v.length >= 3 && v.every((x) => Number.isFinite(Number(x)))) { const k = v.some((x) => Number(x) > 1) ? 1 : 255; return `#${v.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(Number(x) * k))).toString(16).padStart(2, "0")).join("")}`; }
  const s = String(v ?? "").trim().toLowerCase(), h = s.match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/);
  if (h) return `#${h[1].length === 3 ? [...h[1]].map((c) => c + c).join("") : h[1]}`;
  const parts = s.split(/[\s_-]+/), base = parts.map((p) => words[p]).findLast(Boolean);
  if (!base) return undefined;
  const k = /\b(dark|deep)\b/.test(s) ? -0.4 : /\b(light|pale|bright)\b/.test(s) ? 0.4 : 0;
  return `#${[1, 3, 5].map((i) => { const c = parseInt(base.slice(i, i + 2), 16); return Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k).toString(16).padStart(2, "0"); }).join("")}`;
}
const part = (v: unknown, usual: number, most = 1) => { const n = Number(v); return v === undefined || v === null || v === "" || !Number.isFinite(n) ? usual : Math.max(0, Math.min(most, n)); };
export function readSkin(x: any, old: Omit<Skin, "id" | "name"> & { name?: string } = usualSkin): Omit<Skin, "id"> {
  const color = x.color === undefined ? old.color : readColor(x.color);
  if (!color) throw new Error(`"${String(x.color).slice(0, 40)}" isn't a color. Use a word such as red, or a code such as #c8362f.`);
  const out: Omit<Skin, "id"> = { name: String(x.name ?? old.name ?? "Material").trim().slice(0, 60) || "Material", color, rough: part(x.rough, old.rough), metal: part(x.metal, old.metal), glow: part(x.glow, old.glow, 20), clear: part(x.clear, old.clear), tile: Math.max(1e-4, part(x.tile, old.tile, 1e5)), ...((x.auto ?? old.auto) && x.name === undefined ? { auto: true } : x.auto ? { auto: true } : {}) };
  const picture = x.picture === undefined ? old.picture : x.picture, pattern = x.pattern === undefined ? old.pattern : x.pattern;
  if (pattern) { const kind = String(typeof pattern === "string" ? pattern : pattern.kind).toLowerCase() as PatternKind; if (!patterns.includes(kind)) throw new Error(`Use one of these patterns: ${patterns.join(", ")}.`); out.pattern = { kind, other: readColor(pattern.other ?? x.other) ?? old.pattern?.other ?? mate(color) }; }
  else if (picture) { if (!/^[a-f0-9]{16}\.(png|jpg|webp)$/.test(picture)) throw new Error("That picture isn't in LocAI."); out.picture = picture; }
  return out;
}
/** A second color that goes with the first one. */
const mate = (c: string) => { const n = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), k = n[0] * 0.3 + n[1] * 0.6 + n[2] * 0.1 > 90 ? 0.68 : 1.6; return `#${n.map((v) => Math.min(255, Math.round(v * k + (k > 1 ? 14 : 0))).toString(16).padStart(2, "0")).join("")}`; };

export function readV3(v: unknown, what: string, usual: V3, most = 1e6): V3 {
  if (v === undefined || v === null || v === "") return usual;
  const a = Array.isArray(v) ? v : typeof v === "object" ? [(v as any).x ?? usual[0], (v as any).y ?? usual[1], (v as any).z ?? usual[2]] : typeof v === "number" ? [v, v, v] : String(v).replace(/[[\]()]/g, "").split(/[\s,]+/).filter(Boolean);
  const n = [0, 1, 2].map((k) => Number(a.length === 1 ? a[0] : a[k] ?? usual[k]));
  if (n.some((x) => !Number.isFinite(x) || Math.abs(x) > most)) throw new Error(`${what} has to be three numbers, such as [0,0,1].`);
  return neat(n as V3);
}
/** Reads a scene again from a file or the database and leaves out what makes no sense. */
export function readDoc(x: any): Doc {
  const unit: Unit = x?.unit in metres ? x.unit : "m", skins: Skin[] = (Array.isArray(x?.skins) ? x.skins : []).map((s: any) => ({ id: String(s.id), ...readSkin(s) })), known = new Set(skins.map((s) => s.id));
  const things: Thing[] = (Array.isArray(x?.things) ? x.things : []).slice(0, MOST_THINGS).map((t: any) => ({ id: String(t.id), name: String(t.name || "Object").slice(0, 80), at: readV3(t.at, "at", [0, 0, 0]), turn: readV3(t.turn, "turn", [0, 0, 0]), scale: readV3(t.scale, "scale", [1, 1, 1]), ...(t.in ? { in: String(t.in) } : {}), ...(t.mesh ? { mesh: String(t.mesh) } : t.shape ? { shape: readShape(t.shape) } : {}), ...(Array.isArray(t.skins) ? { skins: t.skins.map((s: any) => (known.has(String(s)) ? String(s) : "")) } : {}), ...(t.hidden ? { hidden: true } : {}), ...(t.locked ? { locked: true } : {}), ...(Number.isFinite(t.smooth) ? { smooth: t.smooth } : {}), ...(t.fit ? { fit: true } : {}) }));
  const ids = new Set(things.map((t) => t.id)), d: Doc = { v: 1, unit, things, skins };
  for (const t of things) { if (t.in && !ids.has(t.in)) delete t.in; for (let u: Thing | undefined = t, n = 0; u?.in; u = find(d, u.in)) if (++n > 100) { delete t.in; break; } }
  return d;
}
