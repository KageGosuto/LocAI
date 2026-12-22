# Unsloth Desktop feature map and LocAI coverage

LocAI 0.2 rebuilds the core of Unsloth Desktop: running models, chatting, comparing, building datasets, fine-tuning and exporting. It is local only, so it leaves out cloud models and the API server on purpose. It also makes pictures, video, speech, music and sound effects. It doesn't yet cover speech to text, deep research or characters.

This map comes from reading Unsloth's public repository at commit [28affbc](https://github.com/unslothai/unsloth/tree/28affbc99932c51de59b0bb4809c0f0a12edd060) and its [Desktop](https://unsloth.ai/docs/desktop) and [Studio](https://unsloth.ai/docs/new/studio) documentation, on 22 December 2026. LocAI's code, screens, text and icon were written from scratch. None of Unsloth's Studio code, which is under AGPL-3.0, was copied.

## Coverage

| Area | Unsloth Desktop | LocAI 0.2 | Missing in LocAI |
|---|---|---|---|
| Run models | llama.cpp plus several other engines, NPU support | Yes, with llama.cpp on NVIDIA, Vulkan, processor or Mac | Other engines, NPU, manual split across cards |
| Find and manage models | Hugging Face browser, local folders, other apps' models | Yes, with resume and checksum. Sources are Hugging Face, GitHub, the Ollama library, links and files. Also finds Ollama, LM Studio and Hugging Face cache models | Model cards, trending lists |
| Chat | Branches, thinking, files, images in, presets, projects, memory | Mostly | Projects, memory outside agents, long-chat summarizing, canvas |
| Chat tools | Web search, code, terminal, MCP, skills, computer use | File tools, Python, commands, web search, page reading, MCP | Skills, computer use |
| Computer access | Operating system sandbox | Four levels the person chooses, limited to chosen folders below the last one. Asks first, and keeps a history | A sandbox for programs |
| Compare models | Yes | Two side by side | More than two |
| Documents (RAG) | Yes | Yes, by keyword search | Search by meaning, scanned PDFs |
| Datasets | Upload, Hugging Face, preview, column mapping | Yes | |
| Data recipes | Visual graph editor on NVIDIA DataDesigner | Step list: pick, write, fields, check, join | Graph view, Python validators |
| Fine-tuning text models | QLoRA, LoRA, full, live charts, history, YAML | Yes, using Unsloth's Apache-2.0 trainer on NVIDIA | Several cards at once |
| Other training | Vision, audio, embeddings, reinforcement learning, image models | No | All of it |
| Export | GGUF, merged weights, adapter, upload to Hugging Face | GGUF in eight sizes, merged weights, adapter | Hugging Face upload, compressed formats for vLLM |
| API and cloud models | Both | Left out on purpose | |
| Images and video | Create and edit | Create and edit pictures, short clips from words or a picture | Other models, editing part of a picture, sound in video |
| Audio | Speech to text, text to speech, voices, music | Text to speech, voices from a description, music, sound effects | Speech to text. Voice cloning is left out on purpose |
| Research and browser | Deep research, built-in browser | A Chromium browser shared by the person and their models | Deep research |
| Scheduled tasks | Yes | Yes, by agents that keep a memory and have access limits of their own | Starting on events other than a time |
| Characters, translation, library | Yes | No | All of it |
| Desktop app | Tray, auto-update, deep links, signed installers | Tray, installer | Auto-update, deep links, signing |

## How Unsloth Desktop is built

Unsloth Desktop is a thin native window around a local Python web server. The model work happens in the server and the programs it starts.

| Part | What it does | Where |
|---|---|---|
| Desktop shell | Tauri app in Rust. Installs and checks a private Python setup, starts the server, handles updates, tray and browser views | `studio/src-tauri/src` (`preflight.rs`, `install.rs`, `process.rs`, `desktop_backend_owner.rs`) |
| Local server | FastAPI. The shell starts it with `unsloth studio --api-only -H 127.0.0.1 -p 8888` and tries up to port 8908 | `studio/backend/main.py`, `studio/backend/routes` |
| Inference | Runs llama.cpp and other engines, tool calling, API compatibility | `studio/backend/core/inference` |
| Training and export | Runs Unsloth and Transformers jobs | `studio/backend/core/training`, `studio/backend/core/export` |
| Interface | React and TypeScript, about 536,000 lines in its feature folders | `studio/frontend` |

## How LocAI is built

LocAI needs no Python until someone trains or exports a model. Its server runs inside the desktop app.

| Part | What it does | Where |
|---|---|---|
| Desktop shell | Electron window, tray, folder picker, encryption of saved keys | `electron/` |
| Local server | Node and TypeScript with a SQLite database, open only to LocAI's own window | `server/` |
| Inference | Downloads the llama.cpp build that fits the graphics card and runs one process per loaded model | `server/engine.ts` |
| Pictures, video and sound | Downloads stable-diffusion.cpp and audio.cpp and runs one of them for each request, one at a time | `server/create.ts`, `server/makers.ts` |
| Training and export | A private Python setup, made on first use | `python/`, `server/training.ts`, `server/exporter.ts` |
| Agents | Instructions, memory, tasks and background work, on top of the same chat loop and access checks | `server/agents.ts` |
| Interface | React | `ui/src` |

## What has been tested

Tested on Linux without a graphics card: 13 unit tests, 17 server tests that include every access level and attempts to get around them, and a click-through of the pages. A tiny model was also downloaded from a stand-in for Hugging Face, trained, exported to GGUF, and answered correctly in chat with the real llama.cpp. The packaged Linux build starts and closes cleanly.

Not tested yet:

- The Windows build on a real Windows PC
- Chatting or training on a graphics card, including QLoRA and the Unsloth trainer
- The automatic Python setup, and downloads from the real Hugging Face and Ollama library
- Web search against the live search page
