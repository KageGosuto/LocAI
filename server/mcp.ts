// Connects to MCP servers, which add tools from other programs.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AppError, announce, db, errText, newId, secretGet, secretSet, VERSION } from "./core.ts";
import { splitArgs } from "./engine.ts";
import type { ToolSpec } from "./tools.ts";

interface Config { type: "command" | "url"; target: string }
interface Conn { client: Client; tools: ToolSpec[] }
const conns = new Map<string, Promise<Conn>>();
const problems = new Map<string, string>();

const rows = () => (db.prepare("SELECT * FROM mcp ORDER BY name").all() as any[]).map((r) => ({ id: r.id as string, name: r.name as string, enabled: !!r.enabled, ...(JSON.parse(r.config) as Config) }));
type Row = ReturnType<typeof rows>[number];

function connect(r: Row) {
  let p = conns.get(r.id);
  if (p) return p;
  p = (async () => {
    const client = new Client({ name: "LocAI", version: VERSION });
    const extra = JSON.parse(secretGet(`mcp:${r.id}`) || "{}") as Record<string, string>;
    if (r.type === "url") checkLocal(r.target);
    if (r.type === "url") await client.connect(new StreamableHTTPClientTransport(new URL(r.target), { requestInit: { headers: extra, redirect: "error" } }) as any);
    else {
      const [command, ...args] = splitArgs(r.target);
      await client.connect(new StdioClientTransport({ command, args, env: { ...getDefaultEnvironment(), ...extra }, stderr: "ignore" }));
    }
    client.onclose = () => conns.delete(r.id);
    const { tools } = await client.listTools();
    problems.delete(r.id);
    const slug = r.name.replace(/\W+/g, "_").slice(0, 20);
    return { client, tools: tools.map((t) => ({ name: `${slug}__${t.name}`.slice(0, 64), label: `${r.name}: ${t.name}`, kind: "mcp", description: t.description || t.name, parameters: t.inputSchema, server: r.id, remote: t.name })) };
  })();
  conns.set(r.id, p);
  p.catch((e) => { conns.delete(r.id); problems.set(r.id, errText(e)); announce("mcp"); });
  return p;
}

export async function mcpTools() {
  const all = await Promise.allSettled(rows().filter((r) => r.enabled).map(connect));
  return all.flatMap((r) => (r.status === "fulfilled" ? r.value.tools : []));
}
export async function callMcp(id: string, name: string, args: any, signal: AbortSignal) {
  const r = rows().find((x) => x.id === id);
  if (!r) throw new AppError("That tool server was removed.");
  const { client } = await connect(r);
  const out: any = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: 120000 });
  const text = (out.content || []).map((c: any) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  if (out.isError) throw new AppError(text || "The tool reported an error.");
  return text;
}
export const mcpList = async () => {
  await Promise.allSettled(rows().filter((r) => r.enabled).map((r) => Promise.race([connect(r), new Promise((ok) => setTimeout(ok, 8000))])));
  return Promise.all(rows().map(async (r) => {
    const c = conns.has(r.id) ? await Promise.race([conns.get(r.id)!.catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), 50))]) : null;
    return { ...r, tools: c?.tools.map((t) => t.remote) || [], error: problems.get(r.id) };
  }));
};
async function drop(id: string) {
  const c = conns.get(id);
  conns.delete(id);
  problems.delete(id);
  await c?.then((x) => x.client.close()).catch(() => {});
}
/** Tool servers stay on this computer, like the models. */
function checkLocal(target: string) {
  let u: URL;
  try { u = new URL(target); } catch { throw new AppError("The address should look like http://127.0.0.1:3000/mcp."); }
  if (!/^https?:$/.test(u.protocol) || !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) throw new AppError("LocAI only connects to tool servers on this computer.");
}
export async function saveMcp(b: { id?: string; name: string; type: string; target: string; enabled?: boolean; secrets?: Record<string, string> }) {
  if (!b.name?.trim() || !b.target?.trim()) throw new AppError("Give the server a name and an address or command.");
  if (b.type === "url") checkLocal(b.target);
  const id = b.id || newId();
  await drop(id);
  db.prepare("INSERT INTO mcp VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, config=excluded.config, enabled=excluded.enabled").run(id, b.name.trim(), JSON.stringify({ type: b.type === "url" ? "url" : "command", target: b.target.trim() }), b.enabled === false ? 0 : 1);
  if (b.secrets) secretSet(`mcp:${id}`, Object.keys(b.secrets).length ? JSON.stringify(b.secrets) : "");
  announce("mcp");
}
export async function deleteMcp(id: string) {
  await drop(id);
  db.prepare("DELETE FROM mcp WHERE id=?").run(id);
  secretSet(`mcp:${id}`, "");
  announce("mcp");
}
export const closeMcp = () => Promise.all([...conns.keys()].map(drop));
