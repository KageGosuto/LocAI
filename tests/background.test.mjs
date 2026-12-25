// Starts the real desktop app without a window, ends it the hard way, and checks that it comes back and finishes its work.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { page, skip, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

test("agents work without a window, and LocAI comes back after a crash and goes on", { skip, timeout: 240000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-hidden-"))), data = path.join(root, "data"), exe = createRequire(import.meta.url)("electron");
  const { startServer, kvSet } = await import("../dist-test/testing.mjs"), llm = mockEngine(path.join(root, "engine"));
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  const s = await startServer({ dataDir: data, port: 0, token: "tok" });
  const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: m, headers: { cookie: "locai=tok", "content-type": "application/json" }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  kvSet("engine", llm.engine);
  await api("PATCH", "settings", { searchOtherApps: false }); await api("POST", "models/file", { path: path.join(root, "mock.gguf") });
  const model = `local:${(await api("GET", "models"))[0].id}`, access = { access: "off", accessFolders: [], accessAsk: "never", webAccess: false, browserAccess: true, mcpAsk: true, mcp: false };
  const { id } = await api("POST", "agents", { name: "Scout", config: { model, role: "Looks around.", access } });
  await s.close();
  const db = (sql, ...a) => { const d = new DatabaseSync(path.join(data, "locai.db"), { timeout: 5000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
  for (const text of ['call browse_open {"url":"http://shop.test/"}', "slow please"]) db("INSERT INTO agent_runs(agent,title,prompt,status,created) VALUES(?,?,?,'queued',?) RETURNING id", id, text, text, Date.now());
  const proxy = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(page("Shop", "<main><h1>Lamps for sale</h1></main>")); });
  await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
  const args = [...(process.platform === "linux" ? ["--no-sandbox"] : []), `--proxy-server=http://127.0.0.1:${proxy.address().port}`, `--user-data-dir=${path.join(root, "profile")}`, "."], env = { ...process.env, LOCAI_DATA: data };
  const run = (...more) => spawn(exe, [...args, ...more], { env, stdio: more[0] === "--hidden" ? ["ignore", "pipe", "pipe"] : "ignore" });
  // Programs that were started from this test's folder or profile, without the asking one.
  const left = () => (process.platform === "win32" ? execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.Name) $($_.CommandLine)\" }"], { encoding: "utf8" }) : execFileSync("ps", ["-eo", "pid,args"], { encoding: "utf8" })).split(/\r?\n/).filter((l) => l.includes(path.basename(root))).join("\n");
  const works = () => db("SELECT * FROM agent_runs ORDER BY id");
  try {
    const app = run("--hidden");
    // This is the first start of the app in a run of all tests. GitHub's Mac can take most of a minute for that.
    const began = Date.now(), lines = []; for (const o of [app.stdout, app.stderr]) o.on("data", (d) => lines.push(String(d)));
    await until(() => works()[1].status === "running", "the second piece of work", process.platform === "darwin" ? 100000 : 40000).catch((e) => { throw new Error(`${e.message}. The work: ${works().map((w) => w.status)}. The app ${app.exitCode ?? "still runs"} and said: ${lines.join("").slice(-1500)}`); });
    console.log(`The work began after ${Math.round((Date.now() - began) / 1000)} s.`);
    assert.equal(works()[0].status, "done"); assert.match(db("SELECT parts FROM messages WHERE chat=? AND role='assistant'", works()[0].chat)[0].parts, /Lamps for sale/);
    app.kill("SIGKILL");
    await until(() => works()[1].tries === 1, "LocAI to come back", 40000);
    await until(() => works()[1].status === "done", "the work to be finished", 40000);
    // After a normal end it stays closed.
    await new Promise((ok) => run("--quit").once("exit", ok));
    db("INSERT INTO agent_runs(agent,title,prompt,status,created) VALUES(?,'x','x','queued',?) RETURNING id", id, Date.now());
    await new Promise((ok) => setTimeout(ok, 9000)); assert.equal(works()[2].status, "queued");
    const { _electron } = await import("playwright-core"), again = await _electron.launch({ executablePath: exe, args: [...args, "--hidden"], env });
    await until(() => works()[2].status === "done", "the third piece of work", 40000);
    const windows = () => again.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible() && w.getTitle() === "LocAI").length);
    assert.equal(await windows(), 0, "it started out of sight");
    run(); await until(async () => (await windows()) === 1, "the window after opening LocAI again", 20000);
    await new Promise((ok) => run("--quit").once("exit", ok));
    await until(() => !left(), "every program to end", 15000).catch((e) => { throw new Error(`${e.message}. Still there:\n${left()}`); });
  } catch (e) { console.log(JSON.stringify(works().map((w) => [w.title, w.status, w.tries, w.report]))); throw e; } finally {
    await new Promise((ok) => run("--quit").once("exit", ok)); proxy.close(); proxy.closeAllConnections();
    // A folder that Windows still holds shouldn't hide what went wrong above.
    await until(() => { try { fs.rmSync(root, { recursive: true, force: true }); return true; } catch { return false; } }, "", 5000).catch(() => {});
    setTimeout(() => process.exit(), 300).unref();
  }
});
