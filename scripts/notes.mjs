// Prints one version's part of the change list, for the release page.
import fs from "node:fs";
const v = process.argv[2], part = fs.readFileSync("CHANGELOG.md", "utf8").split(/^## /m).find((p) => p.startsWith(`${v}\n`));
if (!part) throw new Error(`CHANGELOG.md has nothing about ${v}.`);
console.log(`${part.slice(v.length).trim()}\n\nWindows may warn that the installer isn't signed. Choose More info, then Run anyway.`);
