#!/usr/bin/env node
// A stand-in for the programs that make pictures, video and sound. It writes a tiny file of the right kind.
// "slow" in the description makes it wait, and "too big" makes it run out of memory.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

/** Puts both programs in a folder. seen() lists the arguments of every run. */
export function mockMakers(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const win = process.platform === "win32", log = path.join(folder, "made.jsonl"), me = fileURLToPath(import.meta.url);
  fs.writeFileSync(path.join(folder, "package.json"), '{"type":"module"}');
  for (const n of ["sd-cli", "audiocpp_cli"]) {
    const self = path.join(folder, win ? `${n}.mjs` : n);
    fs.copyFileSync(me, self); fs.chmodSync(self, 0o755);
    if (!win) continue;
    // Windows can't start a script as a program, so a few lines of C# start Node with it.
    const cs = path.join(folder, `${n}.cs`), q = (x) => `@"${x}"`;
    fs.writeFileSync(cs, `using System.Diagnostics; class P { static int Main(string[] a) { var s = new ProcessStartInfo(${q(process.execPath)}, "\\"" + ${q(self)} + "\\" \\"" + string.Join("\\" \\"", a) + "\\""); s.UseShellExecute = false; var p = Process.Start(s); p.WaitForExit(); return p.ExitCode; } }`);
    execFileSync(path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), ["/nologo", `/out:${path.join(folder, `${n}.exe`)}`, cs]);
  }
  return { folder, seen: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}

/** A real PNG: a soft two-color blend. */
export function png(width, height, seed = 1) {
  const part = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([n, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0, i = 0; y < height; y++) { i++; for (let x = 0; x < width; x++) { rows[i++] = (seed * 53 + (x / width) * 120) % 256; rows[i++] = 90 + (y / height) * 110; rows[i++] = (seed * 97 + 80) % 256; } }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(rows)), part("IEND", Buffer.alloc(0))]);
}
export function wav(seconds) {
  const n = Math.round(seconds * 8000), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 6) * 4000), 44 + i * 2);
  return b;
}

const a = process.argv.slice(2), arg = (k) => a[a.indexOf(k) + 1];
if (/^(sd-cli|audiocpp_cli)/.test(path.basename(process.argv[1] || ""))) {
  if (a.includes("--list-devices")) { console.log("CPU"); process.exit(); }
  if (arg("--task") === "asr") {
    const sound = fs.readFileSync(arg("--audio")), silent = !sound.subarray(44).some((x) => x);
    fs.appendFileSync(path.join(path.dirname(fs.realpathSync(process.argv[1])), "made.jsonl"), `${JSON.stringify({ a, seconds: (sound.length - 44) / sound.readUInt32LE(28) })}\n`);
    fs.writeFileSync(arg("--text-out"), silent ? "" : "Water the beans at seven.\n"); process.exit();
  }
  const text = a.includes("-p") ? arg("-p") : arg("--text"), out = a.includes("-o") ? arg("-o") : arg("--out"), first = a.includes("-r") ? arg("-r") : a.includes("-i") ? arg("-i") : "";
  fs.appendFileSync(path.join(path.dirname(fs.realpathSync(process.argv[1])), "made.jsonl"), `${JSON.stringify({ a, first: first && fs.readFileSync(first).length })}\n`);
  console.log("  |=====>      | 111/386 -   2.58GB/s");
  if (/too big/.test(text)) { console.error("ggml_backend_alloc: failed to allocate 9.1 GB"); process.exit(1); }
  for (let i = 1; i <= 4; i++) { console.log(`  |===>  | ${i}/4 -  0.05s/it`); if (/slow/.test(text)) await new Promise((ok) => setTimeout(ok, 1500)); }
  fs.writeFileSync(out, out.endsWith(".png") ? png(Number(arg("-W")), Number(arg("-H")), Number(arg("-s")) % 5) : out.endsWith(".wav") ? wav(1) : Buffer.from("1a45dfa3", "hex"));
}
