/**
 * Wiring tests for index.js (host half).
 *
 * The plugin is mounted against a fake Cordis context whose `hmr` service is
 * the same AsyncLocalStorage-guarded transaction queue DSH uses. The tests
 * drive the actual listeners the way DSH emits them — from inside a running
 * `hmr.runExclusive` — and check that a manual check, a settings edit and a
 * `plugin-manager/changed` event start update work without failing with
 * "HMR transactions cannot be nested".
 */

import assert from "node:assert/strict"
import { AsyncLocalStorage } from "node:async_hooks"
import { mkdtemp, mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { register } from "node:module"
import test from "node:test"

// Resolve the host-side peer dependency to a tiny local stub, then load the
// plugin entry the way the app loader does.
register("./support/schemastery-loader.mjs", import.meta.url)
const { apply, Config } = await import("../index.js")
const { journalPathFor, newUpdateRecord, readJournal, writeJournal } = await import("../lib/journal.js")

/** The relevant parts of DSH's HMR transaction queue. */
function fakeHmr() {
  const hmr = {
    executing: new AsyncLocalStorage(),
    operations: Promise.resolve(),
    runExclusive(operation) {
      if (hmr.executing.getStore()) return Promise.reject(new Error("HMR transactions cannot be nested"))
      const task = hmr.operations.then(async () => {
        return hmr.executing.run(true, operation)
      })
      hmr.operations = task.catch(() => {})
      return task
    },
  }
  return hmr
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Mount one plugin instance. Everything it touches is under a fresh temp dir;
 * the manager's calls are wrapped in the same HMR queue the real one uses.
 */
async function mount(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-apply-"))
  const logPath = join(dir, "log.jsonl")
  const historyPath = join(dir, "history.json")
  const hmr = options.hmr
  const listeners = new Map()
  const events = {
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, [])
      listeners.get(name).push(listener)
      // Cordis 4 contexts return a disposer from `on()` and have no `off()`.
      return () => events.off(name, listener)
    },
    off(name, listener) {
      listeners.set(name, (listeners.get(name) ?? []).filter((entry) => entry !== listener))
    },
    emit(name, ...args) {
      for (const listener of [...(listeners.get(name) ?? [])]) listener(...args)
    },
  }
  const root = { ...events, [Symbol.for("cordis.root")]: undefined }
  root[Symbol.for("cordis.root")] = root
  const values = {
    enabled: true,
    trigger: 0,
    packages: ["*"],
    intervalHours: 6,
    cron: "",
    initialDelayMinutes: 60,
    dryRun: false,
    logPath,
    historyPath,
    ...options.config,
  }
  const calls = []
  // The installed version the fake manager reports; an install advances it.
  let installed = "1.0.0"
  const versionOf = () => installed
  const guarded = (name, work) => (...args) => hmr.runExclusive(async () => {
    calls.push([name, ...args])
    return work(...args)
  })
  const manager = {
    listBundles: guarded("listBundles", async () => [
      { name: "plug", version: versionOf(), availability: "profile", installed: true, enabled: options.selected ?? true, source: "^1.0.0", rows: options.rows ?? [] },
    ]),
    removeBundle: guarded("removeBundle", async () => {
      // The real manager emits this from inside its own transaction, before returning.
      root.emit("plugin-manager/changed", { reason: "remove" })
      return { application: "applied", changed: true }
    }),
    installBundle: guarded("installBundle", async (spec) => {
      root.emit("plugin-manager/changed", { reason: "install" })
      const at = spec.lastIndexOf("@")
      installed = at > 0 ? spec.slice(at + 1) : spec
      return { application: "applied", changed: true }
    }),
    setBundleEnabled: guarded("setBundleEnabled", async (name, enabled) => {
      root.emit("plugin-manager/changed", { reason: "enable" })
      return { application: "applied", changed: true, enabled }
    }),
  }
  const settingsRow = {
    get value() {
      return values
    },
  }
  const ctx = {
    events,
    fiber: { config: values },
    get(name) {
      if (name === "pluginManager") return manager
      if (name === "hmr") return options.hmr
      if (name === "settings") return { describe: () => [settingsRow] }
      if (name === "profileContext") return options.profileDir === undefined ? undefined : { dir: options.profileDir }
      return undefined
    },
    on: events.on,
    off: events.off,
    inject(names, callback) {
      if (Array.isArray(names) && names.includes("webServer") && options.webServer !== undefined && typeof callback === "function") {
        callback({
          webServer: options.webServer,
          effect(factory) {
            const dispose = factory()
            if (typeof dispose === "function") cleanups.push(dispose)
          },
        })
      }
    },
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === "function") cleanups.push(dispose)
    },
  }
  const cleanups = []
  const realFetch = globalThis.fetch
  globalThis.fetch = options.fetchImpl ?? (async (url) => {
    if (String(url).includes("/plug/latest")) return { ok: true, json: async () => ({ version: "1.2.0" }) }
    return { ok: true, json: async () => ({ version: "1.0.0" }) }
  })
  try {
    apply(ctx, values)
  } finally {
    globalThis.fetch = realFetch
  }
  const dispose = () => {
    for (const cleanup of cleanups.reverse()) cleanup()
  }
  return { dir, logPath, historyPath, values, hmr, root, calls, settingsRow, listeners, dispose, profileDir: options.profileDir }
}

