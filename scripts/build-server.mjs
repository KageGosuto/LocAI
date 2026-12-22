import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("dist", { recursive: true });
const shared = { bundle: true, platform: "node", target: "node22", sourcemap: false, logLevel: "warning", external: ["electron"] };
const banner = { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" };
await build({ ...shared, entryPoints: ["server/headless.ts"], outfile: "dist/headless.mjs", format: "esm", banner });
await build({ ...shared, entryPoints: ["server/index.ts"], outfile: "dist/server.mjs", format: "esm", banner });
await build({ ...shared, entryPoints: ["server/testing.ts"], outfile: "dist-test/testing.mjs", format: "esm", banner });
await build({ ...shared, entryPoints: ["electron/main.ts"], outfile: "dist/main.cjs", format: "cjs", external: ["electron", "./server.mjs"] });
cpSync("python", "dist/python", { recursive: true });
cpSync("electron/preload.cjs", "dist/preload.cjs");
cpSync("electron/icon.png", "dist/icon.png");
