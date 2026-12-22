// What models can do in a 3D scene. Each call is one step that the person can undo. Objects go by their names, because small models lose track of codes.
import fs from "node:fs";
import path from "node:path";
import { edges, facesOn, normal, sides, type Mesh, type Side } from "../scene/mesh.ts";
import { add, dot, inverse, put, sub, type V3 } from "../scene/math.ts";
import { find, patterns, readV3, withInside, world, type Doc, type Thing } from "../scene/doc.ts";
import { kinds, numbers, type Kind } from "../scene/shapes.ts";
import { allowedPath } from "./access.ts";
import { AppError, db, newId } from "./core.ts";
import { applyChanges, bringIn, createScene, getDoc, hasScene, listScenes, makeFiles, meshOf, opens, readModel, saves, sceneName, sizeOf, stepLabel, undo, type Change } from "./scenes.ts";
import { alike, readParts } from "./solid.ts";
import type { ToolContext, ToolSpec } from "./tools.ts";

export interface SceneView { id: string; name: string }
export const sceneOf = (chat: string): string | null => { const s = (db.prepare("SELECT scene FROM chats WHERE id=?").get(chat) as any)?.scene; return hasScene(s) ? s : null; };
const tie = (chat: string, scene: string) => void db.prepare("UPDATE chats SET scene=? WHERE id=?").run(scene, chat);

