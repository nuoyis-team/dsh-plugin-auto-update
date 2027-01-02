/**
 * Browser-half wiring test.
 *
 * The module is loaded the way the client module loader loads plugins, with a
 * stubbed React and a fake plugin context, so the test sees which slot the
 * section registers into without rendering anything.
 */

import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import test from "node:test"
import vm from "node:vm"

const SOURCE = await readFile(join(import.meta.dirname, "..", "lib", "client.js"), "utf8")

/** Run the module against the stubs and return what it registered. */
function load(options = {}) {
  const registered = []
  let module
  const require = (name) => {
    if (name === "react") {
      return {
        useSyncExternalStore: () => ({}),
        useState: () => [{ status: "ready", bundles: [] }, () => {}],
        useEffect: () => {},
        useRef: () => ({ current: undefined }),
      }
    }
    if (name === "react/jsx-runtime") {
      return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }
    }
    if (name === "@deepseek-ai/dsh-client-ui-primitives") {
      return { Switch: () => null }
    }
    throw new Error(`unexpected require: ${name}`)
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: (definition) => {
          module = definition.factory(require)
        },
      },
    },
    document: {
      documentElement: { lang: "zh-CN" },
      querySelector: () => null,
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild: () => {} },
    },
    navigator: { language: "zh-CN" },
    URL,
    console,
  }
  const context = vm.createContext(sandbox)
  if (typeof options.fetch === "function") {
    // A page-like fetch: it throws unless it runs on its own global object,
    // which is exactly what a browser does to a detached `window.fetch`.
    sandbox.fetch = options.fetch(vm.runInContext("globalThis", context))
  }
  vm.runInContext(SOURCE, context, { filename: "client.js" })

  const disposers = []
  const form = options.form ?? {
    getSnapshot: () => ({ status: "ready", writable: true, value: { enabled: false } }),
    subscribe: () => () => {},
    set: async () => true,
    dispose: async () => {},
  }
  const locale = {
    register: () => () => {},
    bind: () => (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`),
    subscribe: () => () => {},
    getSnapshot: () => ({ revision: 1, active: "zh-CN" }),
  }
  const ctx = {
    locale,
    effect: (factory) => {
      const dispose = factory()
      if (typeof dispose === "function") disposers.push(dispose)
      return () => {}
    },
    configForms: { get: () => form, describe: options.mirror },
    get: options.get,
    remote: options.remote ?? { pluginManager: { listBundles: async () => [] } },
    slots: {
      inject: (name, register) => {
        register()
        return () => {}
      },
      register: (options, component) => {
        const entry = { options, component, disposed: false }
        registered.push(entry)
        return () => {
          entry.disposed = true
        }
      },
    },
  }
  module.apply(ctx)
  return { registered, module, disposers, form }
}

test("plugin detail sections, sidebar quick panel and settings section register", () => {
  const { registered, module } = load()
  assert.deepEqual(Array.from(module.inject), ["slots", "locale", "configForms", "remote", "remote.pluginManager", "remote.settings"])
  assert.deepEqual(
    registered.map((entry) => [entry.options.name, entry.options.id ?? entry.options.key]),
    [
      ["plugins.detail.section", "auto-update"],
      ["plugins.detail.section", "auto-update-history"],
      ["main", "auto-update"],
      ["sidebar.panellist", "auto-update"],
      ["settings.section", "auto-update"],
      ["settings.section.icon", "auto-update"],
    ],
  )
  const detail = registered.filter((entry) => entry.options.name === "plugins.detail.section")
  assert.deepEqual(detail.map((entry) => entry.options.order), [40, 50])
  assert.equal(registered.find((entry) => entry.options.name === "sidebar.panellist").options.order, 25)
  assert.equal(registered.find((entry) => entry.options.name === "settings.section").options.order, 45)
  for (const entry of registered) assert.equal(typeof entry.component, "function")
})

test("entryLocation gates the sidebar entry while the main panel stays registered", () => {
  let snapshot = { status: "ready", writable: true, value: { enabled: true, entryLocation: "both" } }
  const listeners = new Set()
  const form = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set: async () => true,
    dispose: async () => {},
  }
  const selections = []
  const layout = {
    panelInfo: { getSnapshot: () => ({ activePanelId: "auto-update" }) },
    selectPanel: (id) => selections.push(id),
  }
  const { registered, module } = load({ form, get: (name) => (name === "layout" ? layout : undefined) })
  assert.deepEqual(registered.map((entry) => entry.options.name), [
    "plugins.detail.section",
    "plugins.detail.section",
    "main",
    "sidebar.panellist",
    "settings.section",
    "settings.section.icon",
  ])
  const main = registered.find((entry) => entry.options.name === "main")
  const firstRow = registered.find((entry) => entry.options.name === "sidebar.panellist")
  assert.equal(firstRow.options.id, "auto-update")
  assert.equal(firstRow.options.order, 25)
  // "settings" hides the sidebar icon (leaving our active panel first) but keeps main.
  snapshot = { ...snapshot, value: { ...snapshot.value, entryLocation: "settings" } }
  for (const listener of [...listeners]) listener()
  assert.equal(firstRow.disposed, true)
  assert.equal(main.disposed, false)
  assert.deepEqual(selections, [null])
  assert.equal(registered.filter((entry) => entry.options.name === "sidebar.panellist" && entry.disposed === false).length, 0)
  // "sidebar" and an unknown value (normalized to "both") both register the row again.
  snapshot = { ...snapshot, value: { ...snapshot.value, entryLocation: "sidebar" } }
  for (const listener of [...listeners]) listener()
  assert.equal(registered.filter((entry) => entry.options.name === "sidebar.panellist" && entry.disposed === false).length, 1)
  snapshot = { ...snapshot, value: { ...snapshot.value, entryLocation: "nonsense" } }
  for (const listener of [...listeners]) listener()
  assert.equal(registered.filter((entry) => entry.options.name === "sidebar.panellist" && entry.disposed === false).length, 1)
  assert.equal(module.internals.normalizeEntryLocation("settings"), "settings")
  assert.equal(module.internals.normalizeEntryLocation("sidebar"), "sidebar")
  assert.equal(module.internals.normalizeEntryLocation("nonsense"), "both")
  assert.equal(module.internals.normalizeEntryLocation(undefined), "both")
  // The close button stays a pure layout action.
  assert.ok(SOURCE.includes("onClick: closeSidebar"))
  assert.ok(SOURCE.includes("current.selectPanel(null)"))
  assert.ok(!SOURCE.includes("showSidebar"))
  assert.equal(typeof main.component({}), "object")
})

test("loading twice does not throw on a missing document body", () => {
  assert.doesNotThrow(() => load())
})

test("a remote answer is unwrapped, and a refusal keeps its reason", () => {
  const { module } = load()
  const { listFromResponse, installedBundles } = module.internals
  const rows = [{ name: "plug", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" }]
  assert.deepEqual(installedBundles(listFromResponse({ ok: true, value: rows })).map((item) => item.name), ["plug"])
  assert.throws(() => listFromResponse({ ok: false, error: { code: "unavailable" } }), /unavailable/)
  assert.throws(() => listFromResponse(undefined), /refused/)
  assert.deepEqual(installedBundles(listFromResponse({ ok: true, value: [] })), [])
})

test("a bundle is labelled with why it cannot update", () => {
  const { module } = load()
  const { installedBundles } = module.internals
  const labelled = installedBundles([
    { name: "a", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" },
    { name: "b", version: "1.0.0", availability: "profile", installed: true, source: "link:../b" },
    { name: "c", version: "1.0.0", availability: "profile", installed: true, source: "1.0.0" },
    { name: "d", version: "1.0.0", availability: "installation", installed: false },
  ])
  assert.deepEqual(labelled.map((item) => [item.name, item.blocked]), [["a", null], ["b", "local"], ["c", "pinned"]])
})

test("the history route resolves against the page, then the origin", () => {
  const { module } = load()
  const { historyUrls } = module.internals
  assert.deepEqual(Array.from(historyUrls("http://127.0.0.1:60098/", undefined)), [
    "http://127.0.0.1:60098/dsh-plugin-auto-update/history",
  ])
  assert.deepEqual(Array.from(historyUrls("http://127.0.0.1:60098/", "http://127.0.0.1:60098")), [
    "http://127.0.0.1:60098/dsh-plugin-auto-update/history",
  ])
  assert.deepEqual(Array.from(historyUrls("dsh-app://app/", "http://127.0.0.1:60098")), [
    "dsh-app://app/dsh-plugin-auto-update/history",
    "http://127.0.0.1:60098/dsh-plugin-auto-update/history",
  ])
  assert.deepEqual(Array.from(historyUrls(undefined, undefined)), [])
})

test("history rows are newest first, filtered and capped", () => {
  const { module } = load()
  const { historyRows, isHistoryRecord } = module.internals
  const record = (name, at, action = "updated") => ({ at, name, from: "1.0.0", to: "1.1.0", action })
  const records = [record("a", "2026-11-01T00:00:00.000Z"), record("b", "2026-11-02T00:00:00.000Z"), { name: "broken" }]
  assert.deepEqual(Array.from(historyRows(records, 10), (item) => item.name), ["b", "a"])
  assert.deepEqual(Array.from(historyRows(records, 1), (item) => item.name), ["b"])
  assert.deepEqual(Array.from(historyRows([], 10)), [])
  assert.equal(isHistoryRecord(record("c", "2026-11-03T00:00:00.000Z")), true)
  assert.equal(isHistoryRecord({ ...record("d", "2026-11-03T00:00:00.000Z"), action: "current" }), false)
  assert.equal(isHistoryRecord({ name: "e", from: "1.0.0", to: "1.1.0", action: "updated" }), false)
})

test("a record is labelled by action and toned by outcome", () => {
  const { module } = load()
  const { actionLabelKey, actionTone } = module.internals
  assert.equal(actionLabelKey("updated"), "actionUpdated")
  assert.equal(actionLabelKey("failed"), "actionFailed")
  assert.equal(actionLabelKey("would-update"), "actionWouldUpdate")
  assert.equal(actionTone("updated"), "success")
  assert.equal(actionTone("failed"), "danger")
  assert.equal(actionTone("would-update"), "neutral")
})

test("stored times render, and an unparseable one is kept as text", () => {
  const { module } = load()
  const { formatRecordTime } = module.internals
  assert.match(formatRecordTime("2026-11-05T01:02:00.000Z", "en-US"), /2026/)
  assert.equal(formatRecordTime("not-a-time", "en-US"), "not-a-time")
})

test("the history reader tries every candidate URL", async () => {
  const { module } = load()
  const { readRemoteHistory, clearRemoteHistory } = module.internals
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push([url, init.method])
    if (url.startsWith("dsh-app:")) return { ok: false, status: 404 }
    if (init.method === "DELETE") return { ok: true, json: async () => ({ ok: true, cleared: 3 }) }
    return {
      ok: true,
      json: async () => ({ ok: true, records: [{ at: "2026-11-05T00:00:00.000Z", name: "a", from: "1.0.0", to: "1.1.0", action: "updated" }], historyPath: "/tmp/history.json" }),
    }
  }
  const read = await readRemoteHistory({ fetchImpl, base: "dsh-app://app/", origin: "http://127.0.0.1:60098" })
  assert.deepEqual(Array.from(read.records, (item) => item.name), ["a"])
  assert.equal(read.historyPath, "/tmp/history.json")
  assert.deepEqual(seen.map(([url]) => url), [
    "dsh-app://app/dsh-plugin-auto-update/history",
    "http://127.0.0.1:60098/dsh-plugin-auto-update/history",
  ])
  assert.equal(await clearRemoteHistory({ fetchImpl, base: "http://127.0.0.1:60098/", origin: undefined }), 3)
})

test("a refused history answer keeps its reason", async () => {
  const { module } = load()
  const { readRemoteHistory } = module.internals
  await assert.rejects(
    readRemoteHistory({ fetchImpl: async () => ({ ok: true, json: async () => ({ ok: false, error: "method not allowed" }) }), base: "http://h/" }),
    /method not allowed/,
  )
  await assert.rejects(
    readRemoteHistory({ fetchImpl: async () => ({ ok: false, status: 404 }), base: "http://h/" }),
    /404/,
  )
  await assert.rejects(readRemoteHistory({ fetchImpl: async () => ({ ok: true, json: async () => ({}) }), base: undefined, origin: undefined }), /no page base/)
})

test("a shell carrier is asked first, with the document-relative path", async () => {
  const { module } = load()
  const { readRemoteHistory } = module.internals
  const calls = []
  const transport = {
    fetch: async (url, init) => {
      calls.push([url, init.method])
      return { ok: true, json: async () => ({ ok: true, records: [], historyPath: "/tmp/history.json" }) }
    },
  }
  const value = await readRemoteHistory({
    transport,
    fetchImpl: async () => {
      throw new Error("the page fetch should not be reached")
    },
    base: "http://127.0.0.1:60098/",
  })
  assert.deepEqual(Array.from(value.records), [])
  assert.equal(value.historyPath, "/tmp/history.json")
  assert.deepEqual(calls, [["dsh-plugin-auto-update/history", "GET"]])
})

test("a failing shell carrier falls through to the page fetch", async () => {
  const { module } = load()
  const { readRemoteHistory } = module.internals
  const seen = []
  const transport = {
    fetch: async (url) => {
      seen.push(url)
      return { ok: false, status: 404 }
    },
  }
  const value = await readRemoteHistory({
    transport,
    base: "http://127.0.0.1:60098/",
    fetchImpl: async (url) => {
      seen.push(url)
      return { ok: true, json: async () => ({ ok: true, records: [], historyPath: "" }) }
    },
  })
  assert.deepEqual(Array.from(value.records), [])
  assert.deepEqual(seen, [
    "dsh-plugin-auto-update/history",
    "http://127.0.0.1:60098/dsh-plugin-auto-update/history",
  ])
})

test("a browser fetch is called on its own object, not as a stray method", async () => {
  const { module } = load({
    fetch: (globalObject) => function pageFetch() {
      if (this !== globalObject) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
      }
      return Promise.resolve({ ok: true, json: async () => ({ ok: true, records: [], historyPath: "/tmp/history.json" }) })
    },
  })
  const value = await module.internals.readRemoteHistory({ base: "http://127.0.0.1:50865/" })
  assert.deepEqual(Array.from(value.records), [])
  assert.equal(value.historyPath, "/tmp/history.json")
})

test("the shell carrier is called on its own object too", async () => {
  const { module } = load()
  const carrier = {
    async fetch(url) {
      if (this !== carrier) throw new TypeError("Illegal invocation")
      return { ok: true, json: async () => ({ ok: true, records: [], historyPath: "/tmp/carrier.json" }) }
    },
  }
  const value = await module.internals.readRemoteHistory({
    transport: carrier,
    base: "http://127.0.0.1:50865/",
    fetchImpl: async () => {
      throw new Error("the page fetch should not be reached")
    },
  })
  assert.equal(value.historyPath, "/tmp/carrier.json")
})


test("the client asks the 0.3 plugin-manager remote for the full bundle list with one options object", async () => {
  const { module } = load()
  const args = module.internals.buildBundlesRequest()
  assert.equal(args.length, 1)
  assert.equal(JSON.stringify(args[0]), "{}")
  const calls = []
  // DSH 0.3's generated remote client rejects a call with zero arguments.
  const listBundles = async (...received) => {
    calls.push(received)
    if (received.length !== 1) throw new Error(`client api: pluginManager/listBundles expected 1 argument(s), got ${received.length}`)
    return { ok: true, value: [{ name: "plug", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" }] }
  }
  const response = await listBundles(...args)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].length, 1)
  assert.equal(JSON.stringify(calls[0][0]), "{}")
  const bundles = module.internals.installedBundles(module.internals.listFromResponse(response))
  assert.deepEqual(Array.from(bundles, (item) => [item.name, item.version]), [["plug", "1.0.0"]])
  assert.ok(SOURCE.includes("listBundles(...buildBundlesRequest())"), "hook uses the one-argument request builder")
})

test("the check button writes trigger through the settings remote and only polls after a successful save", async () => {
  assert.ok(SOURCE.includes('persist("trigger", trigger)'), "trigger is written through the settings layer")
  assert.ok(!SOURCE.includes('set("trigger", Date.now())'), "no fire-and-forget trigger write")
  assert.ok(SOURCE.includes("announceCheck()"), "a saved trigger announces the check")
  assert.ok(SOURCE.includes("persistField(form, ctx.remote, mirror, NAMESPACE, field, value"), "persist uses the form revision, typed remote and shared mirror")
})

test("a settings refusal keeps the host's real message, not just settings/rejected", async () => {
  const { module } = load()
  const { describeWriteError } = module.internals
  const rejected = describeWriteError(
    { code: "settings/rejected", message: 'Plugin entry "auto-update" has no volatile fields', ns: "auto-update" },
    "fallback",
  )
  assert.equal(rejected, 'settings/rejected: Plugin entry "auto-update" has no volatile fields')
  assert.match(describeWriteError({ code: "settings/rejected", message: 'Config field "cron" is not volatile', ns: "auto-update" }), /Config field "cron" is not volatile \[auto-update\]/)
  assert.match(describeWriteError({ code: "settings/rejected", message: "Configuration plugin is no longer active", ns: "auto-update" }), /Configuration plugin is no longer active/)
  assert.match(describeWriteError(new Error("socket closed"), "fallback"), /socket closed/)
  assert.equal(describeWriteError({ code: "settings/rejected" }, "fallback"), "fallback")
  assert.equal(describeWriteError(undefined, "fallback"), "fallback")
  // The real shape of the RemoteError as the client sees it: a message plus ns, with the code alongside.
  assert.match(
    describeWriteError({ code: "settings/rejected", message: 'Config field "enabled" is not volatile', ns: "auto-update" }, "fallback"),
    /^settings\/rejected: Config field "enabled" is not volatile \[auto-update\]$/,
  )
  // A nested cause is kept when it adds something.
  const nested = Object.assign(new Error('Config field "cron" is not volatile'), { code: "settings/rejected" })
  assert.match(describeWriteError({ code: "settings/rejected", message: 'Config field "cron" is not volatile', cause: nested }, "fallback"), /^settings\/rejected: Config field "cron" is not volatile$/)
})

test("persistField fences with the form revision, folds the accepted view into the mirror, and returns readable refusals", async () => {
  const { module } = load()
  const { persistField } = module.internals
  const calls = []
  let reply = { ok: true, value: { ns: "auto-update", revision: 4, value: {} } }
  let thrown
  let loads = 0
  const accepted = []
  const remote = {
    settings: {
      async mutate(...args) {
        calls.push(args)
        if (thrown !== undefined) throw thrown
        return reply
      },
    },
  }
  const form = { getSnapshot: () => ({ revision: 3 }) }
  const mirror = {
    getSnapshot: () => ({ view: { namespaces: [{ ns: "auto-update", revision: 3 }] } }),
    acceptView: (view) => accepted.push(view),
    async load() { loads += 1 },
  }
  // Success: one call, official (ns, ops, revision) shape, view folded into the shared mirror.
  const ok = await persistField(form, remote, mirror, "auto-update", "enabled", true, "fallback")
  assert.equal(ok.ok, true)
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(["auto-update", [{ op: "set", path: ["enabled"], value: true }], 3]))
  assert.equal(accepted.length, 1)
  assert.equal(accepted[0].revision, 4)
  // Refusal: the host's code, message and namespace survive instead of a bare code.
  reply = { ok: false, error: { code: "settings/rejected", message: 'Config field "cron" is not volatile', ns: "auto-update" } }
  const refused = await persistField(form, remote, mirror, "auto-update", "cron", "0 4 * * *", "fallback")
  assert.equal(refused.ok, false)
  assert.equal(refused.reason, 'settings/rejected: Config field "cron" is not volatile [auto-update]')
  assert.equal(loads, 0, "a non-conflict refusal is not retried")
  // Conflict: the mirror is reloaded once and the write is retried with the new revision.
  let attempts = 0
  reply = undefined
  const conflictRemote = {
    settings: {
      async mutate(ns, ops, revision) {
        attempts += 1
        if (attempts === 1) return { ok: false, error: { code: "settings/conflict", message: "changed since it was read", ns, expected: revision, actual: 7 } }
        return { ok: true, value: { ns, revision: 8, value: {} } }
      },
    },
  }
  const movingMirror = { getSnapshot: () => ({ view: { namespaces: [{ ns: "auto-update", revision: 7 }] } }), acceptView: () => {}, async load() { loads += 1 } }
  const retried = await persistField(form, conflictRemote, movingMirror, "auto-update", "intervalHours", 3, "fallback")
  assert.equal(retried.ok, true)
  assert.equal(attempts, 2)
  assert.equal(loads, 1)
  // A thrown RemoteError is caught and reported with its message, not left unhandled.
  thrown = Object.assign(new Error('No configurable plugin entry "auto-update"'), { code: "settings/rejected", ns: "auto-update" })
  const failed = await persistField(form, remote, mirror, "auto-update", "enabled", false, "fallback")
  assert.equal(failed.ok, false)
  assert.match(failed.reason, /No configurable plugin entry "auto-update"/)
  // No raw remote: the official form controller is the fallback, and its boolean result is respected.
  thrown = undefined
  let formCalls = 0
  const formOnly = { async set(field, value) { formCalls += 1; return field === "enabled" && value === true } }
  assert.equal((await persistField(formOnly, {}, undefined, "auto-update", "enabled", true, "fallback")).ok, true)
  assert.equal((await persistField(formOnly, {}, undefined, "auto-update", "enabled", false, "fallback")).ok, false)
  assert.equal(formCalls, 2)
})

test("the panel parses a crontab the same way the host does, and rejects bad fields", async () => {
  const { module } = load()
  const after = new Date(2026, 11, 26, 12, 52, 30)
  // The client runs in its own VM realm, so compare instants rather than Date prototypes.
  const instant = (expression) => module.internals.cronNext(expression, after).getTime()
  assert.equal(instant("*/15 * * * *"), new Date(2026, 11, 26, 13, 0).getTime())
  assert.equal(instant("0 4 * * *"), new Date(2026, 11, 27, 4, 0).getTime())
  assert.equal(instant("30 9 * * 1-5"), new Date(2026, 11, 28, 9, 30).getTime())
  assert.equal(instant("0 8 1 * 1"), new Date(2026, 11, 28, 8, 0).getTime())
  assert.throws(() => module.internals.cronNext("0 4 * *", after), /5 fields/)
  assert.throws(() => module.internals.cronNext("61 4 * * *", after), /minute 61/)
  assert.throws(() => module.internals.cronNext("0 4 * * FUNDAY", after), /weekday/)
  assert.equal(module.internals.cronNext("0 0 31 2 *", after), null)
})

test("the schedule section offers the enable switch, interval, crontab, and the manual check", async () => {
  for (const needle of [
    '"data-auto-update-enabled": true',
    'set("enabled", event.target.checked === true)',
    '"data-auto-update-save-cron": true',
    'persist("cron", expression)',
    '"data-auto-update-save-interval": true',
    'persist("intervalHours", hours)',
    'data-auto-update-check',
  ]) assert.ok(SOURCE.includes(needle), `panel source should contain ${needle}`)
  const { zh, en } = extractDicts()
  for (const key of ["enabled", "scheduleMode", "scheduleInterval", "scheduleCron", "cronExpr", "cronHint", "cronInvalid", "cronSaved", "intervalSaved", "invalidInterval", "save"]) {
    assert.equal(typeof zh[key], "string", `zh dictionary has ${key}`)
    assert.equal(typeof en[key], "string", `en dictionary has ${key}`)
  }
})

/** Pull the two dictionaries out of the client source without executing it. */
function extractDicts() {
  const start = SOURCE.indexOf("const DICTS = ") + "const DICTS = ".length
  const end = SOURCE.indexOf("\n    /** A dependency value", start)
  return vm.runInNewContext(`(${SOURCE.slice(start, end).replace(/,\s*$/, "")})`)
}

test("the status reader parses updates and errors and sends force only when asked", async () => {
  const { module } = load()
  const seen = []
  const fetchImpl = async (url) => {
    seen.push(url)
    return {
      ok: true,
      json: async () => ({
        ok: true,
        checkedAt: "2026-12-31T10:00:00.000Z",
        updates: [{ name: "a", installed: "1.0.0", latest: "1.1.0" }, { name: "broken-entry" }],
        errors: [{ name: "b", reason: "HTTP 503" }, { name: "broken-error" }],
        candidates: 3,
        current: 1,
        busy: true,
        enabled: true,
        dryRun: false,
        restart: { mode: "auto", plugins: ["a"], waiting: true },
      }),
    }
  }
  const forced = await module.internals.readRemoteStatus({ fetchImpl, base: "http://127.0.0.1:60098/", force: true })
  assert.equal(seen[0], "http://127.0.0.1:60098/dsh-plugin-auto-update/status?force=1")
  assert.deepEqual(Array.from(forced.updates, (item) => [item.name, item.installed, item.latest]), [["a", "1.0.0", "1.1.0"]])
  assert.deepEqual(Array.from(forced.errors, (item) => item.name), ["b"])
  assert.equal(forced.busy, true)
  assert.equal(forced.enabled, true)
  assert.equal(forced.candidates, 3)
  assert.equal(forced.restart.mode, "auto")
  assert.deepEqual(Array.from(forced.restart.plugins), ["a"])
  assert.equal(forced.restart.waiting, true)
  const plain = await module.internals.readRemoteStatus({ fetchImpl, base: "http://127.0.0.1:60098/" })
  assert.equal(seen[1], "http://127.0.0.1:60098/dsh-plugin-auto-update/status")
  assert.equal(plain.busy, true)
  const noRestart = await module.internals.readRemoteStatus({
    fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, checkedAt: "", updates: [], errors: [] }) }),
    base: "http://127.0.0.1:60098/",
  })
  assert.equal(noRestart.restart, null)
  await assert.rejects(
    module.internals.readRemoteStatus({ fetchImpl: async () => ({ ok: true, json: async () => ({ ok: false, error: "registry unavailable" }) }), base: "http://h/" }),
    /registry unavailable/,
  )
})

test("the sidebar panel and settings section share the same content except the entry-card primary button", () => {
  for (const needle of [
    'ctx.slots.inject("sidebar.panellist"',
    'name: "main"',
    'key: PANEL_ID',
    'ctx.slots.inject("settings.section"',
    'ctx.slots.inject("settings.section.icon"',
    '"data-auto-update-update-now": true',
    '"data-auto-update-recheck": true',
    '"data-auto-update-entry-close": true',
    '"data-auto-update-entry-open": true',
    '"data-auto-update-auto-restart": true',
    '"data-auto-update-auto-restart-row": true',
    '"data-auto-update-restart-pending": state.restart.mode',
    'persistField(form, ctx.remote, mirror, NAMESPACE, "autoRestart", next',
    '"data-plugin-auto-update-restarts": true',
    '"data-auto-update-restart-record": record.mode',
    '"data-plugin-auto-update-developer": true',
    '"data-auto-update-restart-test": true',
    '"data-auto-update-toggle-logs": logsOpen ? "open" : "closed"',
    '"data-auto-update-live-log": true',
    '"data-auto-update-log-entries": logEntries.length',
    'setInterval(() => read(false), 2000)',
    'triggerRestartTest()',
    "quickStore.load(true).catch(() => {})",
    'onClick: closeSidebar',
    'current.selectPanel(null)',
    'label: () => t("navTitle")',
    '"data-auto-update-entry": location',
    '"data-auto-update-entry-option": option.value',
    '"data-auto-update-entry-state": true',
    '"data-auto-update-entry-reset": true',
    'writeEntryLocation',
    'applySidebarEntry(next)',
    'openQuickPanel(close)',
    'jsx(AutoUpdateEntryCard, { variant: "panel" })',
    'jsx(AutoUpdateEntryCard, { variant: "settings", close: ownerProps?.close })',
    'jsx(AutoUpdateQuickPanel, { variant: "panel" })',
    'jsx(AutoUpdateQuickPanel, { variant: "settings" })',
    "runUpdateNow",
    "quickStore.markUpdating()",
  ]) assert.ok(SOURCE.includes(needle), `client source should contain ${needle}`)
  assert.equal(SOURCE.split("jsx(AutoUpdateSection, { alwaysShow: true })").length - 1, 2, "both windows render the full settings form")
  assert.equal(SOURCE.split("jsx(AutoUpdateHistorySection, { alwaysShow: true })").length - 1, 2, "both windows render the update history")
  assert.equal(SOURCE.split("jsx(AutoUpdateRestartHistorySection, { alwaysShow: true })").length - 1, 2, "both windows render the restart history")
  assert.equal(SOURCE.split("jsx(AutoUpdateDeveloperSection, { alwaysShow: true })").length - 1, 2, "both windows render the developer tools")
  assert.equal(SOURCE.split("quickStore.load(true)").length - 1 >= 2, true, "opening the panel and Recheck both force a fresh status read")
  for (const forbidden of ["showSidebar", "sidebarToggle", "sidebarHidden", "moreInSettings", "open settings"]) {
    assert.ok(!SOURCE.includes(forbidden), `client source should not mention ${forbidden}`)
  }
  const { zh, en } = extractDicts()
  for (const key of [
    "navTitle", "quickIntro", "quickTitle", "checkingUpdates", "updatesFound", "upToDate",
    "updatesFailed", "checkedAt", "someErrors", "updateNow", "updatingNow", "recheck",
    "closeSidebar", "closeSidebarHint", "sidebarEntryTitle",
    "autoRestart", "autoRestartHint", "restartPendingAuto", "restartPendingManual",
    "entryTitle", "entryDesc", "entryLocation", "entryLocationHint", "entryBoth", "entrySidebarOnly",
    "entrySettingsOnly", "entryVisible", "entryHidden", "entryReadOnly", "entrySaving", "entryFailed",
    "entryReset", "entryOpen", "entryExpand", "entryCollapse",
    "restartHistoryTitle", "restartHistoryIntro", "restartHistoryEmpty", "restartHistoryRefresh",
    "restartHistoryCount", "restartModeManual", "restartModeAuto", "restartModeTest",
    "restartStatusStarted", "restartStatusFailed", "restartPluginsNone",
    "developerTitle", "developerIntro", "restartTest", "restartTestConfirm", "restartTesting",
    "restartTestResult", "restartTestFailed", "showLiveLogs", "hideLiveLogs",
    "liveLogsIntro", "liveLogsLoading", "liveLogsEmpty", "liveLogsFailed", "liveLogsRefresh",
    "liveLogsSourceUpdate", "liveLogsSourceHelper",
  ]) {
    assert.equal(typeof zh[key], "string", `zh dictionary has ${key}`)
    assert.equal(typeof en[key], "string", `en dictionary has ${key}`)
  }
  assert.match(zh.closeSidebarHint, /返回会话/)
  assert.doesNotMatch(zh.closeSidebarHint, /设置/)
  assert.equal(zh.entryBoth, "两边显示")
  assert.equal(zh.entrySidebarOnly, "仅侧边栏")
  assert.equal(zh.entrySettingsOnly, "仅设置")
  assert.equal(zh.entryLocationHint, "至少保留一处入口，避免面板变得无法打开。")
  assert.equal(zh.entryReset, "恢复默认")
  assert.equal(zh.entryOpen, "打开插件自动更新")
  assert.equal(zh.autoRestart, "更新后自动重启")
  assert.match(zh.autoRestartHint, /手动更新完成后立即重启/)
  assert.match(zh.autoRestartHint, /定时更新等到没有运行中的会话/)
  assert.match(zh.autoRestartHint, /仅当更新需要重启生效时/)
  assert.equal(zh.restartHistoryTitle, "重启记录")
  assert.equal(zh.developerTitle, "开发者")
  assert.equal(zh.restartTest, "重启测试")
  assert.equal(zh.showLiveLogs, "实时执行日志")
})

test("restart timeline and live log readers parse host answers and developer trigger POSTs", async () => {
  const { module } = load()
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push([String(url), init?.method])
    if (String(url).includes("/restarts")) {
      return { ok: true, json: async () => ({ ok: true, records: [
        { at: "2027-01-01T21:19:46.063Z", mode: "auto", plugins: ["dsh-live-compact"], status: "started" },
        { at: "2027-01-02T01:00:00.000Z", mode: "manual", plugins: ["a"], status: "started" },
        { at: "bad", mode: "weird", plugins: [], status: "started" },
      ], historyPath: "/tmp/restarts.json" }) }
    }
    if (String(url).includes("/restart-test")) {
      return { ok: true, json: async () => ({ ok: true, result: { ok: true, helperPid: 7 } }) }
    }
    if (String(url).includes("/logs")) {
      return { ok: true, json: async () => ({ ok: true, entries: [
        { source: "update", at: "2027-01-01T00:00:00.000Z", text: "cycle" },
        { source: "helper", at: "2027-01-01T00:00:01.000Z", text: "launched" },
        { source: "other", at: "", text: "skip" },
      ], files: { update: "/tmp/u.log" } }) }
    }
    throw new Error("unexpected url")
  }
  const restarts = await module.internals.readRemoteRestarts({ fetchImpl, base: "http://127.0.0.1:60098/" })
  assert.equal(restarts.records.length, 2)
  assert.equal(restarts.historyPath, "/tmp/restarts.json")
  const rows = module.internals.restartRows(restarts.records, 10)
  assert.equal(rows[0].mode, "manual")
  assert.equal(rows[1].mode, "auto")
  assert.equal(module.internals.restartModeLabelKey("manual"), "restartModeManual")
  assert.equal(module.internals.restartModeLabelKey("test"), "restartModeTest")
  const trigger = await module.internals.triggerRestartTest({ fetchImpl, base: "http://127.0.0.1:60098/" })
  assert.equal(trigger.ok, true)
  assert.equal(calls.find((call) => call[0].includes("/restart-test"))[1], "POST")
  const logs = await module.internals.readRemoteLogs({ fetchImpl, base: "http://127.0.0.1:60098/", lines: 50 })
  assert.equal(logs.entries.length, 2)
  assert.equal(logs.entries[1].source, "helper")
  assert.equal(calls.find((call) => call[0].includes("/logs"))[0], "http://127.0.0.1:60098/dsh-plugin-auto-update/logs?lines=50")
})

test("routeUrls resolves the status route and its query against the page base and origin", () => {
  const { module } = load()
  const { routeUrls } = module.internals
  assert.deepEqual(Array.from(routeUrls("dsh-plugin-auto-update/status", "http://127.0.0.1:60098/", "http://127.0.0.1:60098", "?force=1")), [
    "http://127.0.0.1:60098/dsh-plugin-auto-update/status?force=1",
  ])
  assert.deepEqual(Array.from(routeUrls("dsh-plugin-auto-update/status", "dsh-app://app/", "http://127.0.0.1:60098", "?force=1")), [
    "dsh-app://app/dsh-plugin-auto-update/status?force=1",
    "http://127.0.0.1:60098/dsh-plugin-auto-update/status?force=1",
  ])
})
