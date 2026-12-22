// The tools that make Word, Excel, PowerPoint and PDF files, and change spreadsheets.
import fs from "node:fs";
import path from "node:path";
import { allowedPath, allows, policy } from "./access.ts";
import { AppError } from "./core.ts";
import { asDataUrl, saveMedia } from "./media.ts";
import { makeExcel, makeHtml, makePdf, makeSlides, makeWord, officeFile, readPicture, setCells, toRows } from "./office.ts";
import type { ToolContext, ToolSpec } from "./tools.ts";

const str = (description: string) => ({ type: "string", description });
// Small models do better with few tools, so these are offered once the chat is about files of their kind. The words cover several languages.
const papers = /\b(docx?|word|pdf|letterhead|printable|brochure|leaflet|handout|resum[eé]|cv|contract|memo|essay)\b|document|dokument|report\b|letter\b|invoice|proposal|rapport|informe|relat[oó]rio|\bbrief\b|carta\b/i;
const sheets = /\b(xlsx?|csv|excel|ods)\b|spreadsheet|workbook|worksheet|budget|tabelle|hoja de c|planilha|feuille de calcul|foglio di calcolo|timesheet|tracker|\btable\b/i;
const decks = /\bpptx?\b|power ?point|\bslides?\b|\bdeck\b|pr[eéä]sentation|presentaci|apresenta|presentazione|folien/i;
export const officeTools: ToolSpec[] = [
  { name: "create_document", label: "Create a document", kind: "file", hint: papers, description: "Create a Word document (.docx) or a PDF (.pdf) from Markdown: headings, lists, tables, bold, links and pictures.", parameters: { type: "object", properties: { path: str("File name ending in .docx or .pdf"), content: str("The whole document, in Markdown") }, required: ["path", "content"] } },
  { name: "create_spreadsheet", label: "Create a spreadsheet", kind: "file", hint: sheets, description: "Create an Excel file (.xlsx) from rows of CSV. A cell that starts with = is a formula, such as =SUM(B2:B9).", parameters: { type: "object", properties: { path: str("File name ending in .xlsx"), content: str("The rows as CSV, headings first. To make several sheets, put a line such as ## Costs before the rows of each.") }, required: ["path", "content"] } },
  { name: "create_slides", label: "Create slides", kind: "file", hint: decks, description: "Create a PowerPoint file (.pptx) from Markdown. Each # heading starts a new slide.", parameters: { type: "object", properties: { path: str("File name ending in .pptx"), content: str("# Slide title, then a few short bullet points, for each slide. A line that starts with Notes: becomes speaker notes.") }, required: ["path", "content"] } },
  { name: "edit_spreadsheet", label: "Edit a spreadsheet", kind: "change", hint: sheets, description: "Change cells or add rows in an Excel file, and keep everything else in it. Read the file first.", parameters: { type: "object", properties: { path: str("File name, or its full path"), sheet: str("Sheet name. Leave out for the first sheet."), cells: { type: "object", description: 'Cells to set, such as {"B2": 40, "C2": "=B2*2"}', additionalProperties: true }, rows: str("Rows to add at the end, as CSV") }, required: ["path"] } },
];

