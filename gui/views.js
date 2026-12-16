// Renderers for the Projects & memory plugin. Every view is synchronous and reads the state the
// setup keeps in memory; async work happens in `init.js` and fires the plugin signal when it lands.

const ui = require("@opencode/ui");

const TITLE = Object.freeze({ size: 14, weight: "medium", lineHeight: 18, color: "text-strong" });
const BODY = Object.freeze({ size: 13, weight: "regular", lineHeight: 19, color: "text-base" });
const MUTED = Object.freeze({ size: 12, weight: "regular", lineHeight: 16, color: "text-weak" });
const SMALL = Object.freeze({ size: 11, weight: "regular", lineHeight: 14, color: "text-faint" });
const MONO = Object.freeze({ size: 11, weight: "regular", lineHeight: 15, color: "text-weak", mono: true });
const CARD = Object.freeze({
    w: "full",
    pad: 12,
    gap: 8,
    radius: 8,
    fill: "surface-1",
    border: "border-weak",
    borderWidth: 0.5,
});
const NOTICE = Object.freeze({
    w: "full",
    pad: 12,
    gap: 6,
    radius: 8,
    fill: "surface-1",
    border: "border-weak",
    borderWidth: 0.5,
});

const view_ = {};

function T(env, key, args) {
    return env.I18n.T(key, args);
}

function clip(text, max) {
    const value = typeof text === "string" ? text : String(text ?? "");
    if (value.length <= max) return value;
    return `${value.slice(0, max)}\n\n\u2026`;
}

function basename(target) {
    const parts = String(target || "").split(/[\\/]/u);
    const last = parts[parts.length - 1];
    return last && last.length > 0 ? last : String(target || "");
}

function chip(text, tone) {
    const fill = tone === "accent"
        ? "accent-subtle"
        : tone === "success"
            ? "status-success-bg"
            : tone === "warning"
                ? "status-warning-bg"
                : tone === "danger"
                    ? "status-danger-bg"
                    : "surface-2";
    const color = tone === "accent"
        ? "text-interactive"
        : tone === "success"
            ? "status-success"
            : tone === "warning"
                ? "status-warning"
                : tone === "danger"
                    ? "status-danger-strong"
                    : "text-weak";
    return ui.row({ h: 18, px: 6, radius: 3, align: "center", shrink: false, fill }, [
        ui.text(text, { ...SMALL, color, weight: "medium" }),
    ]);
}

function loading(env, label) {
    return ui.row({ w: "full", py: 32, gap: 10, center: true }, [
        ui.loader({ size: 16 }),
        ui.text(label ?? T(env, "common.loading"), { ...MUTED }),
    ]);
}

function notice(env, text, tone, action) {
    const fill = tone === "danger" ? "status-danger-bg" : tone === "warning" ? "status-warning-bg" : "surface-1";
    const color = tone === "danger" ? "status-danger-strong" : tone === "warning" ? "status-warning" : "text-weak";
    const children = [
        ui.text(text, { ...MUTED, color, wrap: true, w: "full" }),
    ];
    if (action) children.push(action);
    return ui.frame({ ...NOTICE, fill }, children);
}

function errorState(env, message, retry) {
    return ui.col({ w: "full", py: 28, gap: 12, center: true }, [
        ui.icon("warning", { size: 20, color: "status-warning" }),
        ui.text(message || T(env, "common.error"), { ...BODY, color: "text-weak", wrap: true, textAlign: "center", maxW: 520 }),
        retry
            ? ui.button({ text: T(env, "common.retry"), size: "small", variant: "neutral", onPress: retry })
            : null,
    ]);
}

function empty(env, key) {
    return ui.col({ w: "full", py: 32, gap: 8, center: true }, [
        ui.icon("folder", { size: 20, color: "icon-weaker" }),
        ui.text(T(env, key), { ...MUTED, wrap: true, textAlign: "center", maxW: 440 }),
    ]);
}

function sectionTitle(env, key, hintKey) {
    return ui.col({ w: "full", gap: 2, pt: 4 }, [
        ui.text(T(env, key), { ...TITLE }),
        hintKey ? ui.text(T(env, hintKey), { ...SMALL, wrap: true }) : null,
    ]);
}

