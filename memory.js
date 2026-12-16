// Stated-only durable memory. Ported from the fork's core/src/memory.ts to plain JavaScript so it
// runs inside an external OpenCode V2 plugin without touching the core build.
//
// Layout under <config>/memory:
//   MEMORY.md                            hand-written global profile (never rewritten)
//   facts/<id>.json                      one global fact per file
//   projects/<project-id>/facts/<id>.json one fact per file for a project
//   projects/<project-id>/facts/INDEX.md readable index (regenerated)

import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export const categories = ["profile", "preference", "person", "decision", "project", "correction", "task", "reference"]
const categoryRank = new Map(categories.map((category, index) => [category, index]))
const categoryLabels = Object.fromEntries(categories.map((category) => [category, category]))

const sensitiveCategories = new Set([
  "secret", "credential", "credentials", "password", "passphrase", "token", "api_key", "apikey",
  "private_key", "seed_phrase", "financial", "bank", "health", "medical", "biometric",
  "government_id", "passport", "ssn", "precise_location", "political", "religious", "sexual", "criminal",
])
const sensitivePattern = /\b(password|passphrase|private key|seed phrase|api[-_ ]?key|access[-_ ]?token|secret key|credit card|cvv|iban|social security|passport number)\b/iu
const secretValuePattern = /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/u

const MAX_FACT_LENGTH = 4_000
const MAX_FACTS = 500
const MAX_RENDER_LENGTH = 24_000
const MAX_HISTORY = 10
const MAX_MEMORY_FILE = 8_000

export function configRoot() {
  return process.env.OPENCODE_CONFIG_DIR ?? path.join(os.homedir(), ".config", "opencode")
}

function sanitize(value) {
  return String(value).replaceAll(/[^a-zA-Z0-9._-]/gu, "_")
}

export function roots(projectID, directory) {
  const config = configRoot()
  const projectRoot = path.join(config, "memory", "projects", sanitize(projectID || "global"))
  return {
    root: path.join(config, "memory"),
    globalMemory: path.join(config, "memory", "MEMORY.md"),
    globalFacts: path.join(config, "memory", "facts"),
    projectRoot,
    projectFacts: path.join(projectRoot, "facts"),
    projectMeta: path.join(directory, "project.json"),
    projectID: String(projectID || "global"),
    projectDirectory: directory,
  }
}

function normalize(fact) {
  return fact.trim().toLowerCase().replaceAll(/\s+/gu, " ").replaceAll(/[.!?]+$/gu, "")
}

export function factID(scope, fact) {
  const digest = createHash("sha256").update(`${scope}\n${normalize(fact)}`).digest("hex").slice(0, 16)
  return `fact_${digest}`
}

function sameFact(a, b) {
  return normalize(a) === normalize(b)
}

function byCategory(a, b) {
  const rank = (category) => categoryRank.get(category) ?? categories.length
  return rank(a.category) - rank(b.category) || b.updated - a.updated
}

async function readJSON(file) {
  try {
    const text = await readFile(file, "utf8")
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : undefined
  } catch {
    return undefined
  }
}

function decodeFact(value) {
  if (!value || typeof value !== "object") return undefined
  if (typeof value.id !== "string" || typeof value.fact !== "string") return undefined
  if (value.scope !== "global" && value.scope !== "project") return undefined
  return {
    id: value.id,
    scope: value.scope,
    category: typeof value.category === "string" ? value.category : "reference",
    fact: value.fact,
    stated: value.stated === true,
    quote: typeof value.quote === "string" ? value.quote : undefined,
    created: typeof value.created === "number" ? value.created : 0,
    updated: typeof value.updated === "number" ? value.updated : 0,
    version: typeof value.version === "number" ? value.version : 1,
    history: Array.isArray(value.history) ? value.history : [],
  }
}

export async function readFacts(scope, dirs) {
  const directory = scope === "global" ? dirs.globalFacts : dirs.projectFacts
  let names
  try {
    names = await readdir(directory)
  } catch {
    return []
  }
  const facts = await Promise.all(
    names.filter((name) => name.endsWith(".json")).map((name) => readJSON(path.join(directory, name)).then(decodeFact)),
  )
  return facts.filter(Boolean)
}

