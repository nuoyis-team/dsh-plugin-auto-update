/**
 * dsh-plugin-auto-update — a small, dependency-free crontab reader.
 *
 * The plugin runs inside DSH's own host process and cannot install packages,
 * so this covers the standard five-field syntax people write in crontab:
 *
 *     minute hour day-of-month month weekday
 *
 * Fields accept `*`, single numbers, ranges (`1-5`), lists (`1,15`), steps
 * (`0/6`, `0-30/10`, or a star with a step) and month / weekday names (`JAN`, `MON`). Weekday 0 and
 * 7 both mean Sunday. Times are the host's local wall-clock time.
 *
 * As in Vixie cron, when both day-of-month and weekday are restricted (neither
 * is `*`), a day matches if EITHER matches. If one is `*`, the other decides.
 */

const MONTH_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

const WEEKDAY_NAMES = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
}

const FIELD_NAMES = ["minute", "hour", "day-of-month", "month", "weekday"]

function namedValue(token, names) {
  const lower = token.toLowerCase()
  return Object.prototype.hasOwnProperty.call(names, lower) ? names[lower] : undefined
}

function parseValue(token, spec) {
  if (spec.names !== undefined) {
    const named = namedValue(token, spec.names)
    if (named !== undefined) return named
  }
  if (!/^\d+$/.test(token)) {
    throw new Error(`${spec.name} "${token}" is not a number${spec.names === undefined ? "" : " or a known name"}`)
  }
  const value = Number(token)
  if (value < spec.min || value > spec.max) {
    throw new Error(`${spec.name} ${value} is outside ${spec.min}-${spec.max}`)
  }
  return value
}

/** Expand one field into the full allowed set (7 is folded onto 0 for weekdays). */
function parseField(text, spec) {
  const values = new Set()
  const baseSpec = spec.fold === undefined ? spec : { ...spec, max: spec.fold }
  for (const part of text.split(",")) {
    if (part === "") throw new Error(`${spec.name} has an empty list item`)
    const slash = part.indexOf("/")
    const base = slash === -1 ? part : part.slice(0, slash)
    const stepText = slash === -1 ? "1" : part.slice(slash + 1)
    if (!/^\d+$/.test(stepText) || Number(stepText) < 1) {
      throw new Error(`${spec.name} step "${stepText}" must be a positive number`)
    }
    const step = Number(stepText)
    let start
    let end
    if (base === "*") {
      start = spec.min
      end = spec.max
    } else if (base.includes("-")) {
      const [left, right, ...rest] = base.split("-")
      if (rest.length > 0 || left === "" || right === "") {
        throw new Error(`${spec.name} range "${base}" is malformed`)
      }
      start = parseValue(left, baseSpec)
      end = parseValue(right, baseSpec)
      if (start > end) throw new Error(`${spec.name} range "${base}" runs backwards`)
    } else {
      start = parseValue(base, baseSpec)
      // `5/10` means "from 5 to the field's maximum, every 10".
      end = slash === -1 ? start : spec.max
    }
    for (let value = start; value <= end; value += step) {
      values.add(spec.fold === undefined ? value : value % spec.fold)
    }
  }
  if (values.size === 0) throw new Error(`${spec.name} allows no values`)
  return [...values].sort((left, right) => left - right)
}

/**
 * Parse a five-field crontab expression.
 * @param {string} expression e.g. `0 0/6 * * *` (every six hours on the hour)
 * @returns {{source: string, minutes: number[], hours: number[], days: number[], months: number[], weekdays: number[], domRestricted: boolean, dowRestricted: boolean}}
 */
export function parseCron(expression) {
  const source = String(expression ?? "").trim().replace(/\s+/g, " ")
  if (source === "") throw new Error("crontab is empty; use intervalHours when no crontab is set")
  const fields = source.split(" ")
  if (fields.length !== 5) {
    throw new Error(`crontab needs 5 fields (minute hour day-of-month month weekday), got ${fields.length}`)
  }
  const [minute, hour, day, month, weekday] = fields
  const names = FIELD_NAMES
  const minutes = parseField(minute, { name: names[0], min: 0, max: 59 })
  const hours = parseField(hour, { name: names[1], min: 0, max: 23 })
  const days = parseField(day, { name: names[2], min: 1, max: 31 })
  const months = parseField(month, { name: names[3], min: 1, max: 12, names: MONTH_NAMES })
  const weekdays = parseField(weekday, { name: names[4], min: 0, max: 7, fold: 7, names: WEEKDAY_NAMES })
  return {
    source,
    minutes,
    hours,
    days,
    months,
    weekdays,
    domRestricted: day !== "*",
    dowRestricted: weekday !== "*",
  }
}

/** Whether a local Date falls on a minute an already-parsed crontab matches. */
export function cronMatches(parsed, date) {
  if (!parsed.months.includes(date.getMonth() + 1)) return false
  if (!parsed.hours.includes(date.getHours())) return false
  if (!parsed.minutes.includes(date.getMinutes())) return false
  const dayOfMonth = parsed.days.includes(date.getDate())
  const dayOfWorkweek = parsed.weekdays.includes(date.getDay())
  if (parsed.domRestricted && parsed.dowRestricted) return dayOfMonth || dayOfWorkweek
  return dayOfMonth && dayOfWorkweek
}

/**
 * The first matching local minute strictly after `after`.
 * @param {string|object} expression crontab text or a parsed value
 * @param {Date} [after]
 * @returns {Date|null} null when nothing matches inside the next 8 years
 */
export function nextCronOccurrence(expression, after = new Date()) {
  const parsed = typeof expression === "string" ? parseCron(expression) : expression
  const start = new Date(after.getTime())
  start.setSeconds(0, 0)
  start.setMinutes(start.getMinutes() + 1)
  const horizon = new Date(start.getTime())
  horizon.setFullYear(horizon.getFullYear() + 8)
  const cursor = new Date(start.getTime())
  while (cursor.getTime() <= horizon.getTime()) {
    if (!parsed.months.includes(cursor.getMonth() + 1)) {
      cursor.setDate(1)
      cursor.setMonth(cursor.getMonth() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }
    const dayOfMonth = parsed.days.includes(cursor.getDate())
    const dayOfWorkweek = parsed.weekdays.includes(cursor.getDay())
    const dayAllowed = parsed.domRestricted && parsed.dowRestricted
      ? dayOfMonth || dayOfWorkweek
      : dayOfMonth && dayOfWorkweek
    if (!dayAllowed) {
      cursor.setDate(cursor.getDate() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }
    if (!parsed.hours.includes(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
      continue
    }
    const minute = parsed.minutes.find((candidate) => candidate >= cursor.getMinutes())
    if (minute === undefined) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
      continue
    }
    cursor.setMinutes(minute, 0, 0)
    return new Date(cursor.getTime())
  }
  return null
}
