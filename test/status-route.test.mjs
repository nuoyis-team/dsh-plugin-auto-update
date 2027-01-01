/**
 * Tests for the quick update-status route.
 *
 * The sidebar panel and the settings section ask this route whether any
 * candidate has a newer version. It must pass the `force` flag through, keep
 * a well-shaped answer even when the updater answers nothing, refuse unknown
 * methods, and report failures instead of throwing into the server.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { createStatusRoute } from "../lib/status-route.js"

/** A request/response pair that records what the handler answered. */
function harness(options = {}) {
  const calls = []
  const handler = createStatusRoute({
    readStatus: options.readStatus ?? (async (input) => {
      calls.push(input)
      return {
        checkedAt: "2026-12-31T10:00:00.000Z",
        updates: [{ name: "plug", installed: "1.0.0", latest: "1.2.0" }],
        errors: [],
        candidates: 1,
        current: 0,
        busy: false,
        enabled: true,
        dryRun: false,
      }
    }),
  })
  const request = (method, url) => {
    const answer = { status: undefined, body: "", headers: {} }
    const res = {
      setHeader: (name, value) => {
        answer.headers[name] = value
      },
      set statusCode(value) {
        answer.status = value
      },
      get statusCode() {
        return answer.status
      },
      end: (body) => {
        answer.body = body
      },
    }
    return { request: { method, url }, res, answer }
  }
  return { handler, request, calls }
}

test("a read answers the available updates and their metadata", async () => {
  const { handler, request, calls } = harness()
  const { request: req, res, answer } = request("GET")
  await handler(req, res)
  assert.equal(answer.status, 200)
  assert.equal(answer.headers["content-type"], "application/json; charset=utf-8")
  assert.equal(answer.headers["cache-control"], "no-store")
  assert.deepEqual(calls, [{ force: false }])
  assert.deepEqual(JSON.parse(answer.body), {
    ok: true,
    checkedAt: "2026-12-31T10:00:00.000Z",
    updates: [{ name: "plug", installed: "1.0.0", latest: "1.2.0" }],
    errors: [],
    candidates: 1,
    current: 0,
    busy: false,
    enabled: true,
    dryRun: false,
  })
})

test("force=1 is passed through to the updater", async () => {
  const { handler, request, calls } = harness()
  const { request: req, res, answer } = request("GET", "/dsh-plugin-auto-update/status?force=1")
  await handler(req, res)
  assert.equal(answer.status, 200)
  assert.deepEqual(calls, [{ force: true }])
})

test("an unknown method is refused and names the allowed one", async () => {
  const { handler, request } = harness()
  const { request: req, res, answer } = request("POST")
  await handler(req, res)
  assert.equal(answer.status, 405)
  assert.equal(answer.headers.allow, "GET")
  assert.deepEqual(JSON.parse(answer.body), { ok: false, error: "method not allowed" })
})

test("a failing read is reported, not thrown", async () => {
  const { handler, request } = harness({
    readStatus: async () => {
      throw new Error("pluginManager is unavailable")
    },
  })
  const { request: req, res, answer } = request("GET")
  await handler(req, res)
  assert.equal(answer.status, 500)
  assert.deepEqual(JSON.parse(answer.body), { ok: false, error: "pluginManager is unavailable" })
})

test("an updater that answers nothing still produces a valid document", async () => {
  const { handler, request } = harness({ readStatus: async () => undefined })
  const { request: req, res, answer } = request("GET")
  await handler(req, res)
  assert.equal(answer.status, 200)
  assert.deepEqual(JSON.parse(answer.body), {
    ok: true,
    checkedAt: "",
    updates: [],
    errors: [],
    candidates: 0,
    current: 0,
    busy: false,
    enabled: false,
    dryRun: false,
  })
})

test("a skipped reason such as no-plugin-manager is preserved", async () => {
  const { handler, request } = harness({
    readStatus: async () => ({ checkedAt: "2026-12-31T10:00:00.000Z", updates: [], errors: [], skipped: "no-plugin-manager", enabled: true }),
  })
  const { request: req, res, answer } = request("GET")
  await handler(req, res)
  assert.equal(answer.status, 200)
  assert.equal(JSON.parse(answer.body).skipped, "no-plugin-manager")
})

test("pending restart state is included when the host provides it", async () => {
  const pending = { mode: "auto", plugins: ["plug"], waiting: true }
  let current = pending
  const handler = createStatusRoute({
    readStatus: async () => ({ checkedAt: "2026-12-31T10:00:00.000Z", updates: [], errors: [] }),
    restartState: () => current,
  })
  const answer = () => {
    const out = { status: undefined, body: "", headers: {} }
    return {
      out,
      req: { method: "GET", url: "/dsh-plugin-auto-update/status" },
      res: {
        setHeader: (name, value) => { out.headers[name] = value },
        set statusCode(value) { out.status = value },
        get statusCode() { return out.status },
        end: (body) => { out.body = body },
      },
    }
  }
  const first = answer()
  await handler(first.req, first.res)
  assert.deepEqual(JSON.parse(first.out.body).restart, pending)
  current = null
  const second = answer()
  await handler(second.req, second.res)
  assert.equal(JSON.parse(second.out.body).restart, null)
})
