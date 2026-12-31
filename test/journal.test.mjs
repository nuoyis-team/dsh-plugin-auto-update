/**
 * Crash-recovery tests for dsh-plugin-auto-update.
 *
 * A real process exit cannot be simulated in-process, so the tests reproduce
 * every state a kill between manager steps can leave on disk: bundle deselected,
 * package half-removed, target installed but unselected, forced-stop rows left
 * disabled. The journal is written before destructive calls and the next
 * start/cycle must repair the profile without overwriting another actor.
 */

import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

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
} from "../lib/journal.js"
import { createUpdater, resolveSettings } from "../lib/plan.js"

async function exists(path) {
  try { await stat(path); return true } catch { return false }
}

function manifestOf({ version = "1.0.0", selected = true, declared = true } = {}) {
  const dependencies = declared ? { plug: "^1.0.0" } : {}
  const bundles = selected ? ["@deepseek-ai/dsh-base", "plug"] : ["@deepseek-ai/dsh-base"]
  return {
    name: "dsh-profile-desktop",
    private: true,
    dependencies,
    dsh: { profile: { bundles: selected ? bundles : ["@deepseek-ai/dsh-base"] } },
  }
}

async function setDisk(dir, { version, selected = true, declared = true } = {}) {
  const manifest = manifestOf({ version, selected, declared })
  await writeFile(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8")
  const pkgDir = join(dir, "node_modules", "plug")
  if (version === undefined) {
    await rm(pkgDir, { recursive: true, force: true })
  } else {
    await mkdir(pkgDir, { recursive: true })
    await writeFile(join(pkgDir, "package.json"), JSON.stringify({ name: "plug", version }), "utf8")
  }
}

async function makeProfile(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-journal-"))
  await setDisk(dir, options)
  const logPath = join(dir, "log.jsonl")
  const historyPath = join(dir, "history.json")
  return { dir, logPath, historyPath }
}

async function logEntries(path) {
  const text = await readFile(path, "utf8").catch(() => "")
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line))
}

function fakeManager(dir, options = {}) {
  const calls = []
  let version = Object.hasOwn(options, "version") ? options.version : "1.0.0"
  let selected = options.selected ?? true
  let declared = options.declared ?? true
  let rowEnabled = options.rowEnabled ?? true
  let row = { entryId: "row-1", rowId: "plug-row", moduleName: "plug", enabled: rowEnabled, readOnlyReason: undefined }
  let removeCalls = 0
  const saveManifest = async () => {
    const manifest = (await readProfileManifest(dir)) ?? manifestOf()
    manifest.dependencies = declared ? { ...(manifest.dependencies ?? {}), plug: "^1.0.0" } : {}
    if (!declared) delete manifest.dependencies.plug
    manifest.dsh = { ...(manifest.dsh ?? {}), profile: { ...(manifest.dsh?.profile ?? {}), bundles: selected ? ["@deepseek-ai/dsh-base", "plug"] : ["@deepseek-ai/dsh-base"] } }
    await writeFile(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8")
  }
  const manager = {
    async listBundles() {
      return [{
        name: "plug",
        version,
        availability: "profile",
        installed: declared,
        enabled: selected,
        source: "^1.0.0",
        rows: [row],
      }]
    },
    async listPlugins() {
      return [{ ...row }]
    },
    async removeBundle(name) {
      calls.push(["removeBundle", name])
      removeCalls += 1
      if (options.throwBundleInUseOnce === true && removeCalls === 1) {
        throw Object.assign(new Error("bundle in use"), { code: "bundle-in-use" })
      }
      if (options.removeHook !== undefined) {
        const block = await options.removeHook({ dir, calls })
        if (block !== undefined) return block
      }
      selected = false
      await saveManifest()
      if (options.removeKeepsPackage !== true) {
        version = undefined
        declared = false
        await saveManifest()
        await rm(join(dir, "node_modules", "plug"), { recursive: true, force: true })
      }
      return { application: "applied", changed: true }
    },
    async installBundle(spec, installOptions) {
      calls.push(["installBundle", spec, installOptions])
      if (options.throwAlreadyInstalledOnce === true && !options._alreadyThrown && declared) {
        options._alreadyThrown = true
        throw Object.assign(new Error("plug is already installed"), { code: "already-installed" })
      }
      if (options.installHook !== undefined) {
        const block = await options.installHook({ dir, calls, spec })
        if (block !== undefined) return block
      }
      const target = spec.includes("@") ? spec.slice(spec.lastIndexOf("@") + 1) : spec
      version = target
      declared = true
      selected = installOptions?.enabled !== false
      await saveManifest()
      await mkdir(join(dir, "node_modules", "plug"), { recursive: true })
      await writeFile(join(dir, "node_modules", "plug", "package.json"), JSON.stringify({ name: "plug", version }), "utf8")
      await saveManifest()
      row = { ...row, enabled: options.preserveRowDisabled === true ? row.enabled : installOptions?.enabled !== false }
      return { application: "applied", changed: true }
    },
    async setBundleEnabled(name, enabled) {
      calls.push(["setBundleEnabled", name, enabled])
      selected = enabled
      await saveManifest()
      return { application: "applied", changed: true, enabled }
    },
    async setPluginEnabled(entryId, enabled) {
      calls.push(["setPluginEnabled", entryId, enabled])
      row = { ...row, enabled }
      return { application: "applied", changed: true, enabled }
    },
  }
  return { manager, calls, state: () => ({ version, selected, declared, rowEnabled: row.enabled }) }
}

test("journal round-trips atomically and treats a corrupt file as no transaction", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-journal-"))
  const path = journalPathFor(dir)
  assert.equal(await readJournal(path), null)
  const record = withPhase(newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()), "removing")
  await writeJournal(path, record)
  const read = await readJournal(path)
  assert.equal(read.name, "plug")
  assert.equal(read.phase, "removing")
  assert.equal(read.from, "1.0.0")
  assert.equal(read.to, "1.2.0")
  assert.deepEqual(read.priorBundles, ["@deepseek-ai/dsh-base", "plug"])
  await writeFile(path, "{not json", "utf8")
  assert.equal(await readJournal(path), null)
  await clearJournal(path)
  assert.equal(await exists(path), false)
  await clearJournal(path) // idempotent
})

