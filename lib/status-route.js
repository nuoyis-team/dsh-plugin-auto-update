/**
 * dsh-plugin-auto-update — the route the quick panels read update status from.
 *
 * The sidebar panel and the settings section cannot read the profile or ask
 * the registry themselves; the host half answers `GET` with the cached list of
 * available updates. `?force=1` skips the host's short cache, which is what
 * the panels' own "recheck" button sends.
 *
 * Kept apart from the Cordis wiring so it can be tested without a desktop: all
 * it knows is a request, a response and the updater's `checkUpdates` call.
 */

/**
 * Build the handler for one route registration.
 *
 * @param {object} options
 * @param {(options: {force: boolean}) => Promise<object>} options.readStatus
 * @param {() => object | null} [options.restartState] pending auto-restart info, when any
 * @returns {(req: object, res: object) => Promise<void>}
 */
export function createStatusRoute(options = {}) {
  const readStatus = options.readStatus
  const restartState = typeof options.restartState === "function" ? options.restartState : undefined

  return async (req, res) => {
    res.setHeader("content-type", "application/json; charset=utf-8")
    res.setHeader("cache-control", "no-store")
    const answer = (status, body) => {
      res.statusCode = status
      res.end(JSON.stringify(body))
    }
    try {
      const method = String(req?.method ?? "GET").toUpperCase()
      if (method !== "GET") {
        res.setHeader("allow", "GET")
        answer(405, { ok: false, error: "method not allowed" })
        return
      }
      let force = false
      try {
        const url = new URL(String(req?.url ?? "/"), "http://localhost")
        force = url.searchParams.get("force") === "1"
      } catch {
        force = false
      }
      const status = await readStatus({ force })
      answer(200, {
        ok: true,
        checkedAt: typeof status?.checkedAt === "string" ? status.checkedAt : "",
        updates: Array.isArray(status?.updates) ? status.updates : [],
        errors: Array.isArray(status?.errors) ? status.errors : [],
        candidates: Number.isFinite(status?.candidates) ? status.candidates : 0,
        current: Number.isFinite(status?.current) ? status.current : 0,
        busy: status?.busy === true,
        enabled: status?.enabled === true,
        dryRun: status?.dryRun === true,
        ...typeof status?.skipped === "string" ? { skipped: status.skipped } : {},
        ...restartState === undefined ? {} : { restart: restartState() ?? null },
      })
    } catch (error) {
      answer(500, { ok: false, error: String(error?.message ?? error) })
    }
  }
}
