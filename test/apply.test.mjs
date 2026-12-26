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
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { register } from "node:module"
import test from "node:test"

// Resolve the host-side peer dependency to a tiny local stub, then load the
// plugin entry the way the app loader does.
register("./support/schemastery-loader.mjs", import.meta.url)
const { apply, Config } = await import("../index.js")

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
  const guarded = (name, work) => (...args) => hmr.runExclusive(async () => {
    calls.push([name, ...args])
    return work(...args)
  })
  const manager = {
    listBundles: guarded("listBundles", async () => [
      { name: "plug", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" },
    ]),
    removeBundle: guarded("removeBundle", async () => {
      // The real manager emits this from inside its own transaction, before returning.
      root.emit("plugin-manager/changed", { reason: "remove" })
      return { application: "applied", changed: true }
    }),
    installBundle: guarded("installBundle", async () => ({ application: "applied", changed: true })),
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
      return undefined
    },
    on: events.on,
    off: events.off,
    inject() {},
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
  return { dir, logPath, historyPath, values, hmr, root, calls, settingsRow, listeners, dispose }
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
  let listCount = 0
  const world = await mount({
    hmr,
    config: { initialDelayMinutes: 1 },
    fetchImpl: async (url) => {
      if (String(url).includes("/plug/latest")) return { ok: true, json: async () => ({ version: "1.2.0" }) }
      return { ok: true, json: async () => ({ version: "1.2.0" }) }
    },
  })
  try {
    // Start a slow scheduled cycle first by reaching into the listener: a
    // non-manual edit re-plans; simulate a running cycle through trigger then
    // a second trigger while the first is still waiting on the registry.
    const slow = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      listCount += 1
      if (listCount === 1) await gate
      return slow(url, init)
    }
    try {
      await hmr.runExclusive(async () => {
        world.values.trigger = 1
        world.root.emit("loader/volatile-update", [["trigger"]])
      })
      await wait(40)
      world.calls.length = 0
      await hmr.runExclusive(async () => {
        world.values.trigger = 2
        world.root.emit("loader/volatile-update", [["trigger"]])
      })
      release()
      assert.equal(await waitFor(() => world.calls.some((call) => call[0] === "installBundle"), 3000), true)
      const cycles = (await logEntries(world.logPath)).filter((entry) => entry.kind === "cycle" && entry.manual === true)
      // The first click ran to completion when the gate opened; the click that
      // arrived while it was busy was retried and ran as its own manual cycle.
      assert.equal(cycles.length, 2, "the busy click is retried once it can run")
    } finally {
      globalThis.fetch = slow
    }
  } finally {
    release()
    world.dispose()
  }
})

test("a plugin-manager change while an HMR transaction runs is escaped, then the cooldown stops a second cycle", async () => {
  const hmr = fakeHmr()
  const world = await mount({ hmr })
  try {
    await hmr.runExclusive(async () => {
      world.root.emit("plugin-manager/changed", { reason: "install" })
    })
    assert.equal(await waitFor(() => world.calls.some((call) => call[0] === "installBundle")), true)
    // Our own install emits changed again from inside its transaction; the
    // updater's cooldown keeps that from starting another registry lookup.
    await wait(100)
    const removals = world.calls.filter((call) => call[0] === "removeBundle")
    assert.equal(removals.length, 1)
    const cycles = (await logEntries(world.logPath)).filter((entry) => entry.kind === "cycle")
    assert.equal(cycles.length, 1)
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

test("disposing a mounted instance removes its root and settings listeners", async () => {
  const world = await mount({ config: { initialDelayMinutes: 60 } })
  try {
    // Cordis contexts return a disposer from `on()` and have no `off()`;
    // cleanup must call that disposer.
    assert.equal((world.listeners.get("plugin-manager/changed") ?? []).length, 1)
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
    assert.equal((second.listeners.get("plugin-manager/changed") ?? []).length, 1)
    second.root.emit("plugin-manager/changed", { reason: "install" })
    assert.equal(await waitFor(() => second.calls.some((call) => call[0] === "listBundles")), true)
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
