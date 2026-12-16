export * as Rag from "./rag.js"

import { createHash } from "crypto"
import { mkdir, readFile, stat, writeFile } from "fs/promises"
import path from "path"

/**
 * Local hybrid retrieval over project documents.
 *
 * Lexical full-text ranking always works offline. When an embedding index is present (built by `docs index` or
 * lazily on search), semantic cosine similarity is fused with lexical rank using reciprocal rank fusion. Semantic
 * vectors come from a local multilingual sentence-transformers model when it is cached/downloadable; otherwise a
 * deterministic feature-hashed lexical embedder provides an offline vector fallback. Any failure degrades to
 * full-text results instead of failing the search.
 */

export const INDEX_VERSION = 1
export const DEFAULT_MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2"
export const DEFAULT_DIMENSION = 256

const TEXT = /\.(md|mdx|txt|rst|adoc|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|swift|json|jsonc|ya?ml|toml|ini|xml|html|htm|css|scss|sass|less|sh|bash|zsh|fish|ps1|sql|graphql|proto|vue|svelte|astro|ex|exs|erl|hs|lua|dart|scala|clj)$/i
const IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  ".parcel-cache",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
  ".idea",
  ".vscode",
  "tmp",
  "temp",
])
const MAX_FILES = 1200
const MAX_FILE_BYTES = 512 * 1024
const MAX_CHUNK_CHARS = 1600
const MAX_CHUNK_LINES = 40
const CHUNK_OVERLAP_LINES = 4
const MAX_CHUNKS = 4000
const EMBED_BATCH = 16

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "but",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "was",
  "were",
  "with",
  "il",
  "lo",
  "la",
  "i",
  "gli",
  "le",
  "un",
  "uno",
  "una",
  "di",
  "del",
  "della",
  "dei",
  "delle",
  "e",
  "ed",
  "o",
  "od",
  "a",
  "ad",
  "da",
  "in",
  "con",
  "su",
  "per",
  "tra",
  "fra",
  "che",
  "non",
  "è",
  "sono",
  "come",
])

export type MatchSource = "fulltext" | "semantic" | "hybrid"

export interface RagMatch {
  readonly path: string
  readonly line: number
  readonly text: string
  readonly score: number
  readonly source: MatchSource
  readonly chunk?: string
}

export interface RagChunk {
  readonly path: string
  readonly startLine: number
  readonly endLine: number
  readonly text: string
}

export interface StoredChunk extends RagChunk {
  /** Quantized int8 vector components. */
  readonly v: ReadonlyArray<number>
  /** Scale applied to `v` to reconstruct the normalized float vector. */
  readonly s: number
}

export interface IndexedFile {
  readonly path: string
  readonly mtime: number
  readonly size: number
  readonly chunks: ReadonlyArray<StoredChunk>
}

export interface RagIndex {
  readonly version: number
  readonly provider: string
  readonly model: string
  readonly dimension: number
  readonly created: number
  readonly files: ReadonlyArray<IndexedFile>
}

export interface ProjectDocument {
  readonly path: string
  readonly absolute: string
  readonly mtime: number
  readonly size: number
  readonly text: string
}

export interface Embedder {
  readonly provider: string
  readonly model: string
  readonly dimension: number
  embed(texts: ReadonlyArray<string>): Promise<number[][]>
}

export interface SearchOptions {
  readonly directory: string
  readonly indexDir?: string
  readonly query: string
  readonly glob?: string
  readonly limit?: number
  readonly semantic?: boolean
  /** Build or refresh the index automatically when missing or stale. Defaults to true. */
  readonly autoIndex?: boolean
  /** Allow the local embedding model to download on demand. Defaults to false for search. */
  readonly downloadModel?: boolean
  readonly cacheRoot?: string
  readonly model?: string
  readonly force?: boolean
}

export interface SearchResult {
  readonly matches: ReadonlyArray<RagMatch>
  readonly count: number
  readonly mode: "hybrid" | "fulltext"
  readonly provider?: string
  readonly model?: string
  readonly indexed: boolean
  readonly warning?: string
}

