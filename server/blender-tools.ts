// What models can do in the real Blender. The words are the same as for LocAI's own 3D page, so a model that knows one knows the other.
import fs from "node:fs";
import path from "node:path";
import { patterns, readColor, readV3 } from "../scene/doc.ts";
import { kinds, shapeMesh } from "../scene/shapes.ts";
import { allowedPath, allows, guarded, policy, programAccess } from "./access.ts";
import * as blender from "./blender.ts";
import { AppError, db } from "./core.ts";
import { saveMedia } from "./media.ts";
import { goes, objects, readLook, readObject } from "./scene-tools.ts";
import { readParts } from "./solid.ts";
import { showLast } from "./toolcalls.ts";
import type { ToolContext, ToolSpec } from "./tools.ts";

const str = (description: string) => ({ type: "string", description }), num = (description: string) => ({ type: "number", description }), three = (description: string) => ({ type: "array", items: { type: "number" }, description });
const hint = /\bblender\b|\.blend\b|\bblender_\w+/i;
const tool = (name: string, label: string, description: string, properties: any, required: string[] = [], kind: ToolSpec["kind"] = "program"): ToolSpec => ({ name, label, kind, program: "blender", hint, description, parameters: { type: "object", properties, required } });
const looks = { color: str("A word such as red or dark green, or a code such as #c8362f"), pattern: { type: "string", enum: [...patterns, "none"], description: "Texture drawn in the color" }, metal: num("0 for no metal, 1 for metal"), rough: num("0 is shiny, 1 is dull"), glow: num("0 for none, 3 or more for a lamp or fire"), clear: num("0 is solid, 1 is clear glass") };
const outs = [".glb", ".fbx", ".obj", ".stl", ".blend"], ins = [".glb", ".gltf", ".fbx", ".obj", ".stl", ".ply", ".blend"];
const actions = ["bevel", "smooth", "extrude", "inset", "open", "thicken", "mirror", "repeat", "twist", "bend", "taper", "stretch", "bumps", "melt", "simplify", "color", "settle", "clear_effects"];

