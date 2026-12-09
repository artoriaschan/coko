# 09: 网页的受限行为

**What to build:** 内置浏览器明确不做的几件事，被拒绝时用户看得到原因而不是以为出了故障：站点的权限请求（摄像头、麦克风、定位、通知等）和 HTTP 认证弹框一律拒绝；下载不执行，并提示可以改用系统浏览器；JS 对话框（alert、confirm、prompt）自动接受，不弹出原生对话框卡住页面。

**规格场景:** [spec](../spec.md) 的 BR-17、BR-18、BR-19 的自动接受部分；AC-36 的下载、权限请求与 confirm 被接受部分；界面文案表的下载被拒一行。

**设计依据:** [DeepSeek Harness 研究](../research/deepseek-harness.md)第 5 节面板的默认拒绝项；[设计树与采纳记录](../grilling.md)的 Q20。

**文档影响:** 内置浏览器子系统文档列出被拒绝的网页行为及各自的表现。

**Blocked by:** 06 在右栏浏览一个网页

**Status:** ready-for-agent

Closed: true

- [x] 页面请求摄像头、麦克风、定位、通知等权限时被拒绝，不出现系统或应用的授权框。
- [x] 服务器要求 HTTP 认证时不弹出认证框，请求以未认证结束，页面显示服务器返回的结果。
- [x] 点击下载链接或页面触发下载时不产生文件，页面区域出现下载被拒的提示；提示可以关闭，不遮挡工具栏。
- [x] alert、confirm、prompt 自动接受，prompt 返回默认值；页面脚本在对话框之后继续执行；不出现原生对话框。离开页面时的确认同样不拦住导航。
- [x] 对话框的内容被记录下来，供之后 Agent 的函数回执使用（回执的接入由 13 号票完成）。
- [x] 以上限制对本 Session 的所有网页 tab 生效，包括由页面开出的新 tab。（按分区与每个网页容器实施；多网页与新窗口尚未存在，由 07 号票接入后自然覆盖，未单独验证）
- [x] 测试：Electron E2E 用本机静态页逐项触发并断言页面与服务端可观察到的结果（AC-36 的对应部分）；提示的文案与可访问性用 Browser Mode 覆盖。（Browser Mode 用例已写，本机未能运行，见 Comments）
- [x] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现（`apps/desktop/src/main/browser-guest.ts`）：新增 `refuseBrowserFeatures()`，在内置浏览器分区上权限请求与权限检查一律拒绝（日志 `page permission denied`），`will-download` 取消下载（日志 `page download blocked`）并经 IPC `coko:browser-blocked` 通知浏览器页，该 IPC 增加第二个参数“种类”（`address` | `download`，类型 `BrowserBlockedKind` 在 `shared/bridge.ts`）。网页容器：`login` 不应答（Electron 默认取消认证，日志 `page http auth refused`），`will-prevent-unload` 一律放行；附着时覆盖配置加 `disableDialogs: true`；容器创建即附着调试会话，`Page.javascriptDialogOpening` 一律 `handleJavaScriptDialog({ accept: true, promptText: defaultPrompt })`，内容记入每个容器最近 50 条的缓冲（`takePageDialogs` 供 13 号票取用）并写日志 `page dialog accepted`。浏览器页（`browser-tab.tsx`）新增下载被拒提示（文案表原文），所有提示加「关闭提示」按钮；文案进 i18n `browser` 域（`downloadBlocked`、`dismissHint`）。
  - 与集成分支设计（design.md D3 与执行端小节，ADR 0030）对齐情况：同样是调试会话常驻附着、经 CDP `Page.handleJavaScriptDialog` 自动接受、`will-prevent-unload` 放行、对话框缓冲 50 条、记录形如 `{ type, message, defaultPrompt? }`。差异：(1) 认领机制（08 号票）尚未存在，本票在容器创建（`web-contents-created`）时附着，08 号票接入认领后应改为认领时附着；调试会话代码暂在 `browser-guest.ts`，12 号票建 `browser/debug-session.ts` 时迁入。(2) 设计未提的两处补充，均有实测依据：`disableDialogs`——实测 `javascriptDialogOpening` 的 `hasBrowserHandler` 为 true，即 Electron 自己的对话框管理器仍会弹原生消息框（设计 570 行的待验证项），开启 `disableDialogs` 后原生框不再出现，而 confirm 仍经 CDP 得到 true（连续 4 次一致）；prompt 替身——Electron 41 在主世界里让 `prompt()` 直接抛错（`prompt() is not supported.`），根本不产生对话框事件，所以经调试会话 `Page.addScriptToEvaluateOnNewDocument`（`runImmediately: true`，否则首个文档不生效）注入替身返回默认值，经 `Runtime.addBinding` 报告内容；跨站子框架的 prompt 不受 Electron 限制，走 CDP 对话框事件，以默认值接受。(3) 实测命令不能等应答：容器还没有网页进程时 `Page.enable` 要到首次导航才返回，曾尝试“接管就绪后再加载首个网址”导致首个网页永不加载（E2E 3 例全失败），改为发出命令不等待，实测首个网页加载期间的对话框与替身均生效。
  - `node_modules/.bin/vitest run --project desktop-e2e apps/desktop/e2e/builtin-browser.e2e.test.ts`：3 例通过（新增 AC-36 对应部分：首个网页加载期间 alert/confirm/prompt 自动接受且脚本继续、prompt 取默认值与空串；getUserMedia、定位、通知请求与权限查询均被拒；beforeunload 不拦导航；401 页显示且服务端未收到 Authorization；下载请求到达服务端但下载目录为空、提示出现并可关闭；退出后桌面日志含对话框内容与权限、下载记录）。先红：临时注释掉调试会话接管后该用例在对话框一步失败，已恢复。没有对权限部分做先红：不拦截时 Electron 默认授予媒体权限，可能触发 macOS 的摄像头授权框。前台与 Dock 检查前台 0 次、Dock 0 次。
  - `node_modules/.bin/vitest run packages/i18n apps/desktop/src/main apps/desktop/src/shared apps/desktop/src/preload`：152 例通过；`tsc -b`、`oxlint`、`node scripts/check-docs.ts` 通过；改动的 TS 文件 `oxfmt --check` 通过（E2E 文件经 oxfmt 格式化）。
  - 未验证：Browser Mode（`browser-tab.browser.test.tsx` 新增“下载被拒提示可关闭、不遮挡工具栏”一例并在中文用例中断言「关闭提示」）本机未能运行——`~/Library/Caches/ms-playwright` 整个目录不存在（报 `chromium_headless_shell-1248` 缺失），协调方确认不下载 Playwright 浏览器；配置里没有系统 Chrome channel 或环境变量可替代。提示的对比度与 390px 未单独验证（沿用原提示的样式与背景）。真实可见窗口下是否有原生对话框闪现没有在可见模式验证（`disableDialogs` 由实验确认 Electron 直接返回，不进入消息框路径）。多网页 tab 与页面开出的新 tab 尚未实现（07 号票），限制按分区与每个容器实施，未单独验证。
  - 环境记录：worktree 的 `pnpm install` 因代理拉不到 Electron 二进制与部分 tarball，从主检出 APFS 克隆了 `node_modules/electron/dist` 与 `path.txt`；`pnpm run package` 的运行前依赖校验会因网络重试卡住，E2E 以 `npm_config_verify_deps_before_run=false` 运行。未观察到并发干扰。
  - 文档影响：`docs/subsystems/builtin-browser.md` 新增“被拒绝或自动处理的网页行为”一节（权限、HTTP 认证、下载、JS 对话框、离开确认的表现与实施，对话框接管方式、缓冲与局限），验证一节补 E2E 覆盖范围，删去“尚未按内置浏览器规则收紧”的旧说法。
