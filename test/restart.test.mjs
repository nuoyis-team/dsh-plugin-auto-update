/**
 * Tests for post-update restart policy, scheduling and the relaunch helper.
 *
 * The scheduling tests use short injected delays and a fake restart function,
 * so no real process is touched. The helper is exercised end-to-end against
 * two throwaway Node processes as stand-ins for the Electron main process and
 * the Host child, with a marker-writing launch target.
 */

import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { createRestartController, restartPlan, restartRequiredNames } from "../lib/restart.js"

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate, timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return true
    await wait(10)
  }
  return false
}

test("only updated decisions that require a restart count", () => {
  assert.deepEqual(restartRequiredNames([
    { name: "host", action: "updated", application: "restart-required", restartReason: "package-moved" },
    { name: "hot", action: "updated", application: "applied" },
    { name: "reason-only", action: "updated", restartReason: "changed" },
    { name: "failed", action: "failed", application: "restart-required" },
    { name: "dry", action: "would-update", application: "restart-required" },
    { name: "current", action: "current" },
    { name: "error", action: "error", reason: "network" },
    null,
  ]), ["host", "reason-only"])
  assert.deepEqual(restartRequiredNames(undefined), [])
  assert.deepEqual(restartRequiredNames([]), [])
})

test("restartPlan distinguishes Desktop Host from plain dsh web", () => {
  const base = {
    execPath: "C:/Program Files/DeepSeek Harness/DeepSeek Harness.exe",
    pid: 1001,
    ppid: 1000,
    cwd: "C:/work",
    logPath: "C:/logs/restart.log",
    configPath: "C:/logs/restart.json",
  }
  const desktop = restartPlan({
    ...base,
    env: { ELECTRON_RUN_AS_NODE: "1" },
    versions: { electron: "39.0.0", node: "22.0.0" },
    argv: ["electron", "host-entry.js", "arg"],
  })
  assert.equal(desktop.mode, "desktop")
  assert.equal(desktop.executable, base.execPath)
  assert.deepEqual(desktop.args, [])
  assert.equal(desktop.mainPid, 1000)
  assert.equal(desktop.hostPid, 1001)
  assert.equal(desktop.logPath, base.logPath)
  assert.equal(desktop.configPath, base.configPath)
  assert.equal(typeof desktop.delayMs, "number")

  const web = restartPlan({
    ...base,
    execPath: "C:/node/node.exe",
    env: {},
    versions: { node: "22.0.0" },
    argv: ["node", "C:/dsh/bin.js", "--port", "3080"],
  })
  assert.equal(web.mode, "host")
  assert.deepEqual(web.args, ["C:/dsh/bin.js", "--port", "3080"])
  assert.equal(web.hostPid, 1001)
  assert.equal(web.mainPid, undefined)
})

function controllerHarness(overrides = {}) {
  const settings = { autoRestart: true, ...(overrides.settings ?? {}) }
  let report = overrides.report ?? { known: true, count: 0 }
  let busy = overrides.busy ?? false
  const restartCalls = []
  const logs = []
  const controller = createRestartController({
    log: async (entry) => { logs.push(entry) },
    readSettings: () => settings,
    isBusy: () => busy,
    sessionReport: () => report,
    restart: async (input) => {
      restartCalls.push(input)
      return { ok: true, helperPid: 4242, logPath: "C:/logs/restart.log" }
    },
    manualDelayMs: 5,
    autoSettleMs: 5,
    idlePollMs: 5,
  })
  return {
    controller,
    settings,
    restartCalls,
    logs,
    setReport(next) { report = next },
    setBusy(next) { busy = next },
  }
}

test("a manual cycle restarts after its updates finish when autoRestart is on", async () => {
  const h = controllerHarness()
  const result = await h.controller.request({
    mode: "manual",
    decisions: [
      { name: "old-host-plugin", action: "updated", application: "restart-required" },
      { name: "already-current", action: "current" },
    ],
  })
  assert.equal(result.requested, true)
  assert.equal(result.mode, "manual")
  assert.equal(await waitFor(() => h.restartCalls.length === 1), true)
  assert.deepEqual(h.restartCalls[0], { mode: "manual", names: ["old-host-plugin"] })
  assert.equal(h.logs.some((entry) => entry.kind === "restart" && entry.action === "scheduled" && entry.mode === "manual"), true)
  assert.equal(h.logs.some((entry) => entry.kind === "restart" && entry.action === "restarting" && entry.mode === "manual"), true)
  assert.equal(h.logs.some((entry) => entry.kind === "restart" && entry.action === "helper-started"), true)
  h.controller.dispose()
})

test("no restart happens without a restart-required update or when autoRestart is off", async () => {
  const h = controllerHarness()
  const applied = await h.controller.request({
    mode: "manual",
    decisions: [{ name: "hot", action: "updated", application: "applied" }],
  })
  assert.equal(applied.requested, false)
  assert.equal(applied.reason, "no-restart-required")
  const off = controllerHarness({ settings: { autoRestart: false } })
  const disabled = await off.controller.request({
    mode: "manual",
    decisions: [{ name: "host", action: "updated", application: "restart-required" }],
  })
  assert.equal(disabled.requested, false)
  assert.equal(disabled.reason, "autoRestart-disabled")
  await wait(30)
  assert.deepEqual(h.restartCalls, [])
  assert.deepEqual(off.restartCalls, [])
  h.controller.dispose()
  off.controller.dispose()
})

