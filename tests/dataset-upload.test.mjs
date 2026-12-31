import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { jsonLines, linesLimit, rowLimit, startServer } from "../dist-test/testing.mjs";

async function parse(chunks, ...limits) {
  const rows = [];
  for await (const row of jsonLines("test.jsonl", chunks, ...limits)) rows.push(row);
  return rows;
}

test("streaming JSON lines handle byte boundaries, BOM, CRLF, scalars and an unterminated last row", async () => {
  const raw = Buffer.from('\ufeff{"text":"café ☀"}\r\n\n0\nnull\n[]\n{"a":true}');
  const expected = [{ text: "café ☀" }, { text: "0" }, { text: "null" }, { text: "" }, { a: true }];
  for (let n = 0; n <= raw.length; n++) {
    assert.deepEqual(await parse([raw.subarray(0, n), raw.subarray(n)]), expected);
  }
  assert.deepEqual(await parse(Array.from(raw, b => Buffer.from([b]))), expected);
  await assert.rejects(parse([Buffer.from('\n{}\r\nno')]), /Line 3/);
});

test("file and line byte limits are inclusive and also apply across chunks", async () => {
  assert.equal(linesLimit, 10_000_000_000);
  assert.equal(rowLimit, 32_000_000);
  const chunks = [Buffer.from('"é'), Buffer.from('"\n'), Buffer.from('12')];
  assert.deepEqual(await parse(chunks, 7, 4), [{ text: "é" }, { text: "12" }]);
  await assert.rejects(parse(chunks, 6, 4), { status: 413 });
  await assert.rejects(parse(chunks, 7, 3), { status: 413 });
  await assert.rejects(parse([Buffer.from('{}\n12'), Buffer.from('345')], 20, 4), { status: 413 });
});

test("the dataset endpoint publishes only complete imports and removes partial files", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "locai-jsonl-"));
  const server = await startServer({ dataDir: root, port: 0, token: "test-token" });
  t.after(async () => {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  });
  const url = "http://127.0.0.1:" + server.port + "/api/datasets";
  const headers = { cookie: "locai=test-token" };
  const post = (name, body) => fetch(url + "?name=" + name, { method: "POST", headers, body });
  for (const ext of ["jsonl", "NDJSON"]) {
    const r = await post("good." + ext, '{"messages":[{"role":"assistant","content":"ok"}]}\r\n');
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.name, "good");
    assert.equal(d.info.rows, 1);
    assert.equal(d.info.mapping.kind, "chat");
  }
  const before = fs.readdirSync(path.join(root, "datasets")).sort();
  const bad = await post("bad.jsonl", '{"text":"line"}\n'.repeat(6000) + '\nnot JSON');
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Line 6002/);
  assert.equal((await post("empty.ndjson", " \n\r\n")).status, 400);
  const early = await new Promise((resolve, reject) => {
    const req = http.request(url + "?name=large.jsonl", {
      method: "POST", headers: { ...headers, "Content-Length": linesLimit + 1, Connection: "close" }
    }, (r) => { r.resume(); resolve(r.statusCode); });
    req.on("error", reject);
    req.flushHeaders();
  });
  assert.equal(early, 413);
  const interrupted = http.request(url + "?name=cut.jsonl", { method: "POST", headers });
  interrupted.on("error", () => {});
  interrupted.write('{"text":"partial"}\n'.repeat(5000));
  const files = () => fs.readdirSync(path.join(root, "datasets")).sort();
  async function waitFor(check) {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    throw new Error("Unexpected staging file state");
  }
  try { await waitFor(() => files().some(f => f.endsWith(".part"))); }
  finally { interrupted.destroy(); }
  await waitFor(() => files().length === before.length);
  assert.deepEqual(files(), before);
  assert.equal((await (await fetch(url, { headers })).json()).length, 2);
});