function shell(env, view, key, title, description, body, footer) {
    return ui.col({ key, w: "full", h: "full" }, [
        ui.dialogHeader({
            key: `${key}-header`,
            title,
            description,
            wrapTitle: false,
            closeLabel: T(env, "common.close"),
        }),
        ui.col(
            { key: `${key}-body`, w: "full", grow: 1, minH: 0, scrollY: true, px: 16, pt: 4, pb: 16, gap: 12 },
            body,
        ),
        footer && footer.length > 0
            ? ui.row(
                { key: `${key}-footer`, w: "full", px: 16, py: 10, gap: 8, justify: "end", align: "center" },
                footer,
            )
            : null,
    ]);
}

// Projects ---------------------------------------------------------------------------------------

function projectCard(env, project, current, facts, shared) {
    const name = project.name && project.name.length > 0 ? project.name : basename(project.canonical);
    const children = [
        ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.icon("folder", { size: 16, color: "icon-weak" }),
            ui.text(name, { ...TITLE, truncate: true, grow: 1 }),
            current ? chip(T(env, "common.current"), "accent") : null,
        ]),
        ui.text(project.canonical, { ...MONO, truncate: true }),
        ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
            chip(project.id, "neutral"),
            facts != null ? chip(T(env, "projects.facts", { count: facts }), "neutral") : null,
            shared != null ? chip(T(env, "projects.sharedCount", { count: shared }), shared > 0 ? "success" : "neutral") : null,
        ]),
        ui.row({ w: "full", gap: 8, align: "center", justify: "end", pt: 2 }, [
            ui.button({
                text: T(env, "projects.memory"),
                size: "small",
                variant: "neutral",
                onPress: () => env.openMemory(),
            }),
            ui.button({
                text: T(env, "projects.docs"),
                size: "small",
                variant: "neutral",
                onPress: () => env.openDocs(),
            }),
            ui.button({
                text: T(env, "projects.sharedChats"),
                size: "small",
                variant: "neutral",
                onPress: () => env.openSharedFor(current ? { id: project.id, name } : null),
            }),
        ]),
    ];
    return ui.frame({ ...CARD, key: `project-${project.id}` }, children);
}

function projectRow(env, project, current, shared) {
    const name = project.name && project.name.length > 0 ? project.name : basename(project.canonical);
    return ui.frame({ ...CARD, key: `project-row-${project.id}` }, [
        ui.row({ w: "full", gap: 10, align: "center" }, [
            ui.col({ grow: 1, minW: 0, gap: 3 }, [
                ui.row({ w: "full", gap: 8, align: "center" }, [
                    ui.text(name, { ...TITLE, truncate: true, grow: 1 }),
                    current ? chip(T(env, "common.current"), "accent") : null,
                    shared > 0 ? chip(T(env, "projects.sharedCount", { count: shared }), "success") : null,
                ]),
                ui.text(project.canonical, { ...MONO, truncate: true }),
            ]),
            ui.button({
                text: T(env, "common.copy"),
                size: "small",
                variant: "ghost",
                onPress: () => env.copyPath(project.canonical),
            }),
            ui.button({
                text: T(env, "common.reveal"),
                size: "small",
                variant: "ghost",
                onPress: () => env.reveal(project.canonical),
            }),
            ui.button({
                text: T(env, "projects.chats"),
                size: "small",
                variant: "neutral",
                onPress: () => env.openSharedFor({ id: project.id, name }),
            }),
        ]),
    ]);
}

view_.projects = function projects(env, view) {
    const s = env.state.projects;
    const body = [];
    if (s.status === "loading") {
        body.push(loading(env, T(env, "projects.loading")));
    } else if (s.status === "error") {
        body.push(errorState(env, s.error, view.Handler(() => env.refreshProjects())));
    } else {
        if (s.current) {
            const currentFacts = s.facts != null ? s.facts : null;
            const currentShared = s.shared.filter((item) => item.projectID === s.current.id).length;
            body.push(sectionTitle(env, "projects.current", "projects.currentHint"));
            body.push(projectCard(env, {
                id: s.current.id,
                name: s.current.name,
                canonical: s.current.canonical,
            }, true, currentFacts, currentShared));
            if (s.current.description) {
                body.push(ui.text(s.current.description, { ...MUTED, wrap: true }));
            }
        }
        body.push(sectionTitle(env, "projects.known", "projects.knownHint"));
        if (s.projects.length === 0) {
            body.push(empty(env, "projects.empty"));
        } else {
            const currentID = s.current ? s.current.id : null;
            for (const project of s.projects) {
                const shared = s.shared.filter((item) => item.projectID === project.id).length;
                body.push(projectRow(env, project, project.id === currentID, shared));
            }
        }
    }
    return shell(
        env,
        view,
        "projects-dialog",
        T(env, "projects.title"),
        T(env, "projects.description"),
        body,
        [
            ui.button({
                text: T(env, "common.refresh"),
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => env.refreshProjects()),
            }),
            ui.button({
                text: T(env, "common.close"),
                size: "small",
                variant: "primary",
                onPress: () => env.closeDialog(),
            }),
        ],
    );
};

