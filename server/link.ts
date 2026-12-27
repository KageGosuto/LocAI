// The way in for paired phones. It is separate from the server behind LocAI's own window and closed until the person turns it on.
//
// Both sides prove who they are on every connection (TLS 1.3 with a certificate on each side). A phone learns this computer's
// fingerprint from the QR code, and this computer keeps the fingerprint of each phone the person let in. A phone reaches only
// the addresses listed in `open` below, so it can chat, and get and delete models unless that is turned off for it. It can't
// change settings, access levels or tool servers.
import { createHash, createHmac, randomBytes, timingSafeEqual, constants } from "node:crypto";
import dgram from "node:dgram";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import os from "node:os";
import type { Socket } from "node:net";
import type { TLSSocket } from "node:tls";
import { createGzip } from "node:zlib";
import { WebSocketServer, type WebSocket } from "ws";
import { fingerprint, makeCert, pemPrint, readable } from "./cert.ts";
import { AppError, announce, errText, hasStoredSecret, kvGet, kvSet, notFound, secretGet, secretSet, VERSION } from "./core.ts";
import { space } from "./drives.ts";
import { closeFar, farAddress, farReady, farState, isFarId, openFar, sortFar } from "./far.ts";
import { listen, readBody, sendJson } from "./http.ts";

export interface Phone { id: string; name: string; screen: boolean; added: number; seen: number; /** Its key for connecting from anywhere. */ far?: string; /** False when it may not get and delete models. */ models?: boolean }
/** One phone looking at the screen. LocAI's window process supplies it, because only that can see the screen. */
export interface ScreenView { message(m: any): void; close(): void }
export interface ScreenSource {
  /** Why the screen can't be shown or controlled here, or nothing. */
  problem(): string;
  /** Says which phones are connected now, so that the icon near the clock can show it. */
  connected?(names: string[]): void;
  open(o: { who: string; send(data: string | Buffer): void; stop(): void; end(why: string): void }): ScreenView;
}

const PORT = Number(process.env.LOCAI_PHONE_PORT) || 8790, PAIR_TIME = 3 * 60_000;
interface Saved { on: boolean; awake: boolean; /** Not there until it is decided once, see openLink and setLink. */ far?: boolean; farNew?: boolean; port: number; phones: Phone[] }
const saved = (): Saved => ({ on: false, awake: true, port: PORT, phones: [], ...kvGet<Partial<Saved>>("link", {}) });
const tell = () => { announce("phone"); source?.connected?.(saved().phones.filter((p) => lines.get(p.id)?.size).map((p) => p.name)); };
const save = (b: Partial<Saved>) => { kvSet("link", { ...saved(), ...b }); sortFar(); tell(); };

let local = { port: 0, token: "" }, source: ScreenSource | undefined;
let server: https.Server | null = null, finder: dgram.Socket | null = null, problem = "", print = "", turn = 0;
/** Open connections of each phone. */
const lines = new Map<string, Set<TLSSocket>>();
let pairing: { secret: Buffer; until: number; timer: NodeJS.Timeout } | null = null;
let asking: { id: string; name: string; code: string; answer(ok: boolean, screen?: boolean): void } | null = null;
let view: { phone: string; close(why: string): void } | null = null;

/** Home networks, Tailscale's private range and this computer. Anything else is the open internet and is turned away. */
export function isNear(ip = "") {
  const a = ip.replace(/^::ffff:/, "").split(".").map(Number);
  if (a.length !== 4 || a.some((n) => !(n >= 0 && n <= 255))) return false;
  return a[0] === 10 || a[0] === 127 || (a[0] === 192 && a[1] === 168) || (a[0] === 172 && a[1] >= 16 && a[1] < 32) || (a[0] === 169 && a[1] === 254) || (a[0] === 100 && a[1] >= 64 && a[1] < 128);
}
/** Where a phone can find this computer, the likeliest first. */
export function addresses(nets = os.networkInterfaces()) {
  const rank = (name: string, ip: string) => (/vethernet|wsl|docker|virtualbox|vmware|vmnet|br-/i.test(name) || ip.startsWith("169.254.") ? 3 : ip.startsWith("100.") ? 2 : 1);
  return Object.entries(nets).flatMap(([name, list]) => (list || []).filter((n) => n.family === "IPv4" && !n.internal && isNear(n.address)).map((n) => ({ ip: n.address, r: rank(name, n.address) })))
    .sort((a, b) => a.r - b.r).map((x) => x.ip).slice(0, 8);
}
export const pairCode = (secret: Buffer, phone: string) => String(createHmac("sha256", secret).update(phone).digest().readUInt32BE(0) % 1e6).padStart(6, "0");
const finderName = (p: string) => createHash("sha256").update(`find ${p}`).digest("base64url").slice(0, 22);

