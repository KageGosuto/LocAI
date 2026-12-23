// Lets a chat model make pictures, video and sound. Only what is ready on this computer is offered.
import fs from "node:fs";
import path from "node:path";
import { allowedPath, guarded, policy } from "./access.ts";
import { AppError, settings } from "./core.ts";
import { creationFile, getCreation, make, usual, type Order } from "./create.ts";
import type { Kind } from "./makers.ts";
import type { ToolContext, ToolSpec } from "./tools.ts";

const str = (description: string) => ({ type: "string", description });
const spec = (name: string, label: string, kind: "make" | "change", description: string, properties: any, required: string[]): ToolSpec => ({ name, label, kind, description, parameters: { type: "object", properties, required } });
const shape = { type: "string", enum: ["square", "wide", "tall"], description: "Shape of the frame" };
const from = str('Picture to start from: the id of one made earlier, "attached" for the newest picture the user sent, or a file path.');
const kinds: Record<string, Kind> = { make_picture: "image", make_video: "video", make_speech: "speech", make_music: "music", make_sound: "sound" };

/** The tools that would work right now. */
export function makeTools(): ToolSpec[] {
  if (!policy().makeMedia) return [];
  const has = (k: Kind) => usual(k), out: ToolSpec[] = [];
  const editing = !!usual("image", (m) => !!m.from), moving = !!usual("video", (m) => !!m.from), voice = usual("speech");
  if (has("image") || editing) out.push(spec("make_picture", "Make a picture", "make", `Make a picture from a description${editing ? ", or change a picture" : ""}. The user sees the result in the chat.`, { prompt: str(editing ? "What the picture shows, in detail. When changing a picture, only say what should change." : "What the picture shows, in detail"), shape, ...(editing ? { picture: from } : {}) }, ["prompt"]));
  if (has("video") || moving) out.push(spec("make_video", "Make a video", "make", `Make a clip of a few seconds from a description${moving ? ", or bring a picture to life" : ""}. It can take many minutes, so make one only when the user asks for video.`, { prompt: str("What happens in the clip, in detail"), seconds: { type: "number", description: `Length, from ${usual("video")?.shortest || 1} to 5` }, shape, ...(moving ? { picture: from } : {}) }, ["prompt"]));
  if (voice) out.push(spec("make_speech", "Speak out loud", "make", "Turn text into spoken audio that the user can play in the chat.", { text: str("The exact words to speak"), ...(voice.describe ? { voice: str("What the voice sounds like: age, mood, pace, accent. Don't name real people.") } : voice.voices ? { voice: { type: "string", enum: voice.voices.map((v) => v.name), description: "Which voice to use. It must speak the language of the text." } } : {}), ...(voice.tongues ? { language: { type: "string", enum: voice.tongues.map(([, name]) => name), description: "The language of the text" } } : {}) }, ["text"]));
  if (has("music")) out.push(spec("make_music", "Make music", "make", "Make a song or instrumental piece that the user can play in the chat.", { description: str("Style, instruments, mood and tempo"), ...(usual("music")!.sings ? { lyrics: str("Words to sing. Leave out for instrumental music.") } : {}), seconds: { type: "number", description: `Length, from 10 to ${usual("music")!.longest}` } }, ["description"]));
  if (has("sound")) out.push(spec("make_sound", "Make a sound effect", "make", "Make a sound effect or background noise that the user can play in the chat.", { description: str("The sound, in English"), seconds: { type: "number", description: `Length, from 1 to ${usual("sound")!.longest}` } }, ["description"]));
  return out;
}
/** The same tools for the Tools page, including the ones that still need a model. */
export const makeList = () => ([["image", "Make a picture", "From a description, or by changing a picture."], ["video", "Make a video", "Short clips, from a description or a picture."], ["speech", "Speak out loud", "Turns text into spoken audio."], ["music", "Make music", "Songs and instrumental pieces."], ["sound", "Make a sound effect", "Effects and background noise."]] as [Kind, string, string][])
  .map(([k, label, about]) => ({ name: `make_${k}`, label, kind: "make", about, online: false, on: settings().makeMedia && !!usual(k), off: settings().makeMedia ? "Needs a model from the Create page" : "Turned off" }));
export const saveTool = spec("save_creation", "Save to a folder", "change", "Copy a picture, video or sound that was made in LocAI to a file. Its id is in the result of the tool that made it.", { id: str("The id of what was made"), path: str("Path of the new file") }, ["id", "path"]);

/** The place a creation would be saved, with the right ending. */
export function saveTarget(id: string, to: string) {
  const ext = path.extname(creationFile(id)), p = allowedPath(to, true);
  if (fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) throw new AppError("Give a file name, not only a folder.");
  return p.toLowerCase().endsWith(ext) ? p : allowedPath(p + ext, true);
}
export function saveCreation(id: string, to: string) {
  const p = saveTarget(id, to);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.copyFileSync(creationFile(id), p);
  return `Saved ${p}.`;
}

/** Whether a call brought a picture from this computer into the chat. */
export const startsFromFile = (args = "") => { try { const v = String(JSON.parse(args).picture ?? "").trim(); return !!v && !/^(attached|[0-9a-f]{16})$/i.test(v); } catch { return false; } };
async function pictureFrom(v: string, ctx: ToolContext): Promise<Partial<Order>> {
  if (/^attached$/i.test(v)) {
    const m = ctx.picture?.()?.match(/^data:[^,]*;base64,(.*)$/s);
    if (!m) throw new AppError("The user hasn't sent a picture in this chat.");
    return { picture: Buffer.from(m[1], "base64") };
  }
  if (/^[0-9a-f]{16}$/.test(v)) return { source: getCreation(v).id };
  return guarded("read", ctx.signal, async () => {
    const p = allowedPath(v);
    if (fs.statSync(p).size > 40e6) throw new AppError("That picture is too large.");
    return { picture: fs.readFileSync(p) };
  });
}

export async function runMake(name: string, a: any, ctx: ToolContext): Promise<string> {
  const kind = kinds[name], prompt = String(a.prompt ?? a.text ?? a.description ?? "");
  if (!policy().makeMedia) throw new AppError("The user has this turned off.");
  const start = a.picture ? await pictureFrom(String(a.picture).trim(), ctx) : {};
  const c = await guarded("make", ctx.signal, (signal) => make({ kind, prompt, shape: a.shape, seconds: a.seconds, voice: a.voice, style: a.voice, lyrics: a.lyrics, language: a.language, chat: ctx.chat, ...start }, signal, ctx.note).done);
  ctx.attach?.({ type: c.kind === "image" ? "image" : c.kind === "video" ? "video" : "audio", url: c.url, name: `${c.id}${path.extname(c.file)}`, mime: c.mime });
  return `Done. The ${{ image: "picture", video: "video", speech: "speech", music: "music", sound: "sound", listen: "text" }[c.kind]} is in the chat and the user can already see it. Its id is ${c.id}. Don't write a link or a path to it.`;
}
