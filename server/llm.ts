// Talks to the model engine on this computer. There is no other place a chat can go.
import { AppError, errText, newId } from "./core.ts";
import { loadModel, withModel, type Loaded, type LoadOptions } from "./engine.ts";
import { findModel } from "./models.ts";
import { splitThinking, ThinkReader } from "./thinking.ts";
import { asText, CallReader, type ToolCall } from "./toolcalls.ts";

export interface Sampling { temperature?: number; top_p?: number; top_k?: number; min_p?: number; repeat_penalty?: number; max_tokens?: number; seed?: number }
export interface StreamInput { model: string; messages: any[]; tools?: any[]; sampling?: Sampling; thinking?: boolean; load?: LoadOptions; schema?: any; signal: AbortSignal }
export type { ToolCall };
export interface StreamResult { text: string; reasoning: string; recovered?: boolean; calls: ToolCall[]; finish: string; input?: number; output?: number; speed?: number }
export type OnDelta = (d: { text?: string; reasoning?: string }) => void;

/** Model references look like "local:<id>". */
export function parseRef(ref: string) {
  const [kind, id] = (ref || "").split(":");
  if (kind === "local" && id) return { id };
  throw new AppError("Choose a model first.");
}
export function refName(ref: string) {
  try { return findModel(parseRef(ref).id).name; } catch { return "Removed model"; }
}

export async function stream(i: StreamInput, onDelta: OnDelta): Promise<StreamResult> {
  const { id } = parseRef(i.model);
  i.signal.throwIfAborted();
  const load = loadModel(id, i.load);
  // A stop request during loading should answer at once; the model keeps loading for next time.
  await Promise.race([load, new Promise((_, bad) => i.signal.addEventListener("abort", () => bad(i.signal.reason), { once: true }))]);
  return withModel(id, i.load || {}, async (l) => {
    if (!i.tools?.length || l.tools === false) return request(l, i, onDelta, true);
    let said = false;
    try { return await request(l, i, (d) => { said = true; onDelta(d); }, false); } catch (e) {
      // Some models claim to support tools but their chat format fails on them.
      if (said || i.signal.aborted || !/template|jinja|parser|tool/i.test(errText(e))) throw e;
      l.tools = false;
      return request(l, i, onDelta, true);
    }
  });
}

/** plain describes the tools in words, for models without a tool format of their own. */
async function request(l: Loaded, i: StreamInput, onDelta: OnDelta, plain: boolean): Promise<StreamResult> {
  const tools = i.tools || [];
  const s = Object.fromEntries(Object.entries(i.sampling || {}).filter(([, v]) => v !== undefined && v !== null)) as Sampling;
  const body: any = { model: l.magnitude || l.name, messages: plain ? asText(i.messages, tools) : i.messages, stream: true, stream_options: { include_usage: true }, ...s };
  if (body.max_tokens !== undefined && body.max_tokens <= 0) delete body.max_tokens;
  // Magnitude and MLX know this setting under another name.
  if ((l.magnitude || l.mlx) && "repeat_penalty" in body) { body.repetition_penalty = body.repeat_penalty; delete body.repeat_penalty; }
  if (tools.length && !plain) body.tools = tools;
  if (i.schema) body.response_format = { type: "json_schema", json_schema: { name: "answer", schema: i.schema } };
  if (i.thinking !== undefined) body.chat_template_kwargs = { enable_thinking: i.thinking };
  let res: Response;
  try {
    res = await fetch(`${l.base}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", ...(l.key ? { authorization: `Bearer ${l.key}` } : {}) }, body: JSON.stringify(body), signal: i.signal });
  } catch (e) {
    if (i.signal.aborted) throw e;
    throw new AppError("The model stopped unexpectedly. Send the message again to reload it.", 502);
  }
  if (!res.ok || !res.body) {
    const t = await res.text();
    // The engine can't hold every model to a fixed form. The prompt asks for it too, and that is often enough.
    if (i.schema && /sampler|grammar/i.test(t)) return request(l, { ...i, schema: undefined }, onDelta, plain);
    let msg = t.slice(0, 400);
    try { const j = JSON.parse(t); msg = (typeof j.error === "string" ? j.error : j.error?.message) || j.message || msg; } catch { /* Plain text. */ }
    if (/exceed.*context|context.*(size|length|exceed)|prompt is too long/i.test(msg)) msg = "This chat is longer than the model's context. Raise the context length or start a new chat.";
    throw new AppError(msg || `The model answered with error ${res.status}.`, 502);
  }
  const out: StreamResult = { text: "", reasoning: "", calls: [], finish: "" };
  const t0 = Date.now();
  let first = 0, rest = "";
  const dec = new TextDecoder();
  const say = (text: string) => { out.text += text; onDelta({ text }); };
  // Models with a tool format sometimes write a call as text too, so every answer is checked.
  const reader = tools.length ? new CallReader(tools, say, plain) : null;
  const think = (reasoning: string) => { out.reasoning += reasoning; onDelta({ reasoning }); };
  const implicit = i.thinking ?? l.thinking;
  const sorter = new ThinkReader(think, (s) => { if (reader) reader.push(s); else say(s); }, implicit);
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
    const thought = delta.reasoning_content ?? delta.reasoning;
    if ((delta.content || thought) && !first) first = Date.now();
    if (typeof thought === "string" && thought) think(thought);
    if (delta.content) sorter.push(delta.content);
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
    // Without a tool format, a model may go on to invent the result, so stop at the call.
    if (plain && reader?.calls.length) break;
  }
  if (rest) line(rest);
  // When MLX crashes in the middle, the answer just ends.
  if (l.mlx && !out.finish && !(plain && reader?.calls.length)) throw new AppError("The model stopped unexpectedly. Send the message again to reload it.", 502);
  sorter.end();
  reader?.end();
  if (!out.reasoning) { const s = splitThinking(out.text, implicit); if (s.thinking) { out.recovered = true; out.reasoning = s.thinking; out.text = s.text; } }
  if (reader?.calls.length && !out.calls.length) out.calls = reader.calls;
  out.calls = out.calls.filter((c) => c?.name);
  if (!out.speed && out.output && first) out.speed = out.output / Math.max(0.05, (Date.now() - (first || t0)) / 1000);
  return out;
}

export const modelSees = (ref: string) => !!findModel(parseRef(ref).id).projector;
