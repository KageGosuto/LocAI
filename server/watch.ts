// What a paired phone may see of a program that runs beside LocAI: what is going on, and the live picture. Nothing here can
// change the program.
import type { ServerResponse } from "node:http";
import { getRun } from "./chat.ts";
import { bus } from "./core.ts";
import { sse } from "./http.ts";
import { getProgram, programs, type Program } from "./programs.ts";

/** The state without the parts that only somebody at the computer needs. */
const outline = (p: Program) => {
  const s = p.seen();
  // The first question comes before a model has the program, so the chat is found through the answer that asks.
  if (s.ask && !s.run) try { s.chat = getRun(s.ask.run).chat; s.chatTitle = ""; } catch { /* It just ended. */ }
  return { id: s.id, name: s.name, running: s.running, starting: s.starting, project: s.project, by: s.by, lent: s.lent, chat: s.chat, chatTitle: s.chatTitle, model: s.run ? s.model : "", working: !!(s.run || s.ask), doing: s.doing, waiting: s.waiting, window: s.window !== false, asks: s.ask ? `${s.ask.label}. ${s.ask.text}` : "" };
};
export const watchable = () => programs().map(outline);

/** Sends the state and each new picture for as long as somebody looks. A slow phone gets the newest picture, not every one. */
export function watch(id: string, res: ServerResponse) {
  const p = getProgram(id), s = sse(res);
  let next: Buffer | null = null;
  const send = (b: Buffer) => { if (res.writableNeedDrain) next = b; else s.send({ picture: b.toString("base64") }); };
  const state = () => s.send({ state: outline(p) });
  const news = (e: { topic: string }) => { if (e.topic === id) state(); };
  state();
  bus.on("event", news);
  res.on("drain", () => { if (next) { const b = next; next = null; send(b); } });
  const stop = p.look(send);
  s.onClose(() => { bus.off("event", news); stop(); });
}
