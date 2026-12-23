import { ArrowUpCircle } from "lucide-react";
import { useSyncExternalStore } from "react";
import { size } from "../../ui/src/api";
import { Button } from "../../ui/src/ui";
import { onNative, tell } from "./bridge";

interface News { version: string; size: number; step: "ready" | "downloading" | "installing" | "failed"; received?: number; why?: string }
let news: News | null = null;
const readers = new Set<() => void>();
onNative((m) => { if (m.t === "update") { news = m as any; readers.forEach((f) => f()); } });

/** A newer version of this app. Android asks before it puts one in, at least the first time. */
export function AppUpdate() {
  const n = useSyncExternalStore((f) => { readers.add(f); return () => void readers.delete(f); }, () => news);
  if (!n) return null;
  const text = n.step === "downloading" ? `${size(n.received || 1)} of ${size(n.size)}` : n.step === "installing" ? "Android puts it in now. Open LocAI again after that." : n.step === "failed" ? n.why : "The app closes to update. Open it again after that.";
  return <div className="live-now" role="status"><ArrowUpCircle size={17} /><span className="grow"><b>{n.step === "ready" || n.step === "failed" ? `App version ${n.version} is out` : `Updating to ${n.version}`}</b><small>{text}</small></span>
    {n.step === "ready" || n.step === "failed" ? <Button onClick={() => tell({ t: "update" })}>{n.step === "failed" ? "Try again" : "Update"}</Button> : <span className="spin" />}</div>;
}
