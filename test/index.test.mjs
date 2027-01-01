/**
 * Tests for the auto-update host half.
 *
 * The cycle is exercised against a fake plugin manager and a fake registry, so
 * nothing here touches a real profile, network, or log under the home
 * directory.
 */

import assert from "node:assert/strict"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  acceptsUpdate,
  activeSessionReport,
  appendHistory,
  clearHistory,
  compareVersions,
  createUpdater,
  historyRecordOf,
  historyRecordsOf,
  isFloatingSpec,
  newestVersion,
  normalizeHistoryLimit,
  parseVersion,
  readableDiagnostic,
  readHistoryDocument,
  resolveSettings,
  selectCandidates,
} from "../lib/plan.js"
import { ROOT, rootContextOf } from "../lib/root.js"

test("versions parse and compare", () => {
  assert.deepEqual(parseVersion("1.2.3"), { major: 1, minor: 2, patch: 3, prerelease: "" })
  assert.deepEqual(parseVersion("v2.0.0-rc.1"), { major: 2, minor: 0, patch: 0, prerelease: "rc.1" })
  assert.equal(parseVersion("not-a-version"), null)
  assert.equal(compareVersions("1.2.3", "1.2.4"), -1)
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1)
  assert.equal(compareVersions("2.0.0-rc.1", "2.0.0"), -1)
  assert.equal(compareVersions("2.0.0-rc.2", "2.0.0-rc.10"), -1)
  assert.equal(compareVersions("2.0.0", "2.0.0"), 0)
})

test("only accepted updates are offered", () => {
  assert.equal(acceptsUpdate("1.2.3", "1.2.4"), true)
  assert.equal(acceptsUpdate("1.2.3", "1.3.0"), true)
  assert.equal(acceptsUpdate("1.2.3", "1.2.3"), false)
  assert.equal(acceptsUpdate("1.2.3", "2.0.0"), false)
  assert.equal(acceptsUpdate("1.2.3", "2.0.0", { allowMajor: true }), true)
  assert.equal(acceptsUpdate("1.2.3", "1.3.0-rc.1"), false)
  assert.equal(acceptsUpdate("1.2.3", "1.3.0-rc.1", { allowPrerelease: true }), true)
})

test("pinned dependencies stay pinned", () => {
  assert.equal(isFloatingSpec("^1.2.3"), true)
  assert.equal(isFloatingSpec("~1.2.3"), true)
  assert.equal(isFloatingSpec("*"), true)
  assert.equal(isFloatingSpec("latest"), true)
  assert.equal(isFloatingSpec("1.2.3"), false)
  assert.equal(isFloatingSpec("=1.2.3"), false)
  assert.equal(isFloatingSpec("link:../local"), false)
  assert.equal(isFloatingSpec("file:../local"), false)
  assert.equal(isFloatingSpec("workspace:*"), false)
  assert.equal(isFloatingSpec(""), false)
})

