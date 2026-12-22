// Turns the numbers a model gives into a chart that the chat can draw.
import { AppError } from "./core.ts";
import { toRows } from "./office.ts";
import type { ToolSpec } from "./tools.ts";

export const chartTypes = ["bar", "stacked bar", "line", "area", "pie", "scatter"] as const;
export interface Chart { type: (typeof chartTypes)[number]; title: string; labels: string[]; heading: string; series: { name: string; values: (number | null)[] }[]; unit?: string }

const str = (description: string) => ({ type: "string", description });
const wants = /\b(charts?|graphs?|plot(s|ted|ting)?|histogram|visuali[sz]e|visuali[sz]ation|trend|pie|scatter)\b|diagram|gr[aá]fic|graphique|gr[aá]fico|wykres|график|图表|グラフ|차트/i;
export const chartTools: ToolSpec[] = [
  { name: "create_chart", label: "Draw a chart", kind: "show", hint: wants, description: "Draw a chart in the chat from numbers you give. The user sees it straight away and can save it as a picture.", parameters: { type: "object", properties: {
    type: { type: "string", enum: chartTypes, description: "bar to compare, line for change over time, pie for parts of a whole, scatter for two measures" },
    title: str("What the chart shows"),
    data: str("The numbers as CSV, headings first. The first column holds the labels, or the x values for a scatter chart. Each other column is one series. Example:\nMonth,Sales\nJan,120\nFeb,135"),
    unit: str("Unit of the numbers, such as $, % or km") }, required: ["type", "title", "data"] } },
];

/** Reads numbers the way people write them: 1,200 or $3.5k or 45%. */
export function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").trim().replace(/[\s\u00a0\u202f']/g, "").replace(/^\((.*)\)$/, "-$1");
  const m = s.match(/^([-+−]?)[^\d.,+-−]*([-+−]?)([\d.,]+(?:e[-+]?\d+)?)([kmb](?![a-z]))?[^\d]*$/i);
  if (!m) return null;
  s = m[3];
  const comma = s.lastIndexOf(","), dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (comma >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  else if (s.split(".").length > 2) s = s.replace(/\./g, "");
  const n = Number(s) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[4] || "").toLowerCase()] ?? 1);
  return Number.isFinite(n) ? (/[-−]/.test(m[1] + m[2]) ? -n : n) : null;
}

export function readChart(a: any): Chart {
  const said = String(a.type || "bar").toLowerCase().replace(/[_-]/g, " "), type = chartTypes.find((t) => t === said) || (/stack/.test(said) ? "stacked bar" : chartTypes.find((t) => said.includes(t))) || (/donut|doughnut/.test(said) ? "pie" : /column|hist/.test(said) ? "bar" : /point|bubble/.test(said) ? "scatter" : null);
  if (!type) throw new AppError(`There is no chart type called ${a.type}. Use one of: ${chartTypes.join(", ")}.`);
  let given = a.data ?? a.values;
  // Some models answer in the shape of a charting library.
  if (typeof given === "string" && /^\s*\{/.test(given)) try { given = JSON.parse(given); } catch { /* Read as text below. */ }
  // Others give each column as a list under its heading.
  const lists = given && typeof given === "object" && !Array.isArray(given) && !given.datasets ? Object.entries<any>(given) : [];
  if (lists.length > 1 && lists.every(([, v]) => Array.isArray(v) && v.every((x: any) => typeof x !== "object"))) given = [lists.map(([k]) => k), ...lists[0][1].map((_: any, i: number) => lists.map(([, v]) => v[i] ?? ""))];
  if (given && typeof given === "object" && !Array.isArray(given)) given = Array.isArray(given.datasets) ? [["", ...given.datasets.map((d: any, i: number) => d.label ?? `Series ${i + 1}`)], ...(given.labels || []).map((l: any, i: number) => [l, ...given.datasets.map((d: any) => d.data?.[i])])] : [["", String(a.title || "Value")], ...Object.entries(given)];
  if (given === undefined || given === "") throw new AppError('The call is missing "data". Give the numbers as CSV, headings first.');
  let rows = toRows(given).map((r) => r.map((c) => (typeof c === "string" ? c.trim() : c))).filter((r) => r.some((c) => c !== "" && c !== null && c !== undefined));
  if (!rows.length) throw new AppError("There are no numbers to draw.");
  // Without headings the first row already holds numbers.
  const bare = rows[0].slice(1).length > 0 && rows[0].slice(1).every((c) => toNumber(c) !== null && !/^(19|20)\d\d$/.test(String(c)));
  if (bare) rows = [["", ...rows[0].slice(1).map((_, i) => (i ? `Series ${i + 1}` : String(a.title || "Value")))], ...rows];
  if (rows[0].length === 1) rows = rows.map((r, i) => [i ? String(i) : "", r[0]]);
  const [head, ...body] = rows;
  if (!body.length) throw new AppError("The data has headings but no rows below them.");
  if (body.length > 500) throw new AppError(`That is ${body.length} rows. A chart takes at most 500, so group the numbers first.`);
  const cols = head.slice(1).map((name, i) => ({ name: String(name || `Series ${i + 1}`), values: body.map((r) => toNumber(r[i + 1])) })).filter((s) => s.values.some((v) => v !== null));
  if (!cols.length) throw new AppError("No numbers were found after the first column. The first column holds labels, and each other column holds numbers.");
  const most = type === "scatter" ? 3 : type === "pie" ? 1 : 8;
  if (cols.length > most) throw new AppError(type === "pie" ? "A pie chart shows one column of numbers. Leave out the others, or use a bar chart." : `A ${type} chart shows at most ${most} columns of numbers. Leave some out, or make two charts.`);
  let labels = body.map((r) => String(r[0] ?? ""));
  if (type === "scatter" && labels.some((l) => toNumber(l) === null)) throw new AppError("The first column of a scatter chart must hold numbers.");
  if (type === "pie") {
    if (cols[0].values.some((v) => (v ?? 0) < 0)) throw new AppError("A pie chart can't show negative numbers. Use a bar chart.");
    if (!cols[0].values.some((v) => v)) throw new AppError("Every number is zero, so there is nothing to draw.");
    const parts = labels.map((l, i) => ({ l, v: cols[0].values[i] || 0 })).filter((p) => p.v > 0).sort((x, y) => y.v - x.v);
    const kept = parts.length > 7 ? [...parts.slice(0, 6), { l: "Other", v: parts.slice(6).reduce((s, p) => s + p.v, 0) }] : parts;
    labels = kept.map((p) => p.l); cols[0].values = kept.map((p) => p.v);
  }
  return { type, title: String(a.title || cols.map((c) => c.name).join(", ")).slice(0, 160), labels, heading: String(head[0] ?? ""), series: cols, ...(a.unit ? { unit: String(a.unit).trim().slice(0, 16) } : {}) };
}
