// Prints one version's part of the change list, for the release page and for LocAI's own news after an update.
import fs from "node:fs";
export const changes = (v) => {
  const part = fs.readFileSync("CHANGELOG.md", "utf8").split(/^## /m).find((p) => p.startsWith(`${v}\n`));
  if (!part) throw new Error(`CHANGELOG.md has nothing about ${v}.`);
  return part.slice(v.length).trim();
};
if (import.meta.main) console.log(`${changes(process.argv[2])}\n\nOn a new computer, get the setup file. Windows may warn that it isn't signed. Choose More info, then Run anyway. On a Mac with an Apple chip, get the dmg file and drag LocAI to Applications. The first time, macOS stops it because Apple hasn't checked it: open System Settings, then Privacy & Security, and choose Open Anyway. The update file is the one that an installed LocAI fetches by itself.`);
