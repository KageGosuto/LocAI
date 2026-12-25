import { post, size, useData } from "./api";
import { Button, Dialog, Empty, Problem, useAction } from "./ui";
import { fits } from "./models";

const page = <a href="https://github.com/ml-explore/mlx" target="_blank" rel="noreferrer">MLX</a>;
const runsOn: Record<string, string> = { metal: "the graphics part of this Mac", cuda: "your NVIDIA card", cpu: "the processor" };
export const useMlx = () => useData<any>("mlx", ["engine", "jobs", "models"], 4000);

/** How far the install of MLX is. */
export function MlxSetup({ data, reload }: { data: any; reload: () => Promise<void> }) {
  const [busy, act] = useAction(), j = data.job;
  if (j?.status === "running") return <div><p className="wait" role="status"><span className="spin" />{j.state.phase}</p></div>;
  if (data.next.why) return <Problem text={data.next.why} />;
  return <><Problem text={j?.error} /><Button kind={data.installed && !data.newer ? "" : "main"} busy={busy} onClick={() => act(async () => { await post("mlx/install"); await reload(); })}>{data.newer ? "Update MLX" : data.installed ? "Reinstall" : j?.error ? "Try again" : "Set up MLX"}</Button></>;
}

/** Shown on the MLX tab until MLX is there. */
export function MlxFirst({ data, reload, error }: { data: any; reload: () => Promise<void>; error?: string }) {
  if (!data) return <Problem text={error} />;
  if (!data.offered) return <Empty title="Not for this kind of computer"><p>MLX needs an NVIDIA graphics card or a Mac with an Apple chip. The other tabs have models that work.</p></Empty>;
  return <section className="card"><h2>{data.job?.status === "running" ? "Setting up MLX" : "Run models with MLX"}</h2><p>{page} is Apple's free and open source engine. It runs the many models that people publish in its own format, and original weights without converting them first. {data.next.variant === "metal" ? "It is made for the chip in this Mac." : "It comes from the Mac, and its Windows and Linux versions are new, so the models on the other tabs are the safer first choice here."} {data.next.variant && `Here it uses ${runsOn[data.next.variant]}. LocAI downloads it once, about ${size(data.next.size)}, and that goes on when you leave this page.`}{data.next.variant === "cuda" && " The first start of a model can take several minutes, because MLX prepares your card for it. After that it takes seconds."}</p><MlxSetup data={data} reload={reload} /></section>;
}

/** What a model from the MLX tab needs, before it is downloaded. */
export function MlxVersion({ repo, close }: { repo: string; close: () => void }) {
  const { data, error } = useData<any>(`hub/mlx?repo=${encodeURIComponent(repo)}`);
  const [busy, act] = useAction();
  return <Dialog title={repo} close={close}>
    <Problem text={error || data?.why} />{!data && !error && <p className="wait"><span className="spin" />Reading the size</p>}
    {data && !data.why && <ul className="rows"><li><div className="grow"><b>{data.quant}</b><small className={fits[data.fit][1]}>{fits[data.fit][0]}</small></div><span>{size(data.size)}</span><Button kind="main" disabled={busy} onClick={() => act(async () => { await post("hub/download", { repo, weights: true }); close(); }, "Download started")}>Download</Button></li></ul>}
  </Dialog>;
}

export function MlxCard() {
  const { data, reload } = useMlx();
  if (!data?.offered) return null;
  return <section className="card"><h2>MLX</h2><p>{data.installed ? `Version ${data.installed.mlx} is installed and uses ${runsOn[data.installed.variant]}. ` : ""}MLX is another engine, free and open source, from Apple. It runs models in its own format. You'll find them on the Models page, under <a href="#/models/mlx">MLX</a>.</p><MlxSetup data={data} reload={reload} /></section>;
}
