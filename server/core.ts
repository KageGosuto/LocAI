// Shared plumbing: data folder, errors, database, settings, secrets and the event bus.
import { DatabaseSync } from "node:sqlite";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const VERSION = "0.9.6";

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export const notFound = (what: string) => new AppError(`${what} was not found.`, 404);
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const newId = (prefix = "") => prefix + randomBytes(8).toString("hex");
export const isWin = process.platform === "win32";
/** What the lists of shipped programs call this system. */
export const system = isWin ? "win" : process.platform === "darwin" ? "mac" : "linux";
export const exe = (name: string) => (isWin ? `${name}.exe` : name);

export interface Cipher {
  encrypt(text: string): string;
  decrypt(text: string): string;
}

export interface Settings {
  modelFolders: string[];
  searchOtherApps: boolean;
  maxLoadedModels: number;
  /** Models may open a skill on their own when it fits the message. */
  autoSkills: boolean;
  /** Notes from earlier chats reach new ones, and models may add to them. */
  memory: boolean;
  engineVariant: string;
  contextSize: number;
  gpuLayers: number;
  flashAttention: "auto" | "on" | "off";
  cacheType: "f16" | "q8_0" | "q4_0";
  threads: number;
  extraArgs: string;
  modelFiles: string[];
  access: "off" | "read" | "edit" | "full";
  accessFolders: string[];
  accessAsk: "changes" | "commands" | "never";
  webAccess: boolean;
  browserAccess: boolean;
  /** Seeing the screen and using the mouse and keyboard. It only counts with access to the whole computer. */
  screenAccess: boolean;
  /** Whether models may work in the programs that ship with LocAI: off, ask or always. One that isn't named here asks. */
  programs: Record<string, string>;
  mcpAsk: boolean;
  makeMedia: boolean;
  searchUrl: string;
  /** Empty means DuckDuckGo, or the SearXNG server when there is an address. */
  searchWith: string;
  systemPrompt: string;
  theme: "system" | "light" | "dark";
  hfEndpoint: string;
  /** Look for newer versions of LocAI, fetch them and put them in. */
  autoUpdate: boolean;
}
const defaults: Settings = {
  modelFolders: [],
  searchOtherApps: true,
  maxLoadedModels: 2,
  autoSkills: true,
  memory: true,
  engineVariant: "auto",
  contextSize: 8192,
  gpuLayers: -1,
  flashAttention: "auto",
  cacheType: "f16",
  threads: 0,
  extraArgs: "",
  modelFiles: [],
  access: "off",
  accessFolders: [],
  accessAsk: "changes",
  webAccess: false,
  browserAccess: false,
  screenAccess: false,
  programs: {},
  mcpAsk: true,
  makeMedia: true,
  searchUrl: "",
  searchWith: "",
  systemPrompt: "",
  theme: "system",
  hfEndpoint: process.env.HF_ENDPOINT || "https://huggingface.co",
  autoUpdate: true,
};

export let dataDir = "";
export let db: DatabaseSync;
export const bus = new EventEmitter();
bus.setMaxListeners(200);
/** Tells every open window that something changed, so it can refetch. */
export const announce = (topic: string, data: unknown = null) => bus.emit("event", { topic, data });

// Headless and desktops without a system key store keep new credentials in memory.
let cipher: Cipher | undefined;
const sessionSecrets = new Map<string, string>();
export function closeSecrets() {
  sessionSecrets.clear();
  cipher = undefined;
}

export const dir = (...parts: string[]) => {
  const p = path.join(dataDir, ...parts);
  fs.mkdirSync(p, { recursive: true });
  return p;
};

