# dsh-plugin-auto-update

> **0.6.0（2027-01-02）新增**：
> - **重启记录**：每次本插件发起重启（手动更新完成后、定时更新闲时、开发者重启测试）都会把时间、触发方式（手动更新后 / 闲时自动 / 开发者测试）、涉及插件和结果写入 `~/.dsh/plugin-auto-update-restarts.json`；侧栏面板与设置页新增「重启记录」时间线（最新在前，最多保留 200 条），并自动从旧更新日志导入已有的 `restart helper-started` 记录（例如 2027-01-01 的自动重启）。接口：`GET /dsh-plugin-auto-update/restarts`。
> - **开发者区**：新增「开发者」区域，包含：
>   - **重启测试**按钮：不依赖更新直接测试重启流程；需连续点击两次确认（5 秒内），触发后立即重启并记入重启记录（触发方式「开发者测试」）。接口：`POST /dsh-plugin-auto-update/restart-test`；日志记录 `kind:"restart", mode:"test"`。
>   - **实时执行日志**：点击展开，每 2 秒自动轮询最新更新日志（JSON 摘要为一行可读文本）与重启 helper 日志，最新在前，支持「立即刷新」，显示最近 120 条。接口：`GET /dsh-plugin-auto-update/logs?lines=120`。

> **0.5.1（2027-01-01）修复**：强制停用会先把 `disabled: true` 写入 profile `cordis.patch.yml`，DSH 重载若返回 `overridden` 旧逻辑会跳过重开，导致下次重启后插件被停用。现改为：只停用并记录原本启用的行（写入 journal），任何失败/恢复路径都强制 `setPluginEnabled(id, true)` 清除持久覆盖并校验运行时已启用，且不会重新启用用户原本禁用的行。详见下方「0.5.1」条目与 `lib/plan.js` 注释。

给 DSH 插件做**按包白名单的自动更新**：在插件页打开开关、勾选允许自动升级的插件即可。

