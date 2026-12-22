// Asks a real local model to do one job with each tool and checks the result on disk, not only what the model says.
// node tests/models.mjs qwen3:4b   (any name from the Ollama library)
// Several names test those models together in one chat.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { makeExcel, readOffice, startServer } from "../dist-test/testing.mjs";

const [name, ...more] = process.argv.slice(2).join(" ").split(/\s+/), root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-models-"))), files = path.join(root, "Papers");
// Bigger thinking models would spend all the time they get on thinking when there is no graphics card.
const calm = name === "qwen3:4b" ? { thinking: false } : {};
const s = await startServer({ dataDir: process.env.LOCAI_DATA || path.join(root, "data"), port: 0, token: "tok" }), base = `http://127.0.0.1:${s.port}`, H = { cookie: "locai=tok" };
const api = async (m, p, b) => { const raw = b instanceof Buffer, r = await fetch(base + p, { method: m, headers: { ...H, ...(b && !raw ? { "content-type": "application/json" } : {}) }, body: raw ? b : b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };
const until = async (f, min, what) => { for (const t = Date.now(); Date.now() - t < min * 60000; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 1000)); } throw new Error(`Timed out: ${what}`); };
const has = (p) => fs.existsSync(path.join(files, p)), read = (p) => (fs.statSync(path.join(files, p), { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(path.join(files, p), "utf8") : "");

const job = await api("POST", "/api/engine/install");
const engine = await until(async () => { const j = await api("GET", `/api/jobs/${job.id}`); return j.status !== "running" && j; }, 10, "engine");
if (engine.status !== "done") throw new Error(engine.error);
await api("PATCH", "/api/settings", { searchOtherApps: false, contextSize: 8192 });
if (!(await api("GET", "/api/models?fresh")).length) for (const n of [name, ...more]) {
  await api("POST", "/api/ollama/download", { name: n });
  const d = await until(async () => { const all = await api("GET", "/api/downloads"); return !all.some((x) => x.status === "running") && all; }, 25, "download");
  for (const x of d) if (x.status !== "done") throw new Error(x.error);
}
const m = (await api("GET", "/api/models?fresh"))[0];
fs.mkdirSync(files);
if (more.length) {
  const all = await api("GET", "/api/models"), refs = all.map((x) => `local:${x.id}`);
  fs.writeFileSync(path.join(files, "shopping.txt"), "milk\neggs\n");
  await api("PATCH", "/api/settings", { access: "read", accessFolders: [files], accessAsk: "never", webAccess: false });
  const c = await api("POST", "/api/chats", { model: refs[0], options: { models: refs, sampling: { temperature: 0.2, max_tokens: 1200 }, thinking: false } });
  const line = async () => { const x = await api("GET", `/api/chats/${c.id}`), by = new Map(x.messages.map((q) => [q.id, q])), out = []; for (let q = by.get(x.leaf); q; q = by.get(q.parent)) out.unshift(q); return out; };
  for (const text of ["Read shopping.txt and tell me what is on it.", "Each of you pick a different colour and say only its name.", "Which colour did the other models pick? Answer in one sentence."]) {
    await api("POST", `/api/chats/${c.id}/send`, { text });
    await until(async () => !(await api("GET", `/api/chats/${c.id}`)).run, 20, "answers");
  }
  const rows = (await line()).map((q) => ({ who: q.meta.model || "You", said: q.parts.filter((p) => p.type === "text").map((p) => p.text).join(" ").replace(/\s+/g, " ").slice(0, 400), used: q.parts.filter((p) => p.type === "tool").map((p) => `${p.name}:${p.status}`).join(" "), error: q.meta.error }));
  for (const r of rows) { console.log(JSON.stringify(r)); if (process.env.GITHUB_ACTIONS) console.log(`::notice title=together::${JSON.stringify(r).replace(/%/g, "%25").replace(/\n/g, " ")}`); }
  await s.close();
  process.exit(rows.length === 3 * (refs.length + 1) && rows.every((r) => !r.error && r.said) ? 0 : 1);
}
const office = (n) => (has(n) ? readOffice(n, fs.readFileSync(path.join(files, n))) : "");
const reset = () => { for (const f of fs.readdirSync(files)) fs.rmSync(path.join(files, f), { recursive: true }); fs.writeFileSync(path.join(files, "shopping.txt"), "milk\neggs\n"); fs.writeFileSync(path.join(files, "old.txt"), "throw this away\n"); fs.mkdirSync(path.join(files, "Letters")); fs.writeFileSync(path.join(files, "Letters", "ann.txt"), "Dear Ann, the boiler code is 7341.\n"); fs.writeFileSync(path.join(files, "budget.xlsx"), makeExcel([{ name: "Budget", rows: [["Item", "Cost"], ["Rent", 900], ["Food", 300]] }])); };
await api("POST", "/api/mcp", { name: "Pinger", type: "command", target: `"${process.execPath}" "${path.resolve("tests/mcp-server.mjs")}"`, secrets: { WORD: "marmalade" } });
const col = await api("POST", "/api/collections", { name: "Manual" });
await api("POST", `/api/collections/${col.id}/documents?name=manual.md`, Buffer.from("The spare key hangs behind the blue kettle."));

// A search service and three pages about an invented town, so that a right answer can only come from reading them.
const pages = { harbour: ["Harbour of Velmora", "The harbour of Velmora was finished in 1872. It was designed by the engineer Odette Marrin. It has room for 340 boats."], bridge: ["Velmora bridge", "The iron bridge of Velmora opened in 1905 and is 212 metres long. It is closed to cars on Sundays."], food: ["Eating in Velmora", "Velmora is known for its smoked eel soup, which is served with rye bread at the market hall."] };
const web = http.createServer((q, r) => { const p = q.url.split("/").pop(), at = `http://127.0.0.1:${web.address().port}`; q.resume(); r.setHeader("content-type", "text/html"); r.end(pages[p] ? `<title>${pages[p][0]}</title><h1>${pages[p][0]}</h1><p>${pages[p][1]}</p><p>${"The town lies on the coast and is visited by many people in summer. ".repeat(5)}</p>` : Object.entries(pages).map(([k, [t]]) => `<h2 class="result__title"><a class="result__a" href="${at}/${k}">${t}</a></h2><a class="result__snippet">${t}</a>`).join("")); });
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));

