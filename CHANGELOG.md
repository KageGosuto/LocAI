# Changes

## 0.9.6

- **Choose a training context up to 64K in one click.** Under Fine-tuning → Train → Schedule, choose 2K, 4K, 8K, 16K, 32K or 64K (65,536 tokens), or type an exact token count. The default is still 2K. LocAI warns when you go beyond the model's reported limit and shows the chosen length on the run page. Longer examples need more memory.
- **Select several files at once.** Chat and Documents now keep every file you select together. Previously only the first file could come through.
- **Model moves are safer.** LocAI checks for conflicting files, keeps track of what it copied and updates training and download paths before removing the originals. Moving a Magnitude store needs an empty destination.
- **Check how your keys are saved.** LocAI verifies that the system key store works before saving new keys. When it is unavailable, new keys and new phone identities last only for the session. Settings shows when older keys still need to be migrated.
- Scheduled agent tasks recover more reliably after a restart. LocAI also checks for active jobs before moves, training and updates, handles cancelled training runs more reliably and limits memory used by job logs.
- Chat better preserves literal examples of reasoning markers, and Compare updates the final answer after streaming.
- Android updates check resumed downloads and stop retrying when a download makes no progress.

## 0.9.5

- **Thinking has its own box.** What a model thinks before it answers now sits in a small closed box, and the answer comes below it. The box says how long the model thought, and a click opens it. It stays closed while the model is thinking, too. This is the same on the Compare page and in the Android app.
- **Thinking no longer ends up in the answer.** Some models write it there between marks of their own, such as `<think>`. LocAI now takes it out, also in chats you already have, and doesn't copy it or read it aloud with the answer.
- **gpt-oss models without a chat format work.** Some files of gpt-oss came without the format that the model talks in, so it was asked in the wrong one and answered with a mix of odd text and thinking. LocAI brings the right format for them.
- When a model stops after thinking and writes no answer, the chat says so.
- A model whose name holds two sizes, such as "bf16-Q4_K_M", shows the right one.
- Turning the phone link off now also ends a connection that a phone was just setting up. Before, that phone could stay connected although the link was off.

## 0.9.4

- **Your own messages show in full again.** In a chat, and on the Compare page, the bubble with your words was squashed to a thin strip with a scroll bar, because it picked up a style meant for the Godot page.
- When you add skills from a place that has several, the list to pick from has its full width again. It had picked up a style from the 3D page in the same way.
- **Files that can't chat no longer look like versions of a model.** Some Hugging Face pages also hold a small file that only speeds up the real model, or an adapter that only changes it. LocAI could suggest one because it was the only file that fit, and it then failed to load. They are left out now, also in the GitHub tab.
- If you already have such a file, LocAI says what it is on the Models page instead of trying to load it.
- When a model fails to load, the message shows the engine's reason instead of only "exiting due to model loading error".

## 0.9.3

- **The Hugging Face list counts Magnitude too.** When you open a model's versions, LocAI asks Magnitude how each one would run on your computer, and shows the speed to expect. Magnitude can read part of a large model from your disk, so many versions that said "Too large for this computer" can run after all. Only the ones that neither engine can run stay red.
- What you download from there runs with Magnitude when that is the engine that suits it. Kinds of models that Magnitude doesn't know still run with llama.cpp, as before.
- A version that only fits with short chats says so, and so does one that is too large for the free space on your drive.
- Small helper files that only speed up another model no longer show as versions of it.

## 0.9.2

- **Choose where your models are saved.** Settings has **Where models are saved**. Pick a folder, such as one on a larger drive, and LocAI moves the models you have there and saves new ones there too. That covers chat models, the ones from Best for this PC, and the ones for pictures, video and sound. Chats and settings stay where they are.
- LocAI makes a folder named "LocAI models" inside the one you pick. It deletes the old files only after every file has arrived, and you can stop a move halfway.
- When the drive with your models isn't connected, LocAI says so. Your chats and agents still know their models when it is back, even under another drive letter.
- The folders that LocAI only looks in are now called **Other folders with models**.

## 0.9.1

Fixes for what a full check of the program found.

