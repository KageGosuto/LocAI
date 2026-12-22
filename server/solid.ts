// Builds a 3D object from a list of simple shapes, which even small models can write. The result is a closed solid that can be printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Module, { type CrossSection, type Manifold, type Vec3 } from "manifold-3d";
import { AppError } from "./core.ts";
import { saveMedia } from "./media.ts";
import type { ToolSpec } from "./tools.ts";

export interface SolidView { title: string; url: string; name: string; size: [number, number, number]; volume: number }
const shapes = ["box", "cylinder", "cone", "sphere", "tube", "ring", "prism", "outline", "lathe"] as const;
type Shape = (typeof shapes)[number];
export const alike: Record<string, Shape> = { cube: "box", cuboid: "box", block: "box", plate: "box", rectangle: "box", rod: "cylinder", disc: "cylinder", disk: "cylinder", circle: "cylinder", ball: "sphere", dome: "sphere", pipe: "tube", torus: "ring", donut: "ring", polygon: "outline", extrude: "outline", extrusion: "outline", hexagon: "prism", pyramid: "cone", revolve: "lathe", vase: "lathe" };

const wants = /\b(3d|stl|cad|printable|openscad|three.?dimensional)\b|3d.?(print|model|druck|modell)|impression 3d|impresi[oó]n 3d|三维|立体模型|3Dモデル/i;
const num = (description: string) => ({ type: "number", description }), three = (description: string) => ({ type: "array", items: { type: "number" }, description });
export const solidTool: ToolSpec = { name: "create_3d_model", label: "Make a 3D model", kind: "show", hint: wants, description: "Build a 3D object from simple shapes. The user can turn it around in the chat and save it for 3D printing. All sizes are in millimetres. z points up. Every shape stands on the point given in at, which is the middle of its underside, so [0,0,0] is the ground. Shapes join when they touch or overlap. A shape with cut set to true is removed from everything before it in the list. Make cuts a little longer than the part they go through. To change an object, send the whole list again.",
  parameters: { type: "object", properties: { title: { type: "string", description: "What it is" }, parts: { type: "array", description: 'The shapes in order. Example, a plate with a hole: [{"shape":"box","width":60,"depth":40,"height":5,"at":[0,0,0]},{"shape":"cylinder","diameter":8,"height":7,"at":[20,0,-1],"cut":true}]', items: { type: "object", properties: {
    shape: { type: "string", enum: shapes, description: "tube is a hollow cylinder, ring is a doughnut, prism has equal sides, outline is a flat drawing made thick, lathe is a profile turned around the z axis" },
    width: num("x size of a box"), depth: num("y size of a box"), height: num("z size. A cut without a height goes all the way through"), diameter: num("Outer diameter"), top: num("Diameter at the top of a cone, 0 for a point"), wall: num("Wall of a tube, or thickness of a ring"), sides: num("Number of sides of a prism, or of a cone that should be a pyramid"), round: num("Radius of the upright edges of a box"),
    points: { type: "array", items: { type: "array", items: { type: "number" } }, description: "Corners as [x,y] for outline, or [distance from the middle,z] for lathe" },
    at: three("Where it stands: [x,y,z]"), turn: three("Degrees around x, y and z, about the point it stands on"), cut: { type: "boolean", description: "Remove this shape instead of adding it" } }, required: ["shape"] } } }, required: ["title", "parts"] } };

let kit: Promise<Awaited<ReturnType<typeof Module>>> | null = null;
export const load = () => (kit ??= Module({ wasmBinary: fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "manifold.wasm")) } as any).then((m) => { m.setup(); return m; }));