export interface IndexResult {
  readonly index: RagIndex
  readonly files: number
  readonly chunks: number
  readonly provider: string
  readonly model: string
  readonly semantic: boolean
  readonly warning?: string
}

export function docsIndexDir(configRoot: string, directory: string) {
  const resolved = path.resolve(directory)
  const digest = createHash("sha256").update(resolved).digest("hex").slice(0, 24)
  return path.join(configRoot, "memory", "docs", digest)
}

export function lexicalEmbedder(dimension = DEFAULT_DIMENSION): Embedder {
  return {
    provider: "hash",
    model: "multilingual-hash-v1",
    dimension,
    embed: async (texts) => texts.map((text) => hashEmbed(text, dimension)),
  }
}

/**
 * Loads the optional local multilingual model through Transformers.js. Imported through `import.meta.resolve`
 * so bundlers do not eagerly pull ONNX runtimes into code paths that never use document retrieval.
 */
export async function transformersEmbedder(options: {
  readonly cacheRoot: string
  readonly model?: string
  readonly allowRemote?: boolean
  readonly dimension?: number
}): Promise<Embedder> {
  const model = options.model ?? DEFAULT_MODEL
  const cacheDir = path.join(options.cacheRoot, "models")
  await mkdir(cacheDir, { recursive: true })
  const resolved = import.meta.resolve("@huggingface/transformers")
  const mod: any = await import(/* @vite-ignore */ resolved)
  if (mod.env) {
    mod.env.cacheDir = cacheDir
    mod.env.allowLocalModels = true
    mod.env.allowRemoteModels = options.allowRemote === true
    mod.env.logLevel = 40
  }
  const extractor: any = await mod.pipeline("feature-extraction", model, { dtype: "q8" })
  let dimension = options.dimension ?? 0
  const raw: any = await extractor(["dimension probe"], { pooling: "mean", normalize: true })
  const probe = toVectors(raw, 1)[0]
  if (!probe || probe.length === 0) throw new Error(`Embedding model ${model} returned an empty vector`)
  dimension = probe.length
  return {
    provider: "transformers",
    model,
    dimension,
    embed: async (texts) => {
      if (texts.length === 0) return []
      const out = await extractor([...texts], { pooling: "mean", normalize: true })
      return toVectors(out, texts.length)
    },
  }
}

function toVectors(raw: any, expected: number): number[][] {
  if (raw === null || raw === undefined) return []
  if (typeof raw.tolist === "function") {
    const list = raw.tolist()
    if (expected === 1 && typeof list?.[0] === "number") return [list as number[]]
    return list as number[][]
  }
  if (Array.isArray(raw)) {
    if (expected === 1 && typeof raw[0] === "number") return [raw as number[]]
    return raw as number[][]
  }
  return []
}

export async function scanDocuments(
  directory: string,
  pattern = "**/*",
  limits: { readonly maxFiles?: number; readonly maxFileBytes?: number } = {},
): Promise<ProjectDocument[]> {
  const root = path.resolve(directory)
  const glob = new Bun.Glob(pattern)
  const maxFiles = limits.maxFiles ?? MAX_FILES
  const maxBytes = limits.maxFileBytes ?? MAX_FILE_BYTES
  const candidates = (
    await Array.fromAsync(glob.scan({ cwd: root, absolute: false, onlyFiles: true, dot: false })).catch(
      () => [] as string[],
    )
  )
    .map((item) => item.split(path.sep).join("/"))
    .filter((item) => !item.split("/").some((segment) => IGNORED_DIRS.has(segment)))
    .filter((item) => TEXT.test(item))
    .toSorted()
    .slice(0, maxFiles)
  const docs: ProjectDocument[] = []
  for (const rel of candidates) {
    const absolute = path.join(root, rel)
    try {
      const info = await stat(absolute)
      if (!info.isFile() || info.size > maxBytes || info.size === 0) continue
      const text = await readFile(absolute, "utf8")
      if (!text || text.includes("\u0000")) continue
      docs.push({ path: rel, absolute, mtime: Math.floor(info.mtimeMs), size: info.size, text })
    } catch {
      // A file that disappeared or cannot be read is skipped.
    }
  }
  return docs
}