- **Answers can't load anything from the internet.** A model could put a picture in its answer in ways that LocAI didn't catch, and the picture's address could carry away something it had read. Now every way is closed. Links still work.
- **Files you attach count as private.** When a chat has an attached file or picture, or searches your documents, LocAI asks before a model opens a web page or searches the web. It already did so after a model read a file on your computer. Notes from earlier chats don't count, because they are in every chat.
- A broken address no longer stops LocAI when it runs without a window.
- When a file can't be brought into Blender, the project that is open stays where it is. It used to go to the trash.
- Models can no longer write files that make other programs run something later, such as `.vscode`, `.husky`, `.envrc` and anything named `.git`. They also can't read keys in `.env` files. Example files such as `.env.example` still open.
- Two messages sent to one chat at the same moment no longer start two answers.
- LocAI waits when another program, such as a backup, holds its database for a moment. Before, it could say that it couldn't start.

## 0.9.0

- **Get and delete models from the phone.** The Android app has a Models page in its menu. It shows the models on your computer and the free disk space there, and puts new ones on the computer from Best for this PC, Hugging Face, GitHub, Ollama or a link. The models for pictures, video, speech, music and sound are there too. You can pause a download, and it goes on when you close the app.
- A phone can only delete models that LocAI downloaded. Models from Ollama, LM Studio or your own folders stay as they are.
- Every paired phone can do this. **Get and delete models** on the Phone page turns it off for a phone.
- The app needs less mobile data, because long lists now travel compressed.
- **MLX, a third engine.** Apple's free, open source engine now has versions for Windows and Linux too. Set it up on the Models page, under **MLX**, and search Hugging Face for models made for it. It needs an NVIDIA card (RTX 20 or GTX 16 series and newer, with an up-to-date driver) and is a download of about 1.5 GB. Nothing downloads until you press the button. On other PCs the tab doesn't show, because MLX is far too slow without such a card.
- With MLX set up, LocAI can also chat with original weights, such as the ones for training, without converting them first.
- The first start of a model with MLX on an NVIDIA card can take several minutes, because MLX prepares the card for it. After that it takes seconds.
- Setting up Python, for training, MLX and some tools, no longer hangs on a slow connection to GitHub.
- **LocAI for Mac.** For Macs with an Apple chip, as a dmg file, with Blender and Godot inside and MLX or llama.cpp to run models. macOS stops it the first time, because Apple hasn't checked it. The install guide shows how to open it. On a Mac, models can't control the screen, new versions go in by hand, and Blender and Godot open in windows of their own.
- **Agents can run on Hermes.** Hermes Agent by Nous Research, free and open source, is a second way for agents to work. After longer work it writes down how to do it as a skill, uses that the next time and improves it. Choose it for an agent under **Setup**, then **What runs it**. Agents you already have stay as they are.
- **Hermes installs by itself.** LocAI downloads it once, about 200 MB, when it starts. **Settings**, then **Engine**, shows how far it is.
- **An agent's limits hold with Hermes too.** It has only the tools that LocAI hands it, and each step is checked and asked about as before. Its program gets none of your passwords or keys, and has no connection of its own to the internet.
- **You see what it learned.** An agent's **Skills** tab lists the skills it wrote. You can read them, delete them, or copy one to your own skills for every chat.
- Hermes needs a model that can keep 64,000 tokens in mind, and takes a few seconds longer to start an answer. Its links to Telegram, Discord and other messengers aren't part of LocAI.
- After signing in to an online tool server, LocAI could keep asking you to sign in for another minute. Now it connects at once.

## 0.8.1

- **Magnitude installs by itself.** LocAI downloads it once, about 360 MB, when it starts, and measures your PC, so the list under **Best for this PC** is ready without pressing a button. It tries again when the connection fails. Models still download only when you choose them.

## 0.8.0

- **The best chat models for your PC.** A new tab on the Models page, **Best for this PC**, lists the strongest open models your computer can run, best first, with the speed to expect, a green, yellow or red light and what each license means. The free, open source engine Magnitude ranks and runs them. It can spread a large model over the graphics card, the memory and the disk.
- **It is part of the first setup.** After the check of your PC, LocAI shows the chat models that fit it, and you can get one right there or skip it. Magnitude is a download of about 360 MB.
- **The PC check looks at your drives.** It lists every built-in SSD and hard disk with its size and free space, and says which one holds your models. Everyone goes through the check once more after this update. A model that doesn't fit on the disk gets a red light.
- Godot stays on its page. After you left the page, it could come up again as a window of its own as soon as Windows gave it the focus. Now it stays out of sight until you come back, the same way Blender does.
- Reloading a project inside Godot opens it again on the page, and going to Godot's project list closes the game. Both used to start a second Godot beside LocAI.

