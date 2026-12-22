// What a model can do in Godot. It builds with plain names and numbers, plays its game in a sealed window, and reads what went wrong.
import fs from "node:fs";
import path from "node:path";
import { allowedPath, allows, guarded, policy, programAccess } from "./access.ts";
import { AppError, errText } from "./core.ts";
import { creationFile, getCreation } from "./create.ts";
import * as godot from "./godot.ts";
import { saveMedia } from "./media.ts";
import { showLast } from "./toolcalls.ts";
import type { ToolContext, ToolSpec } from "./tools.ts";

export interface Step { keys: string[]; ms: number; click?: [number, number] }
/** Plays a game out of sight for a moment. The desktop app supplies it, because it needs a window. */
export interface PlayJob { url: string; seconds: number; steps: Step[]; signal: AbortSignal }
export type Player = (job: PlayJob) => Promise<{ said: { kind: string; text: string }[]; picture?: Buffer; stopped?: string }>;
let player: Player | undefined;
export const setPlayer = (p?: Player) => { player = p; };

const str = (description: string) => ({ type: "string", description });
const hint = /\b(games?|godot|gdscript|platformer|side.?scroller|top.?down|roguelike|shooter|puzzler?|arcade|playable|level design|sprites?|player character|enem(y|ies)|game_\w+)\b|\bspiel(e|en)?\b|\bjeux?\b|\bjuegos?\b|\bjogos?\b|ゲーム|游戏|遊戲|게임|игр/i;
const tool = (name: string, label: string, description: string, properties: any, required: string[], kind: ToolSpec["kind"] = "program"): ToolSpec => ({ name, label, kind, program: "godot", hint, description, parameters: { type: "object", properties, required } });
const scene = str("The scene, such as res://main.tscn. Leave out for the one that is open.");
const properties = { type: "object", description: 'Godot property names with values. Vectors are lists: "position": [100, 50]. Colors are "#rrggbb". Files are paths: "texture": "res://hero.png". New shapes, meshes and materials are objects: "shape": {"type": "RectangleShape2D", "size": [32, 32]}, "mesh": {"type": "BoxMesh", "size": [1, 1, 1], "material": {"type": "StandardMaterial3D", "albedo_color": "#33aa55"}}. A script is "script": "res://player.gd".' };

export const godotTools: ToolSpec[] = [
  tool("game_open", "Open a game", "Open a game in the Godot engine, or start a new one when there is none with that name. Use this first. Leave the name out to list the games. Make original games: your own names, characters, look and levels, never a copy of an existing game.", { name: str("Name of the game"), start: { type: "string", enum: godot.starters.map((s) => s.id), description: "How a new game starts: 2d or 3d for an empty one, lanterns (2D) or buoys (3D) for a small finished game to change" } }, []),
  tool("game_look", "Look at the game", "See the files of the open game, its settings and keys, and the nodes in a scene. With file, read a script.", { scene, file: str("A script or text file to read, such as res://player.gd") }, []),
  tool("game_scene", "Make a scene", "Make a new scene and open it. Its top node decides what it is, such as Node2D, Node3D, CharacterBody2D, Area2D or Control.", { path: str("Path of the new scene, such as res://enemy.tscn"), type: str("Type of the top node"), name: str("Name of the top node") }, ["path", "type"]),
  tool("game_add", "Add to a scene", "Add one node to a scene.", { type: str("A Godot node type such as Sprite2D, CollisionShape2D, Camera3D or Label, or a scene or model file such as res://enemy.tscn to place inside"), name: str("Name for the node"), parent: str("The node it goes under, such as Player or World/Floor. Leave out for the top node."), properties, scene }, ["type"]),
  tool("game_change", "Change a node", "Change properties of a node, rename it or move it under another node.", { node: str("The node, such as Player/Sprite2D. A dot means the top node."), properties, name: str("New name"), parent: str("New parent"), scene }, ["node"]),
  tool("game_remove", "Remove a node", "Remove a node and everything under it from a scene.", { node: str("The node"), scene }, ["node"]),
  tool("game_write", "Write a script", "Write a GDScript file (Godot 4) or another text file for the game, whole. It is checked at once and errors come back with their line. Attach a script with node, or with the script property.", { path: str("Path such as res://player.gd"), text: str("The whole file"), node: str("A node in the open scene to attach the script to") }, ["path", "text"]),
  tool("game_setup", "Set up the game", "Set the scene that starts first, the title, the size of the window, and the keys. Every key action that a script uses must be named here.", { main_scene: str("Scene that starts first, such as res://main.tscn"), title: str("Name of the game"), width: { type: "integer", description: "Width in pixels" }, height: { type: "integer", description: "Height in pixels" }, keys: { type: "object", description: 'Actions with their keys: {"jump": ["Space", "W"], "left": ["Left", "A"], "fire": ["Left mouse"]}' } }, []),
  tool("game_import", "Bring in a file", "Put a picture, sound, font or 3D model (GLB) into the game.", { from: str("The id of something made in LocAI, the word attached for the picture the user sent, or the path of a file on the computer"), path: str("Where it goes in the game, such as res://art/hero.png") }, ["from", "path"]),
  tool("game_play", "Play the game", "Play the game for a few seconds in a sealed window and get what it printed, its errors and a picture. Do this after each part you build, and fix every error before you say it works.", { seconds: { type: "number", description: "How long to play, 3 unless you need more, at most 30" }, keys: str("Keys to press in order, with how long: Right 2s, Space, Right+Space 1s, wait 1s. Click with: click 300 200") }, []),
  tool("game_help", "Look something up in Godot", "Get the exact properties, methods and signals of a Godot class. Use it when you aren't sure of a name.", { name: str("Class, such as CharacterBody2D"), find: str("Part of a name to look for, also in what the class inherits") }, ["name"]),
  tool("game_export", "Export the game", "Build the game so that it runs without LocAI: web for any browser, windows for a program.", { to: { type: "string", enum: ["web", "windows"], description: "What to build" } }, ["to"]),
  tool("game_code", "Run code in the Godot editor", "Run GDScript inside the Godot editor with the user's permissions, for work that no other game tool does. editor is the EditorPlugin. Return a value to see it.", { code: str("GDScript statements") }, ["code"], "run"),
];
/** Whether the tool can be offered at all now. Free-form code can reach the whole computer, so it needs that level too. */
export const godotOffers = (t: ToolSpec) => godot.godotReady() && programAccess("godot") !== "off" && (t.kind !== "run" || allows("full"));