// What a paired phone may reach. Everything here is what a person does in a chat.
const id = "[\\w-]{1,80}";
const list = (l: readonly (readonly [string, string])[]) => l.map(([m, p]): [string, RegExp] => [m, new RegExp(`^/api/(${p})$`)]);
const allowed = list([
  ["GET", `status|events|models|chats|projects|skills|presets|collections|together|sees|programs`],
  ["GET", `chats/${id}|chats/${id}/export|runs/${id}|creations/${id}/file|media/[a-f0-9]+\\.\\w+|programs/${id}/watch`],
  ["POST", `chats|chats/${id}/send|runs/${id}/(stop|approve|reply)`],
  ["PATCH", `chats/${id}`], ["DELETE", `chats/${id}`],
]);
// Getting and deleting models, with the engines that run them. A file that is already on the computer can't be named from a phone.
const forModels = list([
  ["GET", `downloads|magnitude|create|jobs|mlx|hub/(models|versions|magnitude|mlx)|github/(search|files)`],
  ["POST", `(hub|github|ollama)/download|models/link|create/(makers|programs)/${id}|magnitude/(look|install|get|cancel)|engine/install|downloads/${id}/(pause|resume)`],
  ["DELETE", `(models|downloads|create/makers)/${id}`],
]);
const has = (l: [string, RegExp][], method: string, path: string) => l.some(([m, p]) => m === method && p.test(path));
export const open = (method: string, path: string, models = true) => has(allowed, method, path) || (models && has(forModels, method, path));
/** The parts of the status that a chat shows. Folders, tokens and paths on this computer stay here. */
const outline = (s: any) => ({ version: s.version, engine: s.engine ? { ready: true } : null, magnitude: s.magnitude ? { ready: true } : null, best: s.best, free: space()?.free, loaded: s.loaded, hears: false, programs: s.programs || [], settings: Object.fromEntries(["access", "accessAsk", "webAccess", "browserAccess", "makeMedia"].map((k) => [k, s.settings?.[k]])) });

const phoneOf = (socket: TLSSocket) => { const raw = socket.getPeerCertificate?.()?.raw; return raw ? fingerprint(raw) : ""; };
/** Remembers a connection, so that removing the phone or turning the link off ends it. */
function track(c: TLSSocket, who: string) {
  const all = lines.get(who) || new Set<TLSSocket>();
  if (all.has(c)) return;
  lines.set(who, all.add(c));
  if (all.size === 1) save({ phones: saved().phones.map((p) => (p.id === who ? { ...p, seen: Date.now() } : p)) });
  c.on("close", () => { all.delete(c); if (!all.size) tell(); });
}
const known = (p: string) => saved().phones.find((x) => x.id === p);
/** From anywhere, only paired phones get as far as this link. While the person adds a phone, the new one does too. */
const mayFar = (far: string) => !!pairing || !!asking || saved().phones.some((p) => p.far === far);
const startFar = () => (server && saved().far ? openFar(saved().port, mayFar, () => announce("phone")) : closeFar());

