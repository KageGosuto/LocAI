// Hands an update to the setup file, which waits until LocAI has closed, puts the new version in and opens it again.
import { app } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Updater } from "../server/updates.ts";

export function createUpdater(away: () => boolean): Updater | undefined {
  if (!app.isPackaged) return;
  const folder = path.dirname(process.execPath), usual = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", "LocAI") : "";
  const has = (...p: string[]) => fs.existsSync(path.join(process.resourcesPath, ...p));
  return {
    // The setup file always installs in the same place. A copy from the zip file is somewhere else and stays as it is.
    installs: process.platform === "win32" && !!usual && folder.toLowerCase() === usual.toLowerCase() && fs.existsSync(path.join(folder, "Uninstall LocAI.exe")),
    whole: () => has("blender", "blender.exe") && has("godot", "version.txt"),
    away,
    run: (file, reopen) => new Promise((ok, bad) => {
      const args = [...process.argv.slice(1).filter((a) => !["--hidden", "--updated"].includes(a)), "--updated", ...(reopen === "hidden" ? ["--hidden"] : [])];
      const c = spawn(file, ["/S", "/UPDATE"], { detached: true, stdio: "ignore", env: { ...process.env, LOCAI_REOPEN: reopen ? args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ") : "" } });
      c.once("error", bad);
      c.once("spawn", () => { c.unref(); ok(); });
    }),
    quit: () => app.quit(),
  };
}