## 0.7.0

This is the last version you have to install by hand. From here on LocAI keeps itself up to date. If you have 0.6.0 or older, install this version once by hand, on the computer and on the phone.

- **Many more models on the Create page.** 55 for pictures, 10 for video, 29 for speech, 10 for music, 3 for sound effects and 26 for speech to text, up from ten in all. New ones that nobody has tried in LocAI yet say so. You can search and sort the lists.
- **A light for every model.** Green means it works well on your PC, yellow that it works slowly or may fail, and red that it is too much. Point at the light, or move to it with the keyboard, to see why.
- **What each license means.** A small title under every model says whether it is free for any use, free under a certain income, or not for business. Point at it for the details.
- Well known models that can't run on a home computer are listed in red with the reason, including those from OpenAI, Google and SpaceXSI that exist only online. LocAI doesn't connect to them.
- **A check of your PC comes first.** Everyone goes through it once, also after updating to this version. LocAI checks again when a part of the computer changes, and you can repeat it under **Settings**. Nothing about your computer leaves it.
- Models that change a picture, speak in a language you choose, or listen for one language now ask for what they need.
- **Speech to text no longer skips sentences.** In recordings longer than half a minute, Parakeet could leave out whole sentences. Such recordings are now cut at quiet moments, which is also quicker.
- LocAI updates itself on Windows. It looks for a new version a few times a day, downloads it in the background and puts it in when you quit, or when its window is closed and nothing is running. You can also press **Restart and update**. Chats, models and settings stay as they are.
- An update is about a fifth of the size of the full setup file, because Blender and Godot stay where they are unless they changed.
- A failed update leaves the version you had in place.
- **Settings**, then **Updates**, shows what is new and has a switch to turn this off. A copy from the zip file can't replace itself, so it only tells you about a new version.
- The Android app tells you about a new version and updates itself with one tap. Android asks for your permission the first time.

## 0.6.0

Godot and Blender are now used right inside LocAI. This has been tested on Windows without a graphics card, but not yet with one.

- Blender opens right on its page in LocAI, with no window of its own and nothing extra in the taskbar. You can use it as soon as the page opens. A model that needs it takes over on the page, and you get it back after that. **Keep models out for now** makes models wait until you hand it back.
- Godot opens right on its page in LocAI, not in a window of its own, and you can use it there at once. A model that needs it takes over on the page, and you get it back after that.
- Godot's own play button plays the game in the Play tab, sealed off from your files and the internet, instead of opening one more window.

## 0.5.1

- Downloads no longer hang when the connection stalls or slows to a crawl, which GitHub's download servers sometimes cause. LocAI notices, connects again and continues where it stopped. This covers the model engine, models, and the programs for the Create page. If the connection keeps stopping, it says so and you can try again.

## 0.5.0

This version is much larger, because Blender and Godot come with it. The setup file is about 620 MB and LocAI takes about 1.5 GB once installed. Blender's own window, its live picture and Take over have been tested on Linux, but not yet on Windows. If your graphics driver is too old for that window, Blender still works without it.