export function openCore(folder: string, c?: Cipher) {
  dataDir = folder;
  fs.mkdirSync(folder, { recursive: true });
  closeSecrets();
  cipher = c;
  // A backup or another program may hold the file for a moment.
  db = new DatabaseSync(path.join(folder, "locai.db"), { timeout: 5000 });
  db.exec(`
    PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS secrets(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chats(
      id TEXT PRIMARY KEY, title TEXT NOT NULL, model TEXT, options TEXT NOT NULL DEFAULT '{}',
      leaf TEXT, pinned INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(
      id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, parent TEXT,
      role TEXT NOT NULL, parts TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat);
    CREATE TABLE IF NOT EXISTS presets(id TEXT PRIMARY KEY, name TEXT NOT NULL, options TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS mcp(id TEXT PRIMARY KEY, name TEXT NOT NULL, config TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS collections(id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS documents(
      id TEXT PRIMARY KEY, collection TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      name TEXT NOT NULL, chars INTEGER NOT NULL, chunks INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS passages USING fts5(text, document UNINDEXED, collection UNINDEXED, position UNINDEXED, tokenize='porter unicode61');
    CREATE TABLE IF NOT EXISTS vectors(passage INTEGER PRIMARY KEY, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS decks(id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cards(
      id TEXT PRIMARY KEY, deck TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE, front TEXT NOT NULL, back TEXT NOT NULL,
      timing TEXT NOT NULL DEFAULT '', due INTEGER NOT NULL, started INTEGER);
    CREATE INDEX IF NOT EXISTS cards_due ON cards(deck, due);
    CREATE TABLE IF NOT EXISTS datasets(id TEXT PRIMARY KEY, name TEXT NOT NULL, info TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS recipes(id TEXT PRIMARY KEY, name TEXT NOT NULL, spec TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, config TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT '{}', error TEXT, created INTEGER NOT NULL, finished INTEGER);
    CREATE TABLE IF NOT EXISTS metrics(job TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, step INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS metrics_job ON metrics(job, step);
    CREATE TABLE IF NOT EXISTS downloads(id TEXT PRIMARY KEY, data TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS creations(
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, maker TEXT NOT NULL, prompt TEXT NOT NULL, options TEXT NOT NULL, file TEXT NOT NULL,
      ms INTEGER NOT NULL, chat TEXT, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS creations_created ON creations(created);
    CREATE TABLE IF NOT EXISTS scenes(id TEXT PRIMARY KEY, name TEXT NOT NULL, doc TEXT NOT NULL, step INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS scene_steps(scene TEXT NOT NULL REFERENCES scenes(id) ON DELETE CASCADE, n INTEGER NOT NULL, label TEXT NOT NULL, who TEXT NOT NULL, doc TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(scene, n));
    CREATE TABLE IF NOT EXISTS gguf_cache(path TEXT PRIMARY KEY, stamp TEXT NOT NULL, info TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS access_log(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, chat TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL, outcome TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', collections TEXT NOT NULL DEFAULT '[]', created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY, project TEXT, text TEXT NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, name TEXT NOT NULL, config TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, private INTEGER NOT NULL DEFAULT 0, fresh INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_notes(id INTEGER PRIMARY KEY, agent TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, text TEXT NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_tasks(
      id TEXT PRIMARY KEY, agent TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, title TEXT NOT NULL, prompt TEXT NOT NULL, schedule TEXT NOT NULL,
      persist INTEGER NOT NULL DEFAULT 0, late INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, suggested INTEGER NOT NULL DEFAULT 0, next INTEGER, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_runs(
      id INTEGER PRIMARY KEY, agent TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, task TEXT, title TEXT NOT NULL, prompt TEXT NOT NULL, persist INTEGER NOT NULL DEFAULT 0,
      chat TEXT, status TEXT NOT NULL, report TEXT, seen INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, started INTEGER, finished INTEGER);
    CREATE INDEX IF NOT EXISTS agent_runs_agent ON agent_runs(agent, id);
    -- Version 0.1 could use cloud models and serve other apps. Nothing of that is kept, including saved keys.
    DROP TABLE IF EXISTS providers; DROP TABLE IF EXISTS requests;
    DELETE FROM secrets WHERE key LIKE 'provider:%'; DELETE FROM kv WHERE key='apiKeys';
    UPDATE chats SET model=NULL WHERE model LIKE 'provider:%';
    UPDATE jobs SET status='interrupted', finished=unixepoch()*1000 WHERE status IN ('running','queued','stopping');
  `);
  if (c) migrateSecrets(c);
  if (!(db.prepare("PRAGMA table_info(agents)").all() as any[]).some((c) => c.name === "sites")) db.exec("ALTER TABLE agents ADD COLUMN sites TEXT NOT NULL DEFAULT '[]'");
  if (!(db.prepare("PRAGMA table_info(chats)").all() as any[]).some((c) => c.name === "project")) db.exec("ALTER TABLE chats ADD COLUMN project TEXT");
  if (!(db.prepare("PRAGMA table_info(chats)").all() as any[]).some((c) => c.name === "scene")) db.exec("ALTER TABLE chats ADD COLUMN scene TEXT");
  // parent, root, origin and chain say who handed the work over. used and tries are for picking it up after a restart.
  const runs = (db.prepare("PRAGMA table_info(agent_runs)").all() as any[]).map((c) => c.name);
  for (const [name, type] of [["parent", "INTEGER"], ["root", "INTEGER"], ["origin", "TEXT"], ["chain", "TEXT NOT NULL DEFAULT '[]'"], ["said", "TEXT"], ["told", "INTEGER NOT NULL DEFAULT 0"], ["used", "INTEGER NOT NULL DEFAULT 0"], ["tries", "INTEGER NOT NULL DEFAULT 0"]]) if (!runs.includes(name)) db.exec(`ALTER TABLE agent_runs ADD COLUMN ${name} ${type}`);
  for (const table of ["chats", "access_log"]) if (!(db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some((c) => c.name === "agent")) db.exec(`ALTER TABLE ${table} ADD COLUMN agent TEXT`);
}

export const kvGet = <T>(key: string, fallback: T): T => {
  const row = db.prepare("SELECT value FROM kv WHERE key=?").get(key) as { value: string } | undefined;
  return row ? JSON.parse(row.value) : fallback;
};
export const kvSet = (key: string, value: unknown) =>
  void db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value));

