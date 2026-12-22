// Turns touches into mouse actions. In touchpad mode a finger moves the pointer from where it is, like on a laptop. In touch
// mode the pointer goes to the finger.
export interface Point { id: number; x: number; y: number }
export interface Hands {
  /** Moves by a distance on the glass, in CSS pixels. */
  by(dx: number, dy: number): void;
  /** Goes to a place on the glass. */
  to(x: number, y: number): void;
  click(b: "left" | "right", times: 1 | 2): void;
  hold(down: boolean): void;
  scroll(dx: number, dy: number): void;
  zoom(k: number, x: number, y: number, dx: number, dy: number): void;
}
const NEAR = 9, TAP = 260, LONG = 550, TWICE = 220;

export class Gestures {
  mode: "touchpad" | "touch" = "touchpad";
  private points = new Map<number, Point>();
  private from = { x: 0, y: 0, at: 0 };
  private last = { x: 0, y: 0, gap: 0 };
  private state: "idle" | "press" | "move" | "drag" | "two" | "scroll" | "zoom" | "done" = "idle";
  private most = 0;
  private long = 0 as any; private tapped = 0 as any;
  private hands: Hands; private now: () => number;
  constructor(hands: Hands, now = () => performance.now()) { this.hands = hands; this.now = now; }

  private middle() { const p = [...this.points.values()], n = p.length || 1; const x = p.reduce((s, q) => s + q.x, 0) / n, y = p.reduce((s, q) => s + q.y, 0) / n; return { x, y, gap: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 }; }
  private quiet() { clearTimeout(this.long); this.long = 0; }

  down(p: Point) {
    this.points.set(p.id, p);
    this.most = Math.max(this.most, this.points.size);
    this.last = this.middle();
    if (this.points.size === 1) {
      this.state = "press"; this.most = 1;
      this.from = { x: p.x, y: p.y, at: this.now() };
      this.long = setTimeout(() => { if (this.state !== "press" || this.tapped) return; this.state = "done"; if (this.mode === "touch") this.hands.to(p.x, p.y); this.hands.click("right", 1); }, LONG);
    } else {
      this.quiet();
      if (this.state === "drag") this.hands.hold(false);
      if (this.state !== "scroll" && this.state !== "zoom") { this.from = { ...this.last, at: this.most > 2 ? 0 : this.from.at }; this.start = this.last.gap; this.state = "two"; }
    }
  }
  private start = 0;
  move(p: Point) {
    if (!this.points.has(p.id)) return;
    this.points.set(p.id, p);
    const m = this.middle(), dx = m.x - this.last.x, dy = m.y - this.last.y;
    if (this.state === "press") {
      if (Math.hypot(m.x - this.from.x, m.y - this.from.y) < NEAR) return;
      this.quiet();
      // A tap followed at once by a moving finger holds the button. In touch mode a moving finger always does.
      if (this.tapped || this.mode === "touch") { clearTimeout(this.tapped); this.tapped = 0; if (this.mode === "touch") this.hands.to(this.from.x, this.from.y); this.hands.hold(true); this.state = "drag"; }
      else this.state = "move";
    }
    if (this.state === "two") {
      if (Math.abs(m.gap - this.start) > 24) this.state = "zoom";
      else if (Math.hypot(m.x - this.from.x, m.y - this.from.y) > NEAR) this.state = "scroll";
      else return;
    }
    if (this.state === "move" || this.state === "drag") this.mode === "touch" ? this.hands.to(m.x, m.y) : this.hands.by(dx, dy);
    else if (this.state === "scroll") this.hands.scroll(dx, dy);
    else if (this.state === "zoom" && this.last.gap && m.gap) this.hands.zoom(m.gap / this.last.gap, m.x, m.y, dx, dy);
    this.last = m;
  }
  up(id: number) {
    if (!this.points.delete(id)) return;
    this.quiet();
    const quick = this.now() - this.from.at < TAP;
    if (this.points.size) { this.last = this.middle(); if (this.state === "two" && !quick) this.state = "done"; return; }
    if (this.state === "drag") this.hands.hold(false);
    else if (this.state === "two" && quick && this.most === 2) this.hands.click("right", 1);
    else if (this.state === "press" && quick) this.tap();
    else if (this.state === "press" && this.tapped) { clearTimeout(this.tapped); this.tapped = 0; this.hands.click("left", 1); }
    this.state = "idle"; this.most = 0;
  }
  private tap() {
    if (this.mode === "touch") { this.hands.to(this.from.x, this.from.y); return this.hands.click("left", 1); }
    if (this.tapped) { clearTimeout(this.tapped); this.tapped = 0; return this.hands.click("left", 2); }
    // Waits a moment, because a second touch turns this into a double click or a drag.
    this.tapped = setTimeout(() => { this.tapped = 0; if (this.state === "idle") this.hands.click("left", 1); else this.late(); }, TWICE);
  }
  /** The second finger came down and is resting. Its own tap or movement decides, so ask again shortly. */
  private late() { this.tapped = setTimeout(() => { this.tapped = 0; if (this.state !== "drag") this.hands.click("left", 1); }, TAP); }
  cancel() { this.quiet(); clearTimeout(this.tapped); this.tapped = 0; if (this.state === "drag") this.hands.hold(false); this.points.clear(); this.state = "idle"; this.most = 0; }
}

/** What changed in the typing box: how many characters to delete, and what to add. Phone keyboards rewrite whole words, so only the difference is sent. */
export function typed(before: string, after: string) {
  const a = [...before], b = [...after];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return { remove: a.length - i, add: b.slice(i).join("") };
}