/** The list as models really send it: as text, under another name, or as one shape. */
export function readParts(v: unknown): any[] {
  if (typeof v === "string") { try { return readParts(JSON.parse(v.replace(/^```\w*\n|\n```\s*$/g, "").replace(/,\s*([}\]])/g, "$1"))); } catch (e) { if (e instanceof AppError) throw e; throw new AppError("parts isn't valid JSON. Send a list of shapes."); } }
  if (v && typeof v === "object" && !Array.isArray(v)) return readParts((v as any).parts ?? (v as any).shapes ?? [v]);
  if (!Array.isArray(v) || !v.length) throw new AppError("parts is empty. Send a list of shapes.");
  if (v.length > 200) throw new AppError("Use at most 200 shapes.");
  return v;
}
const FULL = 64;
export async function buildSolid(input: unknown) {
  const { Manifold, CrossSection } = await load(), parts = readParts(input), made: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(x: T) => { made.push(x); return x; };
  try {
    let whole: Manifold | null = null;
    parts.forEach((p, i) => {
      const word = String(p?.shape ?? p?.type ?? p?.kind ?? "").toLowerCase().trim(), kind = (shapes as readonly string[]).includes(word) ? (word as Shape) : alike[word], here = `Shape ${i + 1}${word ? ` (${word})` : ""}`;
      if (!kind) throw new AppError(`${here}: use one of ${shapes.join(", ")}.`);
      const read = (names: string[]) => { for (const n of names) { const x = p[n]; if (x !== undefined && x !== null && x !== "") { const y = Number(String(x).replace(/\s*mm$/, "")); if (!Number.isFinite(y)) throw new AppError(`${here}: ${n} has to be a number.`); return y; } } };
      const size = Array.isArray(p.size) ? p.size.map(Number) : p.size !== undefined ? [Number(p.size), Number(p.size), Number(p.size)] : [];
      const want = (name: string, ...names: string[]) => { const x = read([name, ...names]); if (x === undefined) throw new AppError(`${here}: ${name} is missing.`); if (x <= 0 || x > 5000) throw new AppError(`${here}: ${name} has to be more than 0 and at most 5000 mm.`); return x; };
      // A hole without a height goes all the way through what is there so far.
      let through: number | null = null;
      const tall = (...names: string[]) => {
        if (p.cut !== true || !whole || read(["height", ...names]) !== undefined || (p.turn ?? p.rotate ?? p.rotation)?.some?.(Number)) return want("height", ...names);
        const b = whole.boundingBox(); through = b.min[2] - 1;
        return b.max[2] - b.min[2] + 2;
      };
      const across = () => { const r = read(["radius", "r"]); return p.diameter === undefined && p.d === undefined && r !== undefined ? want("radius", "r") * 2 : want("diameter", "d", "width"); };
      const spot = (v: unknown, what: string): Vec3 => { const a = v === undefined || v === null ? [0, 0, 0] : Array.isArray(v) ? v : typeof v === "object" ? [(v as any).x ?? 0, (v as any).y ?? 0, (v as any).z ?? 0] : String(v).replace(/[[\]]/g, "").split(/[\s,]+/), n = [0, 1, 2].map((k) => Number(a[k] ?? 0)); if (n.some((x) => !Number.isFinite(x) || Math.abs(x) > 10000)) throw new AppError(`${here}: ${what} has to be three numbers, such as [0,0,10].`); return n as Vec3; };
      const drawing = (turned: boolean): CrossSection => {
        const pts = (Array.isArray(p.points) ? p.points : []).map((q: any) => (Array.isArray(q) ? [Number(q[0]), Number(q[1])] : [Number(q?.x ?? q?.r), Number(q?.y ?? q?.z)])) as [number, number][];
        if (pts.length < 3 || pts.length > 500 || pts.some((q) => q.some((x) => !Number.isFinite(x) || Math.abs(x) > 5000))) throw new AppError(`${here}: points needs at least three corners, such as [[0,0],[20,0],[10,15]].`);
        if (turned && pts.some((q) => q[0] < 0)) throw new AppError(`${here}: the first number of each point is the distance from the middle, so it can't be below 0.`);
        // Corners count as filled when they go around to the left, and models give them either way.
        const turnsLeft = pts.reduce((n, q, k) => { const o = pts[(k + 1) % pts.length]; return n + q[0] * o[1] - o[0] * q[1]; }, 0) > 0;
        return keep(new CrossSection([turnsLeft ? pts : pts.reverse()]));
      };
      let s: Manifold;
      if (kind === "box") {
        const [w, d, h] = size.length ? size.map((x: number, k: number) => { if (!(x > 0 && x <= 5000)) throw new AppError(`${here}: size has to be three numbers above 0.`); return x; }) : [want("width", "w", "length"), want("depth", "d", "width"), tall("h", "thickness")];
        const round = Math.min(read(["round", "radius"]) ?? 0, Math.min(w, d) / 2 - 0.01);
        s = keep(Manifold.extrude(round > 0 ? keep(keep(CrossSection.square([w - 2 * round, d - 2 * round], true)).offset(round, "Round", 2, FULL)) : keep(CrossSection.square([w, d], true)), h));
      } else if (kind === "sphere") { const r = across() / 2; s = keep(keep(Manifold.sphere(r, FULL)).translate(0, 0, r)); }
      else if (kind === "ring") { const d = across(), t = want("wall", "thickness", "tube"); if (t * 2 >= d) throw new AppError(`${here}: wall has to be less than half the diameter.`); s = keep(Manifold.revolve(keep(keep(CrossSection.circle(t / 2, 32)).translate(d / 2 - t / 2, t / 2)), FULL)); }
      else if (kind === "outline") s = keep(Manifold.extrude(drawing(false), tall("h", "thickness")));
      else if (kind === "lathe") s = keep(Manifold.revolve(drawing(true), FULL));
      else {
        const d = across(), h = tall("h", "length", "depth", "thickness"), sides = kind === "prism" ? Math.round(read(["sides"]) ?? 6) : kind === "cone" ? Math.round(read(["sides"]) ?? (word === "pyramid" ? 4 : FULL)) : FULL;
        if (sides < 3 || sides > 128) throw new AppError(`${here}: sides has to be from 3 to 128.`);
        const top = kind === "cone" ? Math.max(0, read(["top", "top_diameter"]) ?? 0) : d;
        s = keep(Manifold.cylinder(h, d / 2, top / 2, sides));
        if (kind === "tube") { const wall = want("wall", "thickness"); if (wall * 2 >= d) throw new AppError(`${here}: wall has to be less than half the diameter.`); s = keep(s.subtract(keep(keep(Manifold.cylinder(h + 2, d / 2 - wall, d / 2 - wall, sides)).translate(0, 0, -1)))); }
      }
      const turn = spot(p.turn ?? p.rotate ?? p.rotation, "turn"), at = spot(p.at ?? p.position ?? p.pos ?? p.translate, "at");
      if (through !== null) at[2] = through;
      if (turn.some(Boolean)) s = keep(s.rotate(turn));
      s = keep(s.translate(at));
      const cut = p.cut === true || /^(true|cut|subtract|difference|remove|hole)$/i.test(String(p.cut ?? p.op ?? p.operation ?? ""));
      if (cut && !whole) throw new AppError(`${here}: there is nothing to cut yet. Put the shapes that are added first.`);
      whole = keep(!whole ? s.translate(0, 0, 0) : cut ? whole.subtract(s) : whole.add(s));
    });
    const solid = whole as Manifold | null;
    if (!solid || solid.isEmpty() || solid.status() !== "NoError") throw new AppError("Nothing is left of the object. Check the sizes and what is cut away.");
    const loose = solid.decompose(); loose.forEach(keep);
    const box = solid.boundingBox(), down = keep(solid.translate(0, 0, -box.min[2])), mesh = down.getMesh();
    return { stl: toStl(mesh.vertProperties, mesh.triVerts, mesh.numProp), size: [0, 1, 2].map((k) => Math.round((box.max[k] - box.min[k]) * 100) / 100) as [number, number, number], volume: solid.volume() / 1000, pieces: loose.filter((l) => l.volume() > 0.001).length };
  } finally { for (const m of made) m.delete(); }
}
/** The binary STL format, which every slicer reads. */
function toStl(v: Float32Array, t: Uint32Array, step: number) {
  const n = t.length / 3, out = Buffer.alloc(84 + n * 50);
  out.write("Made with LocAI"); out.writeUInt32LE(n, 80);
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [0, 1, 2].map((k) => { const p = t[i * 3 + k] * step; return [v[p], v[p + 1], v[p + 2]]; });
    const u = b.map((x, k) => x - a[k]), w = c.map((x, k) => x - a[k]), m = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], long = Math.hypot(...m) || 1;
    [...m.map((x) => x / long), ...a, ...b, ...c].forEach((x, k) => out.writeFloatLE(x, 84 + i * 50 + k * 4));
  }
  return out;
}
export async function makeSolid(a: any): Promise<{ solid: SolidView; text: string }> {
  const title = String(a.title ?? "").trim().slice(0, 120) || "3D model", s = await buildSolid(a.parts ?? a.shapes);
  const name = `${title.replace(/[\\/:*?"<>|\s]+/g, " ").trim().slice(0, 60) || "model"}.stl`, m = saveMedia(s.stl, "model/stl", name);
  return { solid: { title, url: m.url, name, size: s.size, volume: Math.round(s.volume * 10) / 10 }, text: `The model is ready and the user can already see it and save it as ${name}. It is ${s.size.join(" x ")} mm (width x depth x height).${s.pieces > 1 ? ` It is in ${s.pieces} separate pieces that don't touch. If it should be one object, move the shapes so that they overlap and send the whole list again.` : ""}` };
}
