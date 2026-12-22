// Study cards that come back just before they would be forgotten. The timing is by ts-fsrs, from the Open Spaced Repetition project.
import { createEmptyCard, fsrs, type Card as Timing, type Grade } from "ts-fsrs";
import { AppError, announce, db, newId, notFound } from "./core.ts";
import { toRows } from "./office.ts";
import type { ToolSpec } from "./tools.ts";

export interface Pair { front: string; back: string }
const plan = fsrs({ enable_fuzz: true });
const NEW_A_DAY = 20, MOST = 300;

/** Reads cards from the ways in which models and spreadsheets write them. */
export function readCards(v: unknown): Pair[] {
  const out: Pair[] = [], add = (front: unknown, back: unknown) => {
    const f = String(front ?? "").trim(), b = String(back ?? "").trim();
    if (f && b && !(/^(front|question|term|word|q)$/i.test(f) && /^(back|answer|definition|meaning|translation|a)$/i.test(b))) out.push({ front: f.slice(0, 2000), back: b.slice(0, 4000) });
  };
  if (typeof v === "string") {
    const text = v.replace(/^```\w*\n|\n```\s*$/g, "").trim();
    if (/^[[{]/.test(text)) try { return readCards(JSON.parse(text)); } catch { /* It is ordinary text after all. */ }
    const asked = [...text.matchAll(/^\W*(?:q|question|front)\d*\W*:\W*(.+?)\n+\W*(?:a|answer|back)\d*\W*:\W*([\s\S]+?)(?=\n+\W*(?:q|question|front)\d*\W*:|\s*$)/gim)];
    if (asked.length) asked.forEach((m) => add(m[1].replace(/\*+$/, ""), m[2]));
    else if (/\|/.test(text)) for (const l of text.split("\n")) { const [f, ...b] = l.trim().replace(/^\||\|$/g, "").split("|"); if (!/^[\s:|-]*$/.test(l)) add(f, b.join("|")); }
    else toRows(text).forEach(([f, ...b]) => add(f, b.join(", ")));
    return out;
  }
  const list = Array.isArray(v) ? v : v && typeof v === "object" ? ((v as any).cards ?? Object.entries(v)) : [];
  for (const x of Array.isArray(list) ? list : []) {
    if (typeof x === "string") out.push(...readCards(x));
    else if (Array.isArray(x)) add(x[0], x[1]);
    else if (x) { const k = Object.values(x); add((x as any).front ?? (x as any).question ?? (x as any).term ?? k[0], (x as any).back ?? (x as any).answer ?? (x as any).definition ?? k[1]); }
  }
  return out;
}

const today = () => new Date().setHours(0, 0, 0, 0);
/** New cards come in a few at a time, because each one returns several times in the days after. */
const roomForNew = (deck: string) => Math.max(0, NEW_A_DAY - (db.prepare("SELECT count(*) AS n FROM cards WHERE deck=? AND started>=?").get(deck, today()) as any).n);
const waiting = (deck: string) => {
  const c = db.prepare("SELECT count(*) AS cards, sum(started IS NULL) AS fresh, sum(started IS NOT NULL AND due<=?) AS due, min(CASE WHEN started IS NOT NULL THEN due END) AS next FROM cards WHERE deck=?").get(Date.now(), deck) as any;
  return { cards: c.cards as number, due: (c.due || 0) as number, fresh: Math.min(c.fresh || 0, roomForNew(deck)), later: c.fresh || 0, next: c.next as number | null };
};
export const decks = () => (db.prepare("SELECT id,name,created FROM decks ORDER BY created DESC").all() as any[]).map((d) => ({ ...d, ...waiting(d.id) }));
const deckOf = (id: string) => { const d = db.prepare("SELECT id,name,created FROM decks WHERE id=?").get(id) as { id: string; name: string; created: number } | undefined; if (!d) throw notFound("That deck"); return d; };
export const deck = (id: string) => ({ ...deckOf(id), ...waiting(id), list: db.prepare("SELECT id,front,back,due,started FROM cards WHERE deck=? ORDER BY rowid").all(id) });
export function saveDeck(b: { id?: string; name?: string }) {
  const name = b.name?.trim().slice(0, 120);
  if (!name) throw new AppError("Give the deck a name.");
  const id = b.id || newId();
  if (b.id) { deckOf(b.id); db.prepare("UPDATE decks SET name=? WHERE id=?").run(name, b.id); } else db.prepare("INSERT INTO decks VALUES(?,?,?)").run(id, name, Date.now());
  announce("cards");
  return { id };
}
export function deleteDeck(id: string) { db.prepare("DELETE FROM decks WHERE id=?").run(id); announce("cards"); }
/** Adds the cards that the deck doesn't have yet, judged by their front. */
export function addCards(id: string, cards: Pair[]) {
  deckOf(id);
  if (!cards.length) throw new AppError("No cards were found. Write one card on each line, as front | back.");
  if (cards.length > MOST) throw new AppError(`That is more than ${MOST} cards at once. Split them up.`);
  const has = db.prepare("SELECT 1 FROM cards WHERE deck=? AND front=? COLLATE NOCASE"), put = db.prepare("INSERT INTO cards(id,deck,front,back,timing,due) VALUES(?,?,?,?,'',?)");
  let added = 0;
  db.exec("BEGIN");
  try { for (const c of cards) if (!has.get(id, c.front)) { put.run(newId(), id, c.front, c.back, Date.now()); added++; } db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
  announce("cards");
  return { added, already: cards.length - added };
}
export function changeCard(id: string, b: Partial<Pair>) {
  const c = db.prepare("SELECT front,back FROM cards WHERE id=?").get(id) as unknown as Pair | undefined;
  if (!c) throw notFound("That card");
  const front = b.front?.trim() ?? c.front, back = b.back?.trim() ?? c.back;
  if (!front || !back) throw new AppError("A card needs both sides.");
  db.prepare("UPDATE cards SET front=?, back=? WHERE id=?").run(front.slice(0, 2000), back.slice(0, 4000), id);
  announce("cards");
}
export function deleteCard(id: string) { db.prepare("DELETE FROM cards WHERE id=?").run(id); announce("cards"); }

const timing = (r: any): Timing => { if (!r.timing) return createEmptyCard(new Date()); const t = JSON.parse(r.timing); return { ...t, due: new Date(t.due), last_review: t.last_review ? new Date(t.last_review) : undefined }; };
/** The card to show now, with how long each answer would put it away. */
export function nextCard(id: string) {
  deckOf(id);
  const w = waiting(id), row = (db.prepare("SELECT * FROM cards WHERE deck=? AND started IS NOT NULL AND due<=? ORDER BY due LIMIT 1").get(id, Date.now())
    ?? (w.fresh ? db.prepare("SELECT * FROM cards WHERE deck=? AND started IS NULL ORDER BY rowid LIMIT 1").get(id) : undefined)) as any;
  if (!row) return { card: null, ...w };
  const now = new Date(), all = plan.repeat(timing(row), now);
  return { card: { id: row.id, front: row.front, back: row.back }, waits: ([1, 2, 3, 4] as Grade[]).map((g) => all[g].card.due.getTime() - now.getTime()), ...w };
}
export function rate(id: string, grade: number) {
  const row = db.prepare("SELECT * FROM cards WHERE id=?").get(id) as any;
  if (!row) throw notFound("That card");
  if (![1, 2, 3, 4].includes(grade)) throw new AppError("Choose one of the four answers.");
  const { card } = plan.next(timing(row), new Date(), grade as Grade);
  db.prepare("UPDATE cards SET timing=?, due=?, started=COALESCE(started,?) WHERE id=?").run(JSON.stringify(card), card.due.getTime(), Date.now(), id);
  announce("cards");
  return nextCard(row.deck);
}

const wants = /\b(flash ?cards?|study cards?|index cards?|anki|decks?|memori[sz]e|vocabulary|vocab|revis(e|ion)|quiz(zes)?|exam|learn(ing)? (words|terms|dates|facts))\b|lernkart|karteikart|vokabel|fiches? de r[eé]vision|tarjetas? de (estudio|memoria)|flashcard|单词卡|単語カード|플래시카드/i;
export const cardTool: ToolSpec = { name: "make_cards", label: "Make study cards", kind: "show", hint: wants, description: "Save flash cards to a deck on LocAI's Study page, where the user practises them. Use it when the user wants cards to learn from. Each front asks for one fact and each back is short.", parameters: { type: "object", properties: {
  deck: { type: "string", description: "Name of the deck, such as Spanish verbs. An existing deck with this name gets the new cards." },
  cards: { type: "string", description: "One card on each line, written as front | back. Example:\nCapital of Peru | Lima\nCapital of Chile | Santiago" } }, required: ["deck", "cards"] } };
export interface DeckView { id: string; name: string; added: number; cards: Pair[] }
export function makeCards(a: any): DeckView & { already: number } {
  const name = String(a.deck ?? "").trim() || "Study cards", cards = readCards(a.cards);
  if (!cards.length) throw new AppError("No cards were found. Write one card on each line, as front | back.");
  const had = db.prepare("SELECT id,name FROM decks WHERE name=? COLLATE NOCASE").get(name) as { id: string; name: string } | undefined, id = had?.id ?? saveDeck({ name }).id;
  return { id, name: had?.name ?? name.slice(0, 120), cards: cards.slice(0, 5), ...addCards(id, cards) };
}