/** Hands a request to LocAI's own server on this computer and the answer back as it comes. */
function pass(req: IncomingMessage, res: ServerResponse, url: URL, body: Buffer | null) {
  const headers: Record<string, string> = { host: `127.0.0.1:${local.port}`, cookie: `locai=${local.token}` };
  if (body) { headers["content-type"] = "application/json"; headers["content-length"] = String(body.length); }
  if (req.headers.range) headers.range = req.headers.range;
  const up = http.request({ host: "127.0.0.1", port: local.port, method: req.method, path: url.pathname + url.search, headers }, (r) => {
    if (url.pathname === "/api/status" && r.statusCode === 200) return void readBody(r).then((b) => sendJson(res, 200, outline(JSON.parse(b.toString())))).catch(() => res.destroy());
    const keep = ["content-type", "content-length", "content-range", "accept-ranges", "cache-control", "content-disposition"];
    const head = Object.fromEntries(keep.flatMap((k) => (r.headers[k] ? [[k, r.headers[k] as string]] : [])));
    // Lists of models are long, and the phone may be on mobile data.
    const small = /^application\/json/.test(head["content-type"]) && !head["content-range"] && /\bgzip\b/.test(String(req.headers["accept-encoding"]));
    if (small) { delete head["content-length"]; head["content-encoding"] = "gzip"; }
    res.writeHead(r.statusCode || 502, head);
    if (small) r.pipe(createGzip()).pipe(res); else r.pipe(res);
    r.on("error", () => res.destroy());
  });
  up.on("error", (e) => (res.headersSent ? res.destroy() : sendJson(res, 502, { error: errText(e) })));
  res.on("close", () => up.destroy());
  up.end(body || undefined);
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || "/", "https://locai"), who = phoneOf(req.socket as TLSSocket);
  // Browsers always send an origin with these, and the app never does.
  if (req.headers.origin || !who) return void req.socket.destroy();
  if (req.method === "POST" && url.pathname === "/pair") return pair(req, res, who);
  const phone = known(who);
  if (!phone) return sendJson(res, 401, { error: "This phone isn't paired with this computer.", unpaired: true });
  // A phone that has just paired is still on the connection it asked with.
  track(req.socket as TLSSocket, who);
  if (req.method === "GET" && url.pathname === "/hello") {
    // A phone paired before this way existed says its key here, over a connection that has proved who it is.
    const far = req.headers["x-locai-far"];
    if (isFarId(far) && far !== phone.far) save({ phones: saved().phones.map((p) => (p.id === who ? { ...p, far } : p)) });
    return sendJson(res, 200, { name: os.hostname(), version: VERSION, addresses: addresses(), port: saved().port, screen: phone.screen, models: phone.models !== false, screenProblem: source ? source.problem() : "This LocAI runs without a window, so it can't show the screen.", far: farAddress() });
  }
  const method = req.method || "", models = phone.models !== false;
  if (!models && !open(method, url.pathname, false) && open(method, url.pathname)) return sendJson(res, 403, { error: "Getting and deleting models is off for this phone. Turn it on in LocAI on the computer, on the Phone page." });
  // Of the work that goes on, a phone sees only how far the engines are.
  if (url.pathname === "/api/jobs") url.search = "?kind=engine";
  if (!open(method, url.pathname)) return sendJson(res, 403, { error: "This can only be changed in LocAI on the computer." });
  let body = req.method === "POST" || req.method === "PATCH" ? await readBody(req, 40e6) : null;
  // A phone may say yes to a step, but letting models use a program from now on is decided at the computer.
  if (body && url.pathname.endsWith("/approve")) body = Buffer.from(JSON.stringify({ ...JSON.parse(body.toString() || "{}"), always: undefined }));
  pass(req, res, url, body);
}

