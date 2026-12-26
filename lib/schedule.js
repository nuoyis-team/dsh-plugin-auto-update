/**
 * dsh-plugin-auto-update — when the next scheduled look is due.
 *
 * Kept apart from the Cordis wiring so the timing rules can be tested without
 * a desktop: given the settings and the clock, either a crontab expression
 * decides the next instant, or the fixed interval does.
 */

import { nextCronOccurrence } from "./cron.js"

/** How often a disabled or misconfigured schedule checks whether settings changed. */
export const POLL_MS = 60_000

/**
 * Decide how long until the next scheduled check.
 *
 * @param {object} settings resolved plugin settings
 * @param {number} now epoch milliseconds
 * @param {{first?: boolean, lastCycleFinishedAt?: number}} [state]
 * @returns {{mode: "disabled"|"interval"|"cron"|"invalid", delayMs: number, cron?: string, nextAt?: string, error?: string}}
 */
export function planDelay(settings, now, state = {}) {
  if (settings?.enabled !== true) return { mode: "disabled", delayMs: POLL_MS }
  const cronText = String(settings?.cron ?? "").trim().replace(/\s+/g, " ")
  if (cronText !== "") {
    try {
      const next = nextCronOccurrence(cronText, new Date(now))
      if (next === null) {
        return { mode: "invalid", delayMs: POLL_MS, cron: cronText, error: "crontab has no occurrence in the next 8 years" }
      }
      return { mode: "cron", delayMs: Math.max(0, next.getTime() - now), nextAt: next.toISOString(), cron: cronText }
    } catch (error) {
      return { mode: "invalid", delayMs: POLL_MS, cron: cronText, error: String(error?.message ?? error) }
    }
  }
  const intervalHours = Number.isFinite(Number(settings?.intervalHours)) ? Number(settings.intervalHours) : 6
  const initialMinutes = Number.isFinite(Number(settings?.initialDelayMinutes)) ? Number(settings.initialDelayMinutes) : 1
  const intervalMs = Math.max(0.05, intervalHours) * 3_600_000
  const initialMs = Math.max(0, initialMinutes) * 60_000
  const last = Number(state.lastCycleFinishedAt ?? 0)
  // A short wait after startup (or after the switch goes on), then one look
  // every interval after the previous look finished — not a fixed grid that
  // could run twice in quick succession around a delay.
  if (state.first === true || !(last > 0)) {
    return { mode: "interval", delayMs: initialMs, nextAt: new Date(now + initialMs).toISOString() }
  }
  const delayMs = Math.max(0, last + intervalMs - now)
  return { mode: "interval", delayMs, nextAt: new Date(now + delayMs).toISOString() }
}