[![npm](https://img.shields.io/npm/v/@chendaleiq%2Fdsh-plugin-auto-update)](https://www.npmjs.com/package/@chendaleiq/dsh-plugin-auto-update)
[![license](https://img.shields.io/npm/l/@chendaleiq%2Fdsh-plugin-auto-update)](LICENSE)
[![DeepSeek Harness plugin](https://img.shields.io/badge/DSH-plugin-4D6BFE)](https://github.com/chendaleiQ/dsh-plugin-auto-update)

![勾选允许升级的包、按计划检查 npm、结果写进日志](https://raw.githubusercontent.com/chendaleiQ/dsh-plugin-auto-update/main/assets/demo.gif)

*（上图是示意图，不是录屏）*

## 它做什么

- 按计划去 npm 查已安装插件的**最新版本**
- 只更新你勾选的包；本地 `link:` / `file:` 安装、锁定版本、报错的包一律跳过
- 默认**不跨大版本**、**不装预发布**
- 更新走 profile 里运行中的官方 `pluginManager`：profile 写锁、pnpm 执行、bundle 补丁校验、HMR 重载都由它负责；安装失败会把**旧版本装回去**
- 遇到 `bundle-in-use`（插件正在使用）时：**有会话正在运行就绝不强制关闭**；确认没有运行中的会话后，通过管理器把该插件的行全部关闭 → 移除并安装新版本 → 把它的行重新打开。任何一步失败都会恢复旧版本并重新打开
- 每次更新都记进**更新记录**：插件页里直接看「谁、从哪个版本、到哪个版本、什么时候、成没成」

## 安装

> **本仓库（nuoyis fork）** 在 v0.2.2 基础上带了 **Cordis 4 兼容修复**：上游用 `ctx.root` 取根上下文，在 DSH Desktop 0.3.0-rc.5（`@deepseek-ai/cordis` 4.2.1）上会抛
> `cannot get property "root" without inject`，导致整条插件无法激活。本仓库改为读取 Cordis 的根上下文符号 `Context.root`（`Symbol.for("cordis.root")`），并补齐了回归测试。

### 从本仓库安装（含兼容修复）

插件页 → 安装 → 粘贴本仓库地址：

```
https://github.com/nuoyis/dsh-plugin-auto-update
```

装完**重启 DSH**（宿主半边需要新代际才加载）。从 Git 来源安装的插件不会被自动更新，更新时把本仓库地址重新安装一次即可。

### 从 npm 安装（上游原版）

插件页 → 安装 → 填包名：

```
@chendaleiq/dsh-plugin-auto-update
```

> 注意：npm 上的 0.2.2 尚未包含本仓库的 Cordis 4 兼容修复；在 Cordis 4.2.1 上会激活失败。也可填其它 GitHub 地址或本地目录的绝对路径。

### 本 fork 相对上游 0.2.2 的修复

- **Cordis 4 兼容**：根上下文改读 `Symbol.for("cordis.root")`，不再读会抛 `cannot get property "root" without inject` 的 `ctx.root`。
- **「立即检查」修复**：DSH 0.3 的远程 API `pluginManager.listBundles` 需要 1 个参数对象，之前传 0 个参数报 `expected 1 argument(s), got 0`，面板显示「读取已安装插件列表失败」。现改为 `listBundles({})`。
- **手动检查可用**：点「立即检查」是明确的一次性检查/更新，即使定时总开关关着也会执行一次（定时任务仍遵守总开关）；按钮会等 `trigger` 写入成功后再轮询刷新。
- **修复 `HMR transactions cannot be nested`**：在 DSH 0.3 上，设置写入和 `plugin-manager/changed` 都发生在 HMR 事务（`hmr.runExclusive`）内部；监听器在这里直接调用管理器会被 HMR 拒绝（`remove failed: operation-error — HMR transactions cannot be nested`）。现在定时器和手动重试都先经 `hmr.executing.exit` 脱离 HMR 事务上下文，再启动更新周期。
- **不再跟随 `plugin-manager/changed` 自动补跑（修复与插件市场并发抢装）**：旧版对任何管理变更都强制跑一轮更新，导致插件市场（`dshmarket`）正在更新同一个包时，本插件也发起 `removeBundle`/`installBundle`，两边互相覆盖版本，更新记录还会虚报版本。现在只有定时器和面板「立即检查」会启动更新周期；别的插件或市场做的安装、卸载、更新完全留给操作者自己。`plugin-manager/changed` 监听器已整体移除（定时器和手动触发仍用 `hmr.executing.exit` 脱离 HMR 事务）。
- **升级被意外中断后可自动恢复（崩溃安全）**：`removeBundle` 会先取消 bundle 选择再 `pnpm remove`，`installBundle` 则先 `pnpm add` 再重新选择；若进程在两步之间被关闭/崩溃/强杀，DSH 的异常恢复代码不会运行，重启后会看到插件被取消选择（关闭）甚至包已卸载。现在每次更新前会把意图原子写入 `<profile>/auto-update-journal.json`（原版本、目标版本、原 bundle 选择、强制停用的行）；启动后约 1.2 秒（以及每轮更新周期开始前）会读回 `package.json` 的实际选择、依赖声明和 `node_modules` 里的实际版本：目标版本已装上就补选并完成，旧版本还在就恢复选择，包缺失就按原版本重装，强制停用过的行会重新启用；若发现是第三方已装入的其他版本，只修复选择、不覆盖别人的版本。恢复动作写入日志 `kind:"recovery"`。`<profile>` 默认为 `~/.dsh/profiles/desktop`。
- **更新结果如实读取磁盘版本**：`installBundle` 返回 `applied` 后不再直接当作成功，而是用管理器读回当前实际安装的版本；读回版本与目标版本不一致（或读不到）就记为失败并写明「install reported success but … is X on disk, not Y」，不再写入 `updated`。`already-installed` 等拒绝也正确记为失败。回滚是否成功同样以实际读回为准：回滚调用被拒或读回版本不对时 `rolledBack: false` 并在原因里写 `rollback failed: …`，不再无条件声称已回滚。日志/历史的决策新增 `observedVersion`（实际读回的版本）。
- **失败原因可读（不再被 pnpm 进度日志淹没）**：以前 `operation-error` 只取 `diagnostic` 的前 200 个字符，全是 `Progress:` / `? Verifying …` 进度行，真正的错误（如 `[EPERM] EPERM: operation not permitted, rename '…package.json…' -> '…package.json'`、`ERR_PNPM_*`）被截掉。现在先挑出错误行、去掉进度/警告等噪声再截断到 400 字符，日志与更新记录都能直接看到真实原因。
- **保存失败不再只显示 `settings/rejected`**：面板把宿主返回的 `code`、`message`、命名空间（及 `cause`）一起显示（例如 `settings/rejected: Config field "cron" is not volatile [auto-update]`），并改用 `configForms` 表单快照里的 revision 做写入栅栏、冲突时刷新镜像重试一次、成功后把返回的命名空间视图合并进共享镜像。注意：`settings/rejected` 是宿主对所有非冲突写入异常的通用包装，真实原因在 message 里；若宿主没给 message 只给 code，面板会提示「写入被宿主拒绝，请在宿主日志查看原因」，不再显示无意义的 `refused`。
- **自定义 crontab + 面板开关**：面板新增「启用自动更新」开关、定时方式和 crontab 输入框，详见下面「定时：固定间隔或 crontab」。
- **插件正在使用时智能停用重开**：参见下面「插件正在使用时的更新策略」。
- **侧栏窗口 + 设置入口内容一致 + 立即更新 + 入口展示位置 + 更新后自动重启（0.5.0）**：左侧栏新增「插件自动更新」入口（order 25，图标带可用更新数量角标），点开的主面板与 **设置 → 插件自动更新** 展示**同一套完整内容**：顶部入口展示位置卡片、快捷更新（立即更新/重新检查/更新后自动重启开关）、完整配置表单、更新记录；唯一区别是入口卡片的主按钮——侧栏窗口显示**关闭侧栏**（只关闭当前面板并 `layout.selectPanel(null)` 返回会话，入口图标保留），设置页显示**打开插件自动更新**（关闭设置并切到快捷面板；仅侧边栏档隐藏）。快捷更新显示「发现 N 个可用更新 / 所有插件都已是最新版本」及可更新包列表，提供**立即更新**（写 `trigger` 触发一次手动更新，定时开关关着也执行）、**重新检查**（`GET /dsh-plugin-auto-update/status?force=1`）；**每次打开侧栏窗口或设置页都会自动强制重新检查**（不依赖之前缓存，避免别处已更新后仍提示旧更新）。更新状态由宿主新路由 `GET /dsh-plugin-auto-update/status` 提供：只查 npm 注册表、不安装，默认缓存 60 秒，带 `?force=1` 强制重查；查询期间返回当前更新周期是否 `busy`，并带 `restart` 待重启状态。入口展示位置卡片与 MCP 连接器同款（`entryLocation` 设置）：**两边显示**（默认）/ **仅侧边栏** / **仅设置** 三档，至少保留一处入口；带「侧边栏入口当前显示。/ 入口已隐藏，仍可从这里打开插件自动更新。」状态与**恢复默认**按钮；仅设置档隐藏侧栏图标、只能从设置页打开按钮进入。新增 **更新后自动重启**（`autoRestart`，默认关）开关，详见下文。

## 配置：插件页里的面板

插件 → **DSH 插件自动更新** → 详情页底部：

- **启用自动更新** —— 总开关，默认关
- **升级范围** —— 允许跨大版本 / 允许预发布
- **自动更新的插件** —— 列出所有从注册表安装的插件，逐个勾选；「全部可更新的插件」= 通配
- 不能更新的包会置灰并说明原因（本地安装 / 锁定版本 / 存在错误）

改动即时生效，不需要重启。

### 侧栏快捷窗口与设置入口

- **侧栏入口**：左侧栏「插件」列表下方的「插件自动更新」图标，点击打开主面板；有可用更新时图标右上角显示数量角标（最多显示 `99+`）。
- **侧栏主面板与设置页内容一致**：两个窗口都依次显示「入口展示位置」卡片 →「快捷更新」→ 完整配置表单（启用开关、定时方式/crontab、升级范围、插件列表、立即检查）→ 更新记录；公共组件完全复用，只有入口卡片的主按钮不同：侧栏是**关闭侧栏**（关闭当前面板并切回会话 `layout.selectPanel(null)`，侧栏图标保留，再点即可重开），设置页是**打开插件自动更新**（关闭设置并进入快捷面板；仅侧边栏档隐藏）。
- **快捷更新**：显示正在检查 / 发现 N 个可用更新 / 所有插件都已是最新 / 检查失败等状态、上次检查时间、可更新包的 `旧版本 → 新版本` 列表，以及检查失败数量（悬停看原因）。
  - **打开即自动检查**：每次进入侧栏主面板或设置 → 插件自动更新时，都会调用 `quickStore.load(true)` 强制重查（绕过宿主 60 秒缓存）；别处或后台已经更新过的插件不会再在列表里显示为可更新。侧栏图标的初始加载仍走普通缓存读取，不会因为切页反复查注册表。
  - **立即更新**：与「立即检查」相同，写入 `trigger` 让宿主立即跑一轮更新（即使「启用自动更新」定时开关关着也会执行一次）；更新期间按钮禁用并轮询状态，完成后自动刷新列表与更新记录。
  - **重新检查**：忽略宿主 60 秒缓存，重新向 npm 注册表查询。
- **更新后自动重启**（复选框，`autoRestart` 默认 `false`，两边窗口一致）：
  - 只有本轮更新里存在**需要重启才能生效**的成功更新（决策 `action:"updated"` 且 `application:"restart-required"`，或带 `restartReason`）才会触发重启；热生效（`applied`）、失败、演练（`would-update`）、已是最新都不会重启。
  - **手动更新**（立即更新 / 立即检查 / 设置 trigger）：更新周期结束后等 1.5 秒即重启。
  - **定时自动更新**：等到**闲时**——没有 `status:"running"` 的运行中会话且没有更新周期在跑——才重启；不满足时每 10 秒检查一次，会话统计未知（`agents` 服务不可用）时保守地不重启。界面状态接口会返回 `restart`（`{mode,plugins,waiting}`），快捷更新卡片显示「等待空闲后自动重启（N 个插件需重启生效）…」或「更新完成，即将自动重启…」。
  - 关掉开关会取消正在等待的定时重启；新一轮手动更新若需要重启会取代等待中的定时重启。日志新增 `kind:"restart"` 事件（`scheduled` / `waiting-idle` / `waiting-busy` / `restarting` / `helper-started` / `cancelled` / `superseded` / `failed`）。
  - 重启实现：宿主生成 `~/.dsh/plugin-auto-update-restart.json` 并拉起独立 `lib/relaunch-helper.cjs`（Electron 宿主以 `ELECTRON_RUN_AS_NODE=1` 运行）。Desktop 模式等更新日志落盘后结束 Electron 主进程（Host 子进程收到 IPC 断开后自行优雅停止），等待旧 main/host 退出（最多 20 秒，否则强制），再以干净环境（移除 `ELECTRON_RUN_AS_NODE`）重新启动 `DeepSeek Harness.exe`；普通 `dsh web` 则停止当前 Host 并用原 CLI 参数重启。helper 过程写入 `~/.dsh/plugin-auto-update-restart.log`（`~/.dsh/plugin-auto-update-restart.json` 读取后即删）。仅当 `autoRestart` 开启且确需重启时才执行。
- **设置入口**：**设置 → 插件自动更新**（order 45）包含同样的入口卡片、快捷更新、完整配置和更新记录，不再需要先进插件详情页。
- **入口展示位置卡片**（参照 MCP 连接器样式）：
  - 标题「插件自动更新」+ 说明「控制入口在哪里出现，以及快捷打开方式。」，可点击标题折叠/展开。
  - **入口展示位置**三选一：**两边显示**（默认，`both`：侧栏图标 + 设置页打开按钮）、**仅侧边栏**（`sidebar`：只有侧栏图标，设置页不显示打开按钮）、**仅设置**（`settings`：隐藏侧栏图标，只能从设置页的打开按钮进入）。始终至少保留一处入口，避免面板无法打开；非法存储值会回退 `both`。
  - 底部左侧状态：可写时显示「侧边栏入口当前显示。」或「入口已隐藏，仍可从这里打开插件自动更新。」；只读/保存中/保存失败分别显示对应提示。
  - **恢复默认**：回到 `both`；已是默认时置灰。主按钮：设置页为**打开插件自动更新**（关闭设置并切换到快捷面板；仅侧边栏档不显示），侧栏主面板为**关闭侧栏**（关闭面板返回会话）。两面其余内容完全一致。
  - 配置字段 `entryLocation` 为 volatile 枚举（`both | sidebar | settings`，默认 `both`），改动即时生效。
- 只读或设置服务不可用时按钮会禁用并说明原因；写入失败会显示宿主返回的完整 `code + message`。

### 定时：固定间隔或 crontab

面板「定时方式」可以选两种，改完即时生效（不用重启）：

- **固定间隔（小时）**：`intervalHours`，默认 6 小时。首次检查在启动后 `initialDelayMinutes`（默认 1 分钟），之后每次按上一轮结束时间顺延。
- **自定义 crontab（5 段）**：按**本机时间**的五段式 `分 时 日 月 周`（内置解析器，不依赖系统 crontab 服务；Windows 上 DSH 运行时同样可用），例如：
  - `0 4 * * *` —— 每天 04:00
  - `0 */6 * * *` —— 每 6 小时整点（00:00、06:00、12:00、18:00）
  - `*/30 * * * *` —— 每 30 分钟
  - `30 9 * * 1-5` —— 工作日 09:30
  - 支持 `*`、范围 `1-5`、列表 `1,15`、步长 `*/15` / `5/10`，以及 `JAN`…`DEC`、`SUN`…`SAT` 名称；周日可写 `0` 或 `7`。
  - 当「日」和「周」都不是 `*` 时，按 Vixie cron 规则两者满足其一即触发；其中一个为 `*` 时由另一个决定。
  - 输入框会先在面板做语法校验，非法表达式不会写入；保存后日志 `schedule` 事件会记录 `mode:"cron"` 与 `nextAt`。crontab 为空表示回到固定间隔。
- **启用自动更新** 是定时总开关 `enabled`（默认保存为开，可在面板关闭）；关闭时定时任务不运行，但「立即检查」仍会手动执行一次。
- 设了 crontab 后它**替代** `intervalHours`；两者不同时生效。

> 面板的 crontab 输入框由 DSH 插件进程内的定时器执行（DSH 运行时需保持开启），**不是**安装操作系统级的 crontab / Windows 计划任务，也不会在 DSH 退出后唤醒它。需要立即跑一次时点「立即检查」（会绕过总开关执行一次）。

### 插件正在使用时的更新策略

DSH 的 `pluginManager.removeBundle` 在某些插件仍被运行时配置（或会话）占用时会返回 `bundle-in-use`（插件面板显示「插件正在使用中」），并在返回失败前已把该 bundle 从 `dsh.profile.bundles` 撤回。

本 fork 的处理顺序：

1. 原始更新仍先走 `removeBundle` → `installBundle(新版本, { enabled: true })`，能正常更新就不做额外操作。
2. 仅当移除失败且错误码恰为 `bundle-in-use` 时：
   - 先恢复被错误撤回的 `dsh.profile.bundles` 选择，避免插件被静默停用；
   - 读取 DSH 的 `agents` 服务（`ctx.get("agents").list()`），只把 `status === "running"` 的 agent 当作未结束的会话；
   - **有运行中的会话**，或 `agents` 服务不存在/读取失败（无法确认没有会话）→ 放弃强制停止，记录失败原因（`... session(s) still running; plugin not force-stopped` 或 `running sessions cannot be checked; plugin not force-stopped`），插件保持可用；
   - 确认没有运行中的会话 → 通过 `setPluginEnabled(entryId, false)` 关闭该 bundle 的全部 loader 行（按 `entryId` 优先、模块名兜底匹配，重装后 id 改变也能找回），再执行 `removeBundle` 与 `installBundle(新版本, { enabled: true })`，最后把它的行重新 `setPluginEnabled(..., true)` 打开；
   - 关闭后、移除前会再检查一次会话状态，如果此时有会话启动则取消本次更新并重新打开；
   - 移除或安装失败时重装旧版本并重新打开其行；若重开失败会在错误里明确写出，不会谎报成功。
3. 日志新增 `force-stop` 事件（`disabled` / `updated-and-reenabled` / `reenable-failed`），决策里带 `forcedStop: true`；面板的更新记录会显示更新结果。

注意：只停用自己的**行级开关**（`cordis.patch.yml` 的 `disabled` 配置由插件管理器写入），不结束进程、不中断会话、不改 pnpm store。

## 更新记录

详情页底部的第二块就是**更新记录**：按时间倒序列出每次真正发生的动作。

- 一行一条：时间、包名、`旧版本 → 新版本`、结果（已更新 / 更新失败 / 可升级（演练））
- 失败的记录带上回滚说明和原因（鼠标悬停可看完整原因）；更新了宿主半边会标「需重启生效」
- **刷新** 重新读一次；**清空记录** 需要点两次确认（几秒内不点第二次就自动取消）
- 记录只记「和版本有关」的动作：`current`（已经是最新）和 `error`（查不到版本）不写进来，免得记录被刷成流水账
- 同一个包重复出现相同结果（同一个版本反复升级失败、演练反复看到同一个可升级版本）只记一次

数据存在 `~/.dsh/plugin-auto-update-history.json`，最多保留 200 条（`historyLimit` 可改）。面板通过宿主半边提供的
`GET /dsh-plugin-auto-update/history` 读取，删除走同一个地址的 `DELETE`；没有 web server 的部署（headless）里这块会提示接口不可用，记录仍写进日志。

快捷面板的更新状态来自 `GET /dsh-plugin-auto-update/status`（可加 `?force=1` 跳过 60 秒缓存）：返回 `{ ok, checkedAt, updates: [{ name, installed, latest }], errors: [{ name, reason }], candidates, current, busy, enabled, dryRun }`，只读取注册表与已装列表，不会安装或卸载任何插件。

## 语言

跟随 DSH 的语言设置：默认中文，切英文后插件页和面板文案同步变英文。

## 日志

`~/.dsh/plugin-auto-update.log`，每行一个 JSON：

```json
{"at":"…","kind":"cycle","decisions":[{"name":"dsh-plugin-desktop-notify","action":"updated","installed":"0.5.6","latest":"0.5.7"}]}
```

`action` 有 `current` / `would-update` / `updated` / `failed` / `error`。

**更新/失败判定（自第 4 轮起）**：

- `updated` 只在 `installBundle` 返回成功**且**管理器读回的已安装版本等于目标版本时记录，决策/历史里带 `observedVersion`（实际读回的版本）。
- 安装调用返回 `applied` 但读回版本不符或读不到 → `failed`，原因写明 `install reported success but <pkg> is <实际> on disk, not <目标>`（或 `could not be read back; actual installed version is unknown`）。
- 失败后的回滚是否成功也以读回为准：`rolledBack: true` 表示旧版本确实重新装上并被读回；回滚被拒或读回不符时为 `rolledBack: false`，原因追加 `rollback failed: …`。
- `operation-error` 的 `diagnostic` 会优先保留 `ERR_PNPM_*` / `ERR_*` / `EPERM` / `EACCES` / `ENOENT` / `ENOSPC` / `EBUSY` / `EEXIST` / `[ERROR]` 行，剔除 `Progress:`、`Packages:`、`? Verifying`、`[WARN]` 等 pnpm 进度噪声后再截断到 400 字符。
- 本插件**不再**因 `plugin-manager/changed`（插件市场、插件管理页或用户手动安装/卸载）自动启动更新周期；并发场景下由用户/市场自己的操作负责，本插件只会在定时或「立即检查」时行动，并如实报告自己读到/验证到的结果。

## 边界（有意为之）

- 只碰「从注册表安装、且依赖写成范围（`^` `~` `*` `latest`）」的包
- 随 DSH 自带的 bundle 不动；不修改你的其它配置
- 网络或插件管理器出错只记录，不中断其它包
- 宿主半边更新后需要重启应用；渲染层由 HMR 直接换掉
- 更新周期总是从 HMR 事务之外启动（`hmr.executing.exit`），不会嵌套事务；需要重启才能加载新代码
- 监听器在 HMR 重载时释放（`ctx.on` 返回的 disposer）；旧版本留下的重复实例需要重启 DSH 清理

## 高级配置

面板已覆盖 `enabled`、`intervalHours`、`cron`；其余字段（`initialDelayMinutes`、`maxUpdatesPerRun`、`dryRun`、`registry`、`timeoutMs`、`logPath`、`historyPath`、`historyLimit`）写在 profile patch 的 `config` 里，或覆盖 `~/.dsh/profiles/<profile>/cordis.patch.yml` 的同一行。直接改 patch 文件需要重启（面板里的改动即时生效）。

## 开发

```bash
node test/index.test.mjs    # 宿主半边：检查、更新循环、更新记录、会话保护、强制停用重开与回滚
node test/client.test.mjs   # 渲染层：插槽注册、远端信封、listBundles 单参数调用、置灰原因、记录接口
node test/history-route.test.mjs
node test/status-route.test.mjs # 快捷面板的更新状态接口：force、405、空响应、500
node test/schedule.test.mjs # crontab 解析与定时规划
node test/hmr.test.mjs      # HMR 事务上下文与 runExclusive 串行
node test/apply.test.mjs    # 宿主 apply 接线：手动检查 / 不再响应管理变更 / 定时 / 启动恢复
node test/journal.test.mjs  # 崩溃恢复日志：各中断阶段、重装、强制停用行、写前落盘
node test/restart.test.mjs   # 更新后自动重启：重启条件、手动立即/定时闲时、取消/取代、helper 真实停止与拉起
```

## 协议

MIT · 仓库 https://github.com/chendaleiQ/dsh-plugin-auto-update