- A 3D page for building models by hand: shapes, drawn outlines, editing of points, edges and faces, joining, cutting, rounding, colors, patterns and pictures. It opens GLB, glTF, OBJ, STL, FBX, DAE, 3MF and PLY files, and saves GLB, OBJ, STL and 3MF.
- Models can build in a 3D scene with the same tools while you watch. Every step shows who made it and can be undone.
- Blender, the full 3D program, comes with LocAI and has its own page. Models can build, animate and make finished pictures and films in it while you watch live. LocAI asks before a model uses it, unless you allow it for good, and **Take over** gives you Blender's own window until you hand it back. LocAI includes the official Blender 5.3.1 unchanged, as a separate program under the GNU GPL. Its exact source code: https://download.blender.org/source/blender-5.3.1.tar.xz
- A scene from the 3D page can go on in Blender, and models from both pages can be put into a Godot game.
- The Android app connects from anywhere, over mobile data or any Wi-Fi. This is built in with the open source project iroh, so it needs no other app and no account. Only phones you let in get through. If you already use the phone link, turn it on first on the Phone page, under Away from home.
- A Godot page. The Godot game engine now comes with LocAI, so there is nothing else to install. Start a game there or open a Godot project of your own.
- Models can make games in Godot: scenes, nodes, scripts, keys and settings. They play what they built, read the errors and fix them. You watch live beside the chat, take over in Godot's own window and hand it back.
- Models ask before they use Godot. You can allow it for one answer or always, on the question itself or on the Access page.
- Games play sealed off from your files, LocAI and the internet. Export them for the web or as a Windows program.
- Two small original games to start from, and a skill that helps models make games of their own.
- Watch Godot and Blender live in the Android app: the window, which model is working and what it does right now. The phone can only watch. Taking over is done on the computer.
- Meshy in the list of well-known tool servers, so your models can make 3D models with your Meshy account. It works online and uses your Meshy credits.
- FastWan 2.2 5B on the Create page. It makes clips from words or from a picture, at least two seconds long.
- Sound effects take a bit over half as long without a graphics card, and the Create page now says how long that is.

## 0.4.0

Tested with eight local models without a graphics card. Granite 4 3B was the most reliable with tools, web pages and the screen. Models of this size still make mistakes there, so keep the questions on.

- Models can see open windows, click, type and press keys in any program on Windows. It works from a numbered list, so models that can't see pictures can do it too. It is off until you give them the whole computer and turn it on, and LocAI asks first.
- An Android app. Pair it with a code, then chat with your computer's models from the phone, answer when they ask first, and see and control the computer's screen. It works on your home network, or from anywhere through Tailscale.
- A Phone page that turns the link on, lists paired phones and decides which of them may use the screen. It is off until you turn it on.
- With a paired phone, LocAI starts when you sign in to Windows and keeps the computer awake, unless it runs on battery. You can turn both off on the Phone page.
- Agents can hand work to each other. The one that asked gets the report and goes on with it. Handed-over work may only do what both agents may do, never goes in circles, and shows who asked whom. One button stops the whole job.
- Agents keep working while the computer is on. LocAI starts when you sign in to Windows, without a window, as soon as you have an agent. You can turn that off on the Agents page or in Settings.
- Work that was cut off by a restart, a crash or quitting LocAI goes on where it was. After a crash LocAI starts again by itself.
- The computer stays awake while agents work, unless it runs on battery. You can turn that off too.
- Research works with models that can't be held to a fixed answer form, such as Gemma 3.
- When a script ends with its answer but forgets to print it, the model gets the answer instead of making one up.
- Code that a small model writes with its line breaks spelled out runs.
- Charts accept numbers that a model gives as one list per column.
- A hole in a 3D model goes all the way through when the model gives no height for it.

## 0.3.0

