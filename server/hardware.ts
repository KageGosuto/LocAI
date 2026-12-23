// What this computer can run: processor, memory and graphics cards.
import { execFile } from "node:child_process";
import os from "node:os";
import { isWin } from "./core.ts";

export interface Gpu { name: string; vendor: string; total: number; used: number; load?: number; temp?: number; power?: number }
export interface Hardware { cpu: string; cores: number; ram: number; ramFree: number; cpuLoad: number; gpus: Gpu[]; cuda: number; platform: string; arch: string;
  /** An NVIDIA card that Windows knows but whose driver doesn't answer. */
  silent?: string }

export const run = (file: string, args: string[], timeout = 8000) =>
  new Promise<string>((ok) => execFile(file, args, { timeout, windowsHide: true, maxBuffer: 16e6 }, (e, out) => ok(e && !out ? "" : out)));

let cudaVersion = -1;
let otherGpus: Gpu[] | null = null;
let known = "";

async function nvidia(): Promise<Gpu[]> {
  const out = await run("nvidia-smi", ["--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu,power.draw", "--format=csv,noheader,nounits"]);
  if (out && cudaVersion < 0) cudaVersion = Number((await run("nvidia-smi", [])).match(/CUDA(?: \w+)? Version:\s*([\d.]+)/)?.[1] || 0);
  return out.trim().split("\n").filter((l) => l.split(",").length >= 6).map((l) => {
    const [name, total, used, load, temp, power] = l.split(",").map((s) => s.trim());
    const n = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : undefined);
    return { name, vendor: "nvidia", total: Number(total) * 1048576 || 0, used: Number(used) * 1048576 || 0, load: n(load), temp: n(temp), power: n(power) };
  });
}

/** AMD and Intel cards. Windows reports true memory size in the registry, not in WMI. */
async function others(): Promise<Gpu[]> {
  if (otherGpus) return otherGpus;
  let list: Gpu[] = [];
  if (isWin) {
    const script = "Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | Where-Object DriverDesc | ForEach-Object { \"$($_.DriverDesc)|$($_.'HardwareInformation.qwMemorySize')\" }";
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], 15000);
    list = out.split(/\r?\n/).filter(Boolean).map((l) => {
      const [name, size] = l.split("|");
      return { name, vendor: /amd|radeon/i.test(name) ? "amd" : /intel/i.test(name) ? "intel" : /nvidia/i.test(name) ? "nvidia" : "other", total: Number(size) || 0, used: 0 };
    });
  } else if (process.platform === "darwin" && process.arch === "arm64") {
    list = [{ name: "Apple GPU", vendor: "apple", total: os.totalmem() * 0.7, used: 0 }];
  }
  known = list.find((g) => g.vendor === "nvidia")?.name || "";
  return (otherGpus = list.filter((g) => ["amd", "intel", "apple"].includes(g.vendor)));
}

let lastCpu = os.cpus();
function cpuLoad() {
  const now = os.cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const p = lastCpu[i]?.times ?? c.times;
    idle += c.times.idle - p.idle;
    total += Object.keys(c.times).reduce((s, k) => s + (c.times as any)[k] - (p as any)[k], 0);
  });
  lastCpu = now;
  return total ? Math.round((1 - idle / total) * 100) : 0;
}

export async function hardware(): Promise<Hardware> {
  const [nv, rest] = await Promise.all([nvidia(), others()]);
  return {
    cpu: os.cpus()[0]?.model.trim() || "Unknown processor", cores: os.cpus().length, ram: os.totalmem(), ramFree: os.freemem(), cpuLoad: cpuLoad(),
    gpus: [...nv, ...rest], cuda: Math.max(0, cudaVersion), platform: process.platform, arch: process.arch, ...(known && !nv.length ? { silent: known } : {}),
  };
}

/** Says where a model of this size would run. The overhead covers buffers and a normal context. */
export function fit(size: number, hw: Hardware): "gpu" | "split" | "cpu" | "too-big" {
  const need = size * 1.1 + 6e8;
  const vram = hw.gpus.filter((g) => g.vendor !== "intel" || g.total > 4e9).reduce((s, g) => s + g.total, 0);
  if (vram && need <= vram * 0.95) return "gpu";
  const ram = hw.ram * 0.8;
  if (need > ram + (process.platform === "darwin" ? 0 : vram)) return "too-big";
  return vram > 2e9 ? "split" : "cpu";
}