export const wantsScene = /\b3d[ -]?(scene|world|room|page|level|editor|studio|screen|game)|\b(glb|gltf|low.?poly)\b|\b3d\b[^]{0,80}\bscene\b|\bscene\b[^]{0,80}\b3d\b/i;
const str = (description: string) => ({ type: "string", description }), num = (description: string) => ({ type: "number", description }), three = (description: string) => ({ type: "array", items: { type: "number" }, description });
const tool = (name: string, label: string, kind: ToolSpec["kind"], description: string, properties: any, required: string[] = []): ToolSpec => ({ name, label, kind, description, scene: true, hint: wantsScene, parameters: { type: "object", properties, required } });
const looks = { color: str("A word such as red or dark green, or a code such as #c8362f"), pattern: { type: "string", enum: [...patterns, "none"], description: "Texture drawn in the color" }, metal: num("0 for no metal, 1 for metal"), rough: num("0 is shiny, 1 is dull"), glow: num("0 for none, 1 or more for a lamp or fire"), clear: num("0 is solid, 0.7 looks like glass") };
const sizes = { width: num("x size of a box, sheet, ramp or stairs"), depth: num("y size of a box, sheet, ramp or stairs"), height: num("z size"), diameter: num("Width of a round shape"), top: num("Width at the top of a cone, 0 for a point"), wall: num("Wall of a tube, or thickness of a ring"), sides: num("Number of sides. 4 on a cone makes a pyramid"), round: num("Radius of the upright edges of a box") };
export const sceneTools: ToolSpec[] = [
  tool("scene_look", "Look at the scene", "scene", "List every object in the 3D scene with its place, size and color. Use it before you change things that you didn't just make.", { scene: str("Name of another saved scene to switch to. Leave out for the scene of this chat.") }),
  tool("scene_add", "Add to the scene", "scene", "Add objects to the 3D scene. Sizes are in metres unless the scene says otherwise, so a chair is about 0.9 high. x goes right, y goes back, z goes up. An object stands on the point given in at: the middle of its underside. So z is 0 for things on the ground, and a thing on a table 0.75 high has z 0.75. Build bigger things from several objects with clear names, such as Table top and Leg 1.",
    { objects: { type: "array", description: 'Example, a red ball on a wooden block: [{"name":"Block","shape":"box","width":1,"depth":1,"height":0.5,"at":[0,0,0],"color":"brown","pattern":"wood"},{"name":"Ball","shape":"sphere","diameter":0.4,"at":[0,0,0.5],"color":"red"}]', items: { type: "object", properties: { name: str("What it is"), shape: { type: "string", enum: kinds, description: "tube is hollow, ring is a doughnut, sheet is flat, outline is a flat drawing made thick, lathe is a profile turned around the z axis" }, ...sizes, points: { type: "array", items: { type: "array", items: { type: "number" } }, description: "Corners as [x,y] for outline, or [distance from the middle,z] for lathe" }, at: three("[x,y,z]"), turn: three("Degrees around x, y and z"), ...looks, inside: str("Name of a group or object that it belongs to and moves with"), cut_from: str("Name of an object to cut this shape out of, for holes and doorways. For a round hole use a cylinder; without a height it goes all the way through") }, required: ["name", "shape"] } } }, ["objects"]),
  tool("scene_change", "Change objects", "scene", "Move, turn, resize, recolor, rename or hide objects that are in the 3D scene. Only send what should change.", { objects: { type: "array", description: 'Example: [{"name":"Ball","color":"blue","move":[0,0,1]}]', items: { type: "object", properties: { name: str("Name of the object now"), at: three("New place [x,y,z]"), move: three("How far to move it from where it is, [x,y,z]"), turn: three("New turn in degrees around x, y and z"), times: num("Makes it this many times as large"), size: three("New size [width, depth, height]"), ...sizes, ...looks, rename: str("New name"), hide: { type: "boolean", description: "true hides it, false shows it" } }, required: ["name"] } } }, ["objects"]),
  tool("scene_do", "Arrange objects", "scene", "Delete, copy, group, join or cut whole objects in the 3D scene, or undo the last step.", { action: { type: "string", enum: ["delete", "copy", "group", "ungroup", "join", "cut", "overlap", "mirror", "to_ground", "undo"], description: "cut removes the other objects' shapes from the first one. join makes one shape of all. overlap keeps only what they share. mirror makes a copy on the other side of x = 0" }, names: { type: "array", items: { type: "string" }, description: "Names of the objects. For join, cut and overlap the first one stays" }, move: three("For copy: how far each copy is from the one before, [x,y,z]"), count: num("For copy: how many copies"), new_name: str("For group: its name") }, ["action"]),
  tool("scene_shape", "Shape an object", "scene", "Change the form of one object in the 3D scene.", { name: str("Name of the object"), action: { type: "string", enum: ["extrude", "inset", "bevel", "smooth", "subdivide", "thicken", "open", "color"], description: "extrude pulls a side out, or pushes it in with a number below 0. inset makes a smaller face inside a side, ready to extrude. bevel cuts or rounds edges. smooth rounds the whole object. subdivide adds detail. thicken hollows it out and leaves walls. open removes a side. color gives one side its own color" }, side: { type: "string", enum: [...Object.keys(sides), "all"], description: "Which side. front looks toward you" }, amount: num("How far, or how thick"), steps: num("For bevel: 1 is a flat cut, 4 is round. For smooth: how often, 1 to 3"), color: looks.color }, ["name", "action"]),
  tool("scene_save", "Save the scene as a file", "change", `Save the 3D scene as a file on the computer. Endings: ${saves.map((s) => `.${s}`).join(", ")}. Use .glb for other 3D programs and games, .3mf or .stl for printing.`, { path: str("File name such as house.glb, or a full path") }, ["path"]),
  tool("scene_open", "Open a 3D file", "look", `Bring a 3D file from the computer into the scene: ${opens.map((s) => `.${s}`).join(", ")}.`, { path: str("File name, or its full path") }, ["path"]),
];

