// OpenCode V2 TUI plugin: slash commands and dialogs for memory, documents, projects and
// read-only shared chats. Plain JavaScript, no JSX, so it loads from a local plugin directory.

import { definition } from "./definition.js"

const textOf = (message) => {
  if (Array.isArray(message?.parts)) {
    const text = message.parts.filter((part) => part?.type === "text").map((part) => part.text).join("\n")
    if (text) return text
  }
  return typeof message?.text === "string" ? message.text : ""
}

const label = (message) => {
  const role = message?.info?.role ?? message?.role ?? "assistant"
  const text = textOf(message).replaceAll(/\s+/gu, " ").trim()
  return `[${role}] ${text.length > 160 ? `${text.slice(0, 160)}…` : text}`
}

export default {
  id: "opencode.projects-memory.tui",
  setup: (ctx) => {
    const rpc = () => ctx.client.api.rpc(definition)
    const toast = (title, message, variant = "info") => ctx.ui.toast.show({ title, message, variant })

    const currentSession = () => {
      const route = ctx.ui.router.current()
      if (route?.type === "session") return route.sessionID
      return ctx.data.session.list()[0]?.id
    }

    const fail = (title, error) => {
      toast(title, error instanceof Error ? error.message : String(error), "error")
    }

    const memoryCommand = async () => {
      try {
        const result = await rpc().list({})
        const facts = result.facts ?? []
        if (facts.length === 0) {
          await ctx.ui.dialog.alert({ title: "Memory", message: "No memory facts yet. Facts the user explicitly states are saved with the memory.write tool." })
          return
        }
        const options = facts.map((fact) => ({
          title: fact.fact,
          value: fact,
          description: `${fact.scope}/${fact.category} · v${fact.version} · ${fact.id.slice(0, 8)}`,
          category: fact.scope === "global" ? "Global" : "Project",
        }))
        await ctx.ui.dialog.select({
          title: "Memory",
          placeholder: "Search memory facts",
          options,
          actions: [
            {
              bind: "d",
              title: "Delete",
              selection: "required",
              onTrigger: async (fact) => {
                const confirmed = await ctx.ui.dialog.confirm({
                  title: "Delete memory fact?",
                  message: `${fact.fact}\n\nThis removes the fact permanently.`,
                  label: { confirm: "Delete", cancel: "Cancel" },
                })
                if (!confirmed) return
                try {
                  await rpc().delete({ scope: fact.scope, id: fact.id, requested: true })
                  toast("Memory deleted", fact.fact, "success")
                } catch (error) {
                  fail("Delete failed", error)
                }
              },
            },
          ],
        })
      } catch (error) {
        fail("Memory", error)
      }
    }

    const docsCommand = async () => {
      try {
        const query = await ctx.ui.dialog.prompt({
          title: "Search documents",
          description: "Hybrid lexical + semantic retrieval over this project's documents.",
          placeholder: "Question or keywords",
        })
        if (!query) return
        toast("Docs search", "Searching…")
        const result = await rpc().searchDocs({ query, limit: 20 })
        const matches = result.matches ?? []
        if (matches.length === 0) {
          await ctx.ui.dialog.alert({ title: "Docs search", message: "No matches found." })
          return
        }
        const options = matches.map((match) => ({
          title: `${match.path}:${match.line}`,
          value: match,
          description: match.text?.replaceAll(/\s+/gu, " ").slice(0, 120) ?? "",
          category: match.source ?? match.mode ?? "",
        }))
        await ctx.ui.dialog.select({ title: `Docs: ${query}`, placeholder: "Matches", options })
      } catch (error) {
        fail("Docs search", error)
      }
    }

    const docsIndexCommand = async () => {
      try {
        toast("Docs index", "Building…")
        const result = await rpc().indexDocs({})
        toast(
          "Docs index ready",
          `${result.files} files, ${result.chunks} chunks (${result.provider}/${result.model})${result.warning ? ` — ${result.warning}` : ""}`,
          "success",
        )
      } catch (error) {
        fail("Docs index", error)
      }
    }

    const sharedCommand = async () => {
      try {
        const result = await rpc().sharedSessions({})
        const sessions = result.sessions ?? []
        if (sessions.length === 0) {
          await ctx.ui.dialog.alert({ title: "Shared sessions", message: "No shared sessions. Use /share in a session to share it." })
          return
        }
        const options = sessions.map((session) => ({
          title: session.title || session.sessionID,
          value: session,
          description: session.directory || session.sessionID,
          category: session.projectName || session.projectID || "Shared",
          footer: "read-only",
        }))
        const session = await ctx.ui.dialog.select({ title: "Shared sessions", placeholder: "Open a read-only transcript", options })
        if (!session) return
        const page = await ctx.client.message.list({ sessionID: session.sessionID, order: "desc", limit: 200 })
        const messages = Array.isArray(page) ? page : page?.messages ?? []
        const transcript = messages
          .toReversed()
          .map(label)
          .join("\n\n")
          .slice(0, 8_000)
        await ctx.ui.dialog.alert({
          title: `${session.title} — read-only`,
          message: transcript || "(empty transcript)",
        })
      } catch (error) {
        fail("Shared sessions", error)
      }
    }

    const shareCommand = async () => {
      const sessionID = currentSession()
      if (!sessionID) {
        toast("Share", "No active session to share.", "warning")
        return
      }
      try {
        const shared = await rpc().shareSession({ sessionID })
        toast("Session shared", `${shared.title} (${shared.sessionID}) is readable from other projects.`, "success")
      } catch (error) {
        fail("Share", error)
      }
    }

    const unshareCommand = async () => {
      const sessionID = currentSession()
      if (!sessionID) {
        toast("Unshare", "No active session to unshare.", "warning")
        return
      }
      try {
        const result = await rpc().unshareSession({ sessionID })
        toast("Unshare", result.removed ? `${sessionID} is no longer shared.` : `${sessionID} was not shared.`, "success")
      } catch (error) {
        fail("Unshare", error)
      }
    }

    const projectsCommand = async () => {
      try {
        const projects = await ctx.client.project.list()
        const list = Array.isArray(projects) ? projects : []
        if (list.length === 0) {
          await ctx.ui.dialog.alert({ title: "Projects", message: "No projects found." })
          return
        }
        await ctx.ui.dialog.select({
          title: "Projects",
          placeholder: "Choose a project",
          options: list.map((project) => ({
            title: project.name || project.id,
            value: project,
            description: project.canonical || project.directory || "",
            category: project.id,
          })),
        })
      } catch (error) {
        fail("Projects", error)
      }
    }

    ctx.keymap.layer(() => ({
      commands: [
        { id: "projects-memory.memory", title: "Memory", slash: { name: "memory" }, run: memoryCommand },
        { id: "projects-memory.docs", title: "Search documents", slash: { name: "docs", arguments: true }, run: docsCommand },
        { id: "projects-memory.docs-index", title: "Index documents", slash: { name: "docs-index" }, run: docsIndexCommand },
        { id: "projects-memory.projects", title: "Projects", slash: { name: "projects" }, run: projectsCommand },
        { id: "projects-memory.shared", title: "Shared sessions (read-only)", slash: { name: "shared" }, run: sharedCommand },
        { id: "projects-memory.share", title: "Share this session", slash: { name: "share" }, run: shareCommand },
        { id: "projects-memory.unshare", title: "Unshare this session", slash: { name: "unshare" }, run: unshareCommand },
      ],
    }))
  },
}