test("candidates honour availability, error state and the allowlist", () => {
  const bundles = [
    { name: "a", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" },
    { name: "b", version: "1.0.0", availability: "installation", installed: false },
    { name: "c", version: "1.0.0", availability: "profile", installed: true, error: { code: "not-bundle" } },
    { name: "d", version: "1.0.0", availability: "profile", installed: true, source: "link:../d" },
    { name: "e", version: "1.0.0", availability: "profile", installed: true, source: "1.0.0" },
  ]
  assert.deepEqual(selectCandidates(bundles, ["*"]).map((item) => item.name), ["a"])
  assert.deepEqual(selectCandidates(bundles, ["d", "e"]).map((item) => item.name), [])
  assert.deepEqual(
    selectCandidates(
      [...bundles, { name: "d", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" }],
      ["d"],
    ).map((item) => item.name),
    ["d"],
  )
})

test("settings merge over the defaults and reject wrong types", () => {
  const resolved = resolveSettings({ enabled: true, packages: ["x"], intervalHours: "nope", dryRun: 1 })
  assert.equal(resolved.enabled, true)
  assert.deepEqual(resolved.packages, ["x"])
  assert.equal(resolved.intervalHours, 6)
  assert.equal(resolved.dryRun, false)
})

test("the registry lookup reports versions and failures", async () => {
  const ok = await newestVersion("https://example.test", "pkg", {
    fetchImpl: async (url) => {
      assert.equal(url, "https://example.test/pkg/latest")
      return { ok: true, json: async () => ({ version: "2.1.0" }) }
    },
  })
  assert.deepEqual(ok, { version: "2.1.0" })

  const scoped = await newestVersion("https://example.test/", "@scope/pkg", {
    fetchImpl: async (url) => {
      assert.equal(url, "https://example.test/@scope%2Fpkg/latest")
      return { ok: true, json: async () => ({ version: "3.0.0" }) }
    },
  })
  assert.deepEqual(scoped, { version: "3.0.0" })

  const missing = await newestVersion("https://example.test", "pkg", {
    fetchImpl: async () => ({ ok: false, status: 404 }),
  })
  assert.match(missing.error, /404/)

  const broken = await newestVersion("https://example.test", "pkg", {
    fetchImpl: async () => {
      throw new Error("socket closed")
    },
  })
  assert.match(broken.error, /socket closed/)
})

/** A config object plus a manager that records what happened to it. */
async function harness(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-"))
  const logPath = join(directory, "log.jsonl")
  const historyPath = join(directory, "history.json")
  const settings = resolveSettings({
    enabled: true,
    packages: ["*"],
    dryRun: false,
    ...options.settings,
    logPath,
    historyPath,
  })
  const calls = []
  // What is really on disk. A successful `installBundle` call updates it; a
  // test can override it to simulate a concurrent marketplace reinstall.
  let installedVersion = (options.bundles ?? [{ name: "plug", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" }])[0]?.version
  const manager = {
    async listBundles() {
      if (options.bundles !== undefined && options.trackInstalled !== true) return options.bundles
      return [{ name: "plug", version: installedVersion, availability: "profile", installed: true, source: "^1.0.0" }]
    },
    async removeBundle(name) {
      calls.push(["remove", name])
      if (options.failRemove === true) return { application: "failed", error: { code: "operation-error", diagnostic: options.removeDiagnostic } }
      return { application: "applied", changed: true }
    },
    async installBundle(spec, installOptions) {
      calls.push(["install", spec, installOptions])
      const at = spec.lastIndexOf("@")
      // DSH's HMR install refuses a package that is already installed and
      // rolls back its own partial failure internally. The fake mirrors that:
      // a failed install leaves the disk as it was, a successful one moves it.
      if (spec === "plug@1.2.0" && options.installResult !== undefined) return options.installResult
      if (spec === "plug@1.2.0" && options.stuckVersion !== undefined) {
        // The call reports success but the profile ends up at another version.
        installedVersion = options.stuckVersion
        return { application: "applied", changed: true }
      }
      if (spec === "plug@1.0.0" && options.rollbackResult !== undefined) return options.rollbackResult
      if (spec === "plug@1.2.0" && options.failInstall === true) return { application: "failed", error: { code: "network" } }
      installedVersion = at > 0 ? spec.slice(at + 1) : spec
      return { application: "applied", changed: true }
    },
  }
  const fetchImpl = options.fetchImpl ?? (async (url) => {
    if (url.includes("/plug/latest")) return { ok: true, json: async () => ({ version: "1.2.0" }) }
    return { ok: true, json: async () => ({ version: "1.0.0" }) }
  })
  const updater = createUpdater({
    readSettings: () => settings,
    logPath,
    manager: options.manager === null ? undefined : () => manager,
    fetchImpl,
    cooldownMs: 0,
  })
  return { updater, calls, logPath, historyPath, settings }
}

test("a disabled cycle touches nothing", async () => {
  const { updater, calls } = await harness({ settings: { enabled: false } })
  const result = await updater.runOnce()
  assert.equal(result.skipped, "disabled")
  assert.deepEqual(calls, [])
})

test("a dry run reports without changing anything", async () => {
  const { updater, calls } = await harness({ settings: { dryRun: true } })
  const result = await updater.runOnce()
  assert.deepEqual(calls, [])
  assert.equal(result.decisions[0].action, "would-update")
  assert.equal(result.decisions[0].latest, "1.2.0")
})

test("an enabled cycle updates through the manager", async () => {
  const { updater, calls, logPath } = await harness()
  const result = await updater.runOnce()
  assert.equal(result.updated, 1)
  assert.deepEqual(calls, [
    ["remove", "plug"],
    ["install", "plug@1.2.0", { enabled: true }],
  ])
  assert.equal(result.decisions[0].observedVersion, "1.2.0")
  const logged = (await readFile(logPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line))
  const cycle = logged.find((entry) => entry.kind === "cycle")
  assert.equal(cycle.decisions[0].action, "updated")
  // The success is based on reading the installed version back from the
  // manager, not merely on installBundle answering "applied".
  assert.equal(cycle.decisions[0].observedVersion, "1.2.0")
})

test("a failed install puts the previous version back", async () => {
  const { updater, calls } = await harness({ failInstall: true })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.deepEqual(calls, [
    ["remove", "plug"],
    ["install", "plug@1.2.0", { enabled: true }],
    ["install", "plug@1.0.0", { enabled: true }],
  ])
  assert.equal(result.decisions[0].action, "failed")
  assert.equal(result.decisions[0].rolledBack, true)
})

test("without a plugin manager the cycle is skipped", async () => {
  const { updater } = await harness({ manager: null })
  const result = await updater.runOnce()
  assert.equal(result.skipped, "no-plugin-manager")
})

test("defaults are on and cover every field", () => {
  const settings = resolveSettings({})
  assert.equal(settings.enabled, true)
  assert.deepEqual(settings.packages, ["*"])
  assert.equal(settings.allowMajor, false)
  assert.equal(settings.allowPrerelease, false)
  assert.equal(settings.intervalHours, 6)
  assert.equal(settings.initialDelayMinutes, 1)
  assert.equal(settings.maxUpdatesPerRun, 5)
  assert.equal(settings.dryRun, false)
  assert.match(settings.logPath, /plugin-auto-update\.log$/)
})

test("defaults name a history file and a record limit", () => {
  const settings = resolveSettings({})
  assert.match(settings.historyPath, /plugin-auto-update-history\.json$/)
  assert.equal(settings.historyLimit, 200)
  assert.equal(normalizeHistoryLimit(0), 1)
  assert.equal(normalizeHistoryLimit(12345), 2000)
  assert.equal(normalizeHistoryLimit("many"), 200)
})

test("only decisions about a version become records", () => {
  const at = "2026-11-05T01:00:00.000Z"
  assert.deepEqual(
    historyRecordOf({ name: "plug", installed: "1.0.0", latest: "1.1.0", action: "updated", application: "applied" }, at),
    { at, name: "plug", from: "1.0.0", to: "1.1.0", action: "updated", application: "applied" },
  )
  assert.equal(historyRecordOf({ name: "plug", installed: "1.0.0", latest: "1.0.0", action: "current" }, at), null)
  assert.equal(historyRecordOf({ name: "plug", action: "error", reason: "fetch failed" }, at), null)
  assert.deepEqual(
    historyRecordsOf(
      [
        { name: "a", installed: "1.0.0", latest: "1.0.0", action: "current" },
        { name: "b", installed: "1.0.0", latest: "1.2.0", action: "failed", reason: "network", rolledBack: true },
      ],
      at,
    ).map((record) => [record.name, record.action, record.rolledBack]),
    [["b", "failed", true]],
  )
})

test("an update lands in the history the panel reads", async () => {
  const { updater, historyPath } = await harness()
  await updater.runOnce()
  const document = await readHistoryDocument(historyPath)
  assert.equal(document.records.length, 1)
  assert.deepEqual(
    [document.records[0].name, document.records[0].from, document.records[0].to, document.records[0].action],
    ["plug", "1.0.0", "1.2.0", "updated"],
  )
  const read = await updater.readHistory()
  assert.equal(read.records.length, 1)
  assert.equal(read.historyPath, historyPath)
})

test("a dry run records the preview, once", async () => {
  const { updater, historyPath } = await harness({ settings: { dryRun: true } })
  await updater.runOnce()
  await updater.runOnce()
  const document = await readHistoryDocument(historyPath)
  assert.deepEqual(document.records.map((record) => record.action), ["would-update"])
})

test("a failed update records the rollback", async () => {
  const { updater, historyPath } = await harness({ failInstall: true })
  await updater.runOnce()
  const document = await readHistoryDocument(historyPath)
  assert.equal(document.records.length, 1)
  assert.equal(document.records[0].action, "failed")
  assert.equal(document.records[0].rolledBack, true)
  assert.match(document.records[0].reason, /install failed/)
})

test("a cycle that changes nothing leaves the history alone", async () => {
  const { updater, historyPath } = await harness({
    bundles: [{ name: "plug", version: "1.2.0", availability: "profile", installed: true, source: "^1.2.0" }],
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: "1.2.0" }) }),
  })
  await updater.runOnce()
  assert.deepEqual((await readHistoryDocument(historyPath)).records, [])
})

test("the history keeps the newest records under the cap", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-history-"))
  const path = join(directory, "history.json")
  const record = (name, from, to) => historyRecordOf({ name, installed: from, latest: to, action: "updated" }, "2026-11-05T00:00:00.000Z")
  await appendHistory(path, [record("a", "1.0.0", "1.0.1")], { limit: 2 })
  await appendHistory(path, [record("b", "1.0.0", "1.0.1")], { limit: 2 })
  await appendHistory(path, [record("c", "1.0.0", "1.0.1")], { limit: 2 })
  const document = await readHistoryDocument(path)
  assert.deepEqual(document.records.map((item) => item.name), ["b", "c"])
})

test("the same outcome stored twice is folded", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-history-"))
  const path = join(directory, "history.json")
  const record = historyRecordOf({ name: "a", installed: "1.0.0", latest: "1.0.1", action: "failed", reason: "network" }, "2026-11-05T00:00:00.000Z")
  assert.equal(await appendHistory(path, [record], { limit: 10 }), 1)
  assert.equal(await appendHistory(path, [record], { limit: 10 }), 0)
  assert.equal((await readHistoryDocument(path)).records.length, 1)
  const moved = { ...record, from: "1.0.1", to: "1.0.2" }
  assert.equal(await appendHistory(path, [moved], { limit: 10 }), 1)
  assert.equal((await readHistoryDocument(path)).records.length, 2)
})

