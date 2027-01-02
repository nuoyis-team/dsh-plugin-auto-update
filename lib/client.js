/**
 * dsh-plugin-auto-update — browser half.
 *
 * Registers one section on this bundle's page in the Plugins tab: a switch that
 * turns automatic updates on, and checkbox lists for what may update and how
 * far. Everything it shows and writes goes through the settings service
 * (`configForms`), which persists the change in the profile Cordis patch and
 * applies it to the running host plugin; the installed-bundle list comes from
 * the plugin manager's own remote namespace.
 */

window.__ModuleLoader__.load({
  id: "@chendaleiq/dsh-plugin-auto-update",
  factory: (require) => {
    const React = require("react")
    const { jsx, jsxs } = require("react/jsx-runtime")

    /** Dictionary namespace for this page. */
    const NS = "auto-update"
    /** Settings namespace: the host row id this plugin's patch inserts. */
    const NAMESPACE = "auto-update"
    /** Package this section belongs to; other subjects render nothing. */
    const BUNDLE = "@chendaleiq/dsh-plugin-auto-update"
    /** Main panel key and sidebar entry id of the quick window. */
    const PANEL_ID = "auto-update"
    /** Entry placement: "both" (sidebar + settings open button), "sidebar" only, or "settings" only. */
    const ENTRY_LOCATIONS = ["both", "sidebar", "settings"]
    const DEFAULT_ENTRY_LOCATION = "both"
    /** Normalize a stored entry placement; unknown values fall back to the default. */
    function normalizeEntryLocation(value) {
      return ENTRY_LOCATIONS.includes(value) ? value : DEFAULT_ENTRY_LOCATION
    }
    /** Required services. */
    const inject = ["slots", "locale", "configForms", "remote", "remote.pluginManager", "remote.settings"]

    const CSS_ID = "dsh-plugin-auto-update/section.css"
    const CSS = `
.dshAutoUpdate{display:flex;flex-direction:column;gap:10px}
.dshAutoUpdateTitle{margin:0;font-size:14px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}
.dshAutoUpdateHint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dshAutoUpdateRow{display:flex;align-items:center;justify-content:space-between;gap:16px}
.dshAutoUpdateLabel{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.dshAutoUpdateSub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dshAutoUpdateGroup{display:flex;flex-direction:column;gap:8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);padding:9px 12px}
.dshAutoUpdateGroupTitle{margin:0;font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dshAutoUpdateList{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.dshAutoUpdatePolicies{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0;padding:0;list-style:none}
.dshAutoUpdateItem{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.dshAutoUpdateItem input{accent-color:var(--dsw-alias-brand-primary);width:14px;height:14px;margin:0;flex:none}
.dshAutoUpdateName{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;overflow-wrap:anywhere}
.dshAutoUpdateVersion{color:var(--dsw-alias-label-tertiary);font-size:12px;margin-left:auto;flex:none}
.dshAutoUpdateEnd{display:flex;align-items:center;gap:10px}
.dshAutoUpdateEmpty{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dshAutoUpdateHistory{display:flex;flex-direction:column;gap:8px}
.dshAutoUpdateRecords{display:flex;flex-direction:column;gap:0;margin:0;padding:0;list-style:none;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);overflow:hidden}
.dshAutoUpdateRecord{display:flex;align-items:baseline;gap:10px;padding:7px 12px;font-size:12px;line-height:18px}
.dshAutoUpdateRecord+.dshAutoUpdateRecord{border-top:.5px solid var(--dsw-alias-border-l2)}
.dshAutoUpdateWhen{flex:none;width:112px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dshAutoUpdateRecord .dshAutoUpdateName{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshAutoUpdateArrow{flex:none;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dshAutoUpdateState{flex:none;font-size:11px;line-height:16px;padding:1px 6px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dshAutoUpdateState[data-tone="success"]{color:var(--dsw-alias-state-success-primary)}
.dshAutoUpdateState[data-tone="danger"]{color:var(--dsw-alias-state-error-primary)}
.dshAutoUpdateNote{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.dshAutoUpdateFooter{display:flex;align-items:center;justify-content:space-between;gap:12px}
.dshAutoUpdateLinks{display:flex;align-items:center;gap:12px}
.dshAutoUpdateLink{border:none;background:none;padding:0;font:inherit;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dshAutoUpdateLink:hover{color:var(--dsw-alias-label-primary)}
.dshAutoUpdateLink:disabled{opacity:.5;cursor:default}
.dshAutoUpdateLink[data-intent="danger"]{color:var(--dsw-alias-state-error-primary)}
.dshAutoUpdateAction{box-sizing:border-box;min-height:26px;padding:2px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
.dshAutoUpdateAction:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dshAutoUpdateAction:disabled{opacity:.45;cursor:default}
.dshAutoUpdateDevActions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.dshAutoUpdateDevButton[data-armed="true"]{border-color:var(--dsw-alias-state-warning-primary,#b45309);color:var(--dsw-alias-state-warning-primary,#b45309)}
.dshAutoUpdateRestartMode{flex:none;font-size:11px;line-height:16px;padding:1px 6px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dshAutoUpdateRecord .dshAutoUpdateWhen{width:auto;min-width:112px}
.dshAutoUpdateLiveLog{display:flex;flex-direction:column;gap:8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);padding:10px 12px;background:var(--dsw-alias-bg-layer-1,transparent)}
.dshAutoUpdateLogEntries{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none;max-height:280px;overflow:auto;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11.5px;line-height:17px}
.dshAutoUpdateLogEntry{display:flex;align-items:baseline;gap:8px;padding:2px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dshAutoUpdateLogEntry:last-child{border-bottom:none}
.dshAutoUpdateLogTime{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dshAutoUpdateLogSource{flex:none;font-size:10px;padding:0 5px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dshAutoUpdateLogText{flex:1 1 auto;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.dshAutoUpdateQuick{display:flex;flex-direction:column;gap:10px}
.dshAutoUpdateQuickCard{display:flex;flex-direction:column;gap:8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);padding:12px;background:var(--dsw-alias-bg-layer-1,transparent)}
.dshAutoUpdateQuickHead{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dshAutoUpdateQuickSummary{font-size:14px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}
.dshAutoUpdateQuickActions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.dshAutoUpdatePrimary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base,#fff)}
.dshAutoUpdatePrimary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);filter:brightness(1.06)}
.dshAutoUpdatePanel{box-sizing:border-box;height:100%;min-height:0;overflow-y:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit}
.dshAutoUpdatePanelInner{max-width:760px;margin:0 auto;padding:calc(28px + var(--dsh-frame-top-clearance,0px)) 24px 60px;display:flex;flex-direction:column;gap:16px;box-sizing:border-box}
.dshAutoUpdatePanelHead{display:flex;align-items:center;gap:12px}
.dshAutoUpdatePanelIcon{width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary);flex:none}
.dshAutoUpdatePanelTitle{margin:0;font-size:20px;font-weight:600;line-height:26px;color:var(--dsw-alias-label-primary)}
.dshAutoUpdateSettings{display:flex;flex-direction:column;gap:18px}
.dshAutoUpdateSidebarIcon{position:relative;display:inline-flex;align-items:center;justify-content:center;color:currentColor}
.dshAutoUpdateBadge{position:absolute;top:-4px;right:-6px;min-width:14px;height:14px;padding:0 3px;border-radius:7px;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;font-size:9px;font-weight:600;line-height:14px;font-variant-numeric:tabular-nums;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base,#fff)}
.dshAutoUpdateQuickItem{display:flex;align-items:baseline;gap:10px;font-size:13px;line-height:20px}
.dshAutoUpdateQuickItem .dshAutoUpdateName{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.dshAutoUpdateQuickItem .dshAutoUpdateVersion{margin-left:0;flex:none}
.dshAutoUpdateEntryList{list-style:none;margin:0;padding:0}
.dshAutoUpdateEntryCard{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));background:var(--dsw-alias-bg-layer-3,transparent);border-radius:12px;list-style:none}
.dshAutoUpdateEntryCard[data-open="true"]{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06));border-color:var(--dsw-alias-label-dimmed,rgba(127,127,127,.5))}
.dshAutoUpdateEntryHeader{appearance:none;display:flex;align-items:center;gap:12px;width:100%;padding:14px 16px;border:0;border-radius:12px;color:inherit;background:transparent;font:inherit;text-align:left;cursor:pointer}
.dshAutoUpdateEntryHeader:focus-visible,.dshAutoUpdateEntryButton:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,currentColor);outline-offset:2px}
.dshAutoUpdateEntryHeadText{display:flex;flex:1;flex-direction:column;gap:4px;min-width:0}
.dshAutoUpdateEntryName{color:var(--dsw-alias-label-primary,inherit);font-size:15px;font-weight:600;line-height:1.4}
.dshAutoUpdateEntryDescription,.dshAutoUpdateEntryHint,.dshAutoUpdateEntryState{color:var(--dsw-alias-label-tertiary,rgba(127,127,127,.9));font-size:13px;line-height:1.5}
.dshAutoUpdateEntryChevron{flex:none;color:var(--dsw-alias-label-tertiary,currentColor);font-size:16px;transition:transform .16s}
.dshAutoUpdateEntryCard[data-open="true"] .dshAutoUpdateEntryChevron{transform:rotate(180deg)}
.dshAutoUpdateEntryBody{margin:0 16px;padding:14px 0 10px;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28))}
.dshAutoUpdateEntryRow{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:18px}
.dshAutoUpdateEntryLabel{display:block;color:var(--dsw-alias-label-primary,inherit);font-size:14px;font-weight:600}
.dshAutoUpdateEntryHint{display:block;margin-top:5px}
.dshAutoUpdateEntrySegments{display:inline-flex;flex:none;gap:2px;padding:3px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));border-radius:9px;background:var(--dsw-alias-fill-secondary,rgba(127,127,127,.14))}
.dshAutoUpdateEntrySegment{appearance:none;padding:4px 12px;border:0;border-radius:7px;color:var(--dsw-alias-label-secondary,inherit);background:transparent;font:inherit;font-size:12.5px;line-height:18px;white-space:nowrap;cursor:pointer;transition:background .16s,color .16s}
.dshAutoUpdateEntrySegment[data-active="true"]{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));font-weight:600}
.dshAutoUpdateEntrySegment:disabled{cursor:default;opacity:.55}
.dshAutoUpdateEntrySegment:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,currentColor);outline-offset:1px}
.dshAutoUpdateEntryFooter{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28))}
.dshAutoUpdateEntryState{flex:1 1 210px;margin:0}
.dshAutoUpdateEntryState[data-tone="error"]{color:var(--dsw-alias-label-error,#b91c1c)}
.dshAutoUpdateEntryButton{appearance:none;padding:6px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));border-radius:8px;color:var(--dsw-alias-label-secondary,inherit);background:transparent;font:inherit;font-size:13px;cursor:pointer}
.dshAutoUpdateEntryButton[data-primary="true"]{border-color:transparent;color:var(--dsw-alias-bg-layer-3,#fff);background:var(--dsw-alias-label-primary,#111827)}
.dshAutoUpdateEntryButton:disabled{cursor:default;opacity:.45}
@media (max-width:520px){.dshAutoUpdateEntryRow{grid-template-columns:1fr}.dshAutoUpdateEntryFooter .dshAutoUpdateEntryButton{flex:1 1 140px}}

`

    /** Dictionaries registered with the app's own locale service. */
    const DICTS = {
      zh: {
        title: "插件自动更新",
        intro: "让选中的插件自动保持最新版本。更新由插件管理器完成，失败会回滚到原版本。",
        navTitle: "插件自动更新",
        quickIntro: "快速查看是否有可用更新，一键立即更新。",
        quickTitle: "快捷更新",
        checkingUpdates: "正在检查更新…",
        updatesFound: "发现 {n} 个可用更新",
        upToDate: "所有插件都已是最新版本",
        updatesFailed: "检查更新失败：{reason}",
        checkedAt: "上次检查：{time}",
        someErrors: "{n} 个插件检查失败",
        updateNow: "立即更新",
        updatingNow: "正在更新…",
        recheck: "重新检查",
        closeSidebar: "关闭侧栏",
        closeSidebarHint: "关闭当前快捷窗口并返回会话，再次点击侧栏入口即可重新打开",
        autoRestart: "更新后自动重启",
        autoRestartHint: "仅当更新需要重启生效时执行：手动更新完成后立即重启；定时更新等到没有运行中的会话（闲时）再重启。",
        restartPendingAuto: "等待空闲后自动重启（{n} 个插件需重启生效）…",
        restartPendingManual: "更新完成，即将自动重启…",
        sidebarEntryTitle: "插件自动更新：{n} 个可用更新",
        entryTitle: "插件自动更新",
        entryDesc: "控制入口在哪里出现，以及快捷打开方式。",
        entryLocation: "入口展示位置",
        entryLocationHint: "至少保留一处入口，避免面板变得无法打开。",
        entryBoth: "两边显示",
        entrySidebarOnly: "仅侧边栏",
        entrySettingsOnly: "仅设置",
        entryVisible: "侧边栏入口当前显示。",
        entryHidden: "入口已隐藏，仍可从这里打开插件自动更新。",
        entryReadOnly: "当前设置页只读。",
        entrySaving: "正在保存…",
        entryFailed: "设置未保存，请重试。",
        entryReset: "恢复默认",
        entryOpen: "打开插件自动更新",
        entryExpand: "展开插件自动更新设置",
        entryCollapse: "收起插件自动更新设置",
        packages: "自动更新的插件",
        all: "全部可更新的插件",
        emptyAll: "还没有从注册表安装的插件。",
        emptyNone: "已安装的插件都是本地安装或锁定版本，不参与自动更新。",
        reasonLocal: "本地安装",
        reasonPinned: "锁定版本",
        reasonError: "存在错误",
        summary: "共 {n} 个插件 · {m} 个可自动更新",
        writeFailed: "保存失败：{reason}",
        writeRefused: "写入被宿主拒绝。请在宿主日志里查看具体原因后重试。",
        listFailed: "读取已安装插件列表失败，请刷新后重试。",
        loading: "读取中…",
        policies: "升级范围",
        checkNow: "立即检查",
        checking: "正在检查…",
        checked: "已检查",
        allowMajor: "允许跨大版本",
        allowPrerelease: "允许预发布版本（rc / beta）",
        dryRun: "仅演练（只写日志，不安装）",
        enabled: "启用自动更新（按计划自动检查）",
        enabledHint: "关闭时不会按计划自动检查；「立即检查」仍可手动执行一次。",
        scheduleMode: "定时方式",
        scheduleInterval: "固定间隔（小时）",
        scheduleCron: "自定义 crontab（5 段）",
        cronExpr: "crontab 表达式",
        cronHint: "5 段：分 时 日 月 周，按本机时间；如 0 4 * * * = 每天 04:00，0 */6 * * * = 每 6 小时整点，30 9 * * 1-5 = 工作日 09:30。",
        cronInvalid: "crontab 无效：{reason}",
        cronSaved: "已保存 crontab：{expr}，下次检查 {next}。",
        intervalSaved: "{n} 小时后再次检查。",
        invalidInterval: "间隔必须是大于 0 的小时数。",
        save: "保存",
        readOnly: "本部署的设置为只读。",
        unavailable: "设置服务还没有提供这个插件的配置，请重启后再试。",
        stateLine: "设置状态：{status}",
        historyTitle: "更新记录",
        historyIntro: "最近自动更新的结果，完整日志在 {path}。",
        historyEmpty: "还没有更新记录。下次检查发现可升级的插件时会记在这里。",
        historyLoading: "读取中…",
        historyFailed: "读取更新记录失败：{reason}",
        historyUnavailable: "这个部署没有提供更新记录接口，记录只在日志里。",
        historyRefresh: "刷新",
        historyMore: "显示更早的记录（共 {n} 条）",
        historyCount: "{n} 条记录",
        historyClear: "清空记录",
        historyClearConfirm: "确认清空",
        historyCleared: "已清空 {n} 条记录",
        historyClearFailed: "清空失败：{reason}",
        actionUpdated: "已更新",
        actionFailed: "更新失败",
        actionWouldUpdate: "可升级（演练）",
        restartRequired: "需重启生效",
        rolledBack: "已回滚，仍是原版本",
        restartHistoryTitle: "重启记录",
        restartHistoryIntro: "本插件触发过的重启时间（重启发起时刻），记录文件：{path}",
        restartHistoryEmpty: "还没有重启记录。手动更新完成后、定时更新闲时或开发者测试触发重启时会记在这里。",
        restartHistoryLoading: "读取中…",
        restartHistoryFailed: "读取重启记录失败：{reason}",
        restartHistoryUnavailable: "这个部署没有提供重启记录接口。",
        restartHistoryRefresh: "刷新",
        restartHistoryCount: "{n} 条重启记录",
        restartHistoryMore: "显示更早的重启记录（共 {n} 条）",
        restartModeManual: "手动更新后",
        restartModeAuto: "闲时自动",
        restartModeTest: "开发者测试",
        restartStatusStarted: "已触发重启",
        restartStatusFailed: "重启启动失败",
        restartPluginsNone: "无特定插件",
        developerTitle: "开发者",
        developerIntro: "调试工具：重启测试与实时执行日志。",
        restartTest: "重启测试",
        restartTestConfirm: "再次点击确认重启",
        restartTesting: "正在触发重启…",
        restartTestHint: "不依赖更新，直接验证重启流程；点击后 DSH 将立即重启，并记入重启记录。",
        restartTestResult: "已发起重启测试，DSH 即将重启…",
        restartTestFailed: "重启测试失败：{reason}",
        showLiveLogs: "实时执行日志",
        hideLiveLogs: "收起实时日志",
        liveLogsIntro: "每 2 秒自动刷新，显示插件更新日志与重启 helper 日志（最新在前）。",
        liveLogsLoading: "读取日志中…",
        liveLogsEmpty: "暂无日志。",
        liveLogsFailed: "读取日志失败：{reason}",
        liveLogsRefresh: "立即刷新",
        liveLogsCount: "最近 {n} 条",
        liveLogsSourceUpdate: "更新",
        liveLogsSourceHelper: "重启",
      },
      en: {
        title: "Auto update",
        intro: "Keep the selected plugins on their newest release. Updates run through the plugin manager; a failed install rolls back.",
        navTitle: "Auto update",
        quickIntro: "See at a glance whether updates are available and update now.",
        quickTitle: "Quick update",
        checkingUpdates: "Checking for updates…",
        updatesFound: "{n} update(s) available",
        upToDate: "All plugins are up to date",
        updatesFailed: "Could not check for updates: {reason}",
        checkedAt: "Last checked: {time}",
        someErrors: "{n} plugin(s) could not be checked",
        updateNow: "Update now",
        updatingNow: "Updating…",
        recheck: "Recheck",
        closeSidebar: "Close sidebar",
        closeSidebarHint: "Close this quick panel and return to the conversation; click the sidebar entry again to reopen it",
        autoRestart: "Restart automatically after updates",
        autoRestartHint: "Only when an update needs a restart to apply: manual updates restart right after they finish; scheduled updates wait until no session is running (idle).",
        restartPendingAuto: "Waiting for an idle moment to restart ({n} plugin(s) need a restart)…",
        restartPendingManual: "Update finished; restarting automatically…",
        sidebarEntryTitle: "Auto update: {n} update(s) available",
        entryTitle: "Auto update",
        entryDesc: "Control where the entry appears and how it opens.",
        entryLocation: "Entry placement",
        entryLocationHint: "Keep at least one entry so the panel never becomes unreachable.",
        entryBoth: "Both",
        entrySidebarOnly: "Sidebar only",
        entrySettingsOnly: "Settings only",
        entryVisible: "The sidebar shortcut is visible.",
        entryHidden: "The shortcut is hidden. You can still open Auto update from here.",
        entryReadOnly: "This settings page is read-only.",
        entrySaving: "Saving…",
        entryFailed: "The setting was not saved. Please try again.",
        entryReset: "Reset",
        entryOpen: "Open Auto update",
        entryExpand: "Expand Auto update settings",
        entryCollapse: "Collapse Auto update settings",
        packages: "Plugins that may update",
        all: "Every updatable plugin",
        emptyAll: "No plugin has been installed from a registry yet.",
        emptyNone: "Every installed plugin is local or pinned, so none can update.",
        reasonLocal: "local install",
        reasonPinned: "pinned",
        reasonError: "has an error",
        summary: "{n} installed · {m} updatable",
        writeFailed: "Save failed: {reason}",
        writeRefused: "The host refused the write. Check the host log for the reason, then try again.",
        listFailed: "Could not read the installed plugins; refresh and try again.",
        loading: "Loading…",
        policies: "Version policy",
        checkNow: "Check now",
        checking: "Checking…",
        checked: "Checked",
        allowMajor: "Allow a new major version",
        allowPrerelease: "Allow prereleases (rc / beta)",
        dryRun: "Dry run (log only, install nothing)",
        enabled: "Enable automatic updates (scheduled checks)",
        enabledHint: "When off, nothing runs on a schedule; Check now still runs one cycle by hand.",
        scheduleMode: "Schedule mode",
        scheduleInterval: "Fixed interval (hours)",
        scheduleCron: "Custom crontab (5 fields)",
        cronExpr: "crontab expression",
        cronHint: "Five fields: minute hour day month weekday, in local time. For example 0 4 * * * = daily at 04:00, 0 */6 * * * = every six hours on the hour, 30 9 * * 1-5 = weekdays at 09:30.",
        cronInvalid: "Invalid crontab: {reason}",
        cronSaved: "crontab saved: {expr}, next check {next}.",
        intervalSaved: "Next check in {n} hours.",
        invalidInterval: "The interval must be a number of hours greater than 0.",
        save: "Save",
        readOnly: "Settings are read-only on this deployment.",
        unavailable: "The settings service does not serve this plugin's configuration yet; restart and try again.",
        stateLine: "Settings state: {status}",
        historyTitle: "Update history",
        historyIntro: "What the automatic updates did lately; the full log is at {path}.",
        historyEmpty: "No updates recorded yet. Anything a check changes shows up here.",
        historyLoading: "Loading…",
        historyFailed: "Could not read the update history: {reason}",
        historyUnavailable: "This deployment serves no update history; the log still has every cycle.",
        historyRefresh: "Refresh",
        historyMore: "Show older records ({n} in total)",
        historyCount: "{n} records",
        historyClear: "Clear history",
        historyClearConfirm: "Confirm clearing",
        historyCleared: "Cleared {n} records",
        historyClearFailed: "Clearing failed: {reason}",
        actionUpdated: "updated",
        actionFailed: "failed",
        actionWouldUpdate: "updatable (dry run)",
        restartRequired: "restart to apply",
        rolledBack: "rolled back, still the old version",
        restartHistoryTitle: "Restart history",
        restartHistoryIntro: "Restarts triggered by this plugin (time the restart was started); record file: {path}",
        restartHistoryEmpty: "No restarts recorded yet. A manual update finishing, an idle scheduled update, or the developer test restart will appear here.",
        restartHistoryLoading: "Loading…",
        restartHistoryFailed: "Could not read the restart history: {reason}",
        restartHistoryUnavailable: "This deployment serves no restart history route.",
        restartHistoryRefresh: "Refresh",
        restartHistoryCount: "{n} restart record(s)",
        restartHistoryMore: "Show older restarts ({n} in total)",
        restartModeManual: "After manual update",
        restartModeAuto: "Idle auto restart",
        restartModeTest: "Developer test",
        restartStatusStarted: "Restart started",
        restartStatusFailed: "Restart launch failed",
        restartPluginsNone: "No specific plugin",
        developerTitle: "Developer",
        developerIntro: "Diagnostics: restart test and live execution logs.",
        restartTest: "Test restart",
        restartTestConfirm: "Click again to confirm restart",
        restartTesting: "Starting restart…",
        restartTestHint: "Verify the restart path without waiting for an update; clicking restarts DSH immediately and records it in restart history.",
        restartTestResult: "Test restart requested; DSH is restarting…",
        restartTestFailed: "Restart test failed: {reason}",
        showLiveLogs: "Live execution logs",
        hideLiveLogs: "Hide live logs",
        liveLogsIntro: "Refreshes every 2 seconds with the update log and relaunch helper log (newest first).",
        liveLogsLoading: "Reading logs…",
        liveLogsEmpty: "No log entries yet.",
        liveLogsFailed: "Could not read the logs: {reason}",
        liveLogsRefresh: "Refresh now",
        liveLogsCount: "Last {n} entries",
        liveLogsSourceUpdate: "update",
        liveLogsSourceHelper: "restart",
      },
    }

    /** A dependency value that names a mutable range rather than a pin or a path. */
    function isFloatingSpec(spec) {
      const text = String(spec ?? "").trim()
      if (text === "") return false
      if (/^(link|file|workspace|portal|git|github|https?):/.test(text)) return false
      if (/^\.{1,2}\//.test(text) || text.startsWith("/") || text.startsWith("~/")) return false
      if (/^(npm|jsr):/.test(text)) return true
      return !/^=?v?\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(text)
    }

    /** Month and weekday names accepted in a crontab, matching the host half. */
    const CRON_MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
    const CRON_WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }

    /** Expand one crontab field into a sorted set of allowed values. */
    function parseCronField(text, spec) {
      const values = new Set()
      const stepSpec = spec.fold === undefined ? spec : { min: spec.min, max: spec.fold, name: spec.name, names: spec.names }
      const valueOf = (token, limits) => {
        const named = limits.names === undefined ? undefined : limits.names[String(token).toLowerCase()]
        if (named !== undefined) return named
        if (!/^\d+$/.test(token)) throw new Error(`${spec.name} "${token}" is not a number or a known name`)
        const value = Number(token)
        if (value < limits.min || value > limits.max) throw new Error(`${spec.name} ${value} is outside ${limits.min}-${limits.max}`)
        return value
      }
      for (const part of String(text).split(",")) {
        if (part === "") throw new Error(`${spec.name} has an empty list item`)
        const slash = part.indexOf("/")
        const base = slash === -1 ? part : part.slice(0, slash)
        const stepText = slash === -1 ? "1" : part.slice(slash + 1)
        if (!/^\d+$/.test(stepText) || Number(stepText) < 1) throw new Error(`${spec.name} step "${stepText}" must be a positive number`)
        const step = Number(stepText)
        let start
        let end
        if (base === "*") {
          start = spec.min
          end = spec.max
        } else if (base.includes("-")) {
          const pieces = base.split("-")
          if (pieces.length !== 2 || pieces[0] === "" || pieces[1] === "") throw new Error(`${spec.name} range "${base}" is malformed`)
          start = valueOf(pieces[0], stepSpec)
          end = valueOf(pieces[1], stepSpec)
          if (start > end) throw new Error(`${spec.name} range "${base}" runs backwards`)
        } else {
          start = valueOf(base, stepSpec)
          end = slash === -1 ? start : spec.max
        }
        for (let value = start; value <= end; value += step) values.add(spec.fold === undefined ? value : value % spec.fold)
      }
      if (values.size === 0) throw new Error(`${spec.name} allows no values`)
      return [...values].sort((left, right) => left - right)
    }

    /**
     * Parse a five-field crontab in local time (minute hour day month weekday)
     * the way host `lib/cron.js` does, and return the first matching minute
     * strictly after `after`. Throws an Error explaining an invalid field.
     */
    function cronNext(expression, after = new Date()) {
      const source = String(expression ?? "").trim().replace(/\s+/g, " ")
      if (source === "") throw new Error("crontab is empty")
      const fields = source.split(" ")
      if (fields.length !== 5) throw new Error(`crontab needs 5 fields (minute hour day-of-month month weekday), got ${fields.length}`)
      const minutes = parseCronField(fields[0], { name: "minute", min: 0, max: 59 })
      const hours = parseCronField(fields[1], { name: "hour", min: 0, max: 23 })
      const days = parseCronField(fields[2], { name: "day-of-month", min: 1, max: 31 })
      const months = parseCronField(fields[3], { name: "month", min: 1, max: 12, names: CRON_MONTHS })
      const weekdays = parseCronField(fields[4], { name: "weekday", min: 0, max: 7, fold: 7, names: CRON_WEEKDAYS })
      const domRestricted = fields[2] !== "*"
      const dowRestricted = fields[4] !== "*"
      const cursor = new Date(after.getTime())
      cursor.setSeconds(0, 0)
      cursor.setMinutes(cursor.getMinutes() + 1)
      const horizon = new Date(cursor.getTime())
      horizon.setFullYear(horizon.getFullYear() + 8)
      while (cursor.getTime() <= horizon.getTime()) {
        if (!months.includes(cursor.getMonth() + 1)) {
          cursor.setDate(1)
          cursor.setMonth(cursor.getMonth() + 1)
          cursor.setHours(0, 0, 0, 0)
          continue
        }
        const onDay = days.includes(cursor.getDate())
        const onWeekday = weekdays.includes(cursor.getDay())
        const dayAllowed = domRestricted && dowRestricted ? onDay || onWeekday : onDay && onWeekday
        if (!dayAllowed) {
          cursor.setDate(cursor.getDate() + 1)
          cursor.setHours(0, 0, 0, 0)
          continue
        }
        if (!hours.includes(cursor.getHours())) {
          cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
          continue
        }
        const minute = minutes.find((candidate) => candidate >= cursor.getMinutes())
        if (minute === undefined) {
          cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
          continue
        }
        cursor.setMinutes(minute, 0, 0)
        return new Date(cursor.getTime())
      }
      return null
    }

    /** Why a bundle cannot take part, or null when it can. */
    function blockReason(bundle) {
      if (bundle.error !== undefined) return "error"
      const source = String(bundle.source ?? "")
      if (/^(link|file|workspace|portal)/.test(source)) return "local"
      if (!isFloatingSpec(source)) return "pinned"
      return null
    }

    /**
     * Every bundle the profile installs, each with the reason it cannot update
     * (null when it can). Local and pinned installs stay visible, so the list
     * explains itself instead of looking empty.
     */
    function installedBundles(bundles) {
      return (Array.isArray(bundles) ? bundles : []).filter((bundle) => {
        if (bundle === null || typeof bundle !== "object") return false
        if (bundle.availability !== "profile") return false
        if (bundle.installed !== true) return false
        return typeof bundle.name === "string" && typeof bundle.version === "string"
      }).map((bundle) => ({ ...bundle, blocked: blockReason(bundle) }))
        .sort((left, right) => left.name.localeCompare(right.name))
    }

    /**
     * Read one remote answer: this deployment answers `{ ok, value }`, and a
     * refusal carries `{ ok: false, error }`. Anything else is a bug worth
     * surfacing rather than an empty list.
     */
    function listFromResponse(response) {
      if (response?.ok !== true) {
        const reason = response?.error?.message ?? response?.error?.code ?? "refused"
        throw new Error(String(reason))
      }
      return Array.isArray(response.value) ? response.value : []
    }

    /**
     * Arguments for DSH's typed `pluginManager.listBundles` remote. DSH 0.3
     * requires one argument object (`names` optional) and rejects a zero-argument
     * call with "expected 1 argument(s), got 0"; a bare `{}` asks for every bundle.
     */
    function buildBundlesRequest() {
      return [{}]
    }

    /** Message of an error or refusal, never the bare word "refused". */
    function errorMessage(error) {
      if (error === null || error === undefined) return ""
      if (typeof error === "string") return error.trim()
      const message = typeof error.message === "string" ? error.message.trim() : ""
      if (message !== "") return message
      return typeof error.code === "string" ? error.code.trim() : ""
    }

    /**
     * Turn a settings failure into the one line the panel shows.
     *
     * The settings remote reports every refused write as `settings/rejected`
     * and puts the real reason (which field, which plugin, which exception) in
     * `error.message`. Showing only `error.code` turned every distinct failure
     * into the same useless "保存失败：settings/rejected". Keep the code and the
     * message, the namespace and the cause when the host gave them, and fall
     * back to a readable hint only when the host sent no message at all.
     */
    function describeWriteError(error, fallbackText) {
      const fallback = typeof fallbackText === "string" && fallbackText !== "" ? fallbackText : undefined
      if (error === null || error === undefined) return fallback ?? "refused"
      if (typeof error === "string") return error.trim() !== "" ? error.trim() : (fallback ?? "refused")
      const code = typeof error.code === "string" ? error.code.trim() : ""
      const message = typeof error.message === "string" ? error.message.trim() : ""
      const ns = typeof error.ns === "string" ? error.ns.trim() : ""
      const causeMessage = error.cause instanceof Error
        ? errorMessage(error.cause)
        : typeof error.cause?.message === "string" ? error.cause.message.trim() : ""
      let text = ""
      if (code !== "" && message !== "" && message !== code) text = `${code}: ${message}`
      else if (message !== "") text = message
      else if (code !== "") text = code
      else if (fallback !== undefined) text = fallback
      else text = "refused"
      if (ns !== "" && !text.includes(ns)) text = `${text} [${ns}]`
      if (causeMessage !== "" && !text.includes(causeMessage)) text = `${text} (cause: ${causeMessage})`
      // A bare `settings/rejected` with no message at all is still a dead end
      // for the user; say what it means and where to look instead.
      if (text === "settings/rejected" || text === "refused") return fallback ?? text
      return text
    }

    /**
     * Persist one settings field through the typed settings remote and keep
     * the shared settings document (`configForms` mirror) in step.
     *
     * Why not only `form.set()`: DSH's `ConfigFormController.set()` is a thin
     * wrapper over this same remote call, but it reduces every refusal to
     * `false` and discards `response.error`. The refusal's `message` is where
     * the host says what was wrong (which field, which entry, which
     * exception), so the panel needs the structured answer to show it.
     *
     * The write is fenced with the official form snapshot's revision when it
     * has one, retried once after a mirror reload when the host reports a
     * revision conflict, and the accepted namespace view is folded into the
     * mirror so every other settings surface sees it at once.
     *
     * Returns `{ ok: true }` or `{ ok: false, reason }`. A thrown transport or
     * remote error is caught and turned into a readable reason, never left as
     * an unhandled rejection.
     */
    async function persistField(form, remote, mirror, namespace, field, value, fallbackText) {
      const fallback = typeof fallbackText === "string" && fallbackText !== "" ? fallbackText : "refused"
      const mutate = remote?.settings?.mutate
      if (typeof mutate !== "function") {
        // Older/newer host without the raw remote: fall back to the official
        // form controller, which owns its own transport.
        if (typeof form?.set === "function") {
          try {
            const accepted = await form.set(field, value)
            return accepted === true ? { ok: true } : { ok: false, reason: fallback }
          } catch (error) {
            return { ok: false, reason: describeWriteError(error, fallback) }
          }
        }
        return { ok: false, reason: fallback }
      }
      const revisionFromMirror = () => mirror?.getSnapshot?.()?.view?.namespaces?.find((row) => row?.ns === namespace)?.revision
      const revisionFromForm = () => form?.getSnapshot?.()?.revision
      const ops = [{ op: "set", path: [field], value }]
      let lastError
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const revision = attempt === 0
          ? (typeof revisionFromForm() === "number" ? revisionFromForm() : revisionFromMirror())
          : revisionFromMirror()
        let response
        try {
          response = await mutate.call(remote.settings, namespace, ops, revision)
        } catch (error) {
          // A transport-level throw has no structured code worth a retry here.
          return { ok: false, reason: describeWriteError(error, fallback) }
        }
        if (response?.ok === true) {
          try {
            mirror?.acceptView?.(response.value)
          } catch {
            /* a mirror that cannot fold the view still has a successful write */
          }
          return { ok: true }
        }
        lastError = response?.error
        const code = typeof lastError?.code === "string" ? lastError.code : ""
        const conflict = code === "settings/conflict" || code === "SETTINGS_CONFLICT"
        if (attempt === 0 && conflict) {
          try {
            await mirror?.load?.()
          } catch {
            /* retry with whatever revision the mirror still holds */
          }
          continue
        }
        break
      }
      return { ok: false, reason: describeWriteError(lastError, fallback) }
    }

    /** Document-relative route the host half answers with the history. */
    const HISTORY_ROUTE = "dsh-plugin-auto-update/history"
    /** Document-relative route the host half answers the quick update status on. */
    const STATUS_ROUTE = "dsh-plugin-auto-update/status"
    /** Restart timeline route. */
    const RESTARTS_ROUTE = "dsh-plugin-auto-update/restarts"
    /** Developer restart-test route (POST). */
    const RESTART_TEST_ROUTE = "dsh-plugin-auto-update/restart-test"
    /** Developer live execution logs route. */
    const LOGS_ROUTE = "dsh-plugin-auto-update/logs"
    /** Restart triggers shown in the restart history. */
    const RESTART_MODES = ["auto", "manual", "test"]

    /** Window event the settings panel fires when it started a check. */
    const CHECKED_EVENT = "dsh-auto-update:checked"

    /** The history actions the host stores. */
    const HISTORY_ACTIONS = ["updated", "failed", "would-update"]

    /** Whether a stored value is a record this page can show. */
    function isHistoryRecord(value) {
      return value !== null
        && typeof value === "object"
        && typeof value.at === "string"
        && typeof value.name === "string"
        && typeof value.from === "string"
        && typeof value.to === "string"
        && HISTORY_ACTIONS.includes(value.action)
    }

    /**
     * URLs worth trying for a host route, most likely first: the page's own
     * base (how every Host route is addressed in this app), then the document
     * origin, which differs when the shell serves the page from another place
     * than the web server that owns the route.
     */
    function routeUrls(route, base, origin, query = "") {
      const urls = []
      if (typeof base === "string" && base !== "") {
        try {
          urls.push(new URL(route + query, base).href)
        } catch {
          /* an opaque base names no route */
        }
      }
      if (typeof origin === "string" && /^https?:\/\//.test(origin)) {
        urls.push(`${origin.replace(/\/+$/, "")}/${route}${query}`)
      }
      return [...new Set(urls)]
    }

    /** URLs worth trying for the history route. */
    function historyUrls(base, origin) {
      return routeUrls(HISTORY_ROUTE, base, origin)
    }

    /** Where this page lives, as the route helpers need it. */
    function pageLocation() {
      const base = typeof document === "undefined" ? undefined : document.baseURI
      const origin = typeof location === "undefined" ? undefined : location.origin
      return { base, origin }
    }

    /**
     * Where a history request may go, in the order worth trying.
     *
     * A page served by the shell has a transport carrier whose `fetch` takes
     * the same document-relative paths as the app's own routes; a plain web
     * page has neither, so the route is resolved against its document base and
     * then against its origin. Trying all of them costs one failed request in
     * the cases where the first answer is wrong, and keeps the section working
     * on every carrier this app ships.
     */
    /**
     * A host function, bound to its owner before it is carried around.
     *
     * `window.fetch` refuses to run detached — calling it as a property of
     * another object is an "Illegal invocation" in every browser — and the
     * shell's carrier may make the same assumption about its `fetch`. Bind once
     * here, so a candidate can be called exactly like a plain function.
     */
    function boundMethod(owner, name) {
      const value = owner?.[name]
      return typeof value === "function" ? value.bind(owner) : undefined
    }

    function routeCandidates(route, options = {}) {
      const where = pageLocation()
      const transport = options.transport ?? globalThis.__DSH_TRANSPORT__
      const transportFetch = boundMethod(transport, "fetch")
      const fetchImpl = options.fetchImpl ?? boundMethod(globalThis, "fetch")
      const query = typeof options.query === "string" ? options.query : ""
      const candidates = []
      if (transportFetch !== undefined) candidates.push({ fetch: transportFetch, url: route + query })
      if (fetchImpl !== undefined) {
        for (const url of routeUrls(route, options.base ?? where.base, options.origin ?? where.origin, query)) {
          candidates.push({ fetch: fetchImpl, url })
        }
      }
      return candidates
    }

    function historyCandidates(options = {}) {
      return routeCandidates(HISTORY_ROUTE, options)
    }

    /** One request against every candidate until one answers a usable document. */
    async function requestRoute(route, method, options = {}) {
      const candidates = routeCandidates(route, options)
      if (candidates.length === 0) throw new Error("no page base")
      let lastError
      for (const candidate of candidates) {
        try {
          const response = await candidate.fetch(candidate.url, {
            method,
            headers: { accept: "application/json" },
            cache: "no-store",
          })
          if (response?.ok !== true) {
            lastError = new Error(`HTTP ${response?.status ?? "?"}`)
            continue
          }
          const body = await response.json()
          if (body?.ok !== true) {
            lastError = new Error(String(body?.error ?? "refused"))
            continue
          }
          return body
        } catch (error) {
          lastError = error
        }
      }
      throw lastError ?? new Error("refused")
    }

    /** One request against the history route. */
    async function requestHistory(method, options = {}) {
      return requestRoute(HISTORY_ROUTE, method, options)
    }

    /** Read the host's history document through the route in `index.js`. */
    async function readRemoteHistory(options = {}) {
      const body = await requestHistory("GET", options)
      return {
        records: (Array.isArray(body.records) ? body.records : []).filter(isHistoryRecord),
        historyPath: typeof body.historyPath === "string" ? body.historyPath : "",
      }
    }

    /** Delete every stored record through the same route. */
    async function clearRemoteHistory(options = {}) {
      const body = await requestHistory("DELETE", options)
      return typeof body.cleared === "number" ? body.cleared : 0
    }

    /** Whether a stored value is one available update the quick panels can show. */
    function isUpdateEntry(value) {
      return value !== null
        && typeof value === "object"
        && typeof value.name === "string"
        && typeof value.installed === "string"
        && typeof value.latest === "string"
    }

    /** Whether a stored value is one registry failure from the status route. */
    function isStatusError(value) {
      return value !== null
        && typeof value === "object"
        && typeof value.name === "string"
        && typeof value.reason === "string"
    }

    /**
     * Read the host's update status through the route in `index.js`.
     * `force` asks the host to skip its short cache and query the registry now.
     */
    async function readRemoteStatus(options = {}) {
      const query = options.force === true ? "?force=1" : ""
      const body = await requestRoute(STATUS_ROUTE, "GET", { ...options, query })
      const rawRestart = body.restart !== null && typeof body.restart === "object" ? body.restart : null
      return {
        checkedAt: typeof body.checkedAt === "string" ? body.checkedAt : "",
        updates: (Array.isArray(body.updates) ? body.updates : [])
          .filter(isUpdateEntry)
          .map((item) => ({ name: item.name, installed: item.installed, latest: item.latest })),
        errors: (Array.isArray(body.errors) ? body.errors : [])
          .filter(isStatusError)
          .map((item) => ({ name: item.name, reason: item.reason })),
        candidates: typeof body.candidates === "number" && Number.isFinite(body.candidates) ? body.candidates : 0,
        busy: body.busy === true,
        enabled: body.enabled === true,
        dryRun: body.dryRun === true,
        restart: rawRestart === null
          ? null
          : {
              mode: rawRestart.mode === "manual" ? "manual" : "auto",
              plugins: (Array.isArray(rawRestart.plugins) ? rawRestart.plugins : []).filter((name) => typeof name === "string"),
              waiting: rawRestart.waiting === true,
            },
      }
    }

    /** The records this page lists: newest first, capped unless `limit` is Infinity. */
    function historyRows(records, limit = 10) {
      const valid = (Array.isArray(records) ? records : []).filter(isHistoryRecord)
      const newestFirst = valid.slice().reverse()
      if (!Number.isFinite(limit)) return newestFirst
      return newestFirst.slice(0, Math.max(0, limit))
    }

    /** Whether a stored value is one restart record this page can show. */
    function isRestartRecord(value) {
      return value !== null
        && typeof value === "object"
        && typeof value.at === "string"
        && RESTART_MODES.includes(value.mode)
        && Array.isArray(value.plugins)
        && value.plugins.every((name) => typeof name === "string")
        && (value.status === "started" || value.status === "failed")
    }

    /** Restart records newest first, capped when requested. */
    function restartRows(records, limit = 50) {
      const valid = (Array.isArray(records) ? records : []).filter(isRestartRecord)
      const newestFirst = valid.slice().reverse()
      if (!Number.isFinite(limit)) return newestFirst
      return newestFirst.slice(0, Math.max(0, limit))
    }

    /** Dictionary key for one restart trigger. */
    function restartModeLabelKey(mode) {
      if (mode === "manual") return "restartModeManual"
      if (mode === "test") return "restartModeTest"
      return "restartModeAuto"
    }

    /** Whether a stored value is one live-log line. */
    function isRuntimeLogEntry(value) {
      return value !== null
        && typeof value === "object"
        && typeof value.text === "string"
        && (value.source === "update" || value.source === "helper")
    }

    /** Read the host's persisted restart timeline. */
    async function readRemoteRestarts(options = {}) {
      const body = await requestRoute(RESTARTS_ROUTE, "GET", options)
      return {
        records: (Array.isArray(body.records) ? body.records : []).filter(isRestartRecord),
        historyPath: typeof body.historyPath === "string" ? body.historyPath : "",
      }
    }

    /** Developer button: ask the host to run one immediate restart test. */
    async function triggerRestartTest(options = {}) {
      const body = await requestRoute(RESTART_TEST_ROUTE, "POST", options)
      const result = body.result !== null && typeof body.result === "object" ? body.result : { ok: true }
      return { ok: result.ok !== false, ...(typeof result.error === "string" ? { error: result.error } : {}) }
    }

    /** Developer live logs: newest-first tail of update log + helper log. */
    async function readRemoteLogs(options = {}) {
      const lines = Number.isFinite(Number(options.lines)) ? Math.max(1, Math.min(500, Math.trunc(Number(options.lines)))) : 120
      const body = await requestRoute(LOGS_ROUTE, "GET", { ...options, query: `?lines=${lines}` })
      return {
        entries: (Array.isArray(body.entries) ? body.entries : [])
          .filter(isRuntimeLogEntry)
          .map((entry) => ({ at: typeof entry.at === "string" ? entry.at : "", source: entry.source, text: entry.text })),
        files: body.files !== null && typeof body.files === "object" ? body.files : {},
      }
    }

    /** Dictionary key for one record's state. */
    function actionLabelKey(action) {
      if (action === "updated") return "actionUpdated"
      if (action === "failed") return "actionFailed"
      return "actionWouldUpdate"
    }

    /** Which theme token family the state chip uses. */
    function actionTone(action) {
      if (action === "updated") return "success"
      if (action === "failed") return "danger"
      return "neutral"
    }

    /** Local date and time for a stored ISO instant. */
    function formatRecordTime(value, localeTag) {
      const at = new Date(String(value ?? ""))
      if (Number.isNaN(at.getTime())) return String(value ?? "")
      try {
        return new Intl.DateTimeFormat(localeTag === "" ? undefined : localeTag, {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }).format(at)
      } catch {
        return at.toISOString().slice(0, 16).replace("T", " ")
      }
    }

    /** Install the section's stylesheet once per document. */
    function installStyles() {
      if (typeof document === "undefined") return () => {}
      const existing = document.querySelector(`style[data-plugin-css=${JSON.stringify(CSS_ID)}]`)
      if (existing !== null) return () => {}
      const tag = document.createElement("style")
      tag.dataset.plugin = BUNDLE
      tag.dataset.pluginCss = CSS_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => tag.remove()
    }

    /**
     * Mount the plugin page section.
     * @param ctx - the browser plugin context.
     */
    function apply(ctx) {
      const css = installStyles()
      ctx.effect(() => css, "auto-update: section styles")

      // The app's locale service owns the language; registering here keeps the
      // section in step with Settings → General rather than the window language.
      ctx.effect(() => ctx.locale.register(NS, DICTS), "auto-update: dictionaries")
      const t = ctx.locale.bind(NS)

      const form = ctx.configForms.get(NAMESPACE)

      /** Re-render when the active language — or a late dictionary — changes. */
      const useLocale = () => React.useSyncExternalStore(
        (listener) => ctx.locale.subscribe(listener),
        () => ctx.locale.getSnapshot().revision,
      )

      const useForm = () => React.useSyncExternalStore(
        (listener) => form.subscribe(listener),
        () => form.getSnapshot(),
      )

      /** The shared settings document: holds the revision a write needs. */
      const mirror = ctx.configForms.describe?.()

      /**
       * Tell the history section below that a check just started or finished.
       * The two sections are separate registrations with no shared state, so a
       * window event is the channel between them.
       */
      const announceCheck = () => {
        try {
          if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return
          window.dispatchEvent(new Event(CHECKED_EVENT))
        } catch {
          /* an announcement that cannot be made changes nothing */
        }
      }

      /** The updatable bundles, read once per mount from the manager's remote. */
      const useUpdatableBundles = (token, enabled) => {
        const [state, setState] = React.useState({ status: "loading", bundles: [] })
        React.useEffect(() => {
          if (!enabled) return undefined
          let alive = true
          const read = () => {
            Promise.resolve()
              // DSH 0.3's typed remote API expects one argument object; an
              // absent options argument fails with "expected 1 argument(s), got 0".
              .then(() => ctx.remote.pluginManager.listBundles(...buildBundlesRequest()))
              .then((response) => {
                if (alive) setState({ status: "ready", bundles: installedBundles(listFromResponse(response)) })
              })
              .catch((error) => {
                if (alive) setState({ status: "failed", bundles: [], error: String(error?.message ?? error) })
              })
          }
          read()
          return () => {
            alive = false
          }
        }, [token, enabled])
        return state
      }

      /**
       * Shared status store for the sidebar quick window, its badge and the
       * settings page. One route read feeds all of them; `markUpdating` polls
       * after "Update now" until the host finishes the manual cycle.
       */
      const quickStore = (() => {
        let state = { status: "idle", checkedAt: "", updates: [], errors: [], candidates: 0, busy: false, updating: false, error: "", restart: null }
        const listeners = new Set()
        let inflight = null
        let pollTimer
        const publish = (patch) => {
          state = { ...state, ...patch }
          for (const listener of [...listeners]) {
            try {
              listener()
            } catch {
              /* a broken subscriber must not stop the store */
            }
          }
        }
        const load = (force = false) => {
          if (inflight !== null) return inflight
          publish({ status: "loading", error: "" })
          inflight = Promise.resolve()
            .then(() => readRemoteStatus({ force: force === true }))
            .then((value) => {
              publish({
                status: "ready",
                checkedAt: value.checkedAt,
                updates: value.updates,
                errors: value.errors,
                candidates: value.candidates,
                busy: value.busy,
                restart: value.restart,
                error: "",
              })
              return value
            })
            .catch((error) => {
              publish({ status: "failed", error: describeWriteError(error, String(error?.message ?? error)) })
              throw error
            })
            .finally(() => {
              inflight = null
            })
          return inflight
        }
        const ensureLoaded = () => {
          if (state.status === "idle" || state.status === "failed") load(false).catch(() => {})
        }
        /**
         * After the trigger write starts a manual cycle, poll until the host
         * stops answering busy, then announce the result so the history
         * section refreshes too. Bounded so a lost request cannot poll forever.
         */
        const watchUpdate = () => {
          clearTimeout(pollTimer)
          let attempts = 0
          let sawBusy = false
          const step = () => {
            pollTimer = setTimeout(() => {
              attempts += 1
              Promise.resolve()
                .then(() => readRemoteStatus({ force: false }))
                .then((value) => {
                  publish({
                    status: "ready",
                    checkedAt: value.checkedAt,
                    updates: value.updates,
                    errors: value.errors,
                    candidates: value.candidates,
                    busy: value.busy,
                    restart: value.restart,
                    error: "",
                  })
                  if (value.busy === true) sawBusy = true
                  // Give a just-written trigger a moment to make the host busy
                  // before accepting the first "not busy" answer as finished.
                  if (value.busy !== true && !sawBusy && attempts < 3) {
                    step()
                    return
                  }
                  if (value.busy === true && attempts < 100) {
                    step()
                    return
                  }
                  publish({ updating: false })
                  announceCheck()
                })
                .catch(() => {
                  if (attempts < 20) {
                    step()
                    return
                  }
                  publish({ updating: false })
                })
            }, attempts === 0 ? 900 : 1500)
            pollTimer.unref?.()
          }
          step()
        }
        return {
          subscribe: (listener) => {
            listeners.add(listener)
            return () => {
              listeners.delete(listener)
            }
          },
          getSnapshot: () => state,
          load,
          ensureLoaded,
          markUpdating: () => {
            clearTimeout(pollTimer)
            publish({ updating: true })
            watchUpdate()
          },
          dispose: () => {
            clearTimeout(pollTimer)
            listeners.clear()
          },
        }
      })()

      const useQuick = () => React.useSyncExternalStore(quickStore.subscribe, quickStore.getSnapshot)

      let layout = null
      try {
        layout = ctx.get?.("layout") ?? null
      } catch {
        layout = null
      }
      try {
        ctx.inject?.(["layout"], (scoped) => {
          layout = scoped?.layout ?? layout
        })
      } catch {
        /* the quick panel still renders without the layout service */
      }

      /**
       * Close only the open sidebar quick panel and return to the conversation.
       * The sidebar entry itself stays registered, so clicking that entry again
       * reopens the quick panel; Settings is never required.
       */
      const closeSidebar = () => {
        try {
          const current = layout ?? ctx.get?.("layout")
          if (typeof current?.selectPanel === "function") current.selectPanel(null)
        } catch {
          /* leaving the panel is best-effort */
        }
      }

      /**
       * "打开插件自动更新" in the settings entry card: leave the settings
       * dialog (when the host passes its close affordance) and show our main
       * panel, which stays registered even when the sidebar icon is hidden.
       */
      const openQuickPanel = (close) => {
        try {
          if (typeof close === "function") close()
        } catch {
          /* closing settings is best-effort */
        }
        try {
          const current = layout ?? ctx.get?.("layout")
          if (typeof current?.selectPanel === "function") current.selectPanel(PANEL_ID)
        } catch {
          /* opening the panel is best-effort */
        }
      }

      // Entry placement: the sidebar icon is registered only for "both" and
      // "sidebar"; the main panel stays registered for all three values so the
      // settings card's "打开插件自动更新" button works for "both"/"settings".
      let sidebarRowRegistered = null
      let sidebarSlotReady = false
      let sidebarDisposed = false
      const applySidebarEntry = (explicit) => {
        if (!sidebarSlotReady || sidebarDisposed) return
        const raw = typeof explicit === "string" ? explicit : form.getSnapshot()?.value?.entryLocation
        const visible = normalizeEntryLocation(raw) !== "settings"
        if (visible && sidebarRowRegistered === null) {
          sidebarRowRegistered = ctx.slots.register({
            name: "sidebar.panellist",
            id: PANEL_ID,
            order: 25,
            label: () => t("navTitle"),
          }, AutoUpdateSidebarIcon)
        } else if (!visible && sidebarRowRegistered !== null) {
          const stop = sidebarRowRegistered
          sidebarRowRegistered = null
          try {
            const current = layout ?? ctx.get?.("layout")
            if (current?.panelInfo?.getSnapshot?.().activePanelId === PANEL_ID && typeof current.selectPanel === "function") {
              current.selectPanel(null)
            }
          } catch {
            /* leaving the panel is best-effort */
          }
          if (typeof stop === "function") stop()
        }
      }
      /** Persist the entry placement and apply the accepted value right away. */
      const writeEntryLocation = (next) => {
        return persistField(form, ctx.remote, mirror, NAMESPACE, "entryLocation", next, t("writeRefused"))
          .then((result) => {
            if (result.ok === true) applySidebarEntry(next)
            return result
          })
      }

      /** Persist the manual trigger; a successful write starts one host cycle. */
      const runUpdateNow = () => {
        const result = persistField(form, ctx.remote, mirror, NAMESPACE, "trigger", Date.now(), t("writeRefused"))
        return result.then((outcome) => {
          if (outcome.ok) {
            announceCheck()
            quickStore.markUpdating()
          }
          return outcome
        })
      }

      /** Small monochrome refresh glyph shared by the sidebar and settings entries. */
      function UpdateIcon({ size = 20 }) {
        return jsxs("svg", {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.8,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
          children: [
            jsx("path", { d: "M20.5 12a8.5 8.5 0 1 1-2.49-6.01" }),
            jsx("path", { d: "M20.5 4v5h-5" }),
          ],
        })
      }

      /**
       * The quick window shown in the sidebar main panel and at the top of the
       * new settings section: available updates, "Update now", "Recheck", and
       * the sidebar close / reopen control.
       */
      function AutoUpdateQuickPanel({ variant = "panel" }) {
        useLocale()
        const state = useQuick()
        const snapshot = useForm()
        const [write, setWrite] = React.useState(null)
        React.useEffect(() => {
          // Every time the quick panel or the settings section is opened, check
          // the registry fresh instead of showing whatever was cached when the
          // sidebar icon first mounted. Plugins may have been updated elsewhere
          // meanwhile, so the old list would keep offering an update.
          quickStore.load(true).catch(() => {})
        }, [])
        const value = snapshot?.value ?? {}
        const unavailable = snapshot?.status === "unavailable"
        const writable = snapshot?.writable !== false && !unavailable
        const locale = ctx.locale.getSnapshot()
        const localeTag = typeof locale?.active === "string" ? locale.active : undefined
        const updates = state.updates
        const errors = state.errors
        const loading = state.status === "loading" || state.status === "idle"
        const failed = state.status === "failed"
        const updating = state.updating === true || state.busy === true
        const checkedTime = state.checkedAt === "" ? "" : formatRecordTime(state.checkedAt, localeTag)

        const summary = failed
          ? t("updatesFailed", { reason: state.error })
          : updating
            ? t("updatingNow")
            : loading
              ? t("checkingUpdates")
              : updates.length > 0
                ? t("updatesFound", { n: updates.length })
                : t("upToDate")

        const startUpdate = () => {
          setWrite(null)
          Promise.resolve()
            .then(() => runUpdateNow())
            .then((result) => {
              if (result.ok !== true) setWrite(result)
            })
            .catch((error) => setWrite({ ok: false, reason: describeWriteError(error, t("writeRefused")) }))
        }
        const recheck = () => {
          setWrite(null)
          Promise.resolve()
            .then(() => quickStore.load(true))
            .catch(() => {})
        }
        const toggleAutoRestart = (next) => {
          setWrite(null)
          Promise.resolve()
            .then(() => persistField(form, ctx.remote, mirror, NAMESPACE, "autoRestart", next, t("writeRefused")))
            .then((result) => {
              if (result.ok !== true) setWrite(result)
            })
            .catch((error) => setWrite({ ok: false, reason: describeWriteError(error, t("writeRefused")) }))
        }

        const card = jsxs("div", {
          className: "dshAutoUpdateQuickCard",
          "data-auto-update-status": failed ? "failed" : updating ? "busy" : loading ? "loading" : updates.length > 0 ? "updates" : "current",
          children: [
            jsxs("div", { className: "dshAutoUpdateQuickHead", children: [
              jsx("span", { className: "dshAutoUpdateQuickSummary", "data-auto-update-summary": true, children: summary }),
              !loading && !failed && !updating && updates.length > 0
                ? jsx("span", { className: "dshAutoUpdateState", "data-tone": "success", children: t("updatesFound", { n: updates.length }) })
                : null,
            ] }),
            checkedTime === ""
              ? null
              : jsx("span", { className: "dshAutoUpdateSub", "data-auto-update-checked-at": true, children: t("checkedAt", { time: checkedTime }) }),
            updates.length > 0
              ? jsx("ul", { className: "dshAutoUpdateList", "data-auto-update-updates": true, children: updates.map((item) => jsxs("li", { className: "dshAutoUpdateQuickItem", children: [
                  jsx("span", { className: "dshAutoUpdateName", children: item.name }),
                  jsx("span", { className: "dshAutoUpdateVersion", children: `${item.installed} → ${item.latest}` }),
                ] }, `${item.name}-${item.latest}`)) })
              : null,
            errors.length > 0
              ? jsx("p", {
                  className: "dshAutoUpdateEmpty",
                  "data-auto-update-errors": errors.length,
                  title: errors.map((item) => `${item.name}: ${item.reason}`).join("\n"),
                  children: t("someErrors", { n: errors.length }),
                })
              : null,
            state.restart === null || state.restart === undefined
              ? null
              : jsx("p", {
                  className: "dshAutoUpdateSub",
                  "data-auto-update-restart-pending": state.restart.mode,
                  children: state.restart.mode === "manual"
                    ? t("restartPendingManual")
                    : t("restartPendingAuto", { n: state.restart.plugins.length }),
                }),
            write !== null && write.ok === false
              ? jsx("p", { className: "dshAutoUpdateEmpty", "data-auto-update-quick-write": "failed", children: t("writeFailed", { reason: String(write.reason) }) })
              : null,
            unavailable ? jsx("p", { className: "dshAutoUpdateHint", children: t("unavailable") }) : null,
            !writable ? jsx("p", { className: "dshAutoUpdateHint", children: t("readOnly") }) : null,
          ],
        })

        const actions = jsxs("div", {
          className: "dshAutoUpdateQuickActions",
          children: [
            jsx("button", {
              type: "button",
              className: "dshAutoUpdateAction dshAutoUpdatePrimary",
              "data-auto-update-update-now": true,
              disabled: !writable || updating,
              onClick: startUpdate,
              children: updating ? t("updatingNow") : t("updateNow"),
            }),
            jsx("button", {
              type: "button",
              className: "dshAutoUpdateAction",
              "data-auto-update-recheck": true,
              disabled: loading || updating,
              onClick: recheck,
              children: t("recheck"),
            }),
          ],
        })

        const autoRestartRow = jsxs("div", {
          className: "dshAutoUpdateGroup",
          "data-auto-update-auto-restart-row": true,
          children: [
            jsxs("div", { className: "dshAutoUpdateRow", children: [
              jsxs("div", { children: [
                jsx("label", {
                  htmlFor: `dsh-auto-update-auto-restart-${variant}`,
                  className: "dshAutoUpdateLabel",
                  children: t("autoRestart"),
                }),
                jsx("p", { className: "dshAutoUpdateSub", children: t("autoRestartHint") }),
              ] }),
              jsx("input", {
                id: `dsh-auto-update-auto-restart-${variant}`,
                type: "checkbox",
                "data-auto-update-auto-restart": true,
                checked: value.autoRestart === true,
                disabled: !writable,
                onChange: (event) => toggleAutoRestart(event.target.checked === true),
              }),
            ] }),
          ],
        })

        return jsxs("section", {
          className: "dshAutoUpdate",
          "data-plugin-auto-update-quick": variant,
          children: [
            jsx("h4", { className: "dshAutoUpdateTitle", children: t("quickTitle") }),
            jsx("p", { className: "dshAutoUpdateHint", children: t("quickIntro") }),
            jsxs("div", { className: "dshAutoUpdateQuick", children: [card, actions] }),
            autoRestartRow,
          ],
        })
      }

      /** The sidebar row icon, with a small badge counting available updates. */
      function AutoUpdateSidebarIcon(owner = {}) {
        useLocale()
        const state = useQuick()
        const size = Number(owner?.size) > 0 ? Number(owner.size) : 20
        React.useEffect(() => {
          quickStore.ensureLoaded()
        }, [])
        const title = state.updates.length > 0 ? t("sidebarEntryTitle", { n: state.updates.length }) : t("navTitle")
        return jsxs("span", {
          className: "dshAutoUpdateSidebarIcon",
          "data-auto-update-sidebar-icon": true,
          title,
          style: { width: size, height: size },
          children: [
            jsx(UpdateIcon, { size }),
            state.updates.length > 0
              ? jsx("span", {
                  className: "dshAutoUpdateBadge",
                  "data-auto-update-badge": state.updates.length,
                  children: state.updates.length > 99 ? "99+" : String(state.updates.length),
                })
              : null,
          ],
        })
      }

      /**
       * Main-panel page opened from the sidebar row. It shows exactly the same
       * content as the settings page (entry placement card, quick update
       * section, full settings form, update history); only the entry card's
       * primary button differs — "关闭侧栏" here, "打开插件自动更新" in Settings.
       */
      function AutoUpdatePanel() {
        return jsx("div", {
          className: "dshAutoUpdatePanel",
          "data-plugin-auto-update-panel": true,
          children: jsxs("div", {
            className: "dshAutoUpdatePanelInner",
            children: [
              jsx(AutoUpdateEntryCard, { variant: "panel" }),
              jsx(AutoUpdateQuickPanel, { variant: "panel" }),
              jsx(AutoUpdateSection, { alwaysShow: true }),
              jsx(AutoUpdateHistorySection, { alwaysShow: true }),
              jsx(AutoUpdateRestartHistorySection, { alwaysShow: true }),
              jsx(AutoUpdateDeveloperSection, { alwaysShow: true }),
            ],
          }),
        })
      }

      /**
       * The "入口展示位置" card, modelled on the MCP Connector card:
       * both / sidebar only / settings only, never zero entries; the footer
       * states whether the sidebar shortcut is visible and offers Reset plus
       * the variant's primary action: Settings → "打开插件自动更新" (hidden
       * for sidebar-only), sidebar panel → "关闭侧栏" (close and return).
       */
      function AutoUpdateEntryCard({ variant = "settings", close } = {}) {
        useLocale()
        const snapshot = useForm()
        const [open, setOpen] = React.useState(true)
        const [saving, setSaving] = React.useState(false)
        const [failed, setFailed] = React.useState(false)
        const location = normalizeEntryLocation(snapshot?.value?.entryLocation)
        const visible = location !== "settings"
        const quickOpen = location !== "sidebar"
        const settingsCard = variant === "settings"
        const writable = snapshot?.writable !== false && snapshot?.status !== "unavailable"
        const overridden = location !== DEFAULT_ENTRY_LOCATION
        const options = [
          { value: "both", label: t("entryBoth") },
          { value: "sidebar", label: t("entrySidebarOnly") },
          { value: "settings", label: t("entrySettingsOnly") },
        ]
        const persistLocation = (next) => {
          if (saving || next === location || !writable) return
          setSaving(true)
          setFailed(false)
          Promise.resolve()
            .then(() => writeEntryLocation(next))
            .then((result) => {
              if (result.ok !== true) setFailed(true)
            })
            .catch(() => setFailed(true))
            .finally(() => setSaving(false))
        }
        const reset = () => persistLocation(DEFAULT_ENTRY_LOCATION)

        return jsx("ul", {
          className: "dshAutoUpdateEntryList",
          children: jsxs("li", {
            className: "dshAutoUpdateEntryCard",
            "data-open": open ? "true" : "false",
            "data-auto-update-entry": location,
            children: [
              jsxs("button", {
                type: "button",
                className: "dshAutoUpdateEntryHeader",
                "aria-expanded": open,
                "aria-label": open ? t("entryCollapse") : t("entryExpand"),
                onClick: () => setOpen(!open),
                children: [
                  jsxs("span", {
                    className: "dshAutoUpdateEntryHeadText",
                    children: [
                      jsx("span", { className: "dshAutoUpdateEntryName", children: t("entryTitle") }),
                      jsx("span", { className: "dshAutoUpdateEntryDescription", children: t("entryDesc") }),
                    ],
                  }),
                  jsx("span", { className: "dshAutoUpdateEntryChevron", "aria-hidden": true, children: "⌄" }),
                ],
              }),
              open
                ? jsxs("div", {
                    className: "dshAutoUpdateEntryBody",
                    children: [
                      jsxs("div", {
                        className: "dshAutoUpdateEntryRow",
                        children: [
                          jsxs("div", {
                            children: [
                              jsx("span", { className: "dshAutoUpdateEntryLabel", children: t("entryLocation") }),
                              jsx("span", { className: "dshAutoUpdateEntryHint", children: t("entryLocationHint") }),
                            ],
                          }),
                          jsx("div", {
                            className: "dshAutoUpdateEntrySegments",
                            role: "radiogroup",
                            "aria-label": t("entryLocation"),
                            children: options.map((option) => jsx("button", {
                              type: "button",
                              className: "dshAutoUpdateEntrySegment",
                              role: "radio",
                              "aria-checked": location === option.value,
                              "data-active": location === option.value ? "true" : "false",
                              "data-auto-update-entry-option": option.value,
                              disabled: !writable || saving,
                              onClick: () => persistLocation(option.value),
                              children: option.label,
                            }, option.value)),
                          }),
                        ],
                      }),
                      jsxs("div", {
                        className: "dshAutoUpdateEntryFooter",
                        children: [
                          jsx("p", {
                            className: "dshAutoUpdateEntryState",
                            "data-tone": failed ? "error" : "normal",
                            "data-auto-update-entry-state": true,
                            role: failed ? "alert" : "status",
                            children: failed
                              ? t("entryFailed")
                              : saving
                                ? t("entrySaving")
                                : !writable
                                  ? t("entryReadOnly")
                                  : visible
                                    ? t("entryVisible")
                                    : t("entryHidden"),
                          }),
                          jsx("button", {
                            type: "button",
                            className: "dshAutoUpdateEntryButton",
                            "data-auto-update-entry-reset": true,
                            disabled: !writable || saving || !overridden,
                            onClick: reset,
                            children: t("entryReset"),
                          }),
                          settingsCard
                            ? (quickOpen
                                ? jsx("button", {
                                    type: "button",
                                    className: "dshAutoUpdateEntryButton",
                                    "data-primary": true,
                                    "data-auto-update-entry-open": true,
                                    onClick: () => openQuickPanel(close),
                                    children: t("entryOpen"),
                                  })
                                : null)
                            : jsx("button", {
                                type: "button",
                                className: "dshAutoUpdateEntryButton",
                                "data-primary": true,
                                "data-auto-update-entry-close": true,
                                title: t("closeSidebarHint"),
                                onClick: closeSidebar,
                                children: t("closeSidebar"),
                              }),
                        ],
                      }),
                    ],
                  })
                : null,
            ],
          }),
        })
      }

      /** Settings → 插件自动更新: entry card + quick panel + the full form + history. */
      function AutoUpdateSettingsSection(ownerProps = {}) {
        return jsxs("div", {
          className: "dshAutoUpdateSettings",
          "data-plugin-auto-update-settings": true,
          children: [
            jsx(AutoUpdateEntryCard, { variant: "settings", close: ownerProps?.close }),
            jsx(AutoUpdateQuickPanel, { variant: "settings" }),
            jsx(AutoUpdateSection, { alwaysShow: true }),
            jsx(AutoUpdateHistorySection, { alwaysShow: true }),
            jsx(AutoUpdateRestartHistorySection, { alwaysShow: true }),
            jsx(AutoUpdateDeveloperSection, { alwaysShow: true }),
          ],
        })
      }

      /** Icon for the settings navigation row. */
      function AutoUpdateSettingsIcon(owner = {}) {
        return jsx("span", {
          className: "dshAutoUpdateSettingsIcon",
          style: { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, color: "var(--dsw-alias-label-primary,#1d2129)" },
          children: jsx(UpdateIcon, { size: owner?.size ?? 18 }),
        })
      }

      /** One section on this bundle's page; other subjects get nothing (unless the settings page passes alwaysShow). */
      function AutoUpdateSection({ subject, alwaysShow = false } = {}) {
        const snapshot = useForm()
        const [write, setWrite] = React.useState(null)
        const [checking, setChecking] = React.useState(0)
        const [refreshToken, setRefreshToken] = React.useState(0)
        /** The two look-again timers the check button starts; cleared on unmount. */
        const timers = React.useRef([])
        // This section is injected into every bundle's page, so it keeps the
        // same hooks on all of them and only does its work for its own package.
        const ours = alwaysShow === true
          || (subject !== undefined
          && subject !== null
          && subject.kind === "bundle"
          && subject.pkg?.name === BUNDLE)
        const bundles = useUpdatableBundles(refreshToken, ours)
        useLocale()
        const value = snapshot?.value ?? {}
        /** The schedule fields: the crontab being edited, the interval being edited, and any note from the last save. */
        const savedCron = typeof value.cron === "string" ? value.cron.trim() : ""
        const [scheduleMode, setScheduleMode] = React.useState(savedCron === "" ? "interval" : "cron")
        const [cronDraft, setCronDraft] = React.useState(savedCron)
        const [cronError, setCronError] = React.useState("")
        const [cronSaved, setCronSaved] = React.useState("")
        const [intervalDraft, setIntervalDraft] = React.useState(String(Number(value.intervalHours ?? 6)))
        const [intervalNote, setIntervalNote] = React.useState("")
        React.useEffect(() => () => {
          for (const timer of timers.current) clearTimeout(timer)
          timers.current = []
        }, [])
        // A schedule edited elsewhere (another tab or the profile patch) is
        // reflected when the settings document changes.
        React.useEffect(() => {
          setScheduleMode(savedCron === "" ? "interval" : "cron")
          setCronDraft(savedCron)
        }, [savedCron])
        React.useEffect(() => {
          setIntervalDraft(String(Number(value.intervalHours ?? 6)))
        }, [value.intervalHours])
        if (!ours) return null

        const updatable = bundles.bundles.filter((bundle) => bundle.blocked === null)
        const unavailable = snapshot?.status === "unavailable"
        const writable = snapshot?.writable !== false && !unavailable
        const locale = ctx.locale.getSnapshot()
        const localeTag = typeof locale?.active === "string" ? locale.active : undefined
        const packages = Array.isArray(value.packages) ? value.packages : ["*"]
        const everything = packages.includes("*")
        const selected = (name) => everything || packages.includes(name)
        /**
         * Write one field through the settings remote with the official form's
         * revision fence, readable refusal reasons and a mirror reload on a
         * stale revision. `form.set` is only the fallback when the host has no
         * raw remote, because it discards the host's error message.
         */
        const persist = async (field, value) => {
          return persistField(form, ctx.remote, mirror, NAMESPACE, field, value, t("writeRefused"))
        }

        /** Show a failed save in the panel; thrown errors keep their message. */
        const reportFailure = (error) => {
          setWrite({ ok: false, reason: describeWriteError(error, t("writeRefused")) })
        }

        const set = (field, next) => {
          if (!writable) {
            setWrite({ ok: false, reason: "read-only" })
            return
          }
          return persist(field, next).then((result) => setWrite(result))
        }
        const writePackages = (names) => set("packages", names)

        /** Validate the crontab locally, then persist it; a syntax error never leaves the page. */
        const saveCron = () => {
          const expression = cronDraft.trim().replace(/\s+/g, " ")
          let next
          try {
            next = cronNext(expression, new Date())
          } catch (error) {
            setCronError(String(error?.message ?? error))
            setCronSaved("")
            return
          }
          setCronError("")
          return persist("cron", expression).then((result) => {
            if (result.ok) {
              const at = next === null ? "" : formatRecordTime(next.toISOString(), localeTag)
              setCronSaved(t("cronSaved", { expr: expression, next: at === "" ? "—" : at }))
              return
            }
            setWrite(result)
          })
        }
        /** Choosing the interval mode clears any stored crontab; saving writes intervalHours. */
        const chooseInterval = () => {
          setScheduleMode("interval")
          setCronError("")
          setCronSaved("")
          setIntervalNote("")
          if (savedCron !== "") set("cron", "")
        }
        const saveInterval = () => {
          const hours = Number(intervalDraft)
          if (!Number.isFinite(hours) || hours <= 0) {
            setIntervalNote(t("invalidInterval"))
            return
          }
          Promise.resolve()
            .then(() => persist("intervalHours", hours))
            .then((result) => {
              if (result.ok) {
                setIntervalNote(t("intervalSaved", { n: hours }))
                return
              }
              setWrite(result)
            })
            .catch(reportFailure)
        }

        /** Checking "all" stores the wildcard; unchecking stores an empty allowlist. */
        const onAll = (checked) => writePackages(checked ? ["*"] : [])
        /** A single toggle keeps the explicit list when the wildcard was not in play. */
        const onOne = (name, checked) => {
          const base = everything ? updatable.map((item) => item.name) : packages.filter((item) => item !== "*")
          const next = checked ? [...new Set([...base, name])] : base.filter((item) => item !== name)
          writePackages(next)
        }

        return jsxs("section", {
          className: "dshAutoUpdate",
          "data-plugin-auto-update": true,
          children: [
            jsx("h4", { className: "dshAutoUpdateTitle", children: t("title") }),
            unavailable ? jsx("p", { className: "dshAutoUpdateHint", children: t("unavailable") }) : null,
            !writable ? jsx("p", { className: "dshAutoUpdateHint", children: t("readOnly") }) : null,
            write === null || write.ok !== false
              ? null
              : jsx("p", {
                  className: "dshAutoUpdateEmpty",
                  "data-auto-update-write": "failed",
                  children: t("writeFailed", { reason: String(write.reason) }),
                }),
            jsxs("div", { className: "dshAutoUpdateGroup", children: [
              jsxs("div", { className: "dshAutoUpdateRow", children: [
                jsx("div", { children: [
                  jsx("label", { htmlFor: "dsh-auto-update-enabled", className: "dshAutoUpdateLabel", children: t("enabled") }),
                  jsx("p", { className: "dshAutoUpdateSub", children: t("enabledHint") }),
                ] }),
                jsx("input", {
                  id: "dsh-auto-update-enabled",
                  type: "checkbox",
                  "data-auto-update-enabled": true,
                  checked: value.enabled === true,
                  disabled: !writable,
                  onChange: (event) => set("enabled", event.target.checked === true),
                }),
              ] }),
            ] }),
            jsxs("div", { className: "dshAutoUpdateGroup", children: [
              jsx("h5", { className: "dshAutoUpdateGroupTitle", children: t("scheduleMode") }),
              jsxs("ul", { className: "dshAutoUpdatePolicies", children: ["interval", "cron"].map((mode) => jsx("li", { className: "dshAutoUpdateItem", children: [
                jsx("input", {
                  type: "radio",
                  name: "dsh-auto-update-schedule-mode",
                  id: `dsh-auto-update-schedule-${mode}`,
                  checked: scheduleMode === mode,
                  disabled: !writable,
                  onChange: () => (mode === "interval" ? chooseInterval() : (setCronError(""), setCronSaved(""), setScheduleMode("cron"))),
                }),
                jsx("label", { htmlFor: `dsh-auto-update-schedule-${mode}`, children: t(mode === "interval" ? "scheduleInterval" : "scheduleCron") }),
              ] }, mode)) }),
              scheduleMode === "interval"
                ? jsxs("div", { className: "dshAutoUpdateRow", children: [
                    jsx("label", { htmlFor: "dsh-auto-update-interval", className: "dshAutoUpdateSub", children: t("scheduleInterval") }),
                    jsxs("div", { className: "dshAutoUpdateEnd", children: [
                      jsx("input", {
                        id: "dsh-auto-update-interval",
                        type: "number",
                        min: "0.05",
                        step: "1",
                        value: intervalDraft,
                        disabled: !writable,
                        onChange: (event) => {
                          setIntervalDraft(event.target.value)
                          setIntervalNote("")
                        },
                        style: { width: "72px" },
                      }),
                      jsx("button", {
                        type: "button",
                        className: "dshAutoUpdateAction",
                        "data-auto-update-save-interval": true,
                        disabled: !writable,
                        onClick: saveInterval,
                        children: t("save"),
                      }),
                    ] }),
                  ] })
                : jsxs("div", { className: "dshAutoUpdateGroup", children: [
                    jsx("label", { htmlFor: "dsh-auto-update-cron", className: "dshAutoUpdateSub", children: t("cronExpr") }),
                    jsxs("div", { className: "dshAutoUpdateRow", children: [
                      jsx("input", {
                        id: "dsh-auto-update-cron",
                        type: "text",
                        value: cronDraft,
                        placeholder: "0 4 * * *",
                        disabled: !writable,
                        spellCheck: false,
                        autoComplete: "off",
                        onChange: (event) => { setCronDraft(event.target.value); setCronError(""); setCronSaved("") },
                        onKeyDown: (event) => { if (event.key === "Enter") saveCron() },
                        style: { flex: "1 1 auto", minWidth: "160px", fontFamily: "var(--dsw-font-mono,ui-monospace,monospace)" },
                      }),
                      jsx("button", {
                        type: "button",
                        className: "dshAutoUpdateAction",
                        "data-auto-update-save-cron": true,
                        disabled: !writable,
                        onClick: saveCron,
                        children: t("save"),
                      }),
                    ] }),
                    jsx("p", { className: "dshAutoUpdateSub", children: t("cronHint") }),
                    cronError === ""
                      ? null
                      : jsx("p", { className: "dshAutoUpdateEmpty", "data-auto-update-cron": "invalid", children: t("cronInvalid", { reason: cronError }) }),
                    cronSaved === ""
                      ? null
                      : jsx("p", { className: "dshAutoUpdateEmpty", "data-auto-update-cron": "saved", children: cronSaved }),
                  ] }),
              intervalNote === ""
                ? null
                : jsx("p", { className: "dshAutoUpdateSub", "data-auto-update-interval-note": true, children: intervalNote }),
            ] }),
            jsxs("div", { className: "dshAutoUpdateGroup", children: [
              jsx("h5", { className: "dshAutoUpdateGroupTitle", children: t("policies") }),
              jsx("ul", { className: "dshAutoUpdatePolicies", children: ["allowMajor", "allowPrerelease"].map((field) => jsx("li", { className: "dshAutoUpdateItem", children: [
                jsx("input", {
                  type: "checkbox",
                  id: `dsh-auto-update-${field}`,
                  checked: value[field] === true,
                  disabled: !writable,
                  onChange: (event) => set(field, event.target.checked === true),
                }),
                jsx("label", { htmlFor: `dsh-auto-update-${field}`, children: t(field) }),
              ] }, field)) }),
            ] }),
            jsxs("div", { className: "dshAutoUpdateGroup", children: [
                  jsxs("div", { className: "dshAutoUpdateRow", children: [
                    jsx("h5", { className: "dshAutoUpdateGroupTitle", children: t("packages") }),
                    jsxs("div", { className: "dshAutoUpdateEnd", children: [
                      jsx("span", { className: "dshAutoUpdateSub", "data-auto-update-count": `${bundles.bundles.length}/${updatable.length}`, children: bundles.status === "ready" ? t("summary", { n: bundles.bundles.length, m: updatable.length }) : "" }),
                      jsx("button", {
                        type: "button",
                        className: "dshAutoUpdateAction",
                        "data-auto-update-check": true,
                        disabled: !writable || checking !== 0,
                        onClick: () => {
                          // Writing the trigger is the signal: the host runs a cycle
                          // when this row's config changes.
                          const trigger = Date.now()
                          setChecking(1)
                          for (const timer of timers.current) clearTimeout(timer)
                          timers.current = []
                          Promise.resolve()
                            .then(() => persist("trigger", trigger))
                            .then((result) => {
                              if (result.ok) {
                                announceCheck()
                                timers.current.push(setTimeout(() => setRefreshToken((token) => token + 1), 1500))
                                timers.current.push(setTimeout(() => setRefreshToken((token) => token + 1), 8000))
                              } else {
                                setWrite(result)
                              }
                              setChecking(0)
                            })
                            .catch((error) => {
                              reportFailure(error)
                              setChecking(0)
                            })
                        },
                        children: checking !== 0 ? t("checking") : t("checkNow"),
                      }),
                    ] }),
                  ] }),
                  bundles.status === "failed"
                    ? jsx("p", { className: "dshAutoUpdateEmpty", children: `${t("listFailed")} ${bundles.error ?? ""}`.trim() })
                    : null,
                  bundles.status === "ready" && bundles.bundles.length === 0
                    ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("emptyAll") })
                    : null,
                  bundles.status === "ready" && bundles.bundles.length > 0 && updatable.length === 0
                    ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("emptyNone") })
                    : null,
                  bundles.status === "ready" && bundles.bundles.length > 0
                    ? jsxs("ul", { className: "dshAutoUpdateList", children: [
                        updatable.length === 0
                          ? null
                          : jsx("li", { className: "dshAutoUpdateItem", children: [
                              jsx("input", {
                                type: "checkbox",
                                id: "dsh-auto-update-all",
                                checked: everything,
                                disabled: !writable,
                                onChange: (event) => onAll(event.target.checked === true),
                              }),
                              jsx("label", { htmlFor: "dsh-auto-update-all", children: t("all") }),
                            ] }, "all"),
                        ...bundles.bundles.map((bundle) => {
                          const id = `dsh-auto-update-${bundle.name}`
                          const reason = bundle.blocked === null
                            ? null
                            : bundle.blocked === "local"
                              ? t("reasonLocal")
                              : bundle.blocked === "pinned"
                                ? t("reasonPinned")
                                : t("reasonError")
                          return jsxs("li", { className: "dshAutoUpdateItem", children: [
                            jsx("input", {
                              type: "checkbox",
                              id,
                              checked: bundle.blocked === null && selected(bundle.name),
                              disabled: !writable || bundle.blocked !== null,
                              onChange: (event) => onOne(bundle.name, event.target.checked === true),
                            }),
                            jsx("label", { htmlFor: id, className: "dshAutoUpdateName", children: bundle.name }),
                            jsx("span", { className: "dshAutoUpdateVersion", children: reason === null ? bundle.version : `${bundle.version} · ${reason}` }),
                          ] }, bundle.name)
                        }),
                      ] })
                    : null,
            ] }),
          ],
        })
      }

      /**
       * One section that lists what the automatic updates actually did.
       *
       * The rows come from the host's own history route: the page cannot read
       * files, and the history is not a setting, so the host answers it over
       * HTTP. A deployment without that route says so instead of looking empty.
       */
      function AutoUpdateHistorySection({ subject, alwaysShow = false } = {}) {
        useLocale()
        const locale = ctx.locale.getSnapshot()
        const [state, setState] = React.useState({ status: "loading", records: [], historyPath: "", error: "" })
        const [token, setToken] = React.useState(0)
        const [expanded, setExpanded] = React.useState(false)
        const [clearing, setClearing] = React.useState({ armed: false, busy: false, result: null })
        /** Disarms the two-click clear when the second click never comes. */
        const armTimer = React.useRef(undefined)
        /**
         * This section is injected into every bundle's detail page, so it must
         * run and clean up the same hooks whether or not this page belongs to
         * this plugin: a different subject between renders would otherwise
         * change the hook count and throw. The check only gates the work.
         */
        const ours = alwaysShow === true
          || (subject !== undefined
          && subject !== null
          && subject.kind === "bundle"
          && subject.pkg?.name === BUNDLE)

        React.useEffect(() => {
          if (!ours) return undefined
          let alive = true
          setState((previous) => ({ ...previous, status: previous.records.length === 0 ? "loading" : "refreshing" }))
          Promise.resolve()
            .then(() => readRemoteHistory())
            .then((value) => {
              if (alive) setState({ status: "ready", records: value.records, historyPath: value.historyPath, error: "" })
            })
            .catch((error) => {
              if (alive) setState((previous) => ({ ...previous, status: "failed", error: String(error?.message ?? error) }))
            })
          return () => {
            alive = false
          }
        }, [token, ours])

        // "Check now" lives in the settings section above; it announces itself
        // here so the list does not keep showing what was true before the check.
        React.useEffect(() => {
          if (!ours) return undefined
          if (typeof window === "undefined" || typeof window.addEventListener !== "function") return undefined
          const timers = []
          const listener = () => {
            setToken((value) => value + 1)
            timers.push(setTimeout(() => setToken((value) => value + 1), 7000))
          }
          window.addEventListener(CHECKED_EVENT, listener)
          return () => {
            window.removeEventListener?.(CHECKED_EVENT, listener)
            for (const timer of timers) clearTimeout(timer)
          }
        }, [ours])

        React.useEffect(() => () => {
          clearTimeout(armTimer.current)
        }, [])

        if (!ours) return null

        const localeTag = typeof locale?.active === "string" ? locale.active : undefined
        const shown = historyRows(state.records, expanded ? Infinity : 10)
        const total = state.records.length
        const failed = state.status === "failed"
        const unavailable = failed && /404/.test(state.error)

        const refresh = () => {
          clearTimeout(armTimer.current)
          setClearing({ armed: false, busy: false, result: null })
          setToken((value) => value + 1)
        }
        const clear = () => {
          clearTimeout(armTimer.current)
          if (!clearing.armed) {
            setClearing({ armed: true, busy: false, result: null })
            armTimer.current = setTimeout(() => {
              setClearing({ armed: false, busy: false, result: null })
            }, 5000)
            return
          }
          setClearing({ armed: false, busy: true, result: null })
          Promise.resolve()
            .then(() => clearRemoteHistory())
            .then((cleared) => {
              setState((previous) => ({ status: "ready", records: [], historyPath: previous.historyPath, error: "" }))
              setClearing({ armed: false, busy: false, result: { ok: true, cleared } })
            })
            .catch((error) => {
              setClearing({ armed: false, busy: false, result: { ok: false, reason: String(error?.message ?? error) } })
            })
        }

        return jsxs("section", {
          className: "dshAutoUpdate",
          "data-plugin-auto-update-history": true,
          children: [
            jsx("h4", { className: "dshAutoUpdateTitle", children: t("historyTitle") }),
            jsx("p", {
              className: "dshAutoUpdateHint",
              title: state.historyPath === "" ? undefined : state.historyPath,
              children: t("historyIntro", { path: state.historyPath === "" ? "—" : state.historyPath }),
            }),
            clearing.result === null || clearing.result.ok === true
              ? null
              : jsx("p", {
                  className: "dshAutoUpdateEmpty",
                  "data-auto-update-clear": "failed",
                  children: t("historyClearFailed", { reason: String(clearing.result.reason) }),
                }),
            clearing.result?.ok === true
              ? jsx("p", { className: "dshAutoUpdateEmpty", "data-auto-update-clear": "done", children: t("historyCleared", { n: clearing.result.cleared }) })
              : null,
            jsxs("div", { className: "dshAutoUpdateHistory", children: [
              unavailable
                ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("historyUnavailable") })
                : failed
                  ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("historyFailed", { reason: state.error }) })
                  : null,
              state.status === "loading"
                ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("historyLoading") })
                : null,
              !failed && state.status !== "loading" && total === 0
                ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("historyEmpty") })
                : null,
              total === 0
                ? null
                : jsx("ul", { className: "dshAutoUpdateRecords", children: shown.map((record) => jsxs("li", {
                    className: "dshAutoUpdateRecord",
                    "data-auto-update-record": record.action,
                    title: typeof record.reason === "string" ? record.reason : undefined,
                    children: [
                      jsx("span", { className: "dshAutoUpdateWhen", children: formatRecordTime(record.at, localeTag) }),
                      jsx("span", { className: "dshAutoUpdateName", children: record.name }),
                      jsx("span", { className: "dshAutoUpdateArrow", children: `${record.from} → ${record.to}` }),
                      record.action === "failed" && record.rolledBack === true
                        ? jsx("span", { className: "dshAutoUpdateNote", children: t("rolledBack") })
                        : null,
                      record.action === "updated" && record.application === "restart-required"
                        ? jsx("span", { className: "dshAutoUpdateNote", children: t("restartRequired") })
                        : null,
                      jsx("span", {
                        className: "dshAutoUpdateState",
                        "data-tone": actionTone(record.action),
                        children: t(actionLabelKey(record.action)),
                      }),
                    ],
                  }, `${record.at}-${record.name}-${record.to}`)) }),
              jsxs("div", { className: "dshAutoUpdateFooter", children: [
                jsx("span", { className: "dshAutoUpdateSub", "data-auto-update-history-count": total, children: total === 0 ? "" : t("historyCount", { n: total }) }),
                jsxs("div", { className: "dshAutoUpdateLinks", children: [
                  total > shown.length
                    ? jsx("button", {
                        type: "button",
                        className: "dshAutoUpdateLink",
                        "data-auto-update-history-more": true,
                        onClick: () => setExpanded(true),
                        children: t("historyMore", { n: total }),
                      })
                    : null,
                  jsx("button", {
                    type: "button",
                    className: "dshAutoUpdateLink",
                    "data-auto-update-history-refresh": true,
                    disabled: state.status === "refreshing",
                    onClick: refresh,
                    children: t("historyRefresh"),
                  }),
                  total === 0
                    ? null
                    : jsx("button", {
                        type: "button",
                        className: "dshAutoUpdateLink",
                        "data-auto-update-history-clear": clearing.armed ? "armed" : "idle",
                        "data-intent": "danger",
                        disabled: clearing.busy === true,
                        onClick: clear,
                        children: clearing.armed ? t("historyClearConfirm") : t("historyClear"),
                      }),
                ] }),
              ] }),
            ] }),
          ],
        })
      }

      /**
       * The restart timeline: one row per restart this plugin started, with the
       * time it was triggered, why (manual update completion / idle scheduled
       * update / developer restart test) and which plugins needed the restart.
       */
      function AutoUpdateRestartHistorySection({ subject, alwaysShow = false } = {}) {
        useLocale()
        const locale = ctx.locale.getSnapshot()
        const [state, setState] = React.useState({ status: "loading", records: [], historyPath: "", error: "" })
        const [token, setToken] = React.useState(0)
        const [expanded, setExpanded] = React.useState(false)
        const ours = alwaysShow === true
          || (subject !== undefined
            && subject !== null
            && subject.kind === "bundle"
            && subject.pkg?.name === BUNDLE)

        React.useEffect(() => {
          if (!ours) return undefined
          let alive = true
          setState((previous) => ({ ...previous, status: previous.records.length === 0 ? "loading" : "refreshing" }))
          Promise.resolve()
            .then(() => readRemoteRestarts())
            .then((value) => {
              if (alive) setState({ status: "ready", records: value.records, historyPath: value.historyPath, error: "" })
            })
            .catch((error) => {
              if (alive) setState((previous) => ({ ...previous, status: "failed", error: String(error?.message ?? error) }))
            })
          return () => {
            alive = false
          }
        }, [token, ours])

        if (!ours) return null
        const localeTag = typeof locale?.active === "string" ? locale.active : undefined
        const shown = restartRows(state.records, expanded ? Infinity : 10)
        const total = state.records.length
        const failed = state.status === "failed"
        const unavailable = failed && /404/.test(state.error)

        return jsxs("section", {
          className: "dshAutoUpdate",
          "data-plugin-auto-update-restarts": true,
          children: [
            jsx("h4", { className: "dshAutoUpdateTitle", children: t("restartHistoryTitle") }),
            jsx("p", {
              className: "dshAutoUpdateHint",
              title: state.historyPath === "" ? undefined : state.historyPath,
              children: t("restartHistoryIntro", { path: state.historyPath === "" ? "—" : state.historyPath }),
            }),
            jsxs("div", { className: "dshAutoUpdateHistory", children: [
              unavailable
                ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("restartHistoryUnavailable") })
                : failed
                  ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("restartHistoryFailed", { reason: state.error }) })
                  : null,
              state.status === "loading"
                ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("restartHistoryLoading") })
                : null,
              !failed && state.status !== "loading" && total === 0
                ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("restartHistoryEmpty") })
                : null,
              total === 0
                ? null
                : jsx("ul", { className: "dshAutoUpdateRecords", "data-auto-update-restart-records": true, children: shown.map((record, index) => jsxs("li", {
                    className: "dshAutoUpdateRecord",
                    "data-auto-update-restart-record": record.mode,
                    title: `${record.at} · ${record.mode}`,
                    children: [
                      jsx("span", { className: "dshAutoUpdateWhen", children: formatRecordTime(record.at, localeTag) }),
                      jsx("span", { className: "dshAutoUpdateRestartMode", children: t(restartModeLabelKey(record.mode)) }),
                      jsx("span", {
                        className: "dshAutoUpdateName",
                        title: record.plugins.length === 0 ? undefined : record.plugins.join(", "),
                        children: record.plugins.length === 0 ? t("restartPluginsNone") : record.plugins.join(", "),
                      }),
                      record.status === "failed" && typeof record.error === "string"
                        ? jsx("span", { className: "dshAutoUpdateNote", title: record.error, children: t("restartStatusFailed") })
                        : null,
                      jsx("span", {
                        className: "dshAutoUpdateState",
                        "data-tone": record.status === "failed" ? "danger" : "success",
                        children: t(record.status === "failed" ? "restartStatusFailed" : "restartStatusStarted"),
                      }),
                    ],
                  }, `${record.at}-${record.mode}-${index}`)) }),
              jsxs("div", { className: "dshAutoUpdateFooter", children: [
                jsx("span", {
                  className: "dshAutoUpdateSub",
                  "data-auto-update-restarts-count": total,
                  children: total === 0 ? "" : t("restartHistoryCount", { n: total }),
                }),
                jsxs("div", { className: "dshAutoUpdateLinks", children: [
                  total > shown.length
                    ? jsx("button", {
                        type: "button",
                        className: "dshAutoUpdateLink",
                        "data-auto-update-restarts-more": true,
                        onClick: () => setExpanded(true),
                        children: t("restartHistoryMore", { n: total }),
                      })
                    : null,
                  jsx("button", {
                    type: "button",
                    className: "dshAutoUpdateLink",
                    "data-auto-update-restarts-refresh": true,
                    disabled: state.status === "refreshing",
                    onClick: () => setToken((value) => value + 1),
                    children: t("restartHistoryRefresh"),
                  }),
                ] }),
              ] }),
            ] }),
          ],
        })
      }

      /**
       * Developer tools: a two-click restart test button (immediate restart
       * without waiting for an update) and a live execution log viewer that
       * polls the host every 2 seconds while open.
       */
      function AutoUpdateDeveloperSection({ subject, alwaysShow = false } = {}) {
        useLocale()
        const locale = ctx.locale.getSnapshot()
        const ours = alwaysShow === true
          || (subject !== undefined
            && subject !== null
            && subject.kind === "bundle"
            && subject.pkg?.name === BUNDLE)
        const [logsOpen, setLogsOpen] = React.useState(false)
        const [logToken, setLogToken] = React.useState(0)
        const [logState, setLogState] = React.useState({ status: "idle", entries: [], error: "" })
        const [armed, setArmed] = React.useState(false)
        const [testing, setTesting] = React.useState(false)
        const [testResult, setTestResult] = React.useState(null)
        const armTimer = React.useRef(undefined)

        React.useEffect(() => () => {
          clearTimeout(armTimer.current)
        }, [])

        React.useEffect(() => {
          if (!ours || !logsOpen) return undefined
          let alive = true
          const read = (initial) => {
            if (initial) {
              setLogState((previous) => ({ ...previous, status: previous.entries.length === 0 ? "loading" : "refreshing" }))
            }
            Promise.resolve()
              .then(() => readRemoteLogs({ lines: 120 }))
              .then((value) => {
                if (alive) setLogState({ status: "ready", entries: value.entries, error: "" })
              })
              .catch((error) => {
                if (alive) setLogState((previous) => ({ ...previous, status: "failed", error: String(error?.message ?? error) }))
              })
          }
          read(true)
          const timer = setInterval(() => read(false), 2000)
          return () => {
            alive = false
            clearInterval(timer)
          }
        }, [logsOpen, logToken, ours])

        if (!ours) return null
        const localeTag = typeof locale?.active === "string" ? locale.active : undefined
        const logEntries = logState.entries
        const readOnlyFailure = logState.status === "failed"

        const clickRestartTest = () => {
          clearTimeout(armTimer.current)
          if (!armed) {
            setArmed(true)
            setTestResult(null)
            armTimer.current = setTimeout(() => setArmed(false), 5000)
            return
          }
          setArmed(false)
          setTesting(true)
          setTestResult(null)
          Promise.resolve()
            .then(() => triggerRestartTest())
            .then((result) => {
              setTestResult(result.ok === true ? { ok: true } : { ok: false, error: result.error ?? "failed" })
            })
            .catch((error) => {
              setTestResult({ ok: false, error: String(error?.message ?? error) })
            })
            .finally(() => setTesting(false))
        }

        return jsxs("section", {
          className: "dshAutoUpdate",
          "data-plugin-auto-update-developer": true,
          children: [
            jsx("h4", { className: "dshAutoUpdateTitle", children: t("developerTitle") }),
            jsx("p", { className: "dshAutoUpdateHint", children: t("developerIntro") }),
            jsx("p", { className: "dshAutoUpdateSub", children: t("restartTestHint") }),
            jsxs("div", { className: "dshAutoUpdateDevActions", children: [
              jsx("button", {
                type: "button",
                className: "dshAutoUpdateAction dshAutoUpdateDevButton",
                "data-armed": armed ? "true" : "false",
                "data-auto-update-restart-test": true,
                disabled: testing,
                onClick: clickRestartTest,
                children: testing ? t("restartTesting") : armed ? t("restartTestConfirm") : t("restartTest"),
              }),
              jsx("button", {
                type: "button",
                className: "dshAutoUpdateAction",
                "data-auto-update-toggle-logs": logsOpen ? "open" : "closed",
                "aria-expanded": logsOpen,
                onClick: () => setLogsOpen((open) => !open),
                children: logsOpen ? t("hideLiveLogs") : t("showLiveLogs"),
              }),
            ] }),
            testResult === null
              ? null
              : jsx("p", {
                  className: "dshAutoUpdateEmpty",
                  "data-auto-update-restart-test-result": testResult.ok === true ? "ok" : "failed",
                  children: testResult.ok === true
                    ? t("restartTestResult")
                    : t("restartTestFailed", { reason: String(testResult.error) }),
                }),
            logsOpen
              ? jsxs("div", {
                  className: "dshAutoUpdateLiveLog",
                  "data-auto-update-live-log": true,
                  children: [
                    jsxs("div", { className: "dshAutoUpdateFooter", children: [
                      jsx("span", {
                        className: "dshAutoUpdateSub",
                        children: logState.status === "ready"
                          ? `${t("liveLogsIntro")} · ${t("liveLogsCount", { n: logEntries.length })}`
                          : t("liveLogsIntro"),
                      }),
                      jsx("button", {
                        type: "button",
                        className: "dshAutoUpdateLink",
                        "data-auto-update-logs-refresh": true,
                        onClick: () => setLogToken((value) => value + 1),
                        children: t("liveLogsRefresh"),
                      }),
                    ] }),
                    readOnlyFailure
                      ? jsx("p", {
                          className: "dshAutoUpdateEmpty",
                          "data-auto-update-logs-error": true,
                          children: t("liveLogsFailed", { reason: logState.error }),
                        })
                      : null,
                    logState.status === "loading" && logEntries.length === 0
                      ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("liveLogsLoading") })
                      : null,
                    logState.status === "ready" && logEntries.length === 0
                      ? jsx("p", { className: "dshAutoUpdateEmpty", children: t("liveLogsEmpty") })
                      : null,
                    logEntries.length === 0
                      ? null
                      : jsx("ul", {
                          className: "dshAutoUpdateLogEntries",
                          "data-auto-update-log-entries": logEntries.length,
                          children: logEntries.map((entry, index) => jsxs("li", {
                            className: "dshAutoUpdateLogEntry",
                            "data-auto-update-log-entry": entry.source,
                            children: [
                              jsx("span", {
                                className: "dshAutoUpdateLogTime",
                                children: entry.at === "" ? "—" : formatRecordTime(entry.at, localeTag),
                              }),
                              jsx("span", {
                                className: "dshAutoUpdateLogSource",
                                "data-source": entry.source,
                                children: t(entry.source === "helper" ? "liveLogsSourceHelper" : "liveLogsSourceUpdate"),
                              }),
                              jsx("span", { className: "dshAutoUpdateLogText", children: entry.text }),
                            ],
                          }, `${entry.at}-${entry.source}-${index}`)),
                        }),
                  ],
                })
              : null,
          ],
        })
      }

      ctx.effect(() => ctx.slots.inject("plugins.detail.section", () => ctx.slots.register({
        name: "plugins.detail.section",
        id: "auto-update",
        order: 40,
      }, AutoUpdateSection)), "auto-update: plugin page section")

      ctx.effect(() => ctx.slots.inject("plugins.detail.section", () => ctx.slots.register({
        name: "plugins.detail.section",
        id: "auto-update-history",
        order: 50,
      }, AutoUpdateHistorySection)), "auto-update: history section")

      // The main quick panel is always registered (needed by the settings
      // "打开插件自动更新" button even when the sidebar icon is hidden). The
      // sidebar icon follows `entryLocation`: "both"/"sidebar" show it,
      // "settings" removes it (leaving our panel first if it was active).
      ctx.effect(() => {
        const off = form.subscribe?.(() => applySidebarEntry())
        return () => {
          if (typeof off === "function") off()
          sidebarDisposed = true
          if (sidebarRowRegistered !== null) {
            const stop = sidebarRowRegistered
            sidebarRowRegistered = null
            if (typeof stop === "function") stop()
          }
          quickStore.dispose()
        }
      }, "auto-update: quick panel state")
      ctx.effect(() => ctx.slots.inject("main", () => ctx.slots.register({
        name: "main",
        key: PANEL_ID,
      }, AutoUpdatePanel)), "auto-update: main panel")
      ctx.effect(() => ctx.slots.inject("sidebar.panellist", () => {
        sidebarSlotReady = true
        applySidebarEntry()
        return () => {
          sidebarSlotReady = false
          if (sidebarRowRegistered !== null) {
            const stop = sidebarRowRegistered
            sidebarRowRegistered = null
            if (typeof stop === "function") stop()
          }
        }
      }), "auto-update: sidebar entry")

      ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: PANEL_ID,
        order: 45,
        label: () => t("navTitle"),
      }, AutoUpdateSettingsSection)), "auto-update: settings section")

      ctx.effect(() => ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
        name: "settings.section.icon",
        id: PANEL_ID,
      }, AutoUpdateSettingsIcon)), "auto-update: settings icon")

      // Console handle for support: `__DSH_AUTO_UPDATE__.state()` says whether
      // the settings document is loaded and what this plugin's namespace holds;
      // `history()` reads the same route the page reads; `status()` asks the
      // host for the same update list the quick panels show.
      try {
        window.__DSH_AUTO_UPDATE__ = {
          version: "0.6.0",
          namespace: NAMESPACE,
          panelId: PANEL_ID,
          state: () => ({
            form: form.getSnapshot(),
            document: mirror?.getSnapshot?.(),
            quick: quickStore.getSnapshot(),
          }),
          history: () => readRemoteHistory(),
          status: (options) => readRemoteStatus(options),
          restarts: () => readRemoteRestarts(),
          logs: (lines) => readRemoteLogs({ lines }),
          restartTest: () => triggerRestartTest(),
          set: (field, value) => form.set(field, value),
          retry: () => mirror?.load?.(),
        }
      } catch {
        /* a frozen window simply has no console handle */
      }

      ctx.effect(() => () => {
        form.dispose?.()
      }, "auto-update: form disposal")
    }

    return {
      inject,
      apply,
      internals: {
        installedBundles,
        listFromResponse,
        buildBundlesRequest,
        describeWriteError,
        persistField,
        isFloatingSpec,
        blockReason,
        routeUrls,
        historyUrls,
        historyRows,
        isHistoryRecord,
        isUpdateEntry,
        isStatusError,
        normalizeEntryLocation,
        ENTRY_LOCATIONS,
        DEFAULT_ENTRY_LOCATION,
        actionLabelKey,
        actionTone,
        formatRecordTime,
        cronNext,
        readRemoteHistory,
        clearRemoteHistory,
        readRemoteStatus,
        readRemoteRestarts,
        readRemoteLogs,
        triggerRestartTest,
        isRestartRecord,
        restartRows,
        restartModeLabelKey,
        isRuntimeLogEntry,
        CHECKED_EVENT,
        PANEL_ID,
        STATUS_ROUTE,
      },
    }
  },
})
