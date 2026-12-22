// 3D scenes: where they are kept, how they change and how each change is undone. The person and the models use the same changes.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { unzipSync, zipSync } from "fflate";
import type { Manifold } from "manifold-3d";
import { edit, flip as turnAround, mergeFlat, type Edit } from "../scene/edit.ts";
import { emptyDoc, find, freeName, metres, MOST_THINGS, moveInto, own, readDoc, readSkin, readV3, topmost, usualSkin, withInside, world, type Doc, type Skin, type Thing, type Unit } from "../scene/doc.ts";
import { fromGlb, fromObj, fromStl, to3mf, toGlb, toObj, toStl, type Brought, type Out, type Source } from "../scene/files.ts";
import { decompose, det, inverse, neat, put, same, times, type M4, type V3 } from "../scene/math.ts";
import { bounds, checkMesh, clean, isClosed, triangles, type Mesh } from "../scene/mesh.ts";
import { drawPattern, PATTERN_SIZE } from "../scene/pattern.ts";
import { names, readShape, shapeMesh } from "../scene/shapes.ts";
import { creationFile } from "./create.ts";
import { AppError, announce, db, dir, errText, newId, notFound } from "./core.ts";
import { sendToTrash } from "./files.ts";
import { load } from "./solid.ts";

const KEEP = 200;
const folder = (kind: "meshes" | "pictures" | "small") => dir("scenes", kind);
const stamp = (b: Buffer | string) => createHash("sha256").update(b).digest("hex").slice(0, 16);

// Meshes never change once they are kept, so a step back only needs their names.
const kept = new Map<string, Mesh>();
const remember = (id: string, m: Mesh) => { kept.delete(id); kept.set(id, m); while (kept.size > 80) kept.delete(kept.keys().next().value!); return m; };
export const meshFile = (id: string) => { if (!/^[a-f0-9]{16}$/.test(id)) throw notFound("That shape"); const f = path.join(folder("meshes"), `${id}.json`); if (!fs.existsSync(f)) throw notFound("That shape"); return f; };
export const getMesh = (id: string): Mesh => { const had = kept.get(id); return remember(id, had ?? JSON.parse(fs.readFileSync(meshFile(id), "utf8"))); };
export function keepMesh(m: Mesh) {
  const text = JSON.stringify({ ...m, p: m.p.map((x) => Math.round(x * 1e6) / 1e6) }), id = stamp(text), f = path.join(folder("meshes"), `${id}.json`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, text);
  remember(id, JSON.parse(text)); return id;
}
export const meshOf = (t: Thing): Mesh | null => (t.mesh ? getMesh(t.mesh) : t.shape ? shapeMesh(t.shape) : null);

export function keepPicture(b: Buffer) {
  const kind = b.subarray(0, 4).toString("hex") === "89504e47" ? "png" : b[0] === 0xff && b[1] === 0xd8 ? "jpg" : b.subarray(8, 12).toString() === "WEBP" ? "webp" : "";
  if (!kind) throw new AppError("Use a PNG, JPEG or WebP picture.");
  if (b.length > 40e6) throw new AppError("That picture is too large.");
  const id = `${stamp(b)}.${kind}`, f = path.join(folder("pictures"), id); if (!fs.existsSync(f)) fs.writeFileSync(f, b); return { id };
}
export const pictureFromCreation = (id: string) => keepPicture(fs.readFileSync(creationFile(id)));
const mimes: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
export const pictureFile = (id: string) => { if (!/^[a-f0-9]{16}\.(png|jpg|webp)$/.test(id)) throw notFound("That picture"); return { file: path.join(folder("pictures"), id), mime: mimes[id.split(".")[1]] }; };
export function toPng(rgba: Uint8Array, w: number, h: number) {
  const raw = Buffer.alloc((w * 4 + 1) * h), chunk = (type: string, d: Buffer) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(type, 4); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; }, head = Buffer.alloc(13);
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const source: Source = { mesh: meshOf, picture: (s) => { if (s.pattern) return { data: toPng(drawPattern(s.pattern.kind, s.color, s.pattern.other), PATTERN_SIZE, PATTERN_SIZE), mime: "image/png" }; if (!s.picture) return null; const p = pictureFile(s.picture); return fs.existsSync(p.file) ? { data: fs.readFileSync(p.file), mime: p.mime } : null; } };