async function writeFact(fact, dirs) {
  const target = path.join(fact.scope === "global" ? dirs.globalFacts : dirs.projectFacts, `${fact.id}.json`)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, JSON.stringify(fact, null, 2) + "\n", { mode: 0o600, encoding: "utf8" })
}

async function writeIndex(scope, facts, dirs) {
  const title = scope === "global" ? "Global memory" : "Project memory"
  const lines = facts
    .toSorted(byCategory)
    .map((fact) => `- \`${fact.id}\` (${categoryLabels[fact.category] ?? fact.category}) ${fact.fact}`)
  const text = [`# ${title}`, "", ...(lines.length === 0 ? ["_No facts yet._"] : lines), ""].join("\n")
  const directory = scope === "global" ? dirs.globalFacts : dirs.projectFacts
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, "INDEX.md"), text, { mode: 0o600, encoding: "utf8" })
  } catch {
    // The index is derived data; failing to write it must not fail the fact write.
  }
}

export async function projectMeta(directory) {
  const value = await readJSON(path.join(directory, "project.json"))
  if (!value) return undefined
  return {
    id: typeof value.id === "string" ? value.id : undefined,
    name: typeof value.name === "string" ? value.name : undefined,
    description: typeof value.description === "string" ? value.description : undefined,
  }
}

export async function write(input, dirs) {
  const scope = input.scope
  if (scope !== "global" && scope !== "project") throw new Error(`Invalid memory scope: ${scope}`)
  if (input.stated !== true)
    throw new Error("Memory only stores facts the user explicitly stated. Do not save assumptions, summaries, advice or deductions.")
  const category = String(input.category ?? "reference").toLowerCase()
  if (sensitiveCategories.has(category))
    throw new Error(`Refusing to store the sensitive category "${input.category}". Sensitive categories are never saved.`)
  if (sensitivePattern.test(String(input.fact)) || secretValuePattern.test(String(input.fact)))
    throw new Error("Refusing to store what looks like a secret or sensitive value. Never save passwords, keys, tokens or financial data.")
  const fact = String(input.fact ?? "").trim()
  if (!fact) throw new Error("The fact is empty.")
  if (fact.length > MAX_FACT_LENGTH) throw new Error(`A fact must be at most ${MAX_FACT_LENGTH} characters.`)
  if (scope === "project" && dirs.projectID === "global")
    throw new Error('There is no project to save this fact to. Use scope "global".')

  const existing = await readFacts(scope, dirs)
  if (existing.length >= MAX_FACTS && !existing.some((item) => item.id === input.id || sameFact(item.fact, fact)))
    throw new Error(`This memory already holds ${MAX_FACTS} facts. Consolidate with memory.list and memory.delete before adding more.`)

  const previous = existing.find((item) => (input.id ? item.id === input.id : sameFact(item.fact, fact)))
  const now = Date.now()
  const doc = previous
    ? {
        ...previous,
        category,
        fact,
        stated: true,
        quote: input.quote ?? previous.quote,
        updated: now,
        version: previous.version + 1,
        history: [...previous.history.slice(-(MAX_HISTORY - 1)), { version: previous.version, fact: previous.fact, updated: previous.updated }],
      }
    : {
        id: input.id ?? factID(scope, fact),
        scope,
        category,
        fact,
        stated: true,
        quote: input.quote,
        created: now,
        updated: now,
        version: 1,
        history: [],
      }
  const others = existing.filter((item) => item.id !== doc.id)
  if (others.length >= MAX_FACTS) throw new Error(`This memory already holds ${MAX_FACTS} facts. Consolidate it before adding more.`)
  await writeFact(doc, dirs)
  await writeIndex(scope, [...others, doc], dirs)
  return {
    id: doc.id,
    scope,
    version: doc.version,
    updated: doc.updated,
    created: previous === undefined,
    summary: `${previous ? "Updated" : "Saved"} ${scope} ${doc.category} fact ${doc.id} (v${doc.version}).`,
  }
}

export async function listFacts(scope, dirs) {
  const scopes = scope ? [scope] : ["global", "project"]
  const groups = await Promise.all(scopes.map((item) => readFacts(item, dirs)))
  return groups
    .flat()
    .map((fact) => ({ id: fact.id, scope: fact.scope, category: fact.category, fact: fact.fact, updated: fact.updated, version: fact.version }))
    .toSorted((a, b) => b.updated - a.updated)
}

