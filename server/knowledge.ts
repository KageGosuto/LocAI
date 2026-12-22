// Document collections: text extraction, splitting and keyword search.
import { strFromU8, unzipSync } from "fflate";
import path from "node:path";
import { extractText as pdfText, getDocumentProxy } from "unpdf";
import { AppError, announce, db, newId, notFound } from "./core.ts";
import { decode, htmlToText } from "./tools.ts";

export async function extractText(name: string, data: Buffer, exact = false): Promise<string> {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".pdf") {
    const { text } = await pdfText(await getDocumentProxy(new Uint8Array(data)), { mergePages: false });
    const all = text.join("\n\n").trim();
    if (!all) throw new AppError(`${name} has no text in it. It may be a scan.`);
    return all;
  }
  if (ext === ".docx") {
    // The size check stops a tiny file from unpacking into gigabytes.
    const xml = unzipSync(data, { filter: (f) => f.name === "word/document.xml" && f.originalSize < 1e8 })["word/document.xml"];
    if (!xml) throw new AppError(`${name} isn't a Word document that can be read.`);
    return decode(strFromU8(xml).replace(/<w:tab\/>/g, "\t").replace(/<\/w:p>|<w:br\/>/g, "\n").replace(/<[^>]+>/g, "")).trim();
  }
  if (data.subarray(0, 8000).includes(0)) throw new AppError(`${name} isn't a text file, PDF or Word document.`);
  const text = data.toString("utf8");
  if (exact) return text;
  return ext === ".html" || ext === ".htm" ? htmlToText(text) : text.trim();
}

/** Splits at paragraph ends where it can, with a little overlap so that ideas aren't cut in two. */
export function split(text: string, size = 1200, overlap = 150) {
  const out: string[] = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(text.length, at + size);
    if (end < text.length) {
      const zone = text.slice(at + size / 2, end);
      const cut = Math.max(zone.lastIndexOf("\n\n"), zone.lastIndexOf("\n"), zone.lastIndexOf(". ") + 1);
      if (cut > 0) end = at + size / 2 + cut;
    }
    const piece = text.slice(at, end).trim();
    if (piece) out.push(piece);
    if (end >= text.length) break;
    at = Math.max(end - overlap, at + 1);
  }
  return out;
}

export const collections = () => (db.prepare("SELECT * FROM collections ORDER BY created DESC").all() as any[]).map((c) => ({ ...c, documents: db.prepare("SELECT id,name,chars,chunks,created FROM documents WHERE collection=? ORDER BY created DESC").all(c.id) }));
export function createCollection(name: string) {
  if (!name?.trim()) throw new AppError("Give the collection a name.");
  const id = newId();
  db.prepare("INSERT INTO collections VALUES(?,?,?)").run(id, name.trim(), Date.now());
  announce("documents");
  return { id };
}
export function deleteCollection(id: string) {
  db.prepare("DELETE FROM passages WHERE collection=?").run(id);
  db.prepare("DELETE FROM collections WHERE id=?").run(id);
  announce("documents");
}
export async function addDocument(collection: string, name: string, data: Buffer) {
  if (!db.prepare("SELECT 1 FROM collections WHERE id=?").get(collection)) throw notFound("That collection");
  const text = await extractText(name, data);
  const parts = split(text);
  if (!parts.length) throw new AppError(`${name} is empty.`);
  const id = newId();
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO documents VALUES(?,?,?,?,?,?)").run(id, collection, name, text.length, parts.length, Date.now());
    const add = db.prepare("INSERT INTO passages(text,document,collection,position) VALUES(?,?,?,?)");
    parts.forEach((p, i) => add.run(p, id, collection, i));
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  announce("documents");
  return { id, chunks: parts.length };
}
export function deleteDocument(id: string) {
  db.prepare("DELETE FROM passages WHERE document=?").run(id);
  db.prepare("DELETE FROM documents WHERE id=?").run(id);
  announce("documents");
}
export const chunksOf = (collection: string) => db.prepare("SELECT c.text, d.name AS document FROM passages c JOIN documents d ON d.id=c.document WHERE c.collection=? ORDER BY d.created, c.position").all(collection) as { text: string; document: string }[];

const common = new Set("a an and are as at be but by can do does for from has have how i in is it its me my of on or that the their this to was what when where which who why will with you your about tell".split(" "));
export function searchDocuments(query: string, ids: string[], limit: number) {
  const words = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 1 && !common.has(w)))].slice(0, 24);
  if (!words.length || !ids.length) return [];
  return db.prepare(`SELECT c.text, d.name, bm25(passages) AS score FROM passages c JOIN documents d ON d.id=c.document WHERE passages MATCH ? AND c.collection IN (${ids.map(() => "?").join()}) ORDER BY score LIMIT ?`)
    .all(words.map((w) => `"${w}"`).join(" OR "), ...ids, limit) as { text: string; name: string; score: number }[];
}
