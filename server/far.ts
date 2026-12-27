// The way to this computer from anywhere, for paired phones. It uses iroh (https://github.com/n0-computer/iroh), which connects two
// devices by their keys: directly where their routers allow it, otherwise through a relay that can't read what it carries.
//
// It is only a longer cable. What comes out here goes to the phone link's own port, where TLS and the list of what a phone may do
// apply as at home. A device that isn't paired is turned away before that, except while the person is adding a phone.
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import type * as Iroh from "@number0/iroh";
import { errText, hasStoredSecret, secretGet, secretSet } from "./core.ts";

const NAME = new TextEncoder().encode("locai/1"), isId = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
export { isId as isFarId };

/** The part that is built for each system. The installed LocAI has it beside its other parts. */
function library(): typeof Iroh {
  const kind = { win32: `win32-${process.arch}-msvc`, linux: `linux-${process.arch}-gnu`, darwin: `darwin-${process.arch}` }[process.platform as string], file = `iroh.${kind}.node`;
  const need = createRequire(import.meta.url), here = path.dirname(fileURLToPath(import.meta.url)), res = (process as any).resourcesPath as string | undefined;
  let last: unknown;
  for (const f of [res && path.join(res, "iroh", file), path.resolve(here, `../node_modules/@number0/iroh-${kind}`, file)]) if (f) try { return need(f); } catch (e) { last = e; }
  throw last;
}

let end: Iroh.Endpoint | null = null, turn = 0, problem = "", ready = false, watcher: Iroh.WatchHandle | null = null;
let gate: (id: string) => boolean = () => false;
const calls = new Map<Iroh.Connection, string>();

/** One stream from the phone is one connection to the phone link. */
async function carry(s: Iroh.BiStream, port: number) {
  const c = net.connect(port, "127.0.0.1"), { send, recv } = s;
  c.on("error", () => {});
  const up = (async () => {
    try {
      await once(c, "connect");
      for (;;) {
        const b = await recv.read(64 * 1024);
        if (!b.length) return void c.end();
        if (!c.write(b)) await new Promise<void>((ok) => { const on = () => { c.off("drain", on); c.off("close", on); ok(); }; c.on("drain", on); c.on("close", on); });
        if (c.destroyed) return;
      }
    } catch { c.destroy(); }
  })();
  try { for await (const b of c) await send.writeAll(b); await send.finish(); } catch { c.destroy(); await send.reset(1n).catch(() => {}); }
  await recv.stop(0n).catch(() => {});
  await up;
}
async function meet(i: Iroh.Incoming, port: number) {
  let c: Iroh.Connection | undefined;
  try {
    c = await (await i.accept()).connect();
    const id = c.remoteId().toString();
    if (!gate(id)) return c.close(1n, new TextEncoder().encode("unknown"));
    calls.set(c, id);
    for (;;) void carry(await c.acceptBi(), port).catch(() => {});
  } catch { /* It hung up, or never got through. */ } finally { if (c) calls.delete(c); }
}

/** Opens the way. `may` decides which devices get through, and `tell` hears when the state changes. */
export async function openFar(port: number, may: (id: string) => boolean, tell: () => void) {
  await closeFar();
  const mine = ++turn;
  gate = may; problem = "";
  try {
    const lib = library(), b = lib.Endpoint.builder(), relay = process.env.LOCAI_RELAY;
    let key = secretGet("far");
    if (!isId(key)) {
      if (hasStoredSecret("far")) throw new Error("LocAI can't read the saved key for this connection. Unlock your system key store and restart the desktop app.");
      secretSet("far", (key = Buffer.from(lib.SecretKey.generate().toBytes()).toString("hex")));
    }
    // Tests use a relay of their own, or none.
    if (relay) { b.applyMinimal(); b.relayMode(relay === "none" ? lib.RelayMode.disabled() : lib.RelayMode.customFromUrls([relay])); } else b.applyN0();
    b.secretKey(Buffer.from(key, "hex")); b.alpns([NAME]);
    const e = await b.bind();
    if (mine !== turn) return void e.close().catch(() => {});
    end = e;
    // The library calls back with other arguments than its types say, so the state is read here.
    const state = () => { if (end !== e) return; const was = ready; try { ready = e.homeRelayStatus().some((r) => r.isConnected); } catch { ready = false; } if (was !== ready) tell(); };
    watcher = e.watchHomeRelay(state); state();
    void (async () => { for (;;) { const i = await e.acceptNext(); if (!i) return; void meet(i, port); } })().catch(() => {});
  } catch (e) { if (mine === turn) problem = `The connection from anywhere couldn't start. ${errText(e)}`; }
  tell();
}
export async function closeFar() {
  turn++;
  const e = end, w = watcher;
  end = watcher = null; ready = false; calls.clear();
  await w?.stop().catch(() => {});
  await e?.close().catch(() => {});
}
/** Hangs up on every device that may no longer get through. */
export function sortFar() { for (const [c, id] of calls) if (!gate(id)) { calls.delete(c); c.close(1n, new TextEncoder().encode("removed")); } }
export const farState = () => ({ ready, problem });
/** Waits until a relay knows this computer, or for the given time. */
export async function farReady(ms: number) { for (const t = Date.now(); end && !ready && process.env.LOCAI_RELAY !== "none" && Date.now() - t < ms; ) await new Promise((r) => setTimeout(r, 50)); }
/** What a phone needs to find this computer. The relay is a hint that saves a search. */
export function farAddress() { if (!end) return undefined; const a = end.addr(); return { id: end.id().toString(), relay: a.relayUrl() ?? "" }; }
/** For tests, which have no relay: where this computer listens. */
export const farPorts = () => end?.boundSockets() ?? [];
