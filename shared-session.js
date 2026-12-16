// Cross-project shared chat registry. Ported from the fork's core/src/shared-session.ts.
// A shared session stays owned by the project that created it; any project can list it and open
// its transcript read-only. The registry lives in the user's config, not in a repository.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"

const MAX_SHARED = 1_000

export function sharedSessionsPath(configRoot) {
  return path.join(configRoot, "state", "shared-sessions.json")
}

export async function readSharedSessions(configRoot) {
  try {
    const text = await readFile(sharedSessionsPath(configRoot), "utf8")
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) return []
    return parsed.map(decode).filter(Boolean).sort((a, b) => b.sharedAt - a.sharedAt)
  } catch {
    return []
  }
}

export async function writeSharedSessions(configRoot, sessions) {
  const target = sharedSessionsPath(configRoot)
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify(sessions.slice(0, MAX_SHARED), null, 2) + "\n", "utf8")
  await rename(temporary, target)
}

export async function shareSession(configRoot, input) {
  const sessionID = typeof input.sessionID === "string" ? input.sessionID.trim() : ""
  if (!sessionID) throw new Error("A session id is required to share a session.")
  const existing = await readSharedSessions(configRoot)
  const previous = existing.find((session) => session.sessionID === sessionID)
  const next = {
    sessionID,
    title: clean(input.title) ?? previous?.title ?? sessionID,
    projectID: clean(input.projectID) ?? previous?.projectID ?? "",
    projectName: clean(input.projectName) ?? previous?.projectName ?? "",
    directory: clean(input.directory) ?? previous?.directory ?? "",
    sharedAt: previous?.sharedAt ?? Date.now(),
  }
  await writeSharedSessions(configRoot, [next, ...existing.filter((session) => session.sessionID !== sessionID)])
  return next
}

export async function unshareSession(configRoot, sessionID) {
  const session = typeof sessionID === "string" ? sessionID.trim() : ""
  if (!session) return false
  const existing = await readSharedSessions(configRoot)
  const remaining = existing.filter((entry) => entry.sessionID !== session)
  if (remaining.length === existing.length) return false
  await writeSharedSessions(configRoot, remaining)
  return true
}

function clean(value) {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed.slice(0, 500)
}

function decode(value) {
  if (!value || typeof value !== "object") return undefined
  const record = value
  if (typeof record.sessionID !== "string" || record.sessionID.length === 0) return undefined
  return {
    sessionID: record.sessionID,
    title: typeof record.title === "string" && record.title.length > 0 ? record.title : record.sessionID,
    projectID: typeof record.projectID === "string" ? record.projectID : "",
    projectName: typeof record.projectName === "string" ? record.projectName : "",
    directory: typeof record.directory === "string" ? record.directory : "",
    sharedAt: typeof record.sharedAt === "number" && Number.isFinite(record.sharedAt) ? record.sharedAt : 0,
  }
}
