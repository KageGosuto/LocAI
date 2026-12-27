# Unsloth Desktop feature map and LocAI coverage

LocAI 0.5 rebuilds the core of Unsloth Desktop: running models, chatting, comparing, building datasets, fine-tuning and exporting. It is local only, so it leaves out cloud models and the API server on purpose. It makes pictures, video, speech, music and sound effects, writes down speech and does web research. It also brings a 3D page, Blender, the Godot game engine and an Android app, which Unsloth Desktop doesn't have. It doesn't yet cover characters.

This map comes from reading Unsloth's public repository at commit [28affbc](https://github.com/unslothai/unsloth/tree/28affbc99932c51de59b0bb4809c0f0a12edd060) and its [Desktop](https://unsloth.ai/docs/desktop) and [Studio](https://unsloth.ai/docs/new/studio) documentation, on 22 December 2026. LocAI's code, screens, text and icon were written from scratch. None of Unsloth's Studio code, which is under AGPL-3.0, was copied.

## Coverage

| Area | Unsloth Desktop | LocAI 0.5 | Missing in LocAI |
|---|---|---|---|
| Run models | llama.cpp plus several other engines, NPU support | Yes, with llama.cpp on NVIDIA, Vulkan, processor or Mac, and with Magnitude, which spreads large models over graphics card, memory and disk, and MLX for models in its format | More engines, NPU, manual split across cards |
| Find and manage models | Hugging Face browser, local folders, other apps' models | Yes, with resume and checksum. Sources are Hugging Face, GitHub, the Ollama library, links and files. Also finds Ollama, LM Studio and Hugging Face cache models. The person chooses the folder they are saved in | Model cards, trending lists |
| Chat | Branches, thinking, files, images in, presets, projects, memory | Yes, with projects, memory, a panel beside the chat and several models in one chat | Summarizing long chats |
| Chat tools | Web search, code, terminal, MCP, skills, computer use | File tools, sealed and full Python, commands, web search with five services, page reading, Office and PDF files, charts, the screen, mouse and keyboard on Windows, 43 skills, MCP servers on the computer and online | None |
| Computer access | Operating system sandbox | Four levels the person chooses, limited to chosen folders below the last one. Asks first, and keeps a history | A sandbox for programs |
| Compare models | Yes | Two side by side | More than two |
| Documents (RAG) | Yes | Yes, by words and by meaning | Scanned PDFs |
| Datasets | Upload, Hugging Face, preview, column mapping | Yes | |
| Data recipes | Visual graph editor on NVIDIA DataDesigner | Step list: pick, write, fields, check, join | Graph view, Python validators |
| Fine-tuning text models | QLoRA, LoRA, full, live charts, history, YAML | Yes, using Unsloth's Apache-2.0 trainer on NVIDIA | Several cards at once |
| Other training | Vision, audio, embeddings, reinforcement learning, image models | No | All of it |
| Export | GGUF, merged weights, adapter, upload to Hugging Face | GGUF in eight sizes, merged weights, adapter | Hugging Face upload, compressed formats for vLLM |
| API and cloud models | Both | Left out on purpose | |
| Images and video | Create and edit | Create and edit pictures, short clips from words or a picture, with many models to choose from | Editing part of a picture |
| Audio | Speech to text, text to speech, voices, music | Speech to text, dictation, text to speech, voices from a description, music, sound effects | Voice cloning is left out on purpose |
| Research and browser | Deep research, built-in browser | Research with a cited report, and a Chromium browser shared by the person and their models | |
| Making games | No | The Godot engine on its own page, shared by the person and their models, with sealed play and export for the web and Windows | Export for phones |
| 3D | No | A 3D page for building by hand or with a model, and the official Blender, used right on its own page, for modeling, animation, pictures and films | Blender's window is tested on Windows only with software drawing, not yet with a graphics card |
| Phone | No | An Android app that chats, answers questions, gets and deletes models on the computer, watches Blender and Godot, and sees and controls the computer's screen, from anywhere | iPhone |
| Scheduled tasks | Yes | Yes, by agents that keep a memory, have access limits of their own, hand work to each other and go on while the computer is on | Starting on events other than a time |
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
| Best models for a PC | Installs Magnitude, reads its ranking and runs its models | `server/magnitude.ts` |
| MLX | Installs Apple's MLX in a Python folder of its own and runs its models, one process each | `server/mlx.ts`, `python/mlx_serve.py` |
| Where models are saved | Keeps models in the folder the person chose and moves them there | `server/store.ts`, `server/move.ts` |
| Inference | Downloads the llama.cpp build that fits the graphics card and runs one process per loaded model | `server/engine.ts` |
| Pictures, video and sound | Downloads stable-diffusion.cpp and audio.cpp and runs one of them for each request, one at a time | `server/create.ts`, `server/makers.ts`, `server/makerlist.ts`, `server/licenses.ts` |
| First check of the computer | Looks at the hardware once for each person and again when it changes, and stores the result only on that computer | `server/check.ts`, `ui/src/check.tsx` |
| Training and export | A private Python setup, made on first use | `python/`, `server/training.ts`, `server/exporter.ts` |
| Agents | Instructions, memory, tasks, background work and handing work over, on top of the same chat loop and access checks | `server/agents.ts` |
| Agents on Hermes | Hermes Agent 1.1.1 as a separate program for one answer at a time, with LocAI's tools, access checks and model, and the skills it writes | `server/hermes.ts`, `python/hermes.py` |
| Interface | React | `ui/src` |

## What has been tested

Every change runs over 100 tests on Linux, on Windows and on a Mac at GitHub, where the finished installer or dmg file is also opened. Real models from several families then do jobs with the tools, make pictures and sound, and work as agents, all without a graphics card.

Not tested yet:

- A person's own Windows PC, or a person's own Mac
- Chatting, making video or training on a graphics card, including QLoRA and the Unsloth trainer
- Search services with a real key, and signing in to a real online tool server
- Office files opened in Microsoft Office