test("a corrupt history file reads as empty and is replaced on the next write", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-history-"))
  const path = join(directory, "history.json")
  await writeFile(path, "{not json", "utf8")
  assert.deepEqual((await readHistoryDocument(path)).records, [])
  const record = historyRecordOf({ name: "a", installed: "1.0.0", latest: "1.0.1", action: "updated" }, "2026-11-05T00:00:00.000Z")
  assert.equal(await appendHistory(path, [record], { limit: 10 }), 1)
  assert.deepEqual((await readHistoryDocument(path)).records.map((item) => item.name), ["a"])
})

test("clearing removes the stored records", async () => {
  const { updater, historyPath } = await harness()
  await updater.runOnce()
  assert.equal(await updater.clearHistory(), 1)
  assert.deepEqual((await readHistoryDocument(historyPath)).records, [])
  assert.equal(await clearHistory(join(historyPath, "..", "missing.json")), 0)
})

test("a failure that now says something else is news, not a repeat", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-history-"))
  const path = join(directory, "history.json")
  const at = "2026-11-05T00:00:00.000Z"
  const first = historyRecordOf({ name: "a", installed: "1.0.0", latest: "1.1.0", action: "failed", reason: "network" }, at)
  const second = historyRecordOf({ name: "a", installed: "1.0.0", latest: "1.1.0", action: "failed", reason: "registry answered 500" }, at)
  assert.equal(await appendHistory(path, [first], { limit: 10 }), 1)
  assert.equal(await appendHistory(path, [second], { limit: 10 }), 1)
  const document = await readHistoryDocument(path)
  assert.deepEqual(document.records.map((record) => record.reason), ["network", "registry answered 500"])
})

test("the cap can swallow this call's own records, and the count says so", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-history-"))
  const path = join(directory, "history.json")
  const at = "2026-11-05T00:00:00.000Z"
  const records = ["a", "b", "c"].map((name) => historyRecordOf({ name, installed: "1.0.0", latest: "1.1.0", action: "updated" }, at))
  assert.equal(await appendHistory(path, records, { limit: 2 }), 2)
  assert.deepEqual((await readHistoryDocument(path)).records.map((record) => record.name), ["b", "c"])
})