export function chunkDocuments(docs: ReadonlyArray<ProjectDocument>): RagChunk[] {
  const chunks: RagChunk[] = []
  outer: for (const doc of docs) {
    const lines = doc.text.split(/\r?\n/)
    let start = 0
    while (start < lines.length) {
      let end = start
      let chars = 0
      while (end < lines.length && end - start < MAX_CHUNK_LINES) {
        const line = lines[end] ?? ""
        if (end > start && chars + line.length > MAX_CHUNK_CHARS) break
        chars += line.length + 1
        end += 1
      }
      const text = lines.slice(start, end).join("\n").trim()
      if (text.length > 0) {
        chunks.push({ path: doc.path, startLine: start + 1, endLine: end, text })
        if (chunks.length >= MAX_CHUNKS) break outer
      }
      if (end >= lines.length) break
      start = Math.max(start + 1, end - CHUNK_OVERLAP_LINES)
    }
  }
  return chunks
}

export function tokenize(text: string): string[] {
  const normalized = text.toLowerCase().normalize("NFKC")
  const words = normalized.match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []
  const tokens: string[] = []
  for (const word of words) {
    if (word.length < 2 && !/\d/u.test(word)) continue
    if (STOP_WORDS.has(word)) continue
    tokens.push(word)
    // Split identifiers on snake/kebab/camel boundaries to help code and technical docs.
    if (/[_-]/u.test(word)) {
      for (const part of word.split(/[_-]+/u)) if (part.length >= 2 && !STOP_WORDS.has(part)) tokens.push(part)
    }
  }
  return tokens
}

export function hashEmbed(text: string, dimension = DEFAULT_DIMENSION): number[] {
  const vector = new Array<number>(dimension).fill(0)
  const tokens = tokenize(text)
  if (tokens.length === 0) return vector
  const counts = new Map<string, number>()
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
  for (const [token, count] of counts) {
    const weight = 1 + Math.log(count)
    addHashed(vector, token, weight)
    for (let i = 0; i <= token.length - 3; i++) addHashed(vector, `#${token.slice(i, i + 3)}`, weight * 0.35)
  }
  normalizeVector(vector)
  return vector
}

function addHashed(vector: number[], feature: string, weight: number) {
  const hash = fnv1a(feature)
  const index = hash % vector.length
  const sign = (hash & 0x80000000) === 0 ? 1 : -1
  vector[index] = (vector[index] ?? 0) + sign * weight
}

function fnv1a(value: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function normalizeVector(vector: number[]) {
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  if (norm === 0) return vector
  for (let i = 0; i < vector.length; i++) vector[i] = (vector[i] ?? 0) / norm
  return vector
}

function quantize(vector: ReadonlyArray<number>): { v: number[]; s: number } {
  let max = 0
  for (const value of vector) max = Math.max(max, Math.abs(value))
  if (max === 0) return { v: new Array<number>(vector.length).fill(0), s: 0 }
  const scale = max / 127
  return { v: vector.map((value) => Math.max(-127, Math.min(127, Math.round(value / scale)))), s: scale }
}

function dequantize(chunk: StoredChunk): number[] {
  if (!chunk.s) return new Array<number>(chunk.v.length).fill(0)
  return chunk.v.map((value) => value * chunk.s)
}

function cosine(a: ReadonlyArray<number>, b: ReadonlyArray<number>) {
  let dot = 0
  let an = 0
  let bn = 0
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i++) {
    const av = a[i] ?? 0
    const bv = b[i] ?? 0
    dot += av * bv
    an += av * av
    bn += bv * bv
  }
  if (an === 0 || bn === 0) return 0
  return dot / (Math.sqrt(an) * Math.sqrt(bn))
}

