// The browser that the person and their models share. This file keeps the tabs, who has each one, and what a model's tab
// may reach. The pages themselves live in the desktop window (electron/browser.ts), which is handed in as a driver.
import { EventEmitter } from "node:events";
import net from "node:net";
import { AppError, announce, db, kvGet, kvSet, newId, notFound, settings } from "./core.ts";
import { isPrivate } from "./tools.ts";

export interface Driver {
  start(h: Hooks): void;
  create(id: string): void;
  has(id: string): boolean;
  close(id: string): void;
  load(id: string, url: string): void;
  move(id: string, to: "back" | "forward" | "reload" | "stop"): void;
  loading(id: string): boolean;
  run(id: string, code: string): Promise<any>;
  click(id: string, x: number, y: number): Promise<void>;
  insert(id: string, text: string): Promise<void>;
  enter(id: string): Promise<void>;
  /** What the page announced since the last time, such as messages it popped up. */
  said(id: string): string[];
  setModel(id: string, on: boolean): void;
  find(id: string, text: string, next?: "back" | "on"): void;
  zoom(id: string, by: number): number;
  /** Empty when they can't be known here, because a proxy looks names up. */
  addresses(url: string): Promise<string[]>;
  clear(): Promise<void>;
}
export interface Hooks {
  changed(id: string, patch: Partial<Tab>): void;
  visited(id: string): void;
  opened(parent: string, behind: boolean): string | null;
  closed(id: string): void;
  touched(id: string): void;
  wants(text: string): void;
  isModel(id: string): boolean;
  note(id: string, text: string): void;
  found(id: string, text: string): void;
  allow(id: string, r: { url: string; method: string; page: boolean }): Promise<boolean>;
}
export interface Ask { run: string; call: string; label: string; text: string; once: boolean; rest: string }
export interface Tab {
  id: string; url: string; title: string; icon: string; loading: boolean; back: boolean; forward: boolean; error: string; note: string; found: string; zoom: number;
  /** Who has the tab now. */
  by: "you" | "model";
  /** Whether models may use it once the person gives it back. */
  shared: boolean;
  chat: string;
  run: string;
  /** What a model is doing in it, or is waiting for. */
  doing: string; request: string; waiting: boolean; ask: Ask | null;
}
/** Kept out of what the interface sees. */
interface Inner { trusted: Set<string>; mayPost: number; blocked: string }

let driver: Driver | null = null;
const tabs = new Map<string, Tab & Inner>();
const turns = new EventEmitter().setMaxListeners(0);
const current = new Map<string, string>();
const MOST = 30, MOST_EACH = 8;

export const browserReady = () => !!driver;
export const drive = () => { if (!driver) throw new AppError("The browser works in the LocAI desktop app only."); return driver; };
export const getTab = (id: string) => { const t = tabs.get(id); if (!t) throw notFound("That tab"); return t; };

let queued: any = null;
const tell = () => { queued ??= setTimeout(() => { queued = null; announce("browser"); }, 40); };
let saving: any = null;
const remember = () => { clearTimeout(saving); saving = setTimeout(keepTabs, 500); };
const keepTabs = () => kvSet("browserTabs", [...tabs.values()].filter((t) => t.url).map((t) => ({ url: t.url, title: t.title })).slice(0, MOST));

