"""LocAI trainer. Reads a config file, trains, and reports progress as lines that start with @@."""
import json
import math
import os
import sys
import threading
import time


def send(kind, **fields):
    print("@@" + json.dumps({"type": kind, **fields}), flush=True)


def phase(text):
    send("state", data={"phase": text})


def load_rows(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


FALLBACK_TEMPLATE = (
    "{% for m in messages %}<|{{ m['role'] }}|>\n{{ m['content'] }}{{ eos_token }}\n{% endfor %}"
    "{% if add_generation_prompt %}<|assistant|>\n{% endif %}"
)


def encode(tok, row, limit, answers_only):
    """Tokenizes one example. Labels of -100 are ignored when the loss is computed."""
    eos = tok.eos_token_id
    if "text" in row:
        ids = tok(row["text"], add_special_tokens=True)["input_ids"]
        if eos is not None and (not ids or ids[-1] != eos):
            ids = ids + [eos]
        return ids[:limit], ids[:limit]
    messages = row["messages"]
    full = tok.apply_chat_template(messages, tokenize=False)
    ids = tok(full, add_special_tokens=False)["input_ids"]
    if not answers_only:
        return ids[:limit], ids[:limit]
    # Render the chat up to each answer, with and without it, to find the span the model should learn.
    spans, last = [], 0
    for i, m in enumerate(messages):
        if m["role"] != "assistant":
            continue
        try:
            before = tok.apply_chat_template(messages[:i], tokenize=False, add_generation_prompt=True)
            after = tok.apply_chat_template(messages[: i + 1], tokenize=False)
        except Exception:
            continue
        # Some templates rewrite earlier turns, so accept a span only when both renders match the full text.
        if full.startswith(before) and full.startswith(after) and len(before) >= last:
            spans.append((len(before), len(after)))
            last = len(after)
        else:
            at = full.find(m["content"], last)
            if at >= 0:
                end = at + len(m["content"])
                spans.append((at, end))
                last = end
    labels, pos = [], 0
    if getattr(tok, "is_fast", False):
        offsets = tok(full, add_special_tokens=False, return_offsets_mapping=True)["offset_mapping"]
        for token, (a, b) in zip(ids, offsets):
            labels.append(token if b > a and any(s <= a < e for s, e in spans) else -100)
    else:
        labels = list(ids)
    return ids[:limit], labels[:limit]


def load_model(cfg, cuda):
    import torch

    method = cfg["method"]
    if cuda:
        try:
            from unsloth import FastLanguageModel

            model, tok = FastLanguageModel.from_pretrained(
                cfg["modelPath"], max_seq_length=cfg["contextLength"], load_in_4bit=method == "qlora", full_finetuning=method == "full"
            )
            if method != "full":
                targets = ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"] if cfg["targets"] == "all" else [t.strip() for t in cfg["targets"].split(",")]
                model = FastLanguageModel.get_peft_model(
                    model, r=cfg["rank"], lora_alpha=cfg["alpha"], lora_dropout=cfg["dropout"], target_modules=targets, use_rslora=cfg["rslora"], use_dora=cfg["dora"],
                    bias="none", use_gradient_checkpointing="unsloth" if cfg["gradientCheckpointing"] else False, random_state=cfg["seed"],
                )
            return model, tok, "unsloth"
        except ImportError:
            pass
        except Exception as e:
            print(f"Unsloth couldn't load this model, so Transformers will be used. {type(e).__name__}: {e}", flush=True)
            torch.cuda.empty_cache()

    from transformers import AutoModelForCausalLM, AutoTokenizer

    tok = AutoTokenizer.from_pretrained(cfg["modelPath"])
    dtype = (torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16) if cuda else torch.float32
    # Mixed precision needs full-size trainable weights, so full training on a GPU keeps them in float32.
    extra = {"dtype": torch.float32 if method == "full" else dtype}
    if method == "qlora":
        from transformers import BitsAndBytesConfig

        extra["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True, bnb_4bit_compute_dtype=dtype)
    if cuda:
        extra["device_map"] = {"": 0}
    model = AutoModelForCausalLM.from_pretrained(cfg["modelPath"], **extra)
    if method != "full":
        from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training

        if method == "qlora":
            model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=cfg["gradientCheckpointing"])
        targets = "all-linear" if cfg["targets"] == "all" else [t.strip() for t in cfg["targets"].split(",")]
        model = get_peft_model(model, LoraConfig(r=cfg["rank"], lora_alpha=cfg["alpha"], lora_dropout=cfg["dropout"], target_modules=targets, use_rslora=cfg["rslora"], use_dora=cfg["dora"], bias="none", task_type="CAUSAL_LM"))
        if cfg["gradientCheckpointing"]:
            model.enable_input_require_grads()
    return model, tok, "transformers"


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        cfg = json.load(f)
    from pathlib import Path
    import checkpoints

    resume = cfg.get("resumeCheckpoint")
    inputs = None
    phase("Loading libraries")
    import torch

    cuda = torch.cuda.is_available()
    if cuda:
        try:
            import unsloth  # noqa: F401  It has to load before Transformers to apply its speedups.
        except ImportError:
            pass
        except Exception as e:
            print(f"Unsloth isn't usable here: {e}", flush=True)
    import transformers
    from transformers import Trainer, TrainerCallback, TrainingArguments

    transformers.set_seed(cfg["seed"])
    phase("Loading the model")
    model, tok, backend = load_model(cfg, cuda)
    tok = getattr(tok, "tokenizer", tok)
    if tok.pad_token_id is None:
        tok.pad_token = tok.eos_token
    if not tok.chat_template:
        tok.chat_template = FALLBACK_TEMPLATE

    phase("Reading the examples")
    limit = cfg["contextLength"]
    rows = load_rows(os.path.join(cfg["folder"], "train.jsonl"))

    def prepare(items):
        out = []
        for r in items:
            ids, labels = encode(tok, r, limit, cfg["answersOnly"])
            # The first label is never predicted, so an example needs one after it.
            if any(x != -100 for x in labels[1:]):
                out.append({"input_ids": ids, "labels": labels})
        return out

    data = prepare(rows)
    if not data:
        raise SystemExit(fail("No example has an answer that fits in the context length. Raise the context length or check the dataset's columns."))
    held = []
    eval_file = os.path.join(cfg["folder"], "eval.jsonl")
    if os.path.exists(eval_file):
        held = prepare(load_rows(eval_file))
    elif cfg["evalPercent"] > 0 and len(data) > 1:
        import random

        random.Random(cfg["seed"]).shuffle(data)
        n = min(len(data) - 1, max(1, round(len(data) * cfg["evalPercent"] / 100)))
        held, data = data[:n], data[n:]
    dropped = len(rows) - len(data) - len(held) if not os.path.exists(eval_file) else len(rows) - len(data)
    longest = max(len(x["input_ids"]) for x in data)
    send("state", data={"examples": len(data), "held": len(held), "dropped": max(0, dropped), "longest": longest, "backend": backend, "device": torch.cuda.get_device_name(0) if cuda else "Processor"})

    def collate(batch):
        size = max(len(x["input_ids"]) for x in batch)
        size = min(limit, math.ceil(size / 8) * 8)
        pad = tok.pad_token_id or 0
        ids = torch.full((len(batch), size), pad)
        labels = torch.full((len(batch), size), -100)
        mask = torch.zeros((len(batch), size), dtype=torch.long)
        for i, x in enumerate(batch):
            n = len(x["input_ids"])
            ids[i, :n] = torch.tensor(x["input_ids"])
            labels[i, :n] = torch.tensor(x["labels"])
            mask[i, :n] = 1
        return {"input_ids": ids, "labels": labels, "attention_mask": mask}

    stop = threading.Event()

    def listen():
        for line in sys.stdin:
            if line.strip() == "stop":
                stop.set()

    threading.Thread(target=listen, daemon=True).start()

    class Report(TrainerCallback):
        def on_train_begin(self, args, state, control, **kw):
            self.t0 = time.monotonic()
            self.initial = state.global_step
            send("state", data={"phase": "Training", "step": state.global_step, "steps": state.max_steps})

        def on_log(self, args, state, control, logs=None, **kw):
            logs = logs or {}
            keep = {"loss": "loss", "learning_rate": "lr", "grad_norm": "grad", "eval_loss": "eval"}
            out = {to: float(logs[k]) for k, to in keep.items() if isinstance(logs.get(k), (int, float)) and math.isfinite(logs[k])}
            if not out:
                return
            took = time.monotonic() - self.t0
            rate = (state.global_step - self.initial) / took if took > 0 else 0
            now = {"step": state.global_step, "steps": state.max_steps, "epoch": round(state.epoch or 0, 3), "elapsed": round(took), "rate": round(rate, 3), "left": round((state.max_steps - state.global_step) / rate) if rate else None}
            if "loss" in logs and not math.isfinite(logs["loss"]):
                now["warning"] = "The loss is no longer a number. Lower the learning rate and start again."
            send("metric", step=state.global_step, data=out, state=now)

        def on_step_end(self, args, state, control, **kw):
            if stop.is_set():
                control.should_training_stop = True
                control.should_save = True
            return control

        def on_save(self, args, state, control, **kw):
            folder = Path(args.output_dir) / f"checkpoint-{state.global_step}"
            checkpoints.mark(folder, state.global_step, signature)
            send("state", data={"checkpointStep": state.global_step})
            return control

    optim = cfg["optimizer"]
    if optim == "auto":
        optim = "adamw_8bit" if cuda and has("bitsandbytes") else "adamw_torch"
    bf16 = cuda and torch.cuda.is_bf16_supported()
    precision = "bf16" if bf16 else "fp16" if cuda else "cpu"
    signature = checkpoints.fingerprint(cfg, backend, transformers.__version__, torch.__version__, precision, optim, inputs)
    if resume:
        checkpoints.verify(resume, signature)
    args = TrainingArguments(
        output_dir=os.path.join(cfg["folder"], "checkpoints"), per_device_train_batch_size=cfg["batchSize"], per_device_eval_batch_size=cfg["batchSize"],
        gradient_accumulation_steps=cfg["gradAccum"], num_train_epochs=cfg["epochs"], max_steps=int(cfg["maxSteps"]) or -1, learning_rate=cfg["learningRate"],
        weight_decay=cfg["weightDecay"], warmup_steps=cfg["warmupSteps"], lr_scheduler_type=cfg["scheduler"], optim=optim, seed=cfg["seed"], logging_steps=max(1, cfg["logSteps"]),
        save_strategy="steps" if cfg["saveSteps"] else "no", save_steps=cfg["saveSteps"] or 500, save_total_limit=2,
        eval_strategy="no" if not held else ("steps" if cfg["evalSteps"] else "epoch"), eval_steps=cfg["evalSteps"] or None,
        bf16=bf16, fp16=cuda and not bf16, use_cpu=not cuda, gradient_checkpointing=cfg["gradientCheckpointing"] and cuda and backend != "unsloth",
        report_to=[], remove_unused_columns=False, dataloader_num_workers=0, disable_tqdm=True,
    )
    trainer = Trainer(model=model, args=args, train_dataset=data, eval_dataset=held or None, data_collator=collate, callbacks=[Report()])
    trainer.remove_callback(transformers.PrinterCallback)
    trainer.train(resume_from_checkpoint=resume)
    phase("Saving")
    out = os.path.join(cfg["folder"], "output")
    model.save_pretrained(out)
    tok.save_pretrained(out)
    send("result", outcome="stopped" if stop.is_set() else "done")


def has(name):
    import importlib.util

    return importlib.util.find_spec(name) is not None


def fail(message):
    send("error", message=message)
    return 1


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except BaseException as e:
        import traceback

        traceback.print_exc()
        text = f"{type(e).__name__}: {e}"
        if "out of memory" in text.lower():
            text = "The graphics card ran out of memory. Lower the batch size or context length, or choose QLoRA."
        fail(text)
        sys.exit(1)
