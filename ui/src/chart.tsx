import { useMemo, useRef, useState } from "react";

export interface Series { name: string; color: string; points: [number, number][]; dots?: boolean }
export const nice = (lo: number, hi: number, n = 4) => {
  const raw = (hi - lo || Math.abs(hi) || 1) / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(v);
  return out;
};
const fmt = (n: number) => (n === 0 ? "0" : Math.abs(n) < 0.001 || Math.abs(n) >= 1e5 ? n.toExponential(1) : String(Number(n.toPrecision(3))));
export const smooth = (p: [number, number][], k: number) => { let s = p[0]?.[1] ?? 0; return p.map(([x, y]) => [x, (s = s * k + y * (1 - k))] as [number, number]); };

export function LineChart({ title, series, log }: { title: string; series: Series[]; log?: boolean }) {
  const [at, setAt] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const W = 560, H = 210, L = 52, R = 12, T = 10, B = 26;
  const live = series.map((s) => ({ ...s, points: log ? s.points.filter((p) => p[1] > 0) : s.points })).filter((s) => s.points.length);
  const v = useMemo(() => {
    const xs = live.flatMap((s) => s.points.map((p) => p[0])), ys = live.flatMap((s) => s.points.map((p) => (log ? Math.log10(p[1]) : p[1])));
    if (!xs.length) return null;
    const lo = (a: number[]) => a.reduce((m, x) => Math.min(m, x), Infinity), hi = (a: number[]) => a.reduce((m, x) => Math.max(m, x), -Infinity);
    const x0 = lo(xs), x1 = Math.max(hi(xs), x0 + 1);
    let y0 = log ? lo(ys) : Math.min(0, lo(ys)), y1 = hi(ys);
    if (y1 - y0 < 1e-12) y1 = y0 + (Math.abs(y0) || 1);
    return { x0, x1, y0, y1 };
  }, [series, log]);
  if (!v) return <figure className="chart"><figcaption>{title}</figcaption><p className="muted">Waiting for the first numbers.</p></figure>;
  const X = (x: number) => L + ((x - v.x0) / (v.x1 - v.x0)) * (W - L - R);
  const Y = (y: number) => H - B - (((log ? Math.log10(y) : y) - v.y0) / (v.y1 - v.y0)) * (H - T - B);
  const near = (s: Series, x: number) => s.points.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a));
  const picks = at === null ? [] : live.map((s) => ({ s, p: near(s, at) }));
  const ticks = nice(v.y0, v.y1).map((t) => (log ? 10 ** t : t));
  return <figure className="chart">
    <figcaption>{title}{live.length > 1 && <span className="legend">{live.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</span>}</figcaption>
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${live.map((s) => `${s.name} is now ${fmt(s.points.at(-1)![1])}`).join(". ")}`}
      onMouseLeave={() => setAt(null)} onMouseMove={(e) => { const b = ref.current!.getBoundingClientRect(); setAt(v.x0 + (((e.clientX - b.left) / b.width) * W - L) / (W - L - R) * (v.x1 - v.x0)); }}>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} className="grid" /><text x={L - 8} y={Y(t) + 4} textAnchor="end">{fmt(t)}</text></g>)}
      {nice(v.x0, v.x1, 5).filter(Number.isInteger).map((t) => <text key={t} x={X(t)} y={H - 6} textAnchor="middle">{t}</text>)}
      {live.map((s) => <g key={s.name}><polyline fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" points={s.points.map((p) => `${X(p[0])},${Y(p[1])}`).join(" ")} />{(s.dots || s.points.length === 1) && s.points.map((p) => <circle key={p[0]} cx={X(p[0])} cy={Y(p[1])} r="4" fill={s.color} className="dot" />)}</g>)}
      {picks.length > 0 && <line x1={X(picks[0].p[0])} x2={X(picks[0].p[0])} y1={T} y2={H - B} className="cross" />}
      {picks.map(({ s, p }) => <circle key={s.name} cx={X(p[0])} cy={Y(p[1])} r="4.5" fill={s.color} className="dot" />)}
    </svg>
    <div className="tip">{picks.length ? <>Step {picks[0].p[0]}{picks.map(({ s, p }) => <span key={s.name}>{s.name} <b>{fmt(p[1])}</b></span>)}</> : live.map((s) => <span key={s.name}>{s.name} now <b>{fmt(s.points.at(-1)![1])}</b></span>)}</div>
  </figure>;
}