const r2 = (n: number) => String(Math.round(n * 100) / 100 || 0), trio = (v: readonly number[]) => `[${v.map(r2).join(", ")}]`;
function describe(d: Doc, t: Thing) {
  const b = sizeOf(d, [t.id]), s = d.skins.find((x) => x.id === t.skins?.[0]), w = world(d, t.id);
  const form = t.shape?.kind ?? (t.mesh ? "edited shape" : "group");
  return `- ${t.name}: ${form}, at ${trio([w[12], w[13], w[14]])}${t.turn.some(Boolean) ? `, turned ${trio(t.turn)}` : ""}${b ? `, size ${trio(sub(b.max, b.min))}, from z ${r2(b.min[2])} to ${r2(b.max[2])}` : ""}${s ? `, ${s.auto ? "" : `${s.name} `}${s.color}${s.pattern ? ` ${s.pattern.kind}` : ""}` : ""}${t.in ? `, in ${find(d, t.in)?.name}` : ""}${t.hidden ? ", hidden" : ""}`;
}
const units = { m: "metres", cm: "centimetres", mm: "millimetres" };
export function describeScene(chat: string) {
  const id = sceneOf(chat); if (!id) return "";
  const d = getDoc(id), names = d.things.map((t) => t.name);
  return `This chat works on the 3D scene "${sceneName(id)}", which the user sees beside the chat. Sizes are in ${units[d.unit]}. ${names.length ? `It has ${names.length} ${names.length === 1 ? "object" : "objects"}: ${names.slice(0, 40).join(", ")}${names.length > 40 ? ", and more" : ""}.` : "It is empty."} To make or change anything in it, use the scene tools instead of describing the steps. The user can undo everything.`;
}
function list(d: Doc) {
  if (!d.things.length) return "The scene is empty.";
  const b = sizeOf(d);
  return `${d.things.length} ${d.things.length === 1 ? "object" : "objects"}, sizes in ${units[d.unit]}${b ? `, everything together from ${trio(b.min)} to ${trio(b.max)}` : ""}:\n${d.things.slice(0, 120).map((t) => describe(d, t)).join("\n")}${d.things.length > 120 ? `\n[${d.things.length - 120} more]` : ""}`;
}
/** Finds an object by its name, also when the model shortens it or writes it a little differently. */
function named(d: Doc, name: unknown): Thing {
  const plain = (s: string) => s.toLowerCase().replace(/[_\s-]+/g, " ").replace(/^(the|a|an) /, "").trim(), n = plain(String(name ?? "")), hit = d.things.find((t) => plain(t.name) === n);
  if (hit) return hit;
  const near = n ? d.things.filter((t) => plain(t.name).includes(n) || n.includes(plain(t.name))) : [];
  if (near.length === 1) return near[0];
  const which = near.length ? near : d.things;
  throw new AppError(`${near.length ? `Several objects fit "${name}"` : `There is no object called "${name}"`}. ${d.things.length ? `Use one of these names: ${which.slice(0, 40).map((t) => t.name).join(", ")}.` : "The scene is empty."}`);
}
const shapeWords: Record<string, Kind> = { ...alike, wedge: "ramp", slope: "ramp", plane: "sheet", floor: "sheet", ground: "sheet", quad: "sheet", stair: "stairs", steps: "stairs", pill: "capsule", egg: "sphere" };
const metres = { m: 1, cm: 0.01, mm: 0.001 };
/** A number, or one with a unit such as 80 cm, in the unit of the scene. */
const measure = (v: unknown, unit: Doc["unit"]) => { const [, n, u] = String(v).trim().match(/^(.*?)\s*(mm|cm|m)?$/i)!; return n.trim() ? Number(n) * (u ? metres[u.toLowerCase() as "m"] / metres[unit] : 1) : NaN; };
/** The shape in what a model sent, with the usual slips put right. */
export function readObject(x: any, i: number, unit: Doc["unit"] = "m") {
  if (!x || typeof x !== "object") throw new AppError(`Object ${i + 1} has to be written like {"name":"Block","shape":"box"}.`);
  const said = String(x.shape ?? x.type ?? x.kind ?? "").toLowerCase().trim();
  // A ring to cut with is nearly always meant as a round hole.
  const word = x.cut_from && (said === "ring" || said === "hole") && x.wall === undefined ? "cylinder" : said, kind = (kinds as readonly string[]).includes(word) ? (word as Kind) : shapeWords[word], here = `Object ${i + 1} (${x.name || word || "no name"})`;
  if (!kind) throw new AppError(`${here}: use one of these shapes: ${kinds.join(", ")}.`);
  const s: any = { kind }, size = Array.isArray(x.size) ? x.size.map((v: unknown) => measure(v, unit)) : x.size !== undefined && Number.isFinite(measure(x.size, unit)) ? Array(3).fill(measure(x.size, unit)) : [], read = (...n: string[]) => { for (const k of n) if (x[k] !== undefined && x[k] !== null && x[k] !== "") return measure(x[k], unit); };
  if (word === "pyramid") s.sides = 4;
  const r = read("radius", "r"), wide = read("diameter", "d") ?? (r !== undefined ? r * 2 : undefined) ?? (["box", "sheet", "ramp", "stairs"].includes(kind) ? undefined : read("width") ?? size[0]);
  for (const k of Object.keys(numbers[kind])) { const v = k === "diameter" ? wide : k === "width" ? read("width", "w", "length") ?? size[0] : k === "depth" ? read("depth", "d") ?? size[1] : k === "height" ? read("height", "h", "thickness", "length") ?? size[2] : k === "wall" ? read("wall", "thickness") : read(k); if (v !== undefined) { if (!Number.isFinite(v)) throw new AppError(`${here}: ${k} has to be a number.`); s[k] = v; } }
  // A hole without a depth goes all the way through.
  const through = !!x.cut_from && "height" in numbers[kind] && s.height === undefined; if (through) s.height = 1;
  // Someone who gives only one size means something with a sensible form, not 1 for the rest.
  const given = ["width", "depth", "height", "diameter"].filter((k) => s[k] !== undefined && !(through && k === "height"));
  if (given.length) for (const k of ["width", "depth", "height", "diameter"]) if (k in numbers[kind] && s[k] === undefined) { if (["cylinder", "cone", "tube", "prism"].includes(kind) || kind === "box" && given.length < 2 && size.length < 2) throw new AppError(`${here}: ${k} is missing.`); s[k] = s[given[0]]; }
  if ((kind === "tube" || kind === "ring") && s.wall === undefined && s.diameter) s.wall = s.diameter * (kind === "ring" ? 0.2 : 0.1);
  if (x.points !== undefined) s.points = typeof x.points === "string" ? JSON.parse(x.points) : x.points;
  return { shape: s, look: readLook(x), here, through };
}
/** Gives nothing when the model said nothing about how it looks. */
export function readLook(x: any) {
  const out: any = {}; for (const k of ["color", "metal", "rough", "glow", "clear", "tile"]) if (x[k] !== undefined && x[k] !== null && x[k] !== "") out[k] = typeof x[k] === "boolean" ? Number(x[k]) : x[k];
  if (x.colour !== undefined && out.color === undefined) out.color = x.colour;
  // These say how something looks without being a color.
  const word = String(out.color ?? "").toLowerCase().trim(); if (/^(none|null|default|transparent|clear|invisible|glass)$/.test(word)) { delete out.color; if (/^(transparent|clear|glass)$/.test(word)) out.clear ??= 0.7; }
  if (x.pattern !== undefined && x.pattern !== null && x.pattern !== "") out.pattern = x.pattern === "none" ? null : String(x.pattern).toLowerCase().replace(/^(checker(board|ed)?|check)$/, "checks").replace(/^(brick)$/, "bricks").replace(/^(plank|tile|stripe|dot)$/, "$1s");
  return Object.keys(out).length ? out : undefined;
}
export const objects = (a: any) => readParts(a.objects ?? a.object ?? a.parts ?? (a.name ? [a] : undefined));