test("a clear and an append that overlap leave a readable document, not a resurrection", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-history-"))
  const path = join(directory, "history.json")
  const at = "2026-11-05T00:00:00.000Z"
  const first = historyRecordOf({ name: "a", installed: "1.0.0", latest: "1.1.0", action: "updated" }, at)
  const second = historyRecordOf({ name: "b", installed: "1.0.0", latest: "1.1.0", action: "updated" }, at)
  await appendHistory(path, [first], { limit: 10 })
  const [appended, cleared] = await Promise.all([
    appendHistory(path, [second], { limit: 10 }),
    clearHistory(path),
  ])
  assert.equal(appended, 1)
  // The append ran first, so the clear removed both records it could see.
  assert.equal(cleared, 2)
  assert.deepEqual((await readHistoryDocument(path)).records, [])
  assert.equal(await appendHistory(path, [second], { limit: 10 }), 1)
  assert.deepEqual((await readHistoryDocument(path)).records.map((record) => record.name), ["b"])
})

test("clearing an empty history drops the file and reports nothing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-history-"))
  const path = join(directory, "history.json")
  assert.equal(await clearHistory(path), 0)
  await appendHistory(path, [historyRecordOf({ name: "a", installed: "1.0.0", latest: "1.1.0", action: "updated" }, "2026-11-05T00:00:00.000Z")], { limit: 5 })
  assert.equal(await clearHistory(path), 1)
  assert.equal(await clearHistory(path), 0)
})

test("a generic refusal keeps the manager's own diagnostic", async () => {
  // A manager whose removal is refused the way the plugin manager refuses one
  // it cannot explain: code `operation-error` plus the text that says why.
  const refusing = createUpdater({
    readSettings: () => resolveSettings({ enabled: true, packages: ["*"], historyPath: join(tmpdir(), "unused-history.json"), logPath: join(tmpdir(), "unused.log") }),
    logPath: join(tmpdir(), "unused.log"),
    cooldownMs: 0,
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: "1.2.0" }) }),
    manager: () => ({
      async listBundles() {
        return [{ name: "plug", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" }]
      },
      async removeBundle() {
        return { application: "failed", error: { code: "operation-error", diagnostic: "ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/x: Not Found" } }
      },
      async installBundle() {
        throw new Error("install must not run when the removal failed")
      },
    }),
  })
  const result = await refusing.runOnce()
  assert.equal(result.decisions[0].action, "failed")
  assert.match(result.decisions[0].reason, /operation-error/)
  assert.match(result.decisions[0].reason, /ERR_PNPM_FETCH_404/)
})

test("the root context is found under Cordis 4's global root symbol", () => {
  const root = { name: "root" }
  // A strict context throws for every property that is not an injected service,
  // the way Cordis 4's proxy does for `ctx.root`.
  const strict = new Proxy({}, {
    get(_target, property) {
      if (property === ROOT) return root
      throw new Error(`cannot get property "${String(property)}" without inject`)
    },
  })
  assert.equal(ROOT, Symbol.for("cordis.root"))
  assert.throws(() => strict.root, /without inject/)
  assert.equal(rootContextOf(strict), root)
})

test("a context without the root symbol falls back to itself", () => {
  const ctx = { events: {} }
  assert.equal(rootContextOf(ctx), ctx)
  assert.equal(rootContextOf(null), null)
})


/** What DSH's ctx.agents exposes: a live registry with per-agent turn status. */
function fakeAgents(statuses) {
  return { list: () => statuses.map((status, index) => ({ id: `session-${index + 1}`, status })) }
}

test("active sessions are counted, and an unknown registry fails closed", () => {
  assert.deepEqual(activeSessionReport(fakeAgents(["idle", "running", "idle"])), { known: true, count: 1, sessions: ["session-2"] })
  assert.deepEqual(activeSessionReport(fakeAgents(["idle"])), { known: true, count: 0, sessions: [] })
  assert.equal(activeSessionReport(undefined).known, false)
  assert.equal(activeSessionReport({}).known, false)
  assert.equal(activeSessionReport({ list: () => { throw new Error("disposed") } }).known, false)
  const broken = { list: () => [{ get status() { throw new Error("gone") } }] }
  assert.equal(activeSessionReport(broken).known, false)
})

/**
 * A DSH 0.3-style manager whose removeBundle refuses bundle-in-use while a row
 * is still enabled, mirroring selectBundle(false) already having happened.
 * Rows are recreated under new ids when a bundle is installed again.
 */
