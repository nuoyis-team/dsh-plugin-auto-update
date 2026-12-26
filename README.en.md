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
- **Force stop and re-enable when a plugin is in use**: see below.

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

## Update history

The second section at the bottom of the detail page lists what the automatic
updates actually did, newest first.

- One row per action: time, package, `old → new`, outcome (updated / failed /
  updatable on a dry run)
- A failed row says it rolled back and carries the reason on hover; a host-half
  update is marked "restart to apply"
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

## Advanced

Fields the panel leaves out (`intervalHours`, six hours by default,
`initialDelayMinutes`, `maxUpdatesPerRun`, `dryRun`, `registry`, `timeoutMs`,
`logPath`, `historyPath`, `historyLimit`) live in this bundle's `config` in the profile patch, or as an
override in `~/.dsh/profiles/<profile>/cordis.patch.yml`. Those need a restart.

## Development

```bash
node test/index.test.mjs    # host: checks, update cycle, history, session guard, force stop and rollback
node test/client.test.mjs   # renderer: slots, remote envelopes, listBundles one-arg call, block reasons, history
node test/history-route.test.mjs
```


## License

MIT · https://github.com/chendaleiQ/dsh-plugin-auto-update