/** Adds a list of objects written the way models write them. The ready-made scenes use it too. */
export async function addObjects(id: string, input: unknown, label: string, who = "") {
  const d = getDoc(id), byName = new Map<string, string>(), add: any[] = [], cuts: Change[] = [];
  const known = (n: unknown, here: string) => { const own = byName.get(String(n).toLowerCase().trim()); if (own) return own; try { return named(d, n).id; } catch (e) { throw new AppError(`${here}: ${(e as Error).message}`); } };
  readParts(input).forEach((x, i) => {
    const { shape, look, here, through } = readObject(x, i, d.unit), key = newId(), name = String(x.name || shape.kind);
    try { add.push({ id: key, name, shape, at: readV3(x.at ?? x.position ?? x.pos, "at", [0, 0, 0]), turn: readV3(x.turn ?? x.rotation ?? x.rotate, "turn", [0, 0, 0]), ...(look ? { look } : {}) }); } catch (e) { throw new AppError(`${here}: ${(e as Error).message}`); }
    const inside = x.inside ?? x.parent ?? x.group;
    // A place is always meant in the scene, so the object moves into its group afterwards.
    if (inside && String(inside).toLowerCase() !== name.toLowerCase()) cuts.push({ op: "into", ids: [key], into: known(inside, here) });
    if (through) { const from = known(x.cut_from, here), b = sizeOf(d, [from]), o = add.find((t) => t.id === from), low = b ? b.min[2] : o?.at[2] ?? 0, high = b ? b.max[2] : low + (o?.shape.height ?? o?.shape.diameter ?? 1), more = (high - low) * 0.05 || 0.01, t = add.at(-1); t.shape.height = high - low + more * 2; t.at = [t.at[0], t.at[1], low - more]; }
    if (x.cut_from) cuts.push({ op: "combine", how: "cut", ids: [known(x.cut_from, here), key] });
    if (!byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), key);
  });
  return applyChanges(id, [{ op: "add", things: add }, ...cuts], label, who);
}

