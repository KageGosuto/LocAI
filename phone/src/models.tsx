// The models on the computer: get new ones, follow their downloads and delete some. The same pages as on the computer, without
// the parts that need somebody sitting there.
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { size, useData } from "../../ui/src/api";
import { kindsList, Models, words, type Kind } from "../../ui/src/create";
import { ModelsPage } from "../../ui/src/models";
import { Empty, Icon, Problem, Tabs, useApp } from "../../ui/src/ui";
import type { Hello } from "./bridge";

/** Pictures, video and sound. The list is long, so it is asked for again only when a download starts, stops or ends. */
function MakerModels({ first }: { first: Kind }) {
  const [kind, setKind] = useState(first), [quick, setQuick] = useState(0);
  const { data, error, reload } = useData<any>("create", ["create"], quick), going = useData<any[]>("downloads", ["downloads"]).data;
  const steps = going?.map((d) => d.id + d.status).join();
  useEffect(() => { if (steps !== undefined) void reload(); }, [steps, reload]);
  useEffect(() => { setQuick(data && Object.values<any>(data.programs).some((p) => p.job?.status === "running") ? 4000 : 0); }, [data]);
  return <main className="page"><Tabs value={kind} set={(k) => setKind(k as Kind)} items={kindsList.map((k) => [k, words[k].tab])} />
    <Problem text={error} />{data ? <Models key={kind} kind={kind} data={data} reload={() => void reload()} /> : !error && <p className="wait"><span className="spin" />Getting the list</p>}</main>;
}

export function ModelsScreen({ hello, close }: { hello: Hello; close: () => void }) {
  const { status, arg } = useApp(), made = kindsList.includes(arg as Kind);
  const [part, setPart] = useState(made ? "make" : "chat");
  return <div className="phone-home phone-models">
    <header className="phone-bar"><Icon label="Back to chats" onClick={close}><ArrowLeft size={21} /></Icon><b className="grow">Models on {hello.name}</b>{status?.free > 0 && <small>{size(status.free)} free</small>}</header>
    {hello.models ? <div className="phone-main"><Tabs value={part} set={setPart} items={[["chat", "Chat"], ["make", "Pictures, video and sound"]]} />{part === "chat" ? <ModelsPage /> : <MakerModels first={made ? (arg as Kind) : "image"} />}</div>
      : <Empty title={hello.models === false ? "This is off for this phone" : "Update LocAI on the computer first"}><p>{hello.models === false ? "Turn on Get and delete models for it in LocAI on the computer, on the Phone page." : "The version there is too old to let a phone get and delete models."}</p></Empty>}
  </div>;
}
