// On Windows, keeps a program and everything it starts in one group that ends together, also when LocAI itself crashes.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isWin } from "./core.ts";

const KILL_ON_JOB_CLOSE = 0x2000, EXTENDED_LIMITS = 9, SET_QUOTA_AND_TERMINATE = 0x101;
let api: Record<string, (...a: any[]) => any> | null = null;
function windows() {
  if (api) return api;
  const res = (process as any).resourcesPath, at = path.join(`win32_${process.arch}`, "koffi.node"), need = createRequire(import.meta.url);
  let koffi: any;
  for (const f of [res && path.join(res, "koffi", at), path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../node_modules/@koromix/koffi-win32-${process.arch}`, at)]) if (f && !koffi && fs.existsSync(f)) koffi = need(f);
  if (!koffi) throw new Error("A part of LocAI is missing. Install LocAI again.");
  const lib = koffi.load("kernel32.dll"), f = (name: string, gives: string, takes: string[]) => lib.func("__stdcall", name, gives, takes);
  return (api = {
    create: f("CreateJobObjectW", "void *", ["void *", "void *"]), limit: f("SetInformationJobObject", "int", ["void *", "int", "void *", "uint32_t"]),
    open: f("OpenProcess", "void *", ["uint32_t", "int", "uint32_t"]), add: f("AssignProcessToJobObject", "int", ["void *", "void *"]),
    end: f("TerminateJobObject", "int", ["void *", "uint32_t"]), close: f("CloseHandle", "int", ["void *"]),
  });
}
/** Call this right after the program started, before it starts others. Answers with a way to end the whole group, or null where that isn't needed. */
export function contain(pid: number | undefined): (() => void) | null {
  if (!isWin || !pid) return null;
  const w = windows(), job = w.create(null, null), limits = Buffer.alloc(144);
  if (!job) throw new Error("Windows couldn't make a group for it.");
  limits.writeUInt32LE(KILL_ON_JOB_CLOSE, 16);
  const child = w.open(SET_QUOTA_AND_TERMINATE, 0, pid), ok = child && w.limit(job, EXTENDED_LIMITS, limits, limits.length) && w.add(job, child);
  if (child) w.close(child);
  if (!ok) { w.close(job); throw new Error("Windows couldn't put it in a group."); }
  let open = true;
  return () => { if (open) { open = false; w.end(job, 1); w.close(job); } };
}
