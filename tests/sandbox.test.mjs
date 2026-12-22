// Runs code in the sealed space of the real desktop app. The tests that need pandas run only when LOCAI_PYODIDE names a copy of its files.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-safe-")));
let live, api, ref, llm, trap, hits = 0;
const it = (name, f, more = false) => test(name, { skip: skip || more, timeout: 120000 }, f);
const b64 = (t) => Buffer.from(t).toString("base64");
async function run(code, { files, attachments = [], during } = {}) {
  const chat = (await api("POST", "chats", { model: ref })).id, { run: id } = await api("POST", `chats/${chat}/send`, { text: `call run_code ${JSON.stringify({ code, ...(files ? { files } : {}) })}`, attachments });
  await during?.(id, chat);
  const c = await until(async () => { const c = await api("GET", `chats/${chat}`); return !c.run && c; }, "the answer", 100000), m = c.messages.at(-1);
  return Object.assign(m.parts.find((p) => p.type === "tool") || {}, { meta: m.meta });
}
before(async () => {
  if (skip) return;
  trap = http.createServer((_q, r) => { hits++; r.setHeader("access-control-allow-origin", "*"); r.end("in"); }); await new Promise((ok) => trap.listen(0, "127.0.0.1", ok));
  const { startServer, kvSet } = await import("../dist-test/testing.mjs"), s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  llm = mockEngine(path.join(root, "engine")); kvSet("engine", llm.engine); kvSet("settings", { searchOtherApps: false });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf()); fs.writeFileSync(path.join(root, "secret.csv"), "a,b\n1,2\n");
  const h = { cookie: "locai=tok", "content-type": "application/json" }, base = `http://127.0.0.1:${s.port}/api/`;
  await fetch(`${base}models/file`, { method: "POST", headers: h, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  ref = `local:${(await (await fetch(`${base}models`, { headers: h })).json())[0].id}`;
  await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {}); ({ api } = live);
}, { timeout: 90000 });
after(async () => { await live?.close(); trap?.close(); if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); });

it("code runs at every access level, on the files that were attached", async () => {
  await api("PATCH", "settings", { access: "off" });
  assert.match((await run("print(2**100)\nsum(range(10))")).result, /^1267650600228229401496703205376\n45$/);
  const long = `n,sq\n${Array.from({ length: 3000 }, (_, i) => `${i},${i * i}`).join("\n")}`;
  const p = await run("import csv\nr=list(csv.DictReader(open('big list.csv')))\nprint(len(r), r[-1]['sq'])\nopen('out.csv','w').write('done,yes\\n')", { attachments: [{ name: "big list.csv", type: "text/csv", data: b64(long) }] });
  assert.match(p.result, /3000 8994001/); assert.deepEqual(p.media.map((m) => [m.name, m.type]), [["out.csv", "file"]]);
  const sent = JSON.stringify(llm.seen().at(-1).messages); assert.ok(sent.length < 12000, "a long table isn't sent whole"); assert.match(sent, /only the start\. The file has 3001 lines/);
});
it("code can't reach the internet, LocAI, the computer or another run", async () => {
  const p = await run(`import js, os\nfrom pyodide.http import pyfetch\nasync def go(u):\n    try:\n        r = await pyfetch(u)\n        print('IN', u, r.status)\n    except Exception as e: print('shut')\nfor u in ['http://127.0.0.1:${trap.address().port}/', 'https://example.com/', '${new URL(live.win.url()).origin}/api/status', 'file:///etc/passwd', 'sealed://py/..%2f..%2fserver.mjs', 'sealed://other/run.mjs']: await go(u)\nprint(os.path.exists(${JSON.stringify(root)}), os.listdir('/work'), hasattr(js, 'require'), hasattr(js, 'process'))\nopen('/work/left.txt','w').write('x'); open('/home/pyodide/left.txt','w').write('x')`);
  assert.equal(p.status, "done", p.result); assert.doesNotMatch(p.result, /IN (http|file)|status 200/); assert.match(p.result, /False \[\] False False/); assert.equal(hits, 0);
  assert.match((await run("import os\nprint(os.listdir('/work'), os.path.exists('/home/pyodide/left.txt'))")).result, /^\[\] False$/);
});
it("mistakes are explained, files need permission, and stopping ends endless code", async () => {
  const bad = await run("x = 1\nprint('before')\nx.nope"); assert.equal(bad.status, "failed"); assert.match(bad.result, /before[\s\S]*line 3[\s\S]*AttributeError/);
  const no = await run("print(1)", { files: [path.join(root, "secret.csv")] }); assert.equal(no.status, "failed"); assert.match(no.result, /access|turned off|allow/i);
  await api("PATCH", "settings", { access: "read", accessFolders: [root] });
  assert.match((await run("print(open('secret.csv').read())", { files: [path.join(root, "secret.csv")] })).result, /1,2/);
  const t = Date.now(), end = await run("while True: pass", { during: async (id) => { await new Promise((r) => setTimeout(r, 6000)); await api("POST", `runs/${id}/stop`, {}); } });
  assert.ok(Date.now() - t < 20000); assert.ok(end.meta.stopped);
});
it("pandas, charts and Excel files work", async () => {
  await api("PATCH", "settings", { access: "off" });
  const { makeExcel } = await import("../dist-test/testing.mjs");
  const p = await run("import pandas as pd, matplotlib.pyplot as plt\nd=pd.read_excel('costs.xlsx')\nprint(d.Price.mean())\nd.plot.bar(x='Item',y='Price')\nplt.show()\nd.to_excel('new.xlsx',index=False)", { attachments: [{ name: "costs.xlsx", type: "", data: makeExcel([{ name: "A", rows: [["Item", "Price"], ["Soil", 12], ["Seed", 4]] }]).toString("base64") }] });
  assert.equal(p.status, "done", p.result); assert.match(p.result, /^8\.0/); assert.deepEqual(p.media.map((m) => m.name).sort(), ["chart.png", "new.xlsx"]);
}, process.env.LOCAI_PYODIDE ? false : "LOCAI_PYODIDE isn't set");
