/**
 * dsh-plugin-auto-update — post-update restart planning and scheduling.
 *
 * Two jobs:
 *
 * 1. `restartRequiredNames(decisions)` decides whether a finished update
 *    cycle actually needs a restart: only `updated` decisions with
 *    `application: "restart-required"` (or a restartReason) count. Hot-applied
 *    updates, dry-run previews, failures and current packages never restart.
 * 2. `createRestartController(...)` schedules the restart:
 *      - manual cycles: right after the cycle finishes (short delay);
 *      - scheduled cycles: when idle — no session is `running`, and no update
 *        cycle is in flight; it polls and waits until that is true.
 *    The actual process relaunch is done by `relaunch-helper.cjs`, a detached
 *    Node helper spawned before this Host stops.
 *
 * The plan/helper split keeps the dangerous process work in one tiny CJS file
 * while all timing and policy stay testable without touching a real process.
 */

import { spawn } from "node:child_process"
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/** Where the detached helper writes what it did. */
export const DEFAULT_RESTART_LOG = join(homedir(), ".dsh", "plugin-auto-update-restart.log")
/** Hand-off config written for the helper; deleted by the helper after reading. */
export const DEFAULT_RESTART_CONFIG = join(homedir(), ".dsh", "plugin-auto-update-restart.json")

/** Default delays (milliseconds). Short enough to feel immediate, long enough to flush logs. */
export const DEFAULT_RESTART_TIMING = {
  /** Wait after the helper starts before stopping the old app. */
  delayMs: 500,
  /** How long to wait for the old main/host processes to exit before forcing. */
  stopTimeoutMs: 20000,
  /** Wait after the old processes are gone before launching the replacement. */
  settleMs: 800,
  /** Delay between a manual cycle finishing and the restart helper starting. */
  manualDelayMs: 1500,
  /** Delay before the first idle check of a scheduled cycle. */
  autoSettleMs: 2000,
  /** Poll interval while waiting for a scheduled update's idle window or a busy cycle. */
  idlePollMs: 10000,
  /** How long the helper lingers after launching the replacement before exiting. */
  lingerMs: 2500,
}

/**
 * Names of updated plugins whose update requires a process restart to apply.
 * @param {unknown} decisions decisions from `updater.runOnce()`
 * @returns {string[]}
 */
export function restartRequiredNames(decisions) {
  return (Array.isArray(decisions) ? decisions : [])
    .filter((decision) => decision !== null
      && typeof decision === "object"
      && decision.action === "updated"
      && (decision.application === "restart-required"
        || (typeof decision.restartReason === "string" && decision.restartReason !== "")))
    .map((decision) => decision.name)
    .filter((name) => typeof name === "string")
}

/**
 * Build the hand-off plan for `relaunch-helper.cjs`.
 *
 * Desktop Host processes run under Electron's Node mode; stopping the Electron
 * main process makes them stop on IPC disconnect, and the helper then starts a
 * fresh Desktop app. Plain `dsh web` hosts restart themselves with the same CLI
 * arguments they were launched with.
 */
export function restartPlan(options = {}) {
  const env = options.env ?? process.env
  const versions = options.versions ?? process.versions
  const execPath = options.execPath ?? process.execPath
  const pid = options.pid ?? process.pid
  const ppid = options.ppid ?? process.ppid
  const argv = options.argv ?? process.argv
  const cwd = options.cwd ?? process.cwd()
  const timing = { ...DEFAULT_RESTART_TIMING, ...(options.timing ?? {}) }
  const desktop = options.desktop ?? (versions?.electron !== undefined && env?.ELECTRON_RUN_AS_NODE === "1")
  const common = {
    executable: execPath,
    cwd,
    hostPid: pid,
    logPath: options.logPath ?? DEFAULT_RESTART_LOG,
    configPath: options.configPath ?? DEFAULT_RESTART_CONFIG,
    ...timing,
  }
  if (desktop) {
    return {
      mode: "desktop",
      ...common,
      args: [],
      mainPid: ppid,
    }
  }
  return {
    mode: "host",
    ...common,
    args: argv.slice(1),
  }
}

/**
 * Write the plan and start the detached relaunch helper.
 * Returns immediately; the helper stops this Host and launches the replacement.
 */
export function spawnRestartHelper(plan, options = {}) {
  try {
    mkdirSync(dirname(plan.configPath), { recursive: true })
    writeFileSync(plan.configPath, `${JSON.stringify(plan, null, 2)}\n`, "utf8")
    const helperPath = options.helperPath ?? fileURLToPath(new URL("./relaunch-helper.cjs", import.meta.url))
    const env = { ...process.env, ...(options.env ?? {}), ELECTRON_RUN_AS_NODE: "1" }
    const child = spawn(options.execPath ?? plan.executable, [helperPath, plan.configPath], {
      detached: true,
      stdio: "ignore",
      env,
      windowsHide: true,
    })
    child.on("error", (error) => {
      try {
        mkdirSync(dirname(plan.logPath), { recursive: true })
        appendFileSync(plan.logPath, `${new Date().toISOString()} spawn error: ${String(error?.message ?? error)}\n`, "utf8")
      } catch {
        /* the log must never break a restart attempt */
      }
    })
    child.unref()
    return { ok: true, helperPid: child.pid ?? null, logPath: plan.logPath }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error), logPath: plan.logPath }
  }
}