const row = (id: string) => { const r = db.prepare("SELECT * FROM scenes WHERE id=?").get(id) as any; if (!r) throw notFound("That scene"); return r; };
export const getDoc = (id: string): Doc => JSON.parse(row(id).doc);
export const sceneName = (id: string): string => row(id).name;
export const hasScene = (id: unknown) => typeof id === "string" && !!db.prepare("SELECT 1 FROM scenes WHERE id=?").get(id);
export const listScenes = () => (db.prepare("SELECT id,name,doc,updated FROM scenes ORDER BY updated DESC").all() as any[]).map(({ doc, ...s }) => ({ ...s, things: JSON.parse(doc).things.length, small: fs.statSync(path.join(folder("small"), `${s.id}.png`), { throwIfNoEntry: false })?.mtimeMs ?? 0 }));
export function getScene(id: string) {
  const r = row(id), steps = db.prepare("SELECT n,label,who,at FROM scene_steps WHERE scene=? ORDER BY n").all(id) as any[];
  return { id, name: r.name, doc: JSON.parse(r.doc) as Doc, step: r.step as number, steps };
}
export function createScene(b: { name?: string; unit?: Unit; doc?: Doc }) {
  const id = newId(), doc = b.doc ?? emptyDoc(b.unit && b.unit in metres ? b.unit : "m"), now = Date.now();
  db.prepare("INSERT INTO scenes(id,name,doc,step,created,updated) VALUES(?,?,?,0,?,?)").run(id, String(b.name || "New scene").trim().slice(0, 80) || "New scene", JSON.stringify(doc), now, now);
  db.prepare("INSERT INTO scene_steps(scene,n,label,who,doc,at) VALUES(?,0,'Start','',?,?)").run(id, JSON.stringify(doc), now);
  announce("scenes"); return { id };
}
export function renameScene(id: string, name: string) { row(id); if (!name.trim()) throw new AppError("Give the scene a name."); db.prepare("UPDATE scenes SET name=? WHERE id=?").run(name.trim().slice(0, 80), id); announce("scenes"); announce("scene", { id }); }
export function copyScene(id: string) { const r = row(id), c = createScene({ name: `${r.name} copy`, doc: JSON.parse(r.doc) }); try { fs.copyFileSync(path.join(folder("small"), `${id}.png`), path.join(folder("small"), `${c.id}.png`)); } catch { /* It gets a picture when it is opened. */ } return c; }
/** A GLB copy goes to the recycle bin first, so that a scene deleted by mistake can be opened again. */
export async function deleteScene(id: string) {
  const d: Doc = JSON.parse(row(id).doc);
  if (d.things.some((t) => t.mesh || t.shape)) { const [f] = makeFiles(id, "glb"), at = path.join(dir("scenes", "deleted"), f.name); fs.writeFileSync(at, f.data); await sendToTrash(at); }
  db.prepare("DELETE FROM scenes WHERE id=?").run(id); fs.rmSync(path.join(folder("small"), `${id}.png`), { force: true }); sweep(); announce("scenes");
}
export const smallFile = (id: string) => { row(id); return path.join(folder("small"), `${id}.png`); };
export function keepSmall(id: string, b: Buffer) { if (b.subarray(0, 4).toString("hex") !== "89504e47") throw new AppError("That isn't a picture."); fs.writeFileSync(smallFile(id), b); }
/** Removes meshes and pictures that no scene and no step back needs. What is newer than an hour may still be on its way into a scene. */
function sweep() {
  const used = new Set<string>();
  for (const r of db.prepare("SELECT doc FROM scene_steps").iterate() as any) for (const [x] of r.doc.matchAll(/[a-f0-9]{16}(\.(png|jpg|webp))?/g)) used.add(x);
  for (const kind of ["meshes", "pictures"] as const) for (const f of fs.readdirSync(folder(kind))) if (!used.has(kind === "meshes" ? f.replace(".json", "") : f) && Date.now() - fs.statSync(path.join(folder(kind), f)).mtimeMs > 3600e3) fs.rmSync(path.join(folder(kind), f), { force: true });
}