/** Whether a call brings in something from outside LocAI, which could then leave the chat through the web. */
export const gameSeesComputer = (name: string, args = "") => {
  if (name === "game_code") return true;
  try { const a = JSON.parse(args); return name === "game_open" ? !!godot.findGame(String(a.name ?? ""))?.outside : name === "game_import" ? !/^(attached|[0-9a-f]{16})$/i.test(String(a.from ?? "").trim()) : !!godot.openGame()?.outside; } catch { return false; }
};

export function describeGodot(chat: string) {
  const g = godot.openGame();
  if (!g || programAccess("godot") === "off" || godot.program.state.chat !== chat) return "";
  return `The game "${g.name}" is open in Godot 4.8. Work in small steps: make scenes, add nodes, write scripts, then play it and fix what goes wrong. Use Godot 4 names, such as CharacterBody2D with move_and_slide() and no arguments. The game must be original, with its own names, characters, look and levels. If the user names an existing game, use only its kind of play.`;
}

/** What the person is told and asked. One yes covers the rest of the answer. */
export function planGame(t: ToolSpec, a: any) {
  const names: Record<string, (() => string) | undefined> = {
    game_open: () => (a.name ? (godot.findGame(String(a.name)) ? `Opens "${a.name}"` : `Starts a new game called "${a.name}"`) : "Lists your games"), game_scene: () => `Makes the scene ${a.path}`, game_add: () => `Adds ${a.name || a.type}`, game_change: () => `Changes ${a.node}`, game_remove: () => `Removes ${a.node}`,
    game_write: () => `Writes ${a.path}`, game_setup: () => "Changes the game's settings", game_import: () => `Brings in ${a.path}`, game_play: () => "Plays the game", game_look: () => "Looks at the game", game_help: () => `Looks up ${a.name}`, game_export: () => `Builds the game for ${a.to === "web" ? "the web" : "Windows"}`,
  };
  const step = names[t.name]?.() || t.label;
  if (t.kind === "run") return { step: "Runs code in Godot", label: t.label, note: "Runs inside the Godot editor with your permissions and can reach everything you can, including the internet.", ask: policy().accessAsk !== "never", key: t.name, always: false };
  return { step, label: t.label, note: `${step}. The model works in Godot, on games that LocAI keeps. What it makes plays sealed off from your files and the internet.`, ask: programAccess("godot") === "ask", key: "program:godot", always: true };
}

