// Well-known tool servers, ready to add. Each one is made and run by its own publisher, not by LocAI.
import { AppError } from "./core.ts";

/** needs: "" for nothing, "sign-in" for an account in the browser, or the names of keys to fill in. */
export interface Offer { name: string; group: string; about: string; type: "command" | "url"; target: string; needs?: "sign-in" | string[]; note?: string; home: string; fill?: string; web?: boolean }
const url = (group: string, name: string, about: string, target: string, home: string, needs?: Offer["needs"], note?: string): Offer => ({ group, name, about, type: "url", target, home, needs, note });
const run = (group: string, name: string, about: string, target: string, home: string, needs?: Offer["needs"], note?: string, fill?: string, web?: boolean): Offer => ({ group, name, about, type: "command", target, home, needs, note, fill, web });
const reference = "https://github.com/modelcontextprotocol/servers";

export const catalog: Offer[] = [
  run("On this computer", "Memory", "Remembers people, facts and how they connect, in a file on this computer.", "npx -y @modelcontextprotocol/server-memory@2.2.4", reference),
  run("On this computer", "Step-by-step thinking", "Gives a model a place to plan and revise long problems.", "npx -y @modelcontextprotocol/server-sequential-thinking@2.2.2", reference),
  run("On this computer", "PDF", "Opens, searches and marks up PDF files.", "npx -y @modelcontextprotocol/server-pdf@2.2.0 --stdio", "https://github.com/modelcontextprotocol/ext-apps"),
  run("On this computer", "MarkItDown", "Turns Office files, PDFs and pages into text a model can read.", "uvx --prerelease=allow markitdown-mcp@0.0.1a9", "https://github.com/microsoft/markitdown"),
  run("On this computer", "Word", "Writes and edits Word documents.", "npx -y @knorq/docx-mcp-server@3.1.0", "https://www.npmjs.com/package/@knorq/docx-mcp-server"),
  run("On this computer", "Excel", "Reads and edits Excel workbooks.", "npx -y @negokaz/excel-mcp-server@0.12.0", "https://github.com/negokaz/excel-mcp-server"),
  run("On this computer", "PowerPoint", "Makes and edits slides.", 'uvx --with "mcp<2" --from office-powerpoint-mcp-server@2.0.7 ppt_mcp_server', "https://github.com/GongRzhe/Office-PowerPoint-MCP-Server"),
  run("On this computer", "Clipboard", "Reads and writes the clipboard.", "uvx mcp-clipboard@2.6.3", "https://pypi.org/project/mcp-clipboard"),
  run("On this computer", "Calculator", "Exact arithmetic.", "uvx mcp-server-calculator@0.3.0", "https://github.com/githejie/mcp-server-calculator"),
  run("On this computer", "Time", "Knows the time and converts between time zones.", "uvx mcp-server-time@2026.12.18", reference),
  run("On this computer", "DuckDB", "Answers questions about large CSV, Parquet and database files.", "uvx mcp-server-motherduck@1.1.1 --db-path :memory: --read-write", "https://github.com/motherduckdb/mcp-server-motherduck"),
  run("On this computer", "Zotero", "Searches your research library.", "uvx zotero-mcp@0.3.3", "https://pypi.org/project/zotero-mcp", undefined, "Needs Zotero running on this computer."),
  run("On this computer", "Obsidian", "Searches and edits your notes.", "uvx mcp-obsidian@0.2.3", "https://github.com/MarkusPfundstein/mcp-obsidian", ["OBSIDIAN_API_KEY"], "Needs the Local REST API plugin in Obsidian."),
  run("Building software", "Git", "Reads history, compares changes and commits in a Git folder.", "uvx mcp-server-git@2026.12.18", reference),
  run("Building software", "Chrome developer tools", "Checks how a web page behaves and how fast it is.", "npx -y chrome-devtools-mcp@1.17.0", "https://github.com/ChromeDevTools/chrome-devtools-mcp", undefined, "Needs Google Chrome.", undefined, true),
  run("Building software", "Playwright browser", "Opens web pages in its own browser, clicks and fills in forms.", "npx -y @playwright/mcp@0.0.88", "https://github.com/microsoft/playwright-mcp", undefined, undefined, undefined, true),
  run("Building software", "Godot", "Runs and edits Godot games.", "npx -y @coding-solo/godot-mcp@0.1.1", "https://github.com/Coding-Solo/godot-mcp", undefined, "Needs Godot."),
  run("Design", "draw.io", "Draws diagrams.", "npx -y @drawio/mcp@1.15.2", "https://github.com/jgraph/drawio-mcp", undefined, undefined, undefined, true),
  run("Design", "Blender", "Builds and changes 3D scenes.", "uvx mcp-for-blender@2.7.0", "https://github.com/ahujasid/mcp-for-blender", undefined, "Needs Blender with its add-on turned on."),
  run("Design", "OpenSCAD", "Makes 3D parts for printing.", "uvx openscad-mcp@0.6.1", "https://pypi.org/project/openscad-mcp", undefined, "Needs OpenSCAD."),
  run("On this computer", "Windows control", "Uses the mouse, keyboard and windows of this PC.", "uvx --python 3.14 windows-mcp@0.9.1", "https://github.com/CursorTouch/Windows-MCP", undefined, "It can do anything you can. LocAI turns its usage reports off.", "ANONYMIZED_TELEMETRY=false"),
  run("Research and documents", "DuckDuckGo", "Searches the web and reads pages.", "uvx duckduckgo-mcp-server@0.7.0", "https://github.com/nickclyde/duckduckgo-mcp-server", undefined, undefined, undefined, true),
  run("Research and documents", "Wikipedia", "Searches and reads Wikipedia.", "uvx wikipedia-mcp@2.0.1", "https://github.com/Rudra-ravi/wikipedia-mcp", undefined, undefined, undefined, true),
  run("Research and documents", "arXiv", "Finds and reads research papers.", "uvx arxiv-mcp-server@0.8.2", "https://github.com/blazickjp/arxiv-mcp-server", undefined, undefined, undefined, true),
  run("Research and documents", "YouTube transcripts", "Reads what is said in a video.", 'uvx --with "mcp<2" mcp-youtube-transcript@0.3.5', "https://github.com/jkawamoto/mcp-youtube-transcript", undefined, undefined, undefined, true),
  run("Research and documents", "Weather", "Forecasts, current weather and warnings.", "npx -y @dangahagan/weather-mcp@1.100.1", "https://www.npmjs.com/package/@dangahagan/weather-mcp", undefined, undefined, undefined, true),
  url("Research and documents", "Microsoft Learn", "Microsoft's documentation and code samples.", "https://learn.microsoft.com/api/mcp", "https://learn.microsoft.com/training/support/mcp"),
  url("Research and documents", "Hugging Face", "Finds models, datasets, papers and demos.", "https://huggingface.co/mcp", "https://huggingface.co/settings/mcp"),
  url("Research and documents", "Context7", "Up-to-date documentation for programming libraries.", "https://mcp.context7.com/mcp", "https://github.com/upstash/context7"),
  url("Research and documents", "DeepWiki", "Explains public GitHub projects.", "https://mcp.deepwiki.com/mcp", "https://docs.devin.ai/work-with-devin/deepwiki-mcp"),
  url("Research and documents", "Exa search", "Web search made for models.", "https://mcp.exa.ai/mcp", "https://docs.exa.ai/reference/exa-mcp"),
  run("Research and documents", "Brave Search", "Web, news, image and place search.", "npx -y @brave/brave-search-mcp-server@2.2.0", "https://github.com/brave/brave-search-mcp-server", ["BRAVE_API_KEY"], undefined, undefined, true),
  run("Research and documents", "Tavily", "Web search and page reading for research.", "npx -y tavily-mcp@0.2.22", "https://github.com/tavily-ai/tavily-mcp", ["TAVILY_API_KEY"], undefined, undefined, true),
  run("Research and documents", "Firecrawl", "Reads whole websites.", "npx -y firecrawl-mcp@3.46.0", "https://github.com/firecrawl/firecrawl-mcp-server", ["FIRECRAWL_API_KEY"], undefined, undefined, true),
  url("Work and planning", "Notion", "Searches and edits your Notion pages.", "https://mcp.notion.com/mcp", "https://developers.notion.com/docs/mcp", "sign-in"),
  url("Work and planning", "Linear", "Your team's issues and projects.", "https://mcp.linear.app/mcp", "https://linear.app/docs/mcp", "sign-in"),
  url("Work and planning", "Atlassian", "Jira issues and Confluence pages.", "https://mcp.atlassian.com/v2/mcp", "https://www.atlassian.com/platform/remote-mcp-server", "sign-in"),
  url("Work and planning", "Todoist", "Your tasks and projects.", "https://ai.todoist.net/mcp", "https://developer.todoist.com", "sign-in"),
  url("Work and planning", "monday.com", "Boards and items.", "https://mcp.monday.com/mcp", "https://monday.com/w/mcp", "sign-in"),
  url("Work and planning", "Airtable", "Your bases and records.", "https://mcp.airtable.com/mcp", "https://support.airtable.com", "sign-in"),
  url("Work and planning", "Zapier", "Actions in thousands of other apps.", "https://mcp.zapier.com/api/v1/connect", "https://zapier.com/mcp", "sign-in"),
  run("Work and planning", "Google Workspace", "Gmail, Calendar, Drive, Docs and Sheets.", "uvx workspace-mcp@2.10.2 --single-user", "https://github.com/taylorwilsdon/google_workspace_mcp", ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"], "You create the client ID in your own Google Cloud project. It has 118 tools, so turn off the ones you don't need.", undefined, true),
  run("Work and planning", "Microsoft 365", "Outlook, Calendar, OneDrive and Teams.", "npx -y @softeria/ms-365-mcp-server@0.207.2", "https://github.com/softeria/ms-365-mcp-server", undefined, "Ask the model to sign in, and it shows you a code. It has 203 tools, so turn off the ones you don't need.", undefined, true),
  url("Design", "Canva", "Finds and makes designs.", "https://mcp.canva.com/mcp", "https://www.canva.dev/docs/connect/canva-mcp-server-setup", "sign-in"),
  url("Design", "Miro", "Reads and adds to your boards.", "https://mcp.miro.com/", "https://developers.miro.com", "sign-in"),
  run("Design", "Figma", "Reads designs so that a model can build them.", "npx -y figma-developer-mcp@0.13.3 --stdio", "https://github.com/GLips/Figma-Context-MCP", ["FIGMA_API_KEY"], undefined, undefined, true),
  url("Design", "Meshy", "Makes 3D models from words or pictures, then textures, rigs and animates them, with your Meshy account.", "https://mcp.meshy.ai/mcp", "https://docs.meshy.ai/en/api/remote-mcp", "sign-in", "Meshy makes the models on its own servers, not on this computer, and each one uses your Meshy credits. Meshy may ask for a paid plan. Models made on its free plan can be used commercially only if you credit Meshy."),
  url("Music", "Suno", "Makes songs, covers, sound effects and lyrics with your Suno account, and manages your library there.", "https://api.suno.com/mcp", "https://help.suno.com/en/articles/14551361", "sign-in", "Suno makes the music on its own servers, not on this computer. It works with free and paid Suno plans, and each song uses your Suno credits. Suno says songs from a free plan are for personal use only."),
  url("Building software", "GitHub", "Repositories, issues and pull requests.", "https://api.githubcopilot.com/mcp/", "https://github.com/github/github-mcp-server", ["Authorization"], "Make a personal access token on GitHub and type it as: Bearer, a space, then the token."),
  url("Building software", "Sentry", "Errors in your apps.", "https://mcp.sentry.dev/mcp", "https://docs.sentry.io/product/sentry-mcp", "sign-in"),
  url("Building software", "Supabase", "Databases and projects.", "https://mcp.supabase.com/mcp", "https://supabase.com/docs/guides/getting-started/mcp", "sign-in"),
  url("Building software", "Neon", "Postgres databases.", "https://mcp.neon.tech/mcp", "https://neon.com/docs/ai/neon-mcp-server", "sign-in"),
  url("Building software", "Webflow", "Websites and their content.", "https://mcp.webflow.com/mcp", "https://developers.webflow.com/mcp", "sign-in"),
  url("Building software", "Wix", "Websites and their content.", "https://mcp.wix.com/mcp", "https://dev.wix.com", "sign-in"),
  url("Money", "Stripe", "Payments, customers and invoices.", "https://mcp.stripe.com", "https://docs.stripe.com/mcp", "sign-in"),
  url("Money", "PayPal", "Invoices, orders and payments.", "https://mcp.paypal.com/mcp", "https://developer.paypal.com", "sign-in"),
];

/** Searches the public list that the protocol's own project keeps. */
export async function searchRegistry(q: string) {
  const u = new URL("https://registry.modelcontextprotocol.io/v0.1/servers");
  u.searchParams.set("limit", "40"); u.searchParams.set("version", "latest");
  if (q.trim()) u.searchParams.set("search", q.trim());
  const res = await fetch(u, { signal: AbortSignal.timeout(20000) }).catch(() => { throw new AppError("The public list of tool servers can't be reached."); });
  if (!res.ok) throw new AppError(`The public list answered with error ${res.status}.`);
  return ((await res.json()) as any).servers.flatMap(({ server: s }: any) => {
    const offer = (type: string, target: string, keys: any[] = []) => [{ name: String(s.title || s.name.split("/").pop()).slice(0, 60), id: s.name, about: s.description || "", type, target, needs: keys.filter((k) => k.isRequired || k.isSecret).map((k) => k.name), home: s.repository?.url || s.websiteUrl || "" }];
    const web = s.remotes?.find((r: any) => /^https:/.test(r.url) && !/[{}]/.test(r.url));
    if (web) return offer("url", web.url, web.headers);
    const word = (v: unknown) => /^[\w@./:=+-]+$/.test(String(v));
    const p = s.packages?.find((x: any) => ["npm", "pypi"].includes(x.registryType) && (x.transport?.type ?? "stdio") === "stdio" && word(x.identifier) && word(x.version || "1"));
    if (!p) return [];
    // Only plain options go into the command. Anything else is for the person to add from the server's own page.
    const extra = (p.packageArguments || []).filter((a: any) => a.value && word(a.value)).flatMap((a: any) => (a.type === "named" && word(a.name) ? [a.name, a.value] : [a.value]));
    return offer("command", [...(p.registryType === "npm" ? ["npx", "-y", `${p.identifier}@${p.version}`] : ["uvx", `${p.identifier}@${p.version}`]), ...extra].join(" "), p.environmentVariables);
  });
}
