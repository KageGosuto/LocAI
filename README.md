# LocAI

Run, compare and fine-tune language models on your own computer, and make pictures, video, speech, music and sound effects there too. The models run only there: LocAI has no cloud models, no accounts and no paid features.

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

LocAI goes online for models and the parts it needs to run them. Web search, page reading, online tool servers and the browser for models are off until you turn them on.

## Make pictures, video and sound

Open **Create**, choose a kind and get a model. Every model shows its license, its size and what it needs before you download it, and how it would do on your computer.

| Kind | Models | Without a graphics card |
|---|---|---|
| Pictures | FLUX.2 klein 4B (also changes pictures), Z-Image Turbo | Minutes for a small picture |
| Video | Wan 2.1 1.3B | Can take hours. Use a card with 8 GB or more |
| Speech | Kokoro 82M (seven languages), Qwen3 TTS VoiceDesign (describe a voice) | Kokoro takes seconds |
| Music | ACE-Step 1.5 Turbo, with or without singing | Minutes for a short piece |
| Sound effects | MOSS-SoundEffect v2 | More than an hour for a few seconds |
| Speech to text | Parakeet TDT 0.6B v3 (25 European languages), Qwen3 ASR 0.6B (30 languages) | Both run on the processor |

Clips are silent and up to five seconds long. LocAI can't copy a real person's voice. Chat models can make all of these as well, and you can turn that off on the **Access** page.

## What models can do in a chat

- **Several models at once**: add models at the top of a chat, tick who answers next, or have one reply to another. They share the same history.
- **Files**: attach documents, pictures, tables and recordings. Models can make Word, Excel, PowerPoint and PDF files.
- **Code**: Python runs in a sealed space without your files or the internet, at every access level.
- **Charts, diagrams and pages**: drawn in the chat or in a panel beside it.
- **3D models**: built from simple shapes, to turn around in the chat and save for 3D printing.
- **Study cards**: made from a subject or a file, and practised on the **Study** page.
- **Your documents**: group files into collections that models can quote from, found by words or by meaning.
- **Research**: the button beside the message box searches the web, reads up to ten pages and writes a report with its sources. It needs web access.
- **Memory and projects**: a model can remember what you ask it to, and a project keeps chats, documents and instructions together. You can read and remove every note, or turn memory off.
- **Speech**: dictate a message, turn a recording into text, or have an answer read aloud.
- **Skills**: type `/` to pick from 43 sets of instructions, or add your own. Skills in the `SKILL.md` format from GitHub, a zip or a folder also load.
- **Tool servers (MCP)**: the **Tools** page has about 50 to add, searches the public list, and opens servers that come as one `.mcpb` or `.dxt` file. Some are online services, are marked so, and may need an account with that service.

For web searches you can choose DuckDuckGo, Brave Search, Tavily, Exa or your own SearXNG server. Keys stay on your computer.

Tools work with models that weren't trained to use them too, but bigger models do better. The model list marks which ones were trained for it.

## What a model may do on your computer

You choose the level beside the message box. It applies to every chat, and lowering it stops work in progress.

| Level | What models can do |
|---|---|
| No access (default) | Chat, sealed code and your attachments |
| Read chosen folders | List, search and open files in folders you pick |
| Change chosen folders | Also create, edit, move and delete there |
| Whole computer | Also reach other files, run commands and run Python |

LocAI asks before every change, deletion and command unless you choose otherwise, and the **Access** page lists everything models did. Password and key folders stay closed to the file tools at every level. Commands and Python run with your own permissions and can't be fenced in, so they exist only at the last level. Tool servers (MCP) that run on your computer can do anything their author wrote, so they need the last level unless you allow one at every level. Online ones work only while web access is on.

## The browser

**Browser** is a web browser inside LocAI that you and your models share. It is Chromium, with tabs, saved pages, history and find on page, and its sign-ins stay separate from your other browsers. You can use it without any model.

Models can't touch it until you turn on **Let models use the browser**, beside the message box or under **Access**. Then a model can open pages, read them, press things and fill in forms, in tabs it opens and tabs you hand over. It opens beside the chat so you can watch.

- **Take over** at any moment with the button, or by clicking the page. The model waits until you choose **Hand back**.
- **LocAI asks every time** before a press that may buy, send, post or delete something, and before a password, code or card number goes in. This holds even if you told it never to ask.
- **Other buttons** follow your *Ask me first* setting.
- **What a page says can't change what a model may do.** Page text is marked as coming from the site, hidden text is left out, and the checks above are made by LocAI, not by the model.
- **Models can't** save or upload files, open addresses on your own network unless you hand that page over, or use parts of a page that come from another site, such as many card forms.

LocAI judges a button by its words and its form. That is good but not perfect, so watch anything that matters. Small models also misread pages.

## Agents

An agent is a model with a job that lasts. You name it, write its instructions and pick its model on the **Agents** page. After that you can chat with it, give it work to do alone, or set up tasks that repeat.

- **Memory**: it keeps short notes between chats and tasks. You can read, change and remove every note.
- **Access**: it follows the same levels as chats, or limits of its own that only you can change. No tool lets an agent raise its access or turn on a task by itself. It can only suggest one.
- **Work**: one piece runs at a time. When something needs your OK, the question waits on the Agents page and the next agent carries on. If you don't answer in time, it goes on without that step.
- **Teamwork**: an agent can hand part of a job to another one and gets its report back. Handed-over work may only do what both agents may do. What one agent read privately stays private when it is passed on. An agent that is already in the line can't be asked again, and one job is handed over at most 20 times. You can keep an agent out of this under Setup.
- **Control**: every step and report is kept, and you can stop one piece of work, stop a whole job that several agents share, pause one agent or pause them all.

Agents go on for as long as the computer is on:

- LocAI starts when you sign in to Windows, as an icon near the clock and without a window. This begins once you have an agent, needs no administrator rights, and can be turned off on the Agents page or in Settings.
- Work that was cut off by a restart or a crash goes on where it was, and tasks that came due meanwhile run afterwards.
- The computer doesn't go to sleep while an agent works, unless it runs on battery. This can be turned off too.
- Nothing runs while the computer sleeps, is off or you are signed out. Locking the screen is fine.

Small models sometimes stop early on long jobs, so check the report. Of the small ones tested, `granite4:3b` finished the most. An agent with whole computer access can run programs, so treat that level as giving it your own permissions.

## Work on the code

Needs Node 22 or newer.

| Command | What it does |
|---|---|
| `npm install` | Gets the libraries |
| `npm start` | Builds and opens the app |
| `npm run serve` | Runs without a window and prints an address to open |
| `npm test` | Runs the tests. The browser tests also need `npx install-electron` and `npm run build` first |
| `npm run dist:win` | Builds the Windows zip and installer into `release/` |

`server/` is the local server, `ui/` the interface, `electron/` the window and the browser's pages, and `python/` the training and export workers. [docs/FEATURE_MAP.md](docs/FEATURE_MAP.md) compares LocAI with Unsloth Desktop.

## Credits and license

LocAI is by Shaun Rustage. You may use, change and share it, as long as the copyright line and license stay with it. It is an independent project and isn't connected to Unsloth.

It stands on other open source work, listed with licenses in [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md).