export async function buildIndex(options: {
  readonly directory: string
  readonly glob?: string
  readonly embedder: Embedder
  readonly model?: string
}): Promise<RagIndex> {
  const docs = await scanDocuments(options.directory, options.glob)
  const chunks = chunkDocuments(docs)
  const vectors: number[][] = []
  for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
    const batch = chunks.slice(i, i + EMBED_BATCH)
    const embedded = await options.embedder.embed(batch.map((chunk) => chunk.text))
    if (embedded.length !== batch.length) throw new Error("Embedder returned an unexpected number of vectors")
    vectors.push(...embedded)
  }
  const byPath = new Map<string, StoredChunk[]>()
  chunks.forEach((chunk, index) => {
    const vector = vectors[index]
    if (!vector || vector.length === 0) return
    const stored: StoredChunk = { ...chunk, ...quantize(vector) }
    const list = byPath.get(chunk.path) ?? []
    list.push(stored)
    byPath.set(chunk.path, list)
  })
  const files: IndexedFile[] = docs
    .map((doc) => ({
      path: doc.path,
      mtime: doc.mtime,
      size: doc.size,
      chunks: byPath.get(doc.path) ?? [],
    }))
    .filter((file) => file.chunks.length > 0)
  const dimension = vectors.find((vector) => vector.length > 0)?.length ?? options.embedder.dimension
  return {
    version: INDEX_VERSION,
    provider: options.embedder.provider,
    model: options.model ?? options.embedder.model,
    dimension,
    created: Date.now(),
    files,
  }
}

export async function loadIndex(indexDir: string): Promise<RagIndex | undefined> {
  try {
    const text = await readFile(path.join(indexDir, "rag-index.json"), "utf8")
    const parsed = JSON.parse(text) as RagIndex
    if (!parsed || parsed.version !== INDEX_VERSION || !Array.isArray(parsed.files)) return undefined
    if (typeof parsed.provider !== "string" || typeof parsed.model !== "string") return undefined
    return parsed
  } catch {
    return undefined
  }
}

export async function saveIndex(indexDir: string, index: RagIndex) {
  await mkdir(indexDir, { recursive: true })
  const target = path.join(indexDir, "rag-index.json")
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify(index), "utf8")
  await import("fs/promises").then((fs) => fs.rename(temporary, target))
}

function indexFresh(index: RagIndex, docs: ReadonlyArray<ProjectDocument>) {
  const indexed = new Map(index.files.map((file) => [file.path, file]))
  if (indexed.size !== docs.length) return false
  for (const doc of docs) {
    const file = indexed.get(doc.path)
    if (!file || file.mtime !== doc.mtime || file.size !== doc.size) return false
  }
  return true
}

export async function createEmbedder(options: {
  readonly cacheRoot: string
  readonly model?: string
  readonly allowRemote?: boolean
  readonly semantic?: boolean
}): Promise<{ embedder: Embedder; warning?: string }> {
  if (options.semantic === false) return { embedder: lexicalEmbedder() }
  try {
    const embedder = await transformersEmbedder({
      cacheRoot: options.cacheRoot,
      model: options.model,
      allowRemote: options.allowRemote === true,
    })
    return { embedder }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      embedder: lexicalEmbedder(),
      warning: `Semantic embedding model unavailable (${message}); using lexical vector fallback.`,
    }
  }
}

