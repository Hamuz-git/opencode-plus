# opencode+

Repository: https://github.com/Hamuz-git/opencode-plus

`opencode+` is a single plugin package for **OpenCode V2**. It adds:

- **stated-only memory**, global and per project, injected into the model's context;
- **tools** `memory.write`, `memory.list`, `memory.read`, `memory.delete`, `docs.search`, `docs.index`;
- **slash commands** `/memory`, `/docs`, `/docs-index`, `/projects`, `/shared`, `/share`, `/unshare`;
- **hybrid RAG** over project documents (BM25-like lexical ranking fused with a local multilingual embedding index, with an offline full-text fallback);
- **shared chats** across projects with read-only transcripts;
- a **desktop plugin** (Psychoscript) with an interface for projects, memory, documents and shared chats.

It runs on the **official** OpenCode installation: no fork and no rebuild. Your normal `opencode` binary keeps updating as usual.

> The technical names use `opencode-plus` because GitHub and npm do not allow `+` in repository or package names. The brand is **opencode+**.

## Origins

This plugin was written by OpenCode itself. OpenCode used its own plugin APIs to extend its official build without a fork — in other words, it improved itself. The author has more ideas in mind and will keep adding them here over time.

## Requirements

- A working official OpenCode installation (CLI/TUI v2.5.1 or newer).
- No build tools, no Rust and no recompilation are needed.
- Optional: `@huggingface/transformers` for semantic embeddings. Without it, retrieval falls back to offline full-text search.

## Installation

### Linux and macOS

From a clone of this repository:

```bash
git clone https://github.com/Hamuz-git/opencode-plus.git
cd opencode-plus
./install.sh
```

The script copies:

| Part | Destination |
| --- | --- |
| Server + TUI | `~/.config/opencode/plugins/opencode-plus/` |
| Desktop GUI | `~/.local/share/opencode/plugins/opencode-plus/` |

It respects `OPENCODE_CONFIG_DIR` and `XDG_DATA_HOME` if you use them.

### Windows

Open a PowerShell window in the cloned folder and run:

```powershell
.\install.ps1
```

It copies:

| Part | Destination |
| --- | --- |
| Server + TUI | `%USERPROFILE%\.config\opencode\plugins\opencode-plus\` |
| Desktop GUI | `%APPDATA%\rune-opencode\plugins\opencode-plus\` |

`OPENCODE_CONFIG_DIR` is respected if set. The plugin code itself is cross-platform (it only uses Node/Bun APIs); the Windows script has not been executed on this machine, so report any path difference for your OpenCode Desktop channel.

### After installing

Restart OpenCode, then just run:

```bash
opencode
```

The server discovers `opencode-plus` automatically from the `plugins/` directory, the TUI loads its `./tui` entry, and the desktop app loads the GUI from the user plugin folder.

### From npm (once published)

```bash
opencode plugin add opencode-plus
```

Nothing is published automatically; publishing requires `npm login` and `npm publish --access public`.

### Optional semantic embeddings

```bash
cd ~/.config/opencode/plugins/opencode-plus     # Windows: %USERPROFILE%\.config\opencode\plugins\opencode-plus
npm install @huggingface/transformers@^4.3.2
```

The multilingual model is downloaded on first use and then runs locally. Without this step, hybrid search degrades to lexical full-text search and still works offline.

### Verify

```bash
opencode plugin list        # shows opencode.plus
bun test test/smoke.test.ts # 5 pass, 0 fail
```

### Uninstall

Remove the two installed folders:

```bash
rm -rf ~/.config/opencode/plugins/opencode-plus
rm -rf ~/.local/share/opencode/plugins/opencode-plus
```

On Windows, delete `%USERPROFILE%\.config\opencode\plugins\opencode-plus` and `%APPDATA%\rune-opencode\plugins\opencode-plus`. Your memory data under `~/.config/opencode/memory/` is left untouched.

## Usage

In the TUI, type `/` and choose from:

- `/memory` — browse facts, with explicit delete confirmation;
- `/docs` — search project documents; `/docs-index` — build the index;
- `/projects` — list known projects;
- `/shared` — open a shared transcript read-only;
- `/share`, `/unshare` — manage the current session in the shared registry.

The model can also call the `memory.*` and `docs.*` tools during a conversation.

## Data

Everything stays under `~/.config/opencode/` (or `OPENCODE_CONFIG_DIR`):

```
memory/MEMORY.md                     hand-written global profile (never rewritten)
memory/facts/*.json                  global facts, one per file, with versions
memory/projects/<id>/facts/*.json    project facts
memory/docs/<hash>/rag-index.json    document index
state/shared-sessions.json           shared chat registry
```

Memory accepts **only facts the user explicitly stated** (`stated: true`), refuses sensitive categories and deletes only on an explicit request (`requested: true`).

## Layout

- `server.js` — context hook, tools, commands, RPC and document index.
- `memory.js` — stated-only memory service (ported from `packages/core/src/memory.ts`).
- `rag.ts` — hybrid retrieval (ported from `packages/core/src/rag.ts`).
- `shared-session.js` — shared session registry.
- `definition.js` — shared `opencode.plus` RPC contract.
- `tui.js` — TUI slash commands and dialogs.
- `gui/` — Psychoscript plugin for OpenCode Desktop.
- `install.sh` / `install.ps1` — installers for Unix-like systems and Windows.

## Roadmap

More ideas from the author are planned for this package. New features will be documented here as they are added.
