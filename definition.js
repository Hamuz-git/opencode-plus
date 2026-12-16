// Portable RPC contract shared by the server plugin, the TUI plugin and the desktop GUI plugin.
// JSON Schema is a valid portable value schema in OpenCode V2, so this file has no runtime imports.

const scope = { type: "string", enum: ["global", "project"] }

const fact = {
  type: "object",
  properties: {
    id: { type: "string" },
    scope,
    category: { type: "string" },
    fact: { type: "string" },
    updated: { type: "number" },
    version: { type: "integer" },
  },
  required: ["id", "scope", "category", "fact", "updated", "version"],
}

const project = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    description: { type: "string" },
    directory: { type: "string" },
    canonical: { type: "string" },
  },
  required: ["id", "name", "directory", "canonical"],
}

const sharedSession = {
  type: "object",
  properties: {
    sessionID: { type: "string" },
    title: { type: "string" },
    projectID: { type: "string" },
    projectName: { type: "string" },
    directory: { type: "string" },
    sharedAt: { type: "number" },
  },
  required: ["sessionID", "title", "projectID", "projectName", "directory", "sharedAt"],
}

const docMatch = {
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

const empty = { type: "object", properties: {} }
const rejected = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
}

export const definition = {
  id: "opencode.memory",
  methods: {
    list: {
      input: { type: "object", properties: { scope } },
      output: {
        type: "object",
        properties: { facts: { type: "array", items: fact }, project },
        required: ["facts", "project"],
      },
      errors: { rejected },
    },
    delete: {
      input: { type: "object", properties: { scope, id: { type: "string" }, requested: { type: "boolean" } }, required: ["scope", "id", "requested"] },
      output: { type: "object", properties: { id: { type: "string" }, scope, fact: { type: "string" } }, required: ["id", "scope", "fact"] },
      errors: { rejected },
    },
    searchDocs: {
      input: {
        type: "object",
        properties: {
          query: { type: "string" },
          glob: { type: "string" },
          limit: { type: "integer" },
          semantic: { type: "boolean" },
          downloadModel: { type: "boolean" },
        },
        required: ["query"],
      },
      output: {
        type: "object",
        properties: {
          matches: { type: "array", items: docMatch },
          count: { type: "integer" },
          mode: { type: "string" },
          provider: { type: "string" },
          model: { type: "string" },
          indexed: { type: "boolean" },
          warning: { type: "string" },
        },
        required: ["matches", "count"],
      },
      errors: { rejected },
    },
    indexDocs: {
      input: { type: "object", properties: { glob: { type: "string" }, semantic: { type: "boolean" }, force: { type: "boolean" } } },
      output: {
        type: "object",
        properties: {
          files: { type: "integer" },
          chunks: { type: "integer" },
          provider: { type: "string" },
          model: { type: "string" },
          semantic: { type: "boolean" },
          warning: { type: "string" },
        },
        required: ["files", "chunks", "provider", "model", "semantic"],
      },
      errors: { rejected },
    },
    docsStatus: {
      input: empty,
      output: {
        type: "object",
        properties: {
          indexed: { type: "boolean" },
          directory: { type: "string" },
          files: { type: "integer" },
          chunks: { type: "integer" },
          provider: { type: "string" },
          model: { type: "string" },
          dimension: { type: "integer" },
          created: { type: "number" },
          semantic: { type: "boolean" },
        },
        required: ["indexed", "directory", "files", "chunks"],
      },
      errors: { rejected },
    },
    sharedSessions: {
      input: empty,
      output: { type: "object", properties: { sessions: { type: "array", items: sharedSession } }, required: ["sessions"] },
    },
    shareSession: {
      input: { type: "object", properties: { sessionID: { type: "string" }, title: { type: "string" } }, required: ["sessionID"] },
      output: sharedSession,
      errors: { rejected },
    },
    unshareSession: {
      input: { type: "object", properties: { sessionID: { type: "string" } }, required: ["sessionID"] },
      output: { type: "object", properties: { removed: { type: "boolean" } }, required: ["removed"] },
    },
  },
  events: {},
}
