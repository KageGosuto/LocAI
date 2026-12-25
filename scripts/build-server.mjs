import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

mkdirSync("dist", { recursive: true });
const shared = { bundle: true, platform: "node", target: "node22", sourcemap: false, logLevel: "warning", external: ["electron"] };
const banner = { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" };
await build({ ...shared, entryPoints: ["server/headless.ts"], outfile: "dist/headless.mjs", format: "esm", banner });
await build({ ...shared, entryPoints: ["server/index.ts"], outfile: "dist/server.mjs", format: "esm", banner });
await build({ ...shared, entryPoints: ["server/testing.ts"], outfile: "dist-test/testing.mjs", format: "esm", banner });
await build({ ...shared, entryPoints: ["electron/main.ts"], outfile: "dist/main.cjs", format: "cjs", external: ["electron", "./server.mjs"] });
for (const d of ["dist/python", "dist-test/python"]) cpSync("python", d, { recursive: true });
for (const f of ["preload.cjs", "live-preload.cjs", "live.html", "eyes.ps1"]) cpSync(`electron/${f}`, `dist/${f}`);
cpSync("electron/icon.png", "dist/icon.png");
// Python for the sealed space where models may always run code.
for (const f of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) cpSync(`node_modules/pyodide/${f}`, `dist/pyodide/${f}`);
// Joins and cuts 3D shapes.
for (const d of ["dist", "dist-test"]) cpSync("node_modules/manifold-3d/manifold.wasm", `${d}/manifold.wasm`);
for (const d of ["dist/skills", "dist-test/skills"]) { rmSync(d, { recursive: true, force: true }); cpSync("skills", d, { recursive: true }); }
// Godot's add-on and the games to start from. Godot itself comes from scripts/godot.mjs.
for (const d of ["dist/godot", "dist-test/godot"]) { rmSync(d, { recursive: true, force: true }); cpSync("godot", d, { recursive: true }); }
// The script that runs inside Blender. Blender itself comes from scripts/blender.mjs.
for (const d of ["dist/blender", "dist-test/blender"]) { rmSync(d, { recursive: true, force: true }); cpSync("blender", d, { recursive: true }); }
