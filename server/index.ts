// Starts and stops everything. Both the desktop app and the headless mode use this.
import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bringHermes, closeHermes } from "./hermes.ts";
import { bringMagnitude, leaveMagnitude, stopMagnitude } from "./magnitude.ts";
import { startAgents, stopAgents, type Desk, type Notice } from "./agents.ts";
import { closeBrowser, openBrowser, type Driver } from "./browser.ts";
import { stopAllRuns } from "./chat.ts";
import { bus, type Cipher, closeSecrets, db, openCore } from "./core.ts";
import { restoreDownloads } from "./downloads.ts";
import { dispatch, listen, sendJson, serveStatic } from "./http.ts";
import { killAll, childPids, clearJobLogs } from "./jobs.ts";
import { closeLink, cutLink, linkState, openLink, type ScreenSource } from "./link.ts";
import { closeMcp } from "./mcp.ts";
import { setTrash } from "./files.ts";
import { closeBlender } from "./blender.ts";
import { sendGame, setTuck, shutGodot } from "./godot.ts";
import { programs } from "./programs.ts";
import { setPlayer, type Player } from "./godot-tools.ts";
import { openHands, type Hands } from "./screen-tools.ts";
import { setPrinter } from "./office.ts";
import { setSealed, type SafeRunner } from "./sandbox.ts";
import { closeUpdates, leaving, openUpdates, type Updater } from "./updates.ts";
import { closeMove, openMove } from "./move.ts";
import { router } from "./routes.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

export async function startServer(o: { dataDir: string; port?: number; cipher?: Cipher; token?: string; trash?: (p: string) => Promise<void>; notify?: (n: Notice) => void; print?: (html: string) => Promise<Buffer>; browser?: Driver; sealed?: SafeRunner; screen?: ScreenSource; hands?: Hands; player?: Player; tuckAway?: (handle: string) => void; updater?: Updater; /** Installs Magnitude by itself. */ magnitude?: boolean; /** Installs Hermes by itself. */ hermes?: boolean; desk?: Desk & { children?(pids: number[]): void } }) {
  openCore(o.dataDir, o.cipher);
  setTrash(o.trash);
  setPrinter(o.print);
  setSealed(o.sealed, path.join(here, "pyodide"));
  restoreDownloads();
  openMove();
  openBrowser(o.browser);
  openHands(o.hands);
  setPlayer(o.player);
  setTuck(o.tuckAway);
  if (o.desk?.children) bus.on("children", () => o.desk!.children!(childPids()));
  startAgents(o.notify, o.desk);
  const token = o.token || randomBytes(24).toString("hex");
  const cookie = (h = "") => h.match(/(?:^|;\s*)locai=([\w-]+)/)?.[1] || "";
  const same = (a: string) => a.length === token.length && timingSafeEqual(Buffer.from(a), Buffer.from(token));
  const server = http.createServer((req, res) => {
    let url: URL;
    try { url = new URL(req.url || "/", "http://localhost"); } catch { return sendJson(res, 400, { error: "That address can't be read." }); }
    // A web page can point its own name at this computer, so only local names are accepted.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) return sendJson(res, 403, { error: "Open LocAI at 127.0.0.1." });
    // A game runs in a frame without an origin or a sign-in. It gets its own files and nothing else.
    if (url.pathname.startsWith("/play/") && req.method === "GET") return sendGame(res, url.pathname, req.headers.host!);
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return sendJson(res, 403, { error: "Other websites can't use LocAI." });
    if (url.pathname === "/open") {
      if (!same(url.searchParams.get("token") || "")) return sendJson(res, 401, { error: "This link has expired. Open LocAI again." });
      res.writeHead(302, { "set-cookie": `locai=${token}; HttpOnly; SameSite=Strict; Path=/`, location: "/" });
      return void res.end();
    }
    if (url.pathname.startsWith("/api/")) {
      if (!same(cookie(req.headers.cookie))) return sendJson(res, 401, { error: "Open LocAI from its own window." });
      return void dispatch(router, req, res, url);
    }
    serveStatic(path.join(here, "ui"), url.pathname, res);
  });
  let port: number;
  try { port = await listen(server, o.port ?? 8780, "127.0.0.1"); } catch (e) {
    if ((e as any).code !== "EADDRINUSE") throw e;
    port = await listen(server, 0, "127.0.0.1");
  }
  openLink({ port, token }, o.screen);
  openUpdates(o.updater);
  if (o.magnitude) bringMagnitude();
  if (o.hermes) bringHermes();
  return {
    phones: { on: () => linkState().on, off: cutLink },
    programs: { window: (id: string) => programs().find((p) => p.state.id === id)?.state.handle || "", leave: () => { for (const p of programs()) if (p.state.inside) void p.give().catch(() => {}); } },
    port, url: `http://127.0.0.1:${port}/open?token=${token}`,
    /** Before LocAI closes for good: puts in an update that is ready. */
    leaving,
    async close() {
      closeUpdates();
      leaveMagnitude();
      await closeHermes();
      closeLink();
      stopAgents();
      stopAllRuns();
      await closeMove();
      closeBrowser();
      await Promise.race([closeMcp(), new Promise((r) => setTimeout(r, 1500))]);
      await Promise.all([shutGodot(), closeBlender(), Promise.race([stopMagnitude(), new Promise((r) => setTimeout(r, 4000))])]);
      killAll();
      server.closeAllConnections();
      server.close();
      await new Promise((r) => setTimeout(r, 200));
      closeSecrets();
      clearJobLogs();
      db.close();
    },
  };
}