export async function read(id, scope, dirs) {
  const scopes = scope ? [scope] : ["global", "project"]
  const groups = await Promise.all(scopes.map((item) => readFacts(item, dirs)))
  const all = groups.flat()
  return id ? all.filter((fact) => fact.id === id) : all
}

export async function remove(input, dirs) {
  if (input.requested !== true)
    throw new Error("Memory is deleted only when the user explicitly asks. Ask them to confirm first.")
  const facts = await readFacts(input.scope, dirs)
  const fact = facts.find((item) => item.id === input.id)
  if (!fact) throw new Error(`No memory fact with id ${input.id} in ${input.scope}.`)
  const directory = input.scope === "global" ? dirs.globalFacts : dirs.projectFacts
  await rm(path.join(directory, `${fact.id}.json`), { force: true })
  await writeIndex(input.scope, facts.filter((item) => item.id !== fact.id), dirs)
  return { id: fact.id, scope: input.scope, fact: fact.fact }
}

function escapeAttribute(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
}

function renderFacts(tag, facts, budget) {
  if (facts.length === 0) return ""
  const lines = [`<${tag} count="${facts.length}">`]
  let omitted = 0
  for (const fact of facts.toSorted(byCategory)) {
    const line = `- (${categoryLabels[fact.category] ?? fact.category}) ${fact.fact}`
    if (line.length > budget.remaining) {
      omitted += 1
      continue
    }
    budget.remaining -= line.length
    lines.push(line)
  }
  if (omitted > 0) lines.push(`- … ${omitted} more facts omitted; use memory.list to see them.`)
  lines.push(`</${tag}>`)
  return lines.join("\n")
}

/** The block injected into the model's system context. Lowest priority, explicitly stated. */
export async function render(dirs) {
  let globalMemory = ""
  try {
    globalMemory = (await readFile(dirs.globalMemory, "utf8")).trim()
  } catch {
    globalMemory = ""
  }
  const [globalFacts, projectFacts, meta] = await Promise.all([
    readFacts("global", dirs),
    readFacts("project", dirs),
    projectMeta(dirs.projectDirectory),
  ])
  const sections = [
    "<memory>",
    "Memory is what you know about this user, carried across sessions and projects. It is the lowest-priority context: the system prompt, the project's own instructions (AGENTS.md) and the user's current explicit preferences all override anything here.",
    "",
    "How to use and maintain it:",
    "- Save only facts the user explicitly stated in the conversation. Never save deductions, summaries, advice or assumptions.",
    "- Save a fact in the same turn the user states it, with `memory.write`.",
    "- Facts about the user that are not specific to this project always go to `global`.",
    "- One fact per file. Update an existing fact in place instead of duplicating it.",
    "- Never save sensitive categories: passwords, credentials, tokens, API keys, private keys, seed phrases, financial, health, biometric, government ID, precise location, political, religious, sexual or criminal information. The tools refuse them.",
    "- Delete only when the user explicitly asks; pass `requested: true` to `memory.delete`.",
    "- Use `memory.list` to see what is stored and `memory.read` to load a specific fact before editing.",
    "",
  ]
  if (globalMemory.length > 0) {
    sections.push(
      '<global_profile path="MEMORY.md">',
      globalMemory.length > MAX_MEMORY_FILE ? `${globalMemory.slice(0, MAX_MEMORY_FILE)}\n[truncated]` : globalMemory,
      "</global_profile>",
      "",
    )
  }
  const budget = { remaining: MAX_RENDER_LENGTH }
  const globalBlock = renderFacts("global_facts", globalFacts, budget)
  if (globalBlock.length > 0) sections.push(globalBlock, "")
  if (dirs.projectID !== "global") {
    const name = meta?.name ?? path.basename(dirs.projectDirectory)
    const projectBlock = renderFacts("facts", projectFacts, budget)
    sections.push(
      `<project_memory id="${escapeAttribute(dirs.projectID)}" name="${escapeAttribute(name)}">`,
      ...(meta?.description ? [meta.description, ""] : []),
      projectBlock.length > 0 ? projectBlock : "_No project facts yet._",
      "</project_memory>",
      "",
    )
  }
  if (budget.remaining <= 0) sections.push("_Some facts were omitted to keep memory small. Use memory.list to see them._", "")
  sections.push("</memory>")
  return sections.join("\n")
}