export const settings = (): Settings => {
  const saved = kvGet<Partial<Settings>>("settings", {});
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, (saved as any)[k] ?? v])) as unknown as Settings;
};
export function saveSettings(patch: Partial<Settings>) {
  const clean: Record<string, unknown> = { ...kvGet("settings", {}) };
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    if (!(key in patch)) continue;
    if (typeof patch[key] !== typeof defaults[key]) throw new AppError(`The value for ${key} has the wrong type.`);
    clean[key] = patch[key];
  }
  kvSet("settings", clean);
  announce("settings");
  return settings();
}

export const secretStorage = () => ({
  persistent: !!cipher,
  legacy: !!db.prepare("SELECT 1 FROM secrets WHERE value GLOB 'plain:*' LIMIT 1").get(),
});
export const hasStoredSecret = (key: string) => !!db.prepare("SELECT 1 FROM secrets WHERE key=?").get(key);

function protect(c: Cipher, value: string) {
  try {
    const out = c.encrypt(value);
    if (out && out !== value && !out.startsWith("plain:") && c.decrypt(out) === value) return out;
  } catch { /* Don't put a provider error containing a credential into a response. */ }
  throw new AppError("LocAI couldn't protect this key. Check your system key store and try again.");
}

/** Old profiles could contain Base64 instead of encrypted data. Only replace a row after
 * verifying the new value. Leave unreadable rows untouched so migration can be retried. */
function migrateSecrets(c: Cipher) {
  const rows = db.prepare("SELECT key,value FROM secrets WHERE value GLOB 'plain:*'").all() as { key: string; value: string }[];
  const replace = db.prepare("UPDATE secrets SET value=? WHERE key=? AND value=?");
  for (const row of rows) {
    const encoded = row.value.slice(6), text = Buffer.from(encoded, "base64").toString();
    if (!text || Buffer.from(text).toString("base64") !== encoded) continue;
    let encrypted: string;
    try { encrypted = protect(c, text); } catch { continue; }
    replace.run(encrypted, row.key, row.value);
  }
}

export function secretSet(key: string, value: string) {
  if (!value) {
    db.prepare("DELETE FROM secrets WHERE key=?").run(key);
    sessionSecrets.delete(key);
  } else if (!cipher) sessionSecrets.set(key, value);
  else db.prepare("INSERT INTO secrets VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, protect(cipher, value));
}
export const secretGet = (key: string) => {
  if (!cipher) return sessionSecrets.get(key) || "";
  const row = db.prepare("SELECT value FROM secrets WHERE key=?").get(key) as { value: string } | undefined;
  if (!row || row.value.startsWith("plain:")) return "";
  try {
    return cipher.decrypt(row.value);
  } catch {
    return ""; // Encrypted by another Windows account or machine.
  }
};

export const fmtBytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
export const home = os.homedir();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Resolves name inside root and refuses anything that would escape it. */
export function safeJoin(root: string, name: string) {
  const full = path.resolve(root, name);
  if (full !== path.resolve(root) && !full.startsWith(path.resolve(root) + path.sep)) throw new AppError("That path is outside the allowed folder.");
  return full;
}