test("a scheduled cycle waits for an idle moment before restarting", async () => {
  const h = controllerHarness({ report: { known: true, count: 2 } })
  const result = await h.controller.request({
    mode: "auto",
    decisions: [{ name: "host", action: "updated", application: "restart-required" }],
  })
  assert.equal(result.requested, true)
  assert.equal(result.mode, "auto")
  assert.equal(await waitFor(() => h.logs.some((entry) => entry.action === "waiting-idle" && entry.running === 2)), true)
  await wait(30)
  assert.equal(h.restartCalls.length, 0, "must not restart while sessions are running")
  assert.equal(h.controller.pending()?.mode, "auto")
  assert.equal(h.controller.pending()?.waiting, true)
  h.setReport({ known: true, count: 0 })
  assert.equal(await waitFor(() => h.restartCalls.length === 1), true)
  assert.deepEqual(h.restartCalls[0], { mode: "auto", names: ["host"] })
  assert.equal(h.controller.pending(), null)
  h.controller.dispose()
})

test("a scheduled cycle never restarts when the running-session state is unknown", async () => {
  const h = controllerHarness({ report: { known: false, count: 0 } })
  await h.controller.request({
    mode: "auto",
    decisions: [{ name: "host", action: "updated", application: "restart-required" }],
  })
  await wait(40)
  assert.equal(h.restartCalls.length, 0)
  assert.equal(await h.controller.cancel("test done"), true)
  assert.equal(h.controller.pending(), null)
  await wait(20)
  assert.equal(h.restartCalls.length, 0)
  h.controller.dispose()
})

test("busy cycles delay the restart; turning autoRestart off cancels a pending auto restart", async () => {
  const h = controllerHarness({ busy: true })
  await h.controller.request({
    mode: "manual",
    decisions: [{ name: "host", action: "updated", application: "restart-required" }],
  })
  await wait(25)
  assert.equal(h.restartCalls.length, 0)
  h.setBusy(false)
  assert.equal(await waitFor(() => h.restartCalls.length === 1), true)
  assert.equal(h.restartCalls[0].mode, "manual")
  h.controller.dispose()

  const pending = controllerHarness({ report: { known: true, count: 1 } })
  await pending.controller.request({
    mode: "auto",
    decisions: [{ name: "host", action: "updated", application: "restart-required" }],
  })
  pending.settings.autoRestart = false
  assert.equal(await pending.controller.refresh(), true)
  assert.equal(pending.controller.pending(), null)
  pending.setReport({ known: true, count: 0 })
  await wait(30)
  assert.equal(pending.restartCalls.length, 0)
  assert.equal(pending.logs.some((entry) => entry.action === "cancelled"), true)
  pending.controller.dispose()
})

test("a manual request supersedes a waiting scheduled restart and dispose cancels timers", async () => {
  const h = controllerHarness({ report: { known: true, count: 1 } })
  await h.controller.request({
    mode: "auto",
    decisions: [{ name: "scheduled", action: "updated", application: "restart-required" }],
  })
  await h.controller.request({
    mode: "manual",
    decisions: [{ name: "manual", action: "updated", application: "restart-required" }],
  })
  assert.equal(await waitFor(() => h.restartCalls.length === 1), true)
  assert.deepEqual(h.restartCalls[0], { mode: "manual", names: ["manual"] })
  assert.equal(h.logs.some((entry) => entry.action === "superseded" && entry.by === "manual"), true)
  h.controller.dispose()

  const disposed = controllerHarness({ report: { known: true, count: 1 } })
  await disposed.controller.request({
    mode: "manual",
    decisions: [{ name: "host", action: "updated", application: "restart-required" }],
  })
  disposed.controller.dispose()
  await wait(25)
  assert.equal(disposed.restartCalls.length, 0)
})

test("the relaunch helper stops the old main/host processes, waits, then launches the replacement", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-restart-"))
  const helperPath = fileURLToPath(new URL("../lib/relaunch-helper.cjs", import.meta.url))
  const marker = join(dir, "launched.marker")
  const logPath = join(dir, "restart.log")
  const configPath = join(dir, "restart.json")
  const dummyScript = "setInterval(() => {}, 1000)"
  const main = spawn(process.execPath, ["-e", dummyScript], { stdio: "ignore", windowsHide: true })
  const host = spawn(process.execPath, ["-e", dummyScript], { stdio: "ignore", windowsHide: true })
  const spawned = (child) => new Promise((resolve, reject) => {
    child.once("spawn", resolve)
    child.once("error", reject)
  })
  const bothSpawned = Promise.all([spawned(main), spawned(host)])
  let mainClosed = false
  let hostClosed = false
  main.once("close", () => { mainClosed = true })
  host.once("close", () => { hostClosed = true })
  let helper
  try {
    await bothSpawned
    const config = {
      mode: "desktop",
      executable: process.execPath,
      args: ["-e", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "launched")`],
      cwd: dir,
      mainPid: main.pid,
      hostPid: host.pid,
      logPath,
      configPath,
      delayMs: 30,
      stopTimeoutMs: 5000,
      settleMs: 50,
      lingerMs: 150,
    }
    await writeFile(configPath, JSON.stringify(config), "utf8")
    helper = spawn(process.execPath, [helperPath, configPath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    })
    helper.unref()
    assert.equal(await waitFor(() => existsSync(marker), 8000), true, "helper should launch the replacement")
    assert.equal(await readFile(marker, "utf8"), "launched")
    assert.equal(await waitFor(() => mainClosed && hostClosed, 5000), true, "old processes should be stopped")
    const log = await readFile(logPath, "utf8")
    assert.match(log, /helper started mode=desktop/)
    assert.match(log, /stopping desktop main/)
    assert.match(log, /launched pid=/)
    assert.match(log, /helper started/)
  } finally {
    try { main.kill() } catch {}
    try { host.kill() } catch {}
    try { helper?.kill() } catch {}
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
})
