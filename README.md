# LocAI

Run, compare and fine-tune language models on your own computer.

## Install on Windows

Run `LocAI-0.1.0-setup.exe`, or unzip `LocAI-0.1.0-windows-x64.zip` and open `LocAI.exe`. The build isn't signed, so Windows shows a blue SmartScreen notice. Choose **More info**, then **Run anyway**.

1. Choose **Set up the engine**. LocAI picks the llama.cpp build for your graphics card.
2. Open **Models** and download one, or use a model you already have in Ollama or LM Studio.
3. Choose it at the top of **Chat**.

Closing the window keeps LocAI running near the clock so training and the API carry on. Quit it from that icon. Chats, models and settings are in `%LOCALAPPDATA%\LocAI\data`.

Training sets up its own Python the first time, which is a download of several gigabytes. QLoRA needs an NVIDIA card.

## Work on the code

Needs Node 22 or newer.

| Command | What it does |
|---|---|
| `npm install` | Gets the libraries |
| `npm start` | Builds and opens the app |
| `npm run serve` | Runs without a window and prints an address to open |
| `npm test` | Runs the tests |
| `npm run dist:win` | Builds the Windows zip and installer into `release/` |

`server/` is the local server, `ui/` the interface, `electron/` the window, and `python/` the training and export workers. [docs/FEATURE_MAP.md](docs/FEATURE_MAP.md) compares LocAI with Unsloth Desktop. [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md) lists the libraries inside it.