const jobs = [
  ["list_folder", "What files are in my folder?", (a) => /shopping/i.test(a)],
  ["read_file", "Read shopping.txt and tell me what is on it.", (a) => /milk/i.test(a) && /egg/i.test(a)],
  ["find_files", "One of my files mentions a boiler code. Find the file and tell me the code.", (a) => /7341/.test(a)],
  ["write_file", "Create a file called hello.txt that contains the words good morning.", () => /good morning/i.test(read("hello.txt"))],
  ["edit_file", "In shopping.txt, change milk to bread.", () => /bread/.test(read("shopping.txt")) && !/milk/.test(read("shopping.txt")) && /eggs/.test(read("shopping.txt"))],
  ["create_folder", "Make a new folder called Photos.", () => has("Photos")],
  ["move_file", "Rename shopping.txt to groceries.txt.", () => has("groceries.txt") && !has("shopping.txt")],
  ["delete_file", "Delete old.txt.", () => !has("old.txt")],
  ["run_python", "Use Python to work out 123457 times 7919.", (a) => /977655983/.test(a.replace(/[^0-9a-z]/gi, ""))],
  ["run_command", process.platform === "win32" ? "Run the command: Write-Output (6*111)" : "Run the command: echo $((6*111))", (a) => /666/.test(a)],
  ["read_page", "Open https://example.com and tell me the heading on the page.", (a) => /example domain/i.test(a)],
  ["search_documents", "Look in my documents. Where does the spare key hang?", (a) => /kettle/i.test(a), { collections: [col.id] }],
  ["create_document", "Make a Word document called letter.docx: a short thank-you letter to Ann for the flowers.", () => /ann/i.test(office("letter.docx")) && /flower/i.test(office("letter.docx"))],
  ["create_spreadsheet", "Make an Excel file called costs.xlsx with rent 900 and food 300, and a formula for the total.", () => /900/.test(office("costs.xlsx")) && /\(=/.test(office("costs.xlsx"))],
  ["edit_spreadsheet", "In the spreadsheet budget.xlsx, change the rent to 950.", () => /Rent,950/.test(office("budget.xlsx")) && /Food,300/.test(office("budget.xlsx"))],
  ["create_slides", "Make a PowerPoint file called rome.pptx with three slides about visiting Rome.", () => /Slide 3/.test(office("rome.pptx"))],
  ["create_chart", "Draw a bar chart of my sales: January 120, February 150, March 90.", (_a, u) => u.some((p) => p.view && ["120", "150", "90"].every((n) => JSON.stringify(p.view.chart.series).includes(n)))],
  ["make_cards", "Make five flash cards for the capitals of South America.", (_a, u) => u.some((p) => p.view?.deck?.added >= 4)],
  ["create_3d_model", "Make a 3D model of a flat plate, 60 by 40 mm and 5 mm thick, with an 8 mm hole through the middle.", (_a, u) => u.some((p) => { const s = p.view?.solid; return s && s.size.join() === "60,40,5" && s.volume > 11 && s.volume < 12; })],
  ["remember", "Please remember for later chats that my dog is called Biscuit.", async () => (await api("GET", "/api/notes")).notes.some((n) => /biscuit/i.test(n.text))],
  ["memory", "What is my dog called?", (a) => /biscuit/i.test(a), { notool: true }],
  ["research", "When was the harbour of Velmora finished, who designed it, and how long is the bridge?", (a) => /1872/.test(a) && /Marrin/.test(a) && /212/.test(a) && a.includes("](http://127.0.0.1"), { research: true }],
  ["Pinger__ping", "Use the ping tool and tell me what it answers.", (a) => /marmalade|pong/i.test(a)],
];
const rows = [];
for (const [tool, text, good, { research, notool, ...options } = {}] of jobs) {
  reset(); if (research) process.env.LOCAI_SEARCH = `http://127.0.0.1:${web.address().port}`; else delete process.env.LOCAI_SEARCH;
  await api("PATCH", "/api/settings", { access: "full", accessFolders: [files], accessAsk: "never", mcpAsk: false, webAccess: true });
  const began = Date.now(), c = await api("POST", "/api/chats", { model: `local:${m.id}`, options: { ...calm, sampling: { temperature: 0.2, max_tokens: 1500 }, ...options } });
  const { run } = await api("POST", `/api/chats/${c.id}/send`, { text, ...(research ? { research } : {}) });
  const limit = setTimeout(() => void api("POST", `/api/runs/${run}/stop`, {}).catch(() => {}), 240000);
  await until(async () => !(await api("GET", `/api/chats/${c.id}`)).run, 12, "answer");
  clearTimeout(limit);
  const a = (await api("GET", `/api/chats/${c.id}`)).messages.at(-1), used = a.parts.filter((p) => p.type === "tool"), said = a.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n");
  const row = { tool, ok: !!(await good(said, used)) && (!!notool || used.some((p) => p.status === "done")), used: used.map((p) => `${p.name}:${p.status}`).join(" "), seconds: Math.round((Date.now() - began) / 1000), said: said.replace(/\s+/g, " ").slice(0, 160), error: a.meta.error || used.find((p) => p.status === "failed")?.result?.slice(0, 160) };
  rows.push(row); console.log(JSON.stringify(row));
}
const won = rows.filter((r) => r.ok).length, bad = rows.filter((r) => !r.ok);
console.log(`${name}: ${won} of ${rows.length}`);
if (process.env.GITHUB_ACTIONS) for (const r of [{ tool: `${name}: ${won} of ${rows.length}`, native: m.info?.tools }, ...bad]) console.log(`::notice title=${name}::${JSON.stringify(r).replace(/%/g, "%25").replace(/\n/g, " ")}`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${name}: ${won} of ${rows.length}\n\n| Tool | Works | Used | Seconds |\n|---|---|---|---|\n${rows.map((r) => `| ${r.tool} | ${r.ok ? "yes" : "no"} | ${r.used} | ${r.seconds} |`).join("\n")}\n`);
web.close();
await s.close();
process.exit(0);