test("recoveryPlan picks the action from actual disk + manifest state, not from the phase alone", () => {
  const record = newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf())
  const withManifest = (opts) => ({ manifest: manifestOf(opts), disk: opts.disk, bundle: opts.bundle })
  // Target installed, selection lost: finish the update.
  assert.deepEqual(recoveryPlan(record, withManifest({ selected: false, disk: "1.2.0", declared: true, bundle: { installed: true, version: "1.2.0", enabled: false } })), { action: "finish", version: "1.2.0" })
  // Target installed, selected: nothing to repair.
  assert.deepEqual(recoveryPlan(record, withManifest({ selected: true, disk: "1.2.0", declared: true, bundle: { installed: true, version: "1.2.0", enabled: true } })), { action: "none", version: "1.2.0" })
  // Old version installed but deselected: repair selection.
  assert.deepEqual(recoveryPlan(record, withManifest({ selected: false, disk: "1.0.0", declared: true, bundle: { installed: true, version: "1.0.0", enabled: false } })), { action: "repair-selection", version: "1.0.0" })
  // Old version still selected: nothing to do.
  assert.deepEqual(recoveryPlan(record, withManifest({ selected: true, disk: "1.0.0", declared: true, bundle: { installed: true, version: "1.0.0", enabled: true } })), { action: "none", version: "1.0.0" })
  // Package gone from disk: restore old version.
  assert.deepEqual(recoveryPlan(record, withManifest({ selected: false, disk: undefined, declared: false, bundle: { installed: false, version: undefined, enabled: false } })), { action: "restore", version: "1.0.0", install: true })
  // Target on disk but dependency declaration lost: reinstall same target, then select.
  assert.deepEqual(recoveryPlan(record, withManifest({ selected: false, disk: "1.2.0", declared: false, bundle: { installed: false, version: "1.2.0", enabled: false } })), { action: "finish", version: "1.2.0", install: true })
  // Forced-stop rows remain disabled even when the target is installed: finish re-enables rows.
  const forced = { ...record, forcedStop: true, rows: [{ entryId: "row-1", rowId: "plug-row", moduleName: "plug" }] }
  assert.equal(recoveryPlan(forced, withManifest({ selected: true, disk: "1.2.0", declared: true, bundle: { installed: true, version: "1.2.0", enabled: true } })).action, "finish")
  // Another version installed meanwhile: never overwrite it, only selection is repaired.
  assert.deepEqual(recoveryPlan(record, withManifest({ selected: false, disk: "1.5.0", declared: true, bundle: { installed: true, version: "1.5.0", enabled: false } })), { action: "repair-selection", version: "1.5.0" })
})