// Memory -----------------------------------------------------------------------------------------

view_.memory = function memory(env, view) {
    const s = env.state.memory;
    const query = env.memoryQuery.Text().trim().toLowerCase();
    const body = [];
    if (s.status === "loading") {
        body.push(loading(env, T(env, "memory.loading")));
    } else if (s.status === "error") {
        body.push(errorState(env, s.error, view.Handler(() => env.refreshMemory())));
    } else {
        if (s.project) {
            body.push(sectionTitle(env, "memory.project", "memory.projectHint"));
            body.push(ui.frame(CARD, [
                ui.row({ w: "full", gap: 8, align: "center" }, [
                    ui.icon("folder", { size: 16, color: "icon-weak" }),
                    ui.text(s.project.name, { ...TITLE, truncate: true, grow: 1 }),
                    chip(T(env, "memory.facts", { count: s.projectFacts }), "neutral"),
                    chip(T(env, "memory.globalFacts", { count: s.globalFacts }), "neutral"),
                ]),
                ui.text(s.project.canonical, { ...MONO, truncate: true }),
                s.project.description
                    ? ui.text(s.project.description, { ...MUTED, wrap: true })
                    : null,
            ]));
        }
        body.push(ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
            ui.button({
                text: T(env, "memory.filter.all"),
                size: "small",
                variant: s.filter === "all" ? "contrast" : "ghost",
                onPress: () => env.setMemoryFilter("all"),
            }),
            ui.button({
                text: T(env, "memory.filter.global"),
                size: "small",
                variant: s.filter === "global" ? "contrast" : "ghost",
                onPress: () => env.setMemoryFilter("global"),
            }),
            ui.button({
                text: T(env, "memory.filter.project"),
                size: "small",
                variant: s.filter === "project" ? "contrast" : "ghost",
                onPress: () => env.setMemoryFilter("project"),
            }),
            ui.field({
                editor: env.memoryQuery,
                placeholder: T(env, "memory.search"),
                size: "small",
                clearable: true,
                grow: 1,
                minW: 180,
            }),
        ]));

        const filtered = s.facts.filter((fact) => {
            if (s.filter !== "all" && fact.scope !== s.filter) return false;
            if (query.length === 0) return true;
            return `${fact.fact} ${fact.category} ${fact.id}`.toLowerCase().includes(query);
        });

        if (filtered.length === 0) {
            body.push(empty(env, query.length > 0 || s.filter !== "all" ? "memory.emptyFiltered" : "memory.empty"));
        } else {
            for (const fact of filtered) {
                body.push(ui.frame({ ...CARD, key: `fact-${fact.id}` }, [
                    ui.text(fact.fact, { ...BODY, wrap: true, selectable: true, w: "full" }),
                    ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                        chip(fact.scope === "global" ? T(env, "memory.scope.global") : T(env, "memory.scope.project"),
                            fact.scope === "global" ? "accent" : "neutral"),
                        chip(fact.category, "neutral"),
                        chip(T(env, "memory.version", { version: fact.version }), "neutral"),
                        ui.text(env.I18n.Date(fact.updated, "dateTime"), { ...SMALL }),
                        ui.spacer({ grow: 1 }),
                        ui.iconButton({
                            icon: "outline-trash",
                            size: "small",
                            variant: "ghost",
                            label: T(env, "memory.delete.action"),
                            onPress: view.Handler(() => env.deleteFact(fact)),
                        }),
                    ]),
                ]));
            }
        }
    }
    return shell(
        env,
        view,
        "memory-dialog",
        T(env, "memory.title"),
        T(env, "memory.description"),
        body,
        [
            ui.button({
                text: T(env, "common.refresh"),
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => env.refreshMemory()),
            }),
            ui.button({
                text: T(env, "common.close"),
                size: "small",
                variant: "primary",
                onPress: () => env.closeDialog(),
            }),
        ],
    );
};

