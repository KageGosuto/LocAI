// A small tool server for the tests. It runs as a program, or over HTTP with a sign-in when started with --http.
import { McpServer, createMcpHandler, inputRequired } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const schema = (properties = {}) => ({ "~standard": { version: 1, vendor: "test", validate: (value) => ({ value }), jsonSchema: { input: () => ({ type: "object", properties }), output: () => ({ type: "object", properties }) } } });
export function server() {
  const s = new McpServer({ name: "t", version: "1" }, { capabilities: { tools: { listChanged: true } }, instructions: "Try ping." });
  s.registerTool("ping", { description: "Replies with pong", annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: `pong ${process.env.WORD || ""}` }] }));
  s.registerTool("picture", { description: "Returns a picture" }, async () => ({ content: [{ type: "image", data: png, mimeType: "image/png" }, { type: "resource_link", uri: "https://example.com/more", name: "More" }] }));
  s.registerTool("wipe", { description: "Deletes everything", annotations: { destructiveHint: true } }, async () => ({ content: [{ type: "text", text: "gone" }] }));
  s.registerTool("fail", { description: "Always fails" }, async () => ({ isError: true, content: [{ type: "text", text: "it broke" }] }));
  s.registerTool("book", { description: "Books a table" }, async (c) => {
    const a = c.mcpReq.inputResponses?.who;
    if (!a) return inputRequired({ inputRequests: { who: inputRequired.elicit({ message: "Whose name?", requestedSchema: { type: "object", properties: { name: { type: "string", title: "Name" } }, required: ["name"] } }) } });
    return { content: [{ type: "text", text: a.action === "accept" ? `booked for ${a.content.name}` : `not booked: ${a.action}` }] };
  });
  s.registerTool("compose", { description: "Has the model write" }, async (c) => {
    const a = c.mcpReq.inputResponses?.text;
    return a ? { content: [{ type: "text", text: `wrote: ${[a.content].flat()[0].text}` }] } : inputRequired({ inputRequests: { text: inputRequired.createMessage({ messages: [{ role: "user", content: { type: "text", text: "Write a line." } }], maxTokens: 50 }) } });
  });
  s.registerResource("menu", "test://menu", { description: "Today's menu" }, async (uri) => ({ contents: [{ uri: uri.href, text: "soup and bread" }] }));
  s.registerPrompt("haiku", { description: "Asks for a haiku" }, async () => ({ messages: [{ role: "user", content: { type: "text", text: "Write a haiku about rain." } }] }));
  return s;
}

/** The same server on the web, behind a sign-in. */
export async function webServer({ auth = true } = {}) {
  const codes = new Map(), tokens = new Set(), seen = { registered: 0, calls: 0 }, handler = createMcpHandler(() => server());
  const h = http.createServer(async (q, r) => {
    const base = `http://127.0.0.1:${h.address().port}`, u = new URL(q.url, base);
    const chunks = []; for await (const c of q) chunks.push(c);
    const body = Buffer.concat(chunks), json = (o, status = 200) => { r.writeHead(status, { "content-type": "application/json" }); r.end(JSON.stringify(o)); };
    if (u.pathname.startsWith("/.well-known/oauth-protected-resource")) return json({ resource: `${base}/mcp`, authorization_servers: [base] });
    if (u.pathname.startsWith("/.well-known/oauth-authorization-server")) return json({ issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"] });
    if (u.pathname === "/register") { seen.registered++; return json({ ...JSON.parse(body), client_id: "c1" }, 201); }
    if (u.pathname === "/authorize") { const code = randomUUID(); codes.set(code, u.searchParams.get("code_challenge")); const back = new URL(u.searchParams.get("redirect_uri")); back.searchParams.set("code", code); back.searchParams.set("state", u.searchParams.get("state")); r.writeHead(302, { location: back.href }); return r.end(); }
    if (u.pathname === "/token") {
      const p = new URLSearchParams(body.toString()), good = codes.get(p.get("code")) === createHash("sha256").update(p.get("code_verifier") || "").digest("base64url");
      if (!good) return json({ error: "invalid_grant" }, 400);
      await new Promise((ok) => setTimeout(ok, 60));
      const t = randomUUID(); tokens.add(t); return json({ access_token: t, token_type: "Bearer", expires_in: 3600 });
    }
    if (u.pathname !== "/mcp") return json({ error: "no" }, 404);
    if (auth && !tokens.has((q.headers.authorization || "").slice(7))) {
      await new Promise((ok) => setTimeout(ok, 200)); // Long enough for a sign-in to finish while a connection without it still waits.
      r.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` }); return r.end(); }
    seen.calls++;
    const out = await handler.fetch(new Request(u, { method: q.method, headers: Object.entries(q.headers).filter(([k]) => !["connection", "content-length", "transfer-encoding"].includes(k)), body: ["GET", "HEAD"].includes(q.method) ? undefined : body }));
    r.writeHead(out.status, Object.fromEntries(out.headers)); if (out.body) for await (const c of out.body) r.write(c); r.end();
  });
  await new Promise((ok) => h.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${h.address().port}/mcp`, seen, revoke: () => tokens.clear(), close: () => { h.close(); h.closeAllConnections(); } };
}
if (process.argv[1]?.endsWith("mcp-server.mjs")) await server().connect(new StdioServerTransport());
