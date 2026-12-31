# LocAI

Run, compare and fine-tune language models on your own computer, and make pictures, video, speech, music and sound effects there too. The models run only there: LocAI has no cloud models, no accounts and no paid features.

Created by **Shaun Rustage**. All i ask is for credit to be given (Shaun Rustage). Free and open source under the [MIT license](LICENSE).

## Install on Windows

Get the newest setup file from [Releases](https://github.com/KageGosuto/LocAI/releases) and run it. If you prefer not to install anything, unzip the zip file and open `LocAI.exe`. The build isn't signed, so Windows shows a blue SmartScreen notice. Choose **More info**, then **Run anyway**.

1. LocAI checks your PC, then shows the strongest chat models it can run. The engine behind that list, Magnitude, installs by itself (about 360 MB). **Get** the one you like, or do it later.
2. Choose the model at the top of **Chat**.
3. To use models from other places, or ones you already have, also choose **Set up the engine**. LocAI picks the llama.cpp build for your graphics card.

LocAI keeps itself up to date: it fetches new versions from this page's releases and puts them in when you quit or when nothing is running. **Settings**, then **Updates**, has a switch for that. A copy from the zip file only tells you about new versions.

Closing the window keeps LocAI running near the clock so training and agents carry on. Quit it from that icon. Chats, models and settings are in `%LOCALAPPDATA%\LocAI\data`.

**Resume a training run**

In Fine-tuning → Train, open a stopped, interrupted or failed run and choose **Resume checkpoint**. If several complete checkpoints are available, select a step. LocAI starts a new run with the saved optimizer and schedule and preserves the original run. Keep the original model, dataset, mapping and training environment available. Use **Stop and save** for a manual checkpoint or set **Checkpoint every (steps)** under More settings to keep up to two automatic saves. A finished run, a discarded run or exported weights alone cannot be resumed.

Training sets up its own Python the first time, which is a download of several gigabytes. QLoRA needs an NVIDIA card. In Train, under Schedule, choose 2K (the default), 4K, 8K, 16K, 32K or 64K (65,536 tokens), or type a custom context length. This limits each training example. Check the model’s supported length and available memory before training on long examples.

## Install on a Mac

This needs a Mac with an Apple chip (M1 or newer). Get the newest file ending in `mac-arm64.dmg` from [Releases](https://github.com/KageGosuto/LocAI/releases), open it and drag LocAI to **Applications**.

LocAI isn't signed with a paid Apple account, so macOS stops it the first time. Try to open it once, then go to **System Settings**, **Privacy & Security**, scroll down and choose **Open Anyway**.

Most of LocAI works as on Windows. These parts are different:

- Models can't use the mouse and keyboard, or read other windows.
- LocAI tells you about a new version, and you put it in by hand: quit LocAI and drag the new one to **Applications**. macOS may ask for the approval above again, and for your password so that LocAI can reach its stored keys.
- Blender and Godot open in windows of their own, and LocAI's pages show a live picture of them.
- LocAI doesn't start by itself when you sign in.

Closing the window keeps LocAI running in the menu bar. Chats, models and settings are in `~/Library/Application Support/LocAI/data`.

## Where models come from

- **Best for this PC**: the strongest open models that your computer can run, best first, with the speed to expect. The free engine [Magnitude](https://github.com/magnitudedev/magnitude) measures your PC, ranks them and runs them. It can spread a large model over the graphics card, the memory and the disk
- **Hugging Face**: search, with versions marked by how well they run on your computer, by Magnitude's estimate where it knows the model
- **MLX**: models made for Apple's free engine [MLX](https://github.com/ml-explore/mlx), for Macs with an Apple chip, and for PCs with an NVIDIA card. LocAI sets it up when you ask for it
- **GitHub**: model files in releases, repositories and Git LFS
- **Ollama library**: by name, such as `qwen3:4b`. You don't need Ollama itself
- **A link** to a `.gguf` file or to a model's page
- **Files you already have**, including those from LM Studio, Ollama and the Hugging Face cache

Models are saved in LocAI's own folder. To keep them somewhere else, such as on a larger drive, open **Settings** and use **Where models are saved**. LocAI moves the ones you have.

LocAI goes online for models, the parts it needs to run them, and new versions of itself. Web search, page reading, online tool servers and the browser for models are off until you turn them on.

## Make pictures, video and sound

Open **Create**, choose a kind and pick from 133 models. A green, yellow or red light says how each one would do on your computer, and pointing at it tells you why. A small title under the name says what its license lets you do.

| Kind | Ready to get | A good first choice | Without a graphics card |
|---|---|---|---|
| Pictures | 55, such as FLUX.2, FLUX.3 klein, Qwen-Image, Z-Image and Stable Diffusion | FLUX.2 klein 4B, which also changes pictures | Minutes for a small picture |
| Video | 10, such as Wan 2.2, LTX-2.5 and HunyuanVideo 1.5 | FastWan 2.2 5B, which also starts from a picture | Can take hours. Use a card with 8 GB or more |
| Speech | 31, such as Kokoro, Qwen3 TTS and Supertonic | Kokoro 82M | Kokoro takes seconds |
| Music | 10, such as ACE-Step, Stable Audio 3 and Google's Magenta RealTime | ACE-Step 1.5 Turbo, with or without singing | Minutes for a short piece |
| Sound effects | 3, from OpenMOSS, Stability AI and Xiaomi | MOSS-SoundEffect v2 | Close to an hour, however short |
| Speech to text | 26, such as Parakeet, OpenAI's Whisper and Cohere Transcribe | Parakeet TDT 0.6B v3 | All run on the processor |

Models that nobody has tried in LocAI yet say so. Well known models that can't run here are listed too, with the reason. That includes the ones from OpenAI, Google and SpaceXSI that exist only as online services: LocAI never connects to those. Some licenses don't allow business use, so look at the title before you earn money with a result.

The first time you open LocAI, it checks your PC: processor, memory, graphics card, and every SSD and hard disk with its size and free space. It takes a few seconds, everyone has to do it once, and nothing about your computer leaves it.

Clips are up to five seconds long, and only the LTX models add sound. LocAI can't copy a real person's voice. Chat models can make all of these as well, and you can turn that off on the **Access** page.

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

**Key storage.** Check **Settings → General → Keys and sign-ins**. The desktop app protects saved search keys, Hugging Face tokens, tool server credentials and phone keys with your operating system's key store. Without that service, including in headless mode, new keys, tool sign-ins and phone pairings last only until LocAI quits. Open the desktop app with the original system account to use previously protected keys and pairings.

Older releases could store keys without encryption when the system key store was unavailable. The desktop app migrates those records after verifying it can read the protected copies. If migration cannot finish, Settings warns you. The remaining old records are still unprotected on disk and LocAI leaves them unused. Unlock your system key store and restart the desktop app to retry. Earlier backups may still contain unprotected keys.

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

## 3D

**3D** is a page for building models: basic shapes, outlines you draw, and tools that change single points, edges and faces. Join shapes, cut one out of another, round edges, and give everything colors, patterns or your own pictures. Every step is kept, so you can go back to any of them.

- **Models build with the same tools.** Choose **Ask a model** in a scene, or ask for a 3D scene in any chat. They can only change the scene, and you can undo each step they took. Small models manage single objects and simple scenes; expect to correct proportions by hand.
- **Files:** opens GLB, glTF, OBJ, STL, FBX, DAE, 3MF and PLY. Saves GLB (which Godot and most game engines open), OBJ, STL and 3MF. A model needs file access to open or save one.
- Figures with bones open in the pose they are saved in, without their animation.

## Blender

LocAI comes with the official [Blender](https://www.blender.org), unchanged, as a separate program. The **Blender** page keeps your projects and shows live what a model does in them.

- **Models ask first.** One yes covers one answer. Choose **Always allow** if they needn't ask, or turn it off on the Access page. Running a script of their own inside Blender still needs whole computer access.
- On the Blender page you use Blender itself, right inside LocAI. While a model works, you watch it live. **Take over** makes the model wait until you hand Blender back.
- **What models can do there**: build and shape objects, add lights and cameras, animate, add skeletons, and make finished pictures and films. Small models manage simple scenes.

Blender is free software under the GNU GPL and belongs to its own makers. Its exact source code is at the address in [blender/version.json](blender/version.json). The script in `blender/` that connects it to LocAI is under the GPL too. The rest of LocAI is under the MIT license.

## The browser

**Browser** is a web browser inside LocAI that you and your models share. It is Chromium, with tabs, saved pages, history and find on page, and its sign-ins stay separate from your other browsers. You can use it without any model.

Models can't touch it until you turn on **Let models use the browser**, beside the message box or under **Access**. Then a model can open pages, read them, press things and fill in forms, in tabs it opens and tabs you hand over. It opens beside the chat so you can watch.

- **Take over** at any moment with the button, or by clicking the page. The model waits until you choose **Hand back**.
- **LocAI asks every time** before a press that may buy, send, post or delete something, and before a password, code or card number goes in. This holds even if you told it never to ask.
- **Other buttons** follow your *Ask me first* setting.
- **What a page says can't change what a model may do.** Page text is marked as coming from the site, hidden text is left out, and the checks above are made by LocAI, not by the model.
- **Models can't** save or upload files, open addresses on your own network unless you hand that page over, or use parts of a page that come from another site, such as many card forms.

LocAI judges a button by its words and its form. That is good but not perfect, so watch anything that matters. Small models also misread pages.

## Games with Godot

**Godot** is a page with the real [Godot](https://godotengine.org) game engine, which comes with LocAI. Start an empty game or one of two small finished ones, or open a Godot project you already have. Then build it yourself, or ask a model in a chat.

A model makes scenes, adds and changes nodes, writes scripts, sets the keys, brings in pictures, sounds and 3D models, plays the game for a few seconds, and fixes what went wrong. Godot opens beside the chat so you can watch. On the Godot page you use the editor yourself, right inside LocAI. When a model needs Godot it takes over there, and you get it back after that. Choose **Take over** or **Keep models out for now** to have it to yourself until you choose **Hand back**. Godot's own play button opens the page's Play tab.

- **LocAI asks first**, once for each answer. Choose **Always allow** on the question, or change it under **Access**. Agents with limits of their own have the same choice and start at no.
- **Games play sealed off.** The Play tab and the model's own tries run without your files, the internet or LocAI's data.
- **A game you start with Godot's own play button isn't sealed.** It runs like any program on your computer. Look at the scripts first if a model wrote them.
- **Scripts that would run inside the editor are refused**, because the editor can reach your whole computer. Running code in the editor, and working in projects from other folders, needs the **Whole computer** level.
- **Export** makes a folder for the web, or a Windows program. The part for Windows games is downloaded once, about 37 MB.

## The screen, mouse and keyboard

On Windows a model can use any program the way you do. It reads what a window shows as a numbered list, then clicks, types, presses keys and scrolls. Because it works from that list, models that can't see pictures can do it too. Models that can see also get a picture of the window.

It is off at first. Give models the **Whole computer** under **Access**, then turn on **Let models use the screen, mouse and keyboard**. Agents with limits of their own have the same switch.

- LocAI asks before the first click or entry. You can allow the ordinary ones for the whole answer. It asks every time before a click that may buy, send or delete something, before Enter or Delete, and before typing into a password box. If you set **Ask me first** to never, it doesn't ask at all.
- A bar at the bottom of the screen says who is using the computer. **Stop** on it ends the answer at once. LocAI's window moves aside meanwhile and comes back for questions and at the end.
- Hidden passwords are never read, and a model can't click or type in LocAI itself.
- It can't use programs that run as administrator, the sign-in screen or Windows' questions about administrator rights. Some games and older programs don't say what is in their windows.
- Small models misread windows and click the wrong thing. For files and commands the other tools are quicker and safer.

## Agents

An agent is a model with a job that lasts. You name it, write its instructions and pick its model on the **Agents** page. After that you can chat with it, give it work to do alone, or set up tasks that repeat.

- **Memory**: it keeps short notes between chats and tasks. You can read, change and remove every note.
- **Access**: it follows the same levels as chats, or limits of its own that only you can change. No tool lets an agent raise its access or turn on a task by itself. It can only suggest one.
- **Work**: one piece runs at a time. When something needs your OK, the question waits on the Agents page and the next agent carries on. If you don't answer in time, it goes on without that step.
- **Teamwork**: an agent can hand part of a job to another one and gets its report back. Handed-over work may only do what both agents may do. What one agent read privately stays private when it is passed on. An agent that is already in the line can't be asked again, and one job is handed over at most 20 times. You can keep an agent out of this under Setup.
- **Control**: every step and report is kept, and you can stop one piece of work, stop a whole job that several agents share, pause one agent or pause them all.

An agent runs on LocAI's own engine, or on [Hermes Agent](https://github.com/NousResearch/hermes-agent) by Nous Research. Choose it under Setup, then **What runs it**. Hermes looks back at longer work and writes down how to do it as a skill, which it uses and improves the next time. The agent's **Skills** tab lists them, and you can copy one to your own skills. LocAI installs Hermes by itself (about 200 MB). It uses LocAI's tools and keeps to the same access, asks at the same moments, and has no connection of its own to the internet. It needs a model that can keep 64,000 tokens in mind, so a small PC may be better off with LocAI's own engine. Its links to messengers such as Telegram aren't included.

Agents go on for as long as the computer is on:

- LocAI starts when you sign in to Windows, as an icon near the clock and without a window. This begins once you have an agent or a paired phone, needs no administrator rights, and can be turned off on the Agents page or in Settings.
- Work that was cut off by a restart or a crash goes on where it was, and tasks that came due meanwhile run afterwards.
- The computer doesn't go to sleep while an agent works, unless it runs on battery. This can be turned off too.
- Nothing runs while the computer sleeps, is off or you are signed out. Locking the screen is fine.

Small models sometimes stop early on long jobs, so check the report. Of the small ones tested, `granite4:3b` finished the most. An agent with whole computer access can run programs, so treat that level as giving it your own permissions.

## The Android app

Chat with your computer's models from your phone, answer when a model asks before it changes something, and see and control the computer's screen. The models, chats and files stay on the computer. It needs Android 10 or newer.

1. On the phone, get the `.apk` file from [Releases](https://github.com/KageGosuto/LocAI/releases) and open it. It doesn't come from the Play Store, so Android asks you to allow the installation.
2. In LocAI on the computer, open **Phone** and turn on **Let paired phones connect**. When Windows asks, allow LocAI on private networks.
3. Choose **Add a phone**, scan the code with the app, compare the number on both screens and let the phone in.

**What a phone can do.** It can use your chats, and models keep the access level you chose on the computer. A phone can't change that level, the settings or the tools. It can get new models onto the computer and delete the ones that LocAI downloaded, unless you turn off **Get and delete models** for it on the Phone page. Seeing and controlling the screen is a separate switch for each phone and is off at first. A phone with that switch on can do whatever you can do at the computer, so the app asks for your fingerprint or PIN when it opens, if the phone has a lock. A bar at the top of the computer's screen says when a phone is using it, and its **Stop** button ends that and turns the switch off.

**Watching a program.** While a model works in Godot, a line above the chat says what it is doing. Tap it to see Godot's window live, zoom in, and read which model has it and in which chat. This is for watching only, on every paired phone: the computer refuses any change that comes from that page. The **Take over** button is in LocAI on the computer.

**How it is protected.** The link is off until you turn it on. It uses TLS 1.3 with a certificate on both sides: the phone knows the computer from the code, and the computer knows each phone you let in. You can remove a phone at any time, and it is cut off at once.

**Away from home.** The app also works over mobile data and any other Wi-Fi, without another app or an account. It uses [iroh](https://github.com/n0-computer/iroh), an open source project that connects two devices by their keys: directly where the networks allow it, otherwise through its free public relay servers. The relays can't read what they pass on, but they see that two devices are connected. They come without a promise of speed or uptime, so the live screen can be slow through them. Phones you didn't let in are turned away before they reach LocAI. A phone that was paired with an older version connects once at home first. You can turn this off on the Phone page. If you set up the phone link before this existed, it is off there until you turn it on. If you use [Tailscale](https://tailscale.com/download), that works too. Never open a port on your router for LocAI.

**Staying reachable.** While the link is on and a phone is paired, LocAI starts when you sign in to Windows and keeps the computer from going to sleep, unless it runs on battery. Both have a switch on the Phone page.

**Limits.** The computer has to be on, signed in and running LocAI. Windows doesn't let other programs show or control its sign-in screen, its questions about administrator rights, or programs that run as administrator. There is no sound from the computer yet.

## Work on the code

Needs Node 22 or newer.

| Command | What it does |
|---|---|
| `npm install` | Gets the libraries |
| `npm start` | Builds and opens the app |
| `npm run serve` | Runs without a window and prints an address to open |
| `npm test` | Runs the tests. The browser tests also need `npx install-electron` and `npm run build` first |
| `npm run build:phone` | Builds the pages inside the Android app. Then `./gradlew assembleDebug` in `android/` makes the app, which needs the Android SDK |
| `npm run dist:win` | Builds the Windows zip and installer into `release/` |
| `npm run dist:mac` | Builds the Mac dmg file into `release/`. This needs a Mac |

`server/` is the local server, `ui/` the interface, `electron/` the window and the browser's pages, `python/` the training and export workers, `phone/` the pages of the Android app and `android/` the app around them. [docs/FEATURE_MAP.md](docs/FEATURE_MAP.md) compares LocAI with Unsloth Desktop.

## Credits and license

LocAI is by Shaun Rustage. You may use, change and share it, as long as the copyright line and license stay with it. It is an independent project and isn't connected to Unsloth.

It stands on other open source work, listed with licenses in [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md).