// Documents --------------------------------------------------------------------------------------

function docStatusCard(env, s) {
    if (!s.info) return null;
    const info = s.info;
    return ui.frame(CARD, [
        ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.icon("file-document", { size: 16, color: "icon-weak" }),
            ui.text(T(env, "docs.status.title"), { ...TITLE, grow: 1 }),
            info.indexed
                ? chip(T(env, "docs.status.indexed"), "success")
                : chip(T(env, "docs.status.missing"), "warning"),
        ]),
        ui.text(info.directory, { ...MONO, truncate: true }),
        info.indexed
            ? ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                chip(T(env, "docs.files", { count: info.files }), "neutral"),
                chip(T(env, "docs.chunks", { count: info.chunks }), "neutral"),
                info.semantic
                    ? chip(T(env, "docs.status.semantic"), "accent")
                    : chip(T(env, "docs.status.lexical"), "neutral"),
                info.provider ? chip(`${info.provider}/${info.model ?? ""}`, "neutral") : null,
            ])
            : ui.text(T(env, "docs.status.hint"), { ...MUTED, wrap: true }),
        s.lastIndex
            ? ui.text(T(env, "docs.lastIndex", {
                files: s.lastIndex.files,
                chunks: s.lastIndex.chunks,
                provider: s.lastIndex.provider,
                model: s.lastIndex.model,
            }), { ...SMALL, wrap: true, color: "text-weak" })
            : null,
    ]);
}

view_.docs = function docs(env, view) {
    const s = env.state.docs;
    const body = [];
    if (s.status === "loading") {
        body.push(loading(env, T(env, "docs.loading")));
    } else if (s.status === "error") {
        body.push(errorState(env, s.error, view.Handler(() => env.refreshDocs())));
    } else {
        const status = docStatusCard(env, s);
        if (status) body.push(status);
        body.push(ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
            ui.button({
                text: T(env, "docs.mode.hybrid"),
                size: "small",
                variant: s.mode === "hybrid" ? "contrast" : "ghost",
                onPress: () => env.setDocsMode("hybrid"),
            }),
            ui.button({
                text: T(env, "docs.mode.fulltext"),
                size: "small",
                variant: s.mode === "fulltext" ? "contrast" : "ghost",
                onPress: () => env.setDocsMode("fulltext"),
            }),
            ui.spacer({ grow: 1 }),
            ui.button({
                text: T(env, "docs.index"),
                size: "small",
                variant: "neutral",
                loading: s.indexing && !s.rebuilding,
                disabled: s.indexing,
                onPress: view.Handler(() => env.indexDocs(false)),
            }),
            ui.button({
                text: T(env, "docs.rebuild"),
                size: "small",
                variant: "ghost",
                loading: s.indexing && s.rebuilding,
                disabled: s.indexing,
                onPress: view.Handler(() => env.indexDocs(true)),
            }),
        ]));
        if (s.indexing && s.mode === "hybrid") {
            body.push(notice(env, T(env, "docs.indexingHint"), "info"));
        }
        body.push(ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.field({
                editor: env.docsQuery,
                placeholder: T(env, "docs.search"),
                size: "small",
                clearable: true,
                grow: 1,
                onSubmit: view.Handler(() => env.runDocSearch()),
            }),
            ui.button({
                text: T(env, "common.search"),
                size: "small",
                variant: "primary",
                icon: "magnifying-glass",
                loading: s.searching,
                disabled: s.searching,
                onPress: view.Handler(() => env.runDocSearch()),
            }),
        ]));
        if (s.error) body.push(notice(env, s.error, "danger"));
        if (s.result) {
            body.push(ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                ui.text(T(env, "docs.results", { count: s.result.count }), { ...TITLE, grow: 1 }),
                s.result.mode ? chip(s.result.mode, s.result.mode === "hybrid" ? "success" : "neutral") : null,
            ]));
            if (s.result.warning) body.push(notice(env, s.result.warning, "warning"));
            if (s.result.matches.length === 0) {
                body.push(empty(env, "docs.noResults"));
            } else {
                for (const match of s.result.matches) {
                    body.push(ui.frame({ ...CARD, key: `doc-${match.path}-${match.line}-${match.chunk ? match.chunk.length : 0}` }, [
                        ui.row({ w: "full", gap: 8, align: "center" }, [
                            ui.text(`${match.path}:${match.line}`, { ...MONO, grow: 1, truncate: true }),
                            match.source ? chip(match.source, match.source === "fulltext" ? "neutral" : "accent") : null,
                        ]),
                        ui.text(clip(match.text, 900), { ...BODY, color: "text-weak", wrap: true, selectable: true }),
                    ]));
                }
            }
        }
    }
    return shell(
        env,
        view,
        "docs-dialog",
        T(env, "docs.title"),
        T(env, "docs.description"),
        body,
        [
            ui.button({
                text: T(env, "common.refresh"),
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => env.refreshDocs()),
            }),
            ui.button({
                text: T(env, "common.close"),
                size: "small",
                variant: "primary",
                onPress: () => env.closeDialog(),
            }),
        ],
    );
};