export type Change =
  | { op: "add"; things: any[] } | { op: "place"; list: { id: string; at?: V3; turn?: V3; scale?: V3 }[] } | { op: "set"; ids: string[]; name?: string; hidden?: boolean; locked?: boolean; smooth?: number; fit?: boolean; shape?: any }
  | { op: "remove"; ids: string[] } | { op: "copy"; ids: string[]; by?: V3; count?: number } | { op: "group"; ids: string[]; name?: string } | { op: "ungroup"; ids: string[] } | { op: "into"; ids: string[]; into?: string }
  | { op: "skin"; skin: any; ids?: string[]; faces?: number[] } | { op: "wear"; ids: string[]; skin: string; faces?: number[] } | { op: "unskin"; id: string } | { op: "look"; ids: string[]; look: any; faces?: number[] } | { op: "fit"; id: string; size: V3 }
  | ({ op: "edit"; id: string; was?: string } & Edit) | { op: "combine"; ids: string[]; how: How } | { op: "bake"; ids: string[] } | { op: "ground"; ids: string[] } | { op: "mirror"; ids: string[]; axis: number } | { op: "unit"; unit: Unit };
export type How = "join" | "cut" | "common" | "attach";
interface Result { made: string[]; pick?: { id: string; mode: string; pick: (number | string)[] } }

const get = (d: Doc, id: string) => { const t = find(d, id); if (!t) throw new AppError("That object isn't in the scene any more."); return t; };
const need = (d: Doc, ids: unknown) => { if (!Array.isArray(ids) || !ids.length) throw new AppError("Choose an object first."); return ids.map((i) => get(d, String(i))); };
/** Turns a basic shape into points that can be edited one by one. */
function loosen(t: Thing): Mesh { const m = meshOf(t); if (!m) throw new AppError(`"${t.name}" is a group, so it has no shape of its own.`); return m; }
const setMesh = (t: Thing, m: Mesh) => { t.mesh = keepMesh(m); delete t.shape; };
function putSkin(d: Doc, t: Thing, skin: string, faces?: number[]) {
  if (!faces?.length) { if (t.mesh) { const m = getMesh(t.mesh); if (m.m) { const { m: _, ...plain } = m; setMesh(t, plain); } } t.skins = [skin]; return; }
  const m = loosen(t), list = t.skins?.length ? [...t.skins] : [""]; let s = list.indexOf(skin); if (s < 0) s = list.push(skin) - 1;
  setMesh(t, edit(m, { do: "slot", mode: "faces", pick: faces, slot: s }).mesh); t.skins = list;
}
/** Gives a thing a color and finish of its own. Things that look alike share one material. */
function wearLook(d: Doc, t: Thing, look: any, faces?: number[]) {
  const old = d.skins.find((s) => s.id === t.skins?.[0]), x = { ...readSkin({ ...look, name: undefined }, { ...(old ?? usualSkin), name: undefined }), auto: true as const }, key = (s: any) => JSON.stringify([s.color, s.rough, s.metal, s.glow, s.clear, s.tile, s.picture, s.pattern]);
  let s = d.skins.find((q) => q.auto && key(q) === key(x));
  if (!s) { const want = String(look.name || (/^[a-z][a-z -]{1,30}$/i.test(String(look.color)) ? look.color : x.pattern?.kind || t.name)).trim().slice(0, 40), name = want[0].toUpperCase() + want.slice(1); let n = name, i = 2; while (d.skins.some((q) => q.name.toLowerCase() === n.toLowerCase())) n = `${name} ${i++}`; s = { ...x, id: newId(), name: n }; d.skins.push(s); }
  putSkin(d, t, s.id, faces);
}
const tidySkins = (d: Doc) => { const worn = new Set(d.things.flatMap((t) => t.skins || [])); d.skins = d.skins.filter((s) => !s.auto || worn.has(s.id)); };
const thingBounds = (d: Doc, ids: string[]) => { const all = withInside(d, ids), min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity]; for (const t of d.things) if (all.has(t.id)) { const m = meshOf(t); if (!m) continue; const w = world(d, t.id), b = bounds(m, (v) => put(w, v)); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); } } return min[0] === Infinity ? null : { min, max }; };
/** The box around some things, or around everything, where they stand in the scene. */
export const sizeOf = (d: Doc, ids?: string[]) => thingBounds(d, ids ?? d.things.map((t) => t.id));

