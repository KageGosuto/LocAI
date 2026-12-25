"""Runs one model with MLX for LocAI, or checks that MLX works on this computer.

It uses the server that comes with mlx-lm, and adds what LocAI needs around it: a key, one model only, a limit on
the length of a chat, and answers about the model that LocAI also gets from llama.cpp.
"""

import argparse
import hmac
import json
import logging
import os
import re
import sys
import threading
import traceback
import types
from pathlib import Path

if sys.platform == "win32":
    # mlx-lm raises the number of files it may open, with a part of Python that Windows doesn't have and doesn't need.
    sys.modules["resource"] = types.SimpleNamespace(RLIMIT_NOFILE=0, setrlimit=lambda *_: None)


def check():
    """Does a small sum the way a model would, and says which kinds of models this version knows."""
    import mlx.core as mx
    import mlx.nn as nn
    import mlx_lm
    import mlx_lm.models
    from mlx_lm.processors import PROCESSORS
    from mlx_lm.utils import MODEL_REMAPPING

    layer = nn.QuantizedLinear(256, 256, bias=False, group_size=64, bits=4)
    out = layer(mx.random.normal((8, 256)))
    mx.eval(out)
    if not mx.all(mx.isfinite(out)).item():
        raise RuntimeError("MLX gave a wrong result on this computer.")
    folder = Path(mlx_lm.models.__path__[0])
    here = {f.stem for f in folder.glob("*.py") if re.search(r"^class Model\(", f.read_text(encoding="utf-8"), re.M)}
    known = sorted(here | {k for k, v in MODEL_REMAPPING.items() if v in here})
    device = "gpu" if mx.default_device().type == mx.gpu else "cpu"
    print(json.dumps({"mlx": mx.__version__, "lm": mlx_lm.__version__, "device": device, "types": known, "sees": sorted(PROCESSORS)}))


def serve(a):
    from mlx_lm import server
    from mlx_lm.models.cache import LRUPromptCache

    key = os.environ.pop("LOCAI_MLX_KEY", "")
    if not key:
        raise SystemExit("LocAI starts this with a key.")

    # The rest of the server's own options, at their usual values.
    options = argparse.Namespace(
        model=a.model, adapter_path=None, draft_model=None, num_draft_tokens=3, trust_remote_code=False, allowed_origins=[],
        chat_template="", use_default_chat_template=False, chat_template_args={}, temp=0.8, top_p=0.95, top_k=40, min_p=0.05,
        max_tokens=1 << 30, decode_concurrency=8, prompt_concurrency=2, prefill_step_size=2048, prompt_cache_size=4,
        prompt_cache_bytes=None, kv_bits=None, kv_group_size=64, quantized_kv_start=5000, pipeline=False,
    )

    split = server.ResponseGenerator._tokenize

    def tokenize(self, tokenizer, request, args):
        # MLX has no limit of its own. Without one a long chat would take more and more memory.
        r = split(self, tokenizer, request, args)
        room = a.context - len(r[0])
        if room < 1:
            raise ValueError(f"The prompt is too long: {len(r[0])} tokens, and the context is {a.context}.")
        args.max_tokens = min(args.max_tokens, room)
        return r

    server.ResponseGenerator._tokenize = tokenize

    provider = server.ModelProvider(options)
    # The model loads in the generator's own thread.
    generator = server.ResponseGenerator(provider, LRUPromptCache(options.prompt_cache_size))

    class Handler(server.APIHandler):
        def allowed(self):
            given = self.headers.get("Authorization", "")
            if hmac.compare_digest(given.encode(), f"Bearer {key}".encode()):
                return True
            self.answer(401, {"error": "Only LocAI may use this."})
            return False

        def answer(self, code, what):
            body = json.dumps(what).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _set_cors_headers(self):
            pass  # No web page has any business here.

        def do_OPTIONS(self):
            self.answer(404, {})

        def do_GET(self):
            if self.path == "/health":
                ready = provider.model is not None and provider.tokenizer is not None and provider.model_key is not None
                return self.answer(200 if ready and generator.is_healthy else 503, {})
            if not self.allowed():
                return
            if self.path != "/props":
                return self.answer(404, {})
            self.answer(200, {
                "default_generation_settings": {"n_ctx": a.context},
                "chat_template_caps": {"supports_tools": bool(provider.tokenizer.has_tool_calling)},
            })

        def do_POST(self):
            if self.allowed():
                super().do_POST()

        def validate_model_parameters(self):
            # Naming another model would make the server download it.
            self.requested_model = self.requested_draft_model = "default_model"
            self.adapter = None
            super().validate_model_parameters()

        def handle_chat_completions(self):
            # The server would fetch pictures from web addresses by itself. LocAI always sends the picture.
            for part in server._image_parts(self.body.get("messages") or []):
                if not str(server._image_url(part)).startswith("data:"):
                    raise ValueError("Pictures have to come with the message.")
            return super().handle_chat_completions()

        def log_message(self, *_):
            pass

    def watch():
        # A model that can't load, or a crash in the middle, ends the program, so that LocAI can tell why.
        generator.join()
        sys.stderr.flush()
        os._exit(1)

    threading.Thread(target=watch, daemon=True).start()
    server._run_http_server("127.0.0.1", a.port, generator, handler_class=Handler)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--check", action="store_true")
    p.add_argument("--model")
    p.add_argument("--port", type=int)
    p.add_argument("--context", type=int, default=8192)
    a = p.parse_args()
    if a.check:
        return check()
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")
    serve(a)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        traceback.print_exc()
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)
