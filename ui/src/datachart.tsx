// Draws the charts that models make in a chat.
import { Copy, ImageDown } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { nice } from "./chart";
import { Icon, toast } from "./ui";

export interface DataChartSpec { type: "bar" | "stacked bar" | "line" | "area" | "pie" | "scatter"; title: string; labels: string[]; heading: string; series: { name: string; values: (number | null)[] }[]; unit?: string }
const W = 640, color = (i: number) => `var(--c${i + 1})`;
const withUnit = (s: string, u = "") => (!u ? s : /^[$€£¥₹₩]|^(US|CA|A)\$$/.test(u) ? (s[0] === "-" ? `-${u}${s.slice(1)}` : u + s) : /^[%°]/.test(u) ? s + u : `${s} ${u}`);
const full = (v: number | null, u?: string) => (v === null ? "No value" : withUnit(v.toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 }), u));
const brief = (v: number, u?: string) => withUnit((v || 0).toLocaleString(undefined, { notation: Math.abs(v) >= 1e4 ? "compact" : "standard", maximumFractionDigits: Math.abs(v) < 1 ? 3 : 1 }), u && u.length < 4 ? u : "");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plainNumber = (s: string) => /^-?\d+(\.\d+)?$/.test(s.trim());
/** A bar with a rounded end where the value is, and square corners on the baseline. */
function bar(x: number, y: number, w: number, h: number, end: "up" | "down" | "right" | "left" | "") {
  const r = Math.min(4, w / 2, h / 2), c = { up: [1, 1, 0, 0], down: [0, 0, 1, 1], right: [0, 1, 1, 0], left: [1, 0, 0, 1], "": [0, 0, 0, 0] }[end].map((k) => k * r);
  return `M${x + c[0]},${y}H${x + w - c[1]}Q${x + w},${y} ${x + w},${y + c[1]}V${y + h - c[2]}Q${x + w},${y + h} ${x + w - c[2]},${y + h}H${x + c[3]}Q${x},${y + h} ${x},${y + h - c[3]}V${y + c[0]}Q${x},${y} ${x + c[0]},${y}Z`;
}

/** Puts the drawing on a canvas with its title and legend, so the saved picture stands on its own. */
async function savePicture(svg: SVGSVGElement, c: DataChartSpec) {
  const copy = svg.cloneNode(true) as SVGSVGElement, from = [svg, ...svg.querySelectorAll("*")], to = [copy, ...copy.querySelectorAll("*")];
  from.forEach((n, i) => { const s = getComputedStyle(n); for (const k of ["fill", "stroke", "stroke-width", "font-size", "font-family", "font-weight", "opacity", "fill-opacity"]) (to[i] as SVGElement).style.setProperty(k, s.getPropertyValue(k)); });
  copy.querySelectorAll(".cross").forEach((n) => n.remove());
  const [, , w, h] = svg.getAttribute("viewBox")!.split(" ").map(Number), css = getComputedStyle(svg), ink = getComputedStyle(svg.closest("figure")!);
  copy.setAttribute("width", String(w)); copy.setAttribute("height", String(h));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await img.decode();
  const legend = c.series.length > 1, top = legend ? 66 : 44, k = 2, el = document.createElement("canvas"), g = el.getContext("2d")!;
  el.width = (w + 32) * k; el.height = (h + top + 16) * k; g.scale(k, k);
  g.fillStyle = ink.backgroundColor; g.fillRect(0, 0, w + 32, h + top + 16);
  g.fillStyle = ink.color; g.font = `600 17px ${ink.fontFamily}`; g.fillText(clip(c.title, 70), 16, 30);
  if (legend) { g.font = `13px ${ink.fontFamily}`; let x = 16; c.series.forEach((s, i) => { g.fillStyle = css.getPropertyValue(`--c${i + 1}`); g.fillRect(x, 45, 10, 10); g.fillStyle = ink.color; g.fillText(clip(s.name, 24), x + 15, 54); x += 31 + g.measureText(clip(s.name, 24)).width; }); }
  g.drawImage(img, 16, top, w, h);
  const a = document.createElement("a");
  a.href = el.toDataURL("image/png"); a.download = `${c.title.replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 60) || "Chart"}.png`; a.click();
}