// Shared chats -----------------------------------------------------------------------------------

view_.shared = function shared(env, view) {
    const s = env.state.shared;
    const query = env.sharedQuery.Text().trim().toLowerCase();
    const body = [];
    if (s.status === "loading") {
        body.push(loading(env, T(env, "shared.loading")));
    } else if (s.status === "error") {
        body.push(errorState(env, s.error, view.Handler(() => env.refreshShared())));
    } else {
        body.push(ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
            ui.field({
                editor: env.sharedQuery,
                placeholder: T(env, "shared.search"),
                size: "small",
                clearable: true,
                grow: 1,
                minW: 180,
            }),
            s.projectFilter
                ? chip(T(env, "shared.projectFilter", { project: s.projectFilter.name }), "accent")
                : chip(T(env, "shared.allProjects"), "neutral"),
            s.projectFilter
                ? ui.button({
                    text: T(env, "shared.clearFilter"),
                    size: "small",
                    variant: "ghost",
                    onPress: () => env.clearSharedFilter(),
                })
                : null,
            ui.button({
                text: T(env, "shared.shareCurrent"),
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => env.shareCurrent()),
            }),
        ]));

        const rows = s.sessions.filter((item) => {
            if (s.projectFilter && item.projectID !== s.projectFilter.id) return false;
            if (query.length === 0) return true;
            return `${item.title} ${item.projectName}`.toLowerCase().includes(query);
        });

        if (rows.length === 0) {
            body.push(empty(env, s.sessions.length === 0 ? "shared.empty" : "shared.emptyFiltered"));
        } else {
            for (const item of rows) {
                body.push(ui.frame({ ...CARD, key: `shared-${item.sessionID}` }, [
                    ui.row({ w: "full", gap: 8, align: "center" }, [
                        ui.icon("comment", { size: 16, color: "icon-weak" }),
                        ui.text(item.title, { ...TITLE, grow: 1, truncate: true }),
                    ]),
                    ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                        chip(item.projectName, "accent"),
                        chip(env.I18n.Date(item.sharedAt, "dateTime"), "neutral"),
                    ]),
                    ui.text(item.directory, { ...MONO, truncate: true }),
                    ui.row({ w: "full", gap: 8, align: "center", justify: "end" }, [
                        ui.button({
                            text: T(env, "shared.unshare"),
                            size: "small",
                            variant: "ghost",
                            onPress: view.Handler(() => env.unshareShared(item)),
                        }),
                        ui.button({
                            text: T(env, "shared.open"),
                            size: "small",
                            variant: "primary",
                            onPress: view.Handler(() => env.openTranscript(item)),
                        }),
                    ]),
                ]));
            }
        }
    }
    return shell(
        env,
        view,
        "shared-dialog",
        T(env, "shared.title"),
        T(env, "shared.description"),
        body,
        [
            ui.button({
                text: T(env, "common.refresh"),
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => env.refreshShared()),
            }),
            ui.button({
                text: T(env, "common.close"),
                size: "small",
                variant: "primary",
                onPress: () => env.closeDialog(),
            }),
        ],
    );
};

// Transcript -------------------------------------------------------------------------------------

function messageLabel(env, message) {
    if (message.type === "user" || message.type === "synthetic") return T(env, "transcript.role.user");
    if (message.type === "assistant") return T(env, "transcript.role.assistant");
    if (message.type === "shell") return T(env, "transcript.role.shell");
    if (message.type === "compaction") return T(env, "transcript.role.compaction");
    if (message.type === "system") return T(env, "transcript.role.system");
    if (message.type === "skill") return T(env, "transcript.role.skill");
    return T(env, "transcript.role.other");
}

