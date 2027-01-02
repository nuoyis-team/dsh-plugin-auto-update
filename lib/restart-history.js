/**
 * dsh-plugin-auto-update — persistent restart history for the panel.
 *
 * Every restart this plugin starts (manual update completion, scheduled idle
 * window, or the developer "restart test" button) is stamped here before the
 * helper stops the process, so the next DSH launch can show exactly when and
 * why it restarted. Records are kept oldest first and capped like update
 * history; writes are serialized and atomic.
 *
 * Existing `kind:"restart", action:"helper-started"` lines in the update log
 * are imported once, so restarts from before this file existed still show up.
 */

import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { dirname } from "node:path"

import { expandHome } from "./paths.js"

/** Where restart records live unless overridden. */
export const DEFAULT_RESTART_HISTORY_PATH = "~/.dsh/plugin-auto-update-restarts.json"

/** How many restart records are kept. */
export const RESTART_HISTORY_LIMIT = 200

/** Restart triggers the panel understands. */
export const RESTART_MODES = ["auto", "manual", "test"]

/** Format version of the stored document. */
export const RESTART_HISTORY_VERSION = 1

/** Whether a stored value is a usable restart record. */
export function isRestartRecord(value) {
  return value !== null
    && typeof value === "object"
    && typeof value.at === "string"
    && typeof value.mode === "string"
    && RESTART_MODES.includes(value.mode)
    && Array.isArray(value.plugins)
    && value.plugins.every((name) => typeof name === "string")
    && (value.status === "started" || value.status === "failed")
}

/** The document a stored file holds, whether or not anything was stored yet. */
export function emptyRestartHistoryDocument() {
  return { version: RESTART_HISTORY_VERSION, records: [] }
}

/** Read the stored document; a missing or corrupt file reads as empty. */
export async function readRestartHistoryDocument(path = DEFAULT_RESTART_HISTORY_PATH) {
  const target = expandHome(path)
  let text
  try {
    text = await readFile(target, "utf8")
  } catch {
    return emptyRestartHistoryDocument()
  }
  try {
    const parsed = JSON.parse(text)
    const records = Array.isArray(parsed?.records) ? parsed.records.filter(isRestartRecord) : []
    return { version: RESTART_HISTORY_VERSION, records }
  } catch {
    return emptyRestartHistoryDocument()
  }
}

/** One writer at a time for this file, like the update history store. */
let writeQueue = Promise.resolve()

function serialized(task) {
  const run = writeQueue.then(task, task)
  writeQueue = run.then(() => {}, () => {})
  return run
}

async function writeRestartDocument(path, document) {
  const target = expandHome(path)
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, "utf8")
  try {
    await rename(temporary, target)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

/**
 * Import helper-started restart events from the update log.
 * Tolerates raw/corrupt lines and ignores every non-restart event.
 */
export function restartRecordsFromLogText(text) {
  const records = []
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === "") continue
    let entry
    try {
      entry = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (entry === null || typeof entry !== "object") continue
    if (entry.kind !== "restart" || entry.action !== "helper-started") continue
    if (typeof entry.at !== "string" || entry.at === "") continue
    const mode = entry.mode === "manual" ? "manual" : entry.mode === "test" ? "test" : "auto"
    const plugins = (Array.isArray(entry.plugins) ? entry.plugins : []).filter((name) => typeof name === "string")
    records.push({ at: entry.at, mode, plugins, status: "started", imported: true })
  }
  return records
}

function sameRestartNear(a, b) {
  if (a.mode !== b.mode) return false
  if (a.plugins.join("\u0000") !== b.plugins.join("\u0000")) return false
  const left = Date.parse(a.at)
  const right = Date.parse(b.at)
  if (!Number.isFinite(left) || !Number.isFinite(right)) return a.at === b.at
  return Math.abs(left - right) < 60_000
}

function sortRestarts(records) {
  return records
    .map((record, index) => ({ record, index }))
    .sort((a, b) => {
      const left = Date.parse(a.record.at)
      const right = Date.parse(b.record.at)
      const aOk = Number.isFinite(left)
      const bOk = Number.isFinite(right)
      if (aOk && bOk && left !== right) return left - right
      if (aOk !== bOk) return aOk ? -1 : 1
      return a.index - b.index
    })
    .map((item) => item.record)
}

function cleanRecord(record) {
  if (record === null || typeof record !== "object") return null
  const plugins = (Array.isArray(record.plugins) ? record.plugins : []).filter((name) => typeof name === "string")
  const mode = record.mode === "manual" ? "manual" : record.mode === "test" ? "test" : "auto"
  const clean = {
    at: typeof record.at === "string" && record.at !== "" ? record.at : new Date().toISOString(),
    mode,
    plugins,
    status: record.status === "failed" ? "failed" : "started",
  }
  if (typeof record.error === "string" && record.error !== "") clean.error = record.error
  if (typeof record.helperPid === "number" && Number.isFinite(record.helperPid)) clean.helperPid = record.helperPid
  if (record.imported === true) clean.imported = true
  return clean
}

/** Append one restart record, keeping the newest `limit` records. */
export async function appendRestartRecord(path, record, options = {}) {
  const addition = cleanRecord(record)
  if (addition === null) return false
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit)) : RESTART_HISTORY_LIMIT
  return serialized(async () => {
    const document = await readRestartHistoryDocument(path)
    const records = sortRestarts([...document.records, addition]).slice(-limit)
    await writeRestartDocument(path, { version: RESTART_HISTORY_VERSION, records })
    return true
  })
}

/**
 * Merge helper-started events from the update log into the restart history.
 * Uses a 60-second proximity check so a restart we already recorded (its `at`
 * is a few milliseconds before the log line) is not imported a second time.
 */
export async function syncRestartHistoryFromLog(options = {}) {
  const logPath = options.logPath
  const historyPath = options.historyPath ?? DEFAULT_RESTART_HISTORY_PATH
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit)) : RESTART_HISTORY_LIMIT
  if (typeof logPath !== "string" || logPath === "") return 0
  let text
  try {
    text = await readFile(expandHome(logPath), "utf8")
  } catch {
    return 0
  }
  const imported = restartRecordsFromLogText(text)
  if (imported.length === 0) return 0
  return serialized(async () => {
    const document = await readRestartHistoryDocument(historyPath)
    const merged = [...document.records]
    let added = 0
    for (const record of imported) {
      if (merged.some((existing) => sameRestartNear(existing, record))) continue
      merged.push(record)
      added += 1
    }
    if (added === 0) return 0
    const records = sortRestarts(merged).slice(-limit)
    await writeRestartDocument(historyPath, { version: RESTART_HISTORY_VERSION, records })
    return added
  })
}
