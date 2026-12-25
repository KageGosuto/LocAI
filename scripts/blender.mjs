// Gets the official Blender that LocAI ships beside itself, checks it against a fixed fingerprint and unpacks it unchanged.
// Nothing of it is kept in the repository. Usage: node scripts/blender.mjs [win|mac|linux]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const v = JSON.parse(fs.readFileSync("blender/version.json", "utf8")), which = process.argv[2] || (process.platform === "win32" ? "win" : process.platform === "darwin" ? "mac" : "linux"), one = v[which];
if (!one) throw new Error("Choose win, mac or linux.");
const out = path.join("vendor", "blender", which), pack = path.join("vendor", "downloads", one.file), mark = path.join("vendor", "blender", `${which}.txt`);
const sum = async (f) => { const h = createHash("sha256"); await pipeline(fs.createReadStream(f), h); return h.digest("hex"); };
if (fs.existsSync(path.join(out, one.exe)) && fs.existsSync(mark) && fs.readFileSync(mark, "utf8") === one.sha256) { console.log(`Blender ${v.version} is here already.`); process.exit(); }
fs.mkdirSync(path.dirname(pack), { recursive: true }); fs.mkdirSync(path.dirname(out), { recursive: true });
if (!fs.existsSync(pack) || (await sum(pack)) !== one.sha256) for (let turn = 1; ; turn++) try {
  const r = await fetch(`${v.from}/${one.file}`, { signal: AbortSignal.timeout(900000) });
  if (!r.ok) throw new Error(`${v.from}/${one.file} answered with ${r.status}`);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(pack));
  break;
} catch (e) { if (turn === 4) throw e; await new Promise((ok) => setTimeout(ok, turn * 3000)); }
if ((await sum(pack)) !== one.sha256) { fs.rmSync(pack); throw new Error(`${one.file} isn't the file that Blender published.`); }
const fresh = `${out}.new`; for (const d of [fresh, out]) fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(fresh);
if (which === "mac") {
  // Its signature covers every file, so the app is copied whole.
  const disk = `${out}.disk`; fs.mkdirSync(disk, { recursive: true });
  execFileSync("hdiutil", ["attach", pack, "-nobrowse", "-readonly", "-mountpoint", disk], { stdio: "ignore" });
  try { execFileSync("ditto", [path.join(disk, "Blender.app"), path.join(fresh, "blender", "Blender.app")]); } finally { execFileSync("hdiutil", ["detach", disk, "-force"], { stdio: "ignore" }); }
}
// Windows has a tar of its own that also opens zip files.
else if (which === "win" && process.platform !== "win32") execFileSync("unzip", ["-q", pack, "-d", fresh], { stdio: "inherit" });
else execFileSync(process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar", ["-xf", pack, "-C", fresh], { stdio: "inherit" });
const [top] = fs.readdirSync(fresh); fs.renameSync(path.join(fresh, top), out); fs.rmSync(fresh, { recursive: true });
if (!fs.existsSync(path.join(out, one.exe))) throw new Error(`${one.exe} isn't in ${one.file}.`);
fs.writeFileSync(mark, one.sha256);
const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(d, e.name)) : fs.lstatSync(path.join(d, e.name)).size), 0);
console.log(`Blender ${v.version}: ${Math.round(fs.statSync(pack).size / 1e6)} MB packed, ${Math.round(size(out) / 1e6)} MB unpacked`);
