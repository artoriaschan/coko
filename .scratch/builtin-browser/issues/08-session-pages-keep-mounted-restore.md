# 08: 网页归属 Session、保持挂载与跨重启恢复

**What to build:** 每个 Session 有自己的网页列表。用户切到别的 Session 后，原 Session 的网页保持加载状态不被卸载，页面里的脚本和连接照常运行；切回来时还是原来的状态。应用重启后各 Session 的网页列表恢复，但不自动加载，选中时才加载。Session 归档时网页保留，永久删除时销毁。分叉与交接产生的新 Session 从空的网页列表开始，回退不改变已打开的网页。

**规格场景:** [spec](../spec.md) 的 BR-09（用户侧）、BR-10 的保持加载部分、BR-11、BR-12；AC-33 的“页面没有重新加载”部分；AC-35；Further Notes 里回退、分叉与交接的选择。

**设计依据:** 03 号票的设计提案中网页列表的权威数据、持久化与容器同步；[DeepSeek Harness 研究](../research/deepseek-harness.md)第 6 节关于保持挂载与不移动网页容器的结论；[程小帮研究](../research/chengxiaobang.md)第 5 节。

**文档影响:** 内置浏览器子系统文档说明网页的归属、保持挂载、持久化与恢复；[工作台](../../../docs/subsystems/workbench.md)说明右栏布局与网页列表的分工。

**Blocked by:** 03 设计提案与 ADR；07 多个网页 tab 与新窗口

**Status:** ready-for-agent

