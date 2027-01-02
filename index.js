/**
 * dsh-plugin-auto-update — host half.
 *
 * Settings live in the profile Cordis patch as volatile fields, so the page this
 * bundle registers in the Plugins tab can edit them live. The update cycle
 * itself lives in `./lib/plan.js`, which stays testable without the app.
 */

import z from "@deepseek-ai/schemastery"

import {
  DEFAULTS,
  DEFAULT_ENTRY_LOCATION,
  ENTRY_LOCATIONS,
  activeSessionReport,
  createUpdater,
  normalizeHistoryLimit,
  resolveSettings,
} from "./lib/plan.js"
import { createHistoryRoute } from "./lib/history-route.js"
import { createStatusRoute } from "./lib/status-route.js"
import { runOutsideHmr } from "./lib/hmr.js"
import { POLL_MS, planDelay } from "./lib/schedule.js"
import { DEFAULT_RESTART_LOG, createRestartController, restartPlan, spawnRestartHelper } from "./lib/restart.js"
import {
  DEFAULT_RESTART_HISTORY_PATH,
  RESTART_HISTORY_LIMIT,
  appendRestartRecord,
  readRestartHistoryDocument,
  syncRestartHistoryFromLog,
} from "./lib/restart-history.js"
import { readRuntimeLogs } from "./lib/runtime-log.js"
import { createLogsRoute, createRestartTestRoute, createRestartsRoute } from "./lib/developer-routes.js"

export * from "./lib/plan.js"

/** Settings namespace: the profile entry id this plugin's row is addressed by. */
const NAMESPACE = "auto-update"

/**
 * Route the panel reads the update history from. Absolute here, because the
 * server answers absolute paths; the page resolves the document-relative form
 * (`dsh-plugin-auto-update/history`) against its own base.
 */
const HISTORY_ROUTE = "/dsh-plugin-auto-update/history"
/** Route the quick sidebar/settings panels read available updates from. */
const STATUS_ROUTE = "/dsh-plugin-auto-update/status"
/** Restart timeline shown by the panel. */
const RESTARTS_ROUTE = "/dsh-plugin-auto-update/restarts"
/** Developer button: restart DSH once without waiting for an update. */
const RESTART_TEST_ROUTE = "/dsh-plugin-auto-update/restart-test"
/** Developer live execution logs (tail of update + relaunch helper logs). */
const LOGS_ROUTE = "/dsh-plugin-auto-update/logs"

/** Settings the plugin page edits; every field is volatile, so edits apply live. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  /** Entry placement: "both" (sidebar + settings quick-open), "sidebar" only, or "settings" only. */
  entryLocation: z
    .union(ENTRY_LOCATIONS.map((location) => z.const(location)))
    .default(DEFAULT_ENTRY_LOCATION)
    .volatile(),
  /** Restart DSH after an update that needs a restart (manual: at once; scheduled: when idle). */
  autoRestart: z.boolean().default(false).volatile(),
  /** Bumped by the panel's check-now button; a write alone starts a cycle. */
  trigger: z.number().default(0).volatile(),
  packages: z.array(z.string()).default(["*"]).volatile(),
  allowMajor: z.boolean().default(false).volatile(),
  allowPrerelease: z.boolean().default(false).volatile(),
  dryRun: z.boolean().default(false).volatile(),
  intervalHours: z.number().default(6).volatile(),
  /** Optional five-field crontab ("0 4 * * *"), host local time; replaces intervalHours while set. */
  cron: z.string().default("").volatile(),
  initialDelayMinutes: z.number().default(1).volatile(),
  maxUpdatesPerRun: z.number().default(5).volatile(),
  registry: z.string().default("https://registry.npmjs.org").volatile(),
  timeoutMs: z.number().default(20000).volatile(),
  logPath: z.string().default("~/.dsh/plugin-auto-update.log").volatile(),
  historyPath: z.string().default("~/.dsh/plugin-auto-update-history.json").volatile(),
  historyLimit: z.number().default(200).volatile(),
})

/**
 * Mount the plugin into a profile.
 *
 * The page in the Plugins tab writes the same fields this half reads, through
 * the settings service: every field is volatile, so an edit is committed into
 * the running config object without remounting this plugin.
 *
 * @param {object} ctx Cordis context of the host.
 * @param {object} rawConfig Bundle config from cordis.patch.yml.
 */