/** A project from elsewhere can hold scripts that run inside the editor, and other tools may write there. So it takes the level that allows running things. */
const mayWork = (g: godot.Game) => { if (g.outside && !allows("full")) throw new AppError(`"${g.name}" is the user's own project from outside LocAI. Its scripts can run inside the Godot editor, so models work in it only with access to the whole computer.`); };
const list = (l: { text: string; file?: string; line?: number }[]) => [...new Set(l.map((e) => `${e.file ? `${e.file}${e.line ? `, line ${e.line}` : ""}: ` : ""}${e.text}`))].slice(0, 12).join("\n");
const nodeLine = (n: any) => `${n.node} (${n.type}${n.scene ? `, from ${n.scene}` : ""}${n.script ? `, script ${n.script}` : ""})${Object.keys(n.set || {}).length ? ` ${JSON.stringify(n.set)}` : ""}`;
/** "Right 2s, Space, Right+Space 1s" as steps. */
export function readSteps(text: string): Step[] {
  return text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 60).map((s) => {
    const click = s.match(/^(?:left )?(?:click|mouse)(?: at)?(?:\s+(\d+)\s+(\d+))?$/i);
    if (click) return { keys: [], ms: 150, click: [Number(click[1] ?? 480), Number(click[2] ?? 270)] };
    const m = s.match(/^(.+?)(?:\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds?))?$/i)!, ms = m[2] ? Number(m[2]) * (m[3].toLowerCase() === "ms" ? 1 : 1000) : 150;
    return { keys: /^(wait|pause|nothing)$/i.test(m[1]) ? [] : m[1].split("+").map((k) => k.trim()).filter(Boolean), ms: Math.min(30000, Math.max(30, ms)) };
  });
}

async function from(v: string, ctx: ToolContext): Promise<{ data: Buffer; ext: string }> {
  if (/^attached$/i.test(v)) {
    const m = ctx.picture?.()?.match(/^data:image\/([\w+]+)[^,]*;base64,(.*)$/s);
    if (!m) throw new AppError("The user hasn't sent a picture in this chat.");
    return { data: Buffer.from(m[2], "base64"), ext: m[1] === "jpeg" ? ".jpg" : `.${m[1].replace("+xml", "")}` };
  }
  if (/^[0-9a-f]{16}$/.test(v)) { const f = creationFile(getCreation(v).id); return { data: fs.readFileSync(f), ext: path.extname(f) }; }
  return guarded("read", ctx.signal, async () => { const p = allowedPath(v); if (fs.statSync(p).size > 500e6) throw new AppError("That file is too large."); return { data: fs.readFileSync(p), ext: path.extname(p).toLowerCase() }; });
}

