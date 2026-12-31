/**
 * dsh-plugin-auto-update — crash-safe update journal.
 *
 * An update is not one atomic step: the manager first deselects the bundle
 * and runs `pnpm remove`, then `pnpm add` installs the replacement and selects
 * it again. If the process dies between those steps (power loss, host crash,
 * the user closing the window while the update is running), what is on disk
 * can be:
 *
 *   - the old version still selected,
 *   - the package removed but still listed in `dsh.profile.bundles`,
 *   - the old version deselected and still installed (off in the UI),
 *   - the new version installed but not selected,
 *   - the old version reinstalled but deselected after a failed rollback.
 *
 * The manager's own catch path restores `package.json` and `pnpm-lock.yaml` on
 * an ordinary failure, but a terminated process never runs it. This module
 * makes the updater's intent durable BEFORE the first destructive call, and
 * lets the next start (or the next cycle) repair or finish the interrupted
 * update from what is actually on disk.
 *
 * The journal is a small JSON document beside the profile's other state. It is
 * written atomically (temp file + rename) and only ever holds one transaction
 * at a time because the updater runs one update at a time.
 */

import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { homedir } from "node:os"

/** Where the journal lives inside the profile directory. */
export const JOURNAL_FILENAME = "auto-update-journal.json"

/** Return the journal path for a profile directory (default ~/.dsh/profiles/desktop). */
export function journalPathFor(profileDir) {
  return join(profileDir ?? defaultProfileDir(), JOURNAL_FILENAME)
}

function defaultProfileDir() {
  return join(homedir(), ".dsh", "profiles", process.env.DSH_PROFILE || "desktop")
}

/** Read the journal; a missing/corrupt file reads as `null` (nothing to recover). */
export async function readJournal(path) {
  try {
    const text = await readFile(path, "utf8")
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== "object") return null
    if (parsed.version !== 1 || typeof parsed.phase !== "string") return null
    if (typeof parsed.name !== "string" || parsed.name === "") return null
    if (typeof parsed.from !== "string" || typeof parsed.to !== "string") return null
    if (!Array.isArray(parsed.priorBundles)) return null
    return parsed
  } catch {
    return null
  }
}

