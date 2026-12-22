// Starts and stops everything. Both the desktop app and the headless mode use this.
import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stopAllRuns } from "./chat.ts";
import { type Cipher, db, openCore } from "./core.ts";
import { restoreDownloads } from "./downloads.ts";
import { dispatch, listen, sendJson, serveStatic } from "./http.ts";
import { killAll } from "./jobs.ts";
import { closeMcp } from "./mcp.ts";
import { applyLan, closeLan, handleV1 } from "./openai.ts";
import { router, setPort } from "./routes.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

export async function startServer(o: { dataDir: string; port?: number; cipher?: Cipher; token?: string }) {
  openCore(o.dataDir, o.cipher);
  restoreDownloads();
  const token = o.token || randomBytes(24).toString("hex");
  const cookie = (h = "") => h.match(/(?:^|;\s*)locai=([\w-]+)/)?.[1] || "";
  const same = (a: string) => a.length === token.length && timingSafeEqual(Buffer.from(a), Buffer.from(token));
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    // A web page can point its own name at this computer, so only local names are accepted.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) return sendJson(res, 403, { error: "Open LocAI at 127.0.0.1." });
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return sendJson(res, 403, { error: "Other websites can't use LocAI." });
    if (url.pathname.startsWith("/v1/")) return void handleV1(req, res, url.pathname);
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
  setPort(port);
  await applyLan();
  return {
    port, url: `http://127.0.0.1:${port}/open?token=${token}`,
    async close() {
      stopAllRuns();
      await Promise.race([closeMcp(), new Promise((r) => setTimeout(r, 1500))]);
      killAll();
      closeLan();
      server.closeAllConnections();
      server.close();
      await new Promise((r) => setTimeout(r, 200));
      db.close();
    },
  };
}
