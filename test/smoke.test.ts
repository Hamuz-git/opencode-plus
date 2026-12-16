import { expect, test } from "bun:test"
import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import * as memory from "../memory.js"
import * as rag from "../rag.ts"
import { readSharedSessions, shareSession, unshareSession } from "../shared-session.js"

const config = "/tmp/opencode/plugin-memory-smoke-config"
const projectDir = "/tmp/opencode/plugin-memory-smoke-project"
process.env.OPENCODE_CONFIG_DIR = config

await rm(config, { recursive: true, force: true })
await rm(projectDir, { recursive: true, force: true })
await mkdir(projectDir, { recursive: true })

const dirs = memory.roots("smoke-project", projectDir)

test("facts: write, dedupe/version, list, read, delete with explicit request", async () => {
  const first = await memory.write({ scope: "global", category: "preference", fact: "The user prefers Italian.", stated: true }, dirs)
  expect(first.version).toBe(1)
  const second = await memory.write({ scope: "global", category: "preference", fact: "The user prefers Italian", stated: true }, dirs)
  expect(second.id).toBe(first.id)
  expect(second.version).toBe(2)
  const listed = await memory.listFacts(undefined, dirs)
  expect(listed.length).toBe(1)
  expect((await memory.read(first.id, undefined, dirs)).length).toBe(1)
  await expect(memory.remove({ scope: "global", id: first.id, requested: false }, dirs)).rejects.toThrow()
  const removed = await memory.remove({ scope: "global", id: first.id, requested: true }, dirs)
  expect(removed.id).toBe(first.id)
  expect(await memory.listFacts("global", dirs)).toEqual([])
})

test("facts: refuses unstated and sensitive facts", async () => {
  await expect(memory.write({ scope: "global", category: "profile", fact: "Guess", stated: false }, dirs)).rejects.toThrow(
    /explicitly stated/,
  )
  await expect(
    memory.write({ scope: "global", category: "secret", fact: "x", stated: true }, dirs),
  ).rejects.toThrow(/sensitive/)
  await expect(
    memory.write({ scope: "global", category: "profile", fact: "password is hunter2", stated: true }, dirs),
  ).rejects.toThrow(/secret or sensitive/)
})

test("context render contains the hand-written MEMORY.md and project facts", async () => {
  await mkdir(dirs.globalFacts, { recursive: true })
  await writeFile(dirs.globalMemory, "# Profile\nUser likes open source.", "utf8")
  await memory.write({ scope: "project", category: "project", fact: "This project is a plugin.", stated: true }, dirs)
  const text = await memory.render(dirs)
  expect(text).toContain("User likes open source.")
  expect(text).toContain("This project is a plugin.")
  expect(text).toContain("lowest-priority context")
})

test("shared sessions: share, aggregate, unshare", async () => {
  const shared = await shareSession(config, { sessionID: "ses_test", title: "Test chat", projectName: "Demo", directory: projectDir })
  expect(shared.sessionID).toBe("ses_test")
  expect((await readSharedSessions(config)).length).toBe(1)
  expect(await unshareSession(config, "ses_test")).toBe(true)
  expect(await readSharedSessions(config)).toEqual([])
})

test("docs: lexical index and hybrid search fallback", async () => {
  await writeFile(path.join(projectDir, "notes.md"), "# Notes\nHybrid document retrieval keeps everything local.\n", "utf8")
  const indexDir = rag.docsIndexDir(config, projectDir)
  const indexed = await rag.indexDocuments({ directory: projectDir, indexDir, semantic: false, cacheRoot: config })
  expect(indexed.files).toBe(1)
  expect(indexed.semantic).toBe(false)
  const result = await rag.search({ directory: projectDir, indexDir, query: "hybrid retrieval", cacheRoot: config, limit: 5 })
  expect(result.count).toBeGreaterThan(0)
  expect(result.matches[0]?.path).toContain("notes.md")
  const status = rag.indexStats(await rag.loadIndex(indexDir)!)
  expect(status.chunks).toBeGreaterThan(0)
})