function change(d: Doc, c: Change, r: Result): void {
  switch (c.op) {
    case "add": {
      if (!Array.isArray(c.things) || !c.things.length) throw new AppError("Say what to add.");
      if (d.things.length + c.things.length > MOST_THINGS) throw new AppError(`A scene can hold ${MOST_THINGS} objects.`);
      for (const x of c.things) {
        const shape = x.shape ? readShape(x.shape) : undefined, t: Thing = { id: /^[a-f0-9]{16}$/.test(x.id) && !find(d, x.id) ? x.id : newId(), name: freeName(d, String(x.name || (shape ? names[shape.kind] : "Group"))), at: readV3(x.at, "at", [0, 0, 0]), turn: readV3(x.turn, "turn", [0, 0, 0]), scale: readV3(x.scale, "scale", [1, 1, 1]), ...(shape ? { shape } : x.mesh ? { mesh: keepMesh(checkMesh(getMesh(String(x.mesh)))) } : {}), ...(x.in ? { in: get(d, String(x.in)).id } : {}), ...(x.skin && d.skins.some((s) => s.id === x.skin) ? { skins: [String(x.skin)] } : {}) };
        d.things.push(t); r.made.push(t.id);
        if (x.look && (t.shape || t.mesh)) wearLook(d, t, x.look);
      }
      return;
    }
    case "place": for (const x of c.list || []) { const t = get(d, x.id); t.at = readV3(x.at, "Place", t.at); t.turn = readV3(x.turn, "Turn", t.turn); t.scale = readV3(x.scale, "Size", t.scale); if (t.scale.some((s) => s === 0)) throw new AppError("A size can't be 0."); } return;
    case "set": for (const t of need(d, c.ids)) {
      if (c.name !== undefined) t.name = freeName(d, String(c.name), t.id);
      for (const k of ["hidden", "locked", "fit"] as const) if (c[k] !== undefined) { if (c[k]) t[k] = true; else delete t[k]; }
      if (c.smooth !== undefined) t.smooth = Math.max(0, Math.min(180, Number(c.smooth) || 0));
      if (c.shape) { if (!t.shape) throw new AppError("This shape was edited by hand, so it has no numbers any more."); t.shape = readShape({ ...t.shape, ...c.shape }); }
    } return;
    case "remove": { need(d, c.ids); const gone = withInside(d, c.ids); d.things = d.things.filter((t) => !gone.has(t.id)); return; }
    case "copy": {
      need(d, c.ids); const by = readV3(c.by, "by", [0, 0, 0]), n = Math.max(1, Math.min(500, Math.round(c.count ?? 1))), top = topmost(d, c.ids), all = d.things.filter((t) => withInside(d, top).has(t.id));
      if (d.things.length + all.length * n > MOST_THINGS) throw new AppError(`A scene can hold ${MOST_THINGS} objects.`);
      for (let i = 1; i <= n; i++) { const to = new Map(all.map((t) => [t.id, newId()])); for (const t of all) { const x: Thing = structuredClone(t); x.id = to.get(t.id)!; if (x.in && to.has(x.in)) x.in = to.get(x.in); x.name = freeName(d, t.name); if (top.includes(t.id)) { x.at = neat([t.at[0] + by[0] * i, t.at[1] + by[1] * i, t.at[2] + by[2] * i]); r.made.push(x.id); } d.things.push(x); } }
      return;
    }
    case "group": {
      const ids = topmost(d, need(d, c.ids).map((t) => t.id)), b = thingBounds(d, ids), first = get(d, ids[0]), into = ids.every((i) => get(d, i).in === first.in) ? first.in : undefined;
      const g: Thing = { id: newId(), name: freeName(d, c.name || "Group"), at: b ? neat([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2]]) : [0, 0, 0], turn: [0, 0, 0], scale: [1, 1, 1] };
      d.things.push(g); if (into) moveInto(d, g, into); ids.forEach((i) => moveInto(d, get(d, i), g.id)); r.made.push(g.id); return;
    }
    case "ungroup": for (const g of need(d, c.ids)) { for (const t of d.things.filter((x) => x.in === g.id)) { moveInto(d, t, g.in); r.made.push(t.id); } if (!g.shape && !g.mesh) d.things = d.things.filter((t) => t !== g); } return;
    case "into": { if (c.into) { get(d, c.into); if (withInside(d, c.ids).has(c.into)) throw new AppError("An object can't go inside itself."); } for (const t of need(d, c.ids)) moveInto(d, t, c.into); return; }
    case "skin": {
      let s = c.skin?.id ? d.skins.find((x) => x.id === c.skin.id) : undefined;
      if (c.skin?.id && !s) throw new AppError("That material is gone.");
      if (s) { const n = readSkin(c.skin, s); delete s.picture; delete s.pattern; Object.assign(s, n); } else { const n = readSkin(c.skin ?? {}, usualSkin); let i = 2; const base = n.name; while (d.skins.some((x) => x.name.toLowerCase() === n.name.toLowerCase())) n.name = `${base} ${i++}`; s = { id: newId(), ...n }; d.skins.push(s); }
      if (s.picture && !fs.existsSync(pictureFile(s.picture).file)) throw new AppError("That picture is gone.");
      if (c.ids?.length) for (const t of need(d, c.ids)) if (t.mesh || t.shape) putSkin(d, t, s.id, c.faces);
      r.made.push(s.id); return;
    }
    case "wear": if (c.skin && !d.skins.some((s) => s.id === c.skin)) throw new AppError("That material is gone."); for (const t of need(d, c.ids)) if (t.mesh || t.shape) putSkin(d, t, c.skin, c.faces); return;
    case "look": { for (const t of need(d, c.ids)) if (t.mesh || t.shape) wearLook(d, t, c.look, c.faces); tidySkins(d); return; }
    case "fit": {
      const t = get(d, c.id), m = loosen(t), b = bounds(m), size = readV3(c.size, "Size", [1, 1, 1]).map(Math.abs) as V3;
      if (t.shape?.kind === "box") { t.shape = readShape({ ...t.shape, width: size[0] || t.shape.width, depth: size[1] || t.shape.depth, height: size[2] || t.shape.height }); t.scale = [1, 1, 1]; return; }
      t.scale = neat([0, 1, 2].map((k) => { const w = b.max[k] - b.min[k]; return w > 1e-9 && size[k] > 0 ? size[k] / w : t.scale[k]; }) as V3); return;
    }
    case "unskin": d.skins = d.skins.filter((s) => s.id !== c.id); for (const t of d.things) if (t.skins) t.skins = t.skins.map((s) => (s === c.id ? "" : s)); return;
    case "edit": {
      const t = get(d, c.id); if (c.was !== undefined && c.was !== (t.mesh ?? JSON.stringify(t.shape))) throw new AppError("The shape has changed since then. Pick the parts again.");
      const e = edit(loosen(t), c); setMesh(t, e.mesh); r.pick = { id: t.id, mode: e.mode, pick: e.pick }; return;
    }
    case "bake": for (const t of need(d, c.ids)) { const m = loosen(t), s = own({ at: [0, 0, 0], turn: [0, 0, 0], scale: t.scale }), p: number[] = []; for (let i = 0; i < m.p.length; i += 3) p.push(...put(s, [m.p[i], m.p[i + 1], m.p[i + 2]])); setMesh(t, det(s) < 0 ? turnAround({ ...m, p }, null) : { ...m, p }); for (const x of d.things) if (x.in === t.id) Object.assign(x, decompose(times(s, own(x)))); t.scale = [1, 1, 1]; } return;
    case "ground": for (const id of topmost(d, need(d, c.ids).map((t) => t.id))) { const t = get(d, id), b = thingBounds(d, [id]); if (!b) continue; const w = world(d, id); w[14] -= b.min[2]; Object.assign(t, decompose(times(inverse(world(d, t.in)), w))); } return;
    case "mirror": { const k = [0, 1, 2].includes(c.axis) ? c.axis : 0, before = d.things.length; change(d, { op: "copy", ids: c.ids }, r); const f: M4 = [...same]; f[k * 5] = -1; for (const id of r.made) { const t = get(d, id); Object.assign(t, decompose(times(inverse(world(d, t.in)), times(f, world(d, id))))); } if (d.things.length === before) throw new AppError("Nothing was copied."); return; }
    case "unit": if (!(c.unit in metres)) throw new AppError("Choose metres, centimetres or millimetres."); d.unit = c.unit; return;
    case "combine": throw new AppError("Joining shapes can't be mixed with other changes.");
  }
  throw new AppError("LocAI doesn't know that change.");
}

