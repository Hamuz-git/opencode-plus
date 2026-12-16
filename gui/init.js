// Projects & memory: project metadata, stated memory facts, hybrid document retrieval and shared
// chats. All data comes from the server (project routes plus the `opencode.memory` plugin RPC), so
// the plugin never reads the user's config directory directly.

const plugin = require("@opencode/plugin");
const views = require("./views");

const RPC = "opencode.memory";

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const Composer = ctx.GetService("Composer");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const Toast = ctx.GetService("Toast");

    const changed = ctx.CreateSignal();
    const memoryQuery = ctx.CreateEditor("");
    const docsQuery = ctx.CreateEditor("");
    const sharedQuery = ctx.CreateEditor("");

    const state = {
        projects: { status: "idle", projects: [], current: null, facts: null, shared: [], error: null },
        memory: { status: "idle", facts: [], project: null, globalFacts: 0, projectFacts: 0, filter: "all", error: null },
        docs: {
            status: "idle",
            info: null,
            mode: "hybrid",
            result: null,
            indexing: false,
            rebuilding: false,
            searching: false,
            lastIndex: null,
            error: null,
        },
        shared: { status: "idle", sessions: [], projectFilter: null, error: null },
        transcript: {
            status: "idle",
            messages: [],
            title: "",
            projectName: "",
            sessionID: null,
            directory: null,
            error: null,
            notice: "",
        },
    };

    function T(key, args) {
        return I18n.T(key, args);
    }

    function bump() {
        changed.Fire();
    }

    function errorText(res) {
        const json = res && res.json;
        if (json && typeof json === "object") {
            if (typeof json.message === "string" && json.message.length > 0) return json.message;
            if (json.error && typeof json.error.message === "string") return json.error.message;
            if (json.data && typeof json.data.message === "string") return json.data.message;
        }
        if (res && typeof res.error === "string" && res.error.length > 0) return res.error;
        if (res && typeof res.text === "string" && res.text.length > 0) return res.text.slice(0, 400);
        return res && res.status ? `HTTP ${res.status}` : T("common.error");
    }

    function errorMessage(error) {
        return error instanceof Error ? error.message : String(error);
    }

    function optionsFor(server, directory) {
        const routed = Sessions.Routed();
        const targetServer = server ?? (routed ? routed.serverId : undefined);
        const targetDirectory = directory ?? (routed && routed.directory ? routed.directory : Composer.Directory());
        const options = {};
        if (targetServer) options.server = targetServer;
        if (targetDirectory) options.directory = targetDirectory;
        return options;
    }

    async function rpc(method, input, options) {
        const res = await Server.RpcAsync(RPC, method, input, options ?? optionsFor());
        if (!res.ok) throw new Error(errorText(res));
        const json = res.json;
        if (json && typeof json === "object" && Object.prototype.hasOwnProperty.call(json, "output")) {
            return json.output;
        }
        return json;
    }

    async function safeRpc(method, input, options) {
        try {
            return { ok: true, value: await rpc(method, input, options) };
        } catch (error) {
            return { ok: false, error: errorMessage(error) };
        }
    }

    // Projects -----------------------------------------------------------------------------------

    async function refreshProjects() {
        state.projects = { ...state.projects, status: "loading", error: null };
        bump();
        try {
            const options = optionsFor();
            const res = await Server.RequestAsync("GET", "/api/project", undefined, options);
            if (!res.ok) throw new Error(errorText(res));
            const projects = Array.isArray(res.json) ? res.json : [];
            const [memory, shared] = await Promise.all([
                safeRpc("list", {}, options),
                safeRpc("sharedSessions", {}, options),
            ]);
            const current = memory.ok && memory.value && memory.value.project ? memory.value.project : null;
            const facts = memory.ok && memory.value && Array.isArray(memory.value.facts)
                ? memory.value.facts.filter((fact) => fact.scope === "project").length
                : null;
            const sessions = shared.ok && shared.value && Array.isArray(shared.value.sessions) ? shared.value.sessions : [];
            state.projects = {
                status: "ready",
                projects,
                current,
                facts,
                shared: sessions,
                error: null,
            };
        } catch (error) {
            state.projects = { ...state.projects, status: "error", error: errorMessage(error) };
        }
        bump();
    }

    // Memory -------------------------------------------------------------------------------------

    async function refreshMemory() {
        state.memory = { ...state.memory, status: "loading", error: null };
        bump();
        try {
            const out = await rpc("list", {}, optionsFor());
            const facts = Array.isArray(out.facts) ? out.facts : [];
            state.memory = {
                status: "ready",
                facts,
                project: out.project ?? null,
                globalFacts: facts.filter((fact) => fact.scope === "global").length,
                projectFacts: facts.filter((fact) => fact.scope === "project").length,
                filter: state.memory.filter,
                error: null,
            };
        } catch (error) {
            state.memory = { ...state.memory, status: "error", error: errorMessage(error) };
        }
        bump();
    }

    function setMemoryFilter(filter) {
        state.memory.filter = filter;
        bump();
    }

    async function deleteFact(fact) {
        const confirmed = await Dialog.ConfirmAsync({
            title: T("memory.delete.title"),
            body: T("memory.delete.body", { fact: fact.fact }),
            confirmLabel: T("memory.delete.confirm"),
            cancelLabel: T("common.cancel"),
            destructive: true,
        });
        if (!confirmed) return;
        try {
            await rpc("delete", { scope: fact.scope, id: fact.id, requested: true }, optionsFor());
            Toast.Success(T("memory.delete.toastTitle"), fact.fact);
            await refreshMemory();
        } catch (error) {
            Toast.Error(T("memory.delete.failed"), errorMessage(error));
        }
    }

    // Documents ----------------------------------------------------------------------------------

    async function loadDocsStatus(showLoading) {
        if (showLoading) {
            state.docs.status = "loading";
            state.docs.error = null;
            bump();
        }
        try {
            const info = await rpc("docsStatus", {}, optionsFor());
            state.docs = { ...state.docs, status: "ready", info, error: null };
        } catch (error) {
            state.docs = { ...state.docs, status: "error", error: errorMessage(error) };
        }
        bump();
    }

    function refreshDocs() {
        return loadDocsStatus(true);
    }

    function setDocsMode(mode) {
        state.docs.mode = mode;
        bump();
    }

    async function runDocSearch() {
        const query = docsQuery.Text().trim();
        if (query.length === 0) {
            Toast.Info(T("docs.queryRequired"));
            return;
        }
        state.docs.searching = true;
        state.docs.error = null;
        bump();
        try {
            const result = await rpc("searchDocs", {
                query,
                semantic: state.docs.mode === "hybrid",
                downloadModel: false,
                limit: 30,
            }, optionsFor());
            state.docs.result = result;
        } catch (error) {
            state.docs.error = errorMessage(error);
            Toast.Error(T("docs.searchFailed"), errorMessage(error));
        } finally {
            state.docs.searching = false;
            bump();
        }
    }

    async function indexDocs(force) {
        if (state.docs.indexing) return;
        state.docs.indexing = true;
        state.docs.rebuilding = force === true;
        state.docs.error = null;
        bump();
        try {
            const result = await rpc("indexDocs", {
                semantic: state.docs.mode === "hybrid",
                force: force === true,
            }, optionsFor());
            state.docs.lastIndex = result;
            await loadDocsStatus(false);
            Toast.Success(T("docs.indexToastTitle"), T("docs.indexToastBody", {
                files: result.files,
                chunks: result.chunks,
                provider: result.provider,
            }));
            if (result.warning) Toast.Info(T("docs.indexWarning"), result.warning);
        } catch (error) {
            state.docs.error = errorMessage(error);
            Toast.Error(T("docs.indexFailed"), errorMessage(error));
        } finally {
            state.docs.indexing = false;
            state.docs.rebuilding = false;
            bump();
        }
    }

    // Shared chats -------------------------------------------------------------------------------

    async function refreshShared() {
        state.shared = { ...state.shared, status: "loading", error: null };
        bump();
        try {
            const out = await rpc("sharedSessions", {}, optionsFor());
            const sessions = Array.isArray(out.sessions) ? out.sessions.slice() : [];
            sessions.sort((a, b) => b.sharedAt - a.sharedAt);
            state.shared = { ...state.shared, status: "ready", sessions, error: null };
        } catch (error) {
            state.shared = { ...state.shared, status: "error", error: errorMessage(error) };
        }
        bump();
    }

    function openSharedFor(project) {
        state.shared.projectFilter = project ?? null;
        Dialog.Open("shared");
        refreshShared();
    }

    function clearSharedFilter() {
        state.shared.projectFilter = null;
        bump();
    }

    async function shareCurrent() {
        const session = Sessions.Routed();
        if (!session) {
            Toast.Error(T("shared.noSession"));
            return;
        }
        try {
            await rpc("shareSession", { sessionID: session.id, title: session.title }, optionsFor(session.serverId, session.directory));
            Toast.Success(T("shared.shareToastTitle"), session.title);
            if (state.shared.status === "ready") await refreshShared();
            bump();
        } catch (error) {
            Toast.Error(T("shared.shareFailed"), errorMessage(error));
        }
    }

    async function unshareSession(sessionID, label) {
        const confirmed = await Dialog.ConfirmAsync({
            title: T("shared.unshareTitle"),
            body: T("shared.unshareBody", { title: label }),
            confirmLabel: T("shared.unshare"),
            cancelLabel: T("common.cancel"),
            destructive: true,
        });
        if (!confirmed) return false;
        try {
            const out = await rpc("unshareSession", { sessionID }, optionsFor());
            if (out && out.removed) {
                Toast.Success(T("shared.unshareToastTitle"), label);
            } else {
                Toast.Info(T("shared.notShared"), label);
            }
            if (state.shared.status === "ready") await refreshShared();
            bump();
            return true;
        } catch (error) {
            Toast.Error(T("shared.unshareFailed"), errorMessage(error));
            return false;
        }
    }

    function unshareShared(item) {
        return unshareSession(item.sessionID, item.title);
    }

    async function unshareCurrent() {
        const session = Sessions.Routed();
        if (!session) {
            Toast.Error(T("shared.noSession"));
            return;
        }
        await unshareSession(session.id, session.title);
    }

    // Transcript ---------------------------------------------------------------------------------

    function openTranscript(item) {
        state.transcript = {
            status: "loading",
            messages: [],
            title: item.title,
            projectName: item.projectName,
            sessionID: item.sessionID,
            directory: item.directory,
            error: null,
            notice: "",
        };
        Dialog.Open("transcript");
        refreshTranscript();
    }

    async function refreshTranscript() {
        const current = state.transcript;
        if (!current.sessionID) return;
        current.status = "loading";
        current.error = null;
        bump();
        try {
            const path = `/api/session/${Server.EncodeUri(current.sessionID)}/message?order=desc&limit=200`;
            const res = await Server.RequestAsync("GET", path, undefined, { directory: current.directory });
            if (!res.ok) throw new Error(errorText(res));
            const data = res.json && Array.isArray(res.json.data) ? res.json.data.slice() : [];
            data.reverse();
            state.transcript = {
                ...current,
                status: "ready",
                messages: data,
                notice: data.length >= 200 ? T("transcript.latest") : "",
                error: null,
            };
        } catch (error) {
            state.transcript = { ...current, status: "error", error: errorMessage(error) };
        }
        bump();
    }

    function backToShared() {
        Dialog.Open("shared");
        if (state.shared.status !== "ready") refreshShared();
    }

    // Dialog helpers -----------------------------------------------------------------------------

    function openMemory() {
        Dialog.Open("memory");
        refreshMemory();
    }

    function openDocs() {
        Dialog.Open("docs");
        loadDocsStatus(state.docs.status !== "ready");
    }

    function openShared() {
        state.shared.projectFilter = null;
        Dialog.Open("shared");
        refreshShared();
    }

    function openProjects() {
        Dialog.Open("projects");
        refreshProjects();
    }

    function closeDialog() {
        Dialog.Close();
    }

    function copyPath(target) {
        System.CopyText(target);
        Toast.Success(T("common.copied"), target);
    }

    function reveal(target) {
        System.Reveal(target);
    }

    const env = {
        I18n,
        state,
        memoryQuery,
        docsQuery,
        sharedQuery,
        refreshProjects,
        refreshMemory,
        refreshDocs,
        refreshShared,
        runDocSearch,
        indexDocs,
        setMemoryFilter,
        setDocsMode,
        clearSharedFilter,
        shareCurrent,
        unshareShared,
        deleteFact,
        openTranscript,
        refreshTranscript,
        backToShared,
        openMemory,
        openDocs,
        openShared,
        openSharedFor,
        copyPath,
        reveal,
        closeDialog,
    };

    memoryQuery.Changed.Connect(() => bump());
    sharedQuery.Changed.Connect(() => bump());

    // Command, dialog and field labels are read once when a contribution registers. Keep the handles so a
    // language change can refresh every label instead of leaving the setup's language behind.
    const contributions = [];
    const contribute = (contribution) => {
        contributions.push(contribution);
        return contribution;
    };

    contribute(ctx.AddCommand({
        id: "projects",
        title: T("command.projects"),
        description: T("command.projects.description"),
        group: T("command.group"),
        order: 610,
        slash: { name: "projects" },
        run: () => openProjects(),
    }));

    contribute(ctx.AddCommand({
        id: "memory",
        title: T("command.memory"),
        description: T("command.memory.description"),
        group: T("command.group"),
        order: 611,
        slash: { name: "memory" },
        run: () => openMemory(),
    }));

    contribute(ctx.AddCommand({
        id: "docs",
        title: T("command.docs"),
        description: T("command.docs.description"),
        group: T("command.group"),
        order: 612,
        slash: { name: "docs" },
        run: () => openDocs(),
    }));

    contribute(ctx.AddCommand({
        id: "shared",
        title: T("command.shared"),
        description: T("command.shared.description"),
        group: T("command.group"),
        order: 613,
        slash: { name: "shared" },
        run: () => openShared(),
    }));

    contribute(ctx.AddCommand({
        id: "share",
        title: T("command.share"),
        description: T("command.share.description"),
        group: T("command.group"),
        order: 614,
        slash: { name: "share" },
        requiresSession: true,
        enabled: () => Sessions.Routed() != null,
        run: () => shareCurrent(),
    }));

    contribute(ctx.AddCommand({
        id: "unshare",
        title: T("command.unshare"),
        description: T("command.unshare.description"),
        group: T("command.group"),
        order: 615,
        slash: { name: "unshare" },
        requiresSession: true,
        enabled: () => Sessions.Routed() != null,
        run: () => unshareCurrent(),
    }));

    contribute(ctx.AddDialog({
        id: "projects",
        title: T("projects.title"),
        size: "large",
        layer: "standard",
        radius: 12,
        render: (view) => view.Memo("projects-view", changed.Version(), () => views.projects(env, view)),
    }));

    contribute(ctx.AddDialog({
        id: "memory",
        title: T("memory.title"),
        size: "large",
        layer: "standard",
        radius: 12,
        render: (view) => view.Memo("memory-view", changed.Version(), () => views.memory(env, view)),
    }));

    contribute(ctx.AddDialog({
        id: "docs",
        title: T("docs.title"),
        size: "large",
        layer: "standard",
        radius: 12,
        render: (view) => view.Memo("docs-view", changed.Version(), () => views.docs(env, view)),
    }));

    contribute(ctx.AddDialog({
        id: "shared",
        title: T("shared.title"),
        size: "large",
        layer: "standard",
        radius: 12,
        render: (view) => view.Memo("shared-view", changed.Version(), () => views.shared(env, view)),
    }));

    contribute(ctx.AddDialog({
        id: "transcript",
        title: T("transcript.title"),
        size: "x-large",
        layer: "standard",
        radius: 12,
        render: (view) => view.Memo("transcript-view", changed.Version(), () => views.transcript(env, view)),
    }));

    I18n.Changed.Connect(() => {
        for (const contribution of contributions) contribution.Refresh();
        bump();
    });
});