function assistantText(message) {
    if (!Array.isArray(message.content)) return "";
    return message.content
        .filter((part) => part && part.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("\n\n")
        .trim();
}

function messageBody(env, message) {
    if (message.type === "user") {
        return message.text ? [{ kind: "markdown", text: clip(message.text, 12_000) }] : [];
    }
    if (message.type === "synthetic") {
        return message.text ? [{ kind: "text", text: clip(message.text, 4_000) }] : [];
    }
    if (message.type === "assistant") {
        const text = assistantText(message);
        return text ? [{ kind: "markdown", text: clip(text, 12_000) }] : [];
    }
    if (message.type === "shell") {
        const parts = [];
        if (message.command) parts.push({ kind: "code", text: clip(message.command, 4_000) });
        if (message.output && typeof message.output.output === "string" && message.output.output.length > 0) {
            parts.push({ kind: "code", text: clip(message.output.output, 8_000) });
        }
        return parts;
    }
    if (message.type === "compaction") {
        if (message.status === "completed" && message.summary) {
            return [{ kind: "text", text: clip(message.summary, 8_000) }];
        }
        if (message.status === "failed") {
            return [{ kind: "text", text: T(env, "transcript.compactionFailed") }];
        }
        return [{ kind: "text", text: T(env, "transcript.compactionRunning") }];
    }
    if (message.type === "system") {
        const text = message.description || message.text;
        return text ? [{ kind: "text", text: clip(text, 4_000) }] : [];
    }
    if (message.type === "skill") {
        return [{ kind: "text", text: clip(message.text, 4_000) }];
    }
    return [];
}

function messageCard(env, message, index) {
    const parts = messageBody(env, message);
    if (parts.length === 0) return null;
    const isUser = message.type === "user" || message.type === "synthetic";
    const created = message.time && typeof message.time.created === "number" ? message.time.created : null;
    return ui.frame({ ...CARD, key: `message-${message.id ?? index}`, fill: isUser ? "surface-1" : "bg-weak" }, [
        ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.text(messageLabel(env, message), { ...SMALL, color: "text-strong", weight: "medium", grow: 1 }),
            created != null ? ui.text(env.I18n.Date(created, "monthDayTime"), { ...SMALL }) : null,
        ]),
        ...parts.map((part) => part.kind === "markdown"
            ? ui.markdown({ source: part.text, size: 13, selectable: true, w: "full" })
            : ui.text(part.text, {
                mono: part.kind === "code",
                size: part.kind === "code" ? 12 : 13,
                lineHeight: part.kind === "code" ? 17 : 19,
                color: part.kind === "code" ? "text-weak" : "text-base",
                wrap: true,
                selectable: true,
                w: "full",
            })),
    ]);
}

view_.transcript = function transcript(env, view) {
    const s = env.state.transcript;
    const body = [];
    body.push(notice(env, T(env, "transcript.readOnly"), "info"));
    if (s.status === "loading") {
        body.push(loading(env, T(env, "transcript.loading")));
    } else if (s.status === "error") {
        body.push(errorState(env, s.error, view.Handler(() => env.refreshTranscript())));
    } else {
        if (s.notice) body.push(ui.text(s.notice, { ...SMALL, wrap: true }));
        if (s.messages.length === 0) {
            body.push(empty(env, "transcript.empty"));
        } else {
            let index = 0;
            for (const message of s.messages) {
                const card = messageCard(env, message, index);
                if (card) body.push(card);
                index++;
            }
        }
    }
    return shell(
        env,
        view,
        "transcript-dialog",
        s.title || T(env, "transcript.title"),
        s.projectName ? T(env, "transcript.description", { project: s.projectName }) : T(env, "transcript.descriptionPlain"),
        body,
        [
            ui.button({
                text: T(env, "transcript.back"),
                size: "small",
                variant: "neutral",
                onPress: () => env.backToShared(),
            }),
            ui.button({
                text: T(env, "common.refresh"),
                size: "small",
                variant: "neutral",
                onPress: view.Handler(() => env.refreshTranscript()),
            }),
            ui.button({
                text: T(env, "common.close"),
                size: "small",
                variant: "primary",
                onPress: () => env.closeDialog(),
            }),
        ],
    );
};

module.exports = view_;