export async function runGame(t: ToolSpec, a: any, ctx: ToolContext): Promise<string> {
  const p = godot.program;
  // Whoever took Godot over keeps it until they hand it back, and the model looks again after that.
  const work = async (signal: AbortSignal) => {
    const waited = await p.turn(signal, ctx.note, ctx.hold);
    p.claim(ctx.chat, ctx.run || "", ctx.who || "");
    p.update({ doing: planGame(t, a).step });
    try { return (waited ? "The user used Godot meanwhile, so things may have changed. Use game_look before you go on.\n\n" : "") + await step(t.name, a, ctx, signal); } finally { p.update({ doing: "" }); }
  };
  return guarded("program:godot", ctx.signal, t.kind === "run" ? (s) => guarded("full", s, work) : work);
}
async function step(name: string, a: any, ctx: ToolContext, signal: AbortSignal): Promise<string> {
  const need = (k: string) => { const v = a[k]; if (v === undefined || v === null || v === "") throw new AppError(`The call is missing "${k}".`); return v; };
  if (name === "game_open") {
    if (!a.name) { const l = godot.games(); return l.length ? `Games: ${l.map((g) => g.name).join(", ")}. Open one with its name, or give a new name to start one.` : "There are no games yet. Give a name to start one."; }
    let g = godot.findGame(String(a.name));
    const fresh = !g;
    g ??= godot.createGame({ name: a.name, starter: a.start });
    mayWork(g);
    if (godot.openGame()?.id !== g.id) { ctx.note?.("Opening Godot"); await godot.startGodot(g.id); ctx.note?.(""); }
    return `${fresh ? "Started a new game" : "Opened"} "${g.name}".\n\n${await about()}`;
  }
  if (name === "game_help") {
    if (!godot.openGame()) throw new AppError("Open a game first with game_open.");
    const c = await godot.ask({ do: "class", name: need("name"), find: a.find }, signal);
    return [`${c.class}, a kind of ${c.parent}`, c.properties.length && `Properties:\n${c.properties.join("\n")}`, c.methods.length && `Methods:\n${c.methods.join("\n")}`, c.signals.length && `Signals:\n${c.signals.join("\n")}`, !c.properties.length && !c.methods.length && !c.signals.length ? "Nothing in it has that name." : a.find ? "" : `${c.parent} has more. Look it up too, or use find.`].filter(Boolean).join("\n\n");
  }
  const g = godot.openGame();
  if (!g) throw new AppError("No game is open. Use game_open first.");
  mayWork(g);
  const res = (v: unknown) => (v ? godot.gamePath(g, v).res : undefined), props = () => { const v = typeof a.properties === "string" ? (() => { try { return JSON.parse(a.properties); } catch { throw new AppError("The properties aren't valid JSON."); } })() : a.properties; return v ?? {}; };
  switch (name) {
    case "game_look": {
      if (a.file) { const f = godot.gamePath(g, a.file); if (!fs.existsSync(f.file)) throw new AppError(`There is no file ${f.res}.`); if (!/\.(gd|gdshader|gdshaderinc|json|txt|csv|md)$/i.test(f.file)) throw new AppError("Only scripts and text files can be read."); return fs.readFileSync(f.file, "utf8").slice(0, 30000) || "The file is empty."; }
      return about(a.scene ? res(a.scene) : undefined);
    }
    case "game_scene": {
      let f = godot.gamePath(g, need("path"));
      if (!f.file.endsWith(".tscn")) f = godot.gamePath(g, `${f.res.replace(/\.\w+$/, "")}.tscn`);
      if (fs.existsSync(f.file)) throw new AppError(`${f.res} exists already. Use game_add and game_change to work on it.`);
      fs.mkdirSync(path.dirname(f.file), { recursive: true });
      await godot.ask({ do: "scene", path: f.res, type: need("type"), name: plainName(a.name) || path.basename(f.file, ".tscn").replace(/(^|[_-])(\w)/g, (_m, _s, c) => c.toUpperCase()) }, signal);
      return `Made ${f.res} with a ${a.type} on top. It is open now.`;
    }
    case "game_add": { const type = String(need("type")), r = await godot.ask({ do: "add", type: /[./]/.test(type) ? res(type) : type, name: plainName(a.name), parent: a.parent ?? "", properties: props(), scene: res(a.scene) ?? "" }, signal); return `Added ${nodeLine(r)}.${r.note ? ` ${r.note}` : ""}`; }
    case "game_change": { const r = await godot.ask({ do: "change", node: need("node"), name: plainName(a.name), parent: a.parent ?? "", properties: props(), scene: res(a.scene) ?? "" }, signal); return `Now: ${nodeLine(r)}.${r.note ? ` ${r.note}` : ""}`; }
    case "game_remove": { const r = await godot.ask({ do: "remove", node: need("node"), scene: res(a.scene) ?? "" }, signal); return `Removed ${r.removed}.`; }
    case "game_write": {
      const text = showLast(String(a.text ?? a.content ?? a.code ?? need("text")).replace(/^```\w*\n([\s\S]*?)\n?```\s*$/, "$1")), keep = /\.gd$/i.test(String(a.path)) ? tidy(text) : text;
      const f = godot.writeText(g, need("path"), keep), r = await godot.ask({ do: "check", path: f.res }, signal);
      if (r.errors.length) return `Wrote ${f.res}, but it doesn't work yet:\n${list(r.errors)}\n\nWrite it again with this fixed.`;
      if (a.node) { const n = await godot.ask({ do: "change", node: a.node, properties: { script: f.res }, scene: "" }, signal); return `Wrote ${f.res}. It has no errors and is attached to ${n.node}.`; }
      return `Wrote ${f.res}. ${f.res.endsWith(".gd") ? "It has no errors. It runs once it is attached to a node." : ""}`.trim();
    }
    case "game_setup": {
      const keys = typeof a.keys === "string" ? JSON.parse(a.keys) : a.keys;
      if (keys && (typeof keys !== "object" || Object.keys(keys).some((k) => !/^[\w ]{1,40}$/.test(k)))) throw new AppError("Name each action with plain letters, such as jump or move_left.");
      await godot.ask({ do: "setup", main_scene: res(a.main_scene), title: a.title ? String(a.title).slice(0, 60) : undefined, width: a.width, height: a.height, keys }, signal);
      return `Saved. ${[a.main_scene && `The game starts with ${res(a.main_scene)}.`, keys && `Keys: ${Object.entries(keys).map(([k, v]) => `${k} is ${[v].flat().join(" or ")}`).join(", ")}.`].filter(Boolean).join(" ")}`.trim();
    }
    case "game_import": {
      const { data, ext } = await from(String(need("from")).trim(), ctx);
      let to = String(need("path"));
      if (path.extname(to).toLowerCase() !== ext) to = `${to.replace(/\.\w+$/, "")}${ext}`;
      return `The file is in the game as ${(await godot.addToGame(g.id, to, data)).path}.`;
    }
    case "game_play": {
      if (!player) throw new AppError("Games can be played only in the LocAI app.");
      ctx.note?.("Building the game");
      const { url } = await godot.playGame(g.id, { signal, note: ctx.note });
      ctx.note?.("Playing the game");
      const r = await player({ url, seconds: Math.min(30, Math.max(1, Number(a.seconds) || 3)), steps: readSteps(String(a.keys ?? "")), signal });
      ctx.note?.("");
      if (r.picture) ctx.attach?.(saveMedia(r.picture, "image/jpeg", `${g.name}.jpg`));
      const plain = (k: (s: string) => boolean) => [...new Set(r.said.filter((s) => k(s.kind)).map((s) => s.text.replace(/^\s+at: /gm, "at ").trim()))].filter((s) => s && !/^(Godot Engine v|OpenGL API|WebGL|The AudioContext)/.test(s));
      const bad = plain((k) => k === "error"), rest = plain((k) => k !== "error");
      return [r.stopped, bad.length ? `Errors while playing:\n${bad.slice(0, 12).join("\n").slice(0, 5000)}\n\nFix these, then play it again.` : r.stopped ? "" : "It ran without errors.", rest.length && `It printed:\n${rest.slice(-40).join("\n").slice(0, 4000)}`, r.picture && "The user can see a picture of the end in the chat."].filter(Boolean).join("\n\n");
    }
    case "game_export": {
      const to = need("to"), e = godot.exportGame(g.id, to, signal);
      ctx.note?.("Building the game");
      const folder = await e.done;
      return `Built "${g.name}" for ${to === "web" ? "the web" : "Windows"} in ${folder}. The user can open that folder from the Godot page.${to === "web" ? " A browser plays it once the folder is on a web server, such as a page on itch.io." : ""}`;
    }
    case "game_code": { const r = await godot.ask({ do: "code", code: showLast(String(need("code"))) }, signal); if (r.errors.length) throw new AppError(list(r.errors)); return r.value || "Done. It returned nothing."; }
  }
  throw new AppError("There is no tool with that name.");
}
const plainName = (n: unknown) => String(n ?? "").replace(/[.:@/"%\x00-\x1f]/g, " ").trim().slice(0, 60);
/** Godot refuses a file that mixes tabs and spaces at the start of lines, which small models often do. */
export function tidy(text: string) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"), wide = lines.map((l) => l.match(/^\t* +/)?.[0].replace(/\t/g, "    ").length || 0).filter(Boolean);
  if (!wide.length) return text;
  const step = wide.some((n) => n % 4) && wide.every((n) => n % 2 === 0) ? 2 : 4;
  return lines.map((l) => { const lead = l.match(/^[\t ]*/)![0]; return lead.includes(" ") ? "\t".repeat(Math.round(lead.replace(/\t/g, " ".repeat(step)).length / step)) + l.slice(lead.length) : l; }).join("\n");
}
async function about(scene?: string) {
  const i = await godot.ask({ do: "about" }), at = scene || i.scene || (i.main && i.main.startsWith("res://") ? i.main : "");
  let nodes = "";
  if (at) try { const t = await godot.ask({ do: "tree", scene: at }); nodes = `Scene ${t.scene}:\n${t.nodes.map(nodeLine).join("\n")}`; } catch (e) { nodes = errText(e); }
  const keys = Object.entries<string[]>(i.actions).map(([k, v]) => `${k}: ${v.join(", ").replace(/ - Physical/g, "")}`).join("; ");
  return [`Files: ${i.files.map((f: any) => f.path).join(", ") || "none yet"}`, `Starts with: ${i.main || "no scene chosen yet"}. Window: ${i.width} by ${i.height}. Keys: ${keys || "none yet"}.`, nodes || "There is no scene yet. Make one with game_scene."].join("\n\n");
}
