"""Training checkpoint metadata. Only publish a marker after a complete Trainer save."""
import hashlib
import json
from pathlib import Path


def digest(path):
    with path.open("rb") as f:
        h = hashlib.sha256()
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
        return h.hexdigest()


def fingerprint(cfg, backend, transformers_version, torch_version, precision, optimizer, inputs=None):
    if inputs is None:
        folder = Path(cfg["folder"])
        inputs = {name: digest(folder / name) for name in ("train.jsonl", "eval.jsonl") if (folder / name).is_file()}
    model = Path(cfg["modelPath"])
    files = sorted(p for p in model.iterdir() if p.is_file() and p.suffix in {".safetensors", ".model", ".json", ".jinja"})
    return {
        "version": 1, "inputs": inputs,
        "model": [[p.name, p.stat().st_size, p.stat().st_mtime_ns] for p in files],
        "config": {k: v for k, v in cfg.items() if k not in {"name", "folder", "resumeCheckpoint"}},
        "backend": backend, "transformers": transformers_version, "torch": str(torch_version),
        "precision": precision, "optimizer": optimizer,
    }


def verify(resume, current):
    path = Path(resume)
    saved = json.loads((path / "locai-ready.json").read_text("utf8"))
    step = saved.pop("step", None)
    if path.name != f"checkpoint-{step}" or current != saved:
        raise ValueError("Checkpoint mismatch. Restore the original dataset, model, training settings and runtime before resuming.")


def mark(folder, step, signature):
    required = ["optimizer.pt", "scheduler.pt", "rng_state.pth", "trainer_state.json"]
    if signature["config"]["method"] != "full":
        required += ["adapter_model.safetensors", "adapter_config.json"]
    elif not (folder / "model.safetensors").is_file():
        index = json.loads((folder / "model.safetensors.index.json").read_text("utf8"))
        required += sorted(set(index["weight_map"].values()))
    else:
        required.append("model.safetensors")
    if not all((folder / name).is_file() and (folder / name).stat().st_size for name in required):
        raise ValueError("Training checkpoint was incomplete. Keep the previous checkpoint.")
    tmp = folder / "locai-ready.tmp"
    tmp.write_text(json.dumps(dict(signature, step=step), sort_keys=True), encoding="utf8")
    tmp.replace(folder / "locai-ready.json")
