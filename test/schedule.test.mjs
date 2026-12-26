/**
 * Tests for the crontab reader and the schedule planner.
 *
 * Dates are built with local-time constructors so the assertions do not
 * depend on the machine's time zone.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { cronMatches, nextCronOccurrence, parseCron } from "../lib/cron.js"
import { POLL_MS, planDelay } from "../lib/schedule.js"

const local = (year, month, day, hour, minute, second = 0) => new Date(year, month - 1, day, hour, minute, second)

test("a five-field crontab expands names, lists, ranges and steps", () => {
  const parsed = parseCron("*/15 1-3,8 1,15 JAN-MAR MON-FRI")
  assert.deepEqual(parsed.minutes, [0, 15, 30, 45])
  assert.deepEqual(parsed.hours, [1, 2,3, 8])
  assert.deepEqual(parsed.days, [1, 15])
  assert.deepEqual(parsed.months, [1, 2, 3])
  assert.deepEqual(parsed.weekdays, [1, 2, 3, 4, 5])
  assert.equal(parsed.domRestricted, true)
  assert.equal(parsed.dowRestricted, true)

  const sundays = parseCron("0 0 * * 7")
  assert.deepEqual(sundays.weekdays, [0])
})

test("cron field values are validated", () => {
  for (const bad of ["", "0 4 * *", "0 4 * * * *", "60 4 * * *", "0 24 * * *", "0 4 0 * *", "0 4 * 13 *", "0 4 * * 8", "0 4 * * MONDAY", "*/0 * * * *", "5-1 * * * *", "1,,2 * * * *"]) {
    assert.throws(() => parseCron(bad), Error, `expected rejection for "${bad}"`)
  }
})

test("the next occurrence is the next matching local minute strictly after now", () => {
  // 2026-12-26 is a Saturday.
  const next = nextCronOccurrence("*/15 * * * *", local(2026, 12, 26, 12, 52, 30))
  assert.deepEqual(next, local(2026, 12, 26, 13, 0))
  assert.deepEqual(nextCronOccurrence("0 12 * * *", local(2026, 12, 26, 12, 0, 0)), local(2026, 12, 27, 12, 0))
  // 2027-01-01 is a Friday: weekdays skip the weekend.
  assert.deepEqual(nextCronOccurrence("30 9 * * 1-5", local(2026, 12, 31, 10, 0)), local(2027, 1, 1, 9, 30))
  assert.deepEqual(nextCronOccurrence("0 4 * * *", local(2026, 12, 26, 5, 0)), local(2026, 12, 27, 4, 0))
  assert.deepEqual(nextCronOccurrence("0 0 1 1 *", local(2026, 12, 26, 12, 0)), local(2027, 1, 1, 0, 0))
})

test("a day restriction matches either the day of month or the weekday, as Vixie cron does", () => {
  // 2026-12-26 is Saturday. "day 1 or Monday": 2026-12-28 is a Monday.
  const either = nextCronOccurrence("0 8 1 * 1", local(2026, 12, 26, 12, 0))
  assert.deepEqual(either, local(2026, 12, 28, 8, 0))
  // 2027-02-01 is a Monday: the day-of-month matches even though the weekday also does.
  const firstMonday = nextCronOccurrence("0 8 1 * 1", local(2027, 1, 31, 12, 0))
  assert.deepEqual(firstMonday, local(2027, 2, 1, 8, 0))
  // With the weekday wildcard, only the day of month decides.
  assert.deepEqual(nextCronOccurrence("0 8 1 * *", local(2026, 12, 26, 12, 0)), local(2027, 1, 1, 8, 0))
  // A 31 February can never match and the search ends instead of looping forever.
  assert.equal(nextCronOccurrence("0 0 31 2 *", local(2026, 12, 26)), null)
  assert.equal(cronMatches(parseCron("0 0 31 2 *"), local(2026, 12, 26)), false)
})

test("an enabled schedule uses the crontab while it is set, in local time", () => {
  const now = local(2026, 12, 26, 12, 52, 30).getTime()
  const daily = planDelay({ enabled: true, cron: "0 4 * * *", intervalHours: 6 }, now)
  assert.equal(daily.mode, "cron")
  assert.equal(daily.nextAt, local(2026, 12, 27, 4, 0).toISOString())
  assert.equal(daily.delayMs, local(2026, 12, 27, 4, 0).getTime() - now)

  const everySix = planDelay({ enabled: true, cron: "0 */6 * * *" }, now)
  assert.equal(everySix.nextAt, local(2026, 12, 26, 18, 0).toISOString())
})

test("a blank or invalid crontab falls back to the interval, and an invalid one reports itself", () => {
  const now = local(2026, 12, 26, 12, 52, 30).getTime()
  const interval = planDelay({ enabled: true, cron: "   ", intervalHours: 6, initialDelayMinutes: 1 }, now, { first: true })
  assert.equal(interval.mode, "interval")
  assert.equal(interval.delayMs, 60_000)

  const later = planDelay({ enabled: true, cron: "", intervalHours: 6, initialDelayMinutes: 1 }, now, { first: false, lastCycleFinishedAt: now })
  assert.equal(later.mode, "interval")
  assert.equal(later.delayMs, 6 * 3_600_000)
  // After a long manual or scheduled run the next one waits the interval from its end.
  const finishedLate = planDelay({ enabled: true, intervalHours: 6 }, now, { first: false, lastCycleFinishedAt: now - 7 * 3_600_000 })
  assert.equal(finishedLate.delayMs, 0)

  const broken = planDelay({ enabled: true, cron: "61 4 * * *", intervalHours: 6 }, now, { first: true })
  assert.equal(broken.mode, "invalid")
  assert.equal(broken.delayMs, POLL_MS)
  assert.match(broken.error, /minute 61/)
  assert.equal(broken.cron, "61 4 * * *")
})

test("a switched-off schedule never fires, whatever its cron says", () => {
  const plan = planDelay({ enabled: false, cron: "0 4 * * *" }, local(2026, 12, 26, 12, 0).getTime())
  assert.equal(plan.mode, "disabled")
  assert.equal(plan.delayMs, POLL_MS)
})
