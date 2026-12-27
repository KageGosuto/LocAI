// Stand-ins for GitHub and the Ollama library, with one model in each of the places a model can be.
import { createHash } from "node:crypto";
import http from "node:http";
export function mockSources(model) {
  const sum = createHash("sha256").update(model).digest("hex");
  let url;
  const s = http.createServer((q, r) => {
    const p = decodeURIComponent(q.url.split("?")[0]), json = (v) => r.end(JSON.stringify(v));
    const file = () => { r.setHeader("content-length", model.length); r.end(q.method === "HEAD" ? undefined : model); };
    if (p === "/search/repositories") return json({ items: [{ full_name: "ann/models", description: "Small models", stargazers_count: 3 }] });
    if (p === "/repos/ann/models") return json({ full_name: "ann/models", default_branch: "main" });
    if (p === "/repos/ann/models/releases") return json([{ tag_name: "v1", assets: [{ name: "rel-Q4_K_M.gguf", size: model.length, browser_download_url: `${url}/rel.gguf`, digest: `sha256:${sum}` }, { name: "rel-DSpark.gguf", size: 5, browser_download_url: `${url}/none.gguf` }, { name: "notes.txt", size: 5 }] }]);
    if (p === "/repos/ann/models/git/trees/main") return json({ tree: [{ type: "blob", path: "sub/lfs-Q8_0.gguf", size: 130 }, { type: "blob", path: "readme.md", size: 10 }] });
    if (p === "/raw/ann/models/main/sub/lfs-Q8_0.gguf") return r.end(`version https://git-lfs.github.com/spec/v1\noid sha256:${sum}\nsize ${model.length}\n`);
    if (p === "/v2/library/mini/manifests/1b") return json({ layers: [{ mediaType: "application/vnd.ollama.image.model", digest: `sha256:${sum}`, size: model.length }] });
    if (["/rel.gguf", "/lfs/ann/models/main/sub/lfs-Q8_0.gguf", `/v2/library/mini/blobs/sha256:${sum}`, "/direct.gguf"].includes(p)) return file();
    if (p === "/page.gguf") return r.end("<!doctype html><p>Sign in to download</p>".padEnd(600));
    r.statusCode = 404; r.end("{}");
  });
  return new Promise((ok) => s.listen(0, "127.0.0.1", () => { url = `http://127.0.0.1:${s.address().port}`; ok({ url, close: () => s.close() }); }));
}
