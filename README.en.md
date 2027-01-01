# dsh-plugin-auto-update

Automatic, per-package updates for the DSH plugins you choose: switch it on in the
plugin page and tick the plugins that may upgrade themselves.

[![npm](https://img.shields.io/npm/v/@chendaleiq%2Fdsh-plugin-auto-update)](https://www.npmjs.com/package/@chendaleiq/dsh-plugin-auto-update)
[![license](https://img.shields.io/npm/l/@chendaleiq%2Fdsh-plugin-auto-update)](LICENSE)
[![DeepSeek Harness plugin](https://img.shields.io/badge/DSH-plugin-4D6BFE)](https://github.com/chendaleiQ/dsh-plugin-auto-update)

![Tick the packages to update, it checks npm on a schedule, every cycle is logged](https://raw.githubusercontent.com/chendaleiQ/dsh-plugin-auto-update/main/assets/demo.gif)

*(Illustration, not a screen recording.)*

## What it does

- Looks up the **newest published version** of installed plugin bundles on npm
- Only touches packages you ticked; local `link:` / `file:` installs, pinned
  versions and bundles with a manager error are skipped
- Never jumps a **major** version and never installs a **prerelease** by default
- Updates go through the profile's running `pluginManager` — profile write lock,
  pnpm run, bundle-patch check and HMR reload stay with it. A failed install
  **reinstalls the previous version**
- When `bundle-in-use` (the plugin is in use) is reported: **a running session is
  never force-closed**. With no running session, the plugin manager switches the
  bundle's rows off, removes and installs the new version, then switches the
  rows back on. Any failure restores the old version and re-enables the rows
- Every update lands in an **update history** on the plugin page: which package,
  from which version to which, when, and whether it worked

## Install

> **This repository (nuoyis fork)** carries a **Cordis 4 compatibility fix** on top of v0.2.2:
> upstream reached the root context through `ctx.root`, which throws
> `cannot get property "root" without inject` on DSH Desktop 0.3.0-rc.5
> (`@deepseek-ai/cordis` 4.2.1) and kept the whole plugin from activating. This
> fork reads Cordis's root-context symbol `Context.root` (`Symbol.for("cordis.root")`)
> instead, with a regression test.

### From this repository (includes the fix)

Plugins → Install → paste this repository's URL:

```
https://github.com/nuoyis/dsh-plugin-auto-update
```

Restart DSH afterwards: a host half only loads on a fresh generation. A plugin
installed from Git is not updated by the auto-updater itself; reinstall the same
repository URL when you want a newer commit.

### From npm (upstream original)

Plugins → Install → paste the package name:

```
@chendaleiq/dsh-plugin-auto-update
```

> Note: 0.2.2 on npm does not include this repository's Cordis 4 fix and fails to activate on Cordis 4.2.1. Another GitHub address or an absolute local directory also works.

### Fixes in this fork over upstream 0.2.2

- **Cordis 4 compatibility**: the root context is read through
  `Symbol.for("cordis.root")` instead of `ctx.root`, which throws
  `cannot get property "root" without inject` on `@deepseek-ai/cordis` 4.2.1.
- **Check now fixed**: DSH 0.3's typed remote `pluginManager.listBundles` takes
  one options argument. Calling it with none raised
  `expected 1 argument(s), got 0` and the panel showed a list error. It now sends
  `listBundles({})`.
- **Manual check works while the schedule is off**: pressing **Check now** is an
  explicit one-shot run (scheduled cycles still honour the main switch). The
  button waits for the `trigger` settings write to succeed before refreshing.
- **`HMR transactions cannot be nested` fixed**: on DSH 0.3, settings writes
  and `plugin-manager/changed` run inside an HMR transaction
  (`hmr.runExclusive`); calling the plugin manager from that listener was
  refused (`remove failed: operation-error — HMR transactions cannot be nested`).
  Timers and the manual retry now start their work through `hmr.executing.exit`,
  outside the transaction context.
- **No longer re-runs on `plugin-manager/changed` (fixes concurrent installs
  with the marketplace)**: the old listener force-started a full update cycle on
  every management change, so while `dshmarket` was updating a package this
  plugin also called `removeBundle`/`installBundle` on it; the two overwrote each
  other's versions and the history reported a version that was not on disk. The
  timer and the panel's **Check now** are now the only entry points; installs,
  removals and updates done elsewhere belong to whoever made them. The
  `plugin-manager/changed` listener is gone entirely.
- **Sidebar window + settings entry share the same content + Update now + entry placement + auto restart (0.5.0)**:
  a new "Auto update" entry in the left sidebar (order 25, with a badge counting
  available updates) opens a main panel showing exactly the same full content as
  **Settings → Auto update**: entry placement card, quick update (Update
  now/Recheck), the full settings form and update history. The only difference is
  the entry card's primary button: the sidebar panel shows **Close sidebar**
  (closes the panel and returns to the conversation via
  `layout.selectPanel(null)`, sidebar icon stays), while Settings shows **Open
  Auto update** (closes Settings and switches to the quick panel; hidden for
  sidebar-only). The quick section reports "N update(s) available / all plugins
  are up to date / check failed", lists `old → new`, and offers **Update now**
  (writes `trigger` to run one manual cycle, even with the schedule switch off)
  and **Recheck** (`GET /dsh-plugin-auto-update/status?force=1`). Every time the
  sidebar panel or the settings section is opened it forces a fresh check
  (`quickStore.load(true)`), so plugins updated elsewhere no longer linger as
  "update available" from an older cached list. The new host
  route `GET /dsh-plugin-auto-update/status` only queries the npm registry and
  never installs; it caches for 60 seconds unless `?force=1`, and reports `busy`
  while a cycle runs, and carries the pending `restart` state. The
  MCP-Connector-style collapsible **Entry placement**
  card (`entryLocation`) offers **Both** (default) / **Sidebar only** / **Settings
  only**, always keeping at least one entry, with a status line and **Reset**;
  settings-only hides the sidebar icon and reaches the panel via the settings
  open button. A new **Restart automatically after updates** toggle
  (`autoRestart`, default off) is described below.
- **Crash-safe update recovery**: `removeBundle` first deselects the bundle and
  then runs `pnpm remove`; `installBundle` runs `pnpm add` before selecting the
  bundle again. If the process is closed, crashes or is killed between those
  steps, the manager's in-process catch path never runs, so the next start can
  show the bundle deselected (off) or even with its package removed. Every
  update now atomically writes its intent to `<profile>/auto-update-journal.json`
  (old version, target version, previous bundle selection, forced-stop rows).
  About 1.2 s after startup, and before every update cycle, the plugin reads the
  actual `package.json` selection, declared dependency and `node_modules`
  version: if the target is installed it selects it and finishes; if the old
  version is present it restores selection; if the package is missing it
  reinstalls the old version; rows disabled by force-stop are re-enabled. If a
  third party installed some other version meanwhile, only selection is
  repaired and that version is never overwritten. Recovery is logged as
  `kind:"recovery"`. Default `<profile>` is `~/.dsh/profiles/desktop`.
- **Update results are read back from disk**: after `installBundle` answers
  `applied`, the updater asks the manager for the installed version again. A
  mismatch (or no readable version) is recorded as `failed` with
  `install reported success but … is X on disk, not Y`; it is never written as
  `updated`. Refusals such as `already-installed` are failures too. Rollback
  success is verified the same way: a refused rollback or a wrong version read
  back gives `rolledBack: false` with `rollback failed: …` in the reason.
  Decisions and history records carry `observedVersion`.
- **Readable failure reasons**: `operation-error` diagnostics used to keep only
  the first 200 characters, which were pnpm `Progress:` / `? Verifying …` lines;
  the real error (`[EPERM] EPERM: operation not permitted, rename '…package.json…'`,
  `ERR_PNPM_*`, …) was cut off. Error lines are now picked first, progress
  noise is dropped, and the result is capped at 400 characters.
- **Save failures keep the host's message**: the panel shows `code`, `message`,
  namespace and cause (e.g. `settings/rejected: Config field "cron" is not
  volatile [auto-update]`) instead of only `settings/rejected`. Writes use the
  official form snapshot's revision as the fence, reload the mirror once and
  retry on a conflict, and fold the accepted namespace view into the shared
  mirror. Note: `settings/rejected` is the host's generic wrapper for every
  non-conflict write exception; the real reason is in its message. When a host
  sends only the code, the panel says the host refused the write and to check
  the host log instead of showing a bare `refused`.
- **Custom crontab + a master switch in the panel**: see "Scheduling: interval or crontab" below.
- **Force stop and re-enable when a plugin is in use**: see below.

### Scheduling: interval or crontab

The panel's **Schedule mode** has two choices and applies immediately:

- **Fixed interval (hours)** — `intervalHours`, six hours by default. The first
  run is `initialDelayMinutes` (one minute by default) after start-up, then each
  run waits the interval after the previous one finished.
- **Custom crontab (5 fields)** — `minute hour day month weekday` in the host's
  **local time** (parsed in-process; it does not need an OS cron daemon, so it
  works on Windows too), for example `0 4 * * *` (daily 04:00), `0 */6 * * *` (every
  six hours on the hour), `*/30 * * * *`, or `30 9 * * 1-5` (weekdays 09:30).
  It accepts `*`, ranges (`1-5`), lists (`1,15`), steps (`*/15`, `5/10`) and
  month / weekday names (`JAN`…`DEC`, `SUN`…`SAT`); Sunday is `0` or `7`.
  When both day-of-month and weekday are restricted, either one matching fires
  the run (Vixie cron rule); when one is `*`, the other decides.
  The panel checks the syntax before saving, the `schedule` log event records
  `mode: "cron"` and `nextAt`, and leaving the crontab blank returns to the interval.
- **Enable automatic updates** — the master switch `enabled` (stored as on,
  switchable in the panel). When off, scheduled cycles do not run; **Check now**
  still runs one manual cycle. A crontab **replaces** `intervalHours` while set.

> The crontab field is executed by a timer inside the DSH host process, which
> must be running. It is **not** an OS-level crontab / Windows Task Scheduler
> entry and does not wake DSH. Use **Check now** to run one cycle immediately;
> it always bypasses the switch.

### Update policy for `bundle-in-use`

DSH's `pluginManager.removeBundle` can fail with `bundle-in-use` when rows of a
bundle are still live, and it deselects the bundle before returning that refusal.
This fork handles only that refusal code:

1. Normal updates still go `removeBundle` -> `installBundle(new, { enabled: true })`.
2. On `bundle-in-use`, it first restores the deselected `dsh.profile.bundles`
   entry. It then asks DSH's `agents` service (`ctx.get("agents").list()`) for
   live agents and treats only `status === "running"` agents as ongoing sessions.
3. If any session is running, or the registry is missing/unreadable (fail
   closed), the update is refused with a clear reason and the plugin stays on.
4. With no running session it disables every loader row of that bundle through
   `setPluginEnabled(entryId, false)`, retries removal and installation with
   `enabled: true`, then re-enables the rows (`setPluginEnabled(..., true)`).
   Rows are matched by entry id first and module name second (ids change after
   reinstall). Sessions are checked again before removal; a newly started
   session cancels the update and re-enables the rows.
5. Removal/install failures restore the previous version and re-enable the rows;
   a failed re-enable is reported as such, never as success. The log gets
   `force-stop` events and decisions carry `forcedStop: true`.

Only the manager's own row switches are used; no process is killed and no
session is interrupted.

## Settings: a panel on the plugin's page

Plugins → **DSH Plugin Auto Update**, at the bottom of the detail page:

- **Version policy** — allow a new major, allow prereleases
- **Plugins that may update** — every registry-installed bundle, each with a
  checkbox; the first row means "all of them"
- **Check now** — runs a cycle immediately instead of waiting for the schedule
- To stop it, switch the bundle off in the plugin page; there is no separate
  switch inside the panel
- A bundle that cannot update is greyed out with its reason (local install,
  pinned, or has an error)

Edits apply immediately; no restart.

### Sidebar quick window and settings entry

- **Sidebar entry**: the "Auto update" icon below the sidebar entries opens the
  main panel; while updates are available a badge on the icon shows the count
  (up to `99+`).
- **Sidebar panel and Settings page show the same content**: both render the
  Entry placement card → Quick update → full settings form (enable switch,
  schedule/crontab, version policy, plugin list, Check now) → update history,
  using the exact same components. Only the entry card's primary button differs:
  **Close sidebar** in the sidebar panel (closes the panel and returns to the
  conversation via `layout.selectPanel(null)`; the sidebar icon stays and reopens
  it) versus **Open Auto update** in Settings (closes Settings and switches to
  the quick panel; hidden for sidebar-only).
- **Quick update** shows checking / N updates available / up to date / check
  failed, the last check time, the `old → new` list, and the number of failed
  registry lookups (hover for reasons).
  - **Checks on open**: entering the sidebar main panel or Settings → Auto
    update always calls `quickStore.load(true)` to bypass the host's 60-second
    cache, so a plugin that was updated elsewhere is not still listed as
    updatable. The sidebar icon's first load still uses the cached read.
  - **Update now** writes `trigger` so the host runs one manual cycle at once
    (even with the scheduled switch off), disables the button while updating,
    polls the status route and refreshes the list and history when the cycle ends.
  - **Recheck** bypasses the host's 60-second cache and asks the registry again.
- **Restart automatically after updates** (checkbox, `autoRestart` default
  `false`, identical in both windows):
  - Restarts only when the finished cycle has at least one successful update
    that needs a restart (`action:"updated"` with
    `application:"restart-required"` or a `restartReason`). Hot-applied updates,
    failures, dry runs and current packages never restart.
  - **Manual updates** (Update now / Check now / `trigger`): restart 1.5 seconds
    after the cycle finishes.
  - **Scheduled updates**: wait for an idle moment — no session with
    `status:"running"` and no update cycle in flight — checking every 10
    seconds; when the session report is unknown (`agents` unavailable) it
    conservatively never restarts. The status route returns
    `restart: { mode, plugins, waiting }` and the quick card shows
    "Waiting for an idle moment to restart (N plugin(s) need a restart)…" or
    "Update finished; restarting automatically…".
  - Turning the toggle off cancels a waiting scheduled restart; a manual update
    that needs a restart supersedes a pending scheduled one. New log events:
    `kind:"restart"` (`scheduled` / `waiting-idle` / `waiting-busy` /
    `restarting` / `helper-started` / `cancelled` / `superseded` / `failed`).
  - Implementation: the host writes `~/.dsh/plugin-auto-update-restart.json`
    and spawns the detached `lib/relaunch-helper.cjs` (using Electron with
    `ELECTRON_RUN_AS_NODE=1` on Desktop). Desktop mode stops the Electron main
    process (the Host child stops itself gracefully on IPC disconnect), waits
    for the old main/host to exit (20s, then force), and launches a fresh
    `DeepSeek Harness.exe` with `ELECTRON_RUN_AS_NODE` removed. Plain `dsh web`
    restarts its Host with the original CLI arguments. The helper logs to
    `~/.dsh/plugin-auto-update-restart.log` and removes the config JSON once
    read.
- **Settings entry**: **Settings → Auto update** (order 45) contains the same
  entry card, quick update, full settings form and update history, so the plugin
  detail page is no longer the only place to configure it.
- **Entry placement card** (modelled on the MCP Connector card):
  - Header "Auto update" + "Control where the entry appears and how it opens.",
    click to collapse/expand.
  - **Entry placement**: **Both** (default, `both`: sidebar icon + settings open
    button), **Sidebar only** (`sidebar`: sidebar icon only, no settings open
    button), **Settings only** (`settings`: sidebar icon hidden, reachable via
    the settings open button). At least one entry always stays; unknown stored
    values fall back to `both`.
  - Footer status: "The sidebar shortcut is visible." or "The shortcut is
    hidden. You can still open Auto update from here.", plus read-only / saving
    / save-failed states.
  - **Reset** restores `both` (disabled when already default). The primary button
    is **Open Auto update** in Settings (closes Settings and shows the quick
    panel; hidden for sidebar-only) and **Close sidebar** in the sidebar main
    panel (closes the panel and returns to the conversation). Everything else in
    the two windows is identical.
  - The volatile config field `entryLocation` (`both | sidebar | settings`,
    default `both`) applies live.
- On read-only deployments or when the settings service is unavailable the
  buttons are disabled with an explanation; a failed write shows the host's full
  `code + message`.

## Update history

The second section at the bottom of the detail page lists what the automatic
updates actually did, newest first.

- One row per action: time, package, `old → new`, outcome (updated / failed /
  updatable on a dry run)
- A failed row says it rolled back and carries the reason on hover; a host-half
  update is marked "restart to apply"
- A record's `observedVersion` is the version actually read back from the manager
  after the install call; an `updated` row is only written when that equals the
  target version (see the log section below)
- **Refresh** reads the list again; **Clear history** asks for a second click
  (the confirmation expires after a few seconds)
- Only version-relevant actions are stored: `current` (already newest) and
  `error` (the registry could not be read) stay in the log, so the list does not
  fill up with cycles
- A repeated identical outcome for one package (the same failing upgrade, the
  same dry-run preview) is stored once

The list lives in `~/.dsh/plugin-auto-update-history.json`, capped at 200 records
(`historyLimit`). The panel reads it through the host half's
`GET /dsh-plugin-auto-update/history` and clears it with `DELETE` on the same
path; a deployment without a web server says the route is unavailable while the
log still records every cycle.

The quick panels read their status from `GET /dsh-plugin-auto-update/status`
(add `?force=1` to bypass the 60-second cache). It answers
`{ ok, checkedAt, updates: [{ name, installed, latest }], errors: [{ name, reason }], candidates, current, busy, enabled, dryRun }`
and never installs or removes anything.

## Language

The copy follows DSH's language setting: Chinese by default, English once the app
is switched.

## Log

`~/.dsh/plugin-auto-update.log`, one JSON object per line (`schedule`, `cycle`,
`notify`, `plugin-started`; actions `current`, `would-update`, `updated`,
`failed`, `error`).

## Deliberate limits

- Only registry-installed bundles whose dependency is a range (`^`, `~`, `*`,
  `latest`); `link:` / `file:` and exact pins are never touched
- Bundles shipped with the app are never touched; your other configuration stays
  as it is
- Registry or manager failures are logged and never interrupt the other packages
- A host half needs an app restart; a renderer half is swapped by HMR
- Update cycles always start outside any HMR transaction (`hmr.executing.exit`)

## Advanced

The panel covers `enabled`, `intervalHours` and `cron`. Other fields
(`initialDelayMinutes`, `maxUpdatesPerRun`, `dryRun`, `registry`, `timeoutMs`,
`logPath`, `historyPath`, `historyLimit`) live in this bundle's `config` in the
profile patch or as an override in `~/.dsh/profiles/<profile>/cordis.patch.yml`;
editing the patch file needs a restart (panel edits apply immediately).

## Development

```bash
node test/index.test.mjs    # host: checks, update cycle, history, session guard, force stop and rollback
node test/client.test.mjs   # renderer: slots, remote envelopes, listBundles one-arg call, block reasons, history
node test/history-route.test.mjs
node test/status-route.test.mjs # quick-panel status route: force, 405, empty answer, 500
node test/schedule.test.mjs # crontab parsing and schedule planning
node test/hmr.test.mjs      # HMR transaction context and runExclusive serialization
node test/apply.test.mjs    # host apply wiring: manual check / no manager-change trigger / schedule inside HMR / startup recovery
node test/journal.test.mjs   # crash-recovery journal: every interrupted state, reinstall, forced-stop rows, write-ahead
node test/restart.test.mjs   # post-update auto restart: conditions, manual/idle scheduling, cancel/supersede, helper stop+launch
```


## License

MIT · https://github.com/chendaleiQ/dsh-plugin-auto-update