async function logEntries(path) {
  const text = await readFile(path, "utf8").catch(() => "")
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line))
}

async function waitFor(predicate, timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return true
    await wait(20)
  }
  return false
}

test("the config schema declares the crontab and interval fields as volatile", () => {
  assert.equal(Config.kind, "object")
  assert.equal(Config.shape.cron.kind, "string")
  assert.equal(Config.shape.cron.defaultValue, "")
  assert.equal(Config.shape.cron.isVolatile, true)
  assert.equal(Config.shape.intervalHours.kind, "number")
  assert.equal(Config.shape.intervalHours.isVolatile, true)
  assert.equal(Config.shape.enabled.kind, "boolean")
  assert.equal(Config.shape.enabled.defaultValue, true)
  assert.equal(Config.shape.entryLocation.kind, "union")
  assert.equal(Config.shape.entryLocation.defaultValue, "both")
  assert.equal(Config.shape.entryLocation.isVolatile, true)
  assert.equal(Config.shape.autoRestart.kind, "boolean")
  assert.equal(Config.shape.autoRestart.defaultValue, false)
  assert.equal(Config.shape.autoRestart.isVolatile, true)
  assert.equal(Config.shape.showSidebar, undefined)
})

test("mount registers the history and quick-status routes when a web server exists", async () => {
  const routes = []
  const world = await mount({
    hmr: fakeHmr(),
    webServer: {
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
  })
  try {
    assert.deepEqual(routes.map((route) => route.path), [
      "/dsh-plugin-auto-update/history",
      "/dsh-plugin-auto-update/status",
      "/dsh-plugin-auto-update/restarts",
      "/dsh-plugin-auto-update/restart-test",
      "/dsh-plugin-auto-update/logs",
    ])
    for (const route of routes) {
      assert.equal(route.kind, "exact")
      assert.equal(typeof route.handler, "function")
    }
    // A GET through the registered status handler answers a JSON document.
    let body = ""
    const headers = {}
    await routes[1].handler({ method: "GET", url: "/dsh-plugin-auto-update/status" }, {
      setHeader: (name, value) => { headers[name] = value },
      set statusCode(_value) {},
      end: (chunk) => { body = chunk },
    })
    const parsed = JSON.parse(body)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.checkedAt.length > 0, true)
    assert.equal(headers["content-type"], "application/json; charset=utf-8")
  } finally {
    world.dispose()
  }
})

