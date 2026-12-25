"""Makes a very small model with random weights, saved the way MLX saves its own. It talks nonsense, but it runs like a real one."""
import json
import sys
from pathlib import Path

import mlx.core as mx
from mlx.utils import tree_flatten
from mlx_lm.models import llama
from mlx_lm.utils import quantize_model
from tokenizers import Tokenizer, decoders, models, pre_tokenizers

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
letters = sorted(pre_tokenizers.ByteLevel.alphabet())
words = {t: i for i, t in enumerate(["<|end|>", "<|user|>", "<|assistant|>", *letters])}
tok = Tokenizer(models.BPE(words, [])); tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False); tok.decoder = decoders.ByteLevel()
tok.add_special_tokens(["<|end|>", "<|user|>", "<|assistant|>"]); tok.save(str(out / "tokenizer.json"))
chat = "{% for m in messages %}<|user|>{{ m.content }}<|end|>{% endfor %}<|assistant|>"
(out / "tokenizer_config.json").write_text(json.dumps({"tokenizer_class": "PreTrainedTokenizerFast", "eos_token": "<|end|>", "chat_template": chat}))
config = {"model_type": "llama", "hidden_size": 64, "num_hidden_layers": 2, "intermediate_size": 128, "num_attention_heads": 4, "num_key_value_heads": 4, "rms_norm_eps": 1e-5, "vocab_size": len(words), "max_position_embeddings": 2048, "tie_word_embeddings": True, "eos_token_id": 0}
mx.random.seed(7)
model, config = quantize_model(llama.Model(llama.ModelArgs.from_dict(config)), config, 64, 4)
mx.eval(model.parameters())
mx.save_safetensors(str(out / "model.safetensors"), dict(tree_flatten(model.parameters())), metadata={"format": "mlx"})
(out / "config.json").write_text(json.dumps(config))
