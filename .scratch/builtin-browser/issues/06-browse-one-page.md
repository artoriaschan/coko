# 06: 在右栏浏览一个网页

**What to build:** 右栏的浏览器页从占位变成能用的浏览器。用户在地址栏输入网址后网页加载出来，可以后退、前进、刷新或停止，可以在系统浏览器中打开当前网页；加载中和加载失败有各自的状态。登录态保存在内置浏览器自己的持久数据里，重启后还在。只能打开 http 和 https 的网址，本机文件、应用自己的页面和 Sidecar 的端口打不开。本票每个 Session 只有一个网页，Agent 还不能操作它。

**规格场景:** [spec](../spec.md) 的 BR-05 至 BR-08、BR-15（用户导航与页面自身跳转）、BR-20、BR-21；AC-32；AC-29 的地址校验部分；AC-35 的“重启后请求带着之前的 cookie”部分；AC-40 的工具栏与加载状态部分；界面文案表的前四行。

**设计依据:** [DeepSeek Harness 研究](../research/deepseek-harness.md)第 3、5 节的面板外壳与 webview 安全收紧；[ZCode 研究](../research/zcode.md)第 9 节的主窗口导航边界；[设计系统规格](../../../docs/tech-stack/ui-design-system.md)里已定的浏览器工具栏几何；[界面约定](../../../docs/tech-stack/ui.md)。

**文档影响:** [工作台](../../../docs/subsystems/workbench.md)去掉“浏览器页目前是占位”；[架构](../../../docs/tech-stack/architecture.md)说明主窗口允许浏览器页创建网页容器及收紧措施；新增内置浏览器子系统文档的初版，写用户侧行为与地址限制。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Closed: true