export function openBrowser(d?: Driver) {
  tabs.clear(); current.clear();
  driver = d || null;
  db.exec(`CREATE TABLE IF NOT EXISTS browser_history(url TEXT PRIMARY KEY, title TEXT NOT NULL, at INTEGER NOT NULL, visits INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS browser_saved(url TEXT PRIMARY KEY, title TEXT NOT NULL, at INTEGER NOT NULL);`);
  if (!d) return;
  d.start(hooks);
  // Tabs come back asleep and load when they are looked at. They are the person's again, whoever had them.
  for (const t of kvGet<{ url: string; title: string }[]>("browserTabs", [])) blank({ url: t.url, title: t.title });
}
export function closeBrowser() {
  if (!driver) return;
  clearTimeout(saving); clearTimeout(queued); queued = null;
  keepTabs();
  driver = null;
}
function blank(p: Partial<Tab>) {
  const t: Tab & Inner = { id: newId("t"), url: "", title: "", icon: "", loading: false, back: false, forward: false, error: "", note: "", found: "", zoom: 1, by: "you", shared: false, chat: "", run: "", doing: "", request: "", waiting: false, ask: null, trusted: new Set(), mayPost: 0, blocked: "", ...p };
  tabs.set(t.id, t);
  return t;
}
const wake = (t: Tab) => {
  if (drive().has(t.id)) return;
  driver!.create(t.id);
  if (t.url) driver!.load(t.id, t.url);
};
export function update(t: Tab, p: Partial<Tab & Inner>) { Object.assign(t, p); tell(); }
function setBy(t: Tab & Inner, p: Partial<Tab & Inner>) {
  update(t, p);
  driver?.setModel(t.id, t.by === "model");
  turns.emit(t.id);
}

const hooks: Hooks = {
  changed: (id, p) => { const t = tabs.get(id); if (!t) return; for (const k of Object.keys(p) as (keyof Tab)[]) if (p[k] === undefined) delete p[k]; update(t, p); if (p.url) remember(); },
  visited: (id) => {
    const t = tabs.get(id);
    if (!t || !/^https?:/.test(t.url) || t.error) return;
    db.prepare("INSERT INTO browser_history(url,title,at) VALUES(?,?,?) ON CONFLICT(url) DO UPDATE SET title=excluded.title, visits=visits+(excluded.at-at>10000), at=excluded.at").run(t.url.slice(0, 2000), (t.title || t.url).slice(0, 300), Date.now());
    db.exec("DELETE FROM browser_history WHERE url IN (SELECT url FROM browser_history ORDER BY at DESC LIMIT -1 OFFSET 5000)");
  },
  opened: (parent, behind) => {
    const p = tabs.get(parent);
    if (!p || tabs.size >= MOST || (p.by === "model" && ofChat(p.chat).length >= MOST_EACH)) return null;
    const t = blank(p.by === "model" ? { by: "model", shared: true, chat: p.chat, run: p.run } : {});
    if (p.by === "model") current.set(p.chat, t.id);
    announce("browser-show", { id: t.id, chat: t.chat, behind });
    tell();
    return t.id;
  },
  closed: (id) => forget(id),
  touched: (id) => { const t = tabs.get(id); if (t?.by === "model") takeOver(id); },
  wants: (text) => { const t = newTab(text); announce("browser-show", { id: t.id, chat: "" }); },
  isModel: (id) => tabs.get(id)?.by === "model",
  note: (id, note) => { const t = tabs.get(id); if (!t) return; update(t, { note }); if (note) setTimeout(() => { if (t.note === note) update(t, { note: "" }); }, 6000); },
  found: (id, found) => { const t = tabs.get(id); if (t) update(t, { found }); },
  allow: async (id, r) => {
    const t = tabs.get(id), u = new URL(r.url);
    if (await local(u) && !t?.trusted.has(u.host)) { if (t && r.page) t.blocked = "Addresses on this computer or its network are closed to models. The user can open the page and hand the tab over."; return false; }
    // A page change that sends data has to come from a press that was checked.
    if (t && r.page && r.method !== "GET" && r.method !== "HEAD" && Date.now() > t.mayPost) { t.blocked = "The page tried to send a form without its button being pressed, so it was stopped. Press the button itself, or use browse_handoff."; return false; }
    return true;
  },
};
const looked = new Map<string, { at: number; bad: boolean }>();
async function local(u: URL) {
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (net.isIP(host)) return isPrivate(host);
  if (/^localhost$|\.(localhost|local|internal|lan|home|home\.arpa|localdomain)$/i.test(host) || !host.includes(".")) return true;
  const old = looked.get(host);
  if (old && Date.now() - old.at < 20000) return old.bad;
  const bad = (await driver!.addresses(u.href.replace(/^ws/, "http"))).some(isPrivate);
  if (looked.size > 500) looked.clear();
  looked.set(host, { at: Date.now(), bad });
  return bad;
}
function forget(id: string) {
  if (!tabs.delete(id)) return;
  for (const [c, t] of current) if (t === id) current.delete(c);
  turns.emit(id); tell(); remember();
}

