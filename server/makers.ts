// The models that make pictures, video and sound. Each entry says what it costs before anything is downloaded.
import type { Hardware } from "./hardware.ts";

export type Kind = "image" | "video" | "speech" | "music" | "sound" | "listen";
export type Program = "pictures" | "audio";
export interface MakerFile { role: string; repo: string; path: string; size: number }
export interface Voice { id: string; name: string; language: string }
export interface Maker {
  id: string; kind: Kind; name: string; by: string; about: string; license: string; page: string; program: Program;
  /** Graphics memory for comfortable use, and main memory without a card, in GB. */
  vram: number; ram: number;
  /** What to expect without a suitable graphics card. */
  slow: string;
  files: MakerFile[];
  /** Whether it can start from a picture: change it, or bring it to life. */
  from?: boolean;
  /** Always runs on the processor, because it is small enough. */
  processor?: boolean;
  /** The voice is described in words. */
  describe?: boolean;
  voices?: Voice[];
  longest?: number;
  /** In seconds. Shorter clips come out as smeared color. */
  shortest?: number;
  /** Makes clean pictures only at its full size, so there is no quicker, smaller choice. */
  fullSize?: boolean;
  /** Not offered yet, because its results aren't good enough. LOCAI_HELD=1 shows it for testing. */
  held?: boolean;
}

const qwen = { role: "llm", repo: "unsloth/Qwen3-4B-GGUF", path: "Qwen3-4B-Q4_K_M.gguf", size: 2497281312 };
const umt5 = { role: "t5xxl", repo: "city96/umt5-xxl-encoder-gguf", path: "umt5-xxl-encoder-Q5_K_M.gguf", size: 4145878880 };
const sound = "audio-cpp/audio.cpp-gguf";

// Left out on purpose: voices that share a name with another company's voices, and the French one, which was made from one real person.
const languages: Record<string, [string, string]> = { a: ["en-us", "American English"], b: ["en-gb", "British English"], e: ["es", "Spanish"], h: ["hi", "Hindi"], i: ["it", "Italian"], p: ["pt-br", "Brazilian Portuguese"], z: ["zh", "Mandarin Chinese"] };
const packs = "af_heart af_bella af_nicole af_sarah am_michael am_adam bf_emma bf_isabella bf_alice bf_lily bm_george bm_lewis bm_daniel ef_dora em_alex hf_alpha hf_beta hm_omega hm_psi if_sara im_nicola pf_dora pm_alex zf_xiaobei zf_xiaoni zf_xiaoxiao zf_xiaoyi zm_yunjian zm_yunxi zm_yunxia zm_yunyang".split(" ");
const voices: Voice[] = packs.map((id) => ({ id, name: `${languages[id[0]][1]}, ${id[1] === "f" ? "woman" : "man"} ${packs.filter((p) => p.slice(0, 2) === id.slice(0, 2)).indexOf(id) + 1}`, language: languages[id[0]][0] }));

