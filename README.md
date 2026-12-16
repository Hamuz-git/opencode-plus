# opencode-projects-memory

Repo: https://github.com/Hamuz-git/opencode-projects-memory

Un pacchetto plugin unico per **OpenCode V2** che aggiunge:

- **memoria “stated-only”** globale e per progetto, iniettata nel contesto del modello;
- **tool** `memory.write`, `memory.list`, `memory.read`, `memory.delete`, `docs.search`, `docs.index`;
- **slash command** `/memory`, `/docs`, `/docs-index`, `/projects`, `/shared`, `/share`, `/unshare`;
- **RAG ibrido** sui documenti del progetto (BM25lessico + embedding locale multilingua, con fallback full-text offline);
- **chat condivise** fra progetti con trascrizione in sola lettura;
- **plugin desktop** (Psychoscript) con interfaccia per progetti, memoria, documenti e chat condivise.

Funziona sull'installazione **ufficiale** di OpenCode: nessun fork e nessuna ricompilazione.

## Installazione

```bash
./install.sh
```

Lo script copia:

- server + TUI in `~/.config/opencode/plugins/opencode-projects-memory/`;
- plugin desktop in `~/.local/share/opencode/plugins/projects/`.

Riavvia OpenCode. Il server carica la parte server, la TUI carica `./tui`, il desktop carica la GUI dalla cartella plugin utente. Se usi `OPENCODE_CONFIG_DIR` o `XDG_DATA_HOME`, lo script rispetta quelle variabili.

Verifica rapida:

```bash
opencode plugin list
bun test test/smoke.test.ts
```

Per pubblicare su npm (serve `npm login`, non fatto automaticamente):

```bash
npm publish --access public
# gli utenti: opencode plugin add opencode-projects-memory
```

Se vuoi usare anche gli embedding semantici, installa il modello locale (altrimenti viene usato il fallback full-text, che funziona offline):

```bash
cd ~/.config/opencode/plugins/opencode-projects-memory
npm install @huggingface/transformers@^4.3.2
```

## Dati

Tutto rimane in `~/.config/opencode/`:

```
memory/MEMORY.md                     profilo globale scritto a mano (mai riscritto)
memory/facts/*.json                  fatti globali, uno per file, con versioni
memory/projects/<id>/facts/*.json    fatti del progetto
memory/docs/<hash>/rag-index.json    indice dei documenti
state/shared-sessions.json           registro delle chat condivise
```

La memoria accetta **solo fatti che l'utente ha esplicitamente affermato** (`stated: true`), rifiuta categorie sensibili e cancella solo su richiesta esplicita (`requested: true`).

## Limitazioni rispetto al fork

- Non aggiunge sottocomandi CLI di primo livello (`opencode docs ...`): le stesse operazioni sono tool, slash command e RPC.
- La trascrizione condivisa è una finestra di dialogo in sola lettura, non una route TUI nativa bloccata.
- L'API plugin è versionata: aggiornando OpenCode potrebbe servire un aggiornamento del pacchetto.

## Struttura

- `server.js` — hook di contesto, tool, comandi, RPC, indice documenti.
- `memory.js` — servizio memoria stated-only (porta da `packages/core/src/memory.ts`).
- `rag.ts` — retrieval ibrido (porta da `packages/core/src/rag.ts`).
- `shared-session.js` — registro sessioni condivise.
- `definition.js` — contratto RPC `opencode.memory` condiviso.
- `tui.js` — slash command e dialoghi TUI.
- `gui/` — plugin Psychoscript per OpenCode Desktop.