export function DataChart({ c }: { c: DataChartSpec }) {
  const [at, setAt] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const { series, labels, type, unit } = c, n = labels.length, stacked = type === "stacked bar", bars = type === "bar" || stacked, pie = type === "pie";
  const sideways = bars && n <= 40 && series.length <= 4 && labels.some((l) => l.length > (n > 6 ? 9 : 16));
  // Lines and dots sit where their numbers are. Words are spread out evenly.
  const measured = !bars && !pie && labels.every(plainNumber), xs = labels.map((l, i) => (measured ? Number(l) : i));
  const thick = stacked || series.length === 1 ? 24 : Math.max(5, Math.min(24, (sideways ? 60 : (560 / n) * 0.76) / series.length)), wide = thick * (stacked ? 1 : series.length) + (stacked ? 0 : 2 * (series.length - 1));
  const totals = labels.map((_, i) => series.reduce((s, r) => { const v = r.values[i] ?? 0; return v > 0 ? { ...s, up: s.up + v } : { ...s, down: s.down + v }; }, { up: 0, down: 0 }));
  const all = stacked ? totals.flatMap((t) => [t.up, t.down]) : series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  let lo = Math.min(...all), hi = Math.max(...all);
  // Bars and areas show size by length, so they start at zero. Lines do too, unless the numbers sit far from it.
  if (bars || type === "area" || (type === "line" && lo > 0 && lo < hi * 0.6)) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  if (lo === hi) { hi = lo + (Math.abs(lo) || 1); if (lo < 0 && bars) { hi = 0; } }
  const steps = nice(lo, hi, 5), gap = steps.length > 1 ? steps[1] - steps[0] : hi - lo;
  if (hi > steps.at(-1)! + 1e-9) hi = steps.at(-1)! + gap;
  if (lo < steps[0] - 1e-9) lo = steps[0] - gap;
  const ticks = nice(lo, hi, 5);
  const L = sideways ? Math.min(210, 14 + Math.max(...labels.map((l) => Math.min(30, l.length))) * 6.6) : 16 + Math.max(...ticks.map((t) => brief(t, unit).length)) * 6.8, R = sideways ? 34 : 18, T = 12, B = sideways ? 26 : 28;
  const H = pie ? 230 : sideways ? T + B + n * (wide + 14) : 300;
  const V = (v: number) => (sideways ? L + ((v - lo) / (hi - lo)) * (W - L - R) : H - B - ((v - lo) / (hi - lo)) * (H - T - B));
  const x0 = Math.min(...xs), x1 = Math.max(...xs), pad = type === "scatter" ? 12 : 6;
  const slot = sideways ? (H - T - B) / n : (W - L - R) / n, X = (i: number) => (bars ? (sideways ? T : L) + slot * (i + 0.5) : x1 === x0 ? (L + W - R) / 2 : L + pad + ((xs[i] - x0) / (x1 - x0)) * (W - L - R - 2 * pad));
  const every = Math.max(1, Math.ceil(Math.max(...labels.map((l) => Math.min(14, l.length))) * 7.2 / ((W - L - R) / n) - 0.15));

  const find = (e: PointerEvent<SVGSVGElement>) => {
    const b = svg.current!.getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * W, py = ((e.clientY - b.top) / b.height) * H;
    if (bars) return setAt(Math.max(0, Math.min(n - 1, Math.floor(((sideways ? py - T : px - L)) / slot))));
    let best = 0, near = Infinity;
    labels.forEach((_, i) => { const d = type === "scatter" ? Math.min(...series.map((s) => (s.values[i] === null ? Infinity : Math.hypot(X(i) - px, V(s.values[i]!) - py)))) : Math.abs(X(i) - px); if (d < near) { near = d; best = i; } });
    setAt(best);
  };
  const key = (e: KeyboardEvent) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); setAt((a) => (a === null ? (d > 0 ? 0 : n - 1) : (a + d + n) % n)); } else if (e.key === "Escape") setAt(null); };
  const events = { ref: svg, tabIndex: 0, role: "img", "aria-label": `${c.title}. ${type} chart with ${n} ${n === 1 ? "row" : "rows"}. Use the arrow keys to read the values.`, onKeyDown: key, onPointerLeave: () => setAt(null), onBlur: () => setAt(null) } as const;
  const dim = (i: number) => (at !== null && at !== i ? 0.45 : 1);

  const total = pie ? series[0].values.reduce<number>((s, v) => s + (v || 0), 0) : 0;
  let turn = -Math.PI / 2;
  const slices = pie ? series[0].values.map((v) => { const a = turn, b = (turn += ((v || 0) / total) * Math.PI * 2 * 0.99999), p = (r: number, t: number) => `${115 + r * Math.cos(t)},${115 + r * Math.sin(t)}`, big = b - a > Math.PI ? 1 : 0; return `M${p(100, a)}A100,100 0 ${big} 1 ${p(100, b)}L${p(58, b)}A58,58 0 ${big} 0 ${p(58, a)}Z`; }) : [];
  const share = (v: number | null) => `${(((v || 0) / total) * 100).toFixed((v || 0) / total < 0.1 ? 1 : 0)}%`;

  return <figure className="chart data">
    <figcaption><span>{c.title}</span><span className="row"><Icon label="Copy the numbers" onClick={() => void navigator.clipboard.writeText([[c.heading, ...series.map((s) => s.name)], ...labels.map((l, i) => [l, ...series.map((s) => s.values[i] ?? "")])].map((r) => r.join("\t")).join("\n")).then(() => toast("Copied. You can paste them into a spreadsheet."))}><Copy size={15} /></Icon><Icon label="Save as a picture" onClick={() => void savePicture(svg.current!, c).catch(() => toast("The picture couldn't be made.", true))}><ImageDown size={16} /></Icon></span></figcaption>
    {series.length > 1 && <div className="legend">{series.map((s, i) => <span key={i}><i className={bars || type === "scatter" ? "box" : ""} style={{ background: color(i) }} />{s.name}</span>)}</div>}
    {type === "scatter" && c.heading && <div className="legend"><span>Across: {c.heading}</span>{series.length === 1 && <span>Up: {series[0].name}{unit && ` (${unit})`}</span>}</div>}
    {pie ? <svg viewBox={`0 0 ${W} ${Math.max(230, 20 + n * 28)}`} {...events}>
      {slices.map((d, i) => <path key={i} d={d} fill={color(i)} className="slice" opacity={dim(i)} onPointerEnter={() => setAt(i)} />)}
      <text x={115} y={111} textAnchor="middle" className="big">{brief(at === null ? total : series[0].values[at] || 0, unit)}</text><text x={115} y={131} textAnchor="middle">{at === null ? "Total" : clip(labels[at], 15)}</text>
      {labels.map((l, i) => <g key={i} onPointerEnter={() => setAt(i)} opacity={dim(i)}><rect x={250} y={14 + i * 28} width={W - 250} height={28} fill="transparent" /><rect x={256} y={23 + i * 28} width={10} height={10} rx={2} fill={color(i)} /><text x={276} y={33 + i * 28} className="ink">{clip(l, 30)}</text><text x={W - 74} y={33 + i * 28} textAnchor="end">{full(series[0].values[i], unit)}</text><text x={W - 10} y={33 + i * 28} textAnchor="end" className="ink">{share(series[0].values[i])}</text></g>)}
    </svg> : <svg viewBox={`0 0 ${W} ${H}`} {...events} onPointerMove={find}>
      {ticks.map((t) => sideways ? <g key={t}><line x1={V(t)} x2={V(t)} y1={T} y2={H - B} className={t === 0 ? "base" : "grid"} /><text x={V(t)} y={H - 8} textAnchor="middle">{brief(t, unit)}</text></g> : <g key={t}><line x1={L} x2={W - R} y1={V(t)} y2={V(t)} className={t === 0 ? "base" : "grid"} /><text x={L - 8} y={V(t) + 4} textAnchor="end">{brief(t, unit)}</text></g>)}
      {sideways ? labels.map((l, i) => <text key={i} x={L - 8} y={X(i) + 4} textAnchor="end" className="ink">{clip(l, 30)}</text>)
        : measured ? nice(x0, x1, 6).map((t) => <text key={t} x={L + pad + ((t - x0) / (x1 - x0 || 1)) * (W - L - R - 2 * pad)} y={H - 8} textAnchor="middle">{Number.isInteger(t) && t > 1500 && t < 2200 ? t : brief(t)}</text>)
        : labels.map((l, i) => i % every === 0 && <text key={i} x={X(i)} y={H - 8} textAnchor={bars || (i && i < n - 1) ? "middle" : i ? "end" : "start"}>{clip(l, 14)}</text>)}
      {bars && labels.map((_, i) => { let up = 0, down = 0; const last = { up: series.findLastIndex((s) => (s.values[i] ?? 0) > 0), down: series.findLastIndex((s) => (s.values[i] ?? 0) < 0) };
        return <g key={i} opacity={dim(i)}>{series.map((s, k) => { const v = s.values[i]; if (!v) return null; const from = stacked ? (v > 0 ? up : down) : 0; if (stacked) v > 0 ? (up += v) : (down += v);
          const a = V(from), b = V(from + v), end = !stacked || k === (v > 0 ? last.up : last.down), trim = stacked && !end ? 2 : 0, off = X(i) - wide / 2 + (stacked ? 0 : k * (thick + 2)), len = Math.max(1, Math.abs(b - a) - trim);
          return <path key={k} fill={color(k)} d={sideways ? bar(b > a ? a : a - len, off, len, thick, end ? (v > 0 ? "right" : "left") : "") : bar(off, b < a ? a - len : a, thick, len, end ? (v > 0 ? "up" : "down") : "")} />; })}</g>; })}
      {at !== null && (type === "line" || type === "area") && <line x1={X(at)} x2={X(at)} y1={T} y2={H - B} className="cross" />}
      {(type === "line" || type === "area") && series.map((s, k) => { const runs: number[][] = [[]]; [...labels.keys()].sort((a, b) => xs[a] - xs[b]).forEach((i) => (s.values[i] === null ? runs.push([]) : runs.at(-1)!.push(i)));
        return <g key={k}>{runs.filter((r) => r.length).map((r, j) => { const p = r.map((i) => `${X(i)},${V(s.values[i]!)}`); return <g key={j}>{type === "area" && <polygon points={`${X(r[0])},${V(Math.max(lo, 0))} ${p.join(" ")} ${X(r.at(-1)!)},${V(Math.max(lo, 0))}`} fill={color(k)} fillOpacity="0.1" stroke="none" />}<polyline points={p.join(" ")} fill="none" stroke={color(k)} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />{(n <= 12 || r.length === 1) && r.map((i) => <circle key={i} cx={X(i)} cy={V(s.values[i]!)} r="4" fill={color(k)} className="dot" />)}</g>; })}{at !== null && s.values[at] !== null && <circle cx={X(at)} cy={V(s.values[at]!)} r="5" fill={color(k)} className="dot" />}</g>; })}
      {type === "scatter" && series.map((s, k) => labels.map((_, i) => s.values[i] !== null && <circle key={`${k} ${i}`} cx={X(i)} cy={V(s.values[i]!)} r={at === i ? 6 : 4.5} fill={color(k)} className="dot" />))}
    </svg>}
    <div className="tip" aria-live="polite">{at !== null && at < n && !pie && <><b>{type === "scatter" && c.heading ? `${c.heading} ` : ""}{labels[at]}</b>{series.map((s, i) => <span key={i}><i style={{ background: color(i) }} /><b>{full(s.values[at], unit)}</b> {(series.length > 1 || type === "scatter") && s.name}</span>)}</>}{pie && at !== null && <span><b>{full(series[0].values[at], unit)}</b> {labels[at]}, {share(series[0].values[at])}</span>}</div>
    <details><summary>Show the numbers</summary><div className="numbers"><table><thead><tr><th>{c.heading}</th>{series.map((s, i) => <th key={i}>{s.name}{unit && ` (${unit})`}</th>)}</tr></thead><tbody>{labels.map((l, i) => <tr key={i}><td>{l}</td>{series.map((s, k) => <td key={k}>{full(s.values[i])}</td>)}</tr>)}</tbody></table></div></details>
  </figure>;
}