/** Joins or cuts closed shapes. Every face remembers where it came from, so colors stay and flat sides stay whole. */
async function combine(d: Doc, c: Extract<Change, { op: "combine" }>, r: Result) {
  const list = need(d, c.ids).filter((t) => t.mesh || t.shape), [first, ...rest] = list; if (!rest.length) throw new AppError("Choose two or more shapes. The first one is the one that stays.");
  const back = inverse(world(d, first.id)), skins: string[] = [], slotOf = (t: Thing, s: number) => { const id = t.skins?.[s] ?? t.skins?.[0] ?? ""; let i = skins.indexOf(id); if (i < 0) i = skins.push(id) - 1; return i; };
  const parts = list.map((t) => { const m = loosen(t), to = times(back, world(d, t.id)), p: number[] = []; for (let i = 0; i < m.p.length; i += 3) p.push(...put(to, [m.p[i], m.p[i + 1], m.p[i + 2]])); const s = m.f.map((_, i) => slotOf(t, m.m?.[i] ?? 0)), x: Mesh = { p, f: m.f, m: s, ...(m.uv ? { uv: m.uv } : {}) }; return { t, mesh: det(to) < 0 ? turnAround(x, null) : x }; });
  let out: Mesh;
  if (c.how === "attach") { out = { p: [], f: [], m: [], uv: [] }; for (const { mesh } of parts) { const n = out.p.length / 3; for (const x of mesh.p) out.p.push(x); mesh.f.forEach((f, i) => { out.f.push(f.map((a) => a + n)); out.m!.push(mesh.m![i]); out.uv!.push(mesh.uv?.[i] ?? null); }); } out = clean(out).mesh; }
  else {
    if (!["join", "cut", "common"].includes(c.how)) throw new AppError("Choose join, cut or common.");
    for (const { t, mesh } of parts) if (!isClosed(mesh)) throw new AppError(`"${t.name}" has an opening, so it isn't solid. Close it first with "Fill opening", or attach the shapes instead.`);
    const { Manifold, Mesh: Kit } = await load(), slots: number[] = [], made: { delete(): void }[] = [];
    try {
      const solids = parts.map(({ t, mesh }) => {
        const tri: number[] = [], ids: number[] = []; mesh.f.forEach((f, i) => { const id = slots.push(mesh.m![i]) - 1; for (const x of triangles(mesh, f)) { tri.push(f[x[0]], f[x[1]], f[x[2]]); ids.push(id); } });
        try { const s = new Manifold(new Kit({ numProp: 3, vertProperties: new Float32Array(mesh.p), triVerts: new Uint32Array(tri), faceID: new Uint32Array(ids) })); made.push(s); if (s.volume() < 0) throw new Error(); return s; } catch { throw new AppError(`"${t.name}" isn't a sound solid. Try "Fix sides" on it, or attach the shapes instead.`); }
      });
      const all: Manifold = c.how === "join" ? Manifold.union(solids) : c.how === "cut" ? Manifold.difference(solids) : Manifold.intersection(solids); made.push(all);
      if (all.isEmpty()) throw new AppError(c.how === "common" ? "These shapes don't overlap, so nothing would be left." : "Nothing would be left of the shape.");
      const g = all.getMesh(), p: number[] = [], to = Array.from({ length: g.numVert }, (_, i) => i); for (let i = 0; i < g.numVert; i++) p.push(g.vertProperties[i * g.numProp], g.vertProperties[i * g.numProp + 1], g.vertProperties[i * g.numProp + 2]); g.mergeFromVert?.forEach((v: number, i: number) => { to[v] = g.mergeToVert[i]; });
      const f = Array.from({ length: g.numTri }, (_, i) => [0, 1, 2].map((k) => to[g.triVerts[i * 3 + k]])), from = Array.from(g.faceID);
      out = mergeFlat({ p, f, m: from.map((x) => slots[x] ?? 0) }, (a, b) => from[a] === from[b]);
    } finally { for (const m of made) m.delete(); }
  }
  setMesh(first, checkMesh(out)); first.skins = skins; delete first.fit; if (c.how === "attach" && parts[0].t.fit) first.fit = true;
  const gone = new Set(rest.map((t) => t.id)); for (const t of d.things) if (t.in && gone.has(t.in) && !gone.has(t.id)) moveInto(d, t, first.in);
  d.things = d.things.filter((t) => !gone.has(t.id)); r.made.push(first.id);
}

