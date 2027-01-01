/**
 * dsh-plugin-auto-update
 *
 * Host half only: keep selected plugin bundles on their newest compatible
 * release, without going through "uninstall, reinstall, done by hand".
 *
 * Design notes
 *
 * - Updates go through the running profile's own `pluginManager` service
 *   (`listBundles` / `removeBundle` / `installBundle`). That service owns the
 *   profile write lock, the pnpm run, the bundle-patch check and the HMR
 *   recompose, so this plugin never touches `package.json` or `node_modules`
 *   itself. If the service is missing (a headless profile), the plugin does
 *   nothing at all.
 * - Nothing is updated unless the user switched it on AND named the package:
 *   `packages: ["*"]` means every registry-installed bundle, an explicit list
 *   means exactly those. Local `link:` / `file:` installs are never touched.
 * - Pinned installs stay pinned. A dependency recorded as an exact version
 *   (`"1.2.3"`) is left alone, because the person who wrote it chose a pin; a
 *   range (`^1.2.3`, `~1.2.3`, `*`) is what this plugin advances.
 * - The settings file is re-read on every cycle, so editing
 *   `~/.dsh/plugin-auto-update.json` takes effect without a restart.
 * - Replacing a host half needs a restart to take effect; the cycle reports
 *   `restartRequired` and the desktop decides when to run it. A renderer half
 *   is picked up by HMR on its own.
 * - Two records, two jobs. The append-only log under `logPath` answers "what
 *   did this plugin do at 03:12"; the capped history document under
 *   `historyPath` is what the panel lists, so the page never parses a log that
 *   grows forever.
 */

import { appendFile, mkdir } from "node:fs/promises"
import { dirname } from "node:path"

import {
  DEFAULT_HISTORY_PATH,
  appendHistory,
  clearHistory,
  historyRecordsOf,
  readHistoryDocument,
} from "./history.js"
import { expandHome } from "./paths.js"
import {
  JOURNAL_FILENAME,
  clearJournal,
  diskVersion,
  executeRecovery,
  journalPathFor,
  newUpdateRecord,
  readJournal,
  readProfileManifest,
  recoveryPlan,
  withPhase,
  writeJournal,
} from "./journal.js"

export * from "./history.js"
export { expandHome } from "./paths.js"
export * from "./journal.js"

/** Where the quick panel's entries appear: sidebar + settings button, sidebar only, or settings only. */
export const ENTRY_LOCATIONS = ["both", "sidebar", "settings"]
export const DEFAULT_ENTRY_LOCATION = "both"

/** Normalize a stored entry placement; unknown values fall back to the default. */
export function normalizeEntryLocation(value) {
  return ENTRY_LOCATIONS.includes(value) ? value : DEFAULT_ENTRY_LOCATION
}

/** Defaults written to the settings file the first time the plugin runs. */
export const DEFAULTS = {
  /** Advanced kill switch, hidden from the panel; the bundle switch is the visible one. */
  enabled: true,
  /** Entry placement: "both" (sidebar + settings quick-open), "sidebar" only, or "settings" only. */
  entryLocation: DEFAULT_ENTRY_LOCATION,
  /** Restart DSH after an update that needs a restart (manual: at once; scheduled: when idle). */
  autoRestart: false,
  /** Bumped by the panel's check-now button; its write is what starts a cycle. */
  trigger: 0,
  /** `["*"]` = every registry-installed bundle; otherwise an allowlist of package names. */
  packages: ["*"],
  /** A newer major is offered only when this is true. */
  allowMajor: false,
  /** `1.0.0-rc.1` is offered only when this is true. */
  allowPrerelease: false,
  /** How often to look, in hours. */
  intervalHours: 6,
  /** Optional five-field crontab (host local time); when set it decides when to look instead of intervalHours. */
  cron: "",
  /** First look after this many minutes, so startup is not disturbed. */
  initialDelayMinutes: 1,
  /** Log what would happen without changing anything. */
  dryRun: false,
  /** Stop after this many updates in one cycle. */
  maxUpdatesPerRun: 5,
  /** Registry used to look up the newest version. */
  registry: "https://registry.npmjs.org",
  /** Per-request timeout for the registry lookup. */
  timeoutMs: 20000,
  /** Where the log lives. */
  logPath: "~/.dsh/plugin-auto-update.log",
  /** Where the panel's update history lives: one small JSON document. */
  historyPath: DEFAULT_HISTORY_PATH,
  /** How many history records to keep. */
  historyLimit: 200,
}

const PLUGIN_LOG_LIMIT = 4000

/**
 * Parse `X.Y.Z[-prerelease][+build]`.
 * @returns {{major:number, minor:number, patch:number, prerelease:string}|null}
 */
export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    String(value ?? "").trim(),
  )
  if (match === null) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
  }
}

/** Compare two release identifiers; numeric segments compare as numbers. */
function comparePrerelease(left, right) {
  if (left === right) return 0
  if (left === "") return 1
  if (right === "") return -1
  const a = left.split(".")
  const b = right.split(".")
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const one = a[index]
    const two = b[index]
    if (one === undefined) return -1
    if (two === undefined) return 1
    const numericOne = /^\d+$/.test(one)
    const numericTwo = /^\d+$/.test(two)
    if (numericOne && numericTwo) {
      const difference = Number(one) - Number(two)
      if (difference !== 0) return difference < 0 ? -1 : 1
      continue
    }
    if (numericOne !== numericTwo) return numericOne ? -1 : 1
    if (one !== two) return one < two ? -1 : 1
  }
  return 0
}

/**
 * Compare two versions the way semver orders releases.
 * @returns {-1|0|1} negative when `left` is older.
 */
