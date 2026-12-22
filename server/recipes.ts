// Recipes build datasets: take a source, then fill new columns one step at a time.
import { AppError, announce, db, errText, newId, notFound } from "./core.ts";
import { readRows, saveRows } from "./datasets.ts";
import { addLog, createJob, getJob, patchJob } from "./jobs.ts";
import { chunksOf } from "./knowledge.ts";
import { stream } from "./llm.ts";

export interface Step { id: string; name: string; kind: "write" | "fields" | "pick" | "join" | "check"; prompt?: string; fields?: string[]; options?: string[]; minimum?: number }
export interface Recipe { source: { kind: "documents" | "dataset" | "none"; id?: string; count: number }; model: string; temperature: number; parallel: number; steps: Step[]; keep: string[] }

export const recipes = () => (db.prepare("SELECT * FROM recipes ORDER BY updated DESC").all() as any[]).map((r) => ({ ...r, spec: JSON.parse(r.spec) as Recipe }));
export function saveRecipe(b: { id?: string; name: string; spec: Recipe }) {
  if (!b.name?.trim()) throw new AppError("Give the recipe a name.");
  const id = b.id || newId();
  db.prepare("INSERT INTO recipes VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, spec=excluded.spec, updated=excluded.updated").run(id, b.name.trim(), JSON.stringify(b.spec), Date.now());
  announce("recipes");
  return { id };
}
export const deleteRecipe = (id: string) => { db.prepare("DELETE FROM recipes WHERE id=?").run(id); announce("recipes"); };

export const fill = (t: string, row: any) => t.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, k) => { const v = row[k]; return v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v); });
const used = (t = "") => [...t.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]);

async function sourceRows(r: Recipe) {
  const n = Math.min(Math.max(1, Math.floor(r.source.count) || 1), 100000);
  if (r.source.kind === "none") return Array.from({ length: n }, (_, i) => ({ number: i + 1 }) as any);
  const all: any[] = [];
  if (r.source.kind === "documents") all.push(...chunksOf(r.source.id || ""));
  else for await (const row of readRows(r.source.id || "")) { all.push(row); if (all.length >= n) break; }
  if (!all.length) throw new AppError("The source is empty.");
  return all.slice(0, n);
}

/** Finds mistakes before any model time is spent. */
export function checkRecipe(r: Recipe, columns: string[]) {
  const have = new Set(columns);
  if (!r.steps.length) throw new AppError("Add at least one step.");
  for (const s of r.steps) {
    const where = `Step "${s.name || "unnamed"}"`;
    if (!s.name?.trim()) throw new AppError("Every step needs a column name.");
    if (have.has(s.name) && s.kind !== "check") throw new AppError(`${where} uses a column name that already exists.`);
    if (s.kind === "pick" ? !s.options?.filter(Boolean).length : !s.prompt?.trim()) throw new AppError(`${where} is empty.`);
    if (s.kind === "fields" && !s.fields?.filter(Boolean).length) throw new AppError(`${where} needs at least one field.`);
    const missing = used(s.prompt).find((c) => !have.has(c));
    if (missing) throw new AppError(`${where} mentions {{${missing}}}, which doesn't exist at that point.`);
    if (s.kind === "fields") s.fields!.filter(Boolean).forEach((f) => have.add(f));
    have.add(s.name);
  }
  if (r.steps.some((s) => ["write", "fields", "check"].includes(s.kind)) && !r.model) throw new AppError("Choose a model to write with.");
}