export async function indexDocuments(options: {
  readonly directory: string
  readonly indexDir: string
  readonly glob?: string
  readonly semantic?: boolean
  readonly downloadModel?: boolean
  readonly cacheRoot: string
  readonly model?: string
  readonly force?: boolean
}): Promise<IndexResult> {
  const docs = await scanDocuments(options.directory, options.glob)
  const existing = options.force ? undefined : await loadIndex(options.indexDir)
  if (
    existing &&
    existing.files.length > 0 &&
    indexFresh(existing, docs) &&
    (options.semantic === false ? existing.provider === "hash" : existing.provider === "transformers")
  ) {
    return {
      index: existing,
      files: existing.files.length,
      chunks: existing.files.reduce((total, file) => total + file.chunks.length, 0),
      provider: existing.provider,
      model: existing.model,
      semantic: existing.provider === "transformers",
    }
  }
  const { embedder, warning } = await createEmbedder({
    cacheRoot: options.cacheRoot,
    model: options.model,
    allowRemote: options.downloadModel === true,
    semantic: options.semantic,
  })
  const index = await buildIndex({ directory: options.directory, glob: options.glob, embedder, model: options.model })
  if (options.indexDir) await saveIndex(options.indexDir, index)
  return {
    index,
    files: index.files.length,
    chunks: index.files.reduce((total, file) => total + file.chunks.length, 0),
    provider: index.provider,
    model: index.model,
    semantic: index.provider === "transformers",
    ...(warning ? { warning } : {}),
  }
}

/**
 * Hybrid search: lexical BM25-like ranking over chunks fused with cosine similarity from the semantic index.
 * Without an index or embeddings, lexical results are returned directly with `mode: "fulltext"`.
 */
export async function search(options: SearchOptions): Promise<SearchResult> {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100))
  const query = options.query.trim()
  if (!query) return { matches: [], count: 0, mode: "fulltext", indexed: false }
  const docs = await scanDocuments(options.directory, options.glob)
  if (docs.length === 0) return { matches: [], count: 0, mode: "fulltext", indexed: false }
  const chunks = chunkDocuments(docs)
  if (chunks.length === 0) return { matches: [], count: 0, mode: "fulltext", indexed: false }

  const lexicalResults = lexicalSearch(chunks, query, Math.max(limit * 2, 40))

  if (options.semantic === false) {
    return {
      matches: lexicalResults.slice(0, limit).map((match) => ({ ...match, source: "fulltext" as const })),
      count: Math.min(limit, lexicalResults.length),
      mode: "fulltext",
      indexed: false,
    }
  }

  let warning: string | undefined
  let index: RagIndex | undefined
  let embedder: Embedder | undefined
  let ranked: Array<{ chunk: RagChunk; score: number }> = []

  try {
    if (options.indexDir) index = await loadIndex(options.indexDir)
    if (index && (options.force || !indexFresh(index, docs))) index = undefined

    if (!index && options.autoIndex !== false && options.indexDir) {
      const cacheRoot = options.cacheRoot ?? path.dirname(path.dirname(options.indexDir))
      const created = await createEmbedder({
        cacheRoot,
        model: options.model,
        allowRemote: options.downloadModel === true,
        semantic: true,
      })
      warning = created.warning
      embedder = created.embedder
      index = await buildIndex({
        directory: options.directory,
        glob: options.glob,
        embedder,
        model: options.model,
      })
      await saveIndex(options.indexDir, index).catch(() => undefined)
    }

    if (index && index.provider !== "transformers") {
      embedder = lexicalEmbedder(index.dimension)
    } else if (index && !embedder) {
      const created = await createEmbedder({
        cacheRoot: options.cacheRoot ?? (options.indexDir ? path.dirname(path.dirname(options.indexDir)) : ""),
        model: index.model,
        allowRemote: options.downloadModel === true,
        semantic: true,
      })
      embedder = created.embedder
      if (embedder.provider !== "transformers") {
        warning = created.warning ?? "Semantic model unavailable; falling back to full-text search."
        embedder = undefined
      }
    }

    if (index && embedder) {
      const queryVector = (await embedder.embed([query]))[0]
      if (queryVector && queryVector.length > 0) {
        ranked = semanticSearch(index, queryVector)
      }
    }
  } catch (error) {
    warning = `Hybrid search unavailable (${error instanceof Error ? error.message : String(error)}); using full-text results.`
    ranked = []
    index = undefined
  }

  if (!index || ranked.length === 0) {
    return {
      matches: lexicalResults.slice(0, limit).map((match) => ({ ...match, source: "fulltext" as const })),
      count: Math.min(limit, lexicalResults.length),
      mode: "fulltext",
      indexed: Boolean(index),
      ...(warning ? { warning } : {}),
    }
  }

  const fused = reciprocalRankFusion(lexicalResults, ranked)
  const matches: RagMatch[] = fused.slice(0, limit).map((item) => {
    const text = bestLine(item.chunk, query)
    return {
      path: item.chunk.path,
      line: text.line,
      text: text.text,
      score: Math.round(item.score * 1_000_000) / 1_000_000,
      source: item.source,
      chunk: truncate(item.chunk.text.replaceAll(/\s+/gu, " ").trim(), 500),
    }
  })
  return {
    matches,
    count: matches.length,
    mode: "hybrid",
    provider: index.provider,
    model: index.model,
    indexed: true,
    ...(warning ? { warning } : {}),
  }
}