const recent = new Map<string, { key: string; at: number; n: number }>();
const line = new Map<string, Promise<unknown>>();
/** Makes some changes as one step. Changes to one scene wait for each other. A key joins quick changes of the same kind, such as those of a slider. */
export function applyChanges(id: string, list: Change[], label: string, who = "", key = ""): Promise<Result & { step: number }> {
  const work = (line.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const r = row(id), d: Doc = JSON.parse(r.doc), out: Result = { made: [] };
    if (!Array.isArray(list) || !list.length) throw new AppError("There is nothing to change.");
    try { for (const c of list) if (c.op === "combine") await combine(d, c, out); else change(d, c, out); } catch (e) { throw e instanceof AppError ? e : new AppError(errText(e)); }
    // Someone may have deleted the scene, or stepped back in it, while shapes were being joined.
    if (row(id).step !== r.step) throw new AppError("The scene changed while this was being worked out. Try it again.");
    return { ...out, step: commit(id, r.step, d, label, who, key) };
  });
  line.set(id, work); return work;
}
function commit(id: string, step: number, d: Doc, label: string, who: string, key = "") {
  const doc = JSON.stringify(d), now = Date.now(), last = recent.get(id), joins = !!key && last?.key === key && last.n === step && now - last.at < 1500, n = joins ? step : step + 1;
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM scene_steps WHERE scene=? AND n>=?").run(id, n);
    db.prepare("INSERT INTO scene_steps(scene,n,label,who,doc,at) VALUES(?,?,?,?,?,?)").run(id, n, label.slice(0, 120), who.slice(0, 80), doc, now);
    db.prepare("DELETE FROM scene_steps WHERE scene=? AND n<?").run(id, n - KEEP);
    db.prepare("UPDATE scenes SET doc=?, step=?, updated=? WHERE id=?").run(doc, n, now, id);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  recent.set(id, { key, at: now, n });
  if (n % 50 === 0) sweep();
  announce("scene", { id, step: n, who }); return n;
}
/** Goes to any step, back or forward. */
export function goToStep(id: string, n: number) {
  row(id); const s = db.prepare("SELECT doc,label,who FROM scene_steps WHERE scene=? AND n=?").get(id, n) as any; if (!s) throw new AppError("There is nothing more to undo or redo.");
  db.prepare("UPDATE scenes SET doc=?, step=?, updated=? WHERE id=?").run(s.doc, n, Date.now(), id); recent.delete(id);
  announce("scene", { id, step: n }); return { step: n };
}
export const undo = (id: string) => goToStep(id, row(id).step - 1);
export const redo = (id: string) => goToStep(id, row(id).step + 1);
export const stepLabel = (id: string) => { const r = row(id); return db.prepare("SELECT label,who FROM scene_steps WHERE scene=? AND n=?").get(id, r.step) as { label: string; who: string }; };