export function compareVersions(left, right) {
  const a = typeof left === "string" ? parseVersion(left) : left
  const b = typeof right === "string" ? parseVersion(right) : right
  if (a === null || b === null) return 0
  for (const field of ["major", "minor", "patch"]) {
    if (a[field] !== b[field]) return a[field] < b[field] ? -1 : 1
  }
  return comparePrerelease(a.prerelease, b.prerelease)
}

/**
 * Whether `latest` is an update this configuration accepts for `installed`.
 * @param {string} installed Version currently on disk.
 * @param {string} latest Version offered by the registry.
 * @param {{allowMajor?:boolean, allowPrerelease?:boolean}} policy
 */
export function acceptsUpdate(installed, latest, policy = {}) {
  const current = parseVersion(installed)
  const next = parseVersion(latest)
  if (current === null || next === null) return false
  if (compareVersions(current, next) >= 0) return false
  if (next.prerelease !== "" && policy.allowPrerelease !== true) return false
  if (current.prerelease === "" && next.major !== current.major && policy.allowMajor !== true) return false
  return true
}

/** A dependency value that names a mutable range rather than a pin or a local path. */
export function isFloatingSpec(spec) {
  const text = String(spec ?? "").trim()
  if (text === "") return false
  if (/^(link|file|workspace|portal|git|github|https?):/.test(text)) return false
  // Path specs point at a checkout, whose version is whatever that checkout says.
  if (/^\.{1,2}\//.test(text) || text.startsWith("/") || text.startsWith("~/")) return false
  if (/^(npm|jsr):/.test(text)) return true
  // `1.2.3` / `=1.2.3` are pins; `^1.2.3`, `~1.2.3`, `>=1`, `*`, `latest` are ranges.
  return !/^=?v?\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(text)
}

/**
 * Pick the bundles worth looking at: installed through the profile, version
 * known, no manager error, not a local path, and named by the allowlist.
 */
export function selectCandidates(bundles, packages) {
  const allow = Array.isArray(packages) ? packages : ["*"]
  const everything = allow.includes("*")
  return (bundles ?? []).filter((bundle) => {
    if (bundle === null || typeof bundle !== "object") return false
    if (bundle.availability !== "profile") return false
    if (bundle.installed !== true) return false
    if (typeof bundle.name !== "string" || typeof bundle.version !== "string") return false
    if (bundle.error !== undefined) return false
    if (!isFloatingSpec(bundle.source)) return false
    return everything || allow.includes(bundle.name)
  })
}

/** Read the newest published version of one package. */
export async function newestVersion(registry, name, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs
  if (typeof fetchImpl !== "function") return { error: "fetch is unavailable" }
  const base = String(registry ?? DEFAULTS.registry).replace(/\/+$/, "")
  const encoded = name.startsWith("@") ? name.replace("/", "%2F") : encodeURIComponent(name)
  const url = `${base}/${encoded}/latest`
  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.ok !== true) return { error: `registry answered ${String(response.status)}` }
    const body = await response.json()
    if (typeof body?.version !== "string") return { error: "registry answer has no version" }
    return { version: body.version }
  } catch (error) {
    return { error: String(error?.message ?? error) }
  }
}

/** Merge the stored settings over the defaults, ignoring unknown keys. */
export function resolveSettings(stored) {
  const resolved = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS)) {
    const value = stored?.[key]
    if (value === undefined) continue
    if (Array.isArray(DEFAULTS[key])) {
      if (Array.isArray(value) && value.every((item) => typeof item === "string")) resolved[key] = value
      continue
    }
    if (typeof DEFAULTS[key] === "number") {
      if (typeof value === "number" && Number.isFinite(value)) resolved[key] = value
      continue
    }
    if (typeof DEFAULTS[key] === "boolean") {
      if (typeof value === "boolean") resolved[key] = value
      continue
    }
    if (key === "entryLocation") {
      if (ENTRY_LOCATIONS.includes(value)) resolved[key] = value
      continue
    }
    if (typeof value === "string" && value !== "") resolved[key] = value
  }
  return resolved
}

/** One line per action, JSON so it stays greppable. */
export async function appendLog(path, entry) {
  const target = expandHome(path)
  await mkdir(dirname(target), { recursive: true })
  await appendFile(target, `${JSON.stringify(entry)}\n`, "utf8")
}

/** One line naming a refused step, with the manager's own detail when it has one. */
function failureText(prefix, outcome) {
  return outcome.diagnostic === undefined
    ? `${prefix}: ${outcome.reason}`
    : `${prefix}: ${outcome.reason} — ${outcome.diagnostic}`
}

/**
 * Turn a plugin manager diagnostic into something a person can act on.
 *
 * pnpm puts its real failure (`[EPERM] EPERM: operation not permitted, rename
 * '…package.json.…' -> '…package.json'`, `ERR_PNPM_*`, …) after a wall of
 * `Progress:` and `? Verifying …` lines. Keeping the first 200 characters of
 * that output kept only the progress noise, so a failed update never told the
 * user what actually went wrong. Pick the error lines first, drop progress
 * lines, and only then cap the result.
 *
 * @param {unknown} text the manager's `diagnostic`
 * @param {number} [limit] maximum characters returned
 * @returns {string|undefined}
 */
