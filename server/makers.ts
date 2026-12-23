// The models that make pictures, video and sound, and how each would do on a computer. The list itself is in makerlist.ts.
import type { Hardware } from "./hardware.ts";
import type { LicenseId } from "./licenses.ts";
import { makers as listed } from "./makerlist.ts";

export type Kind = "image" | "video" | "speech" | "music" | "sound" | "listen";
export type Program = "pictures" | "audio";
/** role is the word its program knows the file by, "folder" when the program wants the folder it is in, or empty when the program finds it by itself. as is another name to save it under, for files with a common name. */
export interface MakerFile { role: string; repo: string; path: string; size: number; as?: string }
export interface Voice { id: string; name: string; language: string }
export interface Listed {
  id: string; kind: Kind; name: string; by: string; about: string; license: LicenseId; page: string; program: Program;
  files: MakerFile[];
  /** The words its program needs. {prompt}-like marks are filled in after they are split at the spaces. */
  run: string;
  /** Added without a graphics card, and for recordings of more than a minute. */
  slowRun?: string; longRun?: string;
  /** The most seconds of speech it can hear at once. LocAI cuts longer recordings into pieces. */
  atMost?: number;
  /** Graphics memory for comfortable use, and main memory without a card, in GB. Worked out from the files when left out. */
  vram?: number; ram?: number;
  /** Whether it can start from a picture: change it, or bring it to life. only: it can't do without one. */
  from?: boolean; only?: boolean;
  /** Always runs on the processor, because it is small enough. */
  processor?: boolean;
  /** The voice is described in words. */
  describe?: boolean;
  voices?: Voice[];
  /** Languages to choose from, for models that don't recognize them. */
  tongues?: [string, string][];
  /** Can speak faster or slower. */
  paced?: boolean;
  /** Can sing words. */
  sings?: boolean;
  longest?: number;
  /** In seconds. Shorter clips come out as smeared color. */
  shortest?: number;
  fps?: number;
  /** Makes clean pictures only at its full size, so there is no quicker, smaller choice. */
  fullSize?: boolean;
  /** The size of the pictures it learned from, when that isn't 1024. */
  side?: number; square?: boolean;
  /** Text it wants around each line. */
  wrap?: [string, string];
  /** Someone has made something real with it in LocAI. */
  tested?: boolean;
  /** Not offered yet, because its results aren't good enough. LOCAI_HELD=1 shows it for testing. */
  held?: boolean;
}
export type Maker = Listed & { vram: number; ram: number };

const GB = 1073741824;
const total = (m: Listed) => m.files.reduce((s, f) => s + f.size, 0) / GB, largest = (m: Listed) => Math.max(...m.files.map((f) => f.size)) / GB;
// Pictures and video move one part at a time to the card, so the largest part decides. Sound models are there as a whole.
const card = (m: Listed) => Math.ceil(m.program === "audio" ? total(m) * 1.1 + 1.5 : largest(m) + (m.kind === "video" ? 3 : 2));
export const makers: Maker[] = listed.map((m) => ({ ...m, fullSize: m.fullSize || !!m.side, vram: m.processor ? 0 : m.vram ?? card(m), ram: m.ram ?? Math.ceil(total(m) * (m.program === "audio" ? 1.2 : 1) + (m.processor ? 2 : 4)) }));

export const programs: Record<Program, { name: string; license: string; page: string; repo: string; exe: string }> = {
  pictures: { name: "stable-diffusion.cpp", license: "MIT", page: "https://github.com/leejet/stable-diffusion.cpp", repo: "leejet/stable-diffusion.cpp", exe: "sd-cli" },
  audio: { name: "audio.cpp", license: "Apache-2.0", page: "https://github.com/0xShug0/audio.cpp", repo: "0xShug0/audio.cpp", exe: "audiocpp_cli" },
};

/** Release files that suit this computer, best first. The plain sound builds can use instructions many processors lack, so only portable ones are listed. */
export function programBuilds(p: Program, hw: Hardware, wanted: string): { variant: string; main: RegExp; extra?: RegExp }[] {
  const { platform } = hw, win = platform === "win32";
  if (platform === "darwin") return [{ variant: "metal", main: p === "pictures" ? /-bin-Darwin-macOS-[\d.]+-arm64\.zip$/ : /-bin-macos-arm64-metal\.tar\.gz$/ }];
  const cpu = { variant: "cpu", main: p === "pictures" ? (win ? /-bin-win-cpu-x64\.zip$/ : /-bin-Linux-Ubuntu-[\d.]+-x86_64\.zip$/) : win ? /-bin-windows-x64-cpu-portable\.zip$/ : /-bin-ubuntu-x64-cpu-portable\.tar\.gz$/ };
  const vulkan = { variant: "vulkan", main: p === "pictures" ? (win ? /-bin-win-vulkan-x64\.zip$/ : /-bin-Linux-Ubuntu-[\d.]+-x86_64-vulkan\.zip$/) : win ? /-bin-windows-x64-vulkan-portable\.zip$/ : /-bin-ubuntu-x64-vulkan-portable\.tar\.gz$/ };
  const cuda = { variant: "cuda", main: p === "pictures" ? /-bin-win-cuda([\d.]+)-x64\.zip$/ : /-bin-windows-x64-cuda([\d.]+)\.zip$/, extra: p === "pictures" ? /^cudart-sd-bin-win-cu([\d.]+)-x64\.zip$/ : /-cudart-windows-x64-cuda([\d.]+)\.zip$/ };
  if (wanted === "cpu") return [cpu];
  if (wanted === "vulkan") return [vulkan, cpu];
  if (win && (wanted === "cuda" || hw.gpus.some((g) => g.vendor === "nvidia"))) return [cuda, vulkan, cpu];
  return hw.gpus.length ? [vulkan, cpu] : [cpu];
}