test("executeRecovery reinstalls the old version, selects it and re-enables forced-stop rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-journal-"))
  await setDisk(dir, { version: "1.2.0", selected: true, declared: true })
  const record = { ...newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()), forcedStop: true, rows: [{ entryId: "row-1", rowId: "plug-row", moduleName: "plug" }] }
  const { manager } = fakeManager(dir, { version: "1.2.0", selected: true, rowEnabled: false })
  const reenabled = await executeRecovery({ action: "finish", version: "1.2.0" }, {
    manager, record,
    reenableRows: async () => { await manager.setPluginEnabled("row-1", true); return { ok: true } },
  })
  assert.equal(reenabled.ok, true)
  assert.equal(reenabled.action, "finish")
  // restore path on missing package calls installBundle(old) then selects it.
  const freshDir = await mkdtemp(join(tmpdir(), "dsh-auto-update-journal-"))
  await setDisk(freshDir, { version: undefined, selected: false, declared: false })
  const second = fakeManager(freshDir, { version: undefined, selected: false, declared: false })
  const restored = await executeRecovery({ action: "restore", version: "1.0.0", install: true }, { manager: second.manager, record })
  assert.equal(restored.ok, true)
  assert.equal(second.calls.some((call) => call[0] === "installBundle" && call[1] === "plug@1.0.0"), true)
  assert.equal(second.calls.some((call) => call[0] === "setBundleEnabled" && call[1] === "plug" && call[2] === true), true)
})

test("a missing manager leaves the journal for a later recovery instead of losing it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-journal-"))
  await setDisk(dir, { version: "1.0.0", selected: false, declared: true })
  const path = journalPathFor(dir)
  const record = newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf())
  await writeJournal(path, record)
  const updater = createUpdater({
    readSettings: () => resolveSettings({ enabled: true, packages: ["*"], logPath: join(dir, "log.jsonl"), historyPath: join(dir, "history.json") }),
    profileDir: dir,
    logPath: join(dir, "log.jsonl"),
    manager: () => undefined,
  })
  const result = await updater.recover()
  assert.equal(result.ok, false)
  assert.equal(await exists(path), true, "journal is kept when recovery cannot run")
})

test("recover repairs a profile where removeBundle exited before installing: package restored and selected", async () => {
  const { dir, logPath, historyPath } = await makeProfile({ version: undefined, selected: false, declared: false })
  const path = journalPathFor(dir)
  const record = withPhase(newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()), "removing")
  await writeJournal(path, record)
  const fake = fakeManager(dir, { version: undefined, selected: false, declared: false })
  const updater = createUpdater({
    readSettings: () => resolveSettings({ enabled: true, packages: ["*"], logPath, historyPath }),
    profileDir: dir,
    logPath,
    manager: () => fake.manager,
  })
  const result = await updater.recover()
  assert.equal(result.ok, true)
  assert.equal(result.action, "restore")
  assert.equal(await exists(path), false, "journal cleared after successful recovery")
  assert.equal(await diskVersion(dir, "plug"), "1.0.0", "old version reinstalled")
  const manifest = await readProfileManifest(dir)
  assert.equal(manifest.dsh.profile.bundles.includes("plug"), true, "bundle selected again")
  const recovery = (await logEntries(logPath)).find((entry) => entry.kind === "recovery")
  assert.equal(recovery.action, "restore")
  assert.equal(recovery.ok, true)
})