export const blenderTools: ToolSpec[] = [
  tool("blender_project", "Open a Blender project", "Start a new project in Blender, or open one that LocAI keeps. Without a name it lists them. The other Blender tools start a project by themselves when there is none.", { name: str("Name of the project"), new: { type: "boolean", description: "Start a new one with this name" } }),
  tool("blender_look", "Look at the project", "List every object in the Blender project with its place, size and color. Use it before you change things that you didn't just make.", {}),
  tool("blender_add", "Add to the project", "Add objects, text, lights or a camera in Blender. x goes right, y goes back, z goes up, in metres. A shape stands on the point given in at: the middle of its underside. So z is 0 for things on the ground, and a thing on a table 0.75 high has z 0.75. Build bigger things from several objects with clear names.",
    { objects: { type: "array", description: 'Example: [{"name":"Block","shape":"box","width":1,"depth":1,"height":0.5,"at":[0,0,0],"color":"brown","pattern":"wood"},{"name":"Lamp","shape":"light","light":"area","strength":300,"at":[2,-2,3],"aim":"Block"},{"name":"Camera","shape":"camera","at":[4,-5,3],"aim":"Block"}]', items: { type: "object", properties: { name: str("What it is"), shape: { type: "string", enum: [...kinds, "text", "light", "camera"], description: "tube is hollow, ring is a donut" }, width: num("x size"), depth: num("y size"), height: num("z size, or the height of the letters"), diameter: num("Width of a round shape"), top: num("Width at the top of a cone, 0 for a point"), sides: num("Number of sides. 4 on a cone makes a pyramid"), at: three("Place [x,y,z]"), turn: three("Degrees around x, y and z"), aim: str("For lights and cameras: the object to point at"), text: str("What the text says"), light: { type: "string", enum: ["lamp", "sun", "spot", "area"] }, strength: num("300 for a lamp, 3 for a sun"), ...looks, inside: str("Name of a group to put it in"), cut_from: str("Name of an object that this shape is cut out of, to make holes. For a round hole use a cylinder; without a height it goes all the way through") }, required: ["name", "shape"] } } }, ["objects"]),
  tool("blender_change", "Change objects", "Move, turn, resize, recolor, rename, point or hide objects that are in the Blender project. Only send what should change.", { objects: { type: "array", description: 'Example: [{"name":"Ball","color":"blue","move":[0,0,1]}]', items: { type: "object", properties: { name: str("Name of the object now"), at: three("New place [x,y,z]"), move: three("How far to move it from where it is, instead of at"), turn: three("Degrees around x, y and z"), times: num("Make it this many times as large"), size: three("New size in x, y and z"), ...looks, strength: num("Strength of a light"), text: str("New words of a text"), aim: str("Object to point at"), hide: { type: "boolean" }, rename: str("New name") }, required: ["name"] } } }, ["objects"]),
  tool("blender_arrange", "Arrange objects", "Delete, copy, group, join or cut whole objects in Blender, or undo your last step.", { action: { type: "string", enum: ["delete", "copy", "group", "ungroup", "join", "cut", "overlap", "to_ground", "undo"], description: "cut removes the other shapes from the first one. join makes one shape of all" }, names: { type: "array", items: { type: "string" }, description: "The objects. The first one stays when joining or cutting" }, move: three("For copy: how far each copy is from the one before"), count: num("For copy: how many"), new_name: str("Name for the group") }, ["action"]),
  tool("blender_shape", "Shape an object", "Change the form of one object in Blender. bevel rounds edges, smooth makes it soft, extrude pulls a side out, inset makes a smaller face in a side, open removes a side, thicken gives walls, repeat makes a row, bumps makes it rough like rock, melt joins it into one skin.", { name: str("Name of the object"), action: { type: "string", enum: actions }, side: { type: "string", enum: ["top", "bottom", "front", "back", "left", "right", "all"] }, amount: num("Metres, or degrees for twist and bend"), steps: num("How round a bevel is, how smooth, or how many for repeat"), axis: { type: "string", enum: ["x", "y", "z"] }, ...looks }, ["name", "action"]),
  tool("blender_animate", "Animate an object", "Make an object, camera, light or bone move over time in Blender.", { name: str("Object, or the skeleton when a bone moves"), bone: str("Name of the bone"), steps: { type: "array", description: 'Where it is at each time. Example: [{"second":0,"at":[0,0,0]},{"second":1,"at":[0,0,2]},{"second":2,"at":[0,0,0]}]', items: { type: "object", properties: { second: num("Time from the start"), at: three("Place [x,y,z]"), move: three("Distance from where it stands, instead of at"), turn: three("Degrees around x, y and z"), times: num("Size, 1 is as it is"), hide: { type: "boolean" } }, required: ["second"] } }, ease: { type: "string", enum: ["smooth", "even", "jump", "bounce", "spring"], description: "How it moves between the steps" }, repeat: { type: "boolean", description: "Go on forever" }, length: num("Length of the whole film in seconds"), clear: { type: "boolean", description: "Remove its old movement first" } }, ["name"]),
  tool("blender_skeleton", "Add a skeleton", "Put bones in one closed shape in Blender, so that it can bend. Move the bones with blender_animate afterwards.", { name: str("Name of the skeleton"), bones: { type: "array", description: 'Example: [{"name":"Lower","from":[0,0,0],"to":[0,0,1]},{"name":"Upper","from":[0,0,1],"to":[0,0,2],"on":"Lower"}]', items: { type: "object", properties: { name: str("Name of the bone"), from: three("Where it starts"), to: three("Where it ends"), on: str("The bone it hangs on") }, required: ["name", "from", "to"] } }, shapes: { type: "array", items: { type: "string" }, description: "Objects that bend with it" } }, ["bones"]),
  tool("blender_render", "Make a picture or film", "Make a finished picture of the Blender project, or a film of its animation. The user sees it in the chat. Without a camera or light it adds them.", { film: { type: "boolean", description: "A film instead of a picture" }, quality: { type: "string", enum: ["quick", "best"], description: "best is slower and more real" }, width: num("Pixels, 1280 unless you need more"), height: num("Pixels, 720 unless you need more"), second: num("Which moment of the animation to picture"), sky: str("Color around everything"), light: num("Strength of the light from the sky, 0 to 3") }),
  tool("blender_save", "Save from Blender", `Save the Blender project as a file on the computer. Endings: ${outs.join(", ")}. Use .glb for games and other 3D programs, .stl for printing.`, { path: str("File name such as house.glb, or a full path") }, ["path"], "change"),
  tool("blender_open", "Open a file in Blender", `Bring a 3D file from the computer into Blender: ${ins.join(", ")}. A .blend file opens as a copy.`, { path: str("File name, or its full path") }, ["path"], "look"),
  tool("blender_script", "Run a script in Blender", "Run Python inside Blender with the user's permissions, for work that no other Blender tool does. bpy is loaded. Print what you want to see.", { code: str("Python source") }, ["code"], "run"),
];

