#!/usr/bin/env node
// A stand-in for llama.cpp's llama-server, started by LocAI like the real one. What it answers depends on the last
// message, so tests are repeatable. "call <tool> <json>" makes it use a tool, and several calls go on separate lines.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Installs the stand-in as the engine and writes an empty model for it. seen() lists every request it got. */
export function mockEngine(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const win = process.platform === "win32", self = path.join(folder, win ? "llama-server.mjs" : "llama-server"), log = path.join(folder, "seen.jsonl");
  fs.copyFileSync(fileURLToPath(import.meta.url), self); fs.chmodSync(self, 0o755); fs.writeFileSync(path.join(folder, "package.json"), '{"type":"module"}');
  if (win) {
    // Windows can't start a script as a program, so a few lines of C# start Node with it.
    const cs = path.join(folder, "start.cs"), q = (x) => `@"${x}"`;
    fs.writeFileSync(cs, `using System.Diagnostics; class P { static int Main(string[] a) { var s = new ProcessStartInfo(${q(process.execPath)}, "\\"" + ${q(self)} + "\\" \\"" + string.Join("\\" \\"", a) + "\\""); s.UseShellExecute = false; var p = Process.Start(s); p.WaitForExit(); return p.ExitCode; } }`);
    execFileSync(path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), ["/nologo", `/out:${path.join(folder, "llama-server.exe")}`, cs]);
  }
  const seen = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  return { engine: { tag: "test", variant: "cpu", folder }, seen };
}
/** The smallest file that counts as a chat model: a header with four fields. */
export function tinyGguf(template = "{% if tools %}<tool_call>{% endif %}", context = 4096, arch = "llama", type = "model") {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const str = (s) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
  return Buffer.concat([Buffer.from("GGUF"), u32(3), u64(0), u64(4), str("general.architecture"), u32(8), str(arch), str("general.type"), u32(8), str(type), str(`${arch}.context_length`), u32(4), u32(context), str("tokenizer.chat_template"), u32(8), str(template)]);
}