/** Turns what someone typed into an address, or into a search. */
export function toAddress(text: string) {
  const s = text.trim();
  if (/^https?:\/\/\S+$/i.test(s)) { try { return new URL(s).href; } catch { /* Searched for below. */ } }
  if (/^(localhost|[\w-]+(\.[\w-]+)+|\d+(\.\d+){3}|\[[\da-f:]+\])(:\d+)?([/?#]\S*)?$/i.test(s) && !/^\d+(\.\d+)?$/.test(s)) {
    const plain = /^(localhost|\[|\d+\.\d+\.\d+\.\d+)/i.test(s);
    try { return new URL(`${plain ? "http" : "https"}://${s}`).href; } catch { /* Searched for below. */ }
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(s)}`;
}

// What the person does.
export function newTab(text = "") {
  drive();
  if (tabs.size >= MOST) throw new AppError(`Close a tab first. The browser keeps up to ${MOST} open.`);
  const t = blank({ url: text ? toAddress(text) : "" });
  if (text) wake(t);
  tell(); remember();
  return t;
}
export const showTab = (id: string) => { const t = getTab(id); if (t.url) wake(t); };
export function closeTab(id: string) { getTab(id); driver?.close(id); forget(id); }
export function goTo(id: string, text: string) {
  const t = getTab(id);
  if (t.by === "model") takeOver(id);
  drive().create(id);
  const url = toAddress(text);
  update(t, { url, error: "", loading: true });
  driver!.load(id, url);
}
export function takeOver(id: string) {
  const t = getTab(id);
  // A chat that is in the middle of something waits for the tab. Otherwise it is simply the person's again.
  setBy(t, t.run ? { by: "you", doing: "" } : { by: "you", shared: false, chat: "", doing: "", request: "" });
}
export function handOver(id: string, chat = "") {
  const t = getTab(id);
  if (!settings().browserAccess && !t.run) throw new AppError("Turn on the browser for models first.");
  if (!t.url) throw new AppError("Open a page first.");
  wake(t);
  // Handing over a page from this computer or network is how the person opens that one address to the model.
  try { const u = new URL(t.url); t.trusted.add(u.host); } catch { /* No address. */ }
  setBy(t, { by: "model", shared: true, chat: t.run ? t.chat : chat, request: "", waiting: false });
}
export function moveTab(id: string, to: "back" | "forward" | "reload" | "stop") { const t = getTab(id); if (t.by === "model" && to !== "stop") takeOver(id); wake(t); driver!.move(id, to); }
export function findIn(id: string, text: string, next?: "back" | "on") { wake(getTab(id)); driver!.find(id, text, next); }
export function zoomTab(id: string, by: number) { const t = getTab(id); wake(t); update(t, { zoom: driver!.zoom(id, by) }); }

export function browserState() {
  return {
    available: !!driver, on: settings().browserAccess,
    tabs: [...tabs.values()].map(({ trusted, mayPost, blocked, ...t }) => ({ ...t, chatTitle: t.chat ? (db.prepare("SELECT title FROM chats WHERE id=?").get(t.chat) as any)?.title || "" : "", saved: !!t.url && !!db.prepare("SELECT 1 FROM browser_saved WHERE url=?").get(t.url) })),
  };
}
export function places(q: string) {
  const like = `%${q.trim().replace(/[\\%_]/g, "\\$&")}%`, w = "(url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\')";
  return { saved: db.prepare(`SELECT url,title FROM browser_saved WHERE ${w} ORDER BY at DESC LIMIT 60`).all(like, like), history: db.prepare(`SELECT url,title,at FROM browser_history WHERE ${w} ORDER BY at DESC LIMIT 60`).all(like, like) };
}
export function savePage(url: string, title: string, on: boolean) {
  if (!/^https?:\/\//.test(url)) throw new AppError("Open a page first.");
  if (on) db.prepare("INSERT OR REPLACE INTO browser_saved VALUES(?,?,?)").run(url, String(title || url).slice(0, 300), Date.now());
  else db.prepare("DELETE FROM browser_saved WHERE url=?").run(url);
  tell();
}
export async function clearBrowser() { db.exec("DELETE FROM browser_history"); await driver?.clear(); tell(); }

// What a chat does.
export const ofChat = (chat: string) => [...tabs.values()].filter((t) => t.shared && t.chat === chat);
/** Tabs shared with whichever chat needs one. An agent works unwatched, so it gets only tabs handed to its own chat. */
const unclaimed = (chat: string) => (db.prepare("SELECT 1 FROM chats WHERE id=? AND agent IS NOT NULL").get(chat) ? [] : [...tabs.values()].filter((t) => t.shared && !t.chat));
export const sharedCount = (chat: string) => ofChat(chat).length + unclaimed(chat).length;
/** The tab a chat is working in. A tab the person handed over goes to the first chat that uses it. */
export function chatTab(chat: string, run: string) {
  const mine = ofChat(chat);
  let t = tabs.get(current.get(chat) || "");
  if (!t || !mine.includes(t)) t = unclaimed(chat)[0] || mine.at(-1);
  if (t) { current.set(chat, t.id); update(t, { chat, run }); }
  return t;
}
export function chatOpens(chat: string, run: string) {
  if (tabs.size >= MOST || ofChat(chat).length >= MOST_EACH) throw new AppError("Too many tabs are open. Close one with browse_go first.");
  const t = blank({ by: "model", shared: true, chat, run });
  drive().create(t.id);
  current.set(chat, t.id);
  announce("browser-show", { id: t.id, chat });
  tell();
  return t;
}
export function chatPicks(chat: string, run: string, id: string) { const t = getTab(id); current.set(chat, id); update(t, { chat, run }); return t; }
export const chatTabs = (chat: string) => [...ofChat(chat), ...unclaimed(chat)];

/** Waits while the person has the tab. */
export async function turn(t: Tab, signal: AbortSignal, note?: (s: string) => void, hold?: (on: boolean) => void): Promise<boolean> {
  if (t.by === "model") return false;
  update(t, { waiting: true });
  hold?.(true);
  note?.("You have this tab. The model continues when you hand it back.");
  try {
    while (tabs.has(t.id) && (t.by as string) !== "model") {
      if (!t.shared) throw new AppError("The user kept that tab for themselves.");
      signal.throwIfAborted();
      await new Promise<void>((ok, no) => {
        const stop = () => { turns.off(t.id, go); no(signal.reason); }, go = () => { signal.removeEventListener("abort", stop); ok(); };
        turns.once(t.id, go);
        signal.addEventListener("abort", stop, { once: true });
      });
    }
  } finally { hold?.(false); note?.(""); if (tabs.has(t.id)) update(t, { waiting: false }); }
  if (!tabs.has(t.id)) throw new AppError("The user closed that tab.");
  return true;
}
/** Gives the tab to the person with a request, such as signing in. */
export function requestHelp(t: Tab, request: string) { setBy(t as any, { by: "you", doing: "", request }); announce("browser-show", { id: t.id, chat: t.chat }); }

/** Once an answer ends nothing waits any more, so tabs the person took stay theirs. */
export function chatRests(chat: string, run: string) {
  for (const t of tabs.values()) if (t.chat === chat && t.run === run) update(t, { run: "", doing: "", request: "", waiting: false, ask: null, ...(t.by === "you" ? { shared: false, chat: "" } : {}) });
}
/** Turning the browser off for models, or for one agent's chats, gives their tabs back. */
export function takeAllBack(chats?: string[]) { for (const t of tabs.values()) if (t.shared && (!chats || chats.includes(t.chat))) setBy(t, { by: "you", shared: false, chat: "", doing: "", request: "", waiting: false }); }