export function readableDiagnostic(text, limit = 400) {
  if (typeof text !== "string") return undefined
  const cleaned = text.replace(/\x1b\[[0-9;]*m/g, "")
  const lines = cleaned.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line !== "")
  if (lines.length === 0) return undefined
  // pnpm's non-error chatter. Kept out of the fallback so a plain diagnostic
  // that merely has no `ERR_` marker still reads as its own message.
  const noise = /^(Progress:|Packages: |\+{3,}|-{3,}|\[?[+-]{2,}\]?$|\? Verifying |[✓✔] Lockfile |\[WARN\] |Run "pnpm |Added \d+ entr(?:y|ies) to minimumReleaseAgeExclude|dependencies:$|[+-] \S+ \S+$|Done in )/
  // Progress bars such as `+++++++++---------` or `+` carry no meaning.
  const bar = /^[+\-]+$/
  const errorLine = /ERR_PNPM_|ERR_[A-Z0-9_]+|\bEPERM\b|\bEACCES\b|\bENOENT\b|\bENOSPC\b|\bEBUSY\b|\bEEXIST\b|\[ERROR\]/i
  const errors = lines.filter((line) => errorLine.test(line))
  const meaningful = lines.filter((line) => !noise.test(line) && !bar.test(line))
  let picked = errors.length > 0 ? errors : meaningful.length > 0 ? meaningful : lines
  let joined = picked.join(" | ").replace(/\s+/g, " ").trim()
  if (joined === "") return undefined
  if (joined.length > limit) {
    // A single flattened line may still carry progress text before the error.
    const marker = joined.search(/ERR_PNPM_[A-Z0-9_]+|ERR_[A-Z0-9_]+|\[EPERM\]|EPERM:|\[ERROR\]/i)
    if (marker > 0 && picked.length === 1) joined = joined.slice(marker)
    return joined.length > limit ? `${joined.slice(0, limit - 1)}…` : joined
  }
  return joined
}

/** The outcome of handing the update to the plugin manager. */
function outcomeOf(result, fallback) {
  if (result === null || typeof result !== "object") return { application: fallback }
  if (result.application === "failed") {
    const reason = result.error?.code ?? result.error?.message ?? "unknown"
    // A generic `operation-error` is useless on its own: the manager puts the
    // real story (a pnpm failure, a refused dependency) in `diagnostic`.
    const diagnostic = readableDiagnostic(result.error?.diagnostic)
    return { application: "failed", reason: String(reason), ...diagnostic === undefined ? {} : { diagnostic } }
  }
  return {
    application: typeof result.application === "string" ? result.application : fallback,
    ...result.restartReason === undefined ? {} : { restartReason: result.restartReason },
  }
}

/** Whether two version strings name the same installed version (a leading `v` is ignored). */
function sameVersion(left, right) {
  return typeof left === "string" && typeof right === "string"
    && left.trim().replace(/^v/i, "") === right.trim().replace(/^v/i, "")
}

/**
 * Whether DSH's live agent registry reports any session whose turn is still
 * running. A missing registry or an unreadable one is `known: false`: callers
 * must fail closed rather than force-stopping a plugin while a session could
 * still be using it.
 */
export function activeSessionReport(agents) {
  if (agents === undefined || agents === null || typeof agents.list !== "function") {
    return { known: false, count: 0, sessions: [] }
  }
  let live
  try {
    live = agents.list()
  } catch (error) {
    return { known: false, count: 0, sessions: [], error: String(error?.message ?? error) }
  }
  if (!Array.isArray(live)) return { known: false, count: 0, sessions: [] }
  const sessions = []
  for (const agent of live) {
    let status
    try {
      status = agent?.status
    } catch (error) {
      return { known: false, count: 0, sessions: [], error: String(error?.message ?? error) }
    }
    if (status === "running") {
      const id = typeof agent?.id === "string"
        ? agent.id
        : typeof agent?.session?.id === "string"
          ? agent.session.id
          : "agent"
      sessions.push(id)
    }
  }
  return { known: true, count: sessions.length, sessions }
}

/** The manager result's refusal code, or undefined. */
function refusalCode(outcome) {
  return outcome?.application === "failed" ? outcome.reason : undefined
}

/** The manager's refusal code when a call threw instead of returning it. */
function thrownRefusalCode(error) {
  return typeof error?.code === "string" ? error.code : undefined
}

/** Read one bundle through the manager, or undefined when the manager cannot say. */
async function bundleInfoOf(manager, name) {
  if (typeof manager?.listBundles !== "function") return undefined
  try {
    const listed = await manager.listBundles({ names: [name] })
    return Array.isArray(listed) ? listed.find((bundle) => bundle?.name === name) : undefined
  } catch {
    return undefined
  }
}

/** Select or deselect one bundle through the plugin manager. */
async function setBundleEnabled(manager, name, enabled) {
  if (typeof manager?.setBundleEnabled !== "function") {
    return { ok: false, error: "setBundleEnabled is unavailable in this plugin manager" }
  }
  let result
  try {
    result = await manager.setBundleEnabled(name, enabled)
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
  const outcome = outcomeOf(result, "applied")
  if (outcome.application !== "applied" && outcome.application !== "restart-required") {
    return { ok: false, error: outcome.reason ?? outcome.application }
  }
  return { ok: true, application: outcome.application }
}

/**
 * DSH's removeBundle deselects a bundle before it checks for live fibers and
 * can return `bundle-in-use` with the selection already written out. Put the
 * row back when it was enabled before this cycle, so a refused update leaves
 * the plugin as usable as it found it.
 */
async function restoreBundleSelection(manager, bundle) {
  if (bundle.enabled === false) return { ok: true }
  const info = await bundleInfoOf(manager, bundle.name)
  if (info?.enabled === true) return { ok: true }
  return setBundleEnabled(manager, bundle.name, true)
}

/** List the manager's live rows matching any entryId or moduleName hint. */
async function matchingBundleRows(manager, rowHints) {
  if (typeof manager?.listPlugins !== "function") {
    return { ok: false, error: "row switches are unavailable in this plugin manager" }
  }
  const hints = Array.isArray(rowHints) ? rowHints : []
  const entryIds = new Set(hints.map((row) => row?.entryId).filter((id) => typeof id === "string" && id !== ""))
  const moduleNames = new Set(hints.map((row) => row?.moduleName).filter((name) => typeof name === "string" && name !== ""))
  let plugins
  try {
    plugins = await manager.listPlugins()
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
  if (!Array.isArray(plugins)) return { ok: false, error: "listPlugins returned no rows" }
  return {
    ok: true,
    rows: plugins.filter((entry) => entry !== null && typeof entry === "object"
      && (entryIds.has(entry.entryId) || (typeof entry.moduleName === "string" && moduleNames.has(entry.moduleName)))),
  }
}

/**
 * Capture the rows a force-stop is about to disable. Only rows that are enabled
 * right now are returned, so a later re-enable never turns on rows the user had
 * already disabled before the update.
 */
async function collectStopRows(manager, bundleLike) {
  if (typeof manager?.setPluginEnabled !== "function") {
    return { ok: false, error: "row switches are unavailable in this plugin manager" }
  }
  const matched = await matchingBundleRows(manager, Array.isArray(bundleLike?.rows) ? bundleLike.rows : [])
  if (!matched.ok) return matched
  if (matched.rows.length === 0) return { ok: false, error: "no loader rows found for this bundle" }
  const readOnly = matched.rows.find((row) => row.enabled === true && row.readOnlyReason !== undefined)
  if (readOnly !== undefined) {
    return { ok: false, error: `row ${String(readOnly.entryId)} is read-only (${String(readOnly.readOnlyReason)})` }
  }
  const rows = matched.rows
    .filter((row) => row.enabled === true)
    .map((row) => ({ entryId: row.entryId, moduleName: row.moduleName }))
  if (rows.length === 0) return { ok: false, error: "no enabled loader rows found for this bundle" }
  return { ok: true, rows }
}

/**
 * Disable the rows captured by `collectStopRows`. Every attempted row is
 * reported in `touched`, even when the manager answers `overridden` or throws:
 * setPluginEnabled persists its patch override BEFORE reloading, so a failed or
 * overridden answer can still have written disabled:true to the profile patch.
 */
async function disableStopRows(manager, targets) {
  const touched = []
  for (const target of targets) {
    const matched = await matchingBundleRows(manager, [target])
    if (!matched.ok) return { ok: false, touched, error: matched.error }
    const row = matched.rows.find((entry) => entry.entryId === target.entryId)
      ?? matched.rows.find((entry) => entry.enabled === true)
      ?? matched.rows[0]
    if (row === undefined) {
      return { ok: false, touched, error: `row ${String(target.entryId)} disappeared before it could be stopped` }
    }
    if (row.enabled !== true) continue
    if (row.readOnlyReason !== undefined) {
      return { ok: false, touched, error: `row ${String(row.entryId)} is read-only (${String(row.readOnlyReason)})` }
    }
    touched.push({ entryId: row.entryId, moduleName: row.moduleName ?? target.moduleName })
    let result
    try {
      result = await manager.setPluginEnabled(row.entryId, false)
    } catch (error) {
      return { ok: false, touched, error: String(error?.message ?? error) }
    }
    const outcome = outcomeOf(result, "applied")
    if (outcome.application !== "applied" && outcome.application !== "restart-required") {
      return { ok: false, touched, error: outcome.reason ?? outcome.application }
    }
    const after = await matchingBundleRows(manager, [{ entryId: row.entryId, moduleName: row.moduleName ?? target.moduleName }])
    if (!after.ok) return { ok: false, touched, error: after.error }
    const still = after.rows.find((entry) => entry.entryId === row.entryId)
    if (still === undefined || still.enabled !== false) {
      return { ok: false, touched, error: `row ${String(row.entryId)} did not stay disabled` }
    }
  }
  return { ok: true, touched }
}

/**
 * Turn the rows back on after a stop. This deliberately calls
 * setPluginEnabled(id, true) even when the live row currently reports enabled:
 * a previous setPluginEnabled(false) may have persisted a disabled:true patch
 * override while its reload answered "overridden" and left the live row on.
 * Only a fresh setPluginEnabled(true) removes that override; skipping rows the
 * runtime already reports enabled is what left plugins disabled after restart.
 */
async function reenableBundleRows(manager, name, original) {
  if (typeof manager?.listPlugins !== "function" || typeof manager?.setPluginEnabled !== "function") {
    return { ok: false, changed: [], error: "row switches are unavailable in this plugin manager" }
  }
  let hints = Array.isArray(original?.rows) ? original.rows : []
  if (hints.length === 0) {
    const fresh = await bundleInfoOf(manager, name)
    hints = Array.isArray(fresh?.rows) ? fresh.rows : []
  }
  if (hints.length === 0) return { ok: false, changed: [], error: "no loader rows to restore for this bundle" }
  const changed = []
  const errors = []
  const attempted = new Set()
  for (let round = 0; round < 64; round += 1) {
    const matched = await matchingBundleRows(manager, hints)
    if (!matched.ok) return { ok: false, changed, error: matched.error }
    if (matched.rows.length === 0) return { ok: false, changed, error: "no loader rows found for this bundle" }
    const pending = matched.rows.find((row) => !attempted.has(row.entryId))
    if (pending === undefined) {
      const stillOff = matched.rows.filter((row) => row.enabled !== true)
      if (stillOff.length > 0) {
        const details = stillOff
          .map((row) => `${String(row.entryId)}${row.readOnlyReason === undefined ? "" : ` (${String(row.readOnlyReason)})`}`)
          .join(", ")
        return { ok: false, changed, error: `loader rows are still disabled: ${details}` }
      }
      return errors.length === 0 ? { ok: true, changed } : { ok: false, changed, error: errors.join("; ") }
    }
    if (pending.readOnlyReason !== undefined) {
      errors.push(`row ${String(pending.entryId)} is read-only (${String(pending.readOnlyReason)})`)
      attempted.add(pending.entryId)
      continue
    }
    attempted.add(pending.entryId)
    let result
    try {
      result = await manager.setPluginEnabled(pending.entryId, true)
    } catch (error) {
      errors.push(String(error?.message ?? error))
      continue
    }
    changed.push(pending.entryId)
    const outcome = outcomeOf(result, "applied")
    if (outcome.application !== "applied" && outcome.application !== "restart-required") {
      errors.push(`row ${String(pending.entryId)}: ${outcome.reason ?? outcome.application}`)
    }
  }
  return { ok: false, changed, error: "too many loader rows still to re-enable" }
}

/**
 * One updater instance: a settings file, a plugin manager, and a log.
 * Everything external is injected so the cycle can be tested without a desktop.
 */
export function createUpdater(options = {}) {
  const managerOf = typeof options.manager === "function" ? options.manager : () => options.manager
  const agentsOf = typeof options.agents === "function" ? options.agents : () => options.agents
  const readSettings = typeof options.readSettings === "function"
    ? options.readSettings
    : () => resolveSettings(options.config ?? {})
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const logPath = options.logPath ?? DEFAULTS.logPath
  const profileDir = typeof options.profileDir === "string" && options.profileDir !== ""
    ? options.profileDir
    : undefined
  const journalPath = options.journalPath ?? (profileDir === undefined ? undefined : journalPathFor(profileDir))
  let running = false
  let recovering = false
  let lastRunAt = 0
  // A short cooldown keeps a scheduled wake-up that lands right after a cycle
  // from doing another registry lookup; an explicit manual check passes `force`.
  const cooldownMs = options.cooldownMs ?? 5000
  // The quick panel asks for available updates without installing anything; a
  // short cache keeps opening the sidebar from hammering the registry.
  let checking = null
  let cachedCheck = null
  let cachedCheckAt = 0
  const checkCacheMs = options.checkCacheMs ?? 60_000

  const log = async (entry) => {
    try {
      await appendLog(logPath, { at: new Date().toISOString(), ...entry })
    } catch {
      /* the log must never break a cycle */
    }
  }

  /** Persist the current update transaction before the next destructive call. */
  const writeRecord = async (record, phase, patch = {}) => {
    if (record === null || record === undefined) return record
    const next = withPhase({ ...record, ...patch }, phase)
    if (journalPath === undefined) return next
    await writeJournal(journalPath, next)
    return next
  }

  /** Read the update journal and repair/finish an update interrupted by process exit. */
  const recoverPending = async () => {
    if (journalPath === undefined || profileDir === undefined) return { action: "none" }
    let record
    try {
      record = await readJournal(journalPath)
    } catch {
      record = null
    }
    if (record === null) return { action: "none" }
    const manifest = await readProfileManifest(profileDir)
    if (manifest === null) return { ok: false, action: "read-manifest-failed" }
    const manager = managerOf()
    const disk = await diskVersion(profileDir, record.name)
    const bundle = manager === undefined ? undefined : await bundleInfoOf(manager, record.name)
    const plan = recoveryPlan(record, { manifest, disk, bundle })
    if (plan.action === "none") {
      await clearJournal(journalPath)
      await log({ kind: "recovery", plugin: record.name, action: "none", from: record.from, to: record.to, ...typeof plan.version === "string" ? { observedVersion: plan.version } : {} })
      return { ok: true, action: "none", ...typeof plan.version === "string" ? { version: plan.version } : {} }
    }
    if (manager === undefined) {
      await log({ kind: "recovery", plugin: record.name, action: plan.action, error: "pluginManager is unavailable" })
      return { ok: false, action: plan.action, error: "pluginManager is unavailable" }
    }
    const result = await executeRecovery(plan, {
      manager,
      record,
      reenableRows: async (rowRecord) => {
        return reenableBundleRows(manager, rowRecord.name, { rows: Array.isArray(rowRecord.rows) ? rowRecord.rows : [] })
      },
    })
    if (result.ok) await clearJournal(journalPath)
    await log({
      kind: "recovery",
      plugin: record.name,
      action: result.action,
      from: record.from,
      to: record.to,
      ...result.ok ? { ok: true } : { ok: false, error: result.error },
      ...typeof result.version === "string" ? { observedVersion: result.version } : {},
      ...record.forcedStop === true ? { forcedStop: true } : {},
    })
    return result
  }

  /** Startup/search entry point for crash recovery, serialized with cycles. */
  const recover = async () => {
    if (recovering || running) return { skipped: "busy" }
    recovering = true
    try {
      return await recoverPending()
    } catch (error) {
      await log({ kind: "recovery", action: "error", error: String(error?.message ?? error) })
      return { ok: false, action: "error", error: String(error?.message ?? error) }
    } finally {
      recovering = false
    }
  }

  /**
   * Ask the manager what is actually installed after an install call returned.
   *
   * `application: "applied"` only says the manager's own call succeeded. DSH's
   * marketplace or a user action can remove or reinstall the same bundle right
   * after, so a decision of "updated" must be based on reading the installed
   * version back, not on the version this cycle asked for.
   */
  const confirmInstalled = async (manager, bundle, expected) => {
    const info = await bundleInfoOf(manager, bundle.name)
    if (info === undefined || typeof info.version !== "string") {
      return { ok: false, error: `install reported success but ${bundle.name} could not be read back; actual installed version is unknown` }
    }
    if (!sameVersion(info.version, expected)) {
      return {
        ok: false,
        error: `install reported success but ${bundle.name} is ${info.version} on disk, not ${expected}`,
        installedVersion: info.version,
      }
    }
    return { ok: true, version: info.version }
  }

  /** Install the previous version again after a failed update; says whether that really worked. */
  const restorePrevious = async (manager, bundle) => {
    const current = await bundleInfoOf(manager, bundle.name)
    const observed = typeof current?.version === "string" ? current.version : undefined
    const withObserved = (result) => ({ ...result, ...observed === undefined ? {} : { installedVersion: observed } })
    try {
      const restored = await manager.installBundle(`${bundle.name}@${bundle.version}`, { enabled: true })
      const outcome = outcomeOf(restored, "applied")
      if (outcome.application === "failed") {
        return withObserved({ ok: false, note: ` (rollback failed: ${failureText("install failed", outcome)})` })
      }
      // An install call that was refused outright never changed the disk, and
      // DSH's own HMR install rolls back its own partial failure internally;
      // only an `applied` rollback is read back, because a manager without a
      // readable listing must not turn a successful restore into a failure.
      if (outcome.application === "applied" || outcome.application === "restart-required") {
        const info = await bundleInfoOf(manager, bundle.name)
        if (info !== undefined && typeof info.version === "string" && !sameVersion(info.version, bundle.version)) {
          return { ok: false, note: ` (rollback failed: ${bundle.name} is ${info.version} on disk, not ${bundle.version})`, installedVersion: info.version }
        }
        if (typeof info?.version === "string") return { ok: true, note: "", installedVersion: info.version }
      }
      return withObserved({ ok: true, note: "" })
    } catch (error) {
      return withObserved({ ok: false, note: ` (rollback failed: ${String(error?.message ?? error)})` })
    }
  }

  /** Put the previous version back and turn its rows on again after a failed forced-stop install. */
  const restoreAfterForcedFailure = async (manager, bundle, targets) => {
    const restored = await restorePrevious(manager, bundle)
    let warning = restored.note
    try {
      const reopened = await reenableBundleRows(manager, bundle.name, targets)
      if (!reopened.ok) warning += ` (${bundle.name} stayed disabled: ${reopened.error})`
    } catch (error) {
      warning += ` (${bundle.name} stayed disabled: ${String(error?.message ?? error)})`
    }
    return warning
  }

  /**
   * The manager refused to remove `bundle` because its rows are still live.
   * With no running session using the profile, close those rows through the
   * manager's persistent switches, remove and install as usual, and switch
   * them on again. Any failure on the way puts the previous version and its
   * switches back. A running or unreadable session registry fails closed.
   */
  const updateWithForceStop = async (manager, bundle, latest, removal, record = null) => {
    const name = bundle.name
    let journal = record
    const restored = await restoreBundleSelection(manager, bundle)
    if (!restored.ok) {
      return { ok: false, error: `${failureText("remove failed", removal)} — could not restore the bundle before stopping it: ${restored.error}` }
    }
    const sessions = activeSessionReport(agentsOf())
    if (!sessions.known) {
      return { ok: false, error: `${failureText("remove failed", removal)} — running sessions cannot be checked; plugin not force-stopped` }
    }
    if (sessions.count > 0) {
      return { ok: false, error: `${failureText("remove failed", removal)} — ${sessions.count} session(s) still running; plugin not force-stopped` }
    }
    if (typeof manager.setPluginEnabled !== "function" || typeof manager.listPlugins !== "function") {
      return { ok: false, error: `${failureText("remove failed", removal)} — this plugin manager has no row switches for force-stop` }
    }
    // Restoring the selection is a recomposition; look again right before stopping.
    const beforeStop = activeSessionReport(agentsOf())
    if (!beforeStop.known || beforeStop.count > 0) {
      return {
        ok: false,
        error: `${failureText("remove failed", removal)} — ${beforeStop.known ? `${beforeStop.count} session(s) still running` : "running sessions cannot be checked"}; plugin not force-stopped`,
      }
    }
    const targets = await collectStopRows(manager, bundle)
    if (!targets.ok) {
      return { ok: false, error: `${failureText("remove failed", removal)} — force-stop failed: ${targets.error}`, forcedStop: true }
    }
    try {
      journal = await writeRecord(journal, "force-stopping", { forcedStop: true, rows: targets.rows })
    } catch (error) {
      return { ok: false, error: `force-stop: could not write the update journal: ${String(error?.message ?? error)}`, forcedStop: true }
    }
    const closed = await disableStopRows(manager, targets.rows)
    if (!closed.ok) {
      const reopened = await reenableBundleRows(manager, name, targets)
      const note = reopened.ok ? "" : `; re-enable failed: ${reopened.error}`
      return { ok: false, error: `${failureText("remove failed", removal)} — force-stop failed: ${closed.error}${note}`, forcedStop: true }
    }
    await log({ kind: "force-stop", plugin: name, action: "disabled", rows: closed.touched.map((row) => row.entryId) })
    const stillIdle = activeSessionReport(agentsOf())
    if (!stillIdle.known || stillIdle.count > 0) {
      const reopened = await reenableBundleRows(manager, name, targets)
      const note = reopened.ok ? "" : `; re-enable failed: ${reopened.error}`
      return {
        ok: false,
        error: `${failureText("remove failed", removal)} — ${stillIdle.known ? `${stillIdle.count} session(s) started while stopping the plugin` : "running sessions cannot be checked"}; update cancelled${note}`,
        forcedStop: true,
      }
    }
    let nextRemoval
    try {
      journal = await writeRecord(journal, "removing")
    } catch (error) {
      const reopened = await reenableBundleRows(manager, name, targets)
      const note = reopened.ok ? "" : `; re-enable failed: ${reopened.error}`
      return { ok: false, error: `force-stop: could not write the update journal: ${String(error?.message ?? error)}${note}`, forcedStop: true }
    }
    try {
      nextRemoval = await manager.removeBundle(name)
    } catch (error) {
      const reopened = await reenableBundleRows(manager, name, targets)
      const note = reopened.ok ? "" : `; re-enable failed: ${reopened.error}`
      return { ok: false, error: `force-stop: remove failed: ${String(error?.message ?? error)}${note}`, forcedStop: true }
    }
    const removedAfterStop = outcomeOf(nextRemoval, "applied")
    if (removedAfterStop.application === "failed") {
      const reopened = await reenableBundleRows(manager, name, targets)
      const note = reopened.ok ? "" : `; re-enable failed: ${reopened.error}`
      return { ok: false, error: failureText("remove failed after force-stop", removedAfterStop) + note, forcedStop: true }
    }
    let installed
    try {
      journal = await writeRecord(journal, "installing")
    } catch (error) {
      const rollback = await restoreAfterForcedFailure(manager, bundle, targets)
      return { ok: false, error: `force-stop: could not write the update journal: ${String(error?.message ?? error)}${rollback}`, rolledBack: rollback === "", forcedStop: true }
    }
    try {
      installed = await manager.installBundle(`${name}@${latest}`, { enabled: true })
    } catch (error) {
      const rollback = await restoreAfterForcedFailure(manager, bundle, targets)
      return { ok: false, error: `force-stop install failed: ${String(error?.message ?? error)}${rollback}`, rolledBack: rollback === "", forcedStop: true }
    }
    const installing = outcomeOf(installed, "applied")
    if (installing.application === "failed") {
      const rollback = await restoreAfterForcedFailure(manager, bundle, targets)
      return { ok: false, error: failureText("install failed after force-stop", installing) + rollback, rolledBack: rollback === "", forcedStop: true }
    }
    const confirmed = await confirmInstalled(manager, bundle, latest)
    if (!confirmed.ok) {
      return { ok: false, error: confirmed.error, rolledBack: false, forcedStop: true, ...confirmed.installedVersion === undefined ? {} : { installedVersion: confirmed.installedVersion } }
    }
    const reopened = await reenableBundleRows(manager, name, targets)
    if (!reopened.ok) {
      await log({ kind: "force-stop", plugin: name, action: "reenable-failed", error: reopened.error })
      return { ok: false, error: `updated ${name} to ${latest} but re-enabling its rows failed: ${reopened.error}`, rolledBack: false, forcedStop: true }
    }
    await log({ kind: "force-stop", plugin: name, action: "updated-and-reenabled", from: bundle.version, to: latest, rows: reopened.changed })
    return { ok: true, application: installing.application, restartReason: installing.restartReason, forcedStop: true, installedVersion: confirmed.version }
  }

  const updateOne = async (bundle, latest) => {
    const manager = managerOf()
    if (manager === undefined) return { ok: false, error: "pluginManager is gone" }
    let record = null
    if (journalPath !== undefined) {
      try {
        const manifest = await readProfileManifest(profileDir)
        if (manifest === null) return { ok: false, error: "could not read the profile manifest for the update journal" }
        record = newUpdateRecord(bundle, latest, manifest)
        record = await writeRecord(record, "removing")
      } catch (error) {
        return { ok: false, error: `could not write the update journal: ${String(error?.message ?? error)}` }
      }
    }
    let removed
    try {
      removed = await manager.removeBundle(bundle.name)
    } catch (error) {
      if (thrownRefusalCode(error) === "bundle-in-use") {
        return updateWithForceStop(manager, bundle, latest, { application: "failed", reason: "bundle-in-use" }, record)
      }
      return { ok: false, error: String(error?.message ?? error) }
    }
    const removal = outcomeOf(removed, "applied")
    if (removal.application === "failed") {
      if (refusalCode(removal) === "bundle-in-use") return updateWithForceStop(manager, bundle, latest, removal, record)
      return { ok: false, error: failureText("remove failed", removal) }
    }
    let installed
    try {
      record = await writeRecord(record, "installing")
    } catch (error) {
      const rollback = await restorePrevious(manager, bundle)
      return { ok: false, error: `could not write the update journal: ${String(error?.message ?? error)}` + rollback.note, rolledBack: rollback.ok, ...rollback.installedVersion === undefined ? {} : { installedVersion: rollback.installedVersion } }
    }
    try {
      installed = await manager.installBundle(`${bundle.name}@${latest}`, { enabled: true })
    } catch (error) {
      // Put the previous version back: leaving the bundle uninstalled would be
      // worse than the failed update.
      const rollback = await restorePrevious(manager, bundle)
      return { ok: false, error: String(error?.message ?? error) + rollback.note, rolledBack: rollback.ok, ...rollback.installedVersion === undefined ? {} : { installedVersion: rollback.installedVersion } }
    }
    const installing = outcomeOf(installed, "applied")
    if (installing.application === "failed") {
      const rollback = await restorePrevious(manager, bundle)
      return { ok: false, error: failureText("install failed", installing) + rollback.note, rolledBack: rollback.ok, ...rollback.installedVersion === undefined ? {} : { installedVersion: rollback.installedVersion } }
    }
    // The manager said applied; that is not proof of what is on disk now. Read
    // the installed version back before telling the user/history it is updated.
    const confirmed = await confirmInstalled(manager, bundle, latest)
    if (!confirmed.ok) {
      return { ok: false, error: confirmed.error, rolledBack: false, ...confirmed.installedVersion === undefined ? {} : { installedVersion: confirmed.installedVersion } }
    }
    return { ok: true, application: installing.application, restartReason: installing.restartReason, installedVersion: confirmed.version }
  }

  const runOnce = async (runOptions = {}) => {
    if (running) return { skipped: "busy" }
    if (runOptions.force !== true && Date.now() - lastRunAt < cooldownMs) return { skipped: "cooldown" }
    running = true
    lastRunAt = Date.now()
    try {
      const resolved = readSettings()
      const manager = managerOf()
      if (manager === undefined) {
        await log({ kind: "cycle", skipped: "no-plugin-manager" })
        return { skipped: "no-plugin-manager" }
      }
      // Repair an update that a previous process exited in the middle of before
      // looking at the registry again, so the cycle starts from a consistent profile.
      if (journalPath !== undefined) await recoverPending()
      const bundles = await manager.listBundles({})
      const candidates = selectCandidates(bundles, resolved.packages)
      const manual = runOptions.manual === true
      if (resolved.enabled === false && !manual) {
        await log({ kind: "cycle", skipped: "disabled", candidates: candidates.map((item) => item.name) })
        return { skipped: "disabled", candidates: candidates.length }
      }
      const decisions = []
      let changed = 0
      for (const bundle of candidates) {
        if (changed >= resolved.maxUpdatesPerRun) break
        const newest = await newestVersion(resolved.registry, bundle.name, {
          fetchImpl,
          timeoutMs: resolved.timeoutMs,
        })
        if (newest.error !== undefined) {
          decisions.push({ name: bundle.name, action: "error", reason: newest.error })
          continue
        }
        if (!acceptsUpdate(bundle.version, newest.version, resolved)) {
          decisions.push({ name: bundle.name, action: "current", installed: bundle.version, latest: newest.version })
          continue
        }
        if (resolved.dryRun === true) {
          decisions.push({ name: bundle.name, action: "would-update", installed: bundle.version, latest: newest.version })
          continue
        }
        const outcome = await updateOne(bundle, newest.version)
        if (journalPath !== undefined) await recoverPending()
        changed += outcome.ok ? 1 : 0
        decisions.push({
          name: bundle.name,
          action: outcome.ok ? "updated" : "failed",
          installed: bundle.version,
          latest: newest.version,
          ...outcome.ok
            ? { application: outcome.application, ...outcome.restartReason === undefined ? {} : { restartReason: outcome.restartReason } }
            : { reason: outcome.error, rolledBack: outcome.rolledBack === true },
          ...outcome.forcedStop === true ? { forcedStop: true } : {},
          ...typeof outcome.installedVersion === "string" ? { observedVersion: outcome.installedVersion } : {},
        })
      }
      const at = new Date().toISOString()
      await log({ kind: "cycle", ...manual ? { manual: true } : {}, decisions })
      // The history the panel shows is a separate, capped document: the log has
      // one line per event forever, the history has the updates worth listing.
      // Recording it must never fail a cycle that already did the work.
      let recorded = 0
      try {
        recorded = await appendHistory(resolved.historyPath, historyRecordsOf(decisions, at), {
          limit: resolved.historyLimit,
        })
      } catch (error) {
        await log({ kind: "history", error: String(error?.message ?? error) })
      }
      const updated = decisions.filter((item) => item.action === "updated")
      // Updates are silent on purpose: the log records them, and the plugin page
      // already shows the new version. A banner for an unattended update is noise.
      return { decisions, updated: updated.length, recorded }
    } finally {
      running = false
      // A cycle may have changed an installed version; force the next quick
      // status read to ask the registry again instead of serving a stale list.
      cachedCheckAt = 0
    }
  }

  /**
   * Look up the newest published version of every candidate, without
   * installing anything. This backs the quick sidebar/settings panel's
   * "is there an update?" view; results are cached briefly (and never while an
   * update cycle is running, where the old decision list is returned with
   * `busy: true`).
   */
  const checkUpdates = async (checkOptions = {}) => {
    const force = checkOptions.force === true
    const resolved = readSettings()
    const stamp = { enabled: resolved.enabled === true, dryRun: resolved.dryRun === true }
    if (running) {
      return {
        checkedAt: cachedCheck?.checkedAt ?? new Date().toISOString(),
        updates: cachedCheck?.updates ?? [],
        errors: cachedCheck?.errors ?? [],
        candidates: cachedCheck?.candidates ?? 0,
        current: cachedCheck?.current ?? 0,
        busy: true,
        ...stamp,
      }
    }
    if (!force && cachedCheck !== null && Date.now() - cachedCheckAt < checkCacheMs) {
      return { ...cachedCheck, ...stamp, busy: false }
    }
    if (checking !== null) return checking
    checking = (async () => {
      const checkedAt = new Date().toISOString()
      const manager = managerOf()
      if (manager === undefined) {
        return { checkedAt, updates: [], errors: [], candidates: 0, current: 0, skipped: "no-plugin-manager", busy: false, ...stamp }
      }
      const bundles = await manager.listBundles({})
      const candidates = selectCandidates(bundles, resolved.packages)
      const results = await Promise.all(candidates.map(async (bundle) => {
        const newest = await newestVersion(resolved.registry, bundle.name, {
          fetchImpl,
          timeoutMs: resolved.timeoutMs,
        })
        if (newest.error !== undefined) return { name: bundle.name, action: "error", reason: newest.error, installed: bundle.version }
        if (!acceptsUpdate(bundle.version, newest.version, resolved)) return { name: bundle.name, action: "current", installed: bundle.version, latest: newest.version }
        return { name: bundle.name, action: "update", installed: bundle.version, latest: newest.version }
      }))
      const value = {
        checkedAt,
        updates: results.filter((item) => item.action === "update").map(({ name, installed, latest }) => ({ name, installed, latest })),
        errors: results.filter((item) => item.action === "error").map(({ name, reason, installed }) => ({ name, reason, installed })),
        candidates: candidates.length,
        current: results.filter((item) => item.action === "current").length,
        busy: false,
        ...stamp,
      }
      cachedCheck = value
      cachedCheckAt = Date.now()
      return value
    })()
    try {
      return await checking
    } finally {
      checking = null
    }
  }

  /**
   * The stored history, plus where it lives, for the panel to render.
   * @returns {Promise<{records:object[], historyPath:string}>}
   */
  const readHistory = async () => {
    const resolved = readSettings()
    const document = await readHistoryDocument(resolved.historyPath)
    return { records: document.records, historyPath: expandHome(resolved.historyPath) }
  }

  /** Drop every stored record; the panel's clear button. */
  const forgetHistory = async () => clearHistory(readSettings().historyPath)

  return {
    runOnce,
    recover,
    log,
    settings: () => readSettings(),
    readHistory,
    clearHistory: forgetHistory,
    checkUpdates,
    isRunning: () => running,
  }
}
