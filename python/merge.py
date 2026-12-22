"""Folds a LoRA adapter into its base model, or resaves a full model in 16-bit."""
import json
import os
import sys

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

source, target = sys.argv[1], sys.argv[2]
dtype = torch.bfloat16 if torch.cuda.is_available() else torch.float16
adapter = os.path.join(source, "adapter_config.json")
if os.path.exists(adapter):
    from peft import PeftModel

    with open(adapter, encoding="utf-8") as f:
        base = json.load(f)["base_model_name_or_path"]
    # Unsloth can record the name of a 4-bit copy. The run's own config has the folder that was trained.
    config = os.path.join(os.path.dirname(source), "config.json")
    if os.path.exists(config):
        with open(config, encoding="utf-8") as f:
            base = json.load(f).get("modelPath", base)
    print("Loading", base, flush=True)
    model = PeftModel.from_pretrained(AutoModelForCausalLM.from_pretrained(base, dtype=dtype), source).merge_and_unload()
else:
    model = AutoModelForCausalLM.from_pretrained(source, dtype=dtype)
model.save_pretrained(target)
AutoTokenizer.from_pretrained(source).save_pretrained(target)
print("Saved", target, flush=True)
