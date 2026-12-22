// Pictures, sound and video that tools return. They are kept as files beside the database, and chats hold their address.
import fs from "node:fs";
import path from "node:path";
import { AppError, dir, newId } from "./core.ts";
import { creationFile, mimes } from "./create.ts";

export interface Media { type: "image" | "audio" | "video" | "link" | "file"; url: string; name: string; mime?: string }
const kinds: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/ogg": "ogg", "audio/flac": "flac", "audio/mp4": "m4a", "video/mp4": "mp4", "video/webm": "webm" };
// Documents are only ever saved, never opened inside LocAI.
const papers: Record<string, string> = { "model/stl": "stl", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx", "application/pdf": "pdf", "text/csv": "csv", "text/markdown": "md", "text/plain": "txt", "application/json": "json" };
const folder = () => dir("media");

export const playable = (mime = "") => mime.split(";")[0].toLowerCase() in kinds;
export function saveMedia(data: Buffer, mime: string, name = ""): Media {
  const m = mime.split(";")[0].toLowerCase(), ext = kinds[m] || papers[m];
  if (!ext) throw new AppError(`LocAI can't show files of the type ${mime}.`);
  if (data.length > 200e6) throw new AppError("That file is too large to keep in a chat.");
  const file = `${newId()}.${ext}`;
  fs.writeFileSync(path.join(folder(), file), data);
  return { type: papers[m] ? "file" : (m.split("/")[0] as Media["type"]), url: `/api/media/${file}`, name: name || file, mime: m };
}
/** The file behind an address made by saveMedia, or null. */
export function mediaFile(url: string) {
  const f = url.match(/^\/api\/media\/([a-f0-9]+\.(\w+))$/);
  if (!f) return null;
  const file = path.join(folder(), f[1]);
  return fs.existsSync(file) ? { file, mime: Object.entries({ ...kinds, ...papers }).find(([, e]) => e === f[2])![0], save: Object.values(papers).includes(f[2]) } : null;
}
/** The same for something made on the Create page or by a chat tool. It may have been deleted since. */
function madeFile(url: string) {
  const id = url.match(/^\/api\/creations\/([a-f0-9]+)\/file$/)?.[1];
  if (!id) return null;
  try { const file = creationFile(id); return fs.existsSync(file) ? { file, mime: mimes[path.extname(file)] } : null; } catch { return null; }
}
export function asDataUrl(url: string) {
  const m = mediaFile(url) || madeFile(url);
  return m && fs.statSync(m.file).size < 20e6 ? `data:${m.mime};base64,${fs.readFileSync(m.file).toString("base64")}` : "";
}
/** Removes the files that a deleted chat was using. */
export function dropMedia(parts: string) {
  for (const [u] of parts.matchAll(/\/api\/media\/[a-f0-9]+\.\w+/g)) { const m = mediaFile(u); if (m) fs.rmSync(m.file, { force: true }); }
}