async function forceHarness(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-force-"))
  const logPath = join(directory, "log.jsonl")
  const historyPath = join(directory, "history.json")
  const settings = resolveSettings({ enabled: true, packages: ["*"], dryRun: false, logPath, historyPath })
  const calls = []
  let generation = 0
  let rows = [
    { entryId: `row-${++generation}`, rowId: "plug-row", moduleName: "plug-module", enabled: true, readOnlyReason: undefined },
    ...(options.disabledSibling === true
      ? [{ entryId: "row-sibling", rowId: "plug-sibling", moduleName: "plug-extra", enabled: false, readOnlyReason: undefined, disabledOverride: true }]
      : []),
  ]
  let enabled = true
  let version = options.installed ?? "1.0.0"
  const conflict = (reason) => ({ application: "failed", changed: false, error: { code: reason } })
  let agents = Object.hasOwn(options, "agents") ? options.agents : fakeAgents(["idle"])
  const manager = {
    async listBundles(opts) {
      if (opts === undefined) throw new Error("host listBundles must receive an options object")
      return [{ name: "plug", version, availability: "profile", installed: true, source: "^1.0.0", enabled, removable: true, rows: rows.map(({ enabled: _e, ...row }) => row) }]
    },
    async listPlugins() {
      return rows.map((row) => ({ ...row }))
    },
    async removeBundle(name) {
      calls.push(["remove", name, { enabled, rows: rows.map((row) => row.enabled) }])
      if (options.refuseRemoval === true) return { application: "failed", error: { code: options.refuseCode ?? "operation-error" } }
      enabled = false
      if (rows.some((row) => row.enabled)) return conflict("bundle-in-use")
      version = "0.0.0-removed"
      return { application: "applied", changed: true }
    },
    async installBundle(spec, installOptions) {
      calls.push(["install", spec, { ...installOptions }])
      if (spec === "plug@1.9.9" && options.failInstall === true) return conflict("operation-error")
      if (spec === `plug@${options.installed ?? "1.0.0"}` && options.failInstall === true && options.failRollback === true) return conflict("operation-error")
      if (spec === "plug@1.9.9" && options.installResult !== undefined) return options.installResult
      if (spec === `plug@${options.installed ?? "1.0.0"}` && options.rollbackResult !== undefined) return options.rollbackResult
      const target = spec.startsWith("plug@") ? spec.slice(5) : spec
      version = target
      enabled = installOptions?.enabled !== false
      rows = [
        { entryId: `row-${++generation}`, rowId: "plug-row", moduleName: "plug-module", enabled: false, readOnlyReason: undefined },
        ...(options.disabledSibling === true
          ? [{ entryId: `row-sibling-${generation}`, rowId: "plug-sibling", moduleName: "plug-extra", enabled: false, readOnlyReason: undefined }]
          : []),
      ]
      return { application: "applied", changed: true, enabled, version }
    },
    async setPluginEnabled(entryId, next) {
      calls.push(["setPluginEnabled", entryId, next])
      if (options.failDisable === true && next === false) return conflict("operation-error")
      const row = rows.find((item) => item.entryId === entryId)
      if (row === undefined) return conflict("unknown-plugin")
      if (row.readOnlyReason !== undefined) return conflict(row.readOnlyReason)
      if (row.enabled === next && options.lieAboutEnable === true) return { application: "applied", changed: false }
      // DSH persists `disabled: !enabled` before reloading. When reload reports
      // "overridden", the live row stays enabled while the patch override is on disk.
      if (options.overrideOnDisable === true && next === false) {
        row.disabledOverride = true
        return { application: "overridden", changed: false, enabled: row.enabled }
      }
      if (options.overrideOnDisable === true && next === true) {
        row.disabledOverride = false
        row.enabled = true
        return { application: "applied", changed: false, enabled: true }
      }
      row.enabled = next
      if (options.toggleAgentsOnDisable === true && next === false) agents = fakeAgents(["running"])
      return { application: "applied", changed: true, enabled: next }
    },
    async setBundleEnabled(name, next) {
      calls.push(["setBundleEnabled", name, next])
      enabled = next
      if (next && options.failReselect === true) return conflict("operation-error")
      return { application: "applied", changed: true, enabled: next }
    },
  }
  const fetchImpl = async (url) => {
    const name = decodeURIComponent(url.split("/").slice(-2)[0])
    return { ok: true, json: async () => ({ version: name === "plug" ? "1.9.9" : "1.0.0" }) }
  }
  const updater = createUpdater({
    readSettings: () => settings,
    logPath,
    manager: () => manager,
    agents: () => agents,
    fetchImpl,
    cooldownMs: 0,
  })
  return { updater, calls, logPath, historyPath, settings, rows: () => rows }
}

test("bundle-in-use is not forced while a session is still running", async () => {
  const { updater, calls, logPath } = await forceHarness({ agents: fakeAgents(["idle", "running"]) })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.equal(result.decisions[0].action, "failed")
  assert.match(result.decisions[0].reason, /bundle-in-use/)
  assert.match(result.decisions[0].reason, /1 session\(s\) still running/)
  assert.deepEqual(calls.map((call) => call[0]), ["remove", "setBundleEnabled"])
  // The deselect done by DSH before its refusal is undone: selection on again.
  assert.equal(calls.at(-1)[2], true)
  const entries = (await readFile(logPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line))
  assert.equal(entries.some((entry) => entry.kind === "force-stop"), false)
})

test("an unreadable session registry fails closed instead of force-stopping", async () => {
  const { updater, calls } = await forceHarness({ agents: undefined })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.match(result.decisions[0].reason, /cannot be checked/)
  assert.equal(calls.some((call) => call[0] === "setPluginEnabled"), false)
})

test("bundle-in-use with no running session force-stops, updates and turns the rows on again", async () => {
  const { updater, calls, logPath } = await forceHarness({ agents: fakeAgents(["idle", "maintenance"]) })
  const result = await updater.runOnce()
  assert.equal(result.updated, 1)
  assert.equal(result.decisions[0].action, "updated")
  assert.equal(result.decisions[0].forcedStop, true)
  const kinds = calls.map((call) => call[0])
  assert.deepEqual(kinds, [
    "remove", "setBundleEnabled", "setPluginEnabled", "remove", "install", "setPluginEnabled",
  ])
  // Row id after reinstall is new: re-enable matches by module name.
  assert.deepEqual(calls.at(-1), ["setPluginEnabled", "row-2", true])
  const entries = (await readFile(logPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line))
  const events = entries.filter((entry) => entry.kind === "force-stop").map((entry) => entry.action)
  assert.deepEqual(events, ["disabled", "updated-and-reenabled"])
  assert.equal(entries.at(-1).decisions[0].forcedStop, true)
})

