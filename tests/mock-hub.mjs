// A stand-in for Hugging Face: serves the files in a folder with range support and checksums.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
export function mockHub(root, port = 0) {
  const s = http.createServer((q, r) => {
    const u = new URL(q.url, "http://x");
    const json = (v) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(v)); };
    if (u.pathname === "/api/models") return json(fs.readdirSync(root).flatMap((o) => fs.readdirSync(path.join(root, o)).map((n) => ({ id: `${o}/${n}`, downloads: 1200, likes: 34, lastModified: "2026-12-01T00:00:00Z", pipeline_tag: "text-generation", gated: false, tags: ["license:apache-2.0"] }))));
    let m = u.pathname.match(/^\/api\/models\/([^/]+\/[^/]+)\/tree\/main$/);
    if (m) {
      const d = path.join(root, m[1]);
      if (!fs.existsSync(d)) { r.statusCode = 404; return r.end(); }
      return json(fs.readdirSync(d, { recursive: true }).map((f) => f.replaceAll("\\", "/")).filter((f) => fs.statSync(path.join(d, f)).isFile()).map((f) => { const b = fs.readFileSync(path.join(d, f)); return { type: "file", path: f, size: b.length, lfs: { oid: createHash("sha256").update(b).digest("hex"), size: b.length } }; }));
    }
    m = u.pathname.match(/^\/([^/]+\/[^/]+)\/resolve\/main\/(.+)$/);
    if (m) {
      const b = fs.readFileSync(path.join(root, m[1], m[2]));
      const at = Number(q.headers.range?.match(/bytes=(\d+)-/)?.[1] || 0);
      r.writeHead(at ? 206 : 200, { "content-length": b.length - at });
      return r.end(b.subarray(at));
    }
    r.statusCode = 404; r.end();
  });
  return new Promise((ok) => s.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() })));
}
if (process.argv[2]) console.log((await mockHub(process.argv[2], Number(process.argv[3]))).url);
