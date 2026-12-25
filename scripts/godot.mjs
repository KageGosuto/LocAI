// Gets the official Godot editor and the parts that LocAI ships with it, and checks each one against a fixed fingerprint.
// Nothing of it is kept in the repository. Usage: node scripts/godot.mjs [win|mac|linux]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { unzipSync } from "fflate";

const v = JSON.parse(fs.readFileSync("godot/version.json", "utf8")), which = process.argv[2] || (process.platform === "win32" ? "win" : process.platform === "darwin" ? "mac" : "linux");
const out = path.join("vendor", "godot", which), ed = v.editor[which];
if (!ed) throw new Error("Choose win, mac or linux.");
fs.mkdirSync(out, { recursive: true });
const hash = (kind, b) => createHash(kind).update(b).digest("hex");
async function get(url, range) {
  for (let turn = 1; ; turn++) try {
    const r = await fetch(url, { headers: range ? { range } : {}, signal: AbortSignal.timeout(300000) });
    if (r.status !== (range ? 206 : 200)) throw new Error(`${url} answered with ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  } catch (e) { if (turn === 4) throw e; await new Promise((ok) => setTimeout(ok, turn * 2000)); }
}
const right = (b, want, kind, name) => { if (hash(kind, b) !== want) throw new Error(`${name} isn't the file that Godot published.`); return b; };
const put = (name, b) => { fs.writeFileSync(path.join(out, name), b); console.log(`${name}, ${(b.length / 1e6).toFixed(1)} MB`); };
/** The version these files belong to, so that a new one replaces them. */
const mark = path.join(out, "version.txt"), fresh = fs.existsSync(mark) && fs.readFileSync(mark, "utf8") === JSON.stringify([v.build, ed.sha512]);

const jobs = [];
if (!fresh || !fs.existsSync(path.join(out, ed.file))) jobs.push(get(`${v.from}/${ed.zip}`).then((b) => {
  if (which === "mac") {
    // Its signature covers every file, so the app is unpacked whole.
    const zip = path.join(out, ed.zip); fs.writeFileSync(zip, right(b, ed.sha512, "sha512", ed.zip)); fs.rmSync(path.join(out, "Godot.app"), { recursive: true, force: true });
    execFileSync("ditto", ["-x", "-k", zip, out]); fs.rmSync(zip); return;
  }
  const inside = unzipSync(right(b, ed.sha512, "sha512", ed.zip), { filter: (f) => f.name === ed.file });
  put(ed.file, inside[ed.file]);
  fs.chmodSync(path.join(out, ed.file), 0o755);
}));
// The archive with export templates is 1.4 GB, so only the parts that are needed are read from it.
for (const name of ["web_nothreads_debug.zip", "web_nothreads_release.zip"]) {
  const t = v.templates.parts[name], file = path.join(out, name);
  if (fs.existsSync(file) && hash("sha256", fs.readFileSync(file)) === t.sha256) continue;
  jobs.push(get(`${v.from}/${v.templates.file}`, `bytes=${t.at}-${t.at + t.packed - 1}`).then((b) => put(name, right(inflateRawSync(b), t.sha256, "sha256", name))));
}
for (const [name, n] of Object.entries(v.notices)) jobs.push(get(n.url).then((b) => put(name, right(b, n.sha256, "sha256", name))));
await Promise.all(jobs);
fs.writeFileSync(mark, JSON.stringify([v.build, ed.sha512]));
