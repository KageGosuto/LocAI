// Builds the Windows installer from release/win-unpacked. Works on Windows, Linux and macOS without Wine.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const find = (d, test) => { for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) { const p = path.join(d, e.name), r = e.isDirectory() ? find(p, test) : test(p) && p; if (r) return r; } return null; };
const cache = process.env.ELECTRON_BUILDER_CACHE || (process.platform === "win32" ? path.join(process.env.LOCALAPPDATA, "electron-builder", "Cache") : process.platform === "darwin" ? path.join(os.homedir(), "Library/Caches/electron-builder") : path.join(os.homedir(), ".cache/electron-builder"));
const tail = { win32: path.join("Bin", "makensis.exe"), darwin: path.join("mac", "makensis"), linux: path.join("linux", "makensis") }[process.platform];
const nsis = process.env.MAKENSIS || find(cache, (p) => p.endsWith(tail));
if (!nsis) throw new Error("NSIS wasn't found. Install it and set MAKENSIS to the path of makensis.");
const home = nsis.slice(0, -tail.length - 1);
const png = fs.readFileSync("electron/icon-256.png");
const head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
fs.writeFileSync("release/icon.ico", Buffer.concat([head, png]));
const abs = (p) => path.resolve(p), blender = JSON.parse(fs.readFileSync("blender/version.json", "utf8")).win.file, pack = `vendor/downloads/${blender}`;
if (fs.existsSync("release/win-unpacked/resources/blender") && !fs.existsSync(pack)) throw new Error("Run node scripts/blender.mjs win first.");
const godot = fs.existsSync("release/win-unpacked/resources/godot"), full = fs.existsSync("release/win-unpacked/resources/blender");
// The small file is for updates. It leaves out Blender and Godot, which stay as they are.
for (const [kind, more] of [["setup", full ? [`-DBLENDER=${abs(pack)}`] : []], ...(full && godot ? [["update", ["-DPARTS_KEPT"]]] : [])]) {
  const out = abs(`release/LocAI-${version}-${kind}.exe`);
  execFileSync(nsis, ["-V2", `-DVERSION=${version}`, `-DOUT=${out}`, `-DAPP=${abs("release/win-unpacked")}`, ...more, `-DSEP=${path.sep}`, `-DICON=${abs("release/icon.ico")}`, abs("electron/installer.nsi")], { stdio: "inherit", env: { ...process.env, ...(process.env.MAKENSIS ? {} : { NSISDIR: home }) } });
  console.log(`${out}, ${Math.round(fs.statSync(out).size / 1e6)} MB`);
}
