// Where models are kept: in LocAI's own folder, or in one that the person chose, such as on a larger drive.
import fs from "node:fs";
import path from "node:path";
import { AppError, dataDir, db, kvGet } from "./core.ts";

/** Chat models, the ones that make pictures and sound, and everything that Magnitude keeps. */
export type Part = "chat" | "create" | "magnitude";
const usual: Record<Part, string[]> = { chat: ["models"], create: ["create", "models"], magnitude: ["magnitude", "data"] };
export const parts = Object.keys(usual) as Part[];

/** The chosen folder, or nothing while the models are in LocAI's own. */
export const chosenStore = () => (db ? kvGet("modelStore", "") : "");
export const partIn = (store: string, part: Part) => (store ? path.join(store, part) : path.join(dataDir, ...usual[part]));
/** A chosen folder can be on a drive that isn't connected now. It is never made again then, because that could be on the wrong drive. */
export const storeMissing = () => { const s = chosenStore(); return !!s && !fs.existsSync(s); };
export function needStore() {
  if (storeMissing()) throw new AppError(`The folder with your models, ${chosenStore()}, can't be found. Connect its drive, or choose another folder in Settings.`);
}
/** The folder of one kind of model. It exists, unless the drive is missing. */
export function storeDir(part: Part) {
  const p = partIn(chosenStore(), part);
  if (!storeMissing()) fs.mkdirSync(p, { recursive: true });
  return p;
}

const plain = (p: string) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
export const inside = (p: string, folder: string) => { const a = plain(p), b = plain(folder); return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep); };

let moving = false;
export const isMoving = () => moving;
export const setMoving = (on: boolean) => { moving = on; };
/** For everything that would add, use up or remove files while they are on their way to another folder. */
export function notMoving() { if (moving) throw new AppError("LocAI is moving your models to another folder. Try again when that is done."); }
