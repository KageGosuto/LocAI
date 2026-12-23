// Programs that ship with LocAI and run beside it, such as Godot. A model works in one while the person watches live pictures
// of it, takes over in the program's own window, and hands it back. This file knows nothing about what a program does.
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { AppError, announce, db, notFound } from "./core.ts";

export interface ProgramAsk { run: string; call: string; label: string; text: string; rest: string; always: boolean }
export interface ProgramState {
  id: string; name: string; running: boolean; starting: boolean;
  project: string;
  /** Who has it now. Nobody else can change anything meanwhile. */
  by: "model" | "you";
  chat: string; run: string; model: string;
  /** One plain line about the current step. */
  doing: string; waiting: boolean; ask: ProgramAsk | null;
  /** The native window, for a program that has one worth capturing. */
  handle?: string;
  /** The person uses it right on its page in LocAI, not in a window of its own. */
  inside: boolean;
  /** Its window can be shown on its page. The desktop app on Windows does that. */
  embeds: boolean;
  /** They only opened its page. A model that needs the program may have it, and it goes back when they leave. */
  lent: boolean;
  /** False when it runs here without a window, so there is nothing to take over. */
  window?: boolean;
  problem: string;
}
interface Hooks {
  /** Brings the program's own window up for the person, or puts it away again. Inside, LocAI places the window on its page. */
  show(on: boolean, inside: boolean): Promise<void>;
  /** The program copes with a window that has no frame and any size, so its page can hold it. */
  embeds?: boolean;
  /** Somebody looks at the pictures, or nobody does any more. */
  watch?(on: boolean): void;
}

const all = new Map<string, Program>();
export const getProgram = (id: string) => { const p = all.get(id); if (!p) throw notFound("That program"); return p; };
export const programs = () => [...all.values()];

export class Program {
  readonly state: ProgramState;
  private turns = new EventEmitter().setMaxListeners(0);
  private pictures = new EventEmitter().setMaxListeners(0);
  private last: Buffer | null = null;
  private hooks: Hooks;
  private queued: NodeJS.Timeout | null = null;
  constructor(id: string, name: string, hooks: Hooks) {
    this.state = { id, name, running: false, starting: false, project: "", by: "model", chat: "", run: "", model: "", doing: "", waiting: false, ask: null, problem: "", inside: false, lent: false, embeds: !!hooks.embeds };
    this.hooks = hooks;
    all.set(id, this);
  }
  update(p: Partial<ProgramState>) {
    Object.assign(this.state, p);
    this.queued ??= setTimeout(() => { this.queued = null; announce(this.state.id); }, 40);
  }
  /** What the interface and phones may know. */
  seen() {
    const s = this.state;
    return { ...s, chatTitle: s.chat ? (db.prepare("SELECT title FROM chats WHERE id=?").get(s.chat) as any)?.title || "" : "" };
  }

  // Pictures
  picture() { return this.last; }
  /** Hands over a new picture as JPEG. */
  pictured(jpeg: Buffer) { this.last = jpeg; this.pictures.emit("new", jpeg); }
  /** Calls f with each new picture until the returned function is called. The program only makes pictures while someone looks. */
  look(f: (jpeg: Buffer) => void) {
    this.pictures.on("new", f);
    if (this.last) f(this.last);
    if (this.pictures.listenerCount("new") === 1) this.hooks.watch?.(true);
    return () => { this.pictures.off("new", f); if (!this.pictures.listenerCount("new")) this.hooks.watch?.(false); };
  }
  get watched() { return this.pictures.listenerCount("new") > 0; }
  /** The pictures as a stream that an <img> can show. */
  stream(res: ServerResponse) {
    res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=picture", "cache-control": "no-store", connection: "close" });
    let full = false, next: Buffer | null = null;
    const send = (b: Buffer) => {
      // A slow window gets the newest picture, not every one.
      if (full) { next = b; return; }
      full = !res.write(Buffer.concat([Buffer.from(`--picture\r\ncontent-type: image/jpeg\r\ncontent-length: ${b.length}\r\n\r\n`), b, Buffer.from("\r\n")]));
    };
    res.on("drain", () => { full = false; if (next) { const b = next; next = null; send(b); } });
    // Chromium shows a picture only once the next one begins, so the last one is sent again when things are quiet.
    let quiet: NodeJS.Timeout | undefined;
    const stop = this.look((b) => { send(b); clearTimeout(quiet); quiet = setTimeout(() => send(b), 250); });
    res.on("close", () => { clearTimeout(quiet); stop(); });
  }

  // Taking turns
  async take(inside = false, lent = false) {
    if (!this.state.running) throw new AppError(`${this.state.name} isn't running.`);
    if (this.state.window === false) throw new AppError(`${this.state.name} can't open its window on this computer, so only models can use it.`);
    // Opening a page never takes a program out of a model's hands.
    if (lent && (this.state.run || this.state.by === "you")) return;
    this.update({ by: "you", doing: "", lent });
    await this.hooks.show(true, inside);
    if (this.state.by === "you") this.update({ inside });
  }
  async give() {
    if (this.state.by === "model") return;
    const { inside } = this.state;
    this.update({ inside: false });
    if (this.state.running) await this.hooks.show(false, inside);
    this.update({ by: "model", lent: false });
    this.turns.emit("turn");
  }
  /** Waits while the person has the program. True when there was something to wait for, so what a model knew may be out of date. */
  async turn(signal: AbortSignal, note?: (s: string) => void, hold?: (on: boolean) => void): Promise<boolean> {
    if (this.state.by === "model") return false;
    if (this.state.lent) { await this.give(); return true; }
    this.update({ waiting: true });
    hold?.(true);
    note?.(`You have ${this.state.name}. The model continues when you hand it back.`);
    try {
      while ((this.state.by as string) !== "model") {
        signal.throwIfAborted();
        await new Promise<void>((ok, no) => {
          const stop = () => { this.turns.off("turn", go); no(signal.reason); }, go = () => { signal.removeEventListener("abort", stop); ok(); };
          this.turns.once("turn", go);
          signal.addEventListener("abort", stop, { once: true });
        });
      }
    } finally { hold?.(false); note?.(""); this.update({ waiting: false }); }
    return true;
  }
  /** Gives the program to one answer at a time. */
  claim(chat: string, run: string, model: string) {
    const s = this.state;
    if (s.run && s.run !== run) throw new AppError(`Another chat is using ${s.name} now. Try again when it is done.`);
    if (s.run !== run || s.chat !== chat || s.model !== model) this.update({ chat, run, model });
  }
  rest(run: string) { if (this.state.run === run) this.update({ run: "", doing: "", waiting: false, ask: null }); }
  ended(problem = "") {
    this.last = null;
    this.update({ running: false, starting: false, project: "", by: "model", doing: "", problem, inside: false, lent: false, handle: undefined });
    this.turns.emit("turn");
  }
}
/** Once an answer ends, no program waits for it any more. */
export const programsRest = (run: string) => { for (const p of all.values()) p.rest(run); };
