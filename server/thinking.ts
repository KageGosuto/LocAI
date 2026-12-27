// Keeps a model's thinking apart from its answer. The engine does this for most models. Some write their thinking into
// the answer all the same, between marks of their own. The interface uses this file too, so it needs nothing else.

const pairs: [string, string][] = [
  ...["think", "thinking", "thought", "reasoning", "seed:think"].map((t): [string, string] => [`<${t}>`, `</${t}>`]),
  ["[THINK]", "[/THINK]"], ["<|START_THINKING|>", "<|END_THINKING|>"], ["<|channel>thought", "<channel|>"], ["<|channel|>analysis<|message|>", "<|end|>"],
];
// Marks without any meaning for the reader. They only count before the answer begins.
const skipped = ["<|start|>assistant", "<|channel|>final<|message|>"];
const closing = pairs.map(([, close]) => close);
const marks = [...pairs.map(([open]) => open), ...skipped, ...closing];

/** Sorts an answer while it arrives. Only marks at the start count, so an answer can still write about them. */
export class ThinkReader {
  private buf = "";
  private close = "";
  private state: "start" | "thinking" | "answer" = "start";
  private begun = false;
  private marked = false;
  constructor(private onThinking: (s: string) => void, private onText: (s: string) => void, private implicit = false) {}

  push(s: string) { this.buf += s; while (this.step()); }
  end() {
    if (this.state === "thinking") this.think(this.buf); else if (this.marked ? this.buf.trim() : this.buf) this.onText(this.buf);
    this.buf = "";
  }
  private think(s: string) {
    const t = this.begun ? s : s.trimStart();
    if (t) { this.begun = true; this.onThinking(t); }
  }
  private step(): boolean {
    if (this.state === "answer") { if (this.buf) this.onText(this.buf); this.buf = ""; return false; }
    if (this.state === "thinking") {
      const at = this.buf.indexOf(this.close);
      if (at < 0) {
        // The end may hold the first letters of the closing mark.
        let keep = Math.min(this.close.length - 1, this.buf.length);
        while (keep && !this.close.startsWith(this.buf.slice(-keep))) keep--;
        this.think(this.buf.slice(0, this.buf.length - keep));
        this.buf = this.buf.slice(this.buf.length - keep);
        return false;
      }
      this.think(this.buf.slice(0, at).trimEnd());
      this.buf = this.buf.slice(at + this.close.length).trimStart();
      this.state = "start";
      return true;
    }
    const b = this.buf.trimStart();
    if (!b || marks.some((m) => m.length > b.length && m.startsWith(b))) return false;
    const pair = pairs.find(([open]) => b.startsWith(open)), skip = skipped.find((m) => b.startsWith(m)) ?? (this.implicit ? closing.find((m) => b.startsWith(m)) : undefined);
    if (pair) { this.close = pair[1]; if (this.begun) this.onThinking("\n\n"); this.begun = false; this.marked = true; this.state = "thinking"; this.buf = b.slice(pair[0].length); return true; }
    if (skip) { this.marked = true; this.buf = b.slice(skip.length).trimStart(); return true; }
    this.state = "answer";
    if (this.marked) this.buf = b;
    return true;
  }
}

/** Recover an implicit opening only during generation with a known thinking model. */
export function splitThinking(whole: string, implicit = false): { thinking: string; text: string } {
  let thinking = "", text = "";
  const r = new ThinkReader((s) => { thinking += s; }, (s) => { text += s; }, implicit);
  r.push(whole); r.end();
  if (thinking) return { thinking: thinking.trim(), text };
  const turn = text.match(/<\|end\|>\s*<\|start\|>assistant\s*<\|channel\|>final\s*<\|message\|>/);
  if (turn && !text.slice(0, turn.index).includes("<|start|>")) return { thinking: text.slice(0, turn.index).trim(), text: text.slice(turn.index! + turn[0].length).trimStart() };
  if (!implicit) return { thinking: "", text };
  // A lone closing tag in prose is ambiguous. Only accept the blank-line answer separator.
  const end = text.match(/^(?:<\/(?:think|thinking|thought|reasoning|seed:think)>|\[\/THINK\])[ \t]*(?=\r?\n[ \t]*\r?\n)/m);
  if (end) {
    const before = text.slice(0, end.index), open = pairs.find(([, close]) => end[0].startsWith(close))![0];
    // An answer about these marks shows both of them, or has them in a code block.
    if (!before.includes(open) && !/(?:^|\n)[ \t]*(?:```|~~~)/.test(before) && !before.trimEnd().endsWith(":")) return { thinking: before.trim(), text: text.slice(end.index! + end[0].length).trimStart() };
  }
  return { thinking: "", text };
}
