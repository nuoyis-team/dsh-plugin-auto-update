/**
 * dsh-plugin-auto-update — routes for the restart history, developer restart
 * test, and live execution logs. Kept transport-only and testable without a
 * desktop, like the history/status routes.
 */

function startJson(res) {
  res.setHeader("content-type", "application/json; charset=utf-8")
  res.setHeader("cache-control", "no-store")
  return (status, body) => {
    res.statusCode = status
    res.end(JSON.stringify(body))
  }
}

function methodOf(req) {
  return String(req?.method ?? "GET").toUpperCase()
}

/** GET /dsh-plugin-auto-update/restarts */
export function createRestartsRoute(options = {}) {
  const readRestarts = options.readRestarts
  return async (req, res) => {
    const answer = startJson(res)
    try {
      if (methodOf(req) !== "GET") {
        res.setHeader("allow", "GET")
        answer(405, { ok: false, error: "method not allowed" })
        return
      }
      const value = await readRestarts()
      answer(200, {
        ok: true,
        records: Array.isArray(value?.records) ? value.records : [],
        historyPath: typeof value?.historyPath === "string" ? value.historyPath : "",
        limit: value?.limit,
      })
    } catch (error) {
      answer(500, { ok: false, error: String(error?.message ?? error) })
    }
  }
}

/** POST /dsh-plugin-auto-update/restart-test */
export function createRestartTestRoute(options = {}) {
  const restartTest = options.restartTest
  return async (req, res) => {
    const answer = startJson(res)
    try {
      if (methodOf(req) !== "POST") {
        res.setHeader("allow", "POST")
        answer(405, { ok: false, error: "method not allowed" })
        return
      }
      const result = await restartTest()
      answer(200, { ok: true, result: result ?? { ok: true } })
    } catch (error) {
      answer(500, { ok: false, error: String(error?.message ?? error) })
    }
  }
}

/** GET /dsh-plugin-auto-update/logs?lines=120 */
export function createLogsRoute(options = {}) {
  const readLogs = options.readLogs
  return async (req, res) => {
    const answer = startJson(res)
    try {
      if (methodOf(req) !== "GET") {
        res.setHeader("allow", "GET")
        answer(405, { ok: false, error: "method not allowed" })
        return
      }
      let lines
      try {
        lines = new URL(String(req?.url ?? "/"), "http://localhost").searchParams.get("lines") ?? undefined
      } catch {
        lines = undefined
      }
      const value = await readLogs({ lines })
      answer(200, {
        ok: true,
        entries: Array.isArray(value?.entries) ? value.entries : [],
        files: value?.files !== null && typeof value?.files === "object" ? value.files : {},
      })
    } catch (error) {
      answer(500, { ok: false, error: String(error?.message ?? error) })
    }
  }
}