async function pair(req: IncomingMessage, res: ServerResponse, who: string) {
  const b = JSON.parse((await readBody(req, 4000)).toString() || "{}"), given = Buffer.from(String(b.secret || ""), "base64url");
  if (!pairing || Date.now() > pairing.until || given.length !== pairing.secret.length || !timingSafeEqual(given, pairing.secret)) return sendJson(res, 403, { error: "This code has expired. Show a new one in LocAI on the computer." });
  const { secret } = pairing;
  const name = String(b.name || "").replace(/[^\p{L}\p{N} .,'()_+-]/gu, "").trim().slice(0, 40) || "Phone";
  const answer = await new Promise<{ ok: boolean; screen: boolean }>((done) => {
    const timer = setTimeout(() => asking?.answer(false), PAIR_TIME);
    asking = { id: who, name, code: pairCode(secret, who), answer: (ok, screen) => { clearTimeout(timer); asking = null; done({ ok, screen: !!screen }); announce("phone"); } };
    res.on("close", () => { if (asking?.id === who) asking.answer(false); });
    // One code lets one phone ask once.
    endPairing();
  });
  if (!answer.ok) setTimeout(sortFar, 2000);
  if (res.destroyed) return;
  if (!answer.ok) return sendJson(res, 403, { error: "This was declined on the computer." });
  const now = Date.now();
  save({ phones: [...saved().phones.filter((p) => p.id !== who), { id: who, name, screen: answer.screen, added: now, seen: now, ...(isFarId(b.far) ? { far: b.far } : {}) }] });
  sendJson(res, 200, { name: os.hostname() });
}
function endPairing() { if (pairing) clearTimeout(pairing.timer); pairing = null; sortFar(); announce("phone"); }

function showScreen(ws: WebSocket, phone: Phone) {
  const refuse = (why: string) => { ws.send(JSON.stringify({ t: "end", why })); ws.close(); };
  const no = !source ? "This LocAI can't show the screen." : source.problem();
  if (no) return refuse(no);
  if (view && view.phone !== phone.id) return refuse("Another phone is using the screen.");
  view?.close("The screen was opened again.");
  let over = false;
  const finish = () => { if (over) return; over = true; clearInterval(beat); v.close(); if (view === mine) view = null; announce("phone"); };
  const end = (why: string) => { if (over) return; finish(); refuse(why); };
  const v = source!.open({ who: phone.name, send: (d) => { if (ws.readyState === ws.OPEN) ws.send(d); }, stop: () => setPhone(phone.id, { screen: false }), end });
  const mine = (view = { phone: phone.id, close: end });
  // A phone that lost its connection must not leave a mouse button held down.
  let alive = true;
  const beat = setInterval(() => { if (!alive) return void ws.terminate(); alive = false; ws.ping(); }, 5000);
  ws.on("pong", () => { alive = true; });
  ws.on("message", (d, binary) => { if (over || binary) return; try { v.message(JSON.parse(d.toString())); } catch { /* A broken message is skipped. */ } });
  ws.on("close", finish);
  ws.on("error", finish);
  announce("phone");
}

/** Every connection to the link, from its first moment. */
const doors = new Set<Socket>();
async function start() {
  const mine = ++turn;
  problem = "";
  let key = "", cert = "";
  try { ({ key, cert } = JSON.parse(secretGet("link"))); } catch { /* None yet, or it was locked by another Windows account. */ }
  if (!readable(key, cert)) {
    // Never replace a locked identity or revoke its existing pairings.
    if (hasStoredSecret("link")) {
      problem = "LocAI can't read the saved phone key. Open the desktop app with the original system account and unlock its key store.";
      return announce("phone");
    }
    ({ key, cert } = makeCert());
    try { secretSet("link", JSON.stringify({ key, cert })); }
    catch (e) { problem = errText(e); return announce("phone"); }
    if (saved().phones.length) save({ phones: [] });
  }
  print = pemPrint(cert);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  const s = https.createServer({ key, cert, requestCert: true, rejectUnauthorized: false, minVersion: "TLSv1.3", secureOptions: constants.SSL_OP_NO_TICKET, handshakeTimeout: 10_000 }, (req, res) => void handle(req, res).catch((e) => sendJson(res, e instanceof AppError ? e.status : 400, { error: errText(e) })));
  s.maxConnections = 100;
  s.on("connection", (c) => {
    if (!isNear(c.remoteAddress)) return void c.destroy();
    doors.add(c); c.on("close", () => doors.delete(c));
  });
  s.on("tlsClientError", () => {});
  s.on("secureConnection", (c) => {
    c.on("error", () => {});
    const who = phoneOf(c);
    if (known(who)) track(c, who);
  });
  s.on("upgrade", (req, socket, head) => {
    const phone = known(phoneOf(req.socket as TLSSocket));
    if (!phone || req.headers.origin || req.url !== "/screen") return void socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => (phone.screen ? showScreen(ws, phone) : (ws.send(JSON.stringify({ t: "end", why: "Screen control is off for this phone. Turn it on in LocAI on the computer, on the Phone page." })), ws.close())));
  });
  try { await listen(s, saved().port, "0.0.0.0"); } catch (e) {
    problem = (e as any).code === "EADDRINUSE" ? `Another program is using port ${saved().port}. Close it, then turn this off and on again.` : errText(e);
    return announce("phone");
  }
  if (mine !== turn) return void s.close();
  server = s;
  // Routers hand out new addresses. A phone that knows this computer's fingerprint can ask the network where it went.
  const f = dgram.createSocket({ type: "udp4", reuseAddr: false });
  f.on("error", () => f.close());
  f.on("message", (m, from) => { if (isNear(from.address) && m.toString("latin1") === `LocAI? ${finderName(print)}`) f.send(`LocAI! ${saved().port}`, from.port, from.address); });
  f.bind(saved().port, "0.0.0.0");
  finder = f;
  announce("phone");
  await startFar();
}
function stop() {
  turn++;
  endPairing();
  asking?.answer(false);
  view?.close("The link was turned off on the computer.");
  for (const all of lines.values()) for (const c of all) c.destroy();
  server?.closeAllConnections(); server?.close();
  // One that is still being set up isn't in those lists, and would be answered as if the link were on.
  for (const c of doors) c.destroy();
  try { finder?.close(); } catch { /* Already closed. */ }
  server = finder = null;
  void closeFar();
}

export function openLink(at: { port: number; token: string }, screen?: ScreenSource) { 
  local = at; source = screen;
  // Whoever set the link up before it could reach over the internet chose one that couldn't. An update doesn't change that by itself.
  if (saved().far === undefined && (saved().on || saved().phones.length)) save({ far: false, farNew: true });
  if (saved().on) void start();
}
export const closeLink = stop;

export const linkState = () => ({
  on: saved().on, awake: saved().awake, far: { on: !!saved().far, isNew: !!saved().farNew, ...farState() }, running: !!server, problem, port: saved().port, addresses: addresses(), away: addresses().some((a) => a.startsWith("100.")), screenProblem: source ? source.problem() : "LocAI runs without a window here, so phones can only chat.",
  phones: saved().phones.map(({ far, ...p }) => ({ ...p, far: !!far, models: p.models !== false, online: !!lines.get(p.id)?.size, watching: view?.phone === p.id })),
  pairing: pairing ? { until: pairing.until } : null, asking: asking && { name: asking.name, code: asking.code },
});
/** Whether a paired phone may connect at any time, so that LocAI and the computer should be up for it. */
export const expected = () => saved().on && saved().phones.length > 0;
export const wakeful = () => expected() && saved().awake;
export const setWakeful = (awake: boolean) => save({ awake });
export async function setFar(far: boolean) { save({ far, farNew: false }); await startFar(); announce("phone"); }
export async function setLink(on: boolean) {
  if (on === saved().on && !!server === on) return;
  save({ on, ...(on && saved().far === undefined ? { far: true } : {}) });
  stop();
  if (on) await start();
}
/** Text for the QR code. It holds a secret that works once, for a few minutes. */
export async function startPairing() {
  if (!server) throw new AppError(problem || "Turn on the phone link first.");
  asking?.answer(false);
  endPairing();
  // The code is better when it already says how to get here from anywhere.
  if (saved().far) await farReady(5000);
  const secret = randomBytes(16);
  pairing = { secret, until: Date.now() + PAIR_TIME, timer: setTimeout(endPairing, PAIR_TIME) };
  announce("phone");
  return { link: `LOCAI1.${Buffer.from(JSON.stringify({ n: os.hostname(), a: addresses(), p: saved().port, f: print, s: secret.toString("base64url"), ...(farAddress() && { i: farAddress()!.id, r: farAddress()!.relay }) })).toString("base64url")}`, until: pairing.until };
}
export const cancelPairing = () => { asking?.answer(false); endPairing(); };
export function answerPairing(ok: boolean, screen: boolean, code: string) {
  if (!asking || asking.code !== code) throw new AppError("That phone is no longer asking. Start again.");
  asking.answer(ok, screen);
}
export function setPhone(phone: string, b: { screen?: boolean; models?: boolean; name?: string }) {
  if (!known(phone)) throw notFound("That phone");
  save({ phones: saved().phones.map((p) => (p.id === phone ? { ...p, screen: b.screen ?? p.screen, models: b.models ?? p.models, name: String(b.name ?? p.name).trim().slice(0, 40) || p.name } : p)) });
  if (b.screen === false && view?.phone === phone) view.close("Screen control was stopped on the computer.");
}
export function removePhone(phone: string) {
  if (!known(phone)) throw notFound("That phone");
  save({ phones: saved().phones.filter((p) => p.id !== phone) });
  if (view?.phone === phone) view.close("This phone was removed on the computer.");
  for (const c of lines.get(phone) || []) c.destroy();
  lines.delete(phone);
}
/** Ends every phone's connection and closes the link until it is turned on again. */
export const cutLink = () => setLink(false);
