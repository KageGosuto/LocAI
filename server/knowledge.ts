// Document collections: text extraction, splitting and search.
import path from "node:path";
import { extractText as pdfText, getDocumentProxy } from "unpdf";
import { AppError, announce, db, newId, notFound } from "./core.ts";
import { catchUp, closest } from "./meaning.ts";
import { officeFile, readOffice } from "./office.ts";
import { htmlToText } from "./tools.ts";

export async function extractText(name: string, data: Buffer, exact = false): Promise<string> {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".pdf") {
    const { text } = await pdfText(await getDocumentProxy(new Uint8Array(data)), { mergePages: false });
    const all = text.join("\n\n").trim();
    if (!all) throw new AppError(`${name} has no text in it. It may be a scan.`);
    return all;
  }
  if (officeFile(name)) return readOffice(name, data);
  if (data.subarray(0, 8000).includes(0)) throw new AppError(`${name} isn't a text file, PDF or Office document.${/\.(doc|xls|ppt)$/.test(ext) ? ` Save it as ${ext}x first.` : ""}`);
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
  db.prepare("DELETE FROM vectors WHERE passage IN (SELECT rowid FROM passages WHERE collection=?)").run(id);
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
  void catchUp();
  return { id, chunks: parts.length };
}
export function deleteDocument(id: string) {
  db.prepare("DELETE FROM vectors WHERE passage IN (SELECT rowid FROM passages WHERE document=?)").run(id);
  db.prepare("DELETE FROM passages WHERE document=?").run(id);
  db.prepare("DELETE FROM documents WHERE id=?").run(id);
  announce("documents");
}
export const chunksOf = (collection: string) => db.prepare("SELECT c.text, d.name AS document FROM passages c JOIN documents d ON d.id=c.document WHERE c.collection=? ORDER BY d.created, c.position").all(collection) as { text: string; document: string }[];

const common = new Set("a about all also am an and any are as at be been being but by can could did do does done for from get got has have he her him his how i if in into is it its just may me might must my need no not of off on or our out over please she should so some tell than that the their them then there these they this those to too up us very want was we were what when where which who why will with would yes you your".split(" "));
/** Passages that contain the words come together with passages that mean the same, when the model for that is here. */
export async function searchDocuments(query: string, ids: string[], limit: number): Promise<{ text: string; name: string }[]> {
  if (!ids.length || !query.trim()) return [];
  const words = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 1 && !common.has(w)))].slice(0, 24);
  const same = words.length ? db.prepare(`SELECT rowid AS id FROM passages WHERE passages MATCH ? AND collection IN (${ids.map(() => "?").join()}) ORDER BY bm25(passages) LIMIT 30`).all(words.map((w) => `"${w}"`).join(" OR "), ...ids) as { id: number }[] : [];
  // A passage that is high in both lists comes first. The constant keeps one first place from beating two good ones.
  const score = new Map<number, number>();
  for (const list of [same, await closest(query, ids, 30)]) list.forEach(({ id }, i) => score.set(id, (score.get(id) || 0) + 1 / (20 + i)));
  const get = db.prepare("SELECT c.text, d.name FROM passages c JOIN documents d ON d.id=c.document WHERE c.rowid=?");
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => get.get(id) as { text: string; name: string }).filter(Boolean);
}