test("recover finishes a target that installed but was never selected, and repairs a deselected old version", async () => {
  const first = await makeProfile({ version: "1.2.0", selected: false, declared: true })
  await writeJournal(journalPathFor(first.dir), newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()))
  const fake1 = fakeManager(first.dir, { version: "1.2.0", selected: false, declared: true })
  const updater1 = createUpdater({ readSettings: () => resolveSettings({ logPath: first.logPath, historyPath: first.historyPath }), profileDir: first.dir, logPath: first.logPath, manager: () => fake1.manager })
  const result1 = await updater1.recover()
  assert.equal(result1.action, "finish")
  assert.equal(fake1.calls.some((call) => call[0] === "setBundleEnabled" && call[1] === "plug" && call[2] === true), true)
  assert.equal(await exists(journalPathFor(first.dir)), false)

  const second = await makeProfile({ version: "1.0.0", selected: false, declared: true })
  await writeJournal(journalPathFor(second.dir), newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()))
  const fake2 = fakeManager(second.dir, { version: "1.0.0", selected: false, declared: true })
  const updater2 = createUpdater({ readSettings: () => resolveSettings({ logPath: second.logPath, historyPath: second.historyPath }), profileDir: second.dir, logPath: second.logPath, manager: () => fake2.manager })
  const result2 = await updater2.recover()
  assert.equal(result2.action, "repair-selection")
  assert.equal(result2.version, "1.0.0")
  assert.equal(await exists(journalPathFor(second.dir)), false)
})

test("recover re-enables forced-stop rows left disabled by a crash", async () => {
  const profile = await makeProfile({ version: "1.2.0", selected: true, declared: true })
  const record = { ...newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()), forcedStop: true, phase: "installing", rows: [{ entryId: "row-1", rowId: "plug-row", moduleName: "plug" }] }
  await writeJournal(journalPathFor(profile.dir), record)
  const fake = fakeManager(profile.dir, { version: "1.2.0", selected: true, declared: true, rowEnabled: false })
  // rowEnabled false on fake is static; setPluginEnabled will flip it and report calls.
  const updater = createUpdater({ readSettings: () => resolveSettings({ logPath: profile.logPath, historyPath: profile.historyPath }), profileDir: profile.dir, logPath: profile.logPath, manager: () => fake.manager })
  const result = await updater.recover()
  assert.equal(result.ok, true)
  assert.equal(result.action, "finish")
  assert.equal(fake.calls.some((call) => call[0] === "setPluginEnabled" && call[1] === "row-1" && call[2] === true), true)
  assert.equal(await exists(journalPathFor(profile.dir)), false)
})

test("updateOne writes the journal BEFORE removeBundle and BEFORE installBundle, then clears it after confirmation", async () => {
  const { dir, logPath, historyPath } = await makeProfile({ version: "1.0.0", selected: true, declared: true })
  const path = journalPathFor(dir)
  const phases = []
  const fake = fakeManager(dir, {
    version: "1.0.0",
    selected: true,
    declared: true,
    async removeHook({ dir: d }) {
      const record = await readJournal(journalPathFor(d))
      phases.push(["at-remove", record?.phase ?? null])
      return undefined
    },
    async installHook({ dir: d }) {
      const record = await readJournal(journalPathFor(d))
      phases.push(["at-install", record?.phase ?? null])
      return undefined
    },
  })
  const updater = createUpdater({
    readSettings: () => resolveSettings({ enabled: true, packages: ["*"], logPath, historyPath, registry: "https://registry.test" }),
    profileDir: dir,
    logPath,
    manager: () => fake.manager,
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: "1.2.0" }) }),
  })
  const result = await updater.runOnce()
  assert.equal(result.updated, 1)
  assert.deepEqual(phases, [["at-remove", "removing"], ["at-install", "installing"]])
  assert.equal(await exists(path), false, "journal cleared once the new version is confirmed")
  assert.equal(await diskVersion(dir, "plug"), "1.2.0")
})

test("runOnce recovers an interrupted missing-package state before doing registry work", async () => {
  const { dir, logPath, historyPath } = await makeProfile({ version: undefined, selected: false, declared: false })
  const path = journalPathFor(dir)
  await writeJournal(path, withPhase(newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()), "removing"))
  const fake = fakeManager(dir, { version: undefined, selected: false, declared: false })
  const updater = createUpdater({
    readSettings: () => resolveSettings({ enabled: true, packages: ["*"], logPath, historyPath }),
    profileDir: dir,
    logPath,
    manager: () => fake.manager,
    // After restore the registry says 1.0.0 is current, so the cycle does not update again.
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: "1.0.0" }) }),
  })
  const result = await updater.runOnce()
  assert.equal(result.updated, 0)
  assert.equal(await exists(path), false)
  assert.equal(await diskVersion(dir, "plug"), "1.0.0")
  assert.equal((await logEntries(logPath)).some((entry) => entry.kind === "recovery" && entry.action === "restore" && entry.ok === true), true)
  assert.equal((await logEntries(logPath)).some((entry) => entry.kind === "cycle"), true)
})