const endings: Record<string, string[]> = { create_document: [".docx", ".pdf", ".html", ".md"], create_spreadsheet: [".xlsx", ".csv"], create_slides: [".pptx"] };
/** Corrects a missing or outdated ending, so that the file opens in the right program. */
function named(tool: string, input: unknown) {
  const p = String(input ?? "").trim().replace(/^(["'])(.*)\1$/, "$2"), ok = endings[tool], ext = path.extname(p).toLowerCase();
  if (!p) throw new AppError("Give the file a name.");
  if (ok.includes(ext)) return p;
  if (/^\.(docx?|rtf|odt|xlsx?|xlsm|ods|pptx?|odp|txt)$/.test(ext)) return p.slice(0, -ext.length) + ok[0];
  return p + ok[0];
}
/** Whether the file can be put in a folder. If not, it is only attached to the chat. */
const canSave = () => allows("edit") && (policy().access === "full" || policy().accessFolders.length > 0);
function target(tool: string, a: any) {
  const name = named(tool, a.path);
  if (!canSave()) return { name: name.split(/[\\/]/).at(-1)!, file: "" };
  const file = allowedPath(name, true);
  if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) throw new AppError(`${file} is a folder.`);
  return { name: path.basename(file), file };
}
/** A picture named in the text: one from this chat, or a file that the model may read. */
function find(ref: string) {
  try {
    const url = asDataUrl(ref) || (/^data:image\//.test(ref) ? ref : "");
    if (url) return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    return /^[a-z]{2,}:/i.test(ref) ? null : readPicture(allowedPath(decodeURIComponent(ref)));
  } catch { return null; }
}

/** Splits "## Name" lines from the rows below them. */
export function toSheets(content: unknown, name: string) {
  if (content && typeof content === "object" && !Array.isArray(content)) return Object.entries(content).map(([k, v]) => ({ name: k, rows: toRows(v) }));
  if (typeof content !== "string") return [{ name, rows: toRows(content) }];
  const out: { name: string; text: string }[] = [];
  for (const line of content.replace(/^```\w*\n|\n```\s*$/g, "").split(/\r?\n/)) {
    const m = line.match(/^#{1,3}\s+([^,]+)$/);
    if (m) out.push({ name: m[1].trim(), text: "" });
    else if (out.length) out.at(-1)!.text += `${line}\n`;
    else if (line.trim()) out.push({ name, text: `${line}\n` });
  }
  return out.filter((s) => s.text.trim()).map((s) => ({ name: s.name, rows: toRows(s.text) }));
}
const cellsOf = (v: any): Record<string, unknown> => {
  if (typeof v === "string" && v.trim()) { try { return cellsOf(JSON.parse(v)); } catch { return Object.fromEntries(v.split(/[\n;]+/).flatMap((l) => { const m = l.match(/^\s*([A-Za-z]{1,3}\d+)\s*[:=]\s*(.*)$/); return m ? [[m[1], m[2]]] : []; })); } }
  if (Array.isArray(v)) return Object.fromEntries(v.map((c) => [String(c?.cell ?? c?.ref ?? ""), c?.value]));
  return v && typeof v === "object" ? v : {};
};
export function planCells(a: any) {
  const p = allowedPath(a.path, true), st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new AppError(`${p} doesn't exist. Use create_spreadsheet to make a new one.`);
  if (!/\.xls[xm]$/i.test(p)) throw new AppError("Only .xlsx files can be changed this way. Use edit_file for text files such as CSV.");
  if (st.size > 5e7) throw new AppError("That workbook is too large to change.");
  return { p, ...setCells(path.basename(p), fs.readFileSync(p), a.sheet, cellsOf(a.cells), a.rows ? toRows(a.rows) : []) };
}
export function officePreview(name: string, a: any) {
  if (name === "edit_spreadsheet") { const c = planCells(a); return `Changes the sheet ${c.sheet} in ${c.p}`; }
  const { file } = target(name, a);
  return !file ? "" : fs.existsSync(file) ? `Replaces the file that is there now: ${file}` : `Creates ${file}`;
}

const mime: Record<string, string> = { ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".pdf": "application/pdf", ".csv": "text/csv", ".md": "text/markdown" };
export async function runOffice(tool: string, a: any, ctx: ToolContext): Promise<string> {
  if (tool === "edit_spreadsheet") { const c = planCells(a); fs.writeFileSync(c.p, c.data); return `Changed ${c.n} ${c.n === 1 ? "cell" : "cells"} on the sheet ${c.sheet} in ${c.p}. Formulas are worked out when the file is opened.`; }
  const { name, file } = target(tool, a), ext = path.extname(name).toLowerCase(), title = path.basename(name, path.extname(name)).replace(/[_-]+/g, " ");
  if (a.content === undefined || a.content === null || a.content === "") throw new AppError('The call is missing "content".');
  const text = () => { if (typeof a.content !== "string") throw new AppError("Give the content as Markdown text."); return a.content.replace(/^```(?:markdown|md)?\n([\s\S]*)\n```\s*$/, "$1") as string; };
  let data: Buffer, about = "";
  if (tool === "create_spreadsheet") {
    const list = toSheets(a.content, "Sheet1");
    if (!list.length) throw new AppError("There are no rows. Give them as CSV, with the headings first.");
    data = ext === ".csv" ? Buffer.from(`\ufeff${typeof a.content === "string" ? a.content : list[0].rows.map((r) => r.map((v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : v ?? "")).join(",")).join("\r\n")}`) : makeExcel(list);
    about = ` It has ${list.map((s) => `${s.rows.length} rows${list.length > 1 ? ` on ${s.name}` : ""}`).join(", ")}.`;
  } else if (tool === "create_slides") data = makeSlides(text(), title, find);
  else data = ext === ".pdf" ? await makePdf(text(), title, find) : ext === ".html" ? Buffer.from(makeHtml(text(), title, find)) : ext === ".md" ? Buffer.from(text()) : makeWord(text(), title, find);
  ctx.signal.throwIfAborted();
  if (file) { const was = fs.existsSync(file); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); if (mime[ext]) ctx.attach?.(saveMedia(data, mime[ext], name)); return `${was ? "Replaced" : "Created"} ${file}.${about}`; }
  if (!mime[ext]) throw new AppError("That kind of file can only be saved to a folder. Make a .docx or .pdf instead.");
  ctx.attach?.(saveMedia(data, mime[ext], name));
  return `Made ${name}.${about} The user can see it here and save it. You can't open it again, because you may not change files on this computer.`;
}
export { officeFile };