/** Atomically write the journal, creating the profile dir if needed. */
export async function writeJournal(path, record) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`
  await writeFile(temporary, `${JSON.stringify({ version: 1, ...record }, null, 2)}\n`, "utf8")
  try {
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

/** Remove the journal (the transaction committed or was abandoned). */
export async function clearJournal(path) {
  try {
    await unlink(path)
  } catch (error) {
    if (error?.code !== "ENOENT") throw error
  }
}

/** Which prior bundles may the journal restore? The bundles selected BEFORE the update. */
export function priorBundlesOf(bundle, manifestBundles) {
  const selected = Array.isArray(manifestBundles) ? manifestBundles.filter((n) => typeof n === "string") : []
  if (bundle?.enabled === false) {
    // A bundle that was already deselected before the update is not put back.
    return selected.filter((name) => name !== bundle.name)
  }
  if (selected.includes(bundle.name)) return selected
  return [...selected, bundle.name]
}

/** Read a package.json manifest from a profile directory; null when unreadable. */
export async function readProfileManifest(profileDir) {
  try {
    return JSON.parse(await readFile(join(profileDir, "package.json"), "utf8"))
  } catch {
    return null
  }
}

/** A package's manifest version on disk, or undefined when missing/unreadable. */
export async function diskVersion(profileDir, name) {
  try {
    const manifest = JSON.parse(await readFile(join(profileDir, "node_modules", name, "package.json"), "utf8"))
    return typeof manifest?.version === "string" && manifest.version !== "" ? manifest.version : undefined
  } catch {
    return undefined
  }
}

/** Build the journal record for one update attempt. */
export function newUpdateRecord(bundle, latest, manifest) {
  const selected = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  return {
    version: 1,
    kind: "update",
    name: bundle.name,
    from: String(bundle.version),
    to: String(latest),
    previousSpec: manifest?.dependencies?.[bundle.name],
    priorBundles: priorBundlesOf(bundle, selected),
    rows: Array.isArray(bundle.rows) ? bundle.rows : [],
    forcedStop: false,
    phase: "starting",
    startedAt: new Date().toISOString(),
    pid: process.pid,
  }
}

/** Mark a journal record as reaching a new phase before the next risky call. */
export function withPhase(record, phase) {
  return { ...record, phase, updatedAt: new Date().toISOString() }
}

/**
 * Decide what to do about an interrupted update, from the ACTUAL state on disk
 * and the manager's live view of the bundle.
 *
 * Pure function: no IO. Given the journal record, the profile manifest (or
 * null), the on-disk package version (or undefined), and the manager's bundle
 * info (or undefined), return the next action.
 *
 * Actions:
 *   - `{ action: "none" }`: the transaction already completed or was
 *     superseded by another program; just clear the journal.
 *   - `{ action: "finish" }`: the target version is on disk; make sure it is
 *     selected and enabled.
 *   - `{ action: "restore" }`: the old version is on disk (or only the
 *     selection was lost while the package is unchanged); restore selection,
 *     and if the package is missing reinstall the old version first.
 *   - `{ action: "repair-selection" }`: nothing changed on disk; put the
 *     previous selection back.
 *   - `{ action: "needs-manager" }`: state cannot be determined without the
 *     plugin manager (not available at this moment).
 */
export function recoveryPlan(record, { manifest, disk, bundle }) {
  if (record === null || typeof record !== "object") return { action: "none" }
  const name = record.name
  const selected = Array.isArray(manifest?.dsh?.profile?.bundles)
    ? manifest.dsh.profile.bundles
    : []
  const declared = typeof manifest?.dependencies?.[name] === "string"
  const isSelected = selected.includes(name)
  const installed = bundle?.installed === true || disk !== undefined
  const managerVersion = typeof bundle?.version === "string" ? bundle.version : undefined
  const actual = disk ?? managerVersion
  const forced = record.forcedStop === true

  // The target really is installed: finish the update if the selection was lost.
  if (actual !== undefined && sameVersion(actual, record.to)) {
    if (!isSelected || bundle?.enabled === false || forced || !declared) {
      return { action: "finish", version: actual, ...!declared ? { install: true } : {} }
    }
    return { action: "none", version: actual }
  }

  // The old version is still installed: restore selection if it was deselected.
  if (actual !== undefined && sameVersion(actual, record.from)) {
    if (!isSelected || bundle?.enabled === false || forced || !declared) {
      return { action: "repair-selection", version: actual, ...!declared ? { install: true } : {} }
    }
    return { action: "none", version: actual }
  }

  // Package is missing from disk now. Reinstall the old version, then restore selection.
  if (!installed || actual === undefined) {
    return { action: "restore", version: record.from, install: true }
  }

  // Some other version is installed (e.g. a third party acted meanwhile): do
  // not overwrite it, only restore the old selection.
  if (!isSelected) return { action: "repair-selection", version: actual }
  return { action: "none", version: actual }
}

function sameVersion(left, right) {
  return typeof left === "string" && typeof right === "string"
    && left.trim().replace(/^v/i, "") === right.trim().replace(/^v/i, "")
}

/** Whether a recoveryPlan action requires touching the manager or disk. */
export function needsRecovery(plan) {
  return plan?.action === "finish" || plan?.action === "restore" || plan?.action === "repair-selection"
}

/**
 * Apply a recovery plan. All IO and manager calls are injected so this is
 * testable without the app. Returns `{ ok, action, error?, version? }`.
 */
export async function executeRecovery(plan, io) {
  if (!needsRecovery(plan)) return { ok: true, action: plan?.action ?? "none" }
  const { manager, record } = io
  if (manager === undefined || manager === null) {
    return { ok: false, action: plan.action, error: "pluginManager is unavailable" }
  }
  try {
    const installForRecovery = async (version) => {
      const attempt = async () => {
        try {
          return outcomeOf(await manager.installBundle(`${record.name}@${version}`, { enabled: true }), "applied")
        } catch (error) {
          return { application: "failed", reason: String(error?.code ?? error?.message ?? error) }
        }
      }
      let outcome = await attempt()
      // A manifest that still declares the dependency (but whose node_modules
      // files were lost) makes installBundle answer already-installed; remove
      // the stale declaration once and retry the reinstall.
      if (outcome.application === "failed" && outcome.reason === "already-installed" && typeof manager.removeBundle === "function") {
        await manager.removeBundle(record.name)
        outcome = await attempt()
      }
      return outcome
    }
    if (plan.action === "finish" || plan.action === "repair-selection") {
      if (plan.install === true) {
        // The package files survived but the manifest no longer declares the
        // dependency; reinstall the same version so the manager records it.
        const outcome = await installForRecovery(plan.version)
        if (outcome.application === "failed" || outcome.application === "cancelled") {
          return { ok: false, action: plan.action, error: `reinstall failed: ${outcome.reason}` }
        }
      }
      // Target/old version is on disk; make sure it is selected again.
      const selection = await restoreBundleSelected(io, record)
      if (!selection.ok) return { ok: false, action: plan.action, error: selection.error }
      if (record.forcedStop === true && typeof io.reenableRows === "function") {
        const rows = await io.reenableRows(record)
        if (!rows?.ok) return { ok: false, action: plan.action, error: rows?.error ?? "could not re-enable rows" }
      }
      return { ok: true, action: plan.action, version: plan.version }
    }
    if (plan.action === "restore") {
      // Reinstall the old version through the manager, then put selection back.
      if (plan.install === true) {
        const outcome = await installForRecovery(record.from)
        if (outcome.application === "failed" || outcome.application === "cancelled") {
          return { ok: false, action: "restore", error: `reinstall failed: ${outcome.reason}` }
        }
      }
      const selection = await restoreBundleSelected(io, record)
      if (!selection.ok) return { ok: false, action: "restore", error: selection.error }
      if (record.forcedStop === true && typeof io.reenableRows === "function") {
        const rows = await io.reenableRows(record)
        if (!rows?.ok) return { ok: false, action: "restore", error: rows?.error ?? "could not re-enable rows" }
      }
      return { ok: true, action: "restore", version: record.from }
    }
    return { ok: true, action: "none" }
  } catch (error) {
    return { ok: false, action: plan.action, error: String(error?.message ?? error) }
  }
}

/** Ensure the bundle is selected again (using setBundleEnabled or manifest edit via injected fn). */
async function restoreBundleSelected(io, record) {
  const { manager, manifest, name } = { ...io, ...record }
  if (typeof manager?.setBundleEnabled === "function") {
    try {
      const result = await manager.setBundleEnabled(record.name, true)
      const outcome = outcomeOf(result, "applied")
      if (outcome.application === "failed" || outcome.application === "cancelled") {
        return { ok: false, error: outcome.reason ?? outcome.application }
      }
      return { ok: true }
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }
  if (typeof io.ensureSelected === "function") {
    try {
      await io.ensureSelected(record)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }
  return { ok: false, error: "setBundleEnabled is unavailable in this plugin manager" }
}

function outcomeOf(result, fallback) {
  if (result === null || typeof result !== "object") return { application: fallback }
  if (result.application === "failed") {
    const reason = result.error?.code ?? result.error?.message ?? "unknown"
    return { application: "failed", reason: String(reason) }
  }
  return { application: typeof result.application === "string" ? result.application : fallback }
}
