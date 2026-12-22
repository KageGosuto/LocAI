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
before(async () => { s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }); Object.assign(patience, { stall: 300, least: 1000, pause: 10 }); });
after(async () => { await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });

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
