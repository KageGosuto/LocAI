// One streaming client for local models and outside providers. Both speak the OpenAI chat format.
import { AppError, announce, db, errText, newId, notFound, secretGet, secretSet } from "./core.ts";
import { loadModel, withModel, type LoadOptions } from "./engine.ts";
import { findModel } from "./models.ts";

export interface Sampling { temperature?: number; top_p?: number; top_k?: number; min_p?: number; repeat_penalty?: number; max_tokens?: number; seed?: number }
export interface StreamInput { model: string; messages: any[]; tools?: any[]; sampling?: Sampling; thinking?: boolean; load?: LoadOptions; schema?: any; signal: AbortSignal }
export interface ToolCall { id: string; name: string; args: string }
export interface StreamResult { text: string; reasoning: string; calls: ToolCall[]; finish: string; input?: number; output?: number; speed?: number }
export type OnDelta = (d: { text?: string; reasoning?: string }) => void;

export interface Provider { id: string; name: string; url: string; models: string[]; hasKey: boolean }
export const providers = (): Provider[] => (db.prepare("SELECT * FROM providers ORDER BY name").all() as any[]).map((p) => ({ ...p, models: JSON.parse(p.models), hasKey: !!secretGet(`provider:${p.id}`) }));

const auth = (id: string): Record<string, string> => { const k = secretGet(`provider:${id}`); return k ? { authorization: `Bearer ${k}` } : {}; };
export async function saveProvider(b: { id?: string; name: string; url: string; key?: string; models?: string[] }) {
  if (!b.name?.trim()) throw new AppError("Give the provider a name.");
  let url: URL;
  try { url = new URL(b.url); } catch { throw new AppError("The address should look like https://api.example.com/v1."); }
  const old = b.id && providers().find((p) => p.id === b.id);
  const id = b.id || newId();
  // A saved key must not follow the provider to a different server.
  if (old && !b.key && new URL(old.url).origin !== url.origin && old.hasKey) throw new AppError("The address changed, so enter the API key again.");
  if (b.key) secretSet(`provider:${id}`, b.key.trim());
  const address = url.href.replace(/\/+$/, "");
  let models = (b.models || []).map((m) => m.trim()).filter(Boolean);
  if (!models.length) {
    try {
      const res = await fetch(`${address}/models`, { headers: auth(id), signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(res.status === 401 ? "It didn't accept the API key." : `It answered with error ${res.status}.`);
      models = ((await res.json()) as any).data.map((m: any) => m.id).sort();
    } catch (e) {
      if (!old) secretSet(`provider:${id}`, "");
      throw new AppError(`LocAI couldn't list this provider's models. ${errText(e)} You can type the model names instead.`);
    }
  }
  db.prepare("INSERT INTO providers VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, url=excluded.url, models=excluded.models").run(id, b.name.trim(), address, JSON.stringify(models));
  announce("providers");
  return { id, models };
}
export function deleteProvider(id: string) {
  db.prepare("DELETE FROM providers WHERE id=?").run(id);
  secretSet(`provider:${id}`, "");
  announce("providers");
}

/** Model references look like "local:<id>" or "provider:<id>:<model name>". */
export function parseRef(ref: string) {
  const [kind, id, ...rest] = (ref || "").split(":");
  if (kind === "local" && id) return { kind: "local" as const, id };
  if (kind === "provider" && id && rest.length) return { kind: "provider" as const, id, model: rest.join(":") };
  throw new AppError("Choose a model first.");
}
export function refName(ref: string) {
  try { const r = parseRef(ref); return r.kind === "local" ? findModel(r.id).name : r.model; } catch { return "Removed model"; }
}

export async function stream(i: StreamInput, onDelta: OnDelta): Promise<StreamResult> {
  const ref = parseRef(i.model);
  if (ref.kind === "local") {
    i.signal.throwIfAborted();
    const load = loadModel(ref.id, i.load);
    // A stop request during loading should answer at once; the model keeps loading for next time.
    await Promise.race([load, new Promise((_, bad) => i.signal.addEventListener("abort", () => bad(i.signal.reason), { once: true }))]);
    return withModel(ref.id, i.load || {}, (l) => request(`http://127.0.0.1:${l.port}/v1`, { authorization: `Bearer ${l.key}` }, l.name, true, i, onDelta));
  }
  const p = providers().find((x) => x.id === ref.id);
  if (!p) throw notFound("That provider");
  return request(p.url, auth(p.id), ref.model, false, i, onDelta);
}

async function request(base: string, headers: Record<string, string>, model: string, local: boolean, i: StreamInput, onDelta: OnDelta): Promise<StreamResult> {
  const s = Object.fromEntries(Object.entries(i.sampling || {}).filter(([, v]) => v !== undefined && v !== null)) as Sampling;
  const body: any = { model, messages: i.messages, stream: true, stream_options: { include_usage: true } };
  if (local) Object.assign(body, s);
  else for (const k of ["temperature", "top_p", "max_tokens", "seed"] as const) if (s[k] !== undefined) body[k] = s[k];
  if (body.max_tokens !== undefined && body.max_tokens <= 0) delete body.max_tokens;
  if (i.tools?.length) body.tools = i.tools;
  if (i.schema) body.response_format = { type: "json_schema", json_schema: { name: "answer", schema: i.schema } };
  if (local && i.thinking !== undefined) body.chat_template_kwargs = { enable_thinking: i.thinking };
  let res: Response;
  try {
    res = await fetch(`${base}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: i.signal });
  } catch (e) {
    if (i.signal.aborted) throw e;
    throw new AppError(local ? "The model stopped unexpectedly. Send the message again to reload it." : `The provider can't be reached. ${errText((e as any).cause || e)}`, 502);
  }
  if (!res.ok || !res.body) {
    const t = await res.text();
    let msg = t.slice(0, 400);
    try { const j = JSON.parse(t); msg = j.error?.message || j.message || msg; } catch { /* Plain text. */ }
    if (/exceed.*context|context.*(size|length|exceed)/i.test(msg)) msg = "This chat is longer than the model's context. Raise the context length or start a new chat.";
    throw new AppError(msg || `The model answered with error ${res.status}.`, 502);
  }
  const out: StreamResult = { text: "", reasoning: "", calls: [], finish: "" };
  const t0 = Date.now();
  let first = 0, rest = "";
  const dec = new TextDecoder();
  const line = (l: string) => {
    if (!l.startsWith("data:")) return;
    const d = l.slice(5).trim();
    if (!d || d === "[DONE]") return;
    const j = JSON.parse(d);
    if (j.error) throw new AppError(j.error.message || "The model reported an error.", 502);
    if (j.usage) { out.input = j.usage.prompt_tokens; out.output = j.usage.completion_tokens; }
    if (j.timings?.predicted_per_second) out.speed = j.timings.predicted_per_second;
    const c = j.choices?.[0];
    if (!c) return;
    if (c.finish_reason) out.finish = c.finish_reason;
    const delta = c.delta || {};
    const think = delta.reasoning_content ?? delta.reasoning;
    if ((delta.content || think) && !first) first = Date.now();
    if (typeof think === "string" && think) { out.reasoning += think; onDelta({ reasoning: think }); }
    if (delta.content) { out.text += delta.content; onDelta({ text: delta.content }); }
    for (const t of delta.tool_calls || []) {
      const n = t.index ?? 0;
      const call = (out.calls[n] ??= { id: t.id || newId("call_"), name: "", args: "" });
      if (t.id) call.id = t.id;
      if (t.function?.name) call.name += t.function.name;
      if (t.function?.arguments) call.args += t.function.arguments;
    }
  };
  for await (const chunk of res.body as any) {
    const lines = (rest + dec.decode(chunk, { stream: true })).split(/\r?\n/);
    rest = lines.pop()!;
    lines.forEach(line);
  }
  if (rest) line(rest);
  out.calls = out.calls.filter((c) => c?.name);
  if (!out.speed && out.output && first) out.speed = out.output / Math.max(0.05, (Date.now() - (first || t0)) / 1000);
  return out;
}

/** Providers are assumed to accept images, because their lists don't say. */
export function modelSees(ref: string) {
  const r = parseRef(ref);
  return r.kind === "provider" || !!findModel(r.id).projector;
}
