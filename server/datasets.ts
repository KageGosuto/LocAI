// Datasets are stored as JSON lines, one row per line, whatever format they arrived in.
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import { jsonLines, linesLimit, tooLarge } from "./json-lines.ts";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { AppError, announce, db, dir, newId, notFound, secretGet, settings } from "./core.ts";
import { extractText, split } from "./knowledge.ts";
import { hf } from "./hub.ts";

export interface Mapping { kind: "chat" | "columns" | "text"; messages?: string; system?: string; user?: string; input?: string; assistant?: string; text?: string }
export interface DatasetInfo { rows: number; columns: string[]; source: string; mapping: Mapping | null; bytes: number }
export interface Dataset { id: string; name: string; info: DatasetInfo; created: number }

const file = (id: string) => path.join(dir("datasets"), `${id}.jsonl`);
const asSet = (r: any): Dataset => ({ ...r, info: JSON.parse(r.info) });
export const datasets = () => (db.prepare("SELECT * FROM datasets ORDER BY created DESC").all() as any[]).map(asSet);
export function getDataset(id: string) { const r = db.prepare("SELECT * FROM datasets WHERE id=?").get(id); if (!r) throw notFound("That dataset"); return asSet(r); }
export const datasetFile = file;

/** Reads CSV with quoted fields, doubled quotes and line breaks inside quotes. */
export function parseCsv(text: string, sep = ",") {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.length > 1 || row[0]) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [names, ...body] = rows;
  if (!names) return [];
  return body.map((r) => Object.fromEntries(names.map((n, i) => [n.trim() || `column ${i + 1}`, r[i] ?? ""])));
}

const plain = (v: any): any => (typeof v === "bigint" ? Number(v) : v instanceof Date ? v.toISOString() : v instanceof Uint8Array ? null : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v);

export async function parseRows(name: string, data: Buffer): Promise<any[]> {
  const ext = path.extname(name).toLowerCase();
  let rows: any[];
  if (ext === ".jsonl" || ext === ".ndjson") {
    rows = data.toString().split(/\r?\n/).flatMap((l, i) => {
      if (!l.trim()) return [];
      try { return [JSON.parse(l)]; } catch { throw new AppError(`Line ${i + 1} of ${name} is not valid JSON.`); }
    });
  } else if (ext === ".json") {
    let j: any;
    try { j = JSON.parse(data.toString()); } catch { throw new AppError(`${name} is not valid JSON.`); }
    rows = Array.isArray(j) ? j : Object.values(j).find(Array.isArray) as any[] || [j];
  } else if (ext === ".csv" || ext === ".tsv") rows = parseCsv(data.toString(), ext === ".tsv" ? "\t" : ",");
  else if (ext === ".parquet") {
    const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    rows = (await parquetReadObjects({ file: buf, compressors })).map(plain);
  } else rows = split(await extractText(name, data), 3000, 0).map((text) => ({ text }));
  rows = rows.map((r) => (r && typeof r === "object" && !Array.isArray(r) ? r : { text: String(r) }));
  if (!rows.length) throw new AppError(`${name} has no rows.`);
  return rows;
}

const pick = (cols: string[], names: string[]) => names.map((n) => cols.find((c) => c.toLowerCase() === n)).find(Boolean);
/** Works out which columns hold the conversation. Returns null when a person has to choose. */
export function detect(rows: any[]): Mapping | null {
  const cols = columnsOf(rows);
  const list = cols.find((c) => { const v = rows.find((r) => r[c])?.[c]; return Array.isArray(v) && v[0] && typeof v[0] === "object" && ("role" in v[0] || "from" in v[0]); });
  if (list) return { kind: "chat", messages: list };
  const user = pick(cols, ["instruction", "prompt", "question", "user", "query", "q"]);
  const assistant = pick(cols, ["output", "response", "completion", "answer", "assistant", "chosen", "a"]);
  if (user && assistant) return { kind: "columns", user, assistant, input: pick(cols, ["input", "context"]), system: pick(cols, ["system", "system_prompt"]) };
  const text = pick(cols, ["text", "content"]);
  return text ? { kind: "text", text } : null;
}
const columnsOf = (rows: any[]) => [...new Set(rows.slice(0, 200).flatMap((r) => Object.keys(r)))];

const roles: Record<string, string> = { human: "user", user: "user", gpt: "assistant", assistant: "assistant", model: "assistant", bot: "assistant", system: "system", tool: "tool" };
const s = (v: any) => (v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));
/** Turns one row into what the trainer reads, or null when the row can't be used. */
export function convert(row: any, m: Mapping): { messages: { role: string; content: string }[] } | { text: string } | null {
  if (m.kind === "text") return s(row[m.text!]).trim() ? { text: s(row[m.text!]) } : null;
  if (m.kind === "chat") {
    const list = row[m.messages!];
    if (!Array.isArray(list)) return null;
    const messages = list.map((x) => ({ role: roles[String(x?.role ?? x?.from).toLowerCase()] || "", content: s(x?.content ?? x?.value) }));
    return messages.some((x) => !x.role) || !messages.some((x) => x.role === "assistant" && x.content.trim()) ? null : { messages };
  }
  const user = [s(row[m.user!]), m.input ? s(row[m.input]) : ""].filter((x) => x.trim()).join("\n\n");
  const assistant = s(row[m.assistant!]);
  if (!user || !assistant.trim()) return null;
  const system = m.system ? s(row[m.system]) : "";
  return { messages: [...(system.trim() ? [{ role: "system", content: system }] : []), { role: "user", content: user }, { role: "assistant", content: assistant }] };
}