/** Says when something hangs in the air, which small models don't notice by themselves. */
function floating(d: Doc, ids: string[]) {
  const boxes = d.things.filter((t) => t.shape || t.mesh).map((t) => ({ t, b: sizeOf(d, [t.id])! })), near = 0.02;
  return ids.flatMap((id) => { const x = boxes.find((q) => q.t.id === id); if (!x || x.b.min[2] < near) return []; return boxes.some((o) => o !== x && [0, 1, 2].every((k) => o.b.min[k] <= x.b.max[k] + near && o.b.max[k] >= x.b.min[k] - near)) ? [] : [x.t.name]; });
}
/** Small models think in millimetres and forget that a scene is in metres. */
const huge = (d: Doc, some: Thing[]) => { if (d.unit !== "m") return ""; const t = some.find((x) => { const b = sizeOf(d, [x.id]); return b && Math.max(...sub(b.max, b.min)) >= 100; }), b = t && sizeOf(d, [t.id]); return b ? `\nNote: ${t.name} is ${r2(Math.max(...sub(b.max, b.min)))} metres large, because sizes here are in metres. If you meant millimetres or centimetres, correct it with scene_change, such as "times": 0.001 or 0.01.` : ""; };
const after = (id: string, ids: string[], head: string) => { const d = getDoc(id), some = ids.map((i) => find(d, i)).filter(Boolean) as Thing[], air = floating(d, ids); return `${head}\n${some.slice(0, 40).map((t) => describe(d, t)).join("\n")}${huge(d, some)}${air.length ? `\nNote: ${air.slice(0, 8).join(", ")} ${air.length === 1 ? "touches" : "touch"} nothing and ${air.length === 1 ? "hangs" : "hang"} in the air. If that isn't meant, correct the place with scene_change.` : ""}`; };

/** Edges where two sides meet at a corner that can be seen. */
const sharp = (m: Mesh) => { const l = [...edges(m)].filter(([, f]) => f.length === 2 && dot(normal(m, m.f[f[0]]), normal(m, m.f[f[1]])) < 0.87).map(([k]) => k); if (!l.length) throw new AppError("This shape has no sharp edges to round."); return l; };
/** Small models often say the same step twice, as a new place and as a distance. Only one of them counts then. */
export const goes = (now: V3, at?: V3, move?: V3): V3 => (!at ? add(now, move ?? [0, 0, 0]) : move && at.every((v, k) => Math.abs(v - now[k]) < 1e-6) ? add(at, move) : at);

const ending = (p: unknown) => { const s = String(p ?? "").trim().replace(/^(["'])(.*)\1$/, "$2"), e = path.extname(s).slice(1).toLowerCase(); if (!s) throw new AppError("Give the file a name."); return saves.includes(e) ? s : !e || /^(gltf|fbx|blend|dae)$/.test(e) ? `${s.slice(0, s.length - (e ? e.length + 1 : 0))}.glb` : `${s}.glb`; };
export function scenePreview(name: string, a: any) {
  if (name === "scene_save") { const p = allowedPath(ending(a.path), true); return fs.existsSync(p) ? `Replaces the file that is there now: ${p}` : `Creates ${p}`; }
  return "";
}
export async function runScene(name: string, a: any, ctx: ToolContext): Promise<string> {
  let id = sceneOf(ctx.chat);
  const who = ctx.who || "A model", show = (s: string) => ctx.view?.({ scene: { id: s, name: sceneName(s) } }), start = (title: string) => { if (!id) { id = createScene({ name: title }).id; tie(ctx.chat, id); } return id; };
  if (name === "scene_look") {
    if (a.scene) { const all = listScenes() as any[], w = String(a.scene).toLowerCase().trim(), s = all.find((x) => x.name.toLowerCase() === w) ?? all.find((x) => x.name.toLowerCase().includes(w)); if (!s && !(id && w)) throw new AppError(`There is no scene called "${a.scene}". ${all.length ? `Saved scenes: ${all.slice(0, 30).map((x) => x.name).join(", ")}.` : "There are no scenes yet. Use scene_add to start one."}`); if (s) { id = s.id; tie(ctx.chat, s.id); } }
    if (!id) { const all = listScenes() as any[]; return `This chat has no scene yet. ${all.length ? `Saved scenes: ${all.slice(0, 30).map((x) => x.name).join(", ")}. Name one to open it, or` : "To begin,"} use scene_add to start a new one.`; }
    show(id); return `Scene "${sceneName(id)}". ${list(getDoc(id))}`;
  }
  if (name === "scene_add") {
    const objs = objects(a), first = !id; objs.forEach((o, i) => readObject(o, i, id ? getDoc(id).unit : "m"));
    const s = start(String(a.title || objs[0]?.name || "New scene")); let made: Awaited<ReturnType<typeof addObjects>>;
    try { made = await addObjects(s, objs, objs.length === 1 ? `Add ${objs[0].name || "a shape"}` : `Add ${objs.length} objects`, who); } finally { show(s); }
    return after(s, made.made, `${first ? "Started a new scene. " : ""}Added. The user sees it already.`);
  }
  if (name === "scene_open") {
    const file = allowedPath(a.path), ext = path.extname(file).slice(1).toLowerCase(); if (!opens.includes(ext)) throw new AppError(`Only ${opens.map((x) => `.${x}`).join(", ")} files can be opened.`);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new AppError(`There is no file at ${file}.`); if (fs.statSync(file).size > 400e6) throw new AppError("That file is too large.");
    const s = start(path.basename(file).replace(/\.\w+$/, "")), x = readModel(path.basename(file), fs.readFileSync(file), getDoc(s).unit, (n) => { try { return fs.readFileSync(allowedPath(path.join(path.dirname(file), n))); } catch { return null; } });
    const r = await bringIn(s, path.basename(file), x, who); show(s); return after(s, r.made, "Opened.");
  }
  if (!id) throw new AppError("This chat has no scene yet. Use scene_add to start one, or scene_look with the name of a saved one.");
  const s = id, d = getDoc(s), did = async (l: Change[], label: string) => { const r = await applyChanges(s, l, label, who); show(s); return r; };
  if (name === "scene_save") {
    const file = allowedPath(ending(a.path), true), as = path.extname(file).slice(1).toLowerCase(), files = makeFiles(s, as); if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) throw new AppError(`${file} is a folder.`);
    fs.mkdirSync(path.dirname(file), { recursive: true }); files.forEach((f, i) => { const to = i ? allowedPath(path.join(path.dirname(file), f.name), true) : file; fs.writeFileSync(to, f.data); }); return `Saved as ${file}${files.length > 1 ? `, with ${files.slice(1).map((f) => f.name).join(", ")} beside it` : ""}.`;
  }
  if (name === "scene_change") {
    const l: Change[] = [], ids: string[] = [];
    for (const x of objects(a)) {
      const t = named(d, x.name), look = readLook(x), num3 = (v: unknown, w: string) => readV3(v, w, [0, 0, 0]); ids.push(t.id);
      const numbersIn = Object.fromEntries(Object.keys(sizes).filter((k) => x[k] !== undefined && x[k] !== null && x[k] !== "").map((k) => [k, Number(x[k])]));
      if (Object.keys(numbersIn).length) { if (t.shape && Object.keys(numbersIn).every((k) => k in numbers[t.shape!.kind])) l.push({ op: "set", ids: [t.id], shape: numbersIn }); else { const b = sizeOf(d, [t.id]), now = b ? sub(b.max, b.min) : [1, 1, 1]; l.push({ op: "fit", id: t.id, size: [numbersIn.width ?? numbersIn.diameter ?? now[0], numbersIn.depth ?? numbersIn.diameter ?? now[1], numbersIn.height ?? now[2]] }); } }
      if (x.size !== undefined && Array.isArray(x.size)) l.push({ op: "fit", id: t.id, size: num3(x.size, "size") });
      const at = x.at ?? x.position, w = world(d, t.id), back = inverse(world(d, t.in)), place: any = { id: t.id };
      if (at !== undefined || x.move !== undefined) place.at = put(back, goes([w[12], w[13], w[14]], at !== undefined ? num3(at, "at") : undefined, x.move !== undefined ? num3(x.move, "move") : undefined));
      if (x.turn !== undefined || x.rotation !== undefined) place.turn = num3(x.turn ?? x.rotation, "turn");
      const by = Number(x.times ?? x.scale); if (Number.isFinite(by) && by > 0) place.scale = t.scale.map((v) => v * by); else if (Array.isArray(x.scale)) place.scale = num3(x.scale, "scale");
      if (Object.keys(place).length > 1) l.push({ op: "place", list: [place] });
      if (look) l.push({ op: "look", ids: [...withInside(d, [t.id])], look });
      if (x.rename || typeof x.hide === "boolean") l.push({ op: "set", ids: [t.id], ...(x.rename ? { name: String(x.rename) } : {}), ...(typeof x.hide === "boolean" ? { hidden: x.hide } : {}) });
    }
    if (!l.length) throw new AppError("Say what should change, such as color, at, move, turn, times or size.");
    await did(l, ids.length === 1 ? `Change ${find(d, ids[0])!.name}` : `Change ${ids.length} objects`); return after(s, ids, "Changed. The user sees it already.");
  }
  if (name === "scene_do") {
    const act = String(a.action || "").toLowerCase();
    if (act === "undo") { const l = stepLabel(s); if (l.who !== who) throw new AppError(l.who || l.label !== "Start" ? `The last step, "${l.label}", wasn't yours. Leave undoing it to the user.` : "There is nothing to undo."); undo(s); show(s); return `Undid "${l.label}". ${list(getDoc(s))}`; }
    const names = (Array.isArray(a.names) ? a.names : typeof a.names === "string" ? a.names.split(",") : a.name ? [a.name] : []).map(String), ts = names.map((n: string) => named(d, n)), ids = [...new Set<string>(ts.map((t: Thing) => t.id))]; if (!ids.length) throw new AppError("Say which objects, in names.");
    const what = ts.length === 1 ? ts[0].name : `${ts.length} objects`, move = readV3(a.move, "move", [0, 0, 0]);
    if (act === "delete" || act === "remove") { await did([{ op: "remove", ids }], `Delete ${what}`); return `Deleted ${ts.map((t: Thing) => t.name).join(", ")}. ${getDoc(s).things.length} objects are left.`; }
    if (act === "copy") { if (!move.some(Boolean)) throw new AppError("Say in move how far each copy is from the one before, such as [1,0,0]."); const r = await did([{ op: "copy", ids, by: move, count: Math.max(1, Math.min(100, Number(a.count) || 1)) }], `Copy ${what}`); return after(s, r.made, "Copied."); }
    const l: Record<string, Change> = { group: { op: "group", ids, name: a.new_name && String(a.new_name) }, ungroup: { op: "ungroup", ids }, join: { op: "combine", ids, how: "join" }, cut: { op: "combine", ids, how: "cut" }, overlap: { op: "combine", ids, how: "common" }, mirror: { op: "mirror", ids, axis: 0 }, to_ground: { op: "ground", ids } };
    if (!Object.hasOwn(l, act)) throw new AppError("Use one of these actions: delete, copy, group, ungroup, join, cut, overlap, mirror, to_ground, undo.");
    const r = await did([l[act]], `${act === "to_ground" ? "Put on the ground:" : act[0].toUpperCase() + act.slice(1)} ${what}`); return after(s, r.made.length ? r.made : ids, "Done.");
  }
  if (name === "scene_shape") {
    const t = named(d, a.name), m = meshOf(t); if (!m) throw new AppError(`"${t.name}" is a group. Name one of the shapes in it.`);
    const act = String(a.action || "").toLowerCase(), side = String(a.side || (["bevel", "smooth", "subdivide"].includes(act) ? "all" : "top")).toLowerCase() as Side; if (side !== "all" && !Object.hasOwn(sides, side)) throw new AppError("side has to be top, bottom, front, back, left, right or all.");
    // The side is meant as the user sees it, also when the object is turned.
    const w = world(d, t.id), turned = side === "all" ? "all" : (Object.keys(sides) as Exclude<Side, "all">[]).reduce((best, k) => { const o = put(w, [0, 0, 0]), look = (q: string) => { const v = sub(put(w, sides[q as "top"]), o); return dot(v, sides[side as "top"]) / (Math.hypot(...v) || 1); }; return look(k) > look(best) + 1e-6 ? k : best; }, "top" as Exclude<Side, "all">);
    const pick = facesOn(m, turned), by = Number(a.amount), size = sizeOf(d, [t.id])!, small = Math.min(...sub(size.max, size.min).filter((x) => x > 1e-6)), amount = Number.isFinite(by) && by !== 0 ? by : undefined, steps = Math.max(1, Math.min(8, Math.round(Number(a.steps) || 1)));
    if (!pick.length) throw new AppError(`"${t.name}" has no flat ${side} side. Try another side.`);
    // Amounts are meant in the scene, so an object that was resized is first given its real size.
    const l: Change[] = t.scale.some((x) => x !== 1) ? [{ op: "bake", ids: [t.id] }] : [];
    if (act === "color") l.push({ op: "look", ids: [t.id], look: readLook(a) ?? {}, faces: side === "all" ? undefined : pick });
    else if (act === "extrude") { if (amount === undefined) throw new AppError("Say in amount how far."); l.push({ op: "edit", id: t.id, do: "extrude", pick, by: amount }); }
    else if (act === "inset") l.push({ op: "edit", id: t.id, do: "inset", pick, by: Math.abs(amount ?? small * 0.15) });
    else if (act === "bevel") l.push({ op: "edit", id: t.id, do: "bevel", ...(side === "all" ? { mode: "edges" as const, pick: sharp(m) } : { pick }), by: Math.abs(amount ?? small * 0.08), steps });
    else if (act === "smooth") for (let i = 0; i < Math.min(3, steps); i++) l.push({ op: "edit", id: t.id, do: "smooth" });
    else if (act === "subdivide") l.push({ op: "edit", id: t.id, do: "subdivide", pick: side === "all" ? [] : pick });
    else if (act === "thicken") l.push({ op: "edit", id: t.id, do: "thicken", by: Math.abs(amount ?? small * 0.1) });
    else if (act === "open") l.push({ op: "edit", id: t.id, do: "remove", pick });
    else throw new AppError("Use one of these actions: extrude, inset, bevel, smooth, subdivide, thicken, open, color.");
    await did(l, `${act[0].toUpperCase() + act.slice(1)} ${t.name}`); return after(s, [t.id], "Done.");
  }
  throw new AppError("There is no tool with that name.");
}
