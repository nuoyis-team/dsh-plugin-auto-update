/**
 * Tests for the restart timeline, live execution log reader, and the
 * developer routes (restart history / restart test / logs).
 */

import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  appendRestartRecord,
  isRestartRecord,
  readRestartHistoryDocument,
  restartRecordsFromLogText,
  syncRestartHistoryFromLog,
} from "../lib/restart-history.js"
import { formatUpdateEntry, normalizeLogLines, parseHelperLog, parseUpdateLog, readRuntimeLogs } from "../lib/runtime-log.js"
import { createLogsRoute, createRestartTestRoute, createRestartsRoute } from "../lib/developer-routes.js"

function requestOf(method, url = "/route") {
  const answer = { status: undefined, body: "", headers: {} }
  const res = {
    setHeader(name, value) { answer.headers[name] = value },
    set statusCode(value) { answer.status = value },
    get statusCode() { return answer.status },
    end(body) { answer.body = body },
  }
  return { req: { method, url }, res, answer }
}

test("restart history round-trips, caps and ignores corrupt files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-restarts-"))
  const path = join(dir, "restarts.json")
  try {
    assert.deepEqual(await readRestartHistoryDocument(path), { version: 1, records: [] })
    await appendRestartRecord(path, { at: "2027-01-01T21:19:46.063Z", mode: "auto", plugins: ["dsh-live-compact"], status: "started", helperPid: 99 })
    await appendRestartRecord(path, { at: "2027-01-02T01:00:00.000Z", mode: "manual", plugins: ["a", "b"], status: "started" })
    await appendRestartRecord(path, { at: "2027-01-02T02:00:00.000Z", mode: "test", plugins: [], status: "failed", error: "spawn ENOENT" }, { limit: 2 })
    const document = await readRestartHistoryDocument(path)
    assert.equal(document.records.length, 2)
    assert.equal(document.records[0].mode, "manual")
    assert.equal(document.records[1].mode, "test")
    assert.equal(document.records[1].error, "spawn ENOENT")
    assert.equal(isRestartRecord(document.records[0]), true)
    assert.equal(isRestartRecord({ at: "x", mode: "weird", plugins: [], status: "started" }), false)
    await writeFile(path, "{not json", "utf8")
    assert.deepEqual(await readRestartHistoryDocument(path), { version: 1, records: [] })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("existing helper-started log events are imported once and not duplicated", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-restarts-sync-"))
  const logPath = join(dir, "update.log")
  const historyPath = join(dir, "restarts.json")
  try {
    const log = [
      JSON.stringify({ at: "2027-01-01T20:00:00.000Z", kind: "cycle", decisions: [] }),
      JSON.stringify({ at: "2027-01-01T21:19:46.063Z", kind: "restart", action: "helper-started", mode: "auto", plugins: ["dsh-live-compact"], helperPid: 14844 }),
      JSON.stringify({ at: "2027-01-02T01:00:00.000Z", kind: "restart", action: "helper-started", mode: "manual", plugins: ["x"] }),
      "not json",
      JSON.stringify({ at: "2027-01-02T01:00:01.000Z", kind: "restart", action: "restarting", mode: "manual" }),
    ].join("\n")
    await writeFile(logPath, `${log}\n`, "utf8")
    assert.deepEqual(restartRecordsFromLogText(log).map((record) => [record.mode, record.plugins, record.imported]), [
      ["auto", ["dsh-live-compact"], true],
      ["manual", ["x"], true],
    ])
    assert.equal(await syncRestartHistoryFromLog({ logPath, historyPath }), 2)
    const first = await readRestartHistoryDocument(historyPath)
    assert.equal(first.records.length, 2)
    assert.equal(first.records[0].at, "2027-01-01T21:19:46.063Z")
    assert.equal(first.records[0].imported, true)
    assert.equal(await syncRestartHistoryFromLog({ logPath, historyPath }), 0)

    // A record we stored a few milliseconds away from the helper-started line is the same restart.
    await appendRestartRecord(historyPath, { at: "2027-01-02T03:00:00.500Z", mode: "manual", plugins: ["y"], status: "started" })
    await writeFile(logPath, `${log}\n${JSON.stringify({ at: "2027-01-02T03:00:00.900Z", kind: "restart", action: "helper-started", mode: "manual", plugins: ["y"] })}\n`, "utf8")
    assert.equal(await syncRestartHistoryFromLog({ logPath, historyPath }), 0)
    const after = await readRestartHistoryDocument(historyPath)
    assert.equal(after.records.length, 3)
    assert.equal(after.records.filter((record) => record.plugins.includes("y")).length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("update and helper log lines are summarized for the live log panel", () => {
  assert.match(formatUpdateEntry({ kind: "cycle", manual: true, decisions: [
    { name: "dsh-x", action: "updated", application: "restart-required" },
    { name: "dsh-y", action: "failed", reason: "network" },
    { name: "dsh-z", action: "current" },
  ] }), /^cycle manual: updated=1 failed=1 error=0 would-update=0 current=1 \| updated: dsh-x \| problems: dsh-y/)
  assert.match(formatUpdateEntry({ kind: "plugin-started", pid: 42, platform: "win32" }), /plugin-started pid=42 platform=win32/)
  assert.match(formatUpdateEntry({ kind: "restart", action: "helper-started", mode: "auto", plugins: ["dsh-live-compact"], helperPid: 9 }), /^restart helper-started mode=auto plugins=dsh-live-compact helperPid=9$/)
  assert.match(formatUpdateEntry({ kind: "recovery", plugin: "plug", action: "finish", ok: true, observedVersion: "1.2.0" }), /^recovery plug action=finish ok=true observed=1\.2\.0$/)
  assert.match(formatUpdateEntry({ kind: "force-stop", plugin: "plug", action: "updated-and-reenabled" }), /^force-stop plug action=updated-and-reenabled$/)
  const parsed = parseUpdateLog("{\"at\":\"2027-01-01T00:00:00.000Z\",\"kind\":\"schedule\",\"enabled\":true,\"mode\":\"interval\"}\nbad line\n")
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].at, "2027-01-01T00:00:00.000Z")
  assert.match(parsed[0].text, /^schedule enabled=true mode=interval/)
  assert.equal(parsed[1].text, "bad line")
  const helper = parseHelperLog("2027-01-01T21:19:46.147Z helper started mode=desktop pid=14844\nplain line\n")
  assert.deepEqual(Array.from(helper, (entry) => [entry.source, entry.at, entry.text]), [
    ["helper", "2027-01-01T21:19:46.147Z", "helper started mode=desktop pid=14844"],
    ["helper", "", "plain line"],
  ])
  assert.equal(normalizeLogLines("9999"), 500)
  assert.equal(normalizeLogLines("bad"), 120)
})

test("readRuntimeLogs merges both logs newest-first and honors the line cap", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dsh-auto-update-logs-"))
  const updateLogPath = join(dir, "update.log")
  const helperLogPath = join(dir, "helper.log")
  try {
    await writeFile(updateLogPath, [
      JSON.stringify({ at: "2027-01-01T10:00:00.000Z", kind: "plugin-started", pid: 1, platform: "win32" }),
      JSON.stringify({ at: "2027-01-01T12:00:00.000Z", kind: "cycle", decisions: [] }),
    ].join("\n"), "utf8")
    await writeFile(helperLogPath, [
      "2027-01-01T11:00:00.000Z helper started mode=desktop",
      "2027-01-01T11:00:02.000Z launched pid=2",
    ].join("\n"), "utf8")
    const result = await readRuntimeLogs({ updateLogPath, helperLogPath, lines: 3 })
    assert.equal(result.entries.length, 3)
    assert.deepEqual(Array.from(result.entries, (entry) => `${entry.source}@${entry.at}`), [
      "update@2027-01-01T12:00:00.000Z",
      "helper@2027-01-01T11:00:02.000Z",
      "helper@2027-01-01T11:00:00.000Z",
    ])
    assert.equal(result.files.update, updateLogPath)
    const missing = await readRuntimeLogs({ updateLogPath: join(dir, "none.log"), helperLogPath: join(dir, "none2.log"), lines: 10 })
    assert.deepEqual(missing.entries, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("developer routes expose restart history, restart test and live logs", async () => {
  const restarts = createRestartsRoute({ readRestarts: async () => ({ records: [{ at: "2027-01-01T00:00:00.000Z", mode: "auto", plugins: ["a"], status: "started" }], historyPath: "/tmp/r.json", limit: 200 }) })
  const getRestarts = requestOf("GET")
  await restarts(getRestarts.req, getRestarts.res)
  assert.equal(getRestarts.answer.status, 200)
  assert.equal(getRestarts.answer.headers["cache-control"], "no-store")
  const body = JSON.parse(getRestarts.answer.body)
  assert.equal(body.ok, true)
  assert.equal(body.records.length, 1)
  assert.equal(body.limit, 200)
  const postRestarts = requestOf("POST")
  await restarts(postRestarts.req, postRestarts.res)
  assert.equal(postRestarts.answer.status, 405)
  assert.equal(postRestarts.answer.headers.allow, "GET")

  let called = 0
  const testRoute = createRestartTestRoute({ restartTest: async () => { called += 1; return { ok: true, helperPid: 7 } } })
  const getTest = requestOf("GET")
  await testRoute(getTest.req, getTest.res)
  assert.equal(getTest.answer.status, 405)
  assert.equal(getTest.answer.headers.allow, "POST")
  const postTest = requestOf("POST")
  await testRoute(postTest.req, postTest.res)
  assert.equal(called, 1)
  assert.deepEqual(JSON.parse(postTest.answer.body), { ok: true, result: { ok: true, helperPid: 7 } })
  const failingTest = createRestartTestRoute({ restartTest: async () => { throw new Error("boom") } })
  const failed = requestOf("POST")
  await failingTest(failed.req, failed.res)
  assert.equal(failed.answer.status, 500)
  assert.match(JSON.parse(failed.answer.body).error, /boom/)

  const seen = []
  const logs = createLogsRoute({ readLogs: async ({ lines }) => { seen.push(lines); return { entries: [{ source: "update", at: "2027-01-01T00:00:00.000Z", text: "cycle" }], files: { update: "/tmp/u.log" } } } })
  const getLogs = requestOf("GET", "/dsh-plugin-auto-update/logs?lines=50")
  await logs(getLogs.req, getLogs.res)
  assert.deepEqual(seen, ["50"])
  assert.equal(JSON.parse(getLogs.answer.body).entries[0].text, "cycle")
  const postLogs = requestOf("POST")
  await logs(postLogs.req, postLogs.res)
  assert.equal(postLogs.answer.status, 405)
  assert.equal(postLogs.answer.headers.allow, "GET")

  const restartsEmpty = createRestartsRoute({ readRestarts: async () => { throw new Error("disk") } })
  const broken = requestOf("GET")
  await restartsEmpty(broken.req, broken.res)
  assert.equal(broken.answer.status, 500)
})
