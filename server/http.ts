// A small router with JSON bodies, uploads and server-sent events.
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { AppError, errText } from "./core.ts";

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  params: Record<string, string>;
  query: URLSearchParams;
  json<T = any>(): Promise<T>;
  raw(limit?: number): Promise<Buffer>;
}
type Handler = (c: Ctx) => unknown | Promise<unknown>;
interface Route { method: string; parts: string[]; handler: Handler }

export class Router {
  routes: Route[] = [];
  on(spec: string, handler: Handler) {
    const [method, p] = spec.split(" ");
    this.routes.push({ method, parts: p.split("/").filter(Boolean), handler });
    return this;
  }
  match(method: string, pathname: string) {
    const parts = pathname.split("/").filter(Boolean);
    for (const r of this.routes) {
      if (r.method !== method || r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      if (r.parts.every((p, i) => (p[0] === ":" ? ((params[p.slice(1)] = decodeURIComponent(parts[i])), true) : p === parts[i]))) return { handler: r.handler, params };
    }
    return null;
  }
}

export async function readBody(req: IncomingMessage, limit = 32e6) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new AppError(`That is larger than the ${Math.round(limit / 1e6)} MB limit.`, 413);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return void res.end();
  const text = JSON.stringify(body ?? null);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

export function sse(res: ServerResponse) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
  const beat = setInterval(() => res.write(": \n\n"), 15000);
  const closed: (() => void)[] = [];
  res.on("close", () => {
    clearInterval(beat);
    closed.forEach((f) => f());
  });
  return {
    send: (data: unknown) => void res.write(`data: ${JSON.stringify(data)}\n\n`),
    end: () => res.end(),
    onClose: (f: () => void) => void closed.push(f),
  };
}

export async function dispatch(router: Router, req: IncomingMessage, res: ServerResponse, url: URL) {
  let hit: ReturnType<Router["match"]>;
  try { hit = router.match(req.method || "GET", url.pathname); } catch { return sendJson(res, 400, { error: "That address can't be read." }); }
  if (!hit) return sendJson(res, 404, { error: "There is nothing at this address." });
  const ctx: Ctx = {
    req, res, params: hit.params, query: url.searchParams,
    raw: (limit) => readBody(req, limit),
    json: async () => {
      if (!/application\/json/.test(req.headers["content-type"] || "")) throw new AppError("Send this request as JSON.", 415);
      try {
        return JSON.parse((await readBody(req)).toString() || "{}");
      } catch (e) {
        if (e instanceof AppError) throw e;
        throw new AppError("The request body is not valid JSON.");
      }
    },
  };
  try {
    const out = await hit.handler(ctx);
    if (!res.headersSent && !res.writableEnded) sendJson(res, 200, out ?? { ok: true });
  } catch (e) {
    const status = e instanceof AppError ? e.status : 500;
    if (status === 500) console.error(e);
    sendJson(res, status, { error: errText(e) });
  }
}

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".json": "application/json", ".ico": "image/x-icon",
};
// Pictures from the internet stay out, because the address of one could carry away what a model read.
const csp = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
export function serveStatic(root: string, pathname: string, res: ServerResponse) {
  let name: string;
  try { name = decodeURIComponent(pathname); } catch { return sendJson(res, 400, { error: "That address can't be read." }); }
  let file = path.join(root, path.normalize(name));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, "index.html");
  if (!fs.existsSync(file)) return sendJson(res, 404, { error: "The interface files are missing. Install LocAI again." });
  res.writeHead(200, {
    "content-type": types[path.extname(file)] || "application/octet-stream", "content-security-policy": csp,
    "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    "cache-control": file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-store",
  });
  fs.createReadStream(file).pipe(res);
}

/** Sends a picture, sound or video. Players ask for a piece at a time, so ranges matter. */
export function sendFile(req: IncomingMessage, res: ServerResponse, file: string, mime: string) {
  if (!fs.existsSync(file)) throw new AppError("That file is gone.", 404);
  const size = fs.statSync(file).size, want = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/), head = { "content-type": mime, "accept-ranges": "bytes", "x-content-type-options": "nosniff", "cache-control": "private, max-age=86400" };
  if (!want || (!want[1] && !want[2])) { res.writeHead(200, { ...head, "content-length": size }); return void fs.createReadStream(file).pipe(res); }
  const start = want[1] ? Number(want[1]) : Math.max(0, size - Number(want[2])), end = want[1] && want[2] ? Math.min(Number(want[2]), size - 1) : size - 1;
  if (start > end) { res.writeHead(416, { "content-range": `bytes */${size}` }); return void res.end(); }
  res.writeHead(206, { ...head, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}` });
  fs.createReadStream(file, { start, end }).pipe(res);
}

export const listen = (server: http.Server, port: number, host: string) =>
  new Promise<number>((ok, bad) => {
    server.once("error", bad);
    server.listen(port, host, () => {
      server.off("error", bad);
      ok((server.address() as { port: number }).port);
    });
  });
