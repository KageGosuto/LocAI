// Word, Excel, PowerPoint and PDF files. Models write Markdown or rows, and this turns them into real files, and back into text.
import fs from "node:fs";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { lexer, marked } from "marked";
import { AppError } from "./core.ts";
import { decode } from "./tools.ts";

const x = (s: unknown) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = "http://schemas.openxmlformats.org", REL = `${NS}/officeDocument/2006/relationships`;
const pack = (files: Record<string, string | Buffer>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : new Uint8Array(v)]))));
const rels = (list: [string, string, string, boolean?][]) => `${head}<Relationships xmlns="${NS}/package/2006/relationships">${list.map(([id, type, to, out]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${x(to)}"${out ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;
const types = (list: [string, string][], pictures = false) => `${head}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${pictures ? '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>' : ""}${list.map(([p, t]) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join("")}</Types>`;

interface Run { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; link?: string; picture?: string }
/** Flattens Markdown's nested marks into runs of text that each have one look. */
function runs(tokens: any[] = [], look: Omit<Run, "text"> = {}): Run[] {
  return tokens.flatMap((t): Run[] => {
    if (t.type === "strong") return runs(t.tokens, { ...look, bold: true });
    if (t.type === "em") return runs(t.tokens, { ...look, italic: true });
    if (t.type === "del") return runs(t.tokens, { ...look, strike: true });
    if (t.type === "link") return runs(t.tokens, { ...look, link: /^(https?:|mailto:)/i.test(t.href) ? t.href : undefined });
    if (t.type === "codespan") return [{ ...look, text: decode(t.text), code: true }];
    if (t.type === "br") return [{ ...look, text: "\n" }];
    if (t.type === "image") return [{ ...look, text: t.text || "", picture: t.href }];
    if (t.tokens) return runs(t.tokens, look);
    return [{ ...look, text: decode(t.text ?? t.raw ?? "") }];
  });
}
const words = (tokens: any[]) => runs(tokens).map((r) => r.text).join("");
export interface Picture { data: Buffer; ext: "png" | "jpg"; w: number; h: number }
/** Reads the size of a PNG or JPEG, or returns null when it is neither. */
export function picture(data: Buffer): Picture | null {
  if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47) return { data, ext: "png", w: data.readUInt32BE(16), h: data.readUInt32BE(20) };
  if (data[0] !== 0xff || data[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < data.length && data[i] === 0xff; i += 2 + data.readUInt16BE(i + 2)) if (data[i + 1] >= 0xc0 && data[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(data[i + 1])) return { data, ext: "jpg", h: data.readUInt16BE(i + 5), w: data.readUInt16BE(i + 7) };
  return null;
}
type Pictures = (ref: string) => Buffer | null;

// Word
export function makeWord(markdown: string, title: string, find: Pictures = () => null) {
  const links: [string, string, string, boolean?][] = [["rId1", "styles", "styles.xml"], ["rId2", "numbering", "numbering.xml"]], media: Record<string, Buffer> = {};
  const rel = (type: string, to: string, out = false) => { const id = `rId${links.length + 1}`; links.push([id, type, to, out]); return id; };
  let lists = 0, shapes = 0;
  const numbered: number[] = [];
  const drawing = (p: Picture, about: string) => {
    const name = `media/image${++shapes}.${p.ext}`, k = Math.min(1, 6.2 / (p.w / 96), 8 / (p.h / 96)), w = Math.round((p.w / 96) * k * 914400), h = Math.round((p.h / 96) * k * 914400), id = rel("image", name);
    media[`word/${name}`] = p.data;
    return `<w:r><w:drawing><wp:inline><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${shapes}" name="Picture ${shapes}" descr="${x(about)}"/><a:graphic xmlns:a="${NS}/drawingml/2006/main"><a:graphicData uri="${NS}/drawingml/2006/picture"><pic:pic xmlns:pic="${NS}/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${shapes}" name="Picture ${shapes}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  const line = (list: Run[], bold = false) => list.map((r) => {
    const p = r.picture && picture(find(r.picture) || Buffer.alloc(0));
    if (p) return drawing(p, r.text);
    const look = `${r.link ? '<w:rStyle w:val="Hyperlink"/>' : ""}${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ""}${r.bold || bold ? "<w:b/>" : ""}${r.italic ? "<w:i/>" : ""}${r.strike ? "<w:strike/>" : ""}`;
    const text = r.text.split("\n").map((s) => `<w:t xml:space="preserve">${x(s)}</w:t>`).join("<w:br/>"), run = `<w:r>${look && `<w:rPr>${look}</w:rPr>`}${text}</w:r>`;
    return r.link ? `<w:hyperlink r:id="${rel("hyperlink", r.link, true)}">${run}</w:hyperlink>` : run;
  }).join("");
  const para = (inner: string, style = "", extra = "") => `<w:p>${style || extra ? `<w:pPr>${style && `<w:pStyle w:val="${style}"/>`}${extra}</w:pPr>` : ""}${inner}</w:p>`;
  const blocks = (tokens: any[], quote = false): string => tokens.map((t) => {
    if (t.type === "heading") return para(line(runs(t.tokens)), `Heading${Math.min(t.depth, 4)}`);
    if (t.type === "paragraph" || t.type === "text") return para(line(runs(t.tokens || [t])), quote ? "Quote" : "");
    if (t.type === "blockquote") return blocks(t.tokens, true);
    if (t.type === "code") return para(line([{ text: t.text }]), "Code");
    if (t.type === "hr") return para("", "", '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFC7CE"/></w:pBdr>');
    if (t.type === "list") return list(t, 0);
    if (t.type === "table") return table(t);
    if (t.type === "html") return /<!--\s*page/i.test(t.raw) ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : "";
    return "";
  }).join("");
  const list = (t: any, level: number): string => {
    const num = t.ordered ? 2 + ++lists : 1;
    if (t.ordered) numbered.push(Number(t.start) || 1);
    return t.items.map((i: any) => { let first = true; return i.tokens.map((c: any) => {
      if (c.type === "list") return list(c, Math.min(level + 1, 8));
      if (c.type !== "text" && c.type !== "paragraph") return blocks([c]);
      const mark = first ? `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${num}"/></w:numPr>` : `<w:ind w:left="${720 + level * 360}"/>`;
      const box: Run[] = first && i.task ? [{ text: i.checked ? "\u2611 " : "\u2610 " }] : [];
      first = false;
      return para(line([...box, ...runs(c.tokens || [c])]), "ListParagraph", mark);
    }).join(""); }).join("");
  };
  const table = (t: any) => {
    const n = t.header.length, wide = Math.floor(9360 / n), side = (k: string) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="BFC7CE"/>`;
    const row = (cells: any[], top: boolean) => `<w:tr>${top ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells.map((c, i) => `<w:tc><w:tcPr><w:tcW w:w="${wide}" w:type="dxa"/>${top ? '<w:shd w:val="clear" w:color="auto" w:fill="E8EDF1"/>' : ""}</w:tcPr>${para(line(runs(c.tokens), top), "", `<w:spacing w:before="40" w:after="40"/>${t.align[i] ? `<w:jc w:val="${t.align[i]}"/>` : ""}`)}</w:tc>`).join("")}</w:tr>`;
    return `<w:tbl><w:tblPr><w:tblW w:w="${wide * n}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(side).join("")}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${wide}"/>`.repeat(n)}</w:tblGrid>${row(t.header, true)}${t.rows.map((r: any) => row(r, false)).join("")}</w:tbl><w:p/>`;
  };
  const body = blocks(lexer(markdown));
  const style = (id: string, name: string, p: string, r: string, more = "") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${id === "Normal" ? "" : '<w:basedOn w:val="Normal"/>'}${more}<w:qFormat/><w:pPr>${p}</w:pPr><w:rPr>${r}</w:rPr></w:style>`;
  const title2 = (n: number, size: number) => style(`Heading${n}`, `heading ${n}`, `<w:keepNext/><w:spacing w:before="${n === 1 ? 360 : 280}" w:after="100"/><w:outlineLvl w:val="${n - 1}"/>`, `<w:b/><w:color w:val="1F3A52"/><w:sz w:val="${size}"/>`, '<w:next w:val="Normal"/>');
  const levels = (ordered: boolean) => Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ["decimal", "lowerLetter", "lowerRoman"][i % 3] : "bullet"}"/><w:lvlText w:val="${ordered ? `%${i + 1}.` : ["\u2022", "\u25e6", "\u25aa"][i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + i * 360}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
  return pack({
    "[Content_Types].xml": types([["/word/document.xml", "wordprocessingml.document.main"], ["/word/styles.xml", "wordprocessingml.styles"], ["/word/numbering.xml", "wordprocessingml.numbering"]], true),
    "_rels/.rels": rels([["rId1", "officeDocument", "word/document.xml"]]),
    "word/_rels/document.xml.rels": rels(links),
    "word/document.xml": `${head}<w:document xmlns:w="${NS}/wordprocessingml/2006/main" xmlns:r="${REL}" xmlns:wp="${NS}/drawingml/2006/wordprocessingDrawing"><w:body>${/^#\s/m.test(markdown) || !title ? "" : para(line([{ text: title }]), "Heading1")}${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    "word/styles.xml": `${head}<w:styles xmlns:w="${NS}/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${style("Normal", "Normal", "", "").replace("<w:style ", '<w:style w:default="1" ')}${title2(1, 36)}${title2(2, 28)}${title2(3, 24)}${title2(4, 22)}${style("ListParagraph", "List Paragraph", '<w:spacing w:after="60"/><w:ind w:left="720"/>', "")}${style("Quote", "Quote", '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="BFC7CE"/></w:pBdr><w:ind w:left="360"/>', '<w:i/><w:color w:val="4A5A67"/>')}${style("Code", "Code", '<w:shd w:val="clear" w:color="auto" w:fill="F1F4F6"/><w:spacing w:line="240" w:lineRule="auto"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/>')}<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F6F9F"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`,
    "word/numbering.xml": `${head}<w:numbering xmlns:w="${NS}/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(true)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${numbered.map((start, i) => `<w:num w:numId="${i + 3}"><w:abstractNumId w:val="1"/>${Array.from({ length: 9 }, (_, l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="${start}"/></w:lvlOverride>`).join("")}</w:num>`).join("")}</w:numbering>`,
    ...media,
  });
}

// Excel
export const column = (n: number): string => (n < 0 ? "" : column(Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26)));
const columnNumber = (s: string) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
/** Rows from CSV text, or from the lists that some models send instead. */
export function toRows(v: unknown): unknown[][] {
  if (typeof v === "string") { const t = v.trim(); if (/^\[\s*\[/.test(t)) try { return toRows(JSON.parse(t)); } catch { /* It is CSV after all. */ } return csv(v.replace(/^```\w*\n|\n```\s*$/g, "")); }
  if (!Array.isArray(v)) throw new AppError("Give the rows as CSV text, one row on each line.");
  if (v.length && v.every((r) => r && typeof r === "object" && !Array.isArray(r))) { const keys = [...new Set(v.flatMap((r) => Object.keys(r)))]; return [keys, ...v.map((r: any) => keys.map((k) => r[k]))]; }
  return v.map((r) => (Array.isArray(r) ? r : typeof r === "string" ? csv(r)[0] || [] : [r]));
}
export function csv(text: string): string[][] {
  const first = text.slice(0, text.indexOf("\n") < 0 ? undefined : text.indexOf("\n")), cut = ["\t", ";", ","].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const out: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    // A comma inside a formula's brackets belongs to the formula.
    else if (c === cut && !(cell.trimStart().startsWith("=") && cell.split("(").length > cell.split(")").length)) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); if (row.some((v) => v.trim())) out.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim())) out.push(row);
  return out;
}
/** A cell's value and its look: 0 plain, 1 heading, 2 date, 3 percent, 4 money or thousands. */
function cell(ref: string, v: unknown, top = false, style?: string) {
  const s = typeof v === "string" ? v.trim() : v, put = (kind: number) => { const n = style ?? (kind ? String(kind) : ""); return n ? ` s="${n}"` : ""; };
  if (s === null || s === undefined || s === "") return style ? `<c r="${ref}" s="${style}"/>` : "";
  if (typeof s === "boolean") return `<c r="${ref}" t="b"${put(0)}><v>${Number(s)}</v></c>`;
  if (typeof s === "string" && /^=./.test(s)) return `<c r="${ref}"${put(0)}><f>${x(s.slice(1))}</f></c>`;
  if (!top) {
    if (typeof s === "number" ? Number.isFinite(s) : /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(s as string)) return `<c r="${ref}"${put(0)}><v>${Number(s)}</v></c>`;
    const t = String(s), day = t.match(/^(\d{4})-(\d\d)-(\d\d)$/), share = t.match(/^(-?\d+(?:\.\d+)?)\s?%$/), big = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t);
    if (day && !Number.isNaN(Date.parse(t))) return `<c r="${ref}"${put(2)}><v>${Date.parse(t) / 864e5 + 25569}</v></c>`;
    if (share) return `<c r="${ref}"${put(3)}><v>${Number(share[1]) / 100}</v></c>`;
    if (big) return `<c r="${ref}"${put(4)}><v>${Number(t.replace(/,/g, ""))}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"${put(top ? 1 : 0)}><is><t xml:space="preserve">${x(s)}</t></is></c>`;
}
const sheetName = (s: string, used: Set<string>) => { const base = s.replace(/[\\/?*[\]:]/g, " ").trim().replace(/^'|'$/g, "").slice(0, 28) || "Sheet"; let n = base; for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base} ${i}`; used.add(n.toLowerCase()); return n; };
export function makeExcel(sheets: { name: string; rows: unknown[][] }[]) {
  const used = new Set<string>(), list = sheets.map((s) => ({ name: sheetName(s.name, used), rows: s.rows.slice(0, 200000) }));
  const sheet = (rows: unknown[][]) => {
    const n = Math.max(1, ...rows.map((r) => r.length)), wide = Array.from({ length: n }, (_, i) => Math.min(60, Math.max(9, ...rows.slice(0, 300).map((r) => (String(r[i] ?? "").startsWith("=") ? 0 : String(r[i] ?? "").length + 2)))));
    return `${head}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${rows.length > 1 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ""}</sheetView></sheetViews><cols>${wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(`${column(j)}${i + 1}`, v, i === 0 && rows.length > 1)).join("")}</row>`).join("")}</sheetData>${rows.length > 1 && rows[0].every((v) => String(v ?? "").trim()) ? `<autoFilter ref="A1:${column(rows[0].length - 1)}${rows.length}"/>` : ""}</worksheet>`;
  };
  return pack({
    "[Content_Types].xml": types([["/xl/workbook.xml", "spreadsheetml.sheet.main"], ["/xl/styles.xml", "spreadsheetml.styles"], ...list.map((_, i): [string, string] => [`/xl/worksheets/sheet${i + 1}.xml`, "spreadsheetml.worksheet"])]),
    "_rels/.rels": rels([["rId1", "officeDocument", "xl/workbook.xml"]]),
    "xl/_rels/workbook.xml.rels": rels([...list.map((_, i): [string, string, string] => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`]), ["rIdS", "styles", "styles.xml"]]),
    // Formulas have no saved result, so the program that opens the file works them out.
    "xl/workbook.xml": `${head}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${list.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`,
    "xl/styles.xml": `${head}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF1"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...Object.fromEntries(list.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s.rows)])),
  });
}

// PowerPoint
interface Slide { title: string; blocks: any[]; notes: string; picture?: Picture; about?: string }
function slides(markdown: string, title: string, find: Pictures): Slide[] {
  const out: Slide[] = [];
  let now: Slide | null = null;
  const start = (t: string) => { now = { title: t, blocks: [], notes: "" }; out.push(now); };
  for (const t of lexer(markdown.replace(/^(notes?|speaker notes?):\s*/gim, "\nNotes: "))) {
    if (t.type === "heading" && t.depth <= 2) { start(words((t as any).tokens)); continue; }
    if (t.type === "space" || t.type === "hr" || t.type === "html") continue;
    if (!now) start(title);
    const s = now! as Slide, note = t.type === "paragraph" && t.raw.match(/^Notes:\s*([\s\S]*)/);
    if (note) { s.notes += `${note[1].trim()}\n`; continue; }
    const pic = t.type === "paragraph" ? runs((t as any).tokens).find((r) => r.picture) : null, p = pic && picture(find(pic.picture!) || Buffer.alloc(0));
    if (p) { s.picture = p; s.about = pic!.text; } else s.blocks.push(t);
  }
  return out.length ? out : [{ title, blocks: [], notes: "" }];
}
const emu = (inches: number) => Math.round(inches * 914400), A = `xmlns:a="${NS}/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="${NS}/presentationml/2006/main"`;
export function makeSlides(markdown: string, title: string, find: Pictures = () => null) {
  const list = slides(markdown, title, find), media: Record<string, Buffer> = {};
  const say = (rs: Run[], size: number, color = "") => rs.map((r) => (r.text === "\n" ? "<a:br/>" : `<a:r><a:rPr lang="en-US" sz="${size * 100}"${r.bold ? ' b="1"' : ""}${r.italic ? ' i="1"' : ""} dirty="0">${color ? `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` : ""}${r.code ? '<a:latin typeface="Consolas"/>' : ""}</a:rPr><a:t>${x(r.text)}</a:t></a:r>`)).join("");
  const lines = (blocks: any[], size: number, level = 0): string => blocks.map((t) => {
    if (t.type === "list") return t.items.map((i: any, n: number) => i.tokens.map((c: any) => (c.type === "list" ? lines([c], size - 2, level + 1) : `<a:p><a:pPr marL="${emu(0.35 * (level + 1))}" indent="-${emu(0.3)}" lvl="${Math.min(level, 8)}"><a:spcAft><a:spcPts val="700"/></a:spcAft>${t.ordered ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${n === 0 && Number(t.start) > 1 ? ` startAt="${t.start}"` : ""}/>` : '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>'}</a:pPr>${say(runs(c.tokens || [c]), size)}</a:p>`)).join("")).join("");
    const text = t.type === "code" ? t.text.split("\n").map((s: string) => [{ text: s, code: true }]) : [runs(t.tokens || [t])];
    if (t.type === "blockquote") return lines(t.tokens, size, level);
    return text.map((r: Run[]) => `<a:p><a:pPr marL="0" indent="0"><a:spcAft><a:spcPts val="${t.type === "code" ? 0 : 900}"/></a:spcAft><a:buNone/></a:pPr>${say(t.type === "heading" ? r.map((q) => ({ ...q, bold: true })) : r, t.type === "code" ? size - 6 : size)}</a:p>`).join("");
  }).join("");
  const box = (id: number, name: string, holder: string, [l, t, w, h]: number[], body: string, anchor = "t") => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${holder}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(l)}" y="${emu(t)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${body || "<a:p/>"}</p:txBody></p:sp>`;
  const grid = (t: any, [l, top, w]: number[]) => { const n = t.header.length, row = (cells: any[], first: boolean) => `<a:tr h="${emu(0.42)}">${cells.map((c) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${say(runs(c.tokens).map((r) => ({ ...r, bold: first || r.bold })), t.rows.length > 8 ? 11 : 14, first ? "FFFFFF" : "22313D")}</a:p></a:txBody><a:tcPr><a:lnB w="6350"><a:solidFill><a:srgbClr val="BFC7CE"/></a:solidFill></a:lnB><a:solidFill><a:srgbClr val="${first ? "1F3A52" : "FFFFFF"}"/></a:solidFill></a:tcPr></a:tc>`).join("")}</a:tr>`; return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(l)}" y="${emu(top)}"/><a:ext cx="${emu(w)}" cy="${emu(0.42 * (t.rows.length + 1))}"/></p:xfrm><a:graphic><a:graphicData uri="${NS}/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${`<a:gridCol w="${Math.floor(emu(w) / n)}"/>`.repeat(n)}</a:tblGrid>${row(t.header, true)}${t.rows.map((r: any) => row(r, false)).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`; };
  const tree = (inner: string) => `<p:cSld>{bg}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree></p:cSld>`;
  const page = (s: Slide, i: number) => {
    const cover = i === 0 && list.length > 1 && s.blocks.every((b) => b.type === "paragraph") && !s.picture, tables = s.blocks.filter((b) => b.type === "table"), rest = s.blocks.filter((b) => b.type !== "table");
    const much = rest.reduce((n, b) => n + b.raw.length / 60 + (b.raw.match(/\n/g)?.length || 0) + 1, 0), size = much > 16 ? 13 : much > 11 ? 16 : much > 7 ? 18 : 22;
    if (cover) return tree(`${box(2, "Title", '<p:ph type="ctrTitle"/>', [0.9, 2.1, 11.5, 1.9], `<a:p>${say([{ text: s.title, bold: true }], 44, "FFFFFF")}</a:p>`, "b")}${box(3, "Subtitle", '<p:ph type="subTitle" idx="1"/>', [0.9, 4.2, 11.5, 1.6], rest.map((b) => `<a:p><a:pPr marL="0" indent="0"><a:buNone/></a:pPr>${say(runs(b.tokens), 22, "D5E0E8")}</a:p>`).join(""))}`).replace("{bg}", '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="1F3A52"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>');
    const wide = s.picture ? 6.2 : 11.7, text = rest.length ? box(3, "Text", '<p:ph type="body" idx="1"/>', [0.8, 1.7, wide, tables.length ? 1.8 : 5.1], lines(rest, tables.length ? Math.min(size, 16) : size)) : "";
    let shown = "";
    if (s.picture) { const k = Math.min((rest.length ? 4.9 : 11.7) / s.picture.w, 5 / s.picture.h), w = s.picture.w * k, h = s.picture.h * k; media[`ppt/media/image${i + 1}.${s.picture.ext}`] = s.picture.data; shown = `<p:pic><p:nvPicPr><p:cNvPr id="5" name="Picture" descr="${x(s.about)}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${emu(rest.length ? 7.5 + (4.9 - w) / 2 : (13.333 - w) / 2)}" y="${emu(1.7)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`; }
    return tree(`${box(2, "Title", '<p:ph type="title"/>', [0.8, 0.5, 11.7, 1], `<a:p>${say([{ text: s.title, bold: true }], 30, "1F3A52")}</a:p>`, "ctr")}${text}${shown}${tables[0] ? grid(tables[0], [0.8, rest.length ? 1.9 + Math.min(1.7, much * 0.35) : 1.8, wide]) : ""}`).replace("{bg}", "");
  };
  const theme = `${head}<a:theme xmlns:a="${NS}/drawingml/2006/main" name="LocAI"><a:themeElements><a:clrScheme name="LocAI"><a:dk1><a:srgbClr val="22313D"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F3A52"/></a:dk2><a:lt2><a:srgbClr val="E8EDF1"/></a:lt2>${["1F6F9F", "E0A030", "4F8F6B", "8A5FA8", "C0563F", "5B7384"].map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${c}"/></a:accent${i + 1}>`).join("")}<a:hlink><a:srgbClr val="1F6F9F"/></a:hlink><a:folHlink><a:srgbClr val="8A5FA8"/></a:folHlink></a:clrScheme><a:fontScheme name="LocAI"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="LocAI"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${'<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  const map = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>', keep = "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>", noted = list.map((s, i) => ({ s, i })).filter((n) => n.s.notes);
  const holders = tree(`${box(2, "Title", '<p:ph type="title"/>', [0.8, 0.5, 11.7, 1], "<a:p><a:r><a:rPr lang=\"en-US\"/><a:t>Title</a:t></a:r></a:p>")}${box(3, "Text", '<p:ph type="body" idx="1"/>', [0.8, 1.7, 11.7, 5.1], "<a:p><a:r><a:rPr lang=\"en-US\"/><a:t>Text</a:t></a:r></a:p>")}`);
  return pack({
    "[Content_Types].xml": types([["/ppt/presentation.xml", "presentationml.presentation.main"], ["/ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster"], ["/ppt/slideLayouts/slideLayout1.xml", "presentationml.slideLayout"], ["/ppt/theme/theme1.xml", "theme"], ...list.map((_, i): [string, string] => [`/ppt/slides/slide${i + 1}.xml`, "presentationml.slide"]), ...(noted.length ? [["/ppt/notesMasters/notesMaster1.xml", "presentationml.notesMaster"], ["/ppt/theme/theme2.xml", "theme"]] as [string, string][] : []), ...noted.map(({ i }): [string, string] => [`/ppt/notesSlides/notesSlide${i + 1}.xml`, "presentationml.notesSlide"])], true),
    "_rels/.rels": rels([["rId1", "officeDocument", "ppt/presentation.xml"]]),
    "ppt/presentation.xml": `${head}<p:presentation ${A}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst>${noted.length ? '<p:notesMasterIdLst><p:notesMasterId r:id="rIdN"/></p:notesMasterIdLst>' : ""}<p:sldIdLst>${list.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels([...list.map((_, i): [string, string, string] => [`rId${i + 1}`, "slide", `slides/slide${i + 1}.xml`]), ["rIdM", "slideMaster", "slideMasters/slideMaster1.xml"], ["rIdT", "theme", "theme/theme1.xml"], ...(noted.length ? [["rIdN", "notesMaster", "notesMasters/notesMaster1.xml"]] as [string, string, string][] : [])]),
    "ppt/theme/theme1.xml": theme,
    "ppt/slideMasters/slideMaster1.xml": `${head}<p:sldMaster ${A}>${holders.replace("{bg}", '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>')}${map}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3000" b="1"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2200"/></a:lvl1pPr></p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]),
    "ppt/slideLayouts/slideLayout1.xml": `${head}<p:sldLayout ${A} type="obj">${holders.replace("{bg}", "").replace("<p:cSld>", '<p:cSld name="Title and text">')}${keep}</p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
    ...Object.fromEntries(list.flatMap((s, i) => [[`ppt/slides/slide${i + 1}.xml`, `${head}<p:sld ${A}>${page(s, i)}${keep}</p:sld>`], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ...(s.notes ? [["rId2", "notesSlide", `../notesSlides/notesSlide${i + 1}.xml`]] as [string, string, string][] : []), ...(s.picture ? [["rId3", "image", `../media/image${i + 1}.${s.picture.ext}`]] as [string, string, string][] : [])])]])),
    ...(noted.length ? { "ppt/notesMasters/notesMaster1.xml": `${head}<p:notesMaster ${A}>${tree("").replace("{bg}", "")}${map}</p:notesMaster>`, "ppt/notesMasters/_rels/notesMaster1.xml.rels": rels([["rId1", "theme", "../theme/theme2.xml"]]), "ppt/theme/theme2.xml": theme } : {}),
    ...Object.fromEntries(noted.flatMap(({ s, i }) => [[`ppt/notesSlides/notesSlide${i + 1}.xml`, `${head}<p:notes ${A}>${tree(box(2, "Notes", '<p:ph type="body" idx="1"/>', [0.5, 5, 6.5, 4], s.notes.trim().split("\n").map((l) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${x(l)}</a:t></a:r></a:p>`).join(""))).replace("{bg}", "")}${keep}</p:notes>`], [`ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, rels([["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", `../slides/slide${i + 1}.xml`]])]])),
    ...media,
  });
}

// PDF and web pages
let printer: ((html: string) => Promise<Buffer>) | undefined;
/** The desktop app prints pages to PDF with its own browser engine. */
export const setPrinter = (f?: typeof printer) => { printer = f; };
export function makeHtml(markdown: string, title: string, find: Pictures = () => null) {
  const body = String(marked.parse(markdown, { async: false })).replace(/<(script|style|iframe|object|embed|link|meta|base|form)\b[\s\S]*?(<\/\1>|\/?>)/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<img([^>]*?)src="([^"]*)"/g, (_m, a, src) => { const p = picture(find(decode(src)) || Buffer.alloc(0)); return `<img${a}src="${p ? `data:image/${p.ext === "jpg" ? "jpeg" : "png"};base64,${p.data.toString("base64")}` : ""}"`; }).replace(/<!--\s*page[^>]*-->/gi, '<div style="break-after:page"></div>');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${x(title)}</title><style>body{font:11pt/1.5 Calibri,"Segoe UI",system-ui,sans-serif;color:#22313d;max-width:46em;margin:auto}h1,h2,h3,h4{color:#1f3a52;line-height:1.25;break-after:avoid}h1{font-size:20pt}h2{font-size:15pt}h3{font-size:12.5pt}table{border-collapse:collapse;width:100%}th,td{border:1px solid #bfc7ce;padding:5px 8px;text-align:left}th{background:#e8edf1}tr,img,pre{break-inside:avoid}img{max-width:100%}pre{background:#f1f4f6;padding:10px;white-space:pre-wrap;font-size:9.5pt}code{font-family:Consolas,monospace}blockquote{margin:0;padding-left:12px;border-left:3px solid #bfc7ce;color:#4a5a67}a{color:#1f6f9f}</style></head><body>${/^#\s/m.test(markdown) || !title ? "" : `<h1>${x(title)}</h1>`}${body}</body></html>`;
}
export async function makePdf(markdown: string, title: string, find?: Pictures) {
  if (!printer) throw new AppError("PDF files can be made only in the LocAI app. Make a Word document instead.");
  return printer(makeHtml(markdown, title, find));
}

// Reading
const open = (name: string, data: Buffer, want: (f: string) => boolean) => {
  let size = 0;
  // The size check stops a tiny file from unpacking into gigabytes.
  try { return unzipSync(data, { filter: (f) => want(f.name) && (size += f.originalSize) < 1.5e8 }); } catch { throw new AppError(`${name} is damaged, or protected with a password.`); }
};
const text = (u?: Uint8Array) => (u ? strFromU8(u) : ""), plain = (s: string) => decode(s.replace(/<[^>]+>/g, ""));
const numbered = (files: Record<string, Uint8Array>, re: RegExp) => Object.keys(files).filter((f) => re.test(f)).sort((a, b) => Number(a.match(/(\d+)\.\w+$/)![1]) - Number(b.match(/(\d+)\.\w+$/)![1]));
export const officeFile = (name: string) => /\.(docx|xlsx|xlsm|pptx|odt|ods|odp|epub|rtf)$/i.test(name);
/** RTF is a tree of groups. Those that hold fonts, colors, pictures and the like are left out. */
function readRtf(s: string) {
  const skip = /^(fonttbl|colortbl|stylesheet|info|pict|listtable|listoverridetable|themedata|datastore|generator|xmlnstbl|rsidtbl|fldinst|header\w?|footer\w?|object|shpinst|bkmkstart|bkmkend)$/, stack: { off: boolean; uc: number }[] = [];
  let now = { off: false, uc: 1 }, out = "", drop = 0;
  const put = (t: string) => { if (drop) drop--; else if (!now.off) out += t; };
  for (const [m, word, n, hex] of s.matchAll(/\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\[^a-z]|[{}]|[^\\{}\r\n]/gi)) {
    if (m === "{") { stack.push(now); now = { ...now }; } else if (m === "}") { now = stack.pop() || now; drop = 0; }
    else if (hex) put(new TextDecoder("windows-1252").decode(Buffer.from(hex, "hex")));
    else if (word) {
      if (skip.test(word)) now.off = true;
      else if (word === "uc") now.uc = Number(n);
      else if (word === "u") { drop = 0; put(String.fromCharCode((Number(n) + 65536) % 65536)); drop = now.uc; }
      else if (/^(par|line|row|sect|page)$/.test(word)) { drop = 0; put("\n"); } else if (word === "tab") put("\t"); else if (word === "cell") put(" | ");
    } else if (m === "\\*") now.off = true; else if (/^\\[\\{}]$/.test(m)) put(m[1]); else if (m === "\\~") put(" "); else if (m[0] !== "\\") put(m);
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}
/** The text of an Office, OpenDocument, EPUB or RTF file. */
export function readOffice(name: string, data: Buffer): string {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".rtf") return readRtf(data.toString("latin1"));
  const files = open(name, data, (f) => /\.(xml|rels|x?html?|opf)$/i.test(f));
  if (ext === ".docx") {
    const xml = text(files["word/document.xml"]);
    if (!xml) throw new AppError(`${name} isn't a Word document that can be read.`);
    return plain(xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (t) => [...t.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((r) => [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((c) => c[0].replace(/<\/w:p>(?=[\s\S]*<w:p)/g, " ").replace(/<[^>]+>/g, "")).join(" | ")).join("\n") + "\n").replace(/<w:tab\/>/g, "\t").replace(/<\/w:p>|<w:br\/>/g, "\n")).replace(/\n{3,}/g, "\n\n").trim();
  }
  if (ext === ".pptx") return numbered(files, /^ppt\/slides\/slide\d+\.xml$/).map((f, i) => {
    const say = (s: string) => plain(s.replace(/<\/a:p>/g, "\n").replace(/<a:br\/>/g, "\n")).replace(/\n{2,}/g, "\n").trim(), note = text(files[f.replace("slides/_rels", "").replace("slides/slide", "notesSlides/notesSlide")]);
    return `Slide ${i + 1}\n${say(text(files[f]))}${note ? `\nNotes: ${say(note)}` : ""}`;
  }).join("\n\n");
  if (/xls/.test(ext)) return sheets(files).map((s) => `Sheet: ${s.name}\n${s.lines.join("\n")}`).join("\n\n") || "The workbook is empty.";
  if (ext === ".epub") {
    const opf = Object.keys(files).find((f) => /\.opf$/i.test(f)), pack2 = text(files[opf || ""]), base = path.posix.dirname(opf || ""), href = new Map([...pack2.matchAll(/<item\b[^>]*>/g)].map((m) => [m[0].match(/\bid="([^"]+)"/)?.[1], decodeURIComponent(decode(m[0].match(/\bhref="([^"]+)"/)?.[1] || ""))]));
    return [...pack2.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => plain(text(files[path.posix.join(base, href.get(m[1]) || "")]).replace(/<(head|style|script)[\s\S]*?<\/\1>/gi, "").replace(/<\/(p|div|h\d|li|tr)>|<br\s*\/?>/gi, "\n"))).join("\n\n").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
  }
  return plain(text(files["content.xml"]).replace(/<office:(automatic-styles|font-face-decls)>[\s\S]*?<\/office:\1>/g, "").replace(/<\/table:table-cell>/g, " | ").replace(/<text:tab\/>/g, "\t").replace(/<\/text:p>(?!\s*\|)|<\/text:h>|<\/table:table-row>/g, "\n")).replace(/\n{3,}/g, "\n\n").replace(/\n \| /g, " | ").trim();
}
function sheetFiles(files: Record<string, Uint8Array>) {
  const to = new Map([...text(files["xl/_rels/workbook.xml.rels"]).matchAll(/<Relationship\b[^>]*>/g)].map((m) => [m[0].match(/\bId="([^"]+)"/)?.[1], m[0].match(/\bTarget="([^"]+)"/)?.[1] || ""]));
  return [...text(files["xl/workbook.xml"]).matchAll(/<sheet\b[^>]*>/g)].map((m) => { const t = to.get(m[0].match(/\br:id="([^"]+)"/)?.[1]) || ""; return { name: decode(m[0].match(/\bname="([^"]*)"/)?.[1] || ""), file: t.startsWith("/") ? t.slice(1) : path.posix.join("xl", t) }; });
}
function sheets(files: Record<string, Uint8Array>) {
  const shared = [...text(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => plain(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, "")));
  const styles = text(files["xl/styles.xml"]), custom = new Map([...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const dates = [...(styles.match(/<cellXfs[\s\S]*?<\/cellXfs>/)?.[0] || "").matchAll(/<xf\b[^>]*numFmtId="(\d+)"/g)].map((m) => (Number(m[1]) >= 14 && Number(m[1]) <= 22) || /[dy]/i.test((custom.get(m[1]) || "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")));
  return sheetFiles(files).map((s) => {
    const lines = [...text(files[s.file]).matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].slice(0, 20000).map((row) => {
      const cells: string[] = [];
      for (const c of (row[1] || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = c[1].match(/\br="([A-Z]+)\d+"/)?.[1], kind = c[1].match(/\bt="(\w+)"/)?.[1], v = c[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "", f = c[2]?.match(/<f[^>]*>([\s\S]*?)<\/f>/)?.[1], day = dates[Number(c[1].match(/\bs="(\d+)"/)?.[1])];
        const value = kind === "s" ? shared[Number(v)] ?? "" : kind === "inlineStr" ? plain(c[2] || "") : kind === "b" ? (v === "1" ? "TRUE" : "FALSE") : day && v ? new Date((Number(v) - 25569) * 864e5).toISOString().slice(0, 10) : decode(v);
        cells[at ? Math.min(columnNumber(at), 16383) : cells.length] = f ? `${value}${value ? " " : ""}(=${decode(f)})` : value;
      }
      return Array.from(cells, (v) => (/[",\n]/.test(v ?? "") ? `"${v.replace(/"/g, '""')}"` : v ?? "")).join(",");
    });
    return { name: s.name, lines };
  });
}

// Changing
/** Replaces text in a Word or PowerPoint file and keeps its look, even where the text runs over several pieces with different looks. */
export function editOffice(name: string, data: Buffer, find: string, replace: string, all: boolean) {
  const word = /\.docx$/i.test(name), files = open(name, data, () => true), t = word ? "w:t" : "a:t", para = word ? /<w:p[ >][\s\S]*?<\/w:p>/g : /<a:p>[\s\S]*?<\/a:p>/g;
  let n = 0;
  const parts = Object.keys(files).filter((f) => (word ? /^word\/(document|header\d*|footer\d*|footnotes)\.xml$/ : /^ppt\/slides\/slide\d+\.xml$/).test(f));
  const change = (count: number) => Object.fromEntries(parts.map((f) => [f, text(files[f]).replace(para, (p) => {
    const re = new RegExp(`(<${t}(?: [^>]*)?>)([^<]*)(</${t}>)`, "g"), pieces = [...p.matchAll(re)].map((m) => decode(m[2])), whole = pieces.join("");
    if (!whole.includes(find)) return p;
    let at = -1, from = 0;
    const cuts: number[] = [];
    while ((at = whole.indexOf(find, from)) >= 0 && (all || n < count)) { cuts.push(at); n++; from = at + find.length; if (!all) break; }
    let start = 0;
    // The new text goes where the old one began, and the rest of the old one is taken out of the pieces after it.
    const next = pieces.map((piece) => { const end = start + piece.length; let out = ""; for (let i = start; i < end; i++) { const c = cuts.find((q) => i >= q && i < q + find.length); if (c === undefined) out += whole[i]; else if (i === c) out += replace; } start = end; return out; });
    let i = 0;
    return p.replace(re, (_m, a, _b, c) => `${a.includes("xml:space") || !word ? a : a.replace(">", ' xml:space="preserve">')}${x(next[i++])}${c}`);
  })]));
  const places = parts.reduce((s, f) => s + [...text(files[f]).matchAll(para)].reduce((q, p) => q + ([...p[0].matchAll(new RegExp(`<${t}(?: [^>]*)?>([^<]*)</${t}>`, "g"))].map((m) => decode(m[1])).join("").split(find).length - 1), 0), 0);
  if (!places) throw new AppError("That text isn't in the file. Read the file again and copy the text exactly, from within one paragraph.");
  if (places > 1 && !all) throw new AppError(`That text appears ${places} times. Include more of the text around it, or set "all" to true.`);
  const changed = change(1);
  return { n: places, data: Buffer.from(zipSync({ ...files, ...Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, strToU8(v)])) })) };
}
/** Sets cells in an Excel file and leaves everything else in it as it was. */
export function setCells(name: string, data: Buffer, sheet: string | undefined, cells: Record<string, unknown>, rows: unknown[][] = []) {
  const files = open(name, data, () => true), list = sheetFiles(files), s = sheet?.trim() ? list.find((q) => q.name.toLowerCase() === sheet.trim().toLowerCase()) : list[0];
  if (!s) throw new AppError(`There is no sheet called ${sheet}. There is: ${list.map((q) => q.name).join(", ")}.`);
  let xml = text(files[s.file]).replace(/<sheetData\s*\/>/, "<sheetData></sheetData>");
  // New rows go under the last one that holds something.
  const last = Math.max(0, ...[...xml.matchAll(/<row\b[^>]*?\br="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].filter((m) => /<(v|f|is)\b/.test(m[2] || "")).map((m) => Number(m[1])));
  const all = [...Object.entries(cells), ...rows.flatMap((row, i) => row.map((v, j): [string, unknown] => [`${column(j)}${last + 1 + i}`, v]))];
  if (!all.length) throw new AppError('Give the cells to change, such as {"B2": 40}, or rows to add.');
  for (const [key, value] of all) {
    const m = key.toUpperCase().match(/^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/);
    if (!m) throw new AppError(`${key} isn't a cell. Cells look like B2.`);
    const ref = m[1] + m[2], old = xml.match(new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`)), made = cell(ref, value, false, old?.[0].match(/^<c\b[^>]*\bs="(\d+)"/)?.[1]);
    if (old && /<f\b[^>]*\bt="(shared|array)"[^>]*\bref=/.test(old[0])) throw new AppError(`${ref} holds a formula that other cells share, so it can only be changed in Excel.`);
    if (old) { xml = xml.replace(old[0], () => made); continue; }
    const row = xml.match(new RegExp(`<row\\b[^>]*\\br="${m[2]}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`));
    if (row) {
      const full = /\/>$/.test(row[0]) && !row[0].includes("</row>") ? row[0].replace(/\/>$/, "></row>") : row[0], after = [...full.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"/g)].find((c) => columnNumber(c[1]) > columnNumber(m[1])), at = after ? after.index : full.lastIndexOf("</row>");
      xml = xml.replace(row[0], () => full.slice(0, at) + made + full.slice(at));
    } else {
      const after = [...xml.matchAll(/<row\b[^>]*\br="(\d+)"/g)].find((r) => Number(r[1]) > Number(m[2])), at = after ? after.index : xml.lastIndexOf("</sheetData>");
      xml = `${xml.slice(0, at)}<row r="${m[2]}">${made}</row>${xml.slice(at)}`;
    }
  }
  files[s.file] = strToU8(xml.replace(/<dimension\b[^>]*\/>/, ""));
  // Saved results of other formulas may now be wrong, so the program that opens the file works everything out again.
  let book = text(files["xl/workbook.xml"]);
  book = /<calcPr\b/.test(book) ? book.replace(/<calcPr\b([^>]*?)\/>/, (_m, a) => `<calcPr${a.replace(/\sfullCalcOnLoad="\w+"/, "")} fullCalcOnLoad="1"/>`) : book.replace(/(<\/definedNames>|<\/sheets>)(?![\s\S]*<\/definedNames>)/, '$1<calcPr fullCalcOnLoad="1"/>');
  files["xl/workbook.xml"] = strToU8(book);
  // The list of formula cells is optional, and a wrong one makes Excel call the file damaged.
  if (files["xl/calcChain.xml"]) {
    delete files["xl/calcChain.xml"];
    for (const [f, re] of [["[Content_Types].xml", /<Override\b[^>]*calcChain[^>]*\/>/], ["xl/_rels/workbook.xml.rels", /<Relationship\b[^>]*calcChain[^>]*\/>/]] as const) files[f] = strToU8(text(files[f]).replace(re, ""));
  }
  return { sheet: s.name, n: all.length, data: Buffer.from(zipSync(files)) };
}
export const readPicture = (file: string) => (fs.statSync(file).size < 3e7 ? fs.readFileSync(file) : null);
