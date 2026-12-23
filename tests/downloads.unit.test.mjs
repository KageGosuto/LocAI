import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fetchFile, patience, startServer } from "../dist-test/testing.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-dl-")));
const body = Buffer.from(Array.from({ length: 100000 }, (_, i) => (i * 7) % 251)), sha256 = createHash("sha256").update(body).digest("hex");
let s;
before(async () => { s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }); Object.assign(patience, { quiet: 300, slow: 200, rate: 100, pause: 10 }); });
after(async () => { await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });

/** Serves the file at 50 KB/s at most on the connections that `crawls` picks, and at once on the others. */
async function crawl(name, crawls, ranges = true) {
  let asked = 0, got = 0;
  const web = http.createServer((q, r) => {
    let at = Number(q.headers.range?.match(/bytes=(\d+)-/)?.[1] || 0);
    r.writeHead(at ? 206 : 200, { "content-length": body.length - at, ...(ranges ? { "accept-ranges": "bytes" } : {}) });
    if (!crawls(++asked)) return r.end(body.subarray(at));
    const t = setInterval(() => { r.write(body.subarray(at, at += 1000)); if (at >= body.length) { clearInterval(t); r.end(); } }, 20);
    r.on("close", () => clearInterval(t));
  });
  await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
  try {
    await fetchFile({ url: `http://127.0.0.1:${web.address().port}/f`, name, size: body.length, sha256 }, root, AbortSignal.timeout(20000), (n) => { got += n; });
    assert.ok(fs.readFileSync(path.join(root, name)).equals(body)); assert.equal(got, body.length);
    return asked;
  } finally { web.closeAllConnections(); web.close(); }
}

/** Serves the file, but each connection goes quiet or breaks after `each` bytes. */
async function run(name, { each, ranges = true, cut = false, whole = Infinity }) {
  const asked = [];
  const web = http.createServer((q, r) => {
    const at = ranges ? Number(q.headers.range?.match(/bytes=(\d+)-/)?.[1] || 0) : 0;
    asked.push(q.headers.range);
    r.writeHead(at ? 206 : 200, { "content-length": body.length - at });
    const n = asked.length >= whole ? body.length : each;
    if (n) r.write(body.subarray(at, at + n), () => { if (at + n >= body.length) r.end(); else if (cut) setTimeout(() => r.destroy(), 30); }); else r.flushHeaders();
  });
  await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
  let got = 0, stalls = 0;
  try {
    await fetchFile({ url: `http://127.0.0.1:${web.address().port}/f`, name, size: body.length, sha256 }, root, AbortSignal.timeout(20000), (n) => { got += n; }, () => { stalls++; });
    assert.ok(fs.readFileSync(path.join(root, name)).equals(body));
    assert.equal(got, body.length, "the progress adds up");
    return { asked, stalls };
  } finally { web.closeAllConnections(); web.close(); }
}

test("a download that goes quiet connects again and continues", async () => {
  const { asked, stalls } = await run("quiet", { each: 40000 });
  assert.deepEqual(asked, [undefined, "bytes=40000-", "bytes=80000-"]); assert.equal(stalls, 2);
});
test("a download whose connection breaks continues too", async () => assert.equal((await run("cut", { each: 40000, cut: true })).asked.length, 3));
test("a server that can't continue a file sends it again from the start", async () => assert.equal((await run("again", { each: 40000, ranges: false, whole: 2 })).asked.length, 2));
test("a download that never gets anywhere stops with a clear message", async () => {
  await assert.rejects(run("dead", { each: 0 }), /keeps stopping\. Check your internet connection/);
});
test("a crawling connection is swapped for a new one", async () => assert.equal(await crawl("crawl", (n) => n < 3), 3));
test("a line that is always slow still finishes", async () => { const n = await crawl("slow", () => true); assert.ok(n > 1 && n < 6, `${n} connections`); });
test("a slow server that can't continue a file is left alone", async () => assert.equal(await crawl("alone", () => true, false), 1));