export const makers: Maker[] = [
  {
    id: "flux2-klein", kind: "image", name: "FLUX.2 klein 4B", by: "Black Forest Labs", license: "Apache-2.0", page: "https://huggingface.co/black-forest-labs/FLUX.2-klein-4B", program: "pictures", from: true,
    about: "Makes pictures in four steps and can change a picture you give it.", vram: 6, ram: 12, slow: "Without a graphics card, one picture takes several minutes.",
    files: [{ role: "diffusion-model", repo: "leejet/FLUX.2-klein-4B-GGUF", path: "flux-2-klein-4b-Q4_0.gguf", size: 2460378560 }, qwen, { role: "vae", repo: "black-forest-labs/FLUX.2-small-decoder", path: "full_encoder_small_decoder.safetensors", size: 249519092 }],
  },
  {
    id: "z-image-turbo", kind: "image", name: "Z-Image Turbo", by: "Tongyi Lab", license: "Apache-2.0", page: "https://huggingface.co/Tongyi-MAI/Z-Image-Turbo", program: "pictures",
    about: "More detail, and better at writing words inside a picture. It can't change existing pictures.", vram: 6, ram: 14, slow: "Without a graphics card, one picture takes many minutes.",
    files: [{ role: "diffusion-model", repo: "leejet/Z-Image-Turbo-GGUF", path: "z_image_turbo-Q4_K.gguf", size: 3864250304 }, qwen, { role: "vae", repo: "Comfy-Org/z_image_turbo", path: "split_files/vae/ae.safetensors", size: 335304388 }],
  },
  {
    id: "fastwan-5b", kind: "video", name: "FastWan 2.2 5B", by: "FastVideo and Wan", license: "Apache-2.0", page: "https://huggingface.co/FastVideo/FastWan2.2-TI2V-5B-FullAttn-Diffusers", program: "pictures", from: true, shortest: 2, longest: 5, fullSize: true,
    about: "Makes short silent clips from words, or brings a picture to life. Quicker than most, because it needs only three steps.", vram: 8, ram: 24, slow: "A graphics card with 8 GB or more is close to a must. Without one, a few seconds of video can take hours.",
    files: [{ role: "diffusion-model", repo: "Green-Sky/FastWan2.2-TI2V-5B-FullAttn-GGUF", path: "FastWan2.2-TI2V-5B-q6_k.gguf", size: 4210247200 }, umt5, { role: "vae", repo: "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", path: "split_files/vae/wan2.2_vae.safetensors", size: 1409400960 }],
  },
  {
    id: "wan-1.3b", kind: "video", name: "Wan 2.1 1.3B", by: "Wan", license: "Apache-2.0", page: "https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B", program: "pictures", longest: 5,
    about: "A smaller video model for silent clips from words only. Expect simple motion and soft detail.", vram: 6, ram: 16, slow: "Without a graphics card, a few seconds of video can take hours.",
    files: [{ role: "diffusion-model", repo: "Comfy-Org/Wan_2.1_ComfyUI_repackaged", path: "split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors", size: 2838303560 }, umt5, { role: "vae", repo: "Comfy-Org/Wan_2.1_ComfyUI_repackaged", path: "split_files/vae/wan_2.1_vae.safetensors", size: 253815318 }],
  },
  {
    id: "kokoro", kind: "speech", name: "Kokoro 82M", by: "hexgrad", license: "Apache-2.0", page: "https://huggingface.co/hexgrad/Kokoro-82M", program: "audio", processor: true, voices,
    about: "Reads text aloud in seven languages. Quick on any computer, with no graphics card.", vram: 0, ram: 4, slow: "",
    files: [{ role: "model", repo: sound, path: "Kokoro-82M-GGUF/kokoro-82m-q8_0.gguf", size: 189550976 }],
  },
  {
    id: "qwen3-voice", kind: "speech", name: "Qwen3 TTS VoiceDesign", by: "Qwen", license: "Apache-2.0", page: "https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign", program: "audio", describe: true,
    about: "Invents a voice from your description, such as age, mood and accent, then speaks in it.", vram: 6, ram: 10, slow: "Without a graphics card, it takes several times as long as the speech lasts.",
    files: [{ role: "model", repo: sound, path: "Qwen3-TTS-12Hz-1.7B-VoiceDesign-GGUF/qwen3-tts-12hz-1.7b-voicedesign-q8_0.gguf", size: 2817000064 }],
  },
  {
    id: "ace-step", kind: "music", name: "ACE-Step 1.5 Turbo", by: "ACE Studio and StepFun", license: "MIT", page: "https://huggingface.co/ACE-Step/Ace-Step1.5", program: "audio", longest: 240,
    about: "Makes songs and instrumental music, with sung lyrics if you write some.", vram: 8, ram: 16, slow: "Without a graphics card, a song takes many minutes.",
    files: [{ role: "model", repo: sound, path: "ACE-Step1.5-GGUF/turbo/ace-step-1.5-turbo-q8_0.gguf", size: 6185468096 }],
  },
  {
    id: "moss-sound", kind: "sound", name: "MOSS-SoundEffect v2", by: "OpenMOSS", license: "Apache-2.0", page: "https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect-v2.0", program: "audio", longest: 30,
    about: "Makes sound effects and background noise, up to 30 seconds. Describe the sound in English or Chinese.", vram: 6, ram: 12, slow: "Without a graphics card, one sound takes about half an hour, however short it is.",
    files: [{ role: "model", repo: sound, path: "MOSS-SoundEffect-v2-GGUF/moss-soundeffect-v2-q8_0.gguf", size: 4001175520 }],
  },
  {
    id: "parakeet", kind: "listen", name: "Parakeet TDT 0.6B v3", by: "NVIDIA", license: "CC BY 4.0", page: "https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3", program: "audio", processor: true,
    about: "Writes down speech in 25 European languages, English included, and tells them apart by itself. Very quick, even without a graphics card.", vram: 0, ram: 4, slow: "",
    files: [{ role: "model", repo: sound, path: "Parakeet-TDT-0.6B-v3-GGUF/parakeet-tdt-0.6b-v3-q8_0.gguf", size: 915735472 }],
  },
  {
    id: "qwen3-listen", kind: "listen", name: "Qwen3 ASR 0.6B", by: "Qwen", license: "Apache-2.0", page: "https://huggingface.co/Qwen/Qwen3-ASR-0.6B", program: "audio", processor: true,
    about: "Writes down speech in 30 languages, including Chinese, Japanese, Korean, Arabic and Hindi. Slower than Parakeet.", vram: 0, ram: 6, slow: "",
    files: [{ role: "model", repo: sound, path: "Qwen3-ASR-0.6B-GGUF/qwen3-asr-0.6b-q8_0.gguf", size: 1151279968 }],
  },
];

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

/** Says plainly how a model would do on this computer. */
export function suits(m: Maker, hw: Hardware): { level: "good" | "fair" | "poor"; text: string } {
  if (m.processor) return { level: "good", text: "Runs well on this computer" };
  const card = Math.max(0, ...hw.gpus.filter((g) => g.vendor !== "intel" || g.total > 4e9).map((g) => g.total)) / 1073741824, ram = hw.ram / 1073741824;
  if (card >= m.vram * 0.95) return { level: "good", text: `Suits your graphics card (${Math.round(card)} GB)` };
  if (ram < m.ram * 0.9) return { level: "poor", text: `Likely too much for this computer. It wants ${m.vram} GB of graphics memory, or ${m.ram} GB of main memory without it, and this computer has ${card >= 1 ? `${Math.round(card)} GB and ` : ""}${Math.round(ram)} GB.` };
  if (card >= 3.5) return { level: "fair", text: `Your graphics card has ${Math.round(card)} GB and this wants ${m.vram} GB. Expect it to be slow, and it may fail.` };
  return { level: m.kind === "video" ? "poor" : "fair", text: m.slow };
}
export const needsText = (m: Maker) => (m.processor ? "No graphics card needed" : `Best with ${m.vram} GB of graphics memory or more`);
