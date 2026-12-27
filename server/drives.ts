// The drives in this computer: what they are, how large, how much is free, and which one holds LocAI's models.
import fs from "node:fs";
import path from "node:path";
import { isWin } from "./core.ts";
import { run } from "./hardware.ts";
import { storeDir } from "./store.ts";

export interface Drive { name: string; kind: "SSD" | "Hard disk" | ""; size: number; free: number; at: string[]; /** Models are saved here. */ here: boolean }
type Found = Omit<Drive, "here">;
const list = (x: any): any[] => (Array.isArray(x) ? x : x ? [x] : []);

/** From Windows: every built-in disk with its letters. USB sticks and mounted files don't count. */
export function readWindows(text: string): Found[] {
  return list(JSON.parse(text || "[]")).filter((d) => !/^(USB|SD|MMC|File Backed Virtual)$/i.test(d.bus)).map((d) => {
    const parts = list(d.parts).filter((p) => p.letter);
    // Some makers' drivers leave the kind out. NVMe is always an SSD.
    return { name: String(d.name || "Disk").trim(), kind: d.kind === "SSD" || /nvme/i.test(d.bus) ? "SSD" : d.kind === "HDD" ? "Hard disk" : "", size: Number(d.size) || 0, free: parts.reduce((n, p) => n + (Number(p.free) || 0), 0), at: parts.map((p) => `${p.letter}:`) } as Found;
  });
}
/** From lsblk on Linux. The parts of a disk can hold further layers, such as encryption. */
export function readLinux(text: string): Found[] {
  const inside = (d: any): any[] => [d, ...list(d.children).flatMap(inside)];
  return list(JSON.parse(text || "{}").blockdevices).filter((d) => d.type === "disk" && Number(d.size) > 1e9 && d.tran !== "usb" && !/^(zram|loop|ram)/.test(d.name)).map((d) => {
    const seen = new Set<string>(), parts = inside(d).filter((p) => p.fsavail != null && list(p.mountpoints).some(Boolean) && !seen.has(p.name) && seen.add(p.name));
    return { name: (d.model || d.name).trim(), kind: /^vd/.test(d.name) ? "" : d.rota === true || d.rota === "1" ? "Hard disk" : "SSD", size: Number(d.size), free: parts.reduce((n, p) => n + Number(p.fsavail), 0), at: parts.flatMap((p) => list(p.mountpoints).filter(Boolean)) } as Found;
  });
}
/** From system_profiler on a Mac, where several volumes share the space of one disk. */
export function readMac(text: string): Found[] {
  const out = new Map<string, Found>();
  for (const v of list(JSON.parse(text || "{}").SPStorageDataType)) {
    const p = v.physical_drive || {}, name = p.device_name || v._name;
    if (p.is_internal_disk === "no") continue;
    const d = out.get(name);
    if (d) { d.at.push(v.mount_point); continue; }
    out.set(name, { name, kind: p.medium_type === "ssd" ? "SSD" : p.medium_type === "rotational" ? "Hard disk" : "", size: v.size_in_bytes || 0, free: v.free_space_in_bytes || 0, at: [v.mount_point] });
  }
  return [...out.values()];
}
const script = `$p = @{}; Get-PhysicalDisk | ForEach-Object { $p[[string]$_.DeviceId] = [string]$_.MediaType }
ConvertTo-Json -Compress -Depth 4 @(Get-Disk | ForEach-Object { $d = $_; @{ name = $d.FriendlyName; size = $d.Size; bus = [string]$d.BusType; kind = $p[[string]$d.Number]
parts = @(Get-Partition -DiskNumber $d.Number -ErrorAction SilentlyContinue | Where-Object DriveLetter | ForEach-Object { $v = Get-Volume -Partition $_ -ErrorAction SilentlyContinue; @{ letter = [string]$_.DriveLetter; free = $v.SizeRemaining } }) } })`;

/** Free space where the models go, asked fresh each time. */
export const space = () => { try { const s = fs.statfsSync(storeDir("chat")); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; } };

export async function drives(): Promise<Drive[]> {
  let found: Found[] = [];
  try {
    found = isWin ? readWindows((await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], 30000)).trim())
      : process.platform === "darwin" ? readMac(await run("system_profiler", ["SPStorageDataType", "-json"], 30000))
      : readLinux(await run("lsblk", ["-J", "-b", "-o", "NAME,MODEL,SIZE,ROTA,TYPE,TRAN,FSAVAIL,MOUNTPOINTS"]));
  } catch { /* Then the disk with LocAI's folder has to do. */ }
  const own = path.resolve(storeDir("chat")), holds = (at: string) => (isWin ? own.toLowerCase().startsWith(at.toLowerCase()) : own === at || own.startsWith(at.endsWith("/") ? at : `${at}/`));
  const home = found.flatMap((d) => d.at).filter(holds).sort((a, b) => b.length - a.length)[0], all = found.map((d) => ({ ...d, here: !!home && d.at.includes(home) }));
  const s = space();
  if (!home && s) all.unshift({ name: "The disk with LocAI's models", kind: "", size: s.total, free: s.free, at: [], here: true });
  return all.sort((a, b) => Number(b.here) - Number(a.here) || b.size - a.size);
}
