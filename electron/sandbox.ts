// Runs Python in a sealed window: Chromium's own sandbox, no internet, no files of this computer, and a new start each time.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BrowserWindow, protocol, session } from "electron";
import type { SafeRun, SafeRunner } from "../server/sandbox.ts";

/** Must run before the app is ready. */
export const nameScheme = () => protocol.registerSchemesAsPrivileged([{ scheme: "sealed", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const rules = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'";
const types: Record<string, string> = { ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" };

// Python shows a chart by saving it, because there is no screen. Everything it leaves in its folder comes back with the answer.
const page = `import { loadPyodide } from "./pyodide.mjs";
window.go = async ({ code, files, wheels }) => {
  let out = "", cut = false;
  const say = (t) => { if (out.length < 60000) out += t + "\\n"; else cut = true; };
  const py = await loadPyodide({ indexURL: "sealed://py/", packageBaseUrl: "sealed://py/", stdout: say, stderr: say });
  document.title = "Getting libraries";
  await py.loadPackagesFromImports(code, { messageCallback: (m) => { const n = m.match(/^Loading (.+)$/); if (n) document.title = "Getting " + n[1]; }, errorCallback: () => {}, checkIntegrity: false });
  if (wheels.length) await py.loadPackage(wheels.map((w) => "sealed://py/" + w), { messageCallback: () => {}, checkIntegrity: false });
  document.title = "Running";
  py.FS.mkdirTree("/work"); py.FS.chdir("/work");
  const before = new Map();
  for (const f of files) { const b = new Uint8Array(await (await fetch("sealed://py/in/" + f.at)).arrayBuffer()); py.FS.writeFile("/work/" + f.name, b); before.set(f.name, b.length + ":" + py.FS.stat("/work/" + f.name).mtime.getTime()); }
  py.runPython("import os, warnings\\nos.environ['MPLBACKEND'] = 'AGG'\\nwarnings.filterwarnings('ignore', message='.*non-interactive.*')\\nwarnings.simplefilter('ignore', DeprecationWarning)");
  let error = "";
  try { const r = await py.runPythonAsync(code, { filename: "code.py" }); if (r !== undefined && r !== null) { const t = r && r.toPy ? String(r) : typeof r === "object" && r.toString ? r.toString() : String(r); if (t) say(t); } }
  catch (e) { error = String(e.message || e).replace(/^Traceback[\\s\\S]*?(?=  File "code\\.py")/, "").trim(); }
  try { py.runPython("import sys\\nif 'matplotlib.pyplot' in sys.modules:\\n    import matplotlib.pyplot as _p\\n    for _n in _p.get_fignums():\\n        _p.figure(_n).savefig('/work/chart%s.png' % ('' if _n == 1 else _n), dpi=150, bbox_inches='tight')"); } catch {}
  const made = [];
  const look = (dir) => { for (const n of py.FS.readdir("/work" + dir)) { if (n === "." || n === "..") continue; const p = dir + "/" + n, s = py.FS.stat("/work" + p); if (py.FS.isDir(s.mode)) { look(p); continue; } const name = p.slice(1); if (before.get(name) === s.size + ":" + s.mtime.getTime() || made.length >= 12 || s.size > 5e7) continue; const b = py.FS.readFile("/work" + p); let t = ""; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); made.push({ name, data: btoa(t) }); } };
  look("");
  return { output: out.trimEnd() + (cut ? "\\n[More was printed than fits here.]" : ""), error, made };
};
document.title = "Ready";`;

export function createSealed(folder: () => string): SafeRunner {
  return async (job: SafeRun) => {
    const own = session.fromPartition(`sealed-${randomUUID()}`), base = folder();
    const reply = (b: Buffer | string, type: string) => new Response(typeof b === "string" ? b : new Uint8Array(b), { headers: { "content-type": type, "content-security-policy": rules } });
    own.protocol.handle("sealed", async (q) => {
      const name = decodeURIComponent(new URL(q.url).pathname.slice(1));
      if (name === "") return reply('<!doctype html><script type="module" src="run.mjs"></script>', "text/html");
      if (name === "run.mjs") return reply(page, "text/javascript");
      const given = name.match(/^in\/(\d+)$/);
      if (given) return reply(job.files[Number(given[1])].data, "application/octet-stream");
      if (!/^[\w.+-]+$/.test(name)) return new Response("", { status: 404 });
      const file = path.join(base, name);
      if (fs.existsSync(file)) return reply(fs.readFileSync(file), types[path.extname(name)] || "application/octet-stream");
      try { return reply(await job.library(name), "application/octet-stream"); } catch { return new Response("", { status: 404 }); }
    });
    own.webRequest.onBeforeRequest((r, done) => done({ cancel: !/^(sealed|data|blob):/.test(r.url) }));
    own.setPermissionRequestHandler((_w, _p, done) => done(false));
    const w = new BrowserWindow({ show: false, webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, webgl: false } }), wc = w.webContents;
    wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    wc.on("page-title-updated", (_e, t) => { if (/^Getting /.test(t)) job.note(t); else if (t === "Running") job.note(""); });
    try {
      const over = new Promise<never>((_, no) => {
        const stop = () => no(job.signal.reason ?? new Error("Stopped."));
        if (job.signal.aborted) stop();
        job.signal.addEventListener("abort", stop, { once: true });
        wc.on("render-process-gone", (_e, d) => no(new Error(d.reason === "oom" ? "The code ran out of memory." : "The code made Python stop.")));
      });
      const work = (async () => {
        await w.loadURL("sealed://py/");
        const input = { code: job.code, files: job.files.map((f, at) => ({ at, name: f.name })), wheels: job.wheels };
        return wc.executeJavaScript(`(async () => { while (!window.go) await new Promise((r) => setTimeout(r, 20)); return window.go(${JSON.stringify(input).replace(/\u2028|\u2029/g, " ")}); })()`);
      })();
      work.catch(() => {});
      return await Promise.race([work, over]);
    } finally { if (!w.isDestroyed()) w.destroy(); }
  };
}
