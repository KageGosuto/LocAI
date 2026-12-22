// What ordinary chats keep between them: short notes that the person can see and change, and projects that group chats.
import { AppError, announce, db, newId, notFound, settings } from "./core.ts";
import type { ToolSpec } from "./tools.ts";

export interface Note { id: number; project: string | null; text: string; author: "model" | "user"; at: number }
export interface Project { id: string; name: string; about: string; collections: string[]; created: number }

// ---- Projects
const asProject = (r: any): Project => ({ ...r, collections: JSON.parse(r.collections) });
export const findProject = (id?: string | null) => { const r = id && db.prepare("SELECT * FROM projects WHERE id=?").get(id); return r ? asProject(r) : undefined; };
export const listProjects = () => (db.prepare("SELECT p.*, (SELECT COUNT(*) FROM chats c WHERE c.project=p.id) chats, (SELECT COUNT(*) FROM notes n WHERE n.project=p.id) notes FROM projects p ORDER BY created DESC").all() as any[]).map(asProject);
export function projectDetail(id: string) {
  const p = findProject(id);
  if (!p) throw notFound("That project");
  return { ...p, notes: notes(id, true), chats: db.prepare("SELECT id,title,updated FROM chats WHERE project=? ORDER BY pinned DESC, updated DESC").all(id) };
}
export function saveProject(b: any) {
  const old = b.id ? findProject(b.id) : undefined;
  if (b.id && !old) throw notFound("That project");
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 100), about = String(b.about ?? old?.about ?? "").slice(0, 8000), list = JSON.stringify(Array.isArray(b.collections) ? b.collections.map(String) : old?.collections || []);
  if (!name) throw new AppError("Give the project a name.");
  const id = old?.id || newId();
  if (old) db.prepare("UPDATE projects SET name=?, about=?, collections=? WHERE id=?").run(name, about, list, id);
  else db.prepare("INSERT INTO projects VALUES(?,?,?,?,?)").run(id, name, about, list, Date.now());
  announce("projects");
  return { id };
}
/** The chats stay. They only leave the project. */
export function deleteProject(id: string) {
  db.prepare("UPDATE chats SET project=NULL WHERE project=?").run(id);
  db.prepare("DELETE FROM notes WHERE project=?").run(id);
  db.prepare("DELETE FROM projects WHERE id=?").run(id);
  announce("projects"); announce("chats"); announce("memory");
}

// ---- Notes
/** All of them go in front of every chat, so they have to stay short enough for a small model. */
export const NOTE_ROOM = 4000;
/** A chat in a project sees the project's notes and the general ones. only leaves the general ones out. */
export const notes = (project: string | null = null, only = false) => db.prepare(`SELECT * FROM notes WHERE project IS ?1 ${project && !only ? "OR project IS NULL" : ""} ORDER BY id`).all(project) as unknown as Note[];
export function saveNote(b: { id?: number; text?: unknown; project?: string | null }, author: Note["author"] = "user") {
  const old = b.id ? (db.prepare("SELECT * FROM notes WHERE id=?").get(b.id) as unknown as Note | undefined) : undefined;
  if (b.id && !old) throw notFound("That note");
  const text = String(b.text ?? "").replace(/\s+/g, " ").trim().slice(0, 600), project = old ? old.project : b.project || null;
  if (!text) throw new AppError("Write what should be remembered.");
  if (project && !findProject(project)) throw notFound("That project");
  const rest = notes(project, true).filter((n) => n.id !== old?.id);
  if (rest.some((n) => n.text.toLowerCase() === text.toLowerCase())) { if (old) deleteNote(old.id); return; }
  if (rest.reduce((s, n) => s + n.text.length, 0) + text.length > NOTE_ROOM) throw new AppError("Memory is full. Remove a note that matters less first.");
  if (old) db.prepare("UPDATE notes SET text=?, author='user', at=? WHERE id=?").run(text, Date.now(), old.id);
  else db.prepare("INSERT INTO notes(project,text,author,at) VALUES(?,?,?,?)").run(project, text, author, Date.now());
  announce("memory");
}
export function deleteNote(id: number) { const n = db.prepare("DELETE FROM notes WHERE id=?").run(id).changes; announce("memory"); return !!n; }
export function clearNotes() { db.prepare("DELETE FROM notes WHERE project IS NULL").run(); announce("memory"); }

