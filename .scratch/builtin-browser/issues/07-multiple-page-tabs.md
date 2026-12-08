# 07: 多个网页 tab 与新窗口

**What to build:** 一个 Session 里可以同时打开多个网页，每个网页是右栏的一个 tab，标题跟随页面标题；排序、关闭、右键菜单和键盘操作与其他 tab 一致。「新标签页」可以再开一个网页。页面请求开新窗口时，在同一个 Session 里新开一个网页 tab，目标不是 http 或 https 时拒绝。

**规格场景:** [spec](../spec.md) 的 BR-04、BR-16；AC-36 的新窗口部分；AC-40 的多网页 tab 部分。

**设计依据:** 04 号票的多实例 tab；[工作台](../../../docs/subsystems/workbench.md)的 tab 条行为；[界面约定](../../../docs/tech-stack/ui.md)。

**文档影响:** [工作台](../../../docs/subsystems/workbench.md)说明浏览器页是多实例页面、tab 标题的来源和新窗口的处理；内置浏览器子系统文档补充多网页。

**Blocked by:** 04 右栏 tab 支持同一种页面的多个实例；06 在右栏浏览一个网页

**Status:** ready-for-agent

Closed: true

- [x] 浏览器页声明为多实例；同一 Session 可以同时有多个网页 tab，各自独立导航，互不影响。
- [x] 从开始页或「新标签页」打开浏览器时得到一个新的空白网页 tab，焦点在地址栏。
- [x] tab 标题随页面标题变化；溢出时的截断与全文 Tooltip 沿用现有行为。
- [x] 关闭一个网页 tab 时它的网页被销毁；「关闭其他标签页」「关闭右侧标签页」对网页 tab 同样有效。
- [x] 切换 tab 时未选中的网页不重新加载，切回后滚动位置与表单内容还在。
- [x] 页面请求开新窗口时，同一 Session 新开一个网页 tab 并加载目标；目标不是 http 或 https、或指向被禁止的地址时不打开（AC-36 的对应部分）。
- [x] 右栏全屏、宽度调整与展开收起的过渡在有网页 tab 时表现正常，网页不重新加载。
- [x] 测试：Browser Mode 覆盖多个网页 tab 的打开、选中、排序与关闭；Electron E2E 用本机静态页覆盖新窗口与切换不重载。
- [x] 按 UI 调试约定静默验证；实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：`layout-persistence.ts` 把 `browser` 列入 `RIGHT_PANEL_MULTI_INSTANCE_KINDS`，网页 tab 标识为 `browser:<实例>`（实例暂由 renderer 用 `crypto.randomUUID()` 生成；08 号票改为主进程分配的 pageId）。`tabs.ts` 新增页面定义的 `keepMounted`（浏览器页为 true）；`right-panel.tsx` 把当前 Session 的全部网页 tab 一直挂载在正文里，未选中的 `absolute inset-0 opacity-0 pointer-events-none` 并 `inert`、`aria-hidden`，不用 `display: none`；按首次出现的顺序渲染、不随 tab 顺序重排。`layout-store.ts` 的 `openPage` 返回打开的 tab 标识，新增 `appendPage`（末尾追加多实例 tab，不改选中项与展开）。`browser-tab.tsx`：标题按 `sessionId + tab 标识` 存；开始页的浏览器入口经 `openBrowserPage` 新开 tab 并让地址栏获得焦点；页面的新窗口事件经 `appendPage` 新开 tab 并在首次挂载时加载目标；`<webview>` 加 `allowpopups`。主进程 `browser-guest.ts` 的 `setWindowOpenHandler` 一律 deny，放行的 http(s) 目标经新 IPC `coko:browser-open-window`（webContents id + 网址，preload 校验类型）交给浏览器页，被拒的目标走已有的 `coko:browser-blocked` 提示；记 info 日志 `page window opened as tab`（网址只到路径）。
  - 实测发现三点并据此设计：不加 `allowpopups` 时 Chromium 在网页进程内直接让 `window.open` 与 `target=_blank` 失败，`setWindowOpenHandler` 不会被调用（E2E 先红于此）；StrictMode 重复交出同一容器会让导航事件订阅叠加、一次新窗口开成两个 tab（E2E 红于此），`attach` 改为先撤掉上一次的订阅；按 tab 顺序渲染网页容器时，排序会移动 DOM 让 `<webview>` 换成新容器并重新请求（临时改回后 E2E 以容器 id 与请求数失败，已恢复），因此按首次出现的顺序渲染。
  - 设计对齐：设计中 `BrowserSurface`（应用级一层、覆盖定位、所有 Session 的网页常驻）与主进程网页列表属于 08 号票；本票在右栏正文内保持当前 Session 的网页挂载，隐藏摆法遵守设计的约束（非零尺寸、不用 `display: none`、不移动 DOM）。右栏收起时整栏仍按工作台规则 `hidden`，网页不卸载也不重新加载，但截图在此状态下不可用，由 08 号票的 `BrowserSurface` 解决。
  - `pnpm exec vitest run apps/desktop/src/renderer/features/right-panel/layout-persistence.test.ts`：13 例通过（新增用例先红后绿）。
  - `pnpm exec vitest run --project desktop-renderer apps/desktop/src/renderer/features/right-panel/browser-tabs.browser.test.tsx`：3 例通过（先红：`OPEN_WINDOW_EVENT` 导出缺失）。覆盖开始页与「新标签页」新开网页且地址栏聚焦、各自导航与标题、选中、键盘排序、全屏与展开收起不重新挂载、关闭／关闭右侧／关闭其他即销毁、新窗口成为不选中的新 tab。
  - `pnpm exec vitest run --project desktop-renderer`，选 `features/right-panel/`、`app/app.browser.test.tsx`、`app/right-panel-shortcuts.browser.test.tsx`、`features/conversation/dock/dock.browser.test.tsx`（另一轮加 `features/settings/sections.browser.test.tsx`）：114 例通过，共跑 4 轮。其中一轮 `app.browser.test.tsx` 的“keeps the right page mounted through fullscreen…”失败一次，单独重跑与其后两轮整组均通过；当时机器 load average 约 49（多个 Agent 并行），判为负载下的时序失败，未复现，未改动该用例。
  - `pnpm exec vitest run apps/desktop/src/main apps/desktop/src/shared …/layout-persistence.test.ts`：151 例通过。
  - `COKO_E2E_BACKGROUND=1 pnpm exec vitest run --project desktop-e2e apps/desktop/e2e/builtin-browser.e2e.test.ts apps/desktop/e2e/right-panel-persistence.e2e.test.ts apps/desktop/e2e/right-panel-menu.e2e.test.ts`：7 例通过，前台 0 次、Dock 0 次；新增用例加入调整宽度后单独重跑通过。新增 E2E 以本机静态页覆盖：两个网页 tab、地址栏焦点、`target=_blank` 成为同一 Session 的新 tab 且选中项不变、`file:`／`mailto:`／Sidecar 端口的 `window.open` 被拦截并提示、切换／排序／全屏／调整宽度／展开收起后容器 id 不变且服务端没有重复请求、表单内容与滚动位置保留、关闭 tab 销毁容器。
  - 现有断言的必要修改：`layout-persistence.browser.test.tsx` 与 `right-panel-persistence.e2e.test.ts` 中保存的浏览器 tab 由 `browser` 改为匹配 `browser:<实例>`（数据形状随多实例声明变化）；多实例通用用例结束时恢复为默认声明而非空列表。
  - `pnpm run typecheck`、`pnpm run lint`、`pnpm exec oxfmt`（改动文件）、`pnpm run check:docs`：通过。
  - 静默 UI 验证：`COKO_E2E_BACKGROUND=1` 启动（CDP 9247、临时 userData、COKO_HOME 与 COKO_CHATS_ROOT），agent-browser 截图核对两个网页 tab 的标题与截断、未选中网页不透出、开始页新开网页后地址栏直接可输入、页面链接新开的 tab 追加在末尾且选中项不变；结束后关闭会话、应用与静态服务。未在真实指针或原生层验证：真实鼠标拖动排序、截断标题的 Tooltip 时序、窗口前台时 `<webview>` 的合成与焦点切换。
  - 准备环境时 Playwright 的 chromium-headless-shell 缺失，经公司代理下载被 403 拒绝，去掉代理变量后直连下载成功。
  - 文档影响：`docs/subsystems/builtin-browser.md` 新增“多个网页”“新窗口”两节，更新开头、tab 标题与验证；`docs/subsystems/workbench.md` 说明浏览器页是多实例页面、tab 标题来源、新窗口与保持挂载，读回校验段注明旧的 `browser` 被过滤。
  - 未验证与留给后续：切换 Session 时网页仍卸载、网页列表与网址不持久化（08 号票）；新窗口在主进程只做地址判断，09 号票的权限、下载等限制对新 tab 同样生效需由 09 号票确认。
  - 合入 `claude/builtin-browser`（含 09 号票的受限行为、10 号票的清除浏览数据）后：`bridge.ts`、`preload/index.ts`、`browser-guest.ts`、`browser-tab.tsx`、`builtin-browser.e2e.test.ts` 与 `builtin-browser.md` 的冲突已解决（拦截通知带种类，下载提示与新窗口事件并存；两边的 E2E 用例与文档小节都保留，去掉“新窗口一律拒绝”）。重跑 typecheck、lint、check:docs；Browser Mode 选 `features/right-panel/`、`settings/browser-section`、`settings/sections`、`app.browser`、`right-panel-shortcuts`（126 例）；main、shared、i18n 与布局读回单元（165 例）；`builtin-browser`、`right-panel-persistence`、`right-panel-menu` 三个 E2E（9 例，前台 0 次、Dock 0 次），均通过。