export function apply(ctx, rawConfig) {
  /** The live config object the loader keeps updated in place. */
  const live = () => ctx.fiber?.config ?? ctx.config ?? rawConfig ?? {}
  /**
   * A volatile field is a reference the loader keeps current (`{ get(), [write] }`,
   * frozen, carrying a symbol), not the value itself; read through it so a
   * settings-page edit is visible here at once. Detected structurally rather
   * than through cosmokit: a link-installed plugin may only import the packages
   * the runtime actually ships, and cosmokit is not one of them.
   */
  const isVolatileRef = (value) => typeof value === "object"
    && value !== null
    && typeof value.get === "function"
    && Object.getOwnPropertySymbols(value).length > 0
  const pluck = (config, key) => {
    const value = config?.[key]
    return isVolatileRef(value) ? value.get() : value
  }
  /**
   * The settings document is the source of truth: it merges the bundle defaults
   * with the profile override the page writes, while the config object this
   * plugin was mounted with can still be the bundle layer alone.
   */
  const settingsFromDocument = () => {
    try {
      const forms = ctx.get?.("settings")
      const row = forms?.describe?.().find?.((item) => item.ns === NAMESPACE)
      if (row === undefined) return undefined
      return resolveSettings(row.value ?? {})
    } catch {
      return undefined
    }
  }
  const settingsOf = () => settingsFromDocument() ?? resolveSettings(
    Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, pluck(live(), key)])),
  )

  /** The HMR service when this host has one; listeners below run inside its transactions. */
  const hmrOf = () => {
    try {
      return ctx.get?.("hmr")
    } catch {
      return undefined
    }
  }
  /** The profile directory, when this host exposes it, for the crash-recovery journal. */
  const profileDir = (() => {
    try {
      const profile = ctx.get?.("profileContext")
      return typeof profile?.dir === "string" && profile.dir !== "" ? profile.dir : undefined
    } catch {
      return undefined
    }
  })()
  const agentsOf = () => {
    try {
      return ctx.get?.("agents")
    } catch {
      return undefined
    }
  }
  const updater = createUpdater({
    readSettings: settingsOf,
    logPath: settingsOf().logPath,
    profileDir,
    manager: () => {
      try {
        return ctx.get?.("pluginManager")
      } catch {
        return undefined
      }
    },
    // `ctx.get` is the non-strict service lookup: `agents` is optional in
    // headless/test profiles, and a missing registry makes the updater fail
    // closed instead of force-stopping a plugin that a session may still use.
    agents: agentsOf,
  })
  // Restart after updates that need one: manual cycles restart right after the
  // cycle finishes; scheduled cycles wait for an idle moment (no running
  // sessions). Only decisions with application "restart-required" count.
  const restartController = createRestartController({
    log: (entry) => updater.log(entry),
    readSettings: () => settingsOf(),
    isBusy: () => updater.isRunning?.() === true,
    sessionReport: () => activeSessionReport(agentsOf()),
    restart: async ({ mode, names }) => runRestart(mode, names),
  })
  /** Start the relaunch helper and stamp the restart record before this process stops. */
  async function runRestart(mode, names) {
    const plan = restartPlan()
    const result = spawnRestartHelper(plan)
    const ok = result?.ok === true
    await appendRestartRecord(DEFAULT_RESTART_HISTORY_PATH, {
      at: new Date().toISOString(),
      mode,
      plugins: Array.isArray(names) ? names : [],
      status: ok ? "started" : "failed",
      ...(ok ? { helperPid: result.helperPid } : { error: String(result?.error ?? "restart failed") }),
    }).catch(() => {})
    return result
  }
  /** Developer "restart test": restart immediately without requiring an update. */
  const runRestartTest = async () => {
    await updater.log({ kind: "restart", action: "restarting", mode: "test", plugins: [] })
    const result = await runRestart("test", [])
    await updater.log({
      kind: "restart",
      action: result?.ok === true ? "helper-started" : "failed",
      mode: "test",
      plugins: [],
      ...(result?.ok === true ? { helperPid: result.helperPid ?? null, restartLog: result.logPath } : { error: String(result?.error ?? "restart failed") }),
    })
    return result
  }
  // The page is ours; keep the settings service from generating one.
  ctx.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), "auto-update: settings presentation")
  })

  /**
   * The panel reads the update history over this route: the browser half is a
   * page, so it cannot open a file, and the history is not a setting. The route
   * is document-relative on the app's own server, carries no secrets, and is
   * registered only where a web server exists (a headless profile has none).
   */
  ctx.inject(["webServer"], (child) => {
    const handler = createHistoryRoute({
      readHistory: () => updater.readHistory(),
      clearHistory: () => updater.clearHistory(),
      limitOf: () => normalizeHistoryLimit(settingsOf().historyLimit),
    })
    child.effect(() => child.webServer.register({
      kind: "exact",
      path: HISTORY_ROUTE,
      handler,
    }), "auto-update: history route")
    // The sidebar/settings quick panels ask this route whether an update is
    // available; it only reads the registry and never installs anything.
    const statusHandler = createStatusRoute({
      readStatus: (options) => updater.checkUpdates(options),
      restartState: () => restartController.pending(),
    })
    child.effect(() => child.webServer.register({
      kind: "exact",
      path: STATUS_ROUTE,
      handler: statusHandler,
    }), "auto-update: status route")
    const restartsHandler = createRestartsRoute({
      readRestarts: async () => {
        await syncRestartHistoryFromLog({
          logPath: settingsOf().logPath,
          historyPath: DEFAULT_RESTART_HISTORY_PATH,
        }).catch(() => {})
        const document = await readRestartHistoryDocument(DEFAULT_RESTART_HISTORY_PATH)
        return {
          records: document.records,
          historyPath: DEFAULT_RESTART_HISTORY_PATH,
          limit: RESTART_HISTORY_LIMIT,
        }
      },
    })
    child.effect(() => child.webServer.register({
      kind: "exact",
      path: RESTARTS_ROUTE,
      handler: restartsHandler,
    }), "auto-update: restarts route")
    const restartTestHandler = createRestartTestRoute({ restartTest: runRestartTest })
    child.effect(() => child.webServer.register({
      kind: "exact",
      path: RESTART_TEST_ROUTE,
      handler: restartTestHandler,
    }), "auto-update: restart test route")
    const logsHandler = createLogsRoute({
      readLogs: ({ lines }) => readRuntimeLogs({
        updateLogPath: settingsOf().logPath,
        helperLogPath: DEFAULT_RESTART_LOG,
        lines,
      }),
    })
    child.effect(() => child.webServer.register({
      kind: "exact",
      path: LOGS_ROUTE,
      handler: logsHandler,
    }), "auto-update: logs route")
  })

  /**
   * One timeout drives everything: when it fires the settings are read again,
   * so switching the feature on takes effect without a restart. A disabled
   * plugin, or one whose crontab cannot be parsed, wakes up once a minute to
   * look for edited settings; an enabled one sleeps until its next due instant.
   */
  let timer
  let stopped = false
  /** Node clamps one timeout above this many milliseconds; longer waits re-arm on wake. */
  const MAX_TIMER_MS = 2_147_483_647
  /** A manual click that hits a cycle already in progress waits this long before trying again. */
  const MANUAL_RETRY_MS = 750
  const MAX_MANUAL_RETRIES = 80
  let dueAt = 0
  let firstCycle = true
  let lastCycleFinishedAt = 0
  let lastEnabled = settingsOf().enabled === true
  const arm = (delayMs) => {
    if (stopped) return
    clearTimeout(timer)
    const delay = Math.max(50, delayMs)
    dueAt = Date.now() + delay
    timer = setTimeout(fire, Math.min(delay, MAX_TIMER_MS))
    timer.unref?.()
  }
  /** Read the settings, write the plan to the log when asked, and arm the next wake-up. */
  const resize = async (logSchedule) => {
    if (stopped) return
    const settings = settingsOf()
    const enabledNow = settings.enabled === true
    if (enabledNow && !lastEnabled) {
      firstCycle = true
    }
    lastEnabled = enabledNow
    const plan = planDelay(settings, Date.now(), { first: firstCycle, lastCycleFinishedAt })
    if (logSchedule === true) {
      await updater.log({
        kind: "schedule",
        enabled: enabledNow,
        mode: plan.mode,
        ...plan.cron === undefined ? {} : { cron: plan.cron },
        ...plan.error === undefined ? {} : { error: plan.error },
        ...plan.nextAt === undefined ? {} : { nextAt: plan.nextAt },
        firstCheckMinutes: settings.initialDelayMinutes,
        intervalHours: settings.intervalHours,
      })
    }
    if (stopped) return
    arm(plan.mode === "cron" || plan.mode === "interval" ? plan.delayMs : POLL_MS)
  }
  const runScheduledCycle = async () => {
    if (stopped) return
    let result
    try {
      // The timer may have been created inside a root context; start the
      // manager work with HMR's transaction context cleared either way.
      result = await runOutsideHmr(hmrOf(), () => updater.runOnce())
    } catch (error) {
      await updater.log({ kind: "cycle", error: String(error?.message ?? error) })
    }
    firstCycle = false
    lastCycleFinishedAt = Date.now()
    lastEnabled = settingsOf().enabled === true
    await resize(false)
    if (!stopped && result !== undefined && Array.isArray(result?.decisions)) {
      void restartController.request({ mode: "auto", decisions: result.decisions }).catch(() => {})
    }
  }
  const fire = async () => {
    if (stopped) return
    // Timers can fire a touch early, and a wait longer than Node's timeout
    // limit was armed in slices: wait out whatever remains of the real due
    // instant instead of recomputing a crontab that would skip this minute.
    const now = Date.now()
    if (now < dueAt) return arm(dueAt - now)
    const settings = settingsOf()
    if (settings.enabled !== true) return resize(false)
    const plan = planDelay(settings, Date.now(), { first: firstCycle, lastCycleFinishedAt })
    if (plan.mode !== "cron" && plan.mode !== "interval") return resize(false)
    await runScheduledCycle()
  }
  const schedule = async () => {
    await resize(true)
  }

  ctx.effect(() => {
    // A rejected bootstrap must not be an unhandled rejection: on a host that
    // turns those into a process exit, the whole plugin tree would never finish
    // loading and the web app would never report ready.
    void schedule().catch(() => {})
    return () => {
      stopped = true
      clearTimeout(timer)
      restartController.dispose()
    }
  }, "auto-update: schedule")

  // Recover an update that was interrupted by a process exit (crash, forced
  // kill, closed window): journal.js wrote the intent before removeBundle, so
  // now restore the bundle selection / reinstall the previous version / finish
  // the target selection. Run after startup settles, outside any HMR transaction;
  // runOnce also calls recovery before each cycle.
  ctx.effect(() => {
    if (profileDir === undefined) return () => {}
    const recoveryTimer = setTimeout(() => {
      if (stopped) return
      void runOutsideHmr(hmrOf(), () => updater.recover()).catch(() => {})
    }, 1200)
    recoveryTimer.unref?.()
    return () => clearTimeout(recoveryTimer)
  }, "auto-update: crash recovery")

  // A settings edit is the only event that starts update work outside the
  // timer. `plugin-manager/changed` is deliberately NOT a trigger: DSH's own
  // plugin marketplace and the plugin manager page emit it while they install
  // or update bundles themselves. Starting our own remove/install cycle from
  // that event made two managers operate on the same profile concurrently
  // (the marketplace's install and our cycle raced over the same package, and
  // its final reinstall silently replaced the version our cycle had reported).
  // The timer and the panel's explicit "Check now" (which writes `trigger`)
  // remain the only entry points; management changes made elsewhere are left
  // to whoever made them.
  ctx.effect(() => {
    // The loader emits this one filtered to the edited plugin's own fiber, so it
    // must be heard here rather than on the root.
    let lastTrigger = settingsOf().trigger
    let retryTimer
    let retries = 0
    const manualRun = (attempt = 0) => {
      // Settings writes are committed through HMR; the manager call must start
      // outside that transaction or HMR refuses to nest transactions.
      const pending = Promise.resolve(runOutsideHmr(hmrOf(), () => updater.runOnce({ force: true, manual: true })))
      pending.then((result) => {
        // A click that lands while a cycle is already running (often the
        // scheduled initial look) is retried for up to a minute instead of
        // being lost; a real run starts as soon as the busy one finishes.
        if (result?.skipped !== "busy" || stopped) {
          retries = 0
          if (!stopped && result !== undefined && Array.isArray(result?.decisions)) {
            void restartController.request({ mode: "manual", decisions: result.decisions }).catch(() => {})
          }
          return
        }
        if (attempt >= MAX_MANUAL_RETRIES) return
        retries = attempt + 1
        retryTimer = setTimeout(() => {
          if (stopped) return
          manualRun(attempt + 1)
        }, MANUAL_RETRY_MS)
        retryTimer.unref?.()
      }).catch(() => {})
    }
    const listener = (paths) => {
      const settings = settingsOf()
      // The panel's Check now button changes `trigger`. That is an explicit
      // manual check and runs one cycle even when the schedule switch is off;
      // edits to other fields keep honouring the schedule switch.
      const triggerChanged = settings.trigger !== lastTrigger
      const eventNamesTrigger = Array.isArray(paths) && paths.some((path) => Array.isArray(path) && path.at(-1) === "trigger")
      const manual = triggerChanged || eventNamesTrigger
      lastTrigger = settings.trigger
      if (manual) {
        retries = 0
        manualRun(0)
        return
      }
      // Any other setting may change when the next look is due (the switch,
      // the crontab, the interval or the first delay); re-plan instead of
      // changing the installed package just because a policy was edited.
      void restartController.refresh().catch(() => {})
      void resize(false).catch(() => {})
    }
    const off = ctx.on?.("loader/volatile-update", listener)
    return () => {
      if (typeof off === "function") off()
      ctx.off?.("loader/volatile-update", listener)
      clearTimeout(retryTimer)
    }
  }, "auto-update: settings changes")

  // Fold restarts recorded before the restart-history file existed (helper-started
  // lines in the update log) into the new restart timeline.
  void syncRestartHistoryFromLog({
    logPath: settingsOf().logPath,
    historyPath: DEFAULT_RESTART_HISTORY_PATH,
  }).catch(() => {})
  void updater.log({ kind: "plugin-started", pid: process.pid, platform: process.platform }).catch(() => {})
}