/** Stream through a private staging file and publish only after parsing and writing succeed. */
export async function saveRows(name: string, rows: Iterable<any> | AsyncIterable<any>, source: string) {
  const id = newId(), target = file(id), temporary = target + ".part";
  const sample: any[] = [];
  let count = 0, sampledBytes = 0, renamed = false;
  async function* formatted() {
    let batch = "";
    for await (const row of rows) {
      const text = JSON.stringify(row) + "\n";
      // Bound detection memory even if the first 200 rows are unusually large.
      if (count < 200 && sampledBytes < 4e6) {
        sample.push(row);
        sampledBytes += Buffer.byteLength(text);
      }
      count++;
      batch += text;
      if (batch.length >= 65536) { yield batch; batch = ""; }
    }
    if (batch) yield batch;
  }
  try {
    await pipeline(formatted(), fs.createWriteStream(temporary, { flags: "wx" }));
    if (!count) throw new AppError(`${name} has no rows.`);
    const info: DatasetInfo = { rows: count, columns: columnsOf(sample), source, mapping: detect(sample), bytes: fs.statSync(temporary).size };
    fs.renameSync(temporary, target);
    renamed = true;
    db.prepare("INSERT INTO datasets VALUES(?,?,?,?)").run(id, name, JSON.stringify(info), Date.now());
  } catch (error) {
    fs.rmSync(renamed ? target : temporary, { force: true });
    if ((error as NodeJS.ErrnoException)?.code === "ENOSPC") throw new AppError("Not enough disk space to import this dataset.", 507);
    throw error;
  }
  announce("datasets");
  return getDataset(id);
}

export async function uploadLines(name: string, req: IncomingMessage) {
  try {
    if (Number(req.headers["content-length"]) > linesLimit) throw tooLarge();
    // Leave the connection open for the error response if parsing stops early.
    const rows = jsonLines(name, req.iterator({ destroyOnReturn: false }));
    return await saveRows(name.replace(/\.[^.]+$/, ""), rows, name);
  } finally {
    if (!req.complete) req.resume();
  }
}

export const uploadDataset = async (name: string, data: Buffer) => saveRows(name.replace(/\.[^.]+$/, ""), await parseRows(name, data), name);

export async function* readRows(id: string) {
  getDataset(id);
  const input = fs.createReadStream(file(id));
  try {
    for await (const l of readline.createInterface({ input, crlfDelay: Infinity })) if (l) yield JSON.parse(l);
  } finally { input.destroy(); } // A preview or a cancelled training run may stop before EOF.
}
export async function previewDataset(id: string, offset: number, limit: number) {
  const d = getDataset(id);
  const rows: any[] = [];
  let i = 0;
  for await (const r of readRows(id)) { if (i++ < offset) continue; rows.push(r); if (rows.length >= limit) break; }
  return { ...d, preview: rows.map((row) => ({ row, example: d.info.mapping ? convert(row, d.info.mapping) : null })) };
}
export function setMapping(id: string, mapping: Mapping) {
  const d = getDataset(id);
  const need = mapping.kind === "chat" ? [mapping.messages] : mapping.kind === "text" ? [mapping.text] : [mapping.user, mapping.assistant];
  if (need.some((c) => !c || !d.info.columns.includes(c))) throw new AppError("Choose a column for each required field.");
  db.prepare("UPDATE datasets SET info=? WHERE id=?").run(JSON.stringify({ ...d.info, mapping }), id);
  announce("datasets");
}
export function deleteDataset(id: string) {
  getDataset(id);
  db.prepare("DELETE FROM datasets WHERE id=?").run(id);
  fs.rmSync(file(id), { force: true });
  announce("datasets");
}

export async function searchDatasets(q: string) {
  const p = new URLSearchParams({ limit: "30", sort: q ? "downloads" : "trendingScore", direction: "-1" });
  if (q) p.set("search", q);
  return (await hf<any[]>(`/api/datasets?${p}`)).map((d) => ({ id: d.id, downloads: d.downloads || 0, likes: d.likes || 0, gated: !!d.gated }));
}
const okRepo = (r: string) => { if (!/^[\w.-]+(\/[\w.-]+)?$/.test(r) || r.includes("..")) throw new AppError("Dataset names look like owner/name."); return r; };
/** Hugging Face keeps a Parquet copy of most datasets, listed by subset and split. */
export async function datasetParts(repo: string) {
  const all = await hf<Record<string, Record<string, string[]>>>(`/api/datasets/${okRepo(repo)}/parquet`);
  return Object.entries(all).flatMap(([subset, splits]) => Object.entries(splits).map(([split, urls]) => ({ subset, split, files: urls.length })));
}
export async function importDataset(b: { repo: string; subset: string; split: string; limit: number }) {
  const all = await hf<Record<string, Record<string, string[]>>>(`/api/datasets/${okRepo(b.repo)}/parquet`);
  const urls = all[b.subset]?.[b.split];
  if (!urls?.length) throw new AppError("That subset and split aren't available.");
  const limit = Math.min(Math.max(1, Math.floor(b.limit) || 10000), 500000);
  const token = secretGet("hf");
  const rows: any[] = [];
  for (const url of urls) {
    if (new URL(url).origin !== new URL(settings().hfEndpoint).origin) throw new AppError("Hugging Face returned an unexpected address.");
    const f = await asyncBufferFromUrl({ url, requestInit: token ? { headers: { authorization: `Bearer ${token}` } } : undefined });
    const metadata = await parquetMetadataAsync(f);
    rows.push(...(await parquetReadObjects({ file: f, metadata, compressors, rowEnd: Math.min(Number(metadata.num_rows), limit - rows.length) })).map(plain));
    if (rows.length >= limit) break;
  }
  return saveRows(b.repo.split("/").at(-1)! + (b.split === "train" ? "" : ` ${b.split}`), rows, `${b.repo}, ${b.subset}, ${b.split}`);
}
