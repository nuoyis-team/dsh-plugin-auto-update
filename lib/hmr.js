/**
 * dsh-plugin-auto-update — start update work outside an HMR transaction.
 *
 * DSH's plugin manager wraps every mutation in `hmr.runExclusive`, and the HMR
 * service rejects a second `runExclusive` started while its AsyncLocalStorage
 * still marks the caller as inside a transaction ("HMR transactions cannot be
 * nested"). Configuration reloads and `plugin-manager/changed` are emitted
 * from inside such a transaction, so calling the manager from those listeners
 * (or from a timer created inside one) fails with that error.
 *
 * `hmr.executing.exit(task)` runs the task — including the async continuations
 * and timers it creates — with the HMR store cleared. That is the same tool
 * the HMR service itself uses to escape its transaction for `watchConfig`.
 * Older or different hosts without that internal field still work as before.
 */

/**
 * @template T
 * @param {object|undefined} hmr the `hmr` service, when present
 * @param {() => T} task work to start outside an active HMR transaction
 * @returns {T}
 */
export function runOutsideHmr(hmr, task) {
  let storage
  try {
    storage = hmr?.executing
  } catch {
    storage = undefined
  }
  if (storage !== undefined && storage !== null && typeof storage.exit === "function") {
    return storage.exit(task)
  }
  return task()
}
