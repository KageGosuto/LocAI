// Runs every test. Those that open the desktop app take turns, because they share one screen, one mouse and one keyboard.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
const all = fs.readdirSync("tests").filter((f) => f.endsWith(".test.mjs")).map((f) => `tests/${f}`);
const app = all.filter((f) => /browser-app\.mjs|_electron/.test(fs.readFileSync(f, "utf8"))), rest = all.filter((f) => !app.includes(f));
const run = (more, files) => spawnSync(process.execPath, ["--test", ...more, ...files], { stdio: "inherit" }).status === 0;
// GitHub's Mac has three slow cores, too few for Blender beside tests that watch the clock.
const ok = [run(process.platform === "darwin" ? ["--test-concurrency=1"] : [], rest), run(["--test-concurrency=1"], app)];
process.exit(ok.every(Boolean) ? 0 : 1);
