// Prints latest.json, in which LocAI on people's computers and phones finds the newest version. Usage: node scripts/latest.mjs 1.2.3 folder
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { partsId } from "../server/parts.ts";
import { changes } from "./notes.mjs";

const [version, folder] = process.argv.slice(2), read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const pack = (name) => { const f = path.join(folder, name); if (!fs.existsSync(f)) return; return { name, size: fs.statSync(f).size, sha256: createHash("sha256").update(fs.readFileSync(f)).digest("hex") }; };
const setup = pack(`LocAI-${version}-setup.exe`);
if (!setup) throw new Error(`There is no setup file for ${version} in ${folder}.`);
console.log(JSON.stringify({ version, parts: partsId(read("blender/version.json"), read("godot/version.json")), setup, update: pack(`LocAI-${version}-update.exe`), android: pack(`LocAI-${version}-android.apk`), notes: changes(version) }, null, 2));