export type Level = "good" | "fair" | "poor";
export interface Suits { level: Level; word: string; text: string }
/** Says plainly how a model would do on this computer: green when it works well, yellow when it works with trouble, red when it is too much. */
export function suits(m: Maker, hw: Hardware): Suits {
  const has = Math.max(0, ...hw.gpus.filter((g) => g.vendor !== "intel" || g.total > 4e9).map((g) => g.total)) / GB, ram = hw.ram / GB, r = Math.round;
  const good = (text: string): Suits => ({ level: "good", word: "Works well", text }), fair = (word: string, text: string): Suits => ({ level: "fair", word, text }), poor = (word: string, text: string): Suits => ({ level: "poor", word, text });
  const mine = has >= 1 ? `This computer has a graphics card with ${r(has)} GB, and ${r(ram)} GB of memory.` : `This computer has ${r(ram)} GB of memory and no graphics card that can help.`;
  if (m.processor) {
    if (ram < m.ram * 0.9) return poor("Too large", `It needs about ${m.ram} GB of memory, and this computer has ${r(ram)} GB.`);
    if (total(m) > 2.5) return fair("Slow", `It fits: it needs about ${m.ram} GB of memory and you have ${r(ram)} GB. It runs on the processor, so expect it to take longer than the recording itself.`);
    return good(`It is small enough to run on any processor, without a graphics card. It needs about ${m.ram} GB of memory, and you have ${r(ram)} GB.`);
  }
  // While one part works on the card, the others wait in main memory.
  const waiting = m.program === "pictures" ? Math.ceil(total(m) + 4) : 6, holds = ram >= waiting * 0.9;
  if (has >= m.vram * 0.95) {
    if (holds) return good(`It fits on your graphics card. It wants ${m.vram} GB of graphics memory, and you have ${r(has)} GB.`);
    return ram >= waiting * 0.6 ? fair("Tight on memory", `Your graphics card is large enough, but its parts also need about ${waiting} GB of main memory and you have ${r(ram)} GB. Close other programs first, and expect waiting.`)
      : poor("Too large", `Your graphics card is large enough, but its parts also need about ${waiting} GB of main memory, and you have only ${r(ram)} GB.`);
  }
  if (has >= 3.5 && has >= m.vram * 0.5 && holds) return fair("Slow, may fail", `It wants ${m.vram} GB of graphics memory and your card has ${r(has)} GB. Part of it has to run from main memory, so it will be slow and can run out of memory.`);
  if (ram < m.ram * 0.9) return poor("Too large", `It wants ${m.vram} GB of graphics memory, or ${m.ram} GB of main memory without a card. ${mine}`);
  if (has >= 3.5) return poor("Too large", `It wants ${m.vram} GB of graphics memory, which is about ${r((m.vram / has) * 10) / 10} times what you have. ${mine}`);
  if (m.kind === "video") return poor("Takes hours", `It fits in memory, but without a graphics card a few seconds of video take hours. It wants a card with ${m.vram} GB.`);
  if (m.kind === "image") {
    // Measured on a processor: about half a minute for each step and GB, at normal size.
    const at = (flag: string) => Number(m.run.match(new RegExp(`${flag} ([\\d.]+)`))?.[1] || 1), work = at("--steps") * (at("--cfg-scale") > 1 ? 2 : 1) * (m.files[0].size / GB) * ((m.side || 1024) / 1024) ** 2;
    return work > 90 ? poor("Takes hours", `It fits in memory, but without a graphics card one picture can take an hour or more. It wants a card with ${m.vram} GB.`) : fair("Slow", `It fits in memory, but without a graphics card one picture takes many minutes. It works best on a card with ${m.vram} GB.`);
  }
  return fair("Slow", m.kind === "speech" ? "It fits in memory, but without a graphics card it takes several times as long as the speech lasts." : "It fits in memory, but without a graphics card it can take up to an hour.");
}
export const needsText = (m: Maker) => (m.processor ? "No graphics card needed" : `Best with ${m.vram} GB of graphics memory or more`);

/** Why a well known model has no Get button. */
export type Block = "cloud" | "gone" | "program" | "voice" | "person" | "terms";
export const blocks: Record<Block, { word: string; text: string }> = {
  cloud: { word: "Online only", text: "It can't run on any home computer, because its maker never gave it out. You can only use it over the internet, on its maker's own computers. LocAI keeps everything on yours, so it doesn't connect to it." },
  gone: { word: "Closed", text: "Its maker has shut it down, and it was never given out to run at home." },
  program: { word: "Can't run here yet", text: "You can download it from its maker, but the programs LocAI uses can't run it yet." },
  voice: { word: "Needs a voice recording", text: "It speaks only by copying the voice in a recording. LocAI leaves that out on purpose, because it makes it easy to imitate a real person." },
  person: { word: "Left out", text: "Its voices are copies of real people, so LocAI leaves it out on purpose." },
  terms: { word: "Not offered", text: "Its license gives no rights in the United States, the European Union, the United Kingdom or South Korea, so LocAI doesn't offer it to everyone." },
};