test("force-stop writes forcedStop to the journal before disabling rows and clears it after re-enabling", async () => {
  const { dir, logPath, historyPath } = await makeProfile({ version: "1.0.0", selected: true, declared: true })
  const path = journalPathFor(dir)
  const seen = []
  const fake = fakeManager(dir, {
    version: "1.0.0",
    selected: true,
    declared: true,
    rowEnabled: true,
    throwBundleInUseOnce: true,
    preserveRowDisabled: true,
    async removeHook({ dir: d }) {
      const record = await readJournal(journalPathFor(d))
      seen.push(["remove", record?.phase ?? null, record?.forcedStop])
      return undefined
    },
    async installHook({ dir: d }) {
      const record = await readJournal(journalPathFor(d))
      seen.push(["install", record?.phase ?? null, record?.forcedStop])
      return undefined
    },
  })
  const updater = createUpdater({
    readSettings: () => resolveSettings({ enabled: true, packages: ["*"], logPath, historyPath }),
    profileDir: dir,
    logPath,
    manager: () => fake.manager,
    agents: () => ({ list: () => [] }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: "1.2.0" }) }),
  })
  const result = await updater.runOnce()
  assert.equal(result.updated, 1)
  assert.equal(result.decisions[0].forcedStop, true)
  // The first remove throws bundle-in-use before changing disk; the second remove/install see the durable forcedStop intent.
  assert.deepEqual(seen, [["remove", "removing", true], ["install", "installing", true]])
  assert.equal(await exists(path), false, "journal cleared after the forced-stop update re-enabled rows")
  assert.equal(fake.calls.some((call) => call[0] === "setPluginEnabled" && call[1] === "row-1" && call[2] === false), true)
  assert.equal(fake.calls.some((call) => call[0] === "setPluginEnabled" && call[1] === "row-1" && call[2] === true), true)
  const entries = await logEntries(logPath)
  assert.equal(entries.some((entry) => entry.kind === "force-stop" && entry.action === "updated-and-reenabled"), true)
})

test("recovery removes a stale dependency declaration when installBundle answers already-installed, then reinstalls the old version", async () => {
  const { dir } = await makeProfile({ version: undefined, selected: true, declared: true })
  const calls = []
  let declared = true
  let version
  let selected = true
  const manager = {
    async listBundles() { return [{ name: "plug", version, availability: "profile", installed: declared, enabled: selected, rows: [] }] },
    async installBundle(spec, options) {
      calls.push(["installBundle", spec, options])
      if (declared) throw Object.assign(new Error("plug is already installed"), { code: "already-installed" })
      declared = true
      version = spec.slice(spec.lastIndexOf("@") + 1)
      selected = options?.enabled !== false
      return { application: "applied", changed: true }
    },
    async removeBundle(name) {
      calls.push(["removeBundle", name])
      declared = false
      version = undefined
      selected = false
      return { application: "applied", changed: true }
    },
    async setBundleEnabled(name, enabled) {
      calls.push(["setBundleEnabled", name, enabled])
      selected = enabled
      return { application: "applied", changed: true, enabled }
    },
  }
  const record = { ...newUpdateRecord({ name: "plug", version: "1.0.0", enabled: true }, "1.2.0", manifestOf()), phase: "removing" }
  const result = await executeRecovery({ action: "restore", version: "1.0.0", install: true }, { manager, record })
  assert.equal(result.ok, true)
  assert.equal(result.action, "restore")
  assert.equal(calls.filter((call) => call[0] === "installBundle" && call[1] === "plug@1.0.0").length, 2)
  assert.equal(calls.some((call) => call[0] === "removeBundle" && call[1] === "plug"), true)
  assert.equal(calls.some((call) => call[0] === "setBundleEnabled" && call[2] === true), true)
})
