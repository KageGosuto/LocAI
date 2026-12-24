// Looks at the computer once for each person, before anything else, so that every model can be judged against it.
// Nothing about the computer leaves it.
import { announce, kvGet, kvSet } from "./core.ts";
import { drives, space, type Drive } from "./drives.ts";
import { hardware, type Hardware } from "./hardware.ts";
import { makers, suits, type Kind, type Level } from "./makers.ts";

export interface Check { at: number; cpu: string; cores: number; ram: number; gpus: { name: string; total: number }[]; silent?: string; disk: { free: number; total: number } | null; drives: Drive[]; sign: string }
const GB = 1073741824;
/** Changes when the processor, the memory or a graphics card does. */
const signOf = (hw: Hardware) => [hw.cpu, hw.cores, Math.round(hw.ram / GB), ...hw.gpus.map((g) => `${g.name} ${Math.round(g.total / GB)}`).sort()].join("|");

/** Whether a check was made on a computer like this one. */
export const checkFits = (c: Check, hw: Hardware) => c.sign === signOf(hw);

// Compared once for each start. A driver that is slow to answer later on mustn't bring the check back in the middle of something.
let same: boolean | null = null;
/** The last check, or null when there is none for this computer as it is now. */
export function checked(hw: Hardware): Check | null {
  const c = kvGet<Check | null>("pcCheck", null);
  // Checks from before 0.8 didn't look at the drives, so everyone goes through it once more.
  if (!c?.drives) return null;
  return (same ??= checkFits(c, hw)) ? c : null;
}

export async function checkPc() {
  const [hw, disks] = await Promise.all([hardware(), drives()]);
  const c: Check = { at: Date.now(), cpu: hw.cpu, cores: hw.cores, ram: hw.ram, gpus: hw.gpus.map(({ name, total }) => ({ name, total })), ...(hw.silent ? { silent: hw.silent } : {}), disk: space(), drives: disks, sign: signOf(hw) };
  kvSet("pcCheck", c);
  same = true;
  announce("settings");
  const kinds = (["image", "video", "speech", "music", "sound", "listen"] as Kind[]).map((kind) => {
    const all = makers.filter((m) => m.kind === kind && !m.held).map((m) => ({ m, level: suits(m, hw).level })), count = (l: Level) => all.filter((x) => x.level === l).length;
    const best = all.filter((x) => x.level === (count("good") ? "good" : "fair")).sort((a, b) => Number(!!b.m.tested) - Number(!!a.m.tested))[0]?.m;
    return { kind, good: count("good"), fair: count("fair"), poor: count("poor"), best: best?.name || "" };
  });
  const card = Math.max(0, ...hw.gpus.filter((g) => g.vendor !== "intel" || g.total > 4e9).map((g) => g.total));
  // The same room for buffers that the Models page counts with.
  const chat = (n: number) => Math.max(0, (n - 6e8) / 1.1);
  return { ...c, kinds, chat: { card: chat(card * 0.95), memory: chat(hw.ram * 0.8) } };
}
/** For the ways in that don't pass the window. */
export async function ensureCheck() { if (!checked(await hardware())) await checkPc(); }
