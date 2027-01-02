/**
 * dsh-plugin-auto-update — live execution log reader for the developer panel.
 *
 * Combines the append-only update log (JSON lines) with the relaunch helper's
 * plain-text log into one newest-first list of short, readable entries. Only
 * the tail of each file is read, so a large log never has to be loaded whole.
 */

import { open, stat } from "node:fs/promises"

import { expandHome } from "./paths.js"

/** How many tail bytes are read from each file at most. */
const TAIL_BYTES = 512 * 1024
const DEFAULT_LINES = 120
const MAX_LINES = 500

/** Read up to the last `maxBytes` of a UTF-8 text file; empty when unreadable. */
export async function readTailText(path, maxBytes = TAIL_BYTES) {
  if (typeof path !== "string" || path === "") return ""
  const target = expandHome(path)
  let info
  try {
    info = await stat(target)
  } catch {
    return ""
  }
  if (!info.isFile() || info.size === 0) return ""
  const start = Math.max(0, info.size - maxBytes)
  const length = Math.min(maxBytes, info.size - start)
  let handle
  try {
    handle = await open(target, "r")
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, start)
    let text = buffer.subarray(0, bytesRead).toString("utf8")
    if (start > 0) {
      const newline = text.indexOf("\n")
      if (newline >= 0) text = text.slice(newline + 1)
    }
    return text
  } catch {
    return ""
  } finally {
    await handle?.close().catch(() => {})
  }
}

/** One-line human summary for an update log event. */
export function formatUpdateEntry(entry) {
  if (entry === null || typeof entry !== "object") return String(entry)
  const kind = typeof entry.kind === "string" ? entry.kind : "log"
  const action = typeof entry.action === "string" ? ` ${entry.action}` : ""
  if (kind === "cycle") {
    const decisions = Array.isArray(entry.decisions) ? entry.decisions : []
    const count = (name) => decisions.filter((item) => item?.action === name).length
    const names = (names) => decisions
      .filter((item) => names.includes(item?.action))
      .map((item) => (typeof item.name === "string" ? item.name : "?"))
    let text = `cycle${entry.manual === true ? " manual" : ""}: updated=${count("updated")} failed=${count("failed")} error=${count("error")} would-update=${count("would-update")} current=${count("current")}`
    const updated = names(["updated"])
    const problems = names(["failed", "error"])
    if (updated.length > 0) text += ` | updated: ${updated.join(", ")}`
    if (problems.length > 0) text += ` | problems: ${problems.join(", ")}`
    if (typeof entry.error === "string" && entry.error !== "") text += ` | error: ${entry.error}`
    return text
  }
  if (kind === "plugin-started") return `plugin-started pid=${String(entry.pid ?? "?")} platform=${String(entry.platform ?? "?")}`
  if (kind === "schedule") {
    return `schedule enabled=${String(entry.enabled)} mode=${String(entry.mode ?? "?")}${typeof entry.nextAt === "string" ? ` nextAt=${entry.nextAt}` : ""}${typeof entry.error === "string" ? ` error=${entry.error}` : ""}`
  }
  if (kind === "recovery") {
    return `recovery ${String(entry.plugin ?? "?")} action=${String(entry.action ?? "?")} ok=${String(entry.ok)}${entry.forcedStop === true ? " forcedStop" : ""}${typeof entry.observedVersion === "string" ? ` observed=${entry.observedVersion}` : ""}${typeof entry.error === "string" ? ` error=${entry.error}` : ""}`
  }
  if (kind === "force-stop") {
    return `force-stop ${String(entry.plugin ?? "?")} action=${String(entry.action ?? "?")}${typeof entry.error === "string" ? ` error=${entry.error}` : ""}`
  }
  if (kind === "restart") {
    const plugins = Array.isArray(entry.plugins) && entry.plugins.length > 0 ? ` plugins=${entry.plugins.join(",")}` : ""
    return `restart${action} mode=${String(entry.mode ?? "?")}${plugins}${typeof entry.error === "string" ? ` error=${entry.error}` : ""}${typeof entry.helperPid === "number" ? ` helperPid=${entry.helperPid}` : ""}`
  }
  const rest = { ...entry }
  delete rest.at
  const text = JSON.stringify(rest)
  return `${kind}${action}${text === "{}" ? "" : ` ${text}`}`
}

/** Parse update-log JSON lines into normalized entries; unreadable lines stay as text. */
export function parseUpdateLog(text) {
  const entries = []
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === "") continue
    let parsed
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      entries.push({ source: "update", at: "", text: trimmed })
      continue
    }
    if (parsed === null || typeof parsed !== "object") continue
    entries.push({
      source: "update",
      at: typeof parsed.at === "string" ? parsed.at : "",
      text: formatUpdateEntry(parsed),
    })
  }
  return entries
}

/** Parse the helper's plain-text log (`<ISO time> <message>`). */
export function parseHelperLog(text) {
  const entries = []
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === "") continue
    const match = /^(\d{4}-\d{2}-\d{2}T\S+)\s+(.*)$/.exec(trimmed)
    if (match !== null) entries.push({ source: "helper", at: match[1], text: match[2] })
    else entries.push({ source: "helper", at: "", text: trimmed })
  }
  return entries
}

/** Clamp a `lines` query value into a sane page size. */
export function normalizeLogLines(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_LINES
  return Math.min(MAX_LINES, Math.max(1, Math.trunc(number)))
}

/** Read both logs, merge them newest-first, and return at most `lines` entries. */
export async function readRuntimeLogs(options = {}) {
  const lines = normalizeLogLines(options.lines)
  const updateLogPath = options.updateLogPath
  const helperLogPath = options.helperLogPath
  const [updateText, helperText] = await Promise.all([
    readTailText(updateLogPath),
    readTailText(helperLogPath),
  ])
  const all = [...parseUpdateLog(updateText), ...parseHelperLog(helperText)]
    .map((entry, index) => ({ entry, index }))
  all.sort((left, right) => {
    const a = left.entry.at
    const b = right.entry.at
    if (a !== "" && b !== "") {
      const order = b.localeCompare(a)
      if (order !== 0) return order
    } else if (a !== "") {
      return -1
    } else if (b !== "") {
      return 1
    }
    return right.index - left.index
  })
  return {
    entries: all.slice(0, lines).map((item) => item.entry),
    files: {
      update: typeof updateLogPath === "string" ? expandHome(updateLogPath) : "",
      helper: typeof helperLogPath === "string" ? expandHome(helperLogPath) : "",
    },
  }
}