- [x] 浏览器页里有一个真实的网页容器。主窗口允许它存在；容器附着时由主进程强制覆盖配置：关闭 Node 集成、开启上下文隔离与沙箱、固定使用内置浏览器的持久分区、不带预加载脚本。不是浏览器页创建的容器被拒绝附着。主窗口自身仍不能离开应用协议。
- [x] 地址栏输入网址回车后加载；没有协议时补 `https://`；补完仍不是合法的 http 或 https 网址时不导航并显示提示（AC-32）。
- [x] 后退、前进按钮的可用状态与页面历史一致；刷新在加载中变为停止；「在系统浏览器中打开」把当前网址交给系统（AC-32）。
- [x] 加载中有状态指示；加载失败显示原因和「重试」，证书错误按加载失败处理。
- [x] `file:`、应用协议及其他非 http(s) 协议，以及指向 Sidecar 监听端口的本机地址（含各种本机写法），在地址栏输入和页面自身跳转两种情况下都被拦截并显示提示；本机其他端口可以访问（AC-29 的地址校验部分）。
- [x] 在网页里设置的 cookie 在应用重启后仍随请求发送；内置浏览器的数据位于应用数据目录内，与系统浏览器无关（AC-35 的对应部分）。
- [x] tab 标题为页面标题，没有标题时显示主机名。
- [x] 文案进 i18n 的 browser 域，中英文；明暗主题、390px 宽度与键盘操作按界面约定验收。
- [x] 测试：地址校验的单元测试；Browser Mode 覆盖工具栏与各状态，网页容器用替身；Electron E2E 用本机静态页服务覆盖 AC-32、地址拦截与 cookie 跨重启。测试只访问本机。
- [x] 按 UI 调试约定静默验证，说明哪些交互未在真实指针或原生层验证；实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-07：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：地址规则为 main 与 renderer 共用的纯函数（`apps/desktop/src/shared/browser-address.ts`）；主进程收紧在 `apps/desktop/src/main/browser-guest.ts`（附着只放行 `persist:coko-browser` 分区并覆盖配置、网页容器 `will-navigate` 拦截、分区 `webRequest` 拦截 Sidecar 端口），主窗口 `webviewTag: true` 但自身仍只停留在 `coko-app://app`；被拦下的主框架导航经新 IPC `coko:browser-blocked` 通知浏览器页提示。浏览器页 `browser-tab.tsx` 接入 `<webview>`，右栏 tab 经 `browserTitleStore` 显示页面标题或主机名；右栏布局数据形状未改（只在 `right-panel.tsx` 读标题）。文案进 i18n `browser` 域，删去占位文案。
  - 实测发现两点并据此设计：页面跳转到 `file:` 由 Chromium 在网页进程内拒绝，不产生 `will-navigate`，浏览器页按控制台错误 `Not allowed to load local resource:` 提示（页面引用 `file:` 子资源时也会提示，已在代码与子系统文档注明）；`webRequest` 取消的主框架请求不触发 `did-fail-load`，所以改由主进程主动通知。Chromium 的 `URL` 把主机名中的空格转义而不报错（Node 报错），地址栏先按空白拒绝。
  - `pnpm exec vitest run apps/desktop/src/shared/browser-address.test.ts`：8 例通过（先红后绿）。
  - `pnpm exec vitest run --project desktop-renderer apps/desktop/src/renderer/features/right-panel/browser-tab.browser.test.tsx`：10 例通过（工具栏状态、提示、加载中/失败与重试、拦截提示、中英文、明暗主题对比度、390px、键盘）。
  - `pnpm exec vitest run --project desktop-renderer apps/desktop/src/renderer/features/right-panel apps/desktop/src/renderer/app/app.browser.test.tsx apps/desktop/src/renderer/app/right-panel-shortcuts.browser.test.tsx`：106 例中 1 例因断言旧占位页失败，按新行为更新 `app.browser.test.tsx` 的该用例后单独重跑通过。
  - `pnpm exec vitest run --project desktop-e2e apps/desktop/e2e/builtin-browser.e2e.test.ts`：2 例通过（AC-32、地址栏与页面跳转对 `file:`、应用协议、`mailto:`、Sidecar 端口四种本机写法的拦截、本机其他端口可用、容器配置与伪造容器被拒、cookie 跨重启与分区目录位于 userData）。临时放开附着校验后该用例按预期失败，已恢复。
  - `pnpm exec vitest run --project desktop-e2e apps/desktop/e2e/right-panel-persistence.e2e.test.ts`：2 例通过。
  - `pnpm exec vitest run packages/i18n apps/desktop/src/main apps/desktop/src/shared scripts`：180 例通过；`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:docs` 通过。E2E 未出现超时，未观察到并发干扰。
  - 静默 UI 验证：`COKO_E2E_BACKGROUND=1` 启动（CDP 9237、临时 userData 与 COKO_HOME），agent-browser 截图核对了地址提示、本机页面加载后 tab 标题、加载失败页与重试；结束后关闭会话、应用与静态服务。未在真实指针或原生层验证：真实鼠标 hover、Tooltip 出现时序、窗口前台状态下的 `<webview>` 合成与焦点切换；「在系统浏览器中打开」只验证到 `shell.openExternal` 收到网址（E2E 替换），未真的打开系统浏览器。证书错误按加载失败处理沿用 Chromium 默认（拒绝并触发 `did-fail-load`），没有用 HTTPS 测试服务单独验证。
  - 已知范围外：新窗口一律拒绝（BR-16 未做）；站点权限请求、下载、HTTP 认证、JS 对话框仍是 Electron 对该分区的默认处理（09 号票）；切走浏览器 tab 后网页卸载（08 号票）。
  - 文档影响：新增 `docs/subsystems/builtin-browser.md`（用户侧行为、地址限制、主进程三层实施、验证入口）并登记到 `docs/README.md`；`docs/subsystems/workbench.md` 去掉“浏览器页目前是占位”；`docs/tech-stack/architecture.md` 说明主窗口允许浏览器页创建网页容器及收紧措施。
  - 合入 `claude/builtin-browser`（含 04 号票的 tab 标识改为种类加实例）后：`right-panel.tsx` 与 `workbench.md` 冲突已解决（浏览器 tab 标题按 `definition.id === 'browser'` 取网页标题）；重跑 typecheck、lint、check:docs、右栏与 App 的 Browser Mode（107 例）、地址与主进程单元（152 例）、`builtin-browser` 与 `right-panel-persistence` 两个 E2E（4 例），均通过。