export const opens = ["glb", "gltf", "obj", "stl", "zip"];
/** Reads a 3D file. beside finds the other files that belong to it. */
export function readModel(name: string, b: Buffer, unit: Unit, beside: (n: string) => Uint8Array | null = () => null): Brought {
  const ext = name.split(".").pop()!.toLowerCase(), base = path.basename(name).replace(/\.\w+$/, "").slice(0, 60) || "Model";
  try {
    if (ext === "zip") {
      let room = 1.5e9; const files = unzipSync(b, { filter: (f) => (room -= f.originalSize) > 0 && !f.name.endsWith("/") }), all = Object.keys(files), main = ["glb", "gltf", "obj", "stl"].map((e) => all.find((n) => n.toLowerCase().endsWith(`.${e}`) && !n.includes("__MACOSX"))).find(Boolean);
      if (!main) throw new AppError("There is no GLB, glTF, OBJ or STL file in this zip.");
      return readModel(main, Buffer.from(files[main]), unit, (n) => { const x = all.find((f) => path.posix.basename(f).toLowerCase() === path.posix.basename(n.replace(/\\/g, "/")).toLowerCase()); return x ? files[x] : null; });
    }
    if (ext === "glb" || ext === "gltf") return fromGlb(b, unit, beside);
    if (ext === "stl") return fromStl(b, base, unit);
    if (ext === "obj") { const text = b.toString(), lib = text.match(/^\s*mtllib\s+(.+?)\s*$/m)?.[1], m = beside(lib || `${base}.mtl`); return fromObj(text, base, m && Buffer.from(m).toString(), beside); }
  } catch (e) { throw e instanceof AppError ? e : new AppError(e instanceof SyntaxError || e instanceof RangeError ? "This file is damaged or isn't a 3D file." : errText(e)); }
  throw new AppError(`LocAI can't open .${ext} files here. Use GLB, glTF, OBJ or STL.`);
}
export async function bringIn(id: string, name: string, x: Brought, who = "") {
  const skins = new Map<string, string>(), things = new Map<string, string>(), meshes = x.meshes.map(keepMesh), base = path.basename(name).replace(/\.\w+$/, "").slice(0, 60) || "Model", d = getDoc(id);
  if (d.things.length + x.things.length > MOST_THINGS) throw new AppError(`A scene can hold ${MOST_THINGS} objects.`);
  for (const { bytes, ...s } of x.skins) { const n = newId(); skins.set(s.id, n); let picture: string | undefined; try { picture = bytes && keepPicture(Buffer.from(bytes.data)).id; } catch { /* The color is still there. */ } d.skins.push({ ...readSkin({ ...s, ...(picture ? { picture } : {}) }), id: n } as Skin); }
  const top = x.things.filter((t) => !t.in), holder = top.length > 1 ? newId() : undefined;
  if (holder) d.things.push({ id: holder, name: freeName(d, base), at: [0, 0, 0], turn: [0, 0, 0], scale: [1, 1, 1] });
  for (const { made, ...t } of x.things) { const n = newId(); things.set(t.id, n); d.things.push({ ...t, id: n, name: freeName(d, !holder && !t.in && /^(object|node|mesh|scene)[_ ]?\d*$/i.test(t.name) ? base : t.name), ...(t.in ? { in: things.get(t.in) } : holder ? { in: holder } : {}), ...(made !== undefined ? { mesh: meshes[made] } : {}), ...(t.skins ? { skins: t.skins.map((s) => skins.get(s) ?? "") } : {}) }); }
  const step = commit(id, row(id).step, readDoc(d), `Opened ${path.basename(name)}`, who);
  return { step, made: holder ? [holder] : top.map((t) => things.get(t.id)!) };
}