function lexicalSearch(chunks: ReadonlyArray<RagChunk>, query: string, limit: number) {
  const queryTokens = tokenize(query)
  if (queryTokens.length === 0) return [] as RagMatch[]
  const queryPhrase = query.toLowerCase()
  const documentFrequency = new Map<string, number>()
  const chunkTokens = chunks.map((chunk) => {
    const tokens = tokenize(chunk.text)
    const counts = new Map<string, number>()
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
    for (const token of counts.keys()) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1)
    return counts
  })
  const uniqueQuery = [...new Set(queryTokens)]
  const scored = chunks.map((chunk, index) => {
    const counts = chunkTokens[index] ?? new Map<string, number>()
    let score = 0
    let matched = 0
    for (const token of uniqueQuery) {
      const tf = counts.get(token) ?? 0
      if (tf === 0) continue
      matched += 1
      const df = documentFrequency.get(token) ?? 1
      const idf = Math.log(1 + (chunks.length + 1) / (df + 0.5))
      score += idf * (1 + Math.log(tf))
    }
    if (matched === 0) return { chunk, score: 0 }
    const coverage = matched / uniqueQuery.length
    score *= 0.5 + coverage
    const lower = chunk.text.toLowerCase()
    if (lower.includes(queryPhrase)) score += 3 + Math.min(2, occurrences(lower, queryPhrase))
    return { chunk, score }
  })
  scored.sort((a, b) => b.score - a.score || a.chunk.path.localeCompare(b.chunk.path) || a.chunk.startLine - b.chunk.startLine)
  return scored
    .filter((item) => item.score > 0)
    .slice(0, limit)
    .map((item) => {
      const best = bestLine(item.chunk, query)
      return {
        path: item.chunk.path,
        line: best.line,
        text: best.text,
        score: Math.round(item.score * 1000) / 1000,
        source: "fulltext" as const,
      }
    })
}

function occurrences(haystack: string, needle: string) {
  let count = 0
  let from = 0
  while (count < 8) {
    const index = haystack.indexOf(needle, from)
    if (index === -1) break
    count += 1
    from = index + needle.length
  }
  return count
}

function bestLine(chunk: RagChunk, query: string) {
  const phrase = query.toLowerCase()
  const tokens = tokenize(query)
  const lines = chunk.text.split("\n")
  let bestIndex = 0
  let bestScore = 0
  for (let i = 0; i < lines.length; i++) {
    const lower = (lines[i] ?? "").toLowerCase()
    let score = lower.includes(phrase) ? 100 : 0
    for (const token of tokens) if (lower.includes(token)) score += 1
    if (score > bestScore) {
      bestScore = score
      bestIndex = i
    }
  }
  const raw = lines[bestIndex] ?? ""
  return {
    line: chunk.startLine + bestIndex,
    text: truncate(raw.trim().replaceAll(/\s+/gu, " "), 300),
  }
}

function semanticSearch(index: RagIndex, queryVector: ReadonlyArray<number>) {
  const scored: Array<{ chunk: RagChunk; score: number }> = []
  for (const file of index.files) {
    for (const stored of file.chunks) {
      const similarity = cosine(queryVector, dequantize(stored))
      if (similarity <= 0) continue
      scored.push({ chunk: stored, score: similarity })
    }
  }
  scored.sort((a, b) => b.score - a.score || a.chunk.path.localeCompare(b.chunk.path) || a.chunk.startLine - b.chunk.startLine)
  return scored.slice(0, 80)
}

