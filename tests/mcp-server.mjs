import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
const s = new McpServer({ name: "t", version: "1" });
s.registerTool("ping", { description: "Replies with pong" }, async () => ({ content: [{ type: "text", text: `pong ${process.env.WORD || ""}` }] }));
await s.connect(new StdioServerTransport());