export const saves = ["glb", "obj", "stl", "3mf"];
/** Makes the files for one kind of 3D file. OBJ comes as several. */
export function makeFiles(id: string, as: string, only?: string[]): Out[] {
  const r = row(id), d: Doc = JSON.parse(r.doc), pick = only?.length ? withInside(d, only) : undefined, name = String(r.name).replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").trim().slice(0, 60) || "Scene";
  if (!d.things.some((t) => (t.mesh || t.shape) && (!pick || pick.has(t.id)))) throw new AppError("There is nothing to save yet. Add a shape first.");
  try {
    if (as === "glb") return [{ name: `${name}.glb`, data: toGlb(d, source, pick) }];
    if (as === "stl") return [{ name: `${name}.stl`, data: toStl(d, source, pick) }];
    if (as === "3mf") return [{ name: `${name}.3mf`, data: to3mf(d, source, pick) }];
    if (as === "obj") return toObj(d, source, name.replace(/\s+/g, "_"), pick);
  } catch (e) { throw new AppError(errText(e)); }
  throw new AppError(`Use one of these: ${saves.join(", ")}.`);
}
export const oneFile = (files: Out[]) => (files.length === 1 ? files[0] : { name: files[0].name.replace(/\.\w+$/, ".zip"), data: zipSync(Object.fromEntries(files.map((f) => [f.name, f.data]))) });
