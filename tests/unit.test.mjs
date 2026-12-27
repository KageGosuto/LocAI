import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import * as t from "../dist-test/testing.mjs";
import { tinyGguf } from "./mock-llm.mjs";

test("CSV keeps quotes, commas and line breaks inside fields", () => {
  assert.deepEqual(t.parseCsv('q,a\r\n"one, ""two""","line\nbreak"\r\nx,\r\n'), [{ q: 'one, "two"', a: "line\nbreak" }, { q: "x", a: "" }]);
});
test("common dataset shapes are recognised", () => {
  assert.deepEqual(t.detect([{ conversations: [{ from: "human", value: "hi" }] }]), { kind: "chat", messages: "conversations" });
  assert.equal(t.detect([{ Instruction: "a", Output: "b" }]).assistant, "Output");
  assert.equal(t.detect([{ foo: 1 }]), null);
});
test("rows become messages, and unusable rows are dropped", () => {
  const chat = { kind: "chat", messages: "m" };
  assert.deepEqual(t.convert({ m: [{ from: "human", value: "q" }, { from: "gpt", value: "a" }] }, chat).messages.map((x) => x.role), ["user", "assistant"]);
  assert.equal(t.convert({ m: [{ from: "human", value: "q" }] }, chat), null);
  assert.equal(t.convert({ q: "x", a: "" }, { kind: "columns", user: "q", assistant: "a" }), null);
});
test("quantization names are read from file names", () => {
  for (const [f, q] of [["Qwen3-8B-UD-Q4_K_XL.gguf", "UD-Q4_K_XL"], ["m-Q8_0.gguf", "Q8_0"], ["a.IQ2_XXS.gguf", "IQ2_XXS"], ["a-BF16.gguf", "BF16"], ["a-Q4_K_M-00001-of-00003.gguf", "Q4_K_M"], ["gpt-oss-20b-uncensored-bf16-q4_k_m.gguf", "Q4_K_M"], ["plain.gguf", undefined]]) assert.equal(t.quantFromName(f), q, f);
});
test("files that only go with another model are told apart", () => {
  for (const f of ["DeepSeek-V4.1-Flash-1214-DSpark.gguf", "lora/DeepSeek-V4.1-Flash-1214-Uncensored-LoRA.gguf", "mmproj-x-BF16.gguf", "LFM2.5-2.6B-DSpark-Q8_0.gguf", "mtp-Qwen4.gguf", "dflash2-x.gguf", "x-LiLiCorr.gguf", "x-draft-F16.gguf", "adapters/x.gguf"]) assert.ok(t.isHelper(f), f);
  for (const f of ["DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ1_M.gguf", "Q2_K-Fast/DeepSeek-V4.1-Q2_K-Fast.gguf", "GLM-5-MTP-Q4_K_M.gguf", "Explorar-7B-Q4_K_M.gguf", "Story-LoRA-merged-Q4_K_M.gguf", "Sparkle-Q8_0.gguf"]) assert.ok(!t.isHelper(f), f);
});
test("a file that can't chat by itself says so, whatever its name", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "locai-helper-"));
  try {
    const kind = (...a) => { const f = path.join(root, "m.gguf"); fs.writeFileSync(f, tinyGguf("", 4096, ...a)); return t.readGguf(f).helper; };
    assert.deepEqual([kind(), kind("dflash"), kind("deepseek41", "adapter")], [undefined, "draft", "adapter"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test("a failed load shows the reason, not the last line", () => {
  const end = ["0.05.1 E llama_model_load_from_file_impl: failed to load model", "0.05.2 E srv server_run_i: exiting due to model loading error"];
  assert.match(t.explain(["llama_model_load: error loading model: missing tensor 'token_embd.weight'", ...end], 1), /isn't a complete model.*token_embd/);
  assert.match(t.explain(["llama_model_load: error loading model: tensor data is out of bounds", ...end], 1), /code 1\)\. tensor data is out of bounds$/);
  assert.match(t.explain(["E gguf_init: failed to read magic", ...end], 1), /read magic/);
  assert.match(t.explain(end, 1), /exiting due to/);
});
const names = ["cudart-llama-bin-win-cuda-12.4-x64.zip", "cudart-llama-bin-win-cuda-13.5-x64.zip", "llama-b1-bin-win-cuda-12.4-x64.zip", "llama-b1-bin-win-cuda-13.5-x64.zip", "llama-b1-bin-win-cpu-x64.zip", "llama-b1-bin-win-cpu-arm64.zip", "llama-b1-bin-win-vulkan-x64.zip", "llama-b1-bin-ubuntu-x64.tar.gz", "llama-b1-bin-ubuntu-vulkan-x64.tar.gz"].map((name) => ({ name }));
const hw = (o) => ({ platform: "win32", arch: "x64", cuda: 0, gpus: [], ram: 32e9, ...o });
test("the engine build matches the computer", () => {
  const pick = (h, w = "auto") => t.pickAssets(names, hw(h), w)?.assets.map((a) => a.name);
  const nv = [{ vendor: "nvidia" }];
  assert.deepEqual(pick({ gpus: nv, cuda: 13.6 }), [names[3].name, names[1].name]);
  assert.deepEqual(pick({ gpus: nv, cuda: 12.8 }), [names[2].name, names[0].name]);
  assert.deepEqual(pick({ gpus: nv, cuda: 11.8 }), [names[6].name]);
  assert.deepEqual(pick({ gpus: [{ vendor: "amd" }] }), [names[6].name]);
  assert.deepEqual(pick({}), [names[4].name]);
  assert.deepEqual(pick({ platform: "linux" }), [names[7].name]);
  assert.equal(t.pickAssets([], hw({}), "auto"), null);
});
test("broken tool arguments are repaired", () => {
  for (const s of ['{"a":1}', '{"a":1,}', '```json\n{"a":1}\n```', '"{\\"a\\":1}"', '{"a":1', 'call: {"a":1} done']) assert.deepEqual(t.parseArgs(s), { a: 1 }, s);
  assert.throws(() => t.parseArgs("nonsense"));
  assert.equal(t.realBreaks("import math\\n\\nprint('a\\nb')\\nif 1:\\n\\tprint(\"x\")"), "import math\n\nprint('a\\nb')\nif 1:\n\tprint(\"x\")");
  assert.equal(t.realBreaks("print('a\\nb')"), "print('a\\nb')");
  assert.equal(t.showLast("x = 2\ny = x * 3"), "x = 2\ny = x * 3\nprint(y)\n");
  assert.equal(t.showLast("x = 2\nx * 3  # six"), "x = 2\n_last = (x * 3)\nif _last is not None: print(_last)\n");
  for (const s of ["print(1)\nx = 2", "for i in range(3):\n  x = i", "import os", "f(\n1)", "x.y = 3", "a, b = 1, 2", "s = \"\"\"\nx = 1", "# done", "plt.plot(a)"]) assert.equal(t.showLast(s), s, s);
  assert.equal(t.realBreaks("print('a\\nb')\nprint(1)"), "print('a\\nb')\nprint(1)");
});
test("private addresses are blocked", () => {
  for (const ip of ["127.0.0.1", "10.1.1.1", "172.20.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1"]) assert.ok(t.isPrivate(ip), ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.ok(!t.isPrivate(ip), ip);
});
test("tool calls survive the round trip to the model", () => {
  const w = t.toWire([{ role: "user", parts: [{ type: "text", text: "q" }] }, { role: "assistant", parts: [{ type: "text", text: "let me see" }, { type: "tool", id: "1", name: "n", args: "{}", result: "r" }, { type: "text", text: "done" }] }], false);
  assert.deepEqual(w.map((m) => m.role), ["user", "assistant", "tool", "assistant"]);
  assert.equal(w[1].tool_calls[0].id, w[2].tool_call_id);
});
test("recipes are checked before they run", () => {
  const r = (steps) => ({ model: "m", steps, keep: [] });
  t.checkRecipe(r([{ name: "a", kind: "write", prompt: "{{text}}" }, { name: "b", kind: "join", prompt: "{{a}}" }]), ["text"]);
  assert.throws(() => t.checkRecipe(r([{ name: "a", kind: "write", prompt: "{{b}}" }]), ["text"]), /b/);
  assert.equal(t.fill("{{ a }} and {{b}}", { a: 1, b: { c: 2 } }), '1 and {"c":2}');
});
test("text is split without losing any of it", () => {
  const words = Array.from({ length: 2000 }, (_, i) => `w${i}`);
  const got = new Set(t.split(words.join(" ")).join(" ").split(" "));
  assert.ok(words.filter((w) => !got.has(w)).length === 0);
});
test("training settings are validated and survive YAML", () => {
  const c = t.checkConfig({ model: "x", epochs: 2 });
  assert.deepEqual(t.fromYaml(t.toYaml(c)), c);
  assert.throws(() => t.checkConfig({ rank: 0 }), /Rank/);
  assert.throws(() => t.checkConfig({ evalSteps: 5 }), /Testing/);
  assert.throws(() => t.fromYaml("rank: many"));
});
test("memory fit", () => {
  const card = { gpus: [{ vendor: "nvidia", total: 12e9 }] };
  assert.equal(t.fit(5e9, hw(card)), "gpu"); assert.equal(t.fit(20e9, hw(card)), "split"); assert.equal(t.fit(90e9, hw(card)), "too-big"); assert.equal(t.fit(5e9, hw({})), "cpu");
});
test("search results and pages become plain text", () => {
  const [h] = t.parseDuck('<h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">A &amp; <b>B</b></a></h2><a class="result__snippet" href="x">Some <b>text</b></a>');
  assert.deepEqual(h, { title: "A & B", url: "https://example.com/a", text: "Some text" });
  assert.equal(t.htmlToText("<script>x</script><h1>T</h1><p>a&nbsp;b</p>"), "## T\na b");
});
test("schedules find the next time on this computer's clock", () => {
  const { nextTime, checkSchedule } = t;
  const at = (...a) => new Date(...a).getTime();
  const s = checkSchedule({ kind: "days", days: [5, 1, 1], time: "09:00" });
  assert.deepEqual(s.days, [1, 5]);
  assert.equal(nextTime(s, at(2026, 11, 21, 8, 59)), at(2026, 11, 21, 9)); // A Monday.
  assert.equal(nextTime(s, at(2026, 11, 21, 9, 0)), at(2026, 11, 25, 9));
  assert.equal(nextTime({ kind: "days", days: [1], time: "09:00" }, at(2026, 11, 21, 9, 0)), at(2026, 11, 28, 9));
  assert.equal(nextTime({ kind: "hand" }, 5), null);
  for (const bad of [{}, { kind: "days", days: [], time: "09:00" }, { kind: "days", days: [7], time: "09:00" }, { kind: "days", days: [1], time: "25:00" }]) assert.throws(() => checkSchedule(bad));
});
test("old tool results shrink when an agent runs out of room", () => {
  const long = "x".repeat(5000), m = { role: "assistant", parts: [1, 2, 3, 4].map((id) => ({ type: "tool", id: `${id}`, name: "a", args: "{}", result: long })) };
  const sizes = (n) => t.toWire([m], false, n).filter((x) => x.role === "tool").map((x) => x.content.length > 4000 ? "all" : x.content.length > 1000 ? "part" : "little");
  assert.deepEqual([sizes(0), sizes(1), sizes(2)], [["all", "all", "all", "all"], ["little", "little", "all", "all"], ["little", "little", "part", "part"]]);
});
test("the engine is found without GitHub's API too", async () => {
  const http = await import("node:http");
  const s = http.createServer((q, r) => { if (q.url === "/api") { r.statusCode = 403; return r.end(); } r.end(q.url === "/releases" ? '<a href="/o/r/releases/tag/b9"></a>' : '<a href="/o/r/releases/download/b9/llama-b9-bin-win-cpu-x64.zip"></a>'); }).listen(0);
  const site = `http://127.0.0.1:${s.address().port}`, [r] = await t.engineReleases(`${site}/api`, site);
  s.close();
  assert.deepEqual([r.tag_name, r.assets[0].browser_download_url], ["b9", `${site}/releases/download/b9/llama-b9-bin-win-cpu-x64.zip`]);
});

const specs = [["read_file", ["path"]], ["write_file", ["path", "content"]], ["ping", []]].map(([name, r]) => ({ function: { name, description: name, parameters: { properties: Object.fromEntries(r.map((k) => [k, { type: "string" }])), required: r } } }));
/** Feeds text in small pieces, the way a model writes it. */
const readCalls = (text, size) => { let said = ""; const r = new t.CallReader(specs, (s) => { said += s; }); for (let i = 0; i < text.length; i += size) r.push(text.slice(i, i + size)); r.end(); return { said, calls: r.calls.map((c) => [c.name, t.parseArgs(c.args)]) }; };
test("calls written as text are found", () => {
  const want = [["read_file", { path: "a.txt" }]], arg = '{"path": "a.txt"}';
  for (const s of [
    `\`\`\`tool\n{"name": "read_file", "arguments": ${arg}}\n\`\`\``, `\`\`\`json\n{"tool": "read_file", "parameters": ${arg}}\n\`\`\``, `{"name": "read_file", "arguments": ${arg}}`,
    `<tool_call>\n{"name": "read_file", "arguments": ${arg}}\n</tool_call>`, `[TOOL_CALLS][{"name": "read_file", "arguments": ${arg}}]`, '```tool_code\nread_file(path="a.txt")\n```', '```tool_code\nprint(read_file("a.txt"))\n```',
    `\`\`\`tool\n{"name": "read_file", "arguments": ${arg}}\`\`\``, `\`\`\`tool\n{"name": "read_file", "arguments": ${arg}}`, `{"type": "function", "function": {"name": "read_file", "arguments": ${JSON.stringify(arg)}}}`,
    `\`\`\`tool\n{"name": "read_file", "path": "a.txt"}\n\`\`\``,
  ]) for (const n of [1, 7, 1000]) { const r = readCalls(`Let me look.\n\n${s}`, n); assert.deepEqual(r.calls, want, `${s} by ${n}`); assert.equal(r.said.trim(), "Let me look."); }
  assert.deepEqual(readCalls('```tool\n{"name":"write_file","arguments":{"path":"a.md","content":"one\ntwo {"}}\n```', 3).calls, [["write_file", { path: "a.md", content: "one\ntwo {" }]]);
});
test("ordinary answers pass through unchanged", () => {
  for (const s of ["Plain text.\nAnd more.", 'Here:\n```json\n{"name": "Ann", "age": 3}\n```\nDone.', "```python\nprint('hi')\n```\nok", "```css\na {\n}\n{ x }\n```\nend", '{"a": 1}\nrest', "```js\n{\n```\n", "Use {braces} here\n{ like this }\n", "``"])
    for (const n of [1, 5, 1000]) { const r = readCalls(s, n); assert.equal(r.said, s, `by ${n}`); assert.deepEqual(r.calls, []); }
});
test("a conversation with calls becomes messages that take turns", () => {
  const m = t.asText([{ role: "system", content: "Be brief." }, { role: "user", content: "hi" }, { role: "assistant", content: "", tool_calls: [{ id: "1", function: { name: "ping", arguments: "{}" } }] }, { role: "tool", tool_call_id: "1", content: "pong" }], specs);
  assert.deepEqual(m.map((x) => x.role), ["system", "user", "assistant", "user"]);
  assert.match(m[0].content, /Be brief[\s\S]*read_file/); assert.match(m[3].content, /Result of ping:\npong/);
});

test("a tool is found when the model leaves out part of its name", () => {
  const all = ["read_file", "Pinger__ping", "Other__list", "More__list"];
  assert.deepEqual(["ping", "functions.read_file", "Read-File", "list", "", "nothing"].map((n) => t.pickTool(n, all)), ["Pinger__ping", "read_file", "read_file", undefined, undefined, undefined]);
  assert.deepEqual(t.parseArgs('{"code":"print(7919 * 123457)}")'), { code: "print(7919 * 123457)" });
});

test("other common names for a tool and its arguments are understood", () => {
  const tools = ["write_file", "move_file", "run_code", "Files__write_file"], spec = (name, required) => ({ function: { name, description: "", parameters: { properties: Object.fromEntries(required.map((k) => [k, { type: "string" }])), required } } });
  assert.deepEqual(["create_file", "rename-file", "python", "delete", "constructor"].map((n) => t.pickTool(n, tools)), ["write_file", "move_file", "run_code", undefined, undefined]);
  assert.deepEqual(t.mendArgs({ file_name: "a.txt", text: "hi" }, spec("write_file", ["path", "content"]).function.parameters), { path: "a.txt", content: "hi" });
  assert.deepEqual(t.mendArgs({ path: "a", from: "b" }, { properties: { from: {}, path: {} }, required: ["from", "path"] }), { path: "a", from: "b" });
  const read = (text) => { let out = ""; const r = new t.CallReader([spec("write_file", ["path", "content"]), spec("web_search", ["query"])], (x) => { out += x; }); r.push(text); r.end(); return [r.calls.map((c) => [c.name, JSON.parse(c.args)]), out]; };
  assert.deepEqual(read('{"name": "create_file", "arguments": {"path": "hello.txt", "content": "good morning"}}'), [[["write_file", { path: "hello.txt", content: "good morning" }]], ""]);
  assert.deepEqual(read('{"name": "google", "founded": 1998}')[0], []);
});

test("study cards are read from the ways in which models write them", () => {
  const want = [{ front: "Peru", back: "Lima" }, { front: "Chile", back: "Santiago" }];
  for (const v of ["Peru | Lima\nChile | Santiago", "| Front | Back |\n|---|---|\n| Peru | Lima |\n| Chile | Santiago |", "Q: Peru\nA: Lima\n\nQ: Chile\nA: Santiago", "**Q1:** Peru\n**A1:** Lima\n\n**Q2:** Chile\n**A2:** Santiago", "question,answer\nPeru,Lima\nChile,Santiago", "Peru\tLima\nChile\tSantiago", '[{"front":"Peru","back":"Lima"},{"front":"Chile","back":"Santiago"}]', [{ question: "Peru", answer: "Lima" }, ["Chile", "Santiago"]], ["Peru | Lima", "Chile | Santiago"], { Peru: "Lima", Chile: "Santiago" }]) assert.deepEqual(t.readCards(v), want, JSON.stringify(v));
  assert.deepEqual(t.readCards("Just a sentence."), []);
});
test("each computer gets a program made for it", () => {
  const names = ["sd-bin-win-cpu-x64.zip", "sd-bin-win-vulkan-x64.zip", "sd-bin-win-cuda12-x64.zip", "cudart-sd-bin-win-cu12-x64.zip", "audio-bin-windows-x64-cpu.zip", "audio-bin-windows-x64-cpu-portable.zip", "audio-bin-windows-x64-vulkan-portable.zip", "audio-lib-windows-x64-cpu-portable.zip"].map((name) => ({ name }));
  const hw = (gpus) => ({ platform: "win32", arch: "x64", cpu: "", gpus, ram: 32 * 2 ** 30 }), amd = { vendor: "amd", total: 16 * 2 ** 30, name: "A" }, none = hw([]);
  const pick = (p, h, want = "") => t.pickAssets(names, h, "", t.programBuilds(p, h, want))?.assets.map((a) => a.name);
  assert.deepEqual(pick("pictures", none), ["sd-bin-win-cpu-x64.zip"]); assert.deepEqual(pick("pictures", hw([amd])), ["sd-bin-win-vulkan-x64.zip"]);
  assert.deepEqual(pick("audio", none), ["audio-bin-windows-x64-cpu-portable.zip"], "never the plain build, which stops on many processors"); assert.deepEqual(pick("audio", hw([amd]), "cpu"), ["audio-bin-windows-x64-cpu-portable.zip"]);
  const wan = t.makers.find((m) => m.id === "fastwan-5b");
  assert.equal(t.suits(wan, hw([amd])).level, "good"); assert.equal(t.suits(wan, none).level, "poor"); assert.equal(t.suits(wan, { ...none, ram: 8 * 2 ** 30 }).level, "poor");
  // On a card with 8 GB: green, yellow and red all happen, and each says why.
  const eight = hw([{ vendor: "nvidia", total: 8 * 2 ** 30, name: "N" }]), on = (id) => t.suits(t.makers.find((m) => m.id === id), eight);
  assert.deepEqual(["flux2-klein", "kokoro", "flux1-dev", "flux2-dev", "ltx-25"].map((id) => on(id).level), ["good", "good", "fair", "poor", "poor"]);
  for (const m of t.makers) for (const h of [eight, none]) { const s = t.suits(m, h); assert.ok(s.word && s.text.endsWith(".") && !/NaN|undefined|Infinity/.test(s.text), m.id); }
});
test("picture sizes, progress and failures are read correctly", () => {
  assert.deepEqual(t.frame("image", "square", "normal"), { width: 1024, height: 1024 });
  const v = t.frame("video", "wide", "normal"); assert.ok(v.width > v.height && v.width % 32 === 0 && v.height % 32 === 0);
  assert.deepEqual(t.progress("  |===>   | 3/8 -  24.89s/it - ETA 02:06"), { at: 3, of: 8 }); assert.equal(t.progress("  |=> | 111/386 -   2.58GB/s"), null);
  assert.throws(() => t.pictureInfo(Buffer.from("GIF89a and more bytes to look at")), /PNG or JPEG/);
  assert.match(t.whyFailed("vk::Device::allocateMemory: ErrorOutOfDeviceMemory", t.makers[0]), /Choose less detail/);
});
test("every model says its license in plain words, and no two parts share a file name", () => {
  const names = new Map(), ids = new Set();
  for (const m of [...t.makers, ...t.others]) {
    const l = t.licenses[m.license]; assert.ok(l && l.title && l.means.endsWith("."), m.id); assert.ok(!ids.has(m.id), m.id); ids.add(m.id);
    if (!m.files) { assert.ok(t.blocks[m.block] && (!m.page || m.page.startsWith("https://huggingface.co/")), m.id); continue; }
    assert.ok(m.files.every((f) => f.size > 0) && m.page.startsWith("https://huggingface.co/"), m.id);
    for (const f of m.files) { const as = f.as || f.path.split("/").at(-1), from = `${f.repo}/${f.path}`; assert.equal(names.get(as) || from, from, `${m.id}: ${as}`); names.set(as, from); }
    if (["music", "sound"].includes(m.kind)) assert.ok(m.longest, m.id);
    // Every mark in the command line gets a value.
    if (m.kind !== "listen") { const x = { width: 512, height: 512, seed: 1, seconds: 3, speed: 1, style: "calm", voice: m.voices?.[0].id, language: m.tongues?.[0][0] }, a = t.commandFor(m, "hi", x, { variant: "cpu" }, "out"); assert.ok(a.every((w) => typeof w === "string" && !/[{}]|undefined/.test(w)), `${m.id}: ${a.join(" ")}`); }
  }
  for (const by of ["OpenAI", "Google", "SpaceXSI"]) for (const kind of ["image", "speech", "listen"]) assert.ok([...t.makers, ...t.others].some((m) => m.by === by && m.kind === kind), `${by} ${kind}`);
});
test("charts accept the numbers in the shapes that models write", () => {
  for (const [said, n] of [["1,200", 1200], ["$3.5k", 3500], ["45%", 45], ["-4", -4], ["(12)", -12], ["1.234,5", 1234.5], ["2 300 km", 2300], ["1,5", 1.5], ["n/a", null], ["", null], ["-$20", -20], ["1e3", 1000]]) assert.equal(t.toNumber(said), n, said);
  const c = t.readChart({ type: "Column", title: "Sales", data: "Month,Shop,Web\nJan,1200,\nFeb,900,40", unit: "$" });
  assert.deepEqual([c.type, c.labels, c.series], ["bar", ["Jan", "Feb"], [{ name: "Shop", values: [1200, 900] }, { name: "Web", values: [null, 40] }]]);
  for (const data of ["Jan,3\nFeb,4", { Jan: 3, Feb: 4 }, { labels: ["Jan", "Feb"], datasets: [{ label: "Sales", data: [3, 4] }] }, [{ month: "Jan", Sales: 3 }, { month: "Feb", Sales: 4 }], { Month: ["Jan", "Feb"], Sales: [3, 4] }, '{"Month":["Jan","Feb"],"Sales":[3,4]}', '[["m","Sales"],["Jan",3],["Feb",4]]']) { const r = t.readChart({ type: "line", title: "Sales", data }); assert.deepEqual([r.labels, r.series], [["Jan", "Feb"], [{ name: "Sales", values: [3, 4] }]], JSON.stringify(data)); }
  const pie = t.readChart({ type: "donut", title: "P", data: `k,v\n${Array.from({ length: 10 }, (_, i) => `p${i},${i + 1}`).join("\n")}` });
  assert.equal(pie.type, "pie"); assert.deepEqual([pie.labels.length, pie.labels.at(-1), pie.series[0].values.at(-1)], [7, "Other", 10]);
  assert.throws(() => t.readChart({ type: "radar", data: "a,1" }), /Use one of/); assert.throws(() => t.readChart({ type: "bar", data: "a,b\nc,d" }), /No numbers/); assert.throws(() => t.readChart({ type: "scatter", data: "a,b\nx,1" }), /must hold numbers/);
});
test("long work keeps the task, the latest message and whole steps when old ones are left out", () => {
  const step = (n) => [{ role: "assistant", content: "", tool_calls: [{ id: `c${n}` }] }, { role: "tool", tool_call_id: `c${n}`, content: `r${n}` }];
  const list = [{ role: "user", content: "task" }, ...step(1), ...step(2), { role: "user", content: "go on" }, ...step(3), ...step(4), ...step(5)];
  const short = t.leaveOut(list, 3);
  assert.deepEqual(short.map((m) => m.tool_calls?.[0].id || m.content), ["task", short[1].content, "go on", "c4", "r4", "c5", "r5"]); assert.match(short[1].content, /left out/);
  assert.deepEqual(t.leaveOut(list.slice(0, 3), 4), list.slice(0, 3));
});
test("a list is read from any kind of answer", () => {
  for (const x of ['{"queries":["a b","c"]}', '```json\n{"queries": ["a b", "c"]}\n```', '1. "a b"\n2. **c**', "Sure:\n- a b\n- c"]) assert.deepEqual(t.readList(x, "queries"), ["a b", "c"], x);
  assert.deepEqual(t.readList("I can't", "queries"), []);
});

test("thinking is kept apart from the answer", () => {
  const read = (text, size) => { let thinking = "", said = ""; const r = new t.ThinkReader((s) => { thinking += s; }, (s) => { said += s; }); for (let i = 0; i < text.length; i += size) r.push(text.slice(i, i + size)); r.end(); return [thinking, said]; };
  for (const size of [1, 3, 7, 1000]) {
    assert.deepEqual(read("<think>\nHm, a < b.</think>\n\nHello.", size), ["Hm, a < b.", "Hello."]);
    assert.deepEqual(read("<think>\n\n</think>\n\nHello.", size), ["", "Hello."]);
    assert.deepEqual(read("[THINK]Hm[/THINK]Hello.", size), ["Hm", "Hello."]);
    assert.deepEqual(read("<|channel|>analysis<|message|>Hm.<|end|><|start|>assistant<|channel|>final<|message|>Hello.", size), ["Hm.", "Hello."]);
    assert.deepEqual(read("<think>Never done", size), ["Never done", ""]);
    // Only the start counts, and nothing is lost when there is no thinking.
    for (const x of ["  Hello.", "Write <think> and </think> around it.", "<b>Bold</b>", "<thi", "", "[T"]) assert.deepEqual(read(x, size), ["", x]);
  }
  assert.deepEqual(t.splitThinking("Hm.\nSo greet.\n</think>\n\nHello.", true), { thinking: "Hm.\nSo greet.", text: "Hello." });
  assert.deepEqual(t.splitThinking("what can i ask<|im_end|>\n```\"\n\nThat should suffice.<|end|><|start|>assistant<|channel|>final<|message|>Hello!"), { thinking: "what can i ask<|im_end|>\n```\"\n\nThat should suffice.", text: "Hello!" });
  const literal = "Use this closing tag on its own line:\n</think>\nNext step.";
  for (const x of [literal, "Use the closing tag </think>\n\nNext step.", "Example:\n</think>\n\nNow close.", "~~~xml\n</think>\n\n~~~"]) {
    for (const implicit of [true, false]) assert.deepEqual(t.splitThinking(x, implicit), { thinking: "", text: x });
  }
  assert.deepEqual(t.splitThinking("</think>\nNext step."), { thinking: "", text: "</think>\nNext step." });
  const unknown = "One.\n</think>\n\nTwo.";
  assert.deepEqual(t.splitThinking(unknown), { thinking: "", text: unknown });
  for (const x of ["Put it between `<think>` and\n</think>\nas shown.", "Like this:\n```\nHm\n</think>\n```\nDone.", "The mark `</think>` ends it.", "Just text."]) assert.deepEqual(t.splitThinking(x), { thinking: "", text: x });
});
test("a gpt-oss file without a chat format is found", () => {
  assert.ok(t.lacksFormat({ arch: "gpt-oss", template: false }));
  assert.ok(!t.lacksFormat({ arch: "gpt-oss", template: true }) && !t.lacksFormat({ arch: "llama", template: false }) && !t.lacksFormat(undefined));
});