- [x] 网页列表的权威数据在主进程，按 Session 区分；右栏布局只保存 tab 的顺序与选中项。
- [x] Session 甲有一个持续向本机服务发心跳的网页 → 切到 Session 乙再切回 → 心跳没有中断，页面没有重新加载（AC-33 的对应部分）。
- [x] 一个 Session 的右栏里看不到其他 Session 的网页。
- [x] 重启应用后各 Session 的网页 tab 恢复，顺序与选中项一致；未选中的网页在重启后没有发出任何请求，选中后才加载（AC-35）。
- [x] Session 归档后再恢复，网页列表还在；永久删除 Session 后它的网页容器被销毁，持久化的列表与右栏布局一并清除，含其子 Session（AC-35）。
- [x] 分叉与交接产生的新 Session 没有网页；回退不改变已打开的网页与它们的页面状态。
- [x] 渲染层重新加载后，网页列表从权威数据恢复，网页重新加载。
- [x] 不设网页数量上限，不做后台休眠。
- [x] 测试：Electron E2E 用本机静态页服务覆盖以上各项，以服务端收到的请求为判据；列表持久化与读回校验的单元测试。
- [x] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现（按 design.md 第 1 节）：main `browser/pages.ts` 持有每个 Session 的网页（id 在 Session 内递增、关闭不复用，网址、标题，内存态“是否已加载”），持久化到 `COKO_HOME/data/browser/pages.json`（0600、500 ms 去抖、临时文件改名，写入失败保留内存并在下次变化重试，损坏改名为 `pages.json.corrupt-<时间戳>`）；main `browser/surface.ts` 提供 IPC `coko:list/create/close/activate/claim-browser-page` 与推送 `coko:browser-pages`，做认领校验（主窗口主框架、主窗口附着且未认领的内置浏览器分区 `<webview>`、网页存在且已加载且无容器），10 秒未认领的容器关闭（`webview unclaimed`），回写 `did-navigate`/`did-navigate-in-page`/`page-title-updated`，页面请求的新窗口在发起容器所属 Session 新建网页（取代 07 号票的 `coko:browser-open-window` 与渲染层的一次性入参）。协议新增 `control-browser.ts`：Sidecar 在 `SessionLifecycle.forget` 时发 `browser.sessions-deleted`（含子 Session，`apps/server/src/adapters/browser-ipc.ts`），main 在 Sidecar 每次就绪后发 `browser.sessions-exist` 对账。渲染层新增 `features/browser/`：`browser-pages.ts`（列表镜像、`syncBrowserTabs` 对齐右栏布局、用户关闭 tab 经 `onRightPanelPagesClosed` 关闭网页——覆盖右栏关闭、关闭其他、关闭右侧与文件菜单关闭）与 `browser-surface.tsx`（应用级 `BrowserSurface`：所有 Session 已加载网页的 `<webview>` 常驻、以 Session+网页 id 为键；可见的按右栏占位区域 `position: fixed` 覆盖定位，`ResizeObserver`、窗口尺寸与过渡期间逐帧同步并按祖先裁剪；其余透明、`inert`、保持最后可见尺寸、叠在应用内容之下）。右栏布局只保存顺序与选中项；浏览器页在右栏里只剩工具栏与占位区域，选中且显示时请主进程加载未加载的网页。`backgroundThrottling: false` 在附着时覆盖。
  - 实测发现并据此设计：(1) 渲染层不写 `src` 时 `<webview>` 根本不创建 guest；写 `src="about:blank"` 时，元素附着后按 src 发起的空白页导航会顶掉认领后加载的网址（复现：两个网页都停在 about:blank），所以改为空白页 `dom-ready` 之后才交出容器去认领，主进程同时在 `will-attach-webview` 把 `params.src` 强制为 about:blank（伪造容器因此不加载自己的网址）。(2) 空白页留在历史里使首个网页的“后退”可用，主进程在第一个真实导航时 `navigationHistory.clear()`。(3) 调试会话改在认领时附着（09 号票留下的待办）：此时已有网页进程，不开 `Runtime.enable` 收不到 `Runtime.bindingCalled`（prompt 内容报告丢失，09 号票的 E2E 红于此），并且要等命令应答（上限 2 秒）再加载网页。(4) RightPanel 里 `?? []` 选择器导致 React 无限更新，改为常量。(5) Playwright 把 `<webview>` 也算作窗口，`right-panel-menu` 用例改数 `BrowserWindow`。
  - 先红后绿：`tests/integration/sidecar-browser-sessions.test.ts`（新增前删除不发消息而失败）；`apps/desktop/src/main/browser/pages.test.ts` 6 例（缺模块失败）；E2E `builtin-browser-sessions.e2e.test.ts` 2 例（缺 `listBrowserPages` 等失败）。变异：让 `BrowserSurface` 只挂载可见 Session 的网页时，AC-33 用例在“切走后心跳”一步失败，已还原。
  - `pnpm exec vitest run tests/integration/sidecar-browser-sessions.test.ts`：1 例通过（永久删除含子 Session 的树发一条 `browser.sessions-deleted`，归档与恢复不发，`browser.sessions-exist` 回答不存在的 id）。
  - `pnpm exec vitest run apps/desktop/src/main apps/desktop/src/shared apps/desktop/src/preload apps/desktop/src/renderer/features/right-panel/layout-persistence.test.ts packages/protocol apps/server/src/control tests/integration/sidecar-browser-sessions.test.ts`：35 文件 271 例通过（`pages.test.ts` 单独连跑 3 次通过；首轮一次因用例结束时去抖写入与删除临时目录竞争而失败，已在用例末尾 `flush`）。
  - Browser Mode（仓库固定的 Playwright Chromium）：`features/right-panel`、`app`、`dock.browser.test.tsx`、`features/settings` 共 34 文件 267 例通过。`browser-tab.browser.test.tsx` 与 `browser-tabs.browser.test.tsx` 改为经主进程替身（`testing/fake-web-page.tsx` 的 `host`）创建网页与认领容器，断言由“挂载时的 src”改为容器收到的 `load` 命令；`browser-tabs` 新增恢复用例（标题取自记录、只加载选中的、其他 Session 不出现、关闭即删除记录）。共用 setup 为每个用例接上一个新的列表替身。
  - Electron E2E（`COKO_E2E_BACKGROUND=1`，`npm_config_verify_deps_before_run=false`）：`builtin-browser-sessions`、`builtin-browser`、`builtin-browser-import`、`right-panel-persistence`、`right-panel-menu` 5 文件 12 例通过，前台 0 次、Dock 0 次；新文件单独再跑通过。AC-33：Alpha 的心跳页切到 Beta 后 1.5 秒以上心跳间隔均 < 1 秒、Beta 右栏没有 Alpha 的 tab、Alpha 的容器透明且 id 不变；切回后同一容器、`/beat-page` 只请求 1 次、页面内 `loadedAt` 不变、网页与占位区域矩形一致且不透明；分叉、交接（faux 模型）产生的 Session 在主进程列表里没有网页，回退后容器与页面状态不变；渲染层重新加载后网页重新请求一次且换了新容器；伪造的同分区容器认领被拒、不请求其网址、10 秒后被关闭并记 `webview unclaimed`。AC-35：两个网页（`/login` 设 cookie、`/a`）、选中前者，重启后 tab 顺序与选中项恢复、重启后的请求只有 `/login`，选中 `Page A` 后 `/a` 带 cookie；归档再恢复列表仍在；右键删除会话后容器全部销毁、主进程列表为空、`pages.json` 的 sessions 为空、右栏布局键为 null。
  - 已有断言的必要修改：`right-panel-persistence` 中损坏的布局键被清除后，该会话的网页仍在主进程列表里，按列表补回一个收起的网页 tab（断言由 null 改为该布局）；`right-panel-menu` 改数应用窗口。
  - `pnpm exec tsc -b`、`pnpm run lint`、`pnpm run check:docs` 通过；改动文件经 oxfmt。
  - 文档影响：`docs/subsystems/builtin-browser.md` 新增“网页归属与保持加载”（归属、`BrowserSurface` 与隐藏摆法、创建与认领、持久化与恢复、归档/删除/回退/分叉/交接、IPC），更新结构入口、新窗口、附着收紧、JS 对话框附着时机、下载提示位置与验证清单；`docs/subsystems/workbench.md` 说明右栏布局与网页列表的分工、`active`、关闭 tab 即关闭网页、删除时主进程一并删除网页；`docs/README.md` 摘要；`packages/protocol/README.md` 补两组控制消息。
  - 与设计的差异与留给后续：(a) 只实现本票需要的消息与字段——`browser.pages`/`browser.surface` 推送给 Sidecar、`browser.ui-state` 与 `selected`/`agentUsed`、`coko:browser-reveal`、`window-closed` 错误留给 11、18 号票，`pages.json` 目前不含 `selected`、`agentUsed`。(b) 未认领计时从 `web-contents-created` 起算（不另监听 `did-attach-webview`），认领校验以 `hostWebContents` 是主窗口代替“在 did-attach-webview 中见过”。(c) 地址栏提示改为网页上方占一行（原为叠在网页顶部），因为可见的网页覆盖在占位区域之上；加载失败时不覆盖，显示失败页。(d) 可见网页的层叠在应用根布局内 z-index 1：工作台内部的浮层（例如右栏全屏时侧栏的悬停卡片）会被网页盖住；Radix 菜单、对话框、Tooltip 与 Toast 在 body 下，不受影响。
  - 未验证：真实指针与原生层（静默 CDP 下由 Playwright 驱动）；可见窗口下覆盖定位在右栏展开收起过渡中的逐帧观感（E2E 只校验结束后的矩形）；窗口关闭后重新打开（macOS 不退出）的重新挂载路径未单独测，走与渲染层重新加载相同的代码；对账消息超时与 Sidecar 重启后的对账没有专门用例；Windows。

Closed: true
