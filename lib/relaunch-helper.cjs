/**
 * dsh-plugin-auto-update — detached relaunch helper.
 *
 * Runs as a plain Node script (even when spawned through Electron's executable
 * in ELECTRON_RUN_AS_NODE mode), outlives the Host it was started from, stops
 * the old Desktop app / Host, waits for the old processes to exit, and then
 * launches a fresh instance with ELECTRON_RUN_AS_NODE removed.
 *
 * Configuration is a JSON file passed as argv[2]; see lib/restart.js.
 */
"use strict"

const { spawn, spawnSync } = require("node:child_process")
const { appendFileSync, mkdirSync, readFileSync, rmSync } = require("node:fs")
const { dirname } = require("node:path")

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))

/** Whether a process id exists. EPERM means it exists but belongs to someone else. */
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === "EPERM"
  }
}

/** Terminate one pid. /T is deliberately omitted: the helper itself is a child of hostPid. */
function terminate(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(pid), "/F"], { stdio: "ignore", windowsHide: true })
    } else {
      process.kill(pid, "SIGTERM")
    }
    return true
  } catch {
    return false
  }
}

async function waitForExit(pids, timeoutMs) {
  const until = Date.now() + Math.max(0, timeoutMs)
  while (Date.now() < until) {
    if (pids.every((pid) => !isAlive(pid))) return true
    await sleep(150)
  }
  return pids.every((pid) => !isAlive(pid))
}

async function main() {
  const configPath = process.argv[2]
  if (!configPath) {
    process.exitCode = 2
    return
  }
  const config = JSON.parse(readFileSync(configPath, "utf8"))
  try {
    rmSync(configPath, { force: true })
  } catch {
    /* leaving the hand-off file behind changes nothing */
  }
  const logPath = typeof config.logPath === "string" ? config.logPath : ""
  const log = (line) => {
    if (logPath === "") return
    try {
      mkdirSync(dirname(logPath), { recursive: true })
      appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`, "utf8")
    } catch {
      /* the helper must keep going even when it cannot log */
    }
  }
  log(`helper started mode=${String(config.mode)} pid=${process.pid} host=${String(config.hostPid)}${config.mainPid === undefined ? "" : ` main=${String(config.mainPid)}`}`)
  try {
    await sleep(Number(config.delayMs ?? 500))
    const waitPids = []
    if (config.mode === "desktop") {
      log(`stopping desktop main pid=${String(config.mainPid)}`)
      terminate(config.mainPid)
      // Electron main dying closes the IPC pipe; the Host child stops itself on
      // disconnect. If it is still alive after the grace period, terminate it.
      waitPids.push(config.mainPid, config.hostPid)
    } else {
      log(`stopping host pid=${String(config.hostPid)}`)
      terminate(config.hostPid)
      waitPids.push(config.hostPid)
    }
    const stopped = await waitForExit(waitPids, Number(config.stopTimeoutMs ?? 20000))
    if (!stopped) {
      for (const pid of waitPids) {
        if (isAlive(pid)) {
          log(`process ${String(pid)} still alive; terminating it`)
          terminate(pid)
        }
      }
      await waitForExit(waitPids, 5000)
    }
    await sleep(Number(config.settleMs ?? 800))
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const args = Array.isArray(config.args) ? config.args : []
    log(`launching ${JSON.stringify(config.executable)} args=${JSON.stringify(args)}`)
    const child = spawn(config.executable, args, {
      cwd: typeof config.cwd === "string" && config.cwd !== "" ? config.cwd : undefined,
      env,
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    })
    let launchError = null
    child.on("error", (error) => {
      launchError = error
      log(`launch failed: ${String(error?.message ?? error)}`)
    })
    child.unref()
    log(`launched pid=${child.pid === undefined ? "?" : String(child.pid)}`)
    // Linger briefly so a just-spawned child is fully detached before this
    // helper exits (Windows can otherwise take the child down with its group).
    await sleep(Number(config.lingerMs ?? 2500))
    if (launchError !== null) {
      log("helper exiting after launch failure")
      process.exitCode = 1
    }
  } catch (error) {
    log(`helper failed: ${error && error.stack ? error.stack : String(error)}`)
    process.exitCode = 1
  }
}

if (require.main === module) {
  void main()
}

module.exports = { isAlive, terminate, waitForExit }
