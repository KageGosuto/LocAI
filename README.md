# LocAI

Run, compare and fine-tune language models on your own computer. Everything stays there: LocAI has no cloud models, no accounts and no paid features.

Created by **Shaun Rustage**. Free and open source under the [MIT license](LICENSE).

## Install on Windows

Get the newest setup file from [Releases](https://github.com/KageGosuto/LocAI/releases) and run it. If you prefer not to install anything, unzip the zip file and open `LocAI.exe`. The build isn't signed, so Windows shows a blue SmartScreen notice. Choose **More info**, then **Run anyway**.

1. Choose **Set up the engine**. LocAI picks the llama.cpp build for your graphics card.
2. Open **Models** and get one, or use a model you already have.
3. Choose it at the top of **Chat**.

Closing the window keeps LocAI running near the clock so training and agents carry on. Quit it from that icon. Chats, models and settings are in `%LOCALAPPDATA%\LocAI\data`.

Training sets up its own Python the first time, which is a download of several gigabytes. QLoRA needs an NVIDIA card.

## Where models come from

- **Hugging Face**: search, with versions marked by how well they fit your computer
- **GitHub**: model files in releases, repositories and Git LFS
- **Ollama library**: by name, such as `qwen3:4b`. You don't need Ollama itself
- **A link** to a `.gguf` file or to a model's page
- **Files you already have**, including those from LM Studio, Ollama and the Hugging Face cache

LocAI goes online for models and the parts it needs to run them. Web search and page reading are off until you turn them on.

## What a model may do on your computer

You choose the level beside the message box. It applies to every chat, and lowering it stops work in progress.

| Level | What models can do |
|---|---|
| No access (default) | Chat only |
| Read chosen folders | List, search and open files in folders you pick |
| Change chosen folders | Also create, edit, move and delete there |
| Whole computer | Also reach other files, run commands and run Python |

LocAI asks before every change, deletion and command unless you choose otherwise, and the **Access** page lists everything models did. Password and key folders stay closed to the file tools at every level. Commands and Python run with your own permissions and can't be fenced in, so they exist only at the last level. Tool servers (MCP) that run on your computer can do anything their author wrote, so they need the last level unless you allow one at every level. Online ones work only while web access is on.

## Agents

An agent is a model with a job that lasts. You name it, write its instructions and pick its model on the **Agents** page. After that you can chat with it, give it work to do alone, or set up tasks that repeat.

- **Memory**: it keeps short notes between chats and tasks. You can read, change and remove every note.
- **Access**: it follows the same levels as chats, or limits of its own that only you can change. No tool lets an agent raise its access or turn on a task by itself. It can only suggest one.
- **Work**: one piece runs at a time. When something needs your OK, the question waits on the Agents page and the next agent carries on. If you don't answer in time, it goes on without that step.
- **Control**: every step and report is kept, and you can stop one piece of work, pause one agent or pause them all.

Tasks run while LocAI is running, also with its window closed. An agent with whole computer access can run programs, so treat that level as giving it your own permissions.

## Work on the code

Needs Node 22 or newer.

| Command | What it does |
|---|---|
| `npm install` | Gets the libraries |
| `npm start` | Builds and opens the app |
| `npm run serve` | Runs without a window and prints an address to open |
| `npm test` | Runs the tests |
| `npm run dist:win` | Builds the Windows zip and installer into `release/` |

`server/` is the local server, `ui/` the interface, `electron/` the window, and `python/` the training and export workers. [docs/FEATURE_MAP.md](docs/FEATURE_MAP.md) compares LocAI with Unsloth Desktop.

## Credits and license

LocAI is by Shaun Rustage. You may use, change and share it, as long as the copyright line and license stay with it. It is an independent project and isn't connected to Unsloth.

It stands on other open source work, listed with licenses in [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md).
