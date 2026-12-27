// Reads the header of a GGUF file without loading the weights.
import fs from "node:fs";

export interface GgufInfo {
  arch: string; name?: string; context?: number; layers?: number; experts?: number; quant?: string;
  template: boolean; tools: boolean; thinking: boolean; projector: boolean; embedding: boolean; params?: number;
  /** Why this file can't chat by itself, when it only goes with another model. */
  helper?: "adapter" | "draft";
}

const FILE_TYPES: Record<number, string> = {
  0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 7: "Q8_0", 8: "Q5_0", 9: "Q5_1", 10: "Q2_K", 11: "Q3_K_S", 12: "Q3_K_M", 13: "Q3_K_L",
  14: "Q4_K_S", 15: "Q4_K_M", 16: "Q5_K_S", 17: "Q5_K_M", 18: "Q6_K", 19: "IQ2_XXS", 20: "IQ2_XS", 21: "Q2_K_S", 22: "IQ3_XS", 23: "IQ3_XXS",
  24: "IQ1_S", 25: "IQ4_NL", 26: "IQ3_S", 27: "IQ3_M", 28: "IQ2_S", 29: "IQ2_M", 30: "IQ4_XS", 31: "IQ1_M", 32: "BF16", 36: "TQ1_0", 37: "TQ2_0",
};
const SIZES: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

class Reader {
  buf = Buffer.alloc(0);
  start = 0;
  pos = 0;
  fd: number;
  constructor(fd: number) { this.fd = fd; }
  need(n: number) {
    const off = this.pos - this.start;
    if (off >= 0 && off + n <= this.buf.length) { this.pos += n; return off; }
    const next = Buffer.alloc(Math.max(n, 1 << 20));
    const got = fs.readSync(this.fd, next, 0, next.length, this.pos);
    if (got < n) throw new Error("The file ends early.");
    this.buf = next.subarray(0, got);
    this.start = this.pos;
    this.pos += n;
    return 0;
  }
  u32() { const o = this.need(4); return this.buf.readUInt32LE(o); }
  u64() { const o = this.need(8); return Number(this.buf.readBigUInt64LE(o)); }
  str() { const n = this.u64(); if (n > 5e7) throw new Error("A text field is too long."); const o = this.need(n); return this.buf.toString("utf8", o, o + n); }
  skip(n: number) { this.pos += n; }
  value(type: number): any {
    if (type === 8) return this.str();
    if (type === 9) {
      const inner = this.u32(), count = this.u64();
      if (inner === 8) for (let i = 0; i < count; i++) this.skip(this.u64());
      else if (inner === 9) for (let i = 0; i < count; i++) this.value(9);
      else this.skip(count * SIZES[inner]);
      return count;
    }
    const size = SIZES[type];
    if (!size) throw new Error("Unknown value type.");
    const o = this.need(size), b = this.buf;
    switch (type) {
      case 0: return b.readUInt8(o); case 1: return b.readInt8(o); case 2: return b.readUInt16LE(o); case 3: return b.readInt16LE(o);
      case 4: return b.readUInt32LE(o); case 5: return b.readInt32LE(o); case 6: return b.readFloatLE(o); case 7: return b[o] !== 0;
      case 10: return Number(b.readBigUInt64LE(o)); case 11: return Number(b.readBigInt64LE(o)); default: return b.readDoubleLE(o);
    }
  }
}

export function readGguf(file: string): GgufInfo {
  const fd = fs.openSync(file, "r");
  try {
    const r = new Reader(fd);
    if (r.u32() !== 0x46554747) throw new Error("This is not a GGUF file.");
    if (r.u32() < 2) throw new Error("This GGUF version is too old.");
    r.u64();
    const count = r.u64();
    const kv: Record<string, any> = {};
    for (let i = 0; i < count; i++) {
      const key = r.str();
      kv[key] = r.value(r.u32());
    }
    const arch = String(kv["general.architecture"] || "unknown");
    const template = String(kv["tokenizer.chat_template"] || "");
    return {
      arch, name: kv["general.name"], context: kv[`${arch}.context_length`], layers: kv[`${arch}.block_count`], experts: kv[`${arch}.expert_count`] || undefined,
      quant: FILE_TYPES[kv["general.file_type"]], template: !!template, tools: /tool_call|tools/.test(template), thinking: /enable_thinking|<think>|thinking/.test(template),
      projector: arch === "clip" || kv["general.type"] === "mmproj", embedding: kv[`${arch}.pooling_type`] !== undefined && !template, params: kv["general.parameter_count"],
      helper: kv["general.type"] === "adapter" || kv["adapter.type"] !== undefined ? "adapter" : /^(dflash|eagle)/.test(arch) ? "draft" : undefined,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Files that go with another model and can't chat by themselves: picture readers, drafts that speed it up, and adapters.
 * "MTP" only counts at the start, because complete models carry it in their names too.
 */
export const isHelper = (file: string) => {
  const parts = file.split(/[\\/]/), name = parts.pop()!.replace(/\.gguf$/i, "");
  return /mmproj|imatrix|^(mtp|draft(er)?)[-_.]|(^|[-_.])(dflash\d?|dspark|eagle\d?|lilicorr)([-_.]|$)|[-_.](lora|adapter|draft(er)?)([-_.](f16|f32|bf16))?$/i.test(name) || parts.some((p) => /^(lora|loras|adapters?)$/i.test(p));
};

/**
 * Some gpt-oss files came without their chat format. The engine then takes one that this model never saw, and its thinking
 * ends up in the answer. All gpt-oss models share one format, so LocAI brings it along (python/gpt-oss.jinja).
 */
export const lacksFormat = (i?: Pick<GgufInfo, "arch" | "template">) => i?.arch === "gpt-oss" && !i.template;

/** The last one counts, because a name can also say what the model was made from, as in "bf16-Q4_K_M". */
export const quantFromName = (name: string) => [...name.matchAll(/(?:UD-)?(?:IQ\d_[A-Z0-9_]+|Q\d(?:_K(?:_[A-Z]+)?|_\d)|BF16|F16|F32|TQ\d_0)(?=[-.]|$)/gi)].at(-1)?.[0].toUpperCase();