- A Create page that makes pictures, video, speech, music and sound effects on your computer. You see each model's license, size and needs before you download it.
- Change a picture by describing the change.
- Chat models can make all of these too, and can save them to a folder if they may change files there. A switch on the Access page turns it off.
- The four fine-tuning pages share one fold in the side bar, so your chats stay visible in a small window.
- Main buttons stay readable when you point at them.
- A web browser inside LocAI, built on Chromium, that you and your models share. You can take over a page at any moment and hand it back. Models can't use it until you turn it on.
- LocAI asks before a model buys, sends, posts or deletes something on a website, or fills in a password or card number, whatever else you allowed.
- Agents: give a local model a name, instructions, memory and its own access limits. It can chat, work alone, repeat tasks on a schedule and report back, and you can pause or stop it at any time.
- Word, Excel, PowerPoint and PDF files: models can make them in any chat, and read and change them in the folders you chose. Everything is made on your computer.
- Models can run Python at every access level in a sealed space that can't reach your computer or the internet. It works on files you attach, with pandas, numpy, matplotlib and more. Those libraries are downloaded once, when code first needs them.
- A long table you attach is no longer sent to the model whole. The model sees the start and runs code on the rest.
- Charts: models can draw bar, line, area, pie and scatter charts in the chat. Point at one to read its values, copy the numbers, or save it as a picture. Diagrams that models write in Mermaid are drawn too.
- A panel beside the chat for web pages, drawings and documents that a model writes. Look at the result, edit it, save it, or send your version back. Pages in it can't reach the internet, LocAI or your computer.
- Memory: ask a model to remember something and later chats know it, whichever model you use. You can read, change and remove every note, or turn memory off for one chat or all of them. LocAI asks first when the chat has used files or web pages.
- Models can look through your earlier chats when you ask about them.
- Projects: keep chats about one subject together, with shared instructions, documents and notes.
- A Study page with cards that come back just before you would forget them. Ask a model for cards about a subject or an attached file, write your own, or bring a list from Anki.
- 3D models: describe an object and a model builds it from simple shapes. Turn it around in the chat and save it as an STL file for 3D printing.
- Search by meaning: get a small model on the Documents page and models find passages that answer a question in other words, or in another language.
- Speech to text: speak a message instead of typing it, attach a recording or video so a model gets its words, or write down a whole file on the Create page. It runs on your computer without a graphics card.
- Answers can be read aloud with your system's own voices.
- Research: press the button next to the message box and a model searches the web, reads up to ten pages, follows up on what is missing and writes a report with links to the pages it used. This takes minutes.
- Choose who searches the web for your models: DuckDuckGo, Brave Search, Tavily, Exa or a SearXNG server of your own. Keys are stored on your computer.
- Skills: instructions for 43 kinds of jobs, from proofreading to finding bugs. Pick one with / in the message box, or let a model open the one that fits. Write your own, change ours, or add skills from GitHub, a zip file or a folder.
- A Tools page for MCP tool servers, with about 50 well-known ones ready to add, a search of the public list, and a way to paste settings from other apps. Servers that come as one .mcpb or .dxt file can be added too: LocAI shows what is in the file and what it asks for before anything runs.
- Suno is one of the ready-made tool servers. Turn on web access and sign in to your Suno account, and any local model can ask it for songs. LocAI can also make music without Suno, on the Create page.
- Online tool servers, which work only while web access is on. LocAI signs in through your own browser.
- Tool servers can return pictures and sound, show their progress, ask you questions, offer prompts and files, and use your local model if you agree.
- Servers that need Node.js or uv work without installing either first.
- You choose which of a server's tools models may use. With many tools, a model searches for the one it needs.
- Programs that act as tool servers now need whole computer access, unless you allow one at every level. Servers you added before keep working as they did.
- Several models can take part in one chat. Add models at the top, tick who answers next, or ask another model to reply to an answer. They share the same history and access, and know who said what. They can also answer without seeing each other's replies.
- LocAI swaps models when they don't fit in memory together, and tells you when that makes answers slower.
- Looking for a file also finds near matches, so a model that describes a file instead of naming it still finds it.
- A model that repeats a failing call is told to try something else.
- Small models stop using tools sooner once a job is done, and a model can't delete a file that it just made for you by accident.

Good to know:

- Small models are less reliable than large ones. They can stop early on long jobs, use the wrong tool or say something is done when it isn't, so check the result of anything that matters. In our tests, Granite 4 3B did best among models of its size.
- Browsing websites is the hardest job for small models. Expect it to work with larger ones.
- Making video without a suitable graphics card can take hours. The video model and the sound effects model start, but neither has finished one of our real tests yet.
- Nothing here has been tested on a graphics card yet, and signing in to online tool servers, Suno included, hasn't been tested with real accounts.
- Windows may warn you when you open the installer, because it isn't signed.

## 0.2.1

- Models that weren't trained to call tools can now use them too. LocAI describes the tools in words and reads the calls out of the answer.
- Llama 3.2 no longer fails after it calls two tools at once.
- Models that get a folder wrong are told where the file really is.
- The Models page can check how well a model uses tools. The check takes a minute and touches nothing on your computer.
- The engine still installs when GitHub limits requests.

## 0.2.0

- Local models only. The API and every cloud model are gone.
- Four levels of computer access, from none to the whole computer, with folders you choose, questions before changes, and a history of what models did.
- Models from Hugging Face, GitHub, Ollama's library, a link or a file.
- File, Python, command, web and document tools, plus MCP tool servers on your computer.

## 0.1.0

- Chat, compare, documents, datasets, recipes, training and export.
