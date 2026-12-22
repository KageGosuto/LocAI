// Tool servers are often started with npx or uvx, which most computers don't have. This finds them or gets a private copy.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError, dir, errText, isWin } from "./core.ts";
import { unpack } from "./engine.ts";
import { ensureUv } from "./python.ts";

/** Looks for a program the way a terminal would. */
export function which(name: string): string | null {
  if (/[\\/]/.test(name)) return fs.existsSync(name) ? name : null;
  const ends = isWin && !path.extname(name) ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";") : [""];
  for (const d of (process.env.PATH || process.env.Path || "").split(path.delimiter)) for (const e of ends) { const f = path.join(d.replace(/^"|"$/g, ""), name + e.toLowerCase()); if (d && fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
  return null;
}

const site = "https://nodejs.org/dist";
let getting: Promise<string> | null = null;
/** Node.js, downloaded from its own site and checked against the published sum. Returns the folder of its programs. */
export function ensureNode(log: (l: string) => void = () => {}) {
  const home = path.join(dir("runtimes"), "node"), bin = isWin ? home : path.join(home, "bin");
  if (fs.existsSync(path.join(bin, isWin ? "npx.cmd" : "npx"))) return Promise.resolve(bin);
  getting ??= (async () => {
    log("Downloading Node.js, which this tool server needs");
    const ask = async (p: string) => { const r = await fetch(site + p, { signal: AbortSignal.timeout(300000) }); if (!r.ok) throw new AppError(`nodejs.org answered with error ${r.status}.`); return r; };
    const os = isWin ? "win" : process.platform === "darwin" ? "darwin" : "linux", arch = process.arch === "arm64" ? "arm64" : "x64";
    const version = ((await (await ask("/index.json")).json()) as any[]).find((v) => v.lts).version as string;
    const name = `node-${version}-${os}-${arch}`, file = `${name}${isWin ? ".zip" : ".tar.gz"}`;
    const data = Buffer.from(await (await ask(`/${version}/${file}`)).arrayBuffer());
    const sum = (await (await ask(`/${version}/SHASUMS256.txt`)).text()).split("\n").find((l) => l.endsWith(`  ${file}`))?.split(" ")[0];
    if (createHash("sha256").update(data).digest("hex") !== sum) throw new AppError("The download was damaged. Try again.");
    const tmp = dir("runtimes", "new"), archive = path.join(tmp, file);
    fs.writeFileSync(archive, data);
    await unpack(archive, tmp);
    fs.rmSync(home, { recursive: true, force: true });
    fs.renameSync(path.join(tmp, name), home);
    fs.rmSync(tmp, { recursive: true, force: true });
    return bin;
  })().catch((e) => { throw new AppError(`Node.js couldn't be set up. ${errText(e)}`); }).finally(() => { getting = null; });
  return getting;
}

/** Turns "npx" or "uvx" into something that starts, and adds its folder to the path for the programs it starts itself. */
export async function resolveCommand(command: string, log?: (l: string) => void): Promise<{ command: string; path?: string }> {
  const found = which(command);
  if (found) return { command: found };
  const name = path.basename(command).toLowerCase().replace(/\.(exe|cmd)$/, "");
  if (["npx", "npm", "node"].includes(name)) { const bin = await ensureNode(log); return { command: path.join(bin, isWin ? (name === "node" ? "node.exe" : `${name}.cmd`) : name), path: bin }; }
  if (["uvx", "uv"].includes(name)) { const uv = await ensureUv(log || (() => {})); return { command: path.join(path.dirname(uv), isWin ? `${name}.exe` : name), path: path.dirname(uv) }; }
  throw new AppError(`The program "${command}" isn't on this computer. Install it, or give its full path.`);
}