const levelOf: Partial<Record<ToolSpec["kind"], "read" | "edit" | "full">> = { look: "read", change: "edit", run: "full" };
/** Building in LocAI's own projects works at every access level. Files elsewhere and free-form code follow the level. */
export const blenderOffers = (t: ToolSpec) => blender.blenderReady() && programAccess("blender") !== "off" && (!levelOf[t.kind] || allows(levelOf[t.kind]!));
export const inBlender = (chat: string, about: string) => blender.blenderReady() && programAccess("blender") !== "off" && (!!blender.projectOf(chat) || hint.test(about));
export const blenderSeesComputer = (name: string, _args = "") => name === "blender_open" || name === "blender_script";

export function describeBlender(chat: string) {
  const p = blender.projectOf(chat); if (!p || !blender.blenderReady() || programAccess("blender") === "off") return "";
  return `This chat works on the project "${p}" in Blender ${blender.version.version}, which the user can watch on the Blender page. To make or change anything in it, use the blender tools instead of describing the steps. Work in small steps and look at the result. Make original things: if the user names somebody else's character or product, make your own design of that kind.`;
}

const ending = (v: unknown, list: string[]) => { const s = String(v ?? "").trim().replace(/^(["'])(.*)\1$/, "$2"), e = path.extname(s).toLowerCase(); if (!s) throw new AppError("Give the file a name."); if (list.includes(e)) return s; if (!e || e === ".gltf") return `${e ? s.slice(0, -e.length) : s}.glb`; throw new AppError(`Use one of these endings: ${list.join(", ")}.`); };
/** What the person is told and asked. One yes covers the rest of the answer. */
export function planBlender(t: ToolSpec, a: any) {
  const names = () => { try { return objects(a).map((o: any) => o.name).filter(Boolean).slice(0, 3).join(", "); } catch { return ""; } };
  const says: Record<string, (() => string) | undefined> = {
    blender_project: () => (a.name ? `Opens "${a.name}"` : "Lists your Blender projects"), blender_look: () => "Looks at the project", blender_add: () => `Adds ${names() || "objects"}`, blender_change: () => `Changes ${names() || "objects"}`,
    blender_arrange: () => (a.action === "undo" ? "Undoes its last step" : `${String(a.action || "Arranges").replace("_", " ").replace(/^./, (c) => c.toUpperCase())}: ${[a.names ?? []].flat().slice(0, 3).join(", ")}`), blender_shape: () => `Shapes ${a.name} (${String(a.action).replace("_", " ")})`,
    blender_animate: () => `Animates ${a.bone || a.name}`, blender_skeleton: () => "Adds a skeleton", blender_render: () => (a.film ? "Makes a film" : "Makes a picture"), blender_save: () => `Saves ${path.basename(String(a.path ?? ""))}`, blender_open: () => `Opens ${path.basename(String(a.path ?? ""))}`,
  };
  const step = says[t.name]?.() || t.label;
  if (t.kind === "run") return { step: "Runs a script in Blender", label: t.label, note: "Runs inside Blender with your permissions and can reach everything you can, including the internet.", ask: policy().accessAsk !== "never", key: t.name, always: false };
  if (t.kind === "change") {
    const p = allowedPath(ending(a.path, outs), true), there = fs.existsSync(p);
    // A yes to building in Blender isn't a yes to writing files elsewhere, so this has a question of its own.
    if (policy().accessAsk === "changes") return { step, label: t.label, note: there ? `Replaces the file that is there now: ${p}` : `Creates ${p}`, ask: true, key: t.name, always: false };
  }
  return { step, label: t.label, note: `${step}. The model works in Blender, on projects that LocAI keeps. You can watch it on the Blender page and take over at any time.`, ask: programAccess("blender") === "ask", key: "program:blender", always: true };
}

// ---- What comes back
interface Seen { name: string; kind: string; at: number[]; turn?: number[]; size?: number[]; low?: number[]; high?: number[]; color?: string; pattern?: string; in?: string; hidden?: boolean; effects?: string[]; animated?: boolean; bones?: string[] }
const n2 = (n: number) => String(Math.round(n * 100) / 100 || 0), trio = (v: number[]) => `[${v.map(n2).join(", ")}]`;
const line = (o: Seen) => `- ${o.name}: ${o.kind}, at ${trio(o.at)}${o.turn ? `, turned ${trio(o.turn)}` : ""}${o.size ? `, size ${trio(o.size)}, from z ${n2(o.low![2])} to ${n2(o.high![2])}` : ""}${o.color ? `, ${o.color}${o.pattern ? ` ${o.pattern}` : ""}` : ""}${o.effects?.length ? `, with ${o.effects.join(", ")}` : ""}${o.bones ? `, bones ${o.bones.slice(0, 40).join(", ")}` : ""}${o.animated ? ", animated" : ""}${o.in ? `, in ${o.in}` : ""}${o.hidden ? ", hidden" : ""}`;
const list = (r: { objects: Seen[]; more: number; seconds: number }) => (r.objects.length ? `${r.objects.length + r.more} objects, sizes in metres, film of ${n2(r.seconds)} seconds:\n${r.objects.slice(0, 120).map(line).join("\n")}` : "The project is empty.");
/** Says when something hangs in the air, which small models don't notice by themselves. */
function floating(all: Seen[], made: Seen[]) {
  const near = 0.02, solid = all.filter((o) => o.low && !o.hidden);
  return made.filter((x) => x.low && x.low[2] > near && !solid.some((o) => o.name !== x.name && [0, 1, 2].every((k) => o.low![k] <= x.high![k] + near && o.high![k] >= x.low![k] - near))).map((x) => x.name);
}
async function told(head: string, made: Seen[], check = false) {
  const air = check && made.length < 60 ? floating((await blender.step<{ objects: Seen[] }>("look", {}, "", { quiet: true })).objects, made) : [];
  const big = check ? made.find((o) => o.size && Math.max(...o.size) >= 100) : undefined;
  return `${head}\n${made.slice(0, 40).map(line).join("\n")}${big ? `\nNote: ${big.name} is ${n2(Math.max(...big.size!))} metres large, because sizes here are in metres. If you meant millimetres or centimetres, correct it with blender_change, such as "times": 0.001 or 0.01.` : ""}${air.length ? `\nNote: ${air.slice(0, 8).join(", ")} ${air.length === 1 ? "touches" : "touch"} nothing and ${air.length === 1 ? "hangs" : "hang"} in the air. If that isn't meant, put ${air.length === 1 ? "it" : "them"} lower or onto something.` : ""}`;
}

/** A look in the form that the script inside Blender reads. */
function lookOf(x: any) {
  const l = readLook(x); if (!l) return undefined;
  if (l.color !== undefined) { const c = readColor(l.color); if (!c) throw new AppError(`"${String(l.color).slice(0, 40)}" isn't a color. Use a word such as red, or a code such as #c8362f.`); l.color = c; }
  if (l.pattern) { if (!(patterns as readonly string[]).includes(l.pattern)) throw new AppError(`Use one of these patterns: ${patterns.join(", ")}.`); l.pattern = { kind: l.pattern, path: blender.patternPicture(l.pattern) }; }
  return l;
}
const lights = /^(light|lamp|sun|spot|spotlight|area|point)$/;
function readNew(x: any, i: number) {
  const word = String(x?.shape ?? x?.type ?? x?.kind ?? "").toLowerCase().trim(), base = { name: String(x?.name || word || "Object"), at: x?.at ?? x?.position, turn: x?.turn ?? x?.rotation, aim: x?.aim ?? x?.look_at, inside: x?.inside ?? x?.parent, cut_from: x?.cut_from };
  const at = base.at === undefined ? undefined : readV3(base.at, "at", [0, 0, 0]), turn = base.turn === undefined ? undefined : readV3(base.turn, "turn", [0, 0, 0]);
  // A sun that is as wide as a ball is one in the sky of a scene, not a light.
  if (lights.test(word) || (word === "text" || word === "camera" || word === "group")) return { ...base, at, turn, look: lookOf(x), kind: lights.test(word) ? "light" : word, light: String(x.light ?? x.sort ?? word).toLowerCase().replace("spotlight", "spot"), strength: x.strength ?? x.energy, text: x.text, height: x.height, depth: x.depth, lens: x.lens };
  const { shape, through } = readObject(x, i), m = shapeMesh(shape);
  return { ...base, at, turn, look: lookOf(x), through, mesh: { p: m.p, f: m.f } };
}

/** Opens what this chat works on, or starts it. */
async function ready(ctx: ToolContext, title?: string) {
  const own = blender.projectOf(ctx.chat);
  if (own && blender.openProject() === own) return "";
  ctx.note?.("Opening Blender");
  try {
    if (own) { await blender.useProject(own); return ""; }
    const chat = (db.prepare("SELECT title FROM chats WHERE id=?").get(ctx.chat) as any)?.title;
    blender.tie(ctx.chat, await blender.useProject(title || chat || "Project", true)); return `Started the project "${blender.openProject()}". `;
  } finally { ctx.note?.(""); }
}

export async function runBlender(t: ToolSpec, a: any, ctx: ToolContext): Promise<string> {
  const p = blender.program;
  const work = async (signal: AbortSignal) => {
    const waited = await p.turn(signal, ctx.note, ctx.hold);
    p.claim(ctx.chat, ctx.run || "", ctx.who || "");
    p.update({ doing: planBlender(t, a).step });
    try {
      const out = await step(t.name, a, { ...ctx, signal }), name = blender.projectOf(ctx.chat);
      if (name) ctx.view?.({ blender: { name } });
      return (waited ? "The user used Blender meanwhile, so things may have changed. Use blender_look before you go on.\n\n" : "") + out;
    } finally { p.update({ doing: "" }); }
  };
  const level = levelOf[t.kind];
  return guarded("program:blender", ctx.signal, level ? (s) => guarded(level, s, work) : work);
}

async function step(name: string, a: any, ctx: ToolContext): Promise<string> {
  const { signal } = ctx, need = (k: string) => { const v = a[k]; if (v === undefined || v === null || v === "") throw new AppError(`The call is missing "${k}".`); return v; };
  if (name === "blender_project") {
    const all = blender.listProjects();
    if (!a.name) return all.length ? `Projects: ${all.slice(0, 40).map((x) => x.name).join(", ")}.${blender.projectOf(ctx.chat) ? ` This chat works on "${blender.projectOf(ctx.chat)}".` : ""} Open one with its name.` : "There are no projects yet. Give a name to start one.";
    const had = a.new === true ? undefined : blender.findProject(a.name);
    ctx.note?.("Opening Blender");
    try { blender.tie(ctx.chat, await blender.useProject(had?.name ?? String(a.name), !had)); } finally { ctx.note?.(""); }
    return `${had ? "Opened" : "Started"} "${blender.openProject()}". ${list(await blender.step("look", {}, "", { quiet: true, signal }))}`;
  }
  if (name === "blender_open") {
    const file = allowedPath(need("path")), ext = path.extname(file).toLowerCase();
    if (!ins.includes(ext)) throw new AppError(`Only ${ins.join(", ")} files can be opened.`);
    const s = fs.statSync(file, { throwIfNoEntry: false }); if (!s?.isFile()) throw new AppError(`There is no file at ${file}.`); if (s.size > 2e9) throw new AppError("That file is too large.");
    if (ext === ".blend") { ctx.note?.("Opening Blender"); const n = blender.takeIn(file); try { await blender.useProject(n); } catch (e) { await blender.deleteProject(n).catch(() => {}); throw e; } finally { ctx.note?.(""); } blender.tie(ctx.chat, n); return `Opened a copy as the project "${n}". ${list(await blender.step("look", {}, "", { quiet: true, signal }))}`; }
    const head = await ready(ctx, path.basename(file, ext)), r = await blender.step<{ made: Seen[] }>("bring", { path: file }, `Bring in ${path.basename(file)}`, { signal, ms: 600000 });
    return told(`${head}Brought in ${path.basename(file)}.`, r.made);
  }
  if (name === "blender_add") {
    const objs = readParts(a.objects ?? a.object ?? a.parts ?? (a.name ? [a] : undefined)).map(readNew), names = objs.map((o: any) => o.name);
    const head = await ready(ctx, names[0]), r = await blender.step<{ made: Seen[] }>("add", { objects: objs }, objs.length === 1 ? `Add ${names[0]}` : `Add ${objs.length} objects`, { signal, show: names });
    return told(`${head}Added.`, r.made, true);
  }
  if (name === "blender_script") { const head = await ready(ctx), r = await blender.step<{ printed: string }>("script", { code: showLast(String(need("code"))) }, "Run a script", { signal, ms: 600000 }); return `${head}${r.printed || "Done. It printed nothing."}`; }
  if (!blender.projectOf(ctx.chat)) {
    // Someone who has a project open and asks about it means that one.
    const open = blender.openProject(); if (!open) throw new AppError(`This chat has no Blender project yet. Use blender_add to start one${blender.listProjects().length ? ", or blender_project to open one" : ""}.`);
    blender.tie(ctx.chat, open);
  }
  await ready(ctx);
  const label = planBlender({ name } as ToolSpec, a).step, go = <T,>(what: string, args: unknown, show?: string[]) => blender.step<T>(what, args, label, { signal, show });
  switch (name) {
    case "blender_look": {
      const r = await blender.step<any>("look", {}, "", { quiet: true, signal }), pic = ctx.sees && blender.program.picture();
      if (pic) ctx.attach?.(saveMedia(pic, "image/jpeg", "blender.jpg"));
      return list(r);
    }
    case "blender_change": {
      const now = new Map((await blender.step<{ objects: Seen[] }>("look", {}, "", { quiet: true, signal })).objects.map((o) => [o.name.toLowerCase(), o]));
      const objs = objects(a).map((x: any) => {
        const o = now.get(String(x.name ?? "").toLowerCase()), at = x.at ?? x.position, look = lookOf(x), times = x.times ?? (Array.isArray(x.scale) ? undefined : x.scale);
        const place = o && (at !== undefined || x.move !== undefined) ? { at: goes(o.at as any, at === undefined ? undefined : readV3(at, "at", [0, 0, 0]), x.move === undefined ? undefined : readV3(x.move, "move", [0, 0, 0])) } : { at, move: x.move };
        const size = Array.isArray(x.size) ? x.size : x.width !== undefined || x.depth !== undefined || x.height !== undefined || x.diameter !== undefined ? [x.width ?? x.diameter ?? o?.size?.[0] ?? 1, x.depth ?? x.diameter ?? o?.size?.[1] ?? 1, x.height ?? o?.size?.[2] ?? 1] : undefined;
        const out = { name: x.name, ...place, turn: x.turn ?? x.rotation, times, size, look, strength: x.strength, text: x.text, aim: x.aim, hide: x.hide, rename: x.rename };
        if (Object.entries(out).every(([k, v]) => k === "name" || v === undefined)) throw new AppError("Say what should change, such as color, at, move, turn, times or size.");
        return out;
      });
      const r = await go<{ changed: Seen[] }>("change", { objects: objs }, objs.map((o: any) => o.rename ?? o.name)); return told("Changed.", r.changed, true);
    }
    case "blender_arrange": {
      if (a.action === "undo") return `Undid your last step. ${list(await blender.undoStep(signal) as any)}`;
      const names = (Array.isArray(a.names) ? a.names : typeof a.names === "string" ? a.names.split(",") : a.name ? [a.name] : []).map(String);
      const r = await go<{ made?: Seen[]; changed?: Seen[]; gone?: string[] }>("arrange", { ...a, action: String(a.action || "").toLowerCase().replace("remove", "delete"), names });
      return r.gone ? `Deleted ${r.gone.join(", ")}.` : told("Done.", r.made ?? r.changed ?? []);
    }
    case "blender_shape": {
      const act = String(need("action")).toLowerCase(); if (!actions.includes(act)) throw new AppError(`Use one of these actions: ${actions.join(", ")}.`);
      const r = await go<{ changed: Seen[] }>("shape", { name: need("name"), action: act, side: a.side ?? (act === "color" ? "all" : "top"), amount: a.amount, steps: a.steps, axis: a.axis, look: act === "color" ? lookOf(a) : undefined }, [String(a.name)]); return told("Done.", r.changed);
    }
    case "blender_animate": { const r = await go<{ changed: Seen[]; seconds: number }>("animate", { ...a, steps: a.steps === undefined ? undefined : readParts(a.steps) }); return `Done. The film is ${n2(r.seconds)} seconds long. Use blender_render with film to show it.\n${r.changed.map(line).join("\n")}`; }
    case "blender_skeleton": { const r = await go<{ made: Seen[] }>("skeleton", { ...a, bones: readParts(a.bones), shapes: typeof a.shapes === "string" ? a.shapes.split(",") : a.shapes }); return told("Done.", r.made); }
    case "blender_render": {
      const film = a.film === true || a.video === true;
      if (a.sky !== undefined || a.light !== undefined) { const sky = a.sky === undefined ? undefined : readColor(a.sky); if (a.sky !== undefined && !sky) throw new AppError(`"${a.sky}" isn't a color.`); await go("surroundings", { sky, light: a.light }); }
      const r = await blender.render(blender.openProject()!, { video: film, quality: a.quality === "best" ? "best" : "quick", width: a.width, height: a.height, second: a.second }, signal, ctx.note), title = `${blender.openProject()}.${film ? "mp4" : "png"}`;
      ctx.attach?.(saveMedia(r.data, r.mime, title)); return `The ${film ? "film" : "picture"} is finished and the user can see it in the chat. Don't make it again unless something should change.`;
    }
    case "blender_save": { const to = allowedPath(ending(a.path, outs), true); if (fs.statSync(to, { throwIfNoEntry: false })?.isDirectory()) throw new AppError(`${to} is a folder.`); fs.mkdirSync(path.dirname(to), { recursive: true }); await blender.writeTo(to, signal); return `Saved as ${to}.`; }
  }
  throw new AppError("There is no tool with that name.");
}