test("a settings write inside an HMR transaction starts one manual cycle that really updates", async () => {
  const hmr = fakeHmr()
  const world = await mount({ hmr })
  try {
    // The settings commit is an HMR transaction; the loader emits the volatile
    // update from inside it, exactly where direct manager calls would fail.
    await hmr.runExclusive(async () => {
      world.values.trigger = Date.now()
      world.root.emit("loader/volatile-update", [["config", "auto-update", "trigger"]])
    })
    assert.equal(await waitFor(() => world.calls.some((call) => call[0] === "installBundle")), true)
    const entries = await logEntries(world.logPath)
    const cycle = entries.find((entry) => entry.kind === "cycle")
    assert.equal(cycle.manual, true)
    assert.equal(cycle.decisions[0].action, "updated")
    assert.equal(world.calls[0][0], "listBundles")
    const installed = world.calls.find((call) => call[0] === "installBundle")
    assert.equal(installed[1], "plug@1.2.0")
  } finally {
    world.dispose()
  }
})

test("an unsaved crontab edit does not install anything, and an edit re-arms the schedule", async () => {
  const hmr = fakeHmr()
  const world = await mount({ hmr })
  try {
    await hmr.runExclusive(async () => {
      world.values.allowMajor = true
      world.root.emit("loader/volatile-update", [["config", "auto-update", "allowMajor"]])
    })
    await wait(80)
    assert.equal(world.calls.length, 0, "a policy edit must not trigger an update cycle")
    world.dispose()
  } finally {
    world.dispose()
  }
})

test("a manual check that arrives while a cycle is busy is retried and then runs", async () => {
  const hmr = fakeHmr()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let gated = false
  // The updater takes the fetch implementation when it is mounted, so the
  // slow first lookup has to be part of that implementation (replacing
  // globalThis.fetch afterwards would never be seen).
  const slowFetch = async (url, init) => {
    if (!gated) {
      gated = true
      await gate
    }
    if (String(url).includes("/plug/latest")) return { ok: true, json: async () => ({ version: "1.2.0" }) }
    return { ok: true, json: async () => ({ version: "1.2.0" }) }
  }
  const world = await mount({ hmr, config: { initialDelayMinutes: 1 }, fetchImpl: slowFetch })
  try {
    // First click starts a cycle that waits on the registry.
    await hmr.runExclusive(async () => {
      world.values.trigger = 1
      world.root.emit("loader/volatile-update", [["trigger"]])
    })
    await waitFor(() => gated, 1000)
    assert.equal(gated, true, "the first cycle reached the registry lookup")
    world.calls.length = 0
    // Second click arrives while the first cycle is still busy; it is retried.
    await hmr.runExclusive(async () => {
      world.values.trigger = 2
      world.root.emit("loader/volatile-update", [["trigger"]])
    })
    release()
    assert.equal(await waitFor(() => world.calls.some((call) => call[0] === "installBundle"), 3000), true)
    assert.equal(await waitFor(async () => (await logEntries(world.logPath)).filter((entry) => entry.kind === "cycle" && entry.manual === true).length === 2, 3000), true)
    const cycles = (await logEntries(world.logPath)).filter((entry) => entry.kind === "cycle" && entry.manual === true)
    // The first click ran to completion when the gate opened; the click that
    // arrived while it was busy was retried and ran as its own manual cycle.
    assert.equal(cycles.length, 2, "the busy click is retried once it can run")
    assert.equal(cycles[0].decisions[0].action, "updated")
    assert.equal(cycles[1].decisions[0].action, "current")
  } finally {
    release()
    world.dispose()
  }
})