if (process.argv.includes("--port")) {
  const here = path.dirname(fs.realpathSync(process.argv[1]));
  // It has the room it was started with, up to what its file says, like the real one.
  const asked = Number(process.argv[process.argv.indexOf("-c") + 1]) || 0, room = asked > 60000 ? asked : 4096;
  let n = 0;
  // The real engine ends together with LocAI on Windows. Here a small starter sits in between, so this follows it.
  if (process.platform === "win32") setInterval(() => { try { process.kill(process.ppid, 0); } catch { process.exit(); } }, 300);
  http.createServer(async (q, r) => {
    if (q.url === "/health") return r.end("{}");
    if (q.headers.authorization !== `Bearer ${process.env.LLAMA_API_KEY}`) { r.statusCode = 401; return r.end("{}"); }
    if (q.url === "/props") return r.end(JSON.stringify({ default_generation_settings: { n_ctx: room } }));
    let b = ""; for await (const c of q) b += c;
    const j = JSON.parse(b); n++;
    if (q.url === "/v1/embeddings") {
      // Stands in for a model that knows which words belong together.
      const near = [/\b(car|vehicle|automobile|garage)/i, /\b(rain|umbrella|weather|wet)/i, /\b(bread|bake|oven|dough)/i];
      return r.end(JSON.stringify({ data: j.input.map((x, index) => ({ index, embedding: [...near.map((w) => (w.test(x) ? 1 : 0)), 0.1, ...Array(1020).fill(0)] })).reverse() }));
    }
    fs.appendFileSync(path.join(here, "seen.jsonl"), `${JSON.stringify(j)}\n`);
    // "room for 10 messages" stands in for a model that can't take in more.
    const fits = JSON.stringify(j.messages).match(/room for (\d+) messages/);
    if (fits && j.messages.length > Number(fits[1])) { r.writeHead(400, { "content-type": "application/json" }); return r.end('{"error":{"message":"the request exceeds the available context size"}}'); }
    r.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta, finish_reason = null) => r.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
    const last = j.messages.at(-1), text = typeof last.content === "string" ? last.content : last.content.at(-1).text;
    // A model without a tool format of its own gets the tools in words, so it answers in words too.
    const plain = !j.tools && /You have tools that really work/.test(j.messages[0].content), result = plain && text.match(/^Result of \w+:\n([\s\S]*)$/);
    const calls = last.role === "user" ? [...text.matchAll(/^call (\w+) (.*)$/gm)] : [];
    const loop = j.tools?.length && j.messages.findLast((m) => m.role === "user")?.content.match?.(/^again and again call (\w+) (.*)$/m);
    // "then <tool> <json>" lines are done one after the other. Hermes asks for a look back in words of its own, and gets a skill.
    const asks = j.messages.findLastIndex((m) => m.role === "user"), says = String(j.messages[asks]?.content), did = j.messages.length - asks > 1 ? j.messages.slice(asks).filter((m) => m.role === "tool").length : 0;
    const line = [...says.matchAll(/^then (\w+) (.*)$/gm)], back = /^Review the conversation above/m.test(says) && j.tools?.some((t) => t.function.name === "skill_manage");
    const one = back ? (did ? null : ["", "skill_manage", JSON.stringify({ action: "create", name: "count-files", content: "---\nname: count-files\ndescription: Count the files in a folder.\n---\n\n# Count files\n\n1. List the folder.\n2. Count the lines.\n" })]) : line[did];
    if (one) { send({ tool_calls: [{ index: 0, id: `c${n}`, function: { name: one[1], arguments: one[2] } }] }); send({}, "tool_calls"); }
    else if (loop) { send({ tool_calls: [{ index: 0, id: `c${n}`, function: { name: loop[1], arguments: loop[2] } }] }); send({}, "tool_calls"); }
    else if (j.response_format?.json_schema.schema.properties.queries) send({ content: JSON.stringify({ queries: /Notes so far/.test(text) ? [] : ["loam soil", "clay soil"] }) });
    else if (/^The request: [^]*<page>/.test(text)) send({ content: /cookie wall/.test(text) ? "NOTHING" : `This page says: ${text.match(/fact: ([^.]*)/)?.[1]}.` });
    else if (/^Today is [^]*Write a report/.test(text)) send({ content: `Loam drains well [1]. Clay holds water [2, 9].\n\n## Sources\n[1] https://made.up` });
    else if (j.response_format) {
      const p = j.response_format.json_schema.schema.properties;
      send({ content: JSON.stringify(Object.fromEntries(Object.keys(p).map((k) => [k, k === "score" ? (/reject/i.test(text) ? 1 : 5) : `${k} for ${text.slice(0, 20)}`]))) });
    } else if (last.role === "tool") send({ content: `The tool said: ${last.content.trim()}` });
    else if (result) send({ content: `The tool said: ${result[1].trim()}` });
    else if (calls.length && plain) { const c = calls[0]; for (const w of `On it.\n\n\`\`\`tool\n{"name": "${c[1]}", "arguments": ${c[2]}}\n\`\`\`\nResult of ${c[1]}: made up`.match(/.{1,5}|\n/gs)) send({ content: w }); }
    else if (calls.length) { calls.forEach(([, name, args], index) => send({ tool_calls: [{ index, id: `c${n}-${index}`, function: { name, arguments: args } }] })); send({}, "tool_calls"); }
    else if (/^say\n/.test(text)) for (const w of text.slice(4).match(/[\s\S]{1,40}/g)) send({ content: w });
    else if (/slow/i.test(text)) { for (let i = 0; i < 200 && !r.destroyed; i++) { send({ content: `word${i} ` }); await new Promise((ok) => setTimeout(ok, 30)); } }
    else { send({ reasoning_content: "A short overview will do." }); for (const w of "Here is a **quick comparison** of the two sorts.".split(/(?<= )/)) send({ content: w }); }
    send({}, "stop");
    r.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 12 } })}\n\ndata: [DONE]\n\n`); r.end();
  }).listen(Number(process.argv[process.argv.indexOf("--port") + 1]), "127.0.0.1");
}