function reciprocalRankFusion(
  lexical: ReadonlyArray<RagMatch>,
  semantic: ReadonlyArray<{ chunk: RagChunk; score: number }>,
) {
  const k = 60
  const entries = new Map<
    string,
    { chunk: RagChunk; score: number; lexical: boolean; semantic: boolean; lexicalRank?: number }
  >()
  const keyOf = (chunk: Pick<RagChunk, "path" | "startLine" | "endLine">) =>
    `${chunk.path}:${chunk.startLine}:${chunk.endLine}`
  const lexicalChunkByResult = new Map<string, RagChunk>()
  for (const match of lexical) {
    // Lexical results only carry the matched line; reconstruct a synthetic key by matching line range below.
    lexicalChunkByResult.set(`${match.path}\u0000${match.line}`, {
      path: match.path,
      startLine: match.line,
      endLine: match.line,
      text: match.text,
    })
  }
  const allChunks = [...semantic.map((item) => item.chunk)]
  // Attach lexical ranks to semantic chunks when the matched line lies in the chunk range; fall back to line match.
  for (let rank = 0; rank < lexical.length; rank++) {
    const match = lexical[rank]
    if (!match) continue
    const chunk =
      allChunks.find(
        (candidate) =>
          candidate.path === match.path && candidate.startLine <= match.line && candidate.endLine >= match.line,
      ) ?? lexicalChunkByResult.get(`${match.path}\u0000${match.line}`)
    if (!chunk) continue
    const key = keyOf(chunk)
    const entry = entries.get(key) ?? { chunk, score: 0, lexical: false, semantic: false }
    entry.lexical = true
    entry.lexicalRank = rank
    entry.score += 1 / (k + rank + 1)
    entries.set(key, entry)
  }
  for (let rank = 0; rank < semantic.length; rank++) {
    const item = semantic[rank]
    if (!item) continue
    const key = keyOf(item.chunk)
    const entry = entries.get(key) ?? { chunk: item.chunk, score: 0, lexical: false, semantic: false }
    entry.semantic = true
    entry.score += 1 / (k + rank + 1)
    entries.set(key, entry)
  }
  // Emit lexical-only chunks too (their synthetic single-line chunk is acceptable when no semantic match exists).
  for (const match of lexical) {
    const existing = [...entries.values()].some(
      (entry) =>
        entry.chunk.path === match.path && entry.chunk.startLine <= match.line && entry.chunk.endLine >= match.line,
    )
    if (existing) continue
    const chunk = {
      path: match.path,
      startLine: match.line,
      endLine: match.line,
      text: match.text,
    }
    const key = keyOf(chunk)
    if (entries.has(key)) continue
    entries.set(key, { chunk, score: 1 / (k + 60), lexical: true, semantic: false })
  }
  return [...entries.values()]
    .map((entry) => ({
      chunk: entry.chunk,
      score: entry.score,
      source: (entry.lexical && entry.semantic ? "hybrid" : entry.semantic ? "semantic" : "fulltext") as MatchSource,
    }))
    .toSorted((a, b) => b.score - a.score || a.chunk.path.localeCompare(b.chunk.path) || a.chunk.startLine - b.chunk.startLine)
}

function truncate(value: string, length: number) {
  if (value.length <= length) return value
  return `${value.slice(0, Math.max(0, length - 1))}…`
}

export function indexStats(index: RagIndex) {
  return {
    files: index.files.length,
    chunks: index.files.reduce((total, file) => total + file.chunks.length, 0),
    provider: index.provider,
    model: index.model,
    dimension: index.dimension,
    created: index.created,
  }
}

/** Exposed for tests and CLI status: list candidate document paths without reading contents. */
export async function listDocumentPaths(directory: string, pattern = "**/*") {
  return (await scanDocuments(directory, pattern, { maxFileBytes: 1 })).map((doc) => doc.path)
}

