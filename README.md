<p align="center">
  <img src="docs/icon.png" width="96" alt="FlowIDE diamond logo">
</p>

<h1 align="center">FlowIDE</h1>

<p align="center">
  A fast, black-and-grey code editor with Claude, ChatGPT and a local model built in.<br>
  Use the subscriptions you already pay for. No API keys.
</p>

<p align="center">
  <a href="https://github.com/g8tsz/flowIDE/archive/refs/heads/main.zip"><b>Download (.zip)</b></a>
  &nbsp;·&nbsp;
  <a href="https://g8tsz.github.io/flowIDE/">Website</a>
  &nbsp;·&nbsp;
  <a href="#install">Install</a>
  &nbsp;·&nbsp;
  <a href="#shortcuts">Shortcuts</a>
</p>

---

## What it is

FlowIDE is a desktop code editor: one window with your files, an editor, a terminal and an AI panel. It talks to three assistants:

| Assistant | How it connects | What you need |
|---|---|---|
| **Claude** | Agent Client Protocol with your Claude sign-in | A Claude subscription |
| **ChatGPT** | Agent Client Protocol through the Codex agent | A ChatGPT subscription |
| **Local model** | [Ollama](https://ollama.com) on your own PC | Ollama and a downloaded model (free, offline) |

Claude and ChatGPT use the sign-in for your paid plan. Nothing is billed per token and the app never asks for an API key or a password.

## Features

**Editor**
- Monaco editor (the editor inside VS Code), tabs, go-to-file, project search, built-in terminal
- Grey ghost-text autocomplete from the local model, cancelled as you keep typing
- `Ctrl+K` inline edit: select code, say what to change, review the result in place

**AI that knows your project**
- Code index built with Tree-sitter, so code is split by function and class, not by line count
- Keyword search, meaning-based search (local embeddings) and symbol lookup, merged into one ranking
- Recent Git commits and connected files (imports) are added to the question when they help
- Files in `.gitignore`, `.aiignore`, and anything that looks like a secret (`.env`, keys) are never sent
- Only files that changed are re-indexed

**Agent and review**
- Agent mode can read, write and run commands in the project, and asks first
- Every change shows as an inline diff: keep or undo each block, or all at once
- A checkpoint is saved before each agent run, so one click puts every file back
- Editor problems are fed back to the agent after it writes a file
- Project rules are read from `AGENTS.md`, `AGENT.md`, `CLAUDE.md`, `.cursorrules` and `.github/copilot-instructions.md`
- Paste a screenshot into the chat to ask about it

**Unreal Engine: the AI builds in the editor**
- Open an Unreal Engine 5.8 project and FlowIDE detects it
- One click turns on Unreal's own AI link for the project, and Claude and ChatGPT can then work inside the open Unreal Editor: levels, actors, Blueprints, materials, UI, Play-in-Editor and more
- "Make a game with AI" gives ready-made starting points (third-person adventure, shooter arena, coin collector, maze, town, main menu) or takes your own description
- Also builds, packages and creates C++ classes from the preset tools

**GitHub**
- Clone, commit, upload (push) and download (pull) from the Git panel
- A progress bar shows the commit name and description while it uploads
- Sign-in is Git's own window. FlowIDE never sees your GitHub password

**Settings**
- Proxy, your own model server (a VPS or another PC running Ollama) with an access key stored encrypted
- A list of your servers and databases, so the AI writes code that points at the right place
- All chats, settings and downloaded models stay on your PC

<a name="install"></a>
## Install

FlowIDE has been built and tested on **Windows 11**. There is no installer yet, so you run it from the source. It takes about five minutes.

### 1. Install Node.js

Download the LTS version from [nodejs.org](https://nodejs.org) and install it with the default options.

### 2. Download FlowIDE

[**Download the .zip**](https://github.com/g8tsz/flowIDE/archive/refs/heads/main.zip) and unzip it somewhere with a short path, for example `C:\FlowIDE`.

Or with Git:

```powershell
git clone https://github.com/g8tsz/flowIDE.git C:\FlowIDE
```

### 3. Start it

Double-click **`FlowIDE.cmd`** in the folder. The first start downloads what the app needs (a few minutes), then the window opens. After that it starts right away.

Or from a terminal:

```powershell
cd C:\FlowIDE
npm install
npm start
```

> A short folder path matters on Windows. Very long paths can stop some parts from installing.

## Set up the assistants

Open **Settings** (top bar, or `Ctrl+,`) and go to **Accounts**. This is the only place you sign in.

**Claude** — press **Connect**. Your web browser opens the Claude sign-in. Sign in once and you stay connected.

**ChatGPT** — press **Install** (a one-time download of the Codex agent, which needs Node.js), then **Connect** and sign in with your ChatGPT account in the browser.

**Local model (optional, free)** — install [Ollama](https://ollama.com), then download a coding model and the small search model:

```powershell
ollama pull qwen2.5-coder:7b
```

```powershell
ollama pull nomic-embed-text
```

FlowIDE finds them on its own. The first one answers questions and autocompletes. The second powers meaning-based code search and is never used for chat.

Each account row has a **Test** button that sends a real question and shows whether it answered.

<a name="shortcuts"></a>
## Shortcuts

| Keys | What it does |
|---|---|
| `Ctrl+P` | Go to file |
| `Ctrl+K` | Edit the selected code with a prompt |
| `Ctrl+Enter` | Send the question |
| `Alt+Y` / `Alt+N` | Keep / undo the change under the cursor |
| `Shift+Alt+Y` / `Shift+Alt+N` | Keep / undo every change in the file |
| `Alt+]` / `Alt+[` | Next / previous change |
| `Ctrl+,` | Settings |
| `Tab` | Accept the grey autocomplete suggestion |

## Making an Unreal game with AI

1. Install Unreal Engine 5.8 or newer and open your project folder (the one with the `.uproject` file) in FlowIDE.
2. Click the preset name in the status bar to open the Unreal tools.
3. Choose **Turn on live Unreal control** (once per project), then **Open project in Unreal Editor**.
4. Choose **Make a game with AI…**, pick a starting point, select Claude or ChatGPT, and send.

The AI works in the editor through Unreal's built-in Model Context Protocol server, which only listens on your own PC. **Check the live link to Unreal** tells you whether the editor is connected.

## Keeping files private: `.aiignore`

Put a file named `.aiignore` in your project. It uses the same format as `.gitignore`. Anything listed there is never indexed or sent to an assistant:

```
private/
customer-data/
*.sql
```

## Where your data lives

Everything is stored on your PC, in your Windows user folder under `AppData\Roaming\FlowIDE`: settings, chats, the code index, downloaded voice and search models, and the Codex agent. **Settings → Data** has a button that opens the folder.

Your code is only sent to the assistant you ask, and only the parts needed for the question.

## Updating

If you used Git:

```powershell
git pull
```

```powershell
npm install
```

If you used the .zip, download it again and unzip over the old folder. Your settings and chats are kept, because they are stored outside the app folder.

## Troubleshooting

- **Nothing happens when I double-click `FlowIDE.cmd`** — Node.js is not installed, or the PC needs a restart after installing it.
- **Install fails with path errors** — move the folder to a short path such as `C:\FlowIDE` and try again.
- **The local model shows as offline** — start Ollama (it sits in the system tray) and press the reload button in the AI panel.
- **Claude or ChatGPT shows "Not connected"** — open Settings → Accounts, press Connect, and finish the sign-in in your browser. Use Test to confirm.
- **Upload to GitHub fails** — install [Git for Windows](https://git-scm.com/download/win). The first upload opens Git's own sign-in window.

## Status

This is an early version (0.1). Works today: editor, terminal, the three assistants, code index, inline review, checkpoints, settings. Not finished yet: a one-click installer, macOS and Linux testing, background sub-agents, and GitHub pull requests and issues inside the app.

## Built with

[Electron](https://www.electronjs.org) · [Monaco Editor](https://microsoft.github.io/monaco-editor/) · [xterm.js](https://xtermjs.org) · [Tree-sitter](https://tree-sitter.github.io) · [Agent Client Protocol](https://agentclientprotocol.com) · [Ollama](https://ollama.com)

FlowIDE is an independent project. It is not made by or affiliated with Anthropic or OpenAI.
