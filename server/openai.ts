// The public API other programs use. Requests go to the right model, which loads if it has to.
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { AppError, announce, db, errText, kvGet, kvSet, newId, settings } from "./core.ts";
import { fingerprint, publicLoaded, withModel } from "./engine.ts";
import { listen, readBody, sendJson } from "./http.ts";
import { localModels } from "./models.ts";

interface ApiKey { id: string; name: string; hash: string; hint: string; created: number; used?: number }
export const apiKeys = () => kvGet<ApiKey[]>("apiKeys", []).map(({ hash, ...k }) => k);
export function createKey(name: string) {
  const key = `loc-${newId()}${newId()}`;
  const list = kvGet<ApiKey[]>("apiKeys", []);
  list.push({ id: newId(), name: name?.trim() || "Key", hash: fingerprint(key), hint: key.slice(-4), created: Date.now() });
  kvSet("apiKeys", list);
  return { key };
}
export const deleteKey = (id: string) => kvSet("apiKeys", kvGet<ApiKey[]>("apiKeys", []).filter((k) => k.id !== id));

function allowed(req: IncomingMessage) {
  const given = String(req.headers["x-api-key"] || String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
  if (!given) return null;
  const h = Buffer.from(fingerprint(given));
  const list = kvGet<ApiKey[]>("apiKeys", []);
  const k = list.find((x) => timingSafeEqual(Buffer.from(x.hash), h));
  if (k && Date.now() - (k.used || 0) > 60000) { k.used = Date.now(); kvSet("apiKeys", list); }
  return k || null;
}

const slug = (n: string) => n.replace(/\s+/g, ":");
const chatable = () => localModels().filter((m) => m.format === "gguf" && !m.problem);
function resolve(name: string) {
  const all = chatable();
  const want = String(name || "").toLowerCase();
  const m = all.find((x) => x.id === name || slug(x.name).toLowerCase() === want || x.name.toLowerCase() === want) || all.find((x) => want && x.name.toLowerCase().startsWith(want));
  if (m) return m;
  // Many tools send a fixed model name, so fall back to whatever is loaded.
  const cur = publicLoaded().find((l) => l.status === "ready");
  const fallback = cur && all.find((x) => x.id === cur.id);
  if (fallback) return fallback;
  throw new AppError(`There is no model called "${name}". GET /v1/models lists the names.`, 404);
}
const PASS = new Set(["/v1/chat/completions", "/v1/completions", "/v1/embeddings", "/v1/responses", "/v1/messages", "/v1/messages/count_tokens", "/v1/rerank"]);

const fail = (res: ServerResponse, status: number, message: string) => sendJson(res, status, { error: { message, type: status === 401 ? "authentication_error" : "invalid_request_error", code: status } });

export async function handleV1(req: IncomingMessage, res: ServerResponse, pathname: string) {
  const at = Date.now();
  const key = allowed(req);
  if (!key) return fail(res, 401, "Send a LocAI API key as a bearer token. Create one on the API page.");
  if (req.method === "GET" && pathname === "/v1/models") return sendJson(res, 200, { object: "list", data: chatable().map((m) => ({ id: slug(m.name), object: "model", created: Math.round(m.modified / 1000), owned_by: "locai" })) });
  if (req.method !== "POST" || !PASS.has(pathname)) return fail(res, 404, "LocAI doesn't have this endpoint.");
  let model = "", status = 500, tail = "", head = "";
  try {
    if (!/application\/json/.test(req.headers["content-type"] || "")) throw new AppError("Send the request as JSON.", 415);
    let body: any;
    try { body = JSON.parse((await readBody(req, 64e6)).toString()); } catch (e) { if (e instanceof AppError) throw e; throw new AppError("The request body is not valid JSON."); }
    const m = resolve(body.model);
    model = m.name;
    const ctl = new AbortController();
    res.on("close", () => ctl.abort());
    await withModel(m.id, {}, async (l) => {
      const up = await fetch(`http://127.0.0.1:${l.port}${pathname}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${l.key}` }, body: JSON.stringify({ ...body, model: l.name }), signal: ctl.signal });
      status = up.status;
      res.writeHead(up.status, { "content-type": up.headers.get("content-type") || "application/json", "cache-control": "no-store" });
      for await (const c of up.body as any) {
        const s = Buffer.from(c).toString();
        if (head.length < 4000) head += s;
        tail = (tail + s).slice(-6000);
        if (!res.write(c)) await new Promise((r) => { res.once("drain", r); res.once("close", r); });
      }
      res.end();
    });
  } catch (e) {
    status = e instanceof AppError ? e.status : res.destroyed ? 499 : 502;
    if (!res.headersSent) fail(res, status, errText(e)); else res.end();
  } finally {
    const last = (re: RegExp) => { const all = [...(head + tail).matchAll(re)]; return all.length ? Number(all.at(-1)![1]) : null; };
    db.prepare("INSERT INTO requests(at,path,model,status,ms,input,output,source) VALUES(?,?,?,?,?,?,?,?)").run(at, pathname, model, status, Date.now() - at, last(/"(?:prompt|input)_tokens"\s*:\s*(\d+)/g), last(/"(?:completion|output)_tokens"\s*:\s*(\d+)/g), key.name);
    db.exec("DELETE FROM requests WHERE id <= (SELECT MAX(id) FROM requests) - 2000");
    announce("requests");
  }
}
export const recentRequests = () => db.prepare("SELECT * FROM requests ORDER BY id DESC LIMIT 200").all();

let lan: http.Server | null = null;
export let lanProblem = "";
/** The network listener serves only the public API, never the app itself. */
export async function applyLan() {
  const s = settings();
  lanProblem = "";
  if (lan) { lan.closeAllConnections(); await new Promise((r) => lan!.close(r)); lan = null; }
  if (!s.lanEnabled) return;
  const server = http.createServer((req, res) => {
    const p = new URL(req.url || "/", "http://x").pathname;
    if (p.startsWith("/v1/")) void handleV1(req, res, p); else fail(res, 404, "LocAI doesn't have this endpoint.");
  });
  try { await listen(server, s.lanPort, "0.0.0.0"); lan = server; } catch (e) { lanProblem = (e as any).code === "EADDRINUSE" ? `Port ${s.lanPort} is in use by another program.` : errText(e); }
}
export const closeLan = () => { lan?.closeAllConnections(); lan?.close(); };
