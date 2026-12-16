// OpenCode V2 server plugin: stated memory, tools, slash commands, document RAG and plugin RPC.
// Loaded from the `plugins/` config directory; no changes to the OpenCode build are needed.

import path from "node:path"
import * as rag from "./rag.ts"
import { definition } from "./definition.js"
import * as memory from "./memory.js"
import { readSharedSessions, shareSession, unshareSession } from "./shared-session.js"

const id = "opencode.projects-memory"

const str = (value, fallback = "") => (typeof value === "string" ? value : fallback)
const mode = (result) => result.mode ?? "fulltext"

function infoText(title, lines) {
  return [`## ${title}`, "", ...lines].join("\n")
}

export default {
  id,
  setup: async (ctx) => {
    const config = memory.configRoot()
    const location = ctx.location ?? {}
    const project = location.project ?? {}
    const projectID = str(project.id, "global")
    const directory = str(project.directory ?? location.directory, process.cwd())
    const dirs = memory.roots(projectID, directory)
    const indexDir = rag.docsIndexDir(config, directory)

    const docResult = (result) => ({
      matches: result.matches.map((match) => ({
        path: match.path,
        line: match.line,
        text: match.text,
        ...(match.score !== undefined ? { score: match.score } : {}),
        ...(match.source !== undefined ? { source: match.source } : {}),
        ...(match.chunk !== undefined ? { chunk: match.chunk } : {}),
      })),
      count: result.count,
      mode: mode(result),
      ...(result.provider ? { provider: result.provider } : {}),
      ...(result.model ? { model: result.model } : {}),
      indexed: Boolean(result.indexed),
      ...(result.warning ? { warning: result.warning } : {}),
    })

    const searchDocs = (input) =>
      rag.search({
        directory,
        indexDir,
        configRoot: config,
        cacheRoot: config,
        query: str(input?.query),
        glob: input?.glob,
        limit: input?.limit ?? 20,
        semantic: input?.semantic,
        downloadModel: input?.downloadModel,
      })

    const indexDocuments = (input) =>
      rag.indexDocuments({
        directory,
        indexDir,
        glob: input?.glob,
        semantic: input?.semantic,
        force: input?.force,
        downloadModel: input?.semantic !== false,
        cacheRoot: config,
      })

    const docsStatus = async () => {
      const index = await rag.loadIndex(indexDir)
      if (!index) return { indexed: false, directory, files: 0, chunks: 0 }
      const stats = rag.indexStats(index)
      return { indexed: true, directory, ...stats, semantic: index.provider === "transformers" }
    }

    const projectInfo = () => ({
      id: projectID,
      name: str(project.name) || (projectID === "global" ? "Global" : path.basename(directory)),
      ...(project.description ? { description: str(project.description) } : {}),
      directory,
      canonical: str(project.canonical, directory),
    })

    // Context injection. Hooks run before the model request is assembled; the memory block is
    // appended to the system parts, so system/project/preference instructions keep precedence.
    await ctx.session.hook("context", async (event) => {
      try {
        const text = await memory.render(dirs)
        if (text) event.system.push({ type: "text", text })
      } catch {
        // A broken memory directory must never break a session.
      }
    })

    const scopeSchema = { type: "string", enum: ["global", "project"] }
    const factSchema = {
      type: "object",
      properties: {
        id: { type: "string" },
        scope: scopeSchema,
        category: { type: "string" },
        fact: { type: "string" },
        updated: { type: "number" },
        version: { type: "integer" },
      },
      required: ["id", "scope", "category", "fact", "updated", "version"],
    }
    const factsOutput = { type: "object", properties: { facts: { type: "array", items: factSchema } }, required: ["facts"] }
    const matchSchema = {
      type: "object",
      properties: {
        path: { type: "string" },
        line: { type: "integer" },
        text: { type: "string" },
        score: { type: "number" },
        source: { type: "string" },
        chunk: { type: "string" },
      },
      required: ["path", "line", "text"],
    }
    const searchOutput = {
      type: "object",
      properties: {
        matches: { type: "array", items: matchSchema },
        count: { type: "integer" },
        mode: { type: "string" },
        provider: { type: "string" },
        model: { type: "string" },
        indexed: { type: "boolean" },
        warning: { type: "string" },
      },
      required: ["matches", "count", "mode", "indexed"],
    }

    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "memory",
        description: "Stated-only user memory, kept outside the repository and injected into every session.",
      })
      editor.add({
        name: "write",
        description:
          "Save a fact the user explicitly stated in this conversation. Never save deductions, summaries, advice or assumptions. Sensitive categories are refused.",
        input: {
          type: "object",
          properties: {
            scope: { ...scopeSchema, description: 'Use "global" for facts about the user, "project" for this project.' },
            category: {
              type: "string",
              enum: memory.categories,
              description: "One of profile, preference, person, decision, project, correction, task, reference.",
            },
            fact: { type: "string", description: "The single stated fact, in the user's own terms." },
            stated: { type: "boolean", description: "Must be true: the user actually stated this fact." },
            quote: { type: "string", description: "Optional exact words the user used." },
            id: { type: "string", description: "Update this existing fact instead of creating a new one." },
          },
          required: ["scope", "category", "fact", "stated"],
        },
        output: {
          type: "object",
          properties: {
            id: { type: "string" },
            scope: scopeSchema,
            version: { type: "integer" },
            updated: { type: "number" },
            created: { type: "boolean" },
            summary: { type: "string" },
          },
          required: ["id", "scope", "version", "updated", "created", "summary"],
        },
        options: { namespace: "memory" },
        execute: async (input) => {
          const result = await memory.write(input, dirs)
          return { output: result, title: "Memory write", metadata: { id: result.id, scope: result.scope } }
        },
      })
      editor.add({
        name: "list",
        description: "List stored memory facts, optionally filtered by scope.",
        input: { type: "object", properties: { scope: scopeSchema } },
        output: factsOutput,
        options: { namespace: "memory" },
        execute: async (input) => {
          const facts = await memory.listFacts(input?.scope, dirs)
          return { output: { facts }, title: "Memory list", metadata: { count: facts.length } }
        },
      })
      editor.add({
        name: "read",
        description: "Read stored memory facts, all or one by id.",
        input: { type: "object", properties: { scope: scopeSchema, id: { type: "string" } } },
        output: factsOutput,
        options: { namespace: "memory" },
        execute: async (input) => {
          const facts = await memory.read(input?.id, input?.scope, dirs)
          return { output: { facts }, title: "Memory read", metadata: { count: facts.length } }
        },
      })
      editor.add({
        name: "delete",
        description: "Delete a memory fact. Only call this when the user explicitly asked to delete it.",
        input: {
          type: "object",
          properties: {
            scope: scopeSchema,
            id: { type: "string" },
            requested: { type: "boolean", description: "Must be true after an explicit user request." },
          },
          required: ["scope", "id", "requested"],
        },
        output: {
          type: "object",
          properties: { id: { type: "string" }, scope: scopeSchema, fact: { type: "string" } },
          required: ["id", "scope", "fact"],
        },
        options: { namespace: "memory" },
        execute: async (input) => {
          const result = await memory.remove(input, dirs)
          return { output: result, title: "Memory delete", metadata: { id: result.id } }
        },
      })

      editor.namespace({
        name: "docs",
        description:
          "Hybrid RAG over this project's documents: lexical full-text fused with a local multilingual embedding index, with offline full-text fallback.",
      })
      editor.add({
        name: "search",
        description: "Search project documents. Returns path, line, snippet and relevance score.",
        input: {
          type: "object",
          properties: {
            query: { type: "string", description: "Question or keywords to search for." },
            glob: { type: "string", description: "Optional glob filter, e.g. **/*.md." },
            limit: { type: "integer", description: "Maximum number of matches (default 20)." },
            semantic: { type: "boolean", description: "Use hybrid retrieval when an index is available (default true)." },
            downloadModel: { type: "boolean", description: "Allow downloading the local embedding model on demand." },
          },
          required: ["query"],
        },
        output: searchOutput,
        options: { namespace: "docs" },
        execute: async (input) => {
          const result = docResult(await searchDocs(input))
          return { output: result, title: "Docs search", metadata: { count: result.count, mode: result.mode } }
        },
      })
      editor.add({
        name: "index",
        description: "Build or refresh the local document retrieval index for this project.",
        input: {
          type: "object",
          properties: {
            glob: { type: "string" },
            semantic: { type: "boolean", description: "Set false to build an offline lexical vector index." },
            force: { type: "boolean" },
          },
        },
        output: {
          type: "object",
          properties: {
            files: { type: "integer" },
            chunks: { type: "integer" },
            provider: { type: "string" },
            model: { type: "string" },
            semantic: { type: "boolean" },
            mode: { type: "string" },
            warning: { type: "string" },
          },
          required: ["files", "chunks", "provider", "model", "semantic", "mode"],
        },
        options: { namespace: "docs" },
        execute: async (input) => {
          const result = await indexDocuments(input)
          return {
            output: { ...result, mode: "indexed" },
            title: "Docs index",
            metadata: { files: result.files, chunks: result.chunks, provider: result.provider },
          }
        },
      })
    })

    const reply = async (input, text) => {
      await ctx.session.prompt({ ...input.prompt, sessionID: input.sessionID, text, delivery: input.delivery })
    }

    await ctx.command.transform((editor) => {
      editor.add({
        name: "memory",
        description: "Show stored memory facts",
        execute: async (input) => {
          const facts = await memory.listFacts(undefined, dirs)
          const body = facts.length
            ? facts.map((fact) => `- \`${fact.id}\` [${fact.scope}/${fact.category}] ${fact.fact}`)
            : ["No memory facts yet. Use the memory.write tool after the user states something worth remembering."]
          await reply(input, infoText("Memory", body))
        },
      })
      editor.add({
        name: "docs",
        description: "Show document index status; use /docs-index to rebuild",
        execute: async (input) => {
          const status = await docsStatus()
          await reply(
            input,
            infoText("Documents", [
              `Directory: ${status.directory}`,
              `Index: ${status.indexed ? `yes (${status.files} files, ${status.chunks} chunks, ${status.provider})` : "not built"}`,
              "Use the docs.search tool to search, or /docs-index to build the index.",
            ]),
          )
        },
      })
      editor.add({
        name: "docs-index",
        description: "Build or refresh the document retrieval index",
        execute: async (input) => {
          const result = await indexDocuments({ downloadModel: true })
          await reply(
            input,
            infoText("Documents indexed", [
              `Files: ${result.files}`,
              `Chunks: ${result.chunks}`,
              `Embeddings: ${result.provider}/${result.model}`,
              ...(result.warning ? ["", result.warning] : []),
            ]),
          )
        },
      })
      editor.add({
        name: "shared",
        description: "List sessions shared across projects",
        execute: async (input) => {
          const sessions = await readSharedSessions(config)
          const body = sessions.length
            ? sessions.map((session) => `- ${session.title} — ${session.projectName || session.projectID || "shared"} (${session.sessionID})`)
            : ["No shared sessions. Use /share in a session to share it."]
          await reply(input, infoText("Shared sessions (read-only)", body))
        },
      })
      editor.add({
        name: "share",
        description: "Share the current session across projects",
        execute: async (input) => {
          try {
            const info = await ctx.session.get({ sessionID: input.sessionID })
            const shared = await shareSession(config, {
              sessionID: input.sessionID,
              title: info?.title,
              projectID: projectID,
              projectName: projectInfo().name,
              directory,
            })
            await reply(input, `Shared session "${shared.title}" (${shared.sessionID}). Others can open it read-only with /shared.`)
          } catch (error) {
            await reply(input, `Could not share this session: ${error instanceof Error ? error.message : String(error)}`)
          }
        },
      })
      editor.add({
        name: "unshare",
        description: "Remove a session from the shared registry",
        execute: async (input) => {
          const removed = await unshareSession(config, input.sessionID)
          await reply(input, removed ? `Session ${input.sessionID} is no longer shared.` : `Session ${input.sessionID} was not shared.`)
        },
      })
      editor.add({
        name: "projects",
        description: "List project directories known from sessions",
        execute: async (input) => {
          const sessions = await ctx.session.list()
          const directories = [...new Set(sessions.map((session) => session.directory).filter(Boolean))]
          const body = directories.length ? directories.map((item) => `- ${item}`) : ["No projects found yet."]
          await reply(input, infoText("Projects", body))
        },
      })
    })

    const reject = (context, error) => context.error("rejected", error instanceof Error ? error.message : String(error), {
      message: error instanceof Error ? error.message : String(error),
    })

    await ctx.rpc.register(definition, {
      list: async (input, context) => {
        try {
          const facts = await memory.listFacts(input?.scope, dirs)
          return { facts, project: projectInfo() }
        } catch (error) {
          return reject(context, error)
        }
      },
      delete: async (input, context) => {
        try {
          return await memory.remove(input, dirs)
        } catch (error) {
          return reject(context, error)
        }
      },
      searchDocs: async (input, context) => {
        try {
          return docResult(await searchDocs(input))
        } catch (error) {
          return reject(context, error)
        }
      },
      indexDocs: async (input, context) => {
        try {
          return await indexDocuments(input)
        } catch (error) {
          return reject(context, error)
        }
      },
      docsStatus: async (_input, context) => {
        try {
          return await docsStatus()
        } catch (error) {
          return reject(context, error)
        }
      },
      sharedSessions: async () => ({ sessions: await readSharedSessions(config) }),
      shareSession: async (input, context) => {
        try {
          const info = await ctx.session.get({ sessionID: input.sessionID })
          if (!info) return reject(context, new Error(`Session not found: ${input.sessionID}`))
          return await shareSession(config, {
            sessionID: input.sessionID,
            title: input.title ?? info.title,
            projectID: projectID,
            projectName: projectInfo().name,
            directory,
          })
        } catch (error) {
          return reject(context, error)
        }
      },
      unshareSession: async (input) => ({ removed: await unshareSession(config, input.sessionID) }),
    })

    return () => undefined
  },
}