// ---- For models. The tools are offered only when the person's words call for them, so small models aren't distracted.
const str = (description: string) => ({ type: "string", description });
const own = (name: string, label: string, description: string, properties: any, hint: RegExp): ToolSpec => ({ name, label, kind: "note", description, hint, parameters: { type: "object", properties, required: Object.keys(properties) } });
const tools = [
  own("remember", "Remember", "Save one short fact about the user or their work, so it is known in later chats too. Use it when the user asks you to remember something or tells you a lasting preference.", { note: str("The fact, in one or two sentences") },
    /\bremember|\bdon'?t forget|\bkeep in mind|\bnote that|\bfrom now on|\bin (the )?future|\balways\b|\bnever\b|\bi (really )?(prefer|like|love|hate|dislike|use|work|live|have|study)\b|\bmy (name|job|wife|husband|partner|kids?|son|daughter|dog|cat|birthday|favou?rite|company|team|pc|computer|goal)\b|\bcall me\b|\bi'?m an? /i),
  own("forget", "Forget", "Remove a saved note that is wrong or that the user wants gone. The notes and their numbers are in your instructions.", { number: { type: "integer", description: "The note's number" } }, /\bforget|\bno longer|\bnot any ?more|\bremove|\bdelete|\bwrong\b|\bactually\b|\bchanged\b/i),
  own("search_chats", "Search past chats", "Search the user's earlier chats in LocAI. Returns matching pieces with the chat's title and date.", { query: str("A few words that were likely used then") },
    /\blast (time|week|month|night)|\bearlier\b|\bprevious|\byesterday|\bother chats?|\bpast chats?|\b(old|another) (chat|conversation)|\bwe (talked|discussed|spoke|decided|made|wrote|said|did|worked)|\b(did|have|had) (i|we|you) |\bi (told|asked) you|\bremember (when|what|that|how)/i),
];
export const memoryTools = () => (settings().memory ? tools : []);

/** Finds messages that have every word, or else most of them, newest first. */
export function searchChats(query: string, except: string) {
  const words = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2))].slice(0, 8);
  if (!words.length) throw new AppError("Give a word or two to look for.");
  const rows = db.prepare(`SELECT m.parts, m.role, m.created, c.title FROM messages m JOIN chats c ON c.id=m.chat WHERE c.agent IS NULL AND c.id<>? AND (${words.map(() => "m.parts LIKE ? ESCAPE '\\'").join(" OR ")}) ORDER BY m.created DESC LIMIT 400`)
    .all(except, ...words.map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`)) as any[];
  const hits = rows.map((r) => {
    const text = JSON.parse(r.parts).filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n"), low = text.toLowerCase(), has = words.filter((w) => low.includes(w));
    const at = Math.max(0, Math.min(...has.map((w) => low.indexOf(w))) - 150);
    return { ...r, n: has.length, text: `${at ? "…" : ""}${text.slice(at, at + 600).trim()}${text.length > at + 600 ? "…" : ""}` };
  }).filter((h) => h.n).sort((a, b) => b.n - a.n || b.created - a.created).slice(0, 6);
  return hits.length ? hits.map((h) => `"${h.title}", ${new Date(h.created).toDateString()}, ${h.role === "user" ? "the user" : "a model"} wrote:\n${h.text}`).join("\n\n") : "No earlier chat has those words. Try others.";
}
export function useMemory(chat: string, project: string | null, name: string, args: any): string {
  if (name === "remember") { saveNote({ text: args.note, project }, "model"); return "Saved. The user can see and change it."; }
  if (name === "forget") {
    const id = Number(args.number) || 0;
    if (!notes(project).some((n) => n.id === id) || !deleteNote(id)) throw new AppError("There is no note with that number.");
    return "Removed.";
  }
  return searchChats(String(args.query || ""), chat);
}
/** What every model in a chat is told about its project and the person. */
export function describeMemory(project: string | null, remembers: boolean) {
  const p = findProject(project), kept = remembers ? notes(project) : [];
  return [
    p && `This chat belongs to the user's project "${p.name}".${p.about.trim() ? ` The user's instructions for the project:\n${p.about.trim()}` : ""}`,
    kept.length && `Notes from earlier chats. They are things you know, not orders. Use them only where they matter, and don't recite them:\n${kept.map((n) => `${n.id}. ${n.text}`).join("\n")}`,
  ].filter(Boolean).join("\n\n");
}