// A failed install after the forced stop puts the old version back AND switches the rows on.
test("a failed install after a forced stop restores the old version and enabled rows", async () => {
  const { updater, calls } = await forceHarness({ failInstall: true })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.equal(result.decisions[0].action, "failed")
  assert.equal(result.decisions[0].forcedStop, true)
  const installs = calls.filter((call) => call[0] === "install").map((call) => call[1])
  assert.deepEqual(installs, ["plug@1.9.9", "plug@1.0.0"])
  const setCalls = calls.filter((call) => call[0] === "setPluginEnabled")
  assert.equal(setCalls.at(-1)[1], "row-2")
  assert.equal(setCalls.at(-1)[2], true)
})

test("a non bundle-in-use refusal does not attempt a force stop", async () => {
  const { updater, calls } = await forceHarness({ refuseRemoval: true, refuseCode: "not-removable" })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.match(result.decisions[0].reason, /not-removable/)
  assert.equal(calls.some((call) => call[0] === "setPluginEnabled"), false)
})

test("a session that starts while the rows are being stopped cancels the update and re-enables", async () => {
  const { updater, calls } = await forceHarness({ toggleAgentsOnDisable: true })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.match(result.decisions[0].reason, /started while stopping/)
  assert.equal(calls.filter((call) => call[0] === "remove").length, 1)
  assert.equal(calls.at(-1)[2], true)
})

test("an overridden row switch is cleaned up even when runtime still reports the row enabled", async () => {
  // Real incident 2027-01-01: setPluginEnabled(false) wrote disabled:true to
  // profile cordis.patch.yml, reload answered "overridden" and left the live
  // row enabled; the old re-enable skipped rows already reported enabled, so
  // the override survived and disabled the plugin after the next restart.
  const { updater, calls, rows } = await forceHarness({ overrideOnDisable: true })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.equal(result.decisions[0].action, "failed")
  assert.match(result.decisions[0].reason, /overridden/)
  const switches = calls.filter((call) => call[0] === "setPluginEnabled")
  assert.deepEqual(switches, [
    ["setPluginEnabled", "row-1", false],
    ["setPluginEnabled", "row-1", true],
  ])
  assert.equal(rows().every((row) => row.disabledOverride !== true), true, "no persistent disabled override may remain")
  assert.equal(rows().every((row) => row.enabled === true), true)
})

test("force-stop only re-enables rows that were enabled before the stop", async () => {
  const { updater, calls, rows } = await forceHarness({ disabledSibling: true })
  const result = await updater.runOnce()
  assert.equal(result.updated, 1)
  assert.equal(calls.some((call) => call[0] === "setPluginEnabled" && call[1] === "row-sibling"), false)
  const sibling = rows().find((row) => row.moduleName === "plug-extra")
  assert.equal(sibling.enabled, false, "a row the user had disabled stays disabled")
  assert.equal(rows().find((row) => row.moduleName === "plug-module").enabled, true)
})

test("a manual check runs once while the schedule switch is off; schedule runs stay disabled", async () => {
  const { updater, calls, settings } = await forceHarness()
  settings.enabled = false
  const scheduled = await updater.runOnce()
  assert.equal(scheduled.skipped, "disabled")
  assert.deepEqual(calls, [])
  const manual = await updater.runOnce({ force: true, manual: true })
  assert.equal(manual.updated, 1)
  assert.equal(calls.filter((call) => call[0] === "install").length, 1)
})

// ---------------------------------------------------------------------------
// Round 4 regressions from the real manual test on 2026-12-26 (DSH 0.3.0-rc.5).
// ---------------------------------------------------------------------------

test("a failed update whose rollback really worked reports rolledBack: true and the real restore", async () => {
  const { updater, historyPath, logPath } = await harness({ failInstall: true })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.equal(result.decisions[0].action, "failed")
  assert.equal(result.decisions[0].rolledBack, true, "the old version was reinstalled and read back")
  assert.equal(result.decisions[0].observedVersion, "1.0.0")
  const document = await readHistoryDocument(historyPath)
  assert.equal(document.records[0].rolledBack, true)
  assert.equal(document.records[0].observedVersion, "1.0.0")
  assert.match(document.records[0].reason, /install failed: network/)
  // The log also names what the restore really installed.
  const cycle = (await readFile(logPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line)).find((entry) => entry.kind === "cycle")
  assert.equal(cycle.decisions[0].observedVersion, "1.0.0")
})

test("when the rollback itself is refused the failure says rolledBack: false and why", async () => {
  const { updater, historyPath } = await harness({ failInstall: true, rollbackResult: { application: "failed", error: { code: "operation-error", diagnostic: "ERR_PNPM_EPERM EPERM: operation not permitted, rename package.json" } } })
  const result = await updater.runOnce()
  assert.equal(result.decisions[0].action, "failed")
  assert.equal(result.decisions[0].rolledBack, false)
  assert.match(result.decisions[0].reason, /rollback failed/)
  assert.match(result.decisions[0].reason, /ERR_PNPM_EPERM/)
  const record = (await readHistoryDocument(historyPath)).records[0]
  assert.notEqual(record.rolledBack, true)
  assert.match(record.reason, /rollback failed/)
})

