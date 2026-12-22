// Lets any chat model use tools. Many models were trained to call them, and the engine reads those calls. For the rest,
// the tools are described in plain words and the calls are read out of the answer.
import { AppError, newId } from "./core.ts";

export interface ToolCall { id: string; name: string; args: string }

/** Small models often wrap or slightly break their arguments, so repair the common cases. */
export function parseArgs(raw: string): any {
  const tries = [raw, raw.replace(/^[^{]*?(\{[\s\S]*\})[^}]*$/, "$1"), raw.replace(/```(?:json)?/g, "").trim(), raw.replace(/,\s*([}\]])/g, "$1"), `${raw}}`, `${raw}"}`, raw.replace(/\\(?!["\\/bfnrtu])/g, "\\\\"), escapeBreaks(raw), escapeBreaks(`${raw}}`), raw.replace(/\}+"\)?\s*$/, '"}'), raw.replace(/\}+"\)?\s*$/, '"}}')];
  for (const t of tries) { try { const v = JSON.parse(t || "{}"); if (typeof v === "string") return parseArgs(v); if (v && typeof v === "object") return v; } catch { /* Try the next repair. */ } }
  throw new AppError("The model's tool call isn't valid JSON. Send the arguments again as one JSON object.");
}
// Names that models use for the same thing, usually from the tools they saw in training. The first tool that exists is meant.
const alsoCalled: Record<string, string> = Object.fromEntries(Object.entries({
  "write_file": "create_file make_file save_file new_file file_write write_to_file", "edit_file": "modify_file update_file replace_in_file str_replace change_file", "read_file": "open_file view_file cat file_read get_file read_text_file",
  "list_folder": "list_files list_directory list_dir ls dir view_folder read_folder", "find_files": "search_files find_file file_search grep", "create_folder": "make_folder new_folder create_directory make_directory create_dir mkdir",
  "move_file": "rename_file rename move mv move_folder rename_folder", "delete_file": "remove_file delete remove rm trash_file delete_folder", "web_search": "search_web google_search google internet_search brave_search duckduckgo_search search_internet",
  "read_page": "open_url fetch_url fetch open_page visit_page read_url get_url web_fetch open_website read_webpage", "run_python": "python execute_python python_interpreter code_interpreter execute_code run_python_code", "run_command": "shell bash terminal execute_command run_shell powershell run_terminal_command",
  "search_documents": "document_search search_document search_docs file_search_documents", "create_document": "create_word_document make_document write_document create_docx", "create_spreadsheet": "create_excel create_excel_file make_spreadsheet create_xlsx", "create_slides": "create_presentation create_powerpoint make_slides make_presentation create_pptx",
  "create_chart": "draw_chart make_chart plot_chart bar_chart create_graph",
}).flatMap(([tool, names]) => names.split(" ").map((n) => [n, tool])));
/** Finds the tool a model means when it leaves out the server's name or changes the spelling a little. */
export function pickTool(name: unknown, all: string[]) {
  const n = String(name ?? "").trim().replace(/^(functions?|tools?|default_api)[.:]/, "").replace(/\(\)$/, "");
  if (all.includes(n)) return n;
  const low = n.toLowerCase().replace(/[\s-]+/g, "_"), same = all.filter((k) => k.toLowerCase() === low), end = all.filter((k) => k.toLowerCase().endsWith(`__${low}`));
  return same.length === 1 ? same[0] : low && end.length === 1 ? end[0] : nickname(low, all);
}
/** A server's own tools are never picked this way, because their names say nothing about what they do. */
function nickname(n: string, all: string[]) { const t = Object.hasOwn(alsoCalled, n) ? alsoCalled[n] : ""; return all.includes(t) ? t : t === "run_python" && all.includes("run_code") ? "run_code" : undefined; }
/** Gives arguments the names that the tool uses, when a needed one is missing and the model used a common other word for it. */
export function mendArgs(args: any, parameters: any) {
  const words: Record<string, string[]> = { path: ["file_path", "filepath", "file", "filename", "file_name", "folder", "directory", "dir", "name"], content: ["text", "contents", "data", "body"], query: ["q", "search", "search_query", "text", "question"], url: ["address", "link", "page", "uri"], command: ["cmd", "script", "code"], code: ["script", "python", "source", "command"], from: ["source", "old_path", "src", "path", "old_name"], to: ["destination", "new_path", "dest", "target", "new_name"], name: ["file_name", "filename", "path", "file", "title"], text: ["content", "body"] };
  const known = parameters?.properties || {};
  for (const k of parameters?.required || []) {
    if (args[k] !== undefined || !Object.hasOwn(words, k)) continue;
    const other = words[k].find((w) => typeof args[w] === "string" && !(w in known));
    if (other) { args[k] = args[other]; delete args[other]; }
  }
  if (known.code && typeof args.code === "string") args.code = realBreaks(args.code);
  return args;
}
/** Small models write the line breaks of a program as \\n. Outside quotes that is never valid Python, so it can only mean a break. */
export function realBreaks(code: string) {
  if (code.includes("\n") || !code.includes("\\n")) return code;
  let out = "", quote = "";
  for (let i = 0; i < code.length; i++) {
    const c = code[i], next = code[i + 1];
    if (c === "\\") { out += quote || !"nrt\"'".includes(next ?? " ") ? c + (next ?? "") : next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "" : (quote = next); i++; continue; }
    if (quote ? c === quote : c === '"' || c === "'") quote = quote ? "" : c;
    out += c;
  }
  return out;
}
/** Models often end a script with the answer but forget to print it, and then make one up. This prints it, as a notebook would. */
export function showLast(code: string) {
  if (/\bprint\s*\(|\bwrite\s*\(|'{3}|"{3}|^\s*(plt|fig|ax)\b/m.test(code)) return code;
  const lines = code.trimEnd().split("\n"), last = lines.at(-1)!, open = (s: string) => (s.match(/[([{]/g)?.length || 0) - (s.match(/[)\]}]/g)?.length || 0);
  if (/^\s|\\$|;/.test(last) || open(last) || open(code) || /\\$/.test(lines.at(-2) ?? "")) return code;
  const name = last.match(/^([A-Za-z_]\w*)\s*(?:[-+*/%]|\/\/|\*\*)?=(?!=)/)?.[1];
  if (name) return `${code.trimEnd()}\nprint(${name})\n`;
  if (/^(?:import|from|def|class|if|elif|else|for|while|with|try|except|finally|return|pass|raise|del|assert|global|nonlocal|async|await|break|continue|match)\b|^[#@]/.test(last) || /(?<![=!<>])=(?!=)/.test(last.replace(/\([^()]*\)/g, ""))) return code;
  return `${[...lines.slice(0, -1), `_last = (${last.replace(/\s+#.*$/, "")})`].join("\n")}\nif _last is not None: print(_last)\n`;
}
/** Line breaks typed straight into a JSON string. */
function escapeBreaks(s: string) {
  let out = "", inside = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && inside) { out += c + (s[++i] ?? ""); continue; }
    if (c === '"') inside = !inside;
    out += inside && c === "\n" ? "\\n" : inside && c === "\r" ? "" : inside && c === "\t" ? "\\t" : c;
  }
  return out;
}

const fence = "```";
const block = (name: string, args: any) => `${fence}tool\n${JSON.stringify({ name, arguments: args })}\n${fence}`;

/** The tools as text, for models whose own chat format has no place for them. */
export function toolGuide(tools: any[]) {
  const list = tools.map(({ function: f }) => {
    const p = f.parameters?.properties || {}, required = new Set(f.parameters?.required || []);
    const args = Object.entries<any>(p).map(([k, v]) => `    ${k} (${v.enum ? v.enum.map((x: any) => JSON.stringify(x)).join(" or ") : v.type === "object" || v.type === "array" ? JSON.stringify(v) : v.type || "any"}${required.has(k) ? "" : ", optional"})${v.description ? `: ${v.description}` : ""}`);
    return `- ${f.name}: ${f.description}${args.length ? `\n${args.join("\n")}` : ""}`;
  });
  const known = tools.some((t) => t.function.name === "read_file"), first = tools[0].function;
  const sample = known ? block("read_file", { path: "notes.txt" }) : block(first.name, Object.fromEntries((first.parameters?.required || []).map((k: string) => [k, "..."])));
  return `You have tools that really work. To use one, reply with a block like this and nothing else, then stop:\n\n${sample}\n\nThe result comes back in the next message. After that, use another tool or answer the user in normal words. Never write your own code or commands in place of a tool, never invent a result, and never say you can't do something that a tool here does. If the question needs no tool, answer it directly.\n\nTools:\n${list.join("\n")}`;
}

/** Rewrites a conversation so that calls and their results are ordinary messages that take turns. */
export function asText(messages: any[], tools: any[]) {
  const out: any[] = [];
  const names = new Map<string, string>();
  const add = (role: string, content: any) => {
    const last = out.at(-1);
    if (last?.role !== role) return void out.push({ role, content });
    if (typeof last.content === "string" && typeof content === "string") last.content = [last.content, content].filter(Boolean).join("\n\n");
    else last.content = [last.content, content].flatMap((c) => (typeof c === "string" ? [{ type: "text", text: c }] : c));
  };
  const guide = tools.length ? toolGuide(tools) : "";
  if (guide && messages[0]?.role !== "system") add("system", guide);
  for (const m of messages) {
    if (m.role === "system") add("system", [m.content, guide].filter(Boolean).join("\n\n"));
    else if (m.role === "tool") add("user", `Result of ${names.get(m.tool_call_id) || "the tool"}:\n${m.content}`);
    else if (m.tool_calls) {
      const calls = m.tool_calls.map((c: any) => { names.set(c.id, c.function.name); return block(c.function.name, parseArgs(c.function.arguments)); });
      add("assistant", [m.content, ...calls].filter(Boolean).join("\n\n"));
    } else add(m.role, m.content);
  }
  // Small models forget the tools by the time they reach the question, so it ends with a reminder.
  const last = out.at(-1), hint = "(If one of your tools can do this, reply with its tool block now.)";
  if (guide && messages.at(-1)?.role === "user") { if (typeof last.content === "string") last.content += `\n\n${hint}`; else last.content.push({ type: "text", text: hint }); }
  return out;
}

const tagStart = ["<tool_call>", "<|tool_call|>", "<function_call>", "[TOOL_CALLS]", "<|python_tag|>", "<tools>"];
const starts = [fence, ...tagStart, "{"];

/** Finds calls that a model wrote as text. Everything else goes on to onText with as little delay as possible. */
export class CallReader {
  calls: ToolCall[] = [];
  private buf = "";
  private code = false;
  private readonly specs: Map<string, any>;
  /** With first, everything after the first call is dropped. */
  constructor(tools: any[], private onText: (s: string) => void, private first = false) { this.specs = new Map(tools.map((t) => [t.function.name, t.function])); }

  push(s: string) { this.buf += s; while (this.step()); }
  end() {
    if (this.first && this.calls.length) return;
    const rest = this.buf;
    this.buf = "";
    if (!rest) return;
    const found = this.code ? [] : this.read(rest);
    if (found.length) this.calls.push(...found); else this.emit(rest);
  }
  private emit(s: string) { if (s) this.onText(s); }
  private pass(n: number) { this.emit(this.buf.slice(0, n)); this.buf = this.buf.slice(n); return n > 0; }

  private step(): boolean {
    if (this.first && this.calls.length) { this.buf = ""; return false; }
    const b = this.buf;
    if (this.code) {
      // Inside an ordinary code block, so nothing here is a call.
      const close = b.match(/(^|\n)[ \t]*```[^\n]*/);
      if (close) { this.code = false; return this.pass(close.index! + close[0].length); }
      return this.pass(Math.max(0, b.lastIndexOf("\n"))) && false;
    }
    let at = 0;
    for (;;) {
      const nl = b.indexOf("\n", at), line = b.slice(at, nl < 0 ? undefined : nl).trimStart(), begins = starts.find((x) => line.startsWith(x));
      if (begins) break;
      if (nl < 0) return line && !starts.some((x) => x.startsWith(line)) ? this.pass(b.length) && false : this.pass(at) && false;
      at = nl + 1;
    }
    if (at) return this.pass(at);
    const open = b.length - b.trimStart().length, body = b.slice(open);
    if (body.startsWith(fence)) {
      const nl = body.indexOf("\n");
      if (nl < 0) return false;
      const lang = body.slice(3, nl).trim().toLowerCase(), inner = body.slice(nl + 1), head = inner.trimStart();
      const named = [...this.specs.keys()].flatMap((n) => [`${n}(`, `print(${n}(`]).some((n) => (head.length < n.length ? n.startsWith(head) : head.startsWith(n)));
      if (!/^(tool|tool_code|tool_call|tool_calls|json|python|function|)$/.test(lang) || (head && !/^[{[]/.test(head) && !named)) { this.code = true; return this.pass(open + nl); }
      const close = inner.search(/(^|\n)[ \t]*```/);
      // Some models close the block on the same line as the call.
      const tight = close < 0 ? inner.search(/[}\])]```/) : -1;
      if (close < 0 && tight < 0) return false;
      const stop = open + nl + 1 + (close >= 0 ? close + inner.slice(close).indexOf(fence) : tight + 1) + 3;
      return this.settle(stop);
    }
    const tag = tagStart.find((t) => body.startsWith(t));
    if (tag) {
      const end = tag[0] === "<" ? body.indexOf(tag.replace("<", "</")) : -1;
      return end < 0 ? false : this.settle(open + end + tag.length + 1);
    }
    if (body.length > 24 && !/^\{\s*"(name|tool|tool_name|function|type|action|arguments|parameters)"/.test(body)) { const nl = b.indexOf("\n", open); return this.pass(nl < 0 ? b.length : nl + 1); }
    const end = balanced(body);
    return end < 0 ? false : this.settle(open + end);
  }
  private settle(n: number) {
    const found = this.read(this.buf.slice(0, n));
    if (!found.length) return this.pass(n);
    this.calls.push(...found);
    this.buf = this.buf.slice(n);
    return true;
  }

  private match(name: unknown) { return pickTool(name, [...this.specs.keys()]); }
  private read(text: string): ToolCall[] {
    const sure = /```tool\b/.test(text);
    const t = text.replace(/```\w*|<\/?(\|)?(tool_call|function_call|tools)(\|)?>|\[\/?TOOL_CALLS\]|<\|python_tag\|>/g, "\n").trim();
    const out: ToolCall[] = [];
    const add = (name: string, args: any) => out.push({ id: newId("call_"), name, args: typeof args === "string" ? args : JSON.stringify(args ?? {}) });
    const one = (o: any) => {
      if (Array.isArray(o)) return o.forEach(one);
      if (!o || typeof o !== "object") return;
      const f = o.function && typeof o.function === "object" ? o.function : o, said = f.name ?? f.tool ?? f.tool_name ?? f.function ?? f.action, name = this.match(said);
      if (!name && !(sure && typeof said === "string")) return;
      // Data that only looks like a call, such as a list of names, stays in the answer.
      if (!sure && name && nickname(String(said).toLowerCase(), [name]) && !(f.arguments ?? f.parameters ?? f.args ?? f.input)) return;
      const { name: _n, tool: _t, tool_name: _tn, function: _f, action: _a, type: _ty, id: _i, ...rest } = f;
      add(name || String(said), f.arguments ?? f.parameters ?? f.args ?? f.input ?? rest);
    };
    if (/^[{[]/.test(t)) {
      let rest = t;
      while (/^[{[]/.test(rest)) {
        const end = balanced(rest);
        try { one(rest[0] === "[" ? JSON.parse(end < 0 ? rest : rest.slice(0, end)) : parseArgs(end < 0 ? rest : rest.slice(0, end))); } catch { break; }
        if (end < 0) break;
        rest = rest.slice(end).replace(/^[\s,;]+/, "");
      }
      return out;
    }
    const call = t.match(/^(?:print\()?([\w.]+)\(([\s\S]*?)\)?\)\s*$/), name = call && this.match(call[1]);
    if (name) {
      const args: any = {}, value = (v: string) => (/^["']/.test(v) ? v.slice(1, -1).replace(/\\n/g, "\n").replace(/\\(["'\\])/g, "$1") : v === "True" ? true : v === "False" ? false : v === "None" ? undefined : Number(v));
      const lit = `"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|-?\\d+(?:\\.\\d+)?|True|False|None`;
      for (const m of call![2].matchAll(new RegExp(`(\\w+)\\s*=\\s*(${lit})`, "g"))) args[m[1]] = value(m[2]);
      const alone = call![2].trim().match(new RegExp(`^(${lit})$`)), p = this.specs.get(name).parameters;
      if (alone) args[p?.required?.[0] || Object.keys(p?.properties || {})[0]] = value(alone[1]);
      add(name, args);
    }
    return out;
  }
}
/** Where the bracket that opens the text is closed, or -1. */
function balanced(s: string) {
  let depth = 0, inside = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inside) { if (c === "\\") i++; else if (c === '"') inside = false; continue; }
    if (c === '"') inside = true;
    else if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && !--depth) return i + 1;
  }
  return -1;
}
