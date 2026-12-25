// Another program, such as a backup, can hold LocAI's database for a moment. LocAI has to wait for it instead of not starting.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startServer } from "../dist-test/testing.mjs";

test("LocAI starts while another program holds its database for a moment", { timeout: 30000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-start-"))), o = { dataDir: root, port: 0, token: "t" };
  await (await startServer(o)).close();
  const holder = spawn(process.execPath, ["--input-type=module", "-e", `import { DatabaseSync } from "node:sqlite"; const d = new DatabaseSync(${JSON.stringify(path.join(root, "locai.db"))}); d.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE"); console.log("held"); setTimeout(() => { d.exec("COMMIT"); d.close(); }, 700);`], { stdio: ["ignore", "pipe", "ignore"] }), gone = once(holder, "exit");
  try { await once(holder.stdout, "data"); const s = await startServer(o); assert.ok(s.port); await s.close(); } finally { await gone; fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