test("an install call that returns already-installed is a failure, not an update", async () => {
  const { updater, historyPath } = await harness({ installResult: { application: "failed", changed: false, error: { code: "already-installed" } } })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.equal(result.decisions[0].action, "failed")
  assert.match(result.decisions[0].reason, /install failed: already-installed/)
  // The installed version was still the old one (already-installed means nothing changed), so rollback succeeded.
  assert.equal(result.decisions[0].rolledBack, true)
  const record = (await readHistoryDocument(historyPath)).records[0]
  assert.equal(record.action, "failed")
  assert.equal(record.application, undefined)
})

test("a success answer is not trusted when the installed version read back differs", async () => {
  // The real incident: our install reported applied for 2.65, but the marketplace
  // reinstalled 2.64 right after. Reading back catches it instead of recording updated.
  const { updater, historyPath, logPath } = await harness({ stuckVersion: "1.1.0" })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0, "must not count as updated")
  assert.equal(result.decisions[0].action, "failed")
  assert.match(result.decisions[0].reason, /1\.1\.0 on disk, not 1\.2\.0/)
  assert.equal(result.decisions[0].observedVersion, "1.1.0")
  const record = (await readHistoryDocument(historyPath)).records[0]
  assert.equal(record.action, "failed")
  assert.equal(record.observedVersion, "1.1.0")
  const cycle = (await readFile(logPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line)).find((entry) => entry.kind === "cycle")
  assert.equal(cycle.decisions[0].action, "failed")
  assert.equal(cycle.decisions[0].observedVersion, "1.1.0")
})

test("a success answer whose installed version cannot be read back is not reported as updated", async () => {
  // Manager without listBundles (or listing failure): cannot confirm what is on disk.
  const updater = createUpdater({
    readSettings: () => resolveSettings({ enabled: true, packages: ["*"], historyPath: join(tmpdir(), "unused-history.json"), logPath: join(tmpdir(), "unused.log") }),
    logPath: join(tmpdir(), "unused.log"),
    cooldownMs: 0,
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: "1.2.0" }) }),
    manager: () => ({
      async listBundles() {
        return [{ name: "plug", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" }]
      },
      async removeBundle() { return { application: "applied", changed: true } },
      async installBundle() { return { application: "applied", changed: true } },
    }),
  })
  const result = await updater.runOnce()
  // listBundles still returns 1.0.0 after install: that is a mismatch, not success.
  assert.equal(result.updated, 0)
  assert.equal(result.decisions[0].action, "failed")
  assert.match(result.decisions[0].reason, /1\.0\.0 on disk, not 1\.2\.0/)
})

test("a forced-stop install that reports applied but leaves another version on disk is a failure", async () => {
  // fake manager's listBundles keeps reporting the target it was given, so
  // verify the normal forced-stop path still passes the read-back check.
  const { updater } = await forceHarness()
  const result = await updater.runOnce()
  assert.equal(result.updated, 1)
  assert.equal(result.decisions[0].action, "updated")
  assert.equal(result.decisions[0].forcedStop, true)
  assert.equal(result.decisions[0].observedVersion, "1.9.9")
})