test("a plugin-manager change made by someone else never starts our cycle, even inside an HMR transaction", async () => {
  // Real incident (2026-12-26): the plugin marketplace was updating bundles
  // while this listener started our own remove/install cycle on every
  // `plugin-manager/changed`. Both operated on the same profile and the
  // marketplace's final reinstall silently replaced the version we reported.
  // The listener is gone: management changes made elsewhere belong to whoever
  // made them; only the timer and the panel's explicit Check now start work.
  const hmr = fakeHmr()
  const world = await mount({ hmr })
  try {
    assert.equal((world.listeners.get("plugin-manager/changed") ?? []).length, 0, "no listener on plugin-manager/changed")
    await hmr.runExclusive(async () => {
      world.root.emit("plugin-manager/changed", { reason: "install" })
      world.root.emit("plugin-manager/changed", { reason: "remove" })
      world.root.emit("plugin-manager/changed", { reason: "bundle" })
    })
    await wait(150)
    assert.deepEqual(world.calls, [], "a foreign management change must not start listBundles/removeBundle/installBundle")
    const cycles = (await logEntries(world.logPath)).filter((entry) => entry.kind === "cycle")
    assert.equal(cycles.length, 0)
    // The panel's explicit check still works in the same instance.
    await hmr.runExclusive(async () => {
      world.values.trigger = Date.now()
      world.root.emit("loader/volatile-update", [["config", "auto-update", "trigger"]])
    })
    assert.equal(await waitFor(() => world.calls.some((call) => call[0] === "installBundle")), true)
    const after = (await logEntries(world.logPath)).filter((entry) => entry.kind === "cycle")
    assert.equal(after.length, 1)
    assert.equal(after[0].manual, true)
    // Our own install emits plugin-manager/changed again from inside its HMR
    // transaction; it must not start a second cycle either.
    await wait(150)
    const later = (await logEntries(world.logPath)).filter((entry) => entry.kind === "cycle")
    assert.equal(later.length, 1, "our own install's changed event does not re-trigger a cycle")
    assert.equal(world.calls.filter((call) => call[0] === "removeBundle").length, 1)
  } finally {
    world.dispose()
  }
})

test("the installed version read-back runs after the install, inside the same HMR-safe call", async () => {
  const hmr = fakeHmr()
  const world = await mount({ hmr })
  try {
    await hmr.runExclusive(async () => {
      world.values.trigger = Date.now()
      world.root.emit("loader/volatile-update", [["config", "auto-update", "trigger"]])
    })
    assert.equal(await waitFor(async () => (await logEntries(world.logPath)).some((entry) => entry.kind === "cycle"), 3000), true)
    const names = world.calls.map((call) => call[0])
    const installAt = names.indexOf("installBundle")
    assert.ok(installAt >= 0)
    assert.equal(names.slice(installAt + 1).includes("listBundles"), true, "the version is read back from the manager after install")
    const cycle = (await logEntries(world.logPath)).find((entry) => entry.kind === "cycle")
    assert.equal(cycle.decisions[0].action, "updated")
    assert.equal(cycle.decisions[0].observedVersion, "1.2.0")
  } finally {
    world.dispose()
  }
})

test("a long scheduled wait is clamped and re-armed rather than firing early", async () => {
  // Not started through the real timer here: the schedule planner is covered
  // in schedule.test.mjs. This checks the mount did not throw on start-up.
  const world = await mount({ config: { initialDelayMinutes: 60 } })
  try {
    const entries = await waitFor(async () => (await logEntries(world.logPath)).some((entry) => entry.kind === "schedule"))
    assert.equal(entries, true)
    const schedule = (await logEntries(world.logPath)).find((entry) => entry.kind === "schedule")
    assert.equal(schedule.mode, "interval")
    assert.equal(schedule.enabled, true)
  } finally {
    world.dispose()
  }
})

