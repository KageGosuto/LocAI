// Runs LocAI without a window. Open the printed address in a browser on this computer.
import path from "node:path";
import { home } from "./core.ts";
import { startServer } from "./index.ts";

const s = await startServer({ dataDir: process.env.LOCAI_DATA || path.join(home, ".locai"), port: process.env.LOCAI_PORT ? Number(process.env.LOCAI_PORT) : undefined, token: process.env.LOCAI_TOKEN });
console.log("System key storage is unavailable in headless mode. New keys, tool sign-ins and phone pairings last until LocAI stops.");
console.log(`LocAI is running. Open ${s.url}`);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void s.close().then(() => process.exit(0)));