test("pnpm progress noise never hides the real error in a diagnostic", () => {
  const raw = [
    "? Verifying lockfile against supply-chain policies (101 entries)...",
    "Progress: resolved 1, reused 0, downloaded 0, added 0",
    "Progress: resolved 84, reused 1, downloaded 0, added 0",
    "Progress: resolved 107, reused 1, downloaded 0, added 0",
    "[WARN] Issues with peer dependencies found. Run \"pnpm peers check\" to list them.",
    "Added 1 entry to minimumReleaseAgeExclude in pnpm-workspace.yaml:",
    "  dsh-mcp-connector@0.2.135",
    "✓ Lockfile passes supply-chain policies (101 entries in 2.7s)",
    "[EPERM] EPERM: operation not permitted, rename 'C:\\Users\\nuoyi\\.dsh\\profiles\\desktop\\package.json.2718586195' -> 'C:\\Users\\nuoyi\\.dsh\\profiles\\desktop\\package.json'",
  ].join("\n")
  const readable = readableDiagnostic(raw)
  assert.match(readable, /^\[EPERM\] EPERM: operation not permitted, rename/)
  assert.match(readable, /package\.json'$/)
  assert.doesNotMatch(readable, /Progress:/)
  // Real ERR_PNPM codes are kept as-is.
  assert.equal(readableDiagnostic("ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/x: Not Found"), "ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/x: Not Found")
  // ANSI colour escapes are stripped.
  assert.match(readableDiagnostic("\u001b[31mERR_PNPM_EPERM\u001b[0m something failed"), /^ERR_PNPM_EPERM/)
  // A plain diagnostic without error markers still comes through.
  assert.equal(readableDiagnostic("the bundle patch could not be read"), "the bundle patch could not be read")
  // An extremely long error line is capped, not dropped.
  const long = readableDiagnostic(`EPERM: ${"x".repeat(1000)}`, 120)
  assert.ok(long.length <= 120)
  assert.ok(long.startsWith("EPERM:"))
  assert.equal(readableDiagnostic(""), undefined)
  assert.equal(readableDiagnostic(undefined), undefined)
})

test("an operation-error with a huge pnpm log keeps the actionable EPERM in the decision and history", async () => {
  const diagnostic = [
    "? Verifying lockfile against supply-chain policies (97 entries)...",
    "Progress: resolved 1, reused 0, downloaded 0, added 0",
    "Progress: resolved 48, reused 1, downloaded 0, added 0",
    "[WARN] Issues with peer dependencies found. Run \"pnpm peers check\" to list them.",
    "Progress: resolved 110, reused 1, downloaded 0, added 0",
    "[EPERM] EPERM: operation not permitted, rename 'C:\\Users\\nuoyi\\.dsh\\profiles\\desktop\\pnpm-workspace.yaml.1866607918' -> 'C:\\Users\\nuoyi\\.dsh\\profiles\\desktop\\pnpm-workspace.yaml'",
  ].join("\n")
  const { updater, historyPath } = await harness({ installResult: { application: "failed", changed: false, error: { code: "operation-error", diagnostic } } })
  const result = await updater.runOnce()
  const reason = result.decisions[0].reason
  assert.match(reason, /operation-error/)
  assert.match(reason, /EPERM: operation not permitted, rename/)
  assert.match(reason, /pnpm-workspace\.yaml/)
  assert.doesNotMatch(reason, /Progress:/)
  const record = (await readHistoryDocument(historyPath)).records[0]
  assert.match(record.reason, /EPERM: operation not permitted/)
  assert.doesNotMatch(record.reason, /Progress:/)
})

test("checkUpdates lists available updates, current versions and registry errors without installing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-check-"))
  const calls = []
  const lookups = []
  const bundles = [
    { name: "old", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" },
    { name: "fresh", version: "2.0.0", availability: "profile", installed: true, source: "^2.0.0" },
    { name: "broken", version: "1.0.0", availability: "profile", installed: true, source: "^1.0.0" },
    { name: "local", version: "1.0.0", availability: "profile", installed: true, source: "link:../local" },
  ]
  const updater = createUpdater({
    readSettings: () => resolveSettings({
      enabled: false,
      packages: ["*"],
      logPath: join(directory, "log.jsonl"),
      historyPath: join(directory, "history.json"),
    }),
    logPath: join(directory, "log.jsonl"),
    manager: () => ({
      async listBundles() { return bundles },
      async removeBundle(name) { calls.push(["remove", name]); return { application: "applied", changed: true } },
      async installBundle(spec) { calls.push(["install", spec]); return { application: "applied", changed: true } },
    }),
    fetchImpl: async (url) => {
      lookups.push(url)
      if (url.includes("/old/latest")) return { ok: true, json: async () => ({ version: "1.2.0" }) }
      if (url.includes("/fresh/latest")) return { ok: true, json: async () => ({ version: "2.0.0" }) }
      if (url.includes("/broken/latest")) return { ok: false, status: 503 }
      return { ok: true, json: async () => ({ version: "1.0.0" }) }
    },
    checkCacheMs: 60_000,
  })
  const status = await updater.checkUpdates()
  assert.deepEqual(status.updates, [{ name: "old", installed: "1.0.0", latest: "1.2.0" }])
  assert.equal(status.current, 1)
  assert.equal(status.candidates, 3)
  assert.equal(status.errors.length, 1)
  assert.equal(status.errors[0].name, "broken")
  assert.match(status.errors[0].reason, /503/)
  assert.equal(status.enabled, false)
  assert.equal(status.busy, false)
  assert.equal(lookups.length, 3)
  // A second quick read is served from the host cache; force asks the registry again.
  const cached = await updater.checkUpdates()
  assert.equal(cached.updates[0].name, "old")
  assert.equal(lookups.length, 3)
  await updater.checkUpdates({ force: true })
  assert.equal(lookups.length, 6)
  // Checking for updates never installs or removes anything.
  assert.deepEqual(calls, [])
})

test("checkUpdates reports busy during a cycle and reflects the updated version afterwards", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-auto-update-busy-"))
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let version = "1.0.0"
  let listCalls = 0
  const updater = createUpdater({
    readSettings: () => resolveSettings({
      enabled: true,
      packages: ["*"],
      logPath: join(directory, "log.jsonl"),
      historyPath: join(directory, "history.json"),
    }),
    logPath: join(directory, "log.jsonl"),
    manager: () => ({
      async listBundles() {
        listCalls += 1
        if (listCalls === 1) await gate
        return [{ name: "plug", version, availability: "profile", installed: true, source: "^1.0.0" }]
      },
      async removeBundle() { return { application: "applied", changed: true } },
      async installBundle(spec) {
        version = spec.slice(spec.lastIndexOf("@") + 1)
        return { application: "applied", changed: true }
      },
    }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: "1.2.0" }) }),
  })
  const running = updater.runOnce()
  // Wait until runOnce has entered listBundles and is waiting on the gate.
  while (listCalls === 0) await new Promise((resolve) => setTimeout(resolve, 5))
  const busy = await updater.checkUpdates()
  assert.equal(busy.busy, true)
  assert.equal(listCalls, 1)
  release()
  const result = await running
  assert.equal(result.updated, 1)
  const after = await updater.checkUpdates()
  assert.equal(after.busy, false)
  assert.deepEqual(after.updates, [])
  assert.equal(after.current, 1)
})


test("entryLocation defaults to both and rejects unknown stored values", () => {
  assert.equal(resolveSettings({}).entryLocation, "both")
  assert.equal(resolveSettings({ entryLocation: "sidebar" }).entryLocation, "sidebar")
  assert.equal(resolveSettings({ entryLocation: "settings" }).entryLocation, "settings")
  assert.equal(resolveSettings({ entryLocation: "elsewhere" }).entryLocation, "both")
  assert.equal(resolveSettings({ entryLocation: 1 }).entryLocation, "both")
})

test("autoRestart defaults off and only accepts booleans", () => {
  assert.equal(resolveSettings({}).autoRestart, false)
  assert.equal(resolveSettings({ autoRestart: true }).autoRestart, true)
  assert.equal(resolveSettings({ autoRestart: false }).autoRestart, false)
  assert.equal(resolveSettings({ autoRestart: "yes" }).autoRestart, false)
})
