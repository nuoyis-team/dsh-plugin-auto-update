/**
 * Tests for starting update work outside an HMR transaction.
 *
 * DSH's HMR service marks the current async context with AsyncLocalStorage
 * while a transaction runs and rejects `runExclusive` when the mark is still
 * present ("HMR transactions cannot be nested"). A listener called from that
 * transaction — and any timer or promise it creates inside it — inherits the
 * mark unless it is exited first. These tests reproduce that shape with a
 * real AsyncLocalStorage.
 */

import assert from "node:assert/strict"
import { AsyncLocalStorage } from "node:async_hooks"
import test from "node:test"

import { runOutsideHmr } from "../lib/hmr.js"

/** The relevant part of DSH's HmrService: a transaction mark and a queue. */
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

/** A manager whose every call is wrapped the way DSH's plugin manager wraps its own. */
function guardedManager(hmr) {
  const calls = []
  const guarded = (name) => (...args) => hmr.runExclusive(async () => {
    calls.push([name, ...args])
    return { application: "applied" }
  })
  return {
    calls,
    listBundles: guarded("listBundles"),
    removeBundle: guarded("removeBundle"),
    installBundle: guarded("installBundle"),
  }
}

/** Resolve after a few turns of the event loop, so async continuations have run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 15))

test("a listener called inside an HMR transaction cannot call the manager directly", async () => {
  const hmr = fakeHmr()
  const manager = guardedManager(hmr)
  await hmr.runExclusive(async () => {
    await assert.rejects(manager.removeBundle("plug"), /cannot be nested/)
  })
  // A timer created inside the transaction inherits the mark too.
  let fromTimer
  await hmr.runExclusive(async () => {
    fromTimer = new Promise((resolve) => {
      setTimeout(() => resolve(manager.removeBundle("plug")), 1)
    })
  })
  await assert.rejects(fromTimer, /cannot be nested/)
  assert.deepEqual(manager.calls, [])
})

test("runOutsideHmr lets a transaction listener start manager work, including after awaits", async () => {
  const hmr = fakeHmr()
  const manager = guardedManager(hmr)
  let result
  await hmr.runExclusive(async () => {
    // A listener must return before the transaction can finish; its escaped
    // work is queued behind the running transaction, so the listener does not
    // await it inside the transaction.
    result = runOutsideHmr(hmr, async () => {
      await Promise.resolve()
      return manager.removeBundle("plug")
    })
  })
  assert.deepEqual(await result, { application: "applied" })
  assert.deepEqual(manager.calls, [["removeBundle", "plug"]])
  // The transaction's own mark stays set for the rest of its operation.
  assert.equal(hmr.executing.getStore(), undefined)
  await hmr.runExclusive(async () => {
    assert.equal(hmr.executing.getStore(), true)
  })
})

test("runOutsideHmr still returns synchronous results and throws synchronously", () => {
  const hmr = fakeHmr()
  assert.equal(runOutsideHmr(hmr, () => 42), 42)
  assert.throws(() => runOutsideHmr(hmr, () => { throw new Error("boom") }), /boom/)
  assert.equal(runOutsideHmr(undefined, () => 7), 7)
  assert.equal(runOutsideHmr({}, () => 8), 8)
  assert.equal(runOutsideHmr({ executing: null }, () => 9), 9)
  assert.equal(runOutsideHmr({ get executing() { throw new Error("no access") } }, () => 10), 10)
})

test("work escaped from one transaction waits for the queue and can itself run an exclusive operation", async () => {
  const hmr = fakeHmr()
  const order = []
  let escaped
  await hmr.runExclusive(async () => {
    order.push("listener-started")
    escaped = runOutsideHmr(hmr, async () => {
      order.push("escaped-start")
      const value = await hmr.runExclusive(async () => {
        order.push("escaped-exclusive")
        return "done"
      })
      return value
    })
  })
  await settle()
  assert.equal(await escaped, "done")
  assert.deepEqual(order, ["listener-started", "escaped-start", "escaped-exclusive"])
})

test("two escaped listeners are serialized by the HMR queue", async () => {
  const hmr = fakeHmr()
  const manager = guardedManager(hmr)
  const pending = []
  await hmr.runExclusive(async () => {
    pending.push(runOutsideHmr(hmr, () => manager.removeBundle("a")))
    pending.push(runOutsideHmr(hmr, () => manager.removeBundle("b")))
  })
  await Promise.all(pending)
  assert.deepEqual(manager.calls, [["removeBundle", "a"], ["removeBundle", "b"]])
})
