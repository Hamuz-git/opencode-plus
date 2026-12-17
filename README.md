# opencode-projects-memory

Repository: https://github.com/Hamuz-git/opencode-projects-memory

A single plugin package for **OpenCode V2** that adds:

- **stated-only memory**, global and per project, injected into the model's context;
- **tools** `memory.write`, `memory.list`, `memory.read`, `memory.delete`, `docs.search`, `docs.index`;
- **slash commands** `/memory`, `/docs`, `/docs-index`, `/projects`, `/shared`, `/share`, `/unshare`;
- **hybrid RAG** over project documents (BM25-like lexical ranking fused with a local multilingual embedding index, with offline full-text fallback);
- **shared chats** across projects with read-only transcripts;
- a **desktop plugin** (Psychoscript) with an interface for projects, memory, documents and shared chats.

It works with the **official** OpenCode installation: no fork and no rebuild.

## Origins

This plugin was written by OpenCode itself. OpenCode used its own plugin APIs to extend its official build without a fork — in other words, it improved itself. The author has more ideas in mind and will keep adding them here over time.

## Installation

```bash
./install.sh
```

The script copies:

- the server and TUI parts to `~/.config/opencode/plugins/opencode-projects-memory/`;
- the desktop plugin to `~/.local/share/opencode/plugins/projects/`.

Restart OpenCode. The server loads the server part, the TUI loads `./tui`, and the desktop app loads the GUI from the user plugin folder. If you use `OPENCODE_CONFIG_DIR` or `XDG_DATA_HOME`, the script respects those variables.

Quick checks:

```bash
opencode plugin list
bun test test/smoke.test.ts
```

To use semantic embeddings as well, install the local model (otherwise the offline full-text fallback is used):

```bash
cd ~/.config/opencode/plugins/opencode-projects-memory
npm install @huggingface/transformers@^4.3.2
```

To publish to npm (requires `npm login`; nothing is published automatically):

```bash
npm publish --access public
# users then install it with: opencode plugin add opencode-projects-memory
```

## Data

Everything stays under `~/.config/opencode/`:

```
memory/MEMORY.md                     hand-written global profile (never rewritten)
memory/facts/*.json                  global facts, one per file, with versions
memory/projects/<id>/facts/*.json    project facts
memory/docs/<hash>/rag-index.json    document index
state/shared-sessions.json           shared chat registry
```

Memory accepts **only facts the user explicitly stated** (`stated: true`), refuses sensitive categories and deletes only on an explicit request (`requested: true`).

## Differences from the fork

- It does not add top-level CLI subcommands such as `opencode docs ...`: the same operations are tools, slash commands and RPC methods.
- A shared transcript is shown in a read-only dialog, not as a locked native TUI session route.
- The plugin API is versioned: upgrading OpenCode may require a package update.

## Layout

- `server.js` — context hook, tools, commands, RPC and document index.
- `memory.js` — stated-only memory service (ported from `packages/core/src/memory.ts`).
- `rag.ts` — hybrid retrieval (ported from `packages/core/src/rag.ts`).
- `shared-session.js` — shared session registry.
- `definition.js` — shared `opencode.memory` RPC contract.
- `tui.js` — TUI slash commands and dialogs.
- `gui/` — Psychoscript plugin for OpenCode Desktop.

## Roadmap

More ideas from the author are planned for this package. New features will be documented here as they are added.
