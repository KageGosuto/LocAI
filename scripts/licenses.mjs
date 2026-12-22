// Collects the license text of every library that ships inside LocAI.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
let list; try { list = execFileSync(npm, ["ls", "--omit=dev", "--all", "--parseable"], { shell: process.platform === "win32", stdio: ["ignore", "pipe", "ignore"] }).toString(); } catch (e) { list = String(e.stdout); }
const own = process.cwd(), done = new Set();
const blender = JSON.parse(fs.readFileSync("blender/version.json", "utf8"));
let out = `# Libraries inside LocAI\n\nLocAI is built on the open-source libraries below. Electron and Chromium carry their own notices next to LocAI's program file. Pyodide (MPL-2.0, source at https://github.com/pyodide/pyodide) includes Python 3.14 (Python Software Foundation License).\n\nBeside LocAI, in resources/blender, is the official Blender ${blender.version}, unchanged. It is a separate program with its own files, by the Blender Foundation and its contributors, under the GNU General Public License version 3 or later. Its licenses are in resources/blender/license. The exact source code of this version is at ${blender.source}, and further copies are at https://download.blender.org/source/. The small script in resources/blender-link that lets LocAI work in Blender is under the GNU General Public License version 3 or later too, and its source is that file. Everything else of LocAI stays under its own license.\n\nThe Android app also contains AndroidX, the Kotlin standard library, OkHttp and Okio by Square, ZXing, ZXing Android Embedded, kotlinx.coroutines, JNA and iroh by n0. All of them are under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).\n\nGodot Engine 4.8 (MIT, source at https://github.com/godotengine/godot/tree/4.8-stable) comes along unchanged as a separate program in the folder resources/godot, with its license in LICENSE.txt and the notices of the parts it is built from in COPYRIGHT.txt.\n\nThese are not included. LocAI downloads them only when you use the feature that needs them: llama.cpp (MIT), stable-diffusion.cpp (MIT), audio.cpp (Apache-2.0), eSpeak NG (GPL-3.0, a separate library that audio.cpp loads for speech), uv (Apache-2.0 or MIT), the libraries that models import in the sealed Python, such as NumPy, pandas and Matplotlib (each under its own open license), and the Python packages for training, including unsloth (Apache-2.0), Transformers, PEFT and PyTorch.\n\nThe models on the Create page are downloaded too, and each shows its license there. One asks for credit: Parakeet TDT 0.6B v3 by NVIDIA (CC BY 4.0, https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), converted to another file format.\n`;
for (const dir of list.split("\n").filter((d) => d && d !== own).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")), id = `${j.name} ${j.version}`;
  if (done.has(id)) continue; done.add(id);
  const file = fs.readdirSync(dir).find((f) => /^(licen[sc]e|copying)/i.test(f));
  out += `\n## ${id}\n\n${typeof j.license === "string" ? j.license : "See text"}\n${file ? `\n\`\`\`\n${fs.readFileSync(path.join(dir, file), "utf8").trim()}\n\`\`\`\n` : ""}`;
}
fs.writeFileSync("docs/THIRD_PARTY.md", out);
console.log(`${done.size} libraries`);