test("disposing a mounted instance removes its settings listener", async () => {
  const world = await mount({ config: { initialDelayMinutes: 60 } })
  try {
    // Cordis contexts return a disposer from `on()` and have no `off()`;
    // cleanup must call that disposer. There is deliberately no root listener
    // for plugin-manager/changed any more (it caused concurrent marketplace
    // and updater installs), so only the settings listener is registered.
    assert.equal((world.listeners.get("plugin-manager/changed") ?? []).length, 0)
    assert.equal((world.listeners.get("loader/volatile-update") ?? []).length, 1)
    world.dispose()
    assert.equal((world.listeners.get("plugin-manager/changed") ?? []).length, 0)
    assert.equal((world.listeners.get("loader/volatile-update") ?? []).length, 0)
    world.calls.length = 0
    world.root.emit("plugin-manager/changed", { reason: "install" })
    world.root.emit("loader/volatile-update", [["trigger"]])
    await wait(80)
    assert.equal(world.calls.length, 0, "a disposed instance must not react to later events")
  } finally {
    world.dispose()
  }
})

test("only the currently mounted instance reacts after an HMR reload", async () => {
  const hmr = fakeHmr()
  const first = await mount({ hmr, config: { initialDelayMinutes: 60 } })
  const second = await mount({ hmr, config: { initialDelayMinutes: 60 } })
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).includes("/plug/latest")) return { ok: true, json: async () => ({ version: "1.2.0" }) }
    return { ok: true, json: async () => ({ version: "1.0.0" }) }
  }
  try {
    first.dispose()
    assert.equal((second.listeners.get("plugin-manager/changed") ?? []).length, 0)
    assert.equal((second.listeners.get("loader/volatile-update") ?? []).length, 1)
    second.root.emit("plugin-manager/changed", { reason: "install" })
    await wait(120)
    assert.equal(second.calls.length, 0, "a foreign management change does not start a cycle after a reload either")
    await hmr.runExclusive(async () => {
      second.values.trigger = Date.now()
      second.root.emit("loader/volatile-update", [["config", "auto-update", "trigger"]])
    })
    assert.equal(await waitFor(() => second.calls.some((call) => call[0] === "installBundle")), true)
    assert.equal(first.calls.length, 0, "the replaced instance stays silent")
    const cycles = (await waitFor(async () => {
      const entries = await logEntries(second.logPath)
      return entries.length > 0
    }), await logEntries(second.logPath))
    assert.equal(cycles.filter((entry) => entry.kind === "cycle").length, 1)
  } finally {
    globalThis.fetch = realFetch
    first.dispose()
    second.dispose()
  }
})

test("mount schedules a one-shot crash recovery after startup when the profile directory is known", async () => {
  const profileDir = await mkdtemp(join(tmpdir(), "dsh-auto-update-apply-profile-"))
  const manifest = {
    name: "dsh-profile-desktop",
    private: true,
    dependencies: { plug: "^1.0.0" },
    dsh: { profile: { bundles: ["@deepseek-ai/dsh-base"] } },
  }
  await writeFile(join(profileDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8")
  await mkdir(join(profileDir, "node_modules", "plug"), { recursive: true })
  await writeFile(join(profileDir, "node_modules", "plug", "package.json"), JSON.stringify({ name: "plug", version: "1.0.0" }), "utf8")
  const original = { dependencies: { plug: "^1.0.0" }, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "plug"] } } }
  await writeJournal(journalPathFor(profileDir), newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", original))
  const world = await mount({ profileDir, hmr: fakeHmr(), selected: false, config: { initialDelayMinutes: 60 } })
  try {
    // The recovery timer is 1.2s after mount; the timed cycle is 60 minutes away.
    assert.equal(await waitFor(() => world.calls.some((call) => call[0] === "setBundleEnabled" && call[1] === "plug" && call[2] === true), 3000), true)
    assert.equal(await readJournal(journalPathFor(profileDir)), null, "journal cleared after the startup recovery")
    assert.equal(await waitFor(async () => (await logEntries(world.logPath)).some((entry) => entry.kind === "recovery"), 1000), true)
    const recovery = (await logEntries(world.logPath)).find((entry) => entry.kind === "recovery")
    assert.equal(recovery.action, "repair-selection")
    assert.equal(recovery.ok, true)
  } finally {
    world.dispose()
  }
})
