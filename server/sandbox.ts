// Python that a model can use at every access level, because it runs shut off from the computer and the internet.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allowedPath, guarded } from "./access.ts";
import { AppError, dir } from "./core.ts";
import { saveMedia, type Media } from "./media.ts";
import { showLast } from "./toolcalls.ts";
import type { ToolContext, ToolSpec } from "./tools.ts";

export interface SafeRun { code: string; files: { name: string; data: Buffer }[]; wheels: string[]; library: (name: string) => Promise<Buffer>; note: (text: string) => void; signal: AbortSignal }
export type SafeRunner = (job: SafeRun) => Promise<{ output: string; error: string; made: { name: string; data: string }[] }>;
let runner: SafeRunner | undefined;
let lock: Record<string, { file_name: string; sha256: string }> = {};
/** folder holds Python itself, which comes with LocAI. Without a window there is nothing to run it in. */
export function setSealed(f: SafeRunner | undefined, folder: string) {
  runner = f;
  if (f) lock = JSON.parse(fs.readFileSync(path.join(folder, "pyodide-lock.json"), "utf8")).packages;
}
export const canRunSafely = () => !!runner;

const version = "314.0.8";
// Reading and writing Excel files needs two small libraries that aren't in the list that comes with Python here.
const excel = [
  { name: "openpyxl-3.1.5-py2.py3-none-any.whl", url: "https://files.pythonhosted.org/packages/c0/da/977ded879c29cbd04de313843e76868e6e13408a94ed6b987245dc7c8506/openpyxl-3.1.5-py2.py3-none-any.whl", sha256: "5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2" },
  { name: "et_xmlfile-2.0.0-py3-none-any.whl", url: "https://files.pythonhosted.org/packages/c1/8b/5fe2cc11fee489817272089c4203e679c63b570a5aaeb18d852ae3cbba6a/et_xmlfile-2.0.0-py3-none-any.whl", sha256: "7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa" },
];
/** One of the fixed libraries: from this computer, or downloaded once and checked against the known fingerprint. */
async function library(name: string, signal: AbortSignal): Promise<Buffer> {
  const known = excel.find((e) => e.name === name) ?? Object.values(lock).filter((p) => p.file_name === name).map((p) => ({ name, url: `${process.env.LOCAI_PYODIDE || `https://cdn.jsdelivr.net/pyodide/v${version}/full`}/${name}`, sha256: p.sha256 }))[0];
  if (!known) throw new AppError(`There is no library called ${name}.`);
  const file = path.join(dir("python-safe", version), name), right = (b: Buffer) => createHash("sha256").update(b).digest("hex") === known.sha256;
  if (fs.existsSync(file)) { const b = fs.readFileSync(file); if (right(b)) return b; }
  const res = await fetch(known.url, { signal: AbortSignal.any([signal, AbortSignal.timeout(300000)]) }).catch(() => null);
  if (!res?.ok) throw new AppError(`${name.split("-")[0]} has to be downloaded once, and that didn't work. Check the internet connection.`);
  const b = Buffer.from(await res.arrayBuffer());
  if (!right(b)) throw new AppError(`${name} was damaged on the way.`);
  fs.writeFileSync(`${file}.part`, b); fs.renameSync(`${file}.part`, file);
  return b;
}

const str = (description: string) => ({ type: "string", description });
const wants = /\b(calculat\w*|comput(e|ing|ation)|math\w*|python|code|script|statistic\w*|averages?|median|percent\w*|sum|total|csv|tsv|xlsx|excel|json|data(set|frame)?|analy[sz]\w*|simulat\w*|equation|solve|integral|derivative|factorial|primes?|correlat\w*|regression|histogram|pandas|numpy|matplotlib|interest|loan|mortgage)\b|calcul|berechn|rechne|analys|statisti|datos|dados|donn[eé]es|daten\b|计算|数据|計算|計算して/i;
export const safeTool: ToolSpec = { name: "run_code", label: "Run code safely", kind: "show", hint: wants, description: "Run Python in a sealed space that can't reach the computer or the internet. Use it for exact maths, statistics and work on data. Files the user attached to this chat are in the current folder. numpy, pandas, matplotlib, scipy, scikit-learn and sympy work. Charts and files the code saves are shown to the user.",
  parameters: { type: "object", properties: { code: str("Python source. Print the results you need."), files: { type: "array", items: { type: "string" }, description: "Paths of files on the computer to copy in, if you may read them. Leave out for attached files." } }, required: ["code"] } };
/** Whether a call brought files from this computer into the chat. */
export const copiesFiles = (args = "") => { try { const f = JSON.parse(args).files; return Array.isArray(f) ? f.length > 0 : !!f; } catch { return false; } };

const shown: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".csv": "text/csv", ".md": "text/markdown", ".txt": "text/plain", ".json": "application/json", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".wav": "audio/wav" };
const paths = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v.trim() ? v.split(/\s*[,\n]\s*/) : []).map((s) => s.trim()).filter(Boolean);
export async function runSafely(a: any, ctx: ToolContext): Promise<string> {
  if (!runner) throw new AppError("This works only in the LocAI app.");
  const code = String(a.code ?? "").replace(/^```(?:python|py)?\n([\s\S]*?)\n?```\s*$/, "$1");
  if (!code.trim()) throw new AppError('The call is missing "code".');
  const files = ctx.given?.() ?? [], named = new Set(files.map((f) => f.name));
  for (const p of paths(a.files).filter((p) => !named.has(p) && !named.has(path.basename(p)))) files.push(await guarded("read", ctx.signal, async () => {
    const real = allowedPath(p), st = fs.statSync(real, { throwIfNoEntry: false });
    if (!st?.isFile()) throw new AppError(`${p} isn't a file. Files the user attached to this chat are already there: ${[...named].join(", ") || "none"}.`);
    if (st.size > 1e8) throw new AppError(`${p} is too large. The limit is 100 MB.`);
    return { name: path.basename(real), data: fs.readFileSync(real) };
  }));
  const needsExcel = /openpyxl|read_excel|to_excel|ExcelWriter/.test(code), out = new AbortController();
  let failed: unknown;
  // Getting a library the first time can take a while, so the clock covers only the time without news of one.
  let clock = setTimeout(() => {}, 0);
  const tick = (ms: number) => { clearTimeout(clock); clock = setTimeout(() => out.abort(new AppError("The code ran for more than two minutes and was stopped. Do less at once.")), ms); };
  tick(120000);
  ctx.note?.("Starting Python");
  try {
    const r = await runner({ code: showLast(code), files, wheels: needsExcel ? excel.map((e) => e.name) : [], signal: AbortSignal.any([ctx.signal, out.signal]),
      library: (n) => library(n, ctx.signal).catch((e) => { failed = e; throw e; }), note: (t) => { tick(t ? 360000 : 120000); ctx.note?.(t || "Running"); } });
    if (failed && /ModuleNotFound|No module|ImportError|Can't|not (found|installed)/i.test(r.error)) throw failed;
    const kept: Media[] = [], names: string[] = [];
    for (const f of r.made) { const mime = shown[path.extname(f.name).toLowerCase()]; if (mime) { kept.push(saveMedia(Buffer.from(f.data, "base64"), mime, path.basename(f.name))); names.push(f.name); } }
    kept.forEach((m) => ctx.attach?.(m));
    const text = [r.output.slice(0, 20000) + (r.output.length > 20000 ? "\n[Shortened]" : ""), r.error && `Error:\n${r.error}`, names.length ? `The user can now see and save: ${names.join(", ")}.` : ""].filter(Boolean).join("\n\n");
    if (r.error) throw new AppError(text);
    return text || "The code printed nothing, so there is no result yet. Don't guess it. Run it again and print the result.";
  } catch (e) { if (failed && !(e instanceof AppError)) throw failed; throw e; } finally { clearTimeout(clock); }
}