/**
 * Schedules restarts from finished update cycles.
 *
 * @param {object} options
 * @param {(entry: object) => Promise<unknown>} [options.log] writes to the update log
 * @param {() => { autoRestart?: boolean }} options.readSettings
 * @param {() => boolean} [options.isBusy] true while an update cycle is running
 * @param {() => { known: boolean, count: number }} [options.sessionReport] running-session report
 * @param {(input: { mode: string, names: string[] }) => Promise<object>} options.restart
 */
export function createRestartController(options = {}) {
  const log = typeof options.log === "function" ? options.log : async () => {}
  const readSettings = typeof options.readSettings === "function" ? options.readSettings : () => ({})
  const isBusy = typeof options.isBusy === "function" ? options.isBusy : () => false
  const sessionReport = typeof options.sessionReport === "function" ? options.sessionReport : () => ({ known: false, count: 0 })
  const restart = typeof options.restart === "function" ? options.restart : async () => ({ ok: false, error: "restart is unavailable" })
  const idlePollMs = options.idlePollMs ?? DEFAULT_RESTART_TIMING.idlePollMs
  const manualDelayMs = options.manualDelayMs ?? DEFAULT_RESTART_TIMING.manualDelayMs
  const autoSettleMs = options.autoSettleMs ?? DEFAULT_RESTART_TIMING.autoSettleMs
  const arm = options.arm ?? ((callback, delay) => {
    const timer = setTimeout(callback, Math.max(0, delay))
    timer.unref?.()
    return timer
  })
  const disarm = options.disarm ?? ((timer) => clearTimeout(timer))
  let pending = null
  let disposed = false

  const clearTimer = (entry) => {
    if (entry?.timer !== null && entry?.timer !== undefined) {
      disarm(entry.timer)
      entry.timer = null
    }
  }

  const schedule = (entry, delay) => {
    clearTimer(entry)
    entry.timer = arm(() => {
      entry.timer = null
      void attempt(entry)
    }, delay)
  }

  const attempt = async (entry) => {
    if (disposed || pending !== entry) return
    const settings = readSettings() ?? {}
    if (settings.autoRestart !== true) {
      pending = null
      await log({ kind: "restart", action: "cancelled", mode: entry.mode, reason: "autoRestart disabled", plugins: entry.names })
      return
    }
    if (isBusy()) {
      if (!entry.waiting) {
        entry.waiting = true
        await log({ kind: "restart", action: "waiting-busy", mode: entry.mode, plugins: entry.names })
      }
      schedule(entry, entry.mode === "auto" ? idlePollMs : 1000)
      return
    }
    if (entry.mode === "auto") {
      const report = sessionReport() ?? { known: false, count: 0 }
      if (!(report.known === true && report.count === 0)) {
        if (!entry.waiting) {
          entry.waiting = true
          await log({
            kind: "restart",
            action: "waiting-idle",
            mode: "auto",
            plugins: entry.names,
            running: report.known === true ? report.count : "unknown",
          })
        }
        schedule(entry, idlePollMs)
        return
      }
    }
    pending = null
    await log({ kind: "restart", action: "restarting", mode: entry.mode, plugins: entry.names })
    try {
      const result = await restart({ mode: entry.mode, names: [...entry.names] })
      const ok = result?.ok !== false
      await log({
        kind: "restart",
        action: ok ? "helper-started" : "failed",
        mode: entry.mode,
        plugins: entry.names,
        ...(ok ? {} : { error: String(result?.error ?? "restart failed") }),
        ...(ok ? { helperPid: result?.helperPid ?? null, restartLog: result?.logPath } : {}),
      })
    } catch (error) {
      await log({ kind: "restart", action: "failed", mode: entry.mode, plugins: entry.names, error: String(error?.message ?? error) })
    }
  }

  /** Offer a finished cycle to the controller; decides whether a restart is needed. */
  const request = async ({ mode = "auto", decisions } = {}) => {
    if (disposed) return { requested: false, reason: "disposed" }
    const names = restartRequiredNames(decisions)
    if (names.length === 0) return { requested: false, reason: "no-restart-required" }
    if ((readSettings() ?? {}).autoRestart !== true) return { requested: false, reason: "autoRestart-disabled", plugins: names }
    const normalized = mode === "manual" ? "manual" : "auto"
    if (pending !== null) {
      clearTimer(pending)
      await log({ kind: "restart", action: "superseded", mode: pending.mode, by: normalized, plugins: pending.names })
    }
    const entry = { mode: normalized, names, timer: null, waiting: false }
    pending = entry
    const delay = normalized === "manual" ? manualDelayMs : autoSettleMs
    await log({ kind: "restart", action: "scheduled", mode: normalized, plugins: names, delayMs: delay })
    schedule(entry, delay)
    return { requested: true, mode: normalized, plugins: names }
  }

  const cancel = async (reason = "cancelled") => {
    if (pending === null) return false
    const entry = pending
    pending = null
    clearTimer(entry)
    await log({ kind: "restart", action: "cancelled", mode: entry.mode, reason, plugins: entry.names })
    return true
  }

  /** Re-check an armed auto restart after settings change (turn-off cancels it). */
  const refresh = async () => {
    if (pending !== null && (readSettings() ?? {}).autoRestart !== true) {
      await cancel("autoRestart disabled")
      return true
    }
    return false
  }

  const pendingOf = () => pending === null ? null : { mode: pending.mode, plugins: [...pending.names], waiting: pending.waiting === true }

  const dispose = () => {
    disposed = true
    if (pending !== null) {
      clearTimer(pending)
      pending = null
    }
  }

  return { request, cancel, refresh, pending: pendingOf, dispose }
}