async function oneRow(r: Recipe, seed: any, signal: AbortSignal) {
  const row = { ...seed };
  for (const s of r.steps) {
    if (s.kind === "pick") { const o = s.options!.filter(Boolean); row[s.name] = o[Math.floor(Math.random() * o.length)]; continue; }
    const prompt = fill(s.prompt!, row);
    if (s.kind === "join") { row[s.name] = prompt; continue; }
    const names = s.fields?.filter(Boolean) || [];
    const schema = s.kind === "fields" ? { type: "object", properties: Object.fromEntries(names.map((f) => [f, { type: "string" }])), required: names, additionalProperties: false }
      : s.kind === "check" ? { type: "object", properties: { reason: { type: "string" }, score: { type: "integer", enum: [1, 2, 3, 4, 5] } }, required: ["reason", "score"], additionalProperties: false } : undefined;
    const ask = schema ? `${prompt}\n\nAnswer with JSON only, using exactly these keys: ${Object.keys(schema.properties).join(", ")}.${s.kind === "check" ? " The score runs from 1 (poor) to 5 (excellent)." : ""}` : prompt;
    const res = await stream({ model: r.model, messages: [{ role: "user", content: ask }], sampling: { temperature: s.kind === "check" ? 0 : r.temperature, max_tokens: 4096 }, thinking: false, schema, signal }, () => {});
    if (!schema) { if (!res.text.trim()) throw new AppError("The model returned nothing."); row[s.name] = res.text.trim(); continue; }
    let j: any;
    try { j = JSON.parse(res.text.replace(/^[^{]*/, "").replace(/[^}]*$/, "")); } catch { throw new AppError("The model's answer wasn't valid JSON."); }
    if (s.kind === "fields") for (const f of names) row[f] = String(j[f] ?? "");
    else { row[s.name] = Number(j.score); if (row[s.name] < (s.minimum ?? 4)) return null; }
  }
  return row;
}
const trim = (r: Recipe, row: any) => (r.keep.length ? Object.fromEntries(r.keep.filter((k) => k in row).map((k) => [k, row[k]])) : row);

export async function previewRecipe(r: Recipe) {
  const rows = (await sourceRows(r)).slice(0, 2);
  checkRecipe(r, Object.keys(rows[0]));
  const signal = AbortSignal.timeout(300000);
  const out = [];
  for (const row of rows) { const x = await oneRow(r, row, signal); out.push(x ? { row: trim(r, x) } : { rejected: true }); }
  return out;
}

const ctls = new Map<string, AbortController>();
export async function runRecipe(id: string) {
  const rec = recipes().find((x) => x.id === id);
  if (!rec) throw notFound("That recipe");
  const r = rec.spec;
  const rows = await sourceRows(r);
  checkRecipe(r, Object.keys(rows[0]));
  const job = createJob("recipe", rec.name, { recipe: id }, { phase: "Writing", total: rows.length, done: 0, rejected: 0, failed: 0 });
  const ctl = new AbortController();
  ctls.set(job.id, ctl);
  void (async () => {
    const out: any[] = new Array(rows.length);
    let next = 0, done = 0, rejected = 0, failed = 0, streak = 0;
    const lane = async () => {
      while (next < rows.length && !ctl.signal.aborted) {
        const i = next++;
        try { const x = await oneRow(r, rows[i], ctl.signal); if (x) out[i] = trim(r, x); else rejected++; streak = 0; }
        catch (e) {
          if (ctl.signal.aborted) return;
          failed++;
          addLog(job.id, `Row ${i + 1}: ${errText(e)}`);
          // Ten failures in a row means something is broken, not that a few answers were bad.
          if (++streak >= 10) throw new AppError(`Stopped after 10 failures in a row. ${errText(e)}`);
        }
        patchJob(job.id, { state: { done: ++done, rejected, failed } });
      }
    };
    let problem = "";
    try { await Promise.all(Array.from({ length: Math.min(8, Math.max(1, r.parallel || 1)) }, lane)); } catch (e) { problem = errText(e); ctl.abort(); }
    const good = out.filter(Boolean);
    try {
      const set = good.length ? await saveRows(rec.name, good, `Recipe: ${rec.name}`) : null;
      patchJob(job.id, { status: problem || !set ? "failed" : ctl.signal.aborted ? "stopped" : "done", error: problem || (set ? undefined : "No rows passed."), state: { phase: "Finished", dataset: set?.id, saved: good.length } });
    } catch (e) { patchJob(job.id, { status: "failed", error: errText(e) }); }
    ctls.delete(job.id);
  })();
  return getJob(job.id);
}
export const stopRecipe = (id: string) => { const c = ctls.get(id); if (!c) throw new AppError("This has already ended."); c.abort(); };
