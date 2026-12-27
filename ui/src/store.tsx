import { useState } from "react";
import { post, size, useData } from "./api";
import { Bar, Button, Dialog, Problem, useAction } from "./ui";

/** Where LocAI saves models, and moving them to another folder or drive. */
export function ModelStore() {
  const { data, error, reload } = useData<any>("store", ["store", "models"]);
  const [folder, setFolder] = useState(""), [plan, setPlan] = useState<any>(null);
  const [busy, act] = useAction();
  const look = (f: string) => act(async () => setPlan({ ...(await post("store/look", { folder: f })), folder: f }));
  const go = () => act(async () => { const job = await post("store/move", { folder: plan.folder }); setPlan(null); setFolder(""); await reload(); return job; }, plan?.size ? undefined : "Folder changed");
  const j = data?.job, moving = j?.status === "running", full = plan && !plan.quick && plan.size > 0 && plan.free < plan.size + 1e9;
  return <section className="card"><h2>Where models are saved</h2>
    <Problem text={error || data?.recovery || (data?.missing ? "This folder can't be found. Connect its drive to use the models in it, or choose another folder." : "")} />
    {data && <p><code>{data.folder}</code></p>}
    <p className="help">{data && !data.missing && `Your models take ${size(data.size)}, and ${size(data.free)} is free there. `}Chat models and the ones for pictures, video and sound go here. Chats and settings stay where they are.</p>
    {moving ? <><p className="wait" role="status"><span className="spin" />{j.state.phase}{j.state.total ? `, ${size(j.state.received || 1)} of ${size(j.state.total)}` : ""}</p>{j.state.total > 0 && <Bar value={j.state.received} total={j.state.total} />}<Button busy={busy} onClick={() => act(() => post("store/stop"), "Stopped. Your models are where they were.")}>Stop moving</Button></>
      : data && <><Problem text={j?.error} />
        {window.desktop ? <div className="row wrap"><Button busy={busy} onClick={async () => { const f = await window.desktop!.pickFolder(); if (f) void look(f); }}>Choose another folder</Button>{!data.missing && <Button onClick={() => void window.desktop!.showFolder(data.folder)}>Open folder</Button>}{data.chosen && <Button kind="quiet" disabled={busy} onClick={() => void look("")}>Use LocAI's own folder</Button>}</div>
          : <><form className="row filters" onSubmit={(e) => { e.preventDefault(); void look(folder.trim()); }}><input aria-label="Folder for models" placeholder="Full path to a folder" value={folder} onChange={(e) => setFolder(e.target.value)} /><Button type="submit" busy={busy} disabled={!folder.trim()}>Use this folder</Button></form>{data.chosen && <Button kind="quiet" disabled={busy} onClick={() => void look("")}>Use LocAI's own folder</Button>}</>}</>}
    {plan && <Dialog title={plan.missing || !plan.size ? "Save models here?" : "Move your models?"} close={() => setPlan(null)} foot={<><Button onClick={() => setPlan(null)}>Cancel</Button><Button kind="main" busy={busy} disabled={full} onClick={() => void go()}>{plan.missing || !plan.size ? "Use this folder" : "Move models"}</Button></>}>
      <p>LocAI will save its models in <code>{plan.shown}</code></p>
      {plan.missing ? <p>The models on the drive that is missing stay there. {plan.here ? "Models that are already in this folder show up again." : "You can go back to that folder when its drive is connected."}</p>
        : plan.size > 0 && <p>{plan.quick ? `The ${size(plan.size)} you have now move along. It is the same drive, so that takes a moment.` : `The ${size(plan.size)} you have now are copied there first and then deleted from the old folder. That can take a while, and you can keep using LocAI.`} Loaded models are closed, so an answer that is being written stops.</p>}
      {full && <Problem text={`Only ${size(plan.free)} is free there. Choose a folder with more room.`} />}
    </Dialog>}
  </section>;
}
