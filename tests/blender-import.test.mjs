// A stand-in for Blender that can't save, so that a failed import can be tested without the real program.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const program = (full) => `#!${process.execPath}
const net = require("net"), fs = require("fs"); let rest = "", file = "";
const l = net.connect(+process.env.LOCAI_PORT, "127.0.0.1", () => l.write(JSON.stringify({ key: process.env.LOCAI_KEY }) + "\\n"));
l.on("data", (d) => { rest += d; let i; while ((i = rest.indexOf("\\n")) >= 0) {
  const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1); let ok = true, result = {}, error;
  if (m.do === "save") { if (fs.existsSync(${JSON.stringify(full)})) { ok = false; error = "No space left on device"; } else { file = m.args.path; fs.writeFileSync(file, "BLENDER my work"); } }
  if (m.do === "where") result = { file };
  l.write(JSON.stringify({ id: m.id, ok, result, error }) + "\\n");
} });
l.on("close", () => process.exit(0));
`;

test("a file that can't be brought in leaves the open project alone", { skip: process.platform === "win32" && "The stand-in is a script with a first line that Windows doesn't read", timeout: 60000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-import-"))), full = path.join(root, "full"), blender = path.join(root, "blender");
  fs.writeFileSync(blender, program(full), { mode: 0o755 }); process.env.LOCAI_BLENDER = blender; process.env.LOCAI_BLENDER_HEADLESS = "1";
  const { startServer } = await import("../dist-test/testing.mjs"), s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "t" });
  const post = async (p, b) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/blender/${p}`, { method: "POST", headers: { cookie: "locai=t", ...(Buffer.isBuffer(b) ? {} : { "content-type": "application/json" }) }, body: Buffer.isBuffer(b) ? b : JSON.stringify(b) }); return [r.ok, await r.json()]; };
  const projects = () => fs.readdirSync(path.join(root, "data/blender/projects")).filter((f) => f.endsWith(".blend"));
  try {
    const [ok, made] = await post("projects", { name: "My castle" }); assert.ok(ok, JSON.stringify(made)); assert.deepEqual(projects(), ["My castle.blend"]);
    fs.writeFileSync(full, "");
    const [came, why] = await post("files?name=chair.glb", Buffer.from("glTF")); assert.equal(came, false); assert.match(why.error, /No space left/);
    assert.deepEqual(projects(), ["My castle.blend"]);
  } finally { await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
