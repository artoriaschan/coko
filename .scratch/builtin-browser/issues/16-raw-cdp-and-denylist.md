# 16: 原始 CDP 与拒绝名单

**What to build:** 脚本里可以用 `page.cdp(method, params)` 向当前网页发送一条原始 CDP 命令，用于高层函数覆盖不到的场景。它在站点被允许后才可用。一份固定的拒绝名单在任何权限模式与规则下都生效，挡住两类命令：能读写其他站点的 cookie 与存储的命令，调试器与浏览器级的控制命令。经原始 CDP 发起的导航同样受地址限制与站点判定约束。`page.cdp` 与拒绝名单在同一张票里交付，不出现没有名单的中间状态。

**规格场景:** [spec](../spec.md) 的 BR-15 的原始 CDP 部分、BR-29 的 `page.cdp`、BR-48；AC-28；AC-39 的 `page.cdp` 部分。

**设计依据:** 03 号票的设计提案中拒绝名单的具体条目与判定方式；[程小帮研究](../research/chengxiaobang.md)第 7 节按方法分级的做法；[Python 集成面研究](../research/browser-use-python-integration.md)第 4 节 browser-use 对原始 CDP 的限制。

**文档影响:** 内置浏览器子系统文档说明 `page.cdp`、拒绝名单覆盖的两类命令与理由，并明说密码框限制与站点许可拦不住什么；[权限判定与审批](../../../docs/subsystems/permissions.md)注明拒绝名单不受模式与规则影响。

**Blocked by:** 12 Agent 读页面状态并按 id 点击、输入；14 站点许可：首次访问询问，允许后继续

**Status:** ready-for-agent

- [x] `page.cdp(method, params?)` 把命令发到当前网页的调试会话并返回结果；站点判定与其他函数相同。
- [x] 拒绝名单在主进程执行端实施：名单两类中各至少一条命令经 `page.cdp` 发送时不到达调试会话，函数抛错并说明该命令不可用；full-access 与任何允许规则都不能放行（AC-28）。
- [x] 名单覆盖能列出或读写当前站点之外的 cookie 与存储的命令，使被允许访问站点 A 的脚本读不到站点 B 的 cookie；这一条在真实页面上有用例验证。
- [x] 经 `page.cdp` 发起的导航：目标为 `file:`、应用协议或 Sidecar 端口时被拒；目标为未被允许的站点时走站点判定（AC-28 的导航部分）。
- [x] 名单之外的只读命令照常到达并返回真实结果（AC-39 的对应部分）。
- [x] 单条命令的参数大小有上限，超过时抛错。
- [x] 测试：执行端对假调试会话的单元测试覆盖 AC-28 与名单的全部条目；Electron E2E 用两个本机站点覆盖跨站 cookie 读不到和 AC-39 的对应部分。
- [x] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。名单按规格 BR-48 的三类（2026-12-08 用户确认，本票正文写“两类”已过时）与设计的条目表实施，并补充若干条目（见“与设计的差异”）。完成依据与实际执行的检查如下。
  - 实现：协议 `BrowserFunction` 加 `page.cdp`，`BrowserErrorCode` 加 `cdp-denied`。主进程新增 `apps/desktop/src/main/browser/cdp-policy.ts`（`checkCdp(method, params)`：先按域整体拒绝、再按方法、再按参数，方法名不分大小写；`Page.navigate` 返回目标网址交给地址限制；导出 `DENIED_DOMAINS` 与供守卫用的 `REVIEWED_DOMAINS`）。`executor.ts` 的 `page.cdp`：`method` 须为 `域.方法`、`params` 须为对象且 JSON ≤ 256 KB（否则 `invalid-argument`）→ 拒绝名单（`cdp-denied`，消息 “page.cdp: <method> is not available in the built-in browser.”，日志 `browser cdp denied`）→ `Page.navigate` 的 `isBlockedUrl`（`blocked-address`）→ 取网页容器与站点复核 → `host.debug.send`；单条 10 秒超时（`internal`，超时的命令不阻塞同一 Session 的队列）、应答 JSON > 1 MB 报 `invalid-argument`。名单在取网页容器之前判定，被拒的命令不加载网页。不带 `urls` 的 `Network.getCookies` 改为 `urls: [当前网址]`。Sidecar `browser.ts`：`BrowserFunctionName` 与 `browserGlobals` 加 `page.cdp`，经 `nested('page.cdp', page, { method, params? }, target)`，`Page.navigate` 的 `target` 为 `params.url` 的站点，其余按当前站点判定；工具说明加一行（快照 `tests/fixtures/browser-tool/tool-description.txt` 同步手改）。
  - 拒绝名单全文：整体拒绝的域 `Target`、`Browser`、`SystemInfo`、`Tethering`、`Extensions`、`PWA`、`Cast`、`DeviceAccess`、`Security`、`ServiceWorker`、`BackgroundService`、`Debugger`、`Memory`、`Tracing`、`HeadlessExperimental`、`BluetoothEmulation`、`SmartCardEmulation`、`Storage`、`DOMStorage`、`IndexedDB`、`CacheStorage`、`FileSystem`、`Fetch`、`IO`、`WebAuthn`、`Autofill`、`FedCm`、`DigitalCredentials`；方法 `Network.getAllCookies`、`setCookie`、`setCookies`、`deleteCookies`、`clearBrowserCookies`、`clearBrowserCache`、`setCookieControls`、`deleteDeviceBoundSession`、`getResponseBody`、`searchInResponseBody`、`streamResourceContent`、`loadNetworkResource`、`replayXHR`、`takeResponseBodyForInterceptionAsStream`、`getResponseBodyForInterception`、`setRequestInterception`、`continueInterceptedRequest`，`Audits.getEncodedResponse`，`Page.deleteCookie`、`getResourceContent`、`searchInResource`、`getNavigationHistory`、`navigateToHistoryEntry`、`addScriptToEvaluateOnNewDocument`、`addScriptToEvaluateOnLoad`、`setDownloadBehavior`、`waitForDebugger`、`close`，`DOM.setFileInputFiles`、`getFileInfo`；按参数 带 `urls` 的 `Network.getCookies`、带 `scriptToEvaluateOnLoad` 的 `Page.reload`、带 `data.files` 的 `Input.dispatchDragEvent`。`Target.setAutoAttach` 随 `Target` 域一起拒绝（只供主进程内部使用）。
  - 接缝 2 `apps/desktop/src/main/browser/executor.test.ts` 新增 6 例（全文件 14 例通过）：名单外命令到达假调试会话并返回结果（AC-39 的 page.cdp）；名单全部条目（测试里独立写出的域 × 2 个方法、方法、按参数、`Target.attachToTarget` / `getTargets` / `attachToBrowserTarget` / `setAutoAttach`、`Browser.getVersion`、`Storage.getCookies`、大小写变体）都以 `cdp-denied` 与固定文案失败且 `sent` 为空，Sidecar 已放行的请求（任何模式与规则）也一样（AC-28）；`Network.getCookies` 改写与不带文件的拖放照常；`Page.navigate` 的 `file:`、应用协议、Sidecar 端口两种写法被拒且不到达、其他网址发出（AC-28 的导航部分）；参数不合法与 256 KB 上限、站点复核；10 秒超时与 1 MB 结果上限（假时钟）。先红后绿：实现前 6 例失败。`cdp-policy.test.ts` 1 例：读取 playwright-core 1.64 随附的 `types/protocol.d.ts`，59 个域都已分类且两表不重叠；临时把 `WebMCP` 移出放行表时失败，已还原。
  - 接缝 1 `tests/integration/sidecar-browser-approvals.test.ts` 新增 1 例：default 模式下 `page.cdp('Runtime.evaluate')` 出现站点 a.test、label `page.cdp` 的请求，允许一次后 `page.cdp('Page.navigate', { url: 'https://b.test/next' })` 出现 b.test 的请求，主进程收到的 `args` 为 `{ method, params }`、`expectedSite` 为 a.test。变异：把导航判定改为按当前站点时该例失败，已还原。browser 两个集成文件 16 例通过。
  - 接缝 3 新文件 `apps/desktop/e2e/builtin-browser-cdp.e2e.test.ts`（`COKO_E2E_BACKGROUND=1`，globalSetup 构建）1 例通过，前台 0 次、Dock 0 次：两个本机站点 127.0.0.1（A，HttpOnly cookie `a_token`，嵌入 localhost 的 iframe）与 localhost（B，顶层访问写入 `b_secret`），full-access；A 上的脚本 `page.cdp('Network.getCookies')` 只得到 `a_token`，`Network.getAllCookies`、带 B 网址的 `getCookies`、`Storage.getCookies`、`Target.getTargets` 被拒，`Page.navigate` 到 `file:///etc/hosts` 报 “The built-in browser can't open this address.”，`Runtime.evaluate` 读到真实标题 `A`（AC-28 跨站 cookie、AC-39 的 page.cdp）。临时去掉 `getCookies` 的网址改写时该例在 cookie 一行失败（Chromium 缺省带上 iframe 框架网址的 cookie），已还原——这是设计“不带 urls 的 getCookies 放行”的缺口，已在实现里补上。
  - 其他：`pnpm typecheck`（`tsc -b`）、改动文件的 oxlint 与 oxfmt、`pnpm check:docs` 通过；`packages/protocol`、`packages/agent/src/tools`、`apps/desktop/src/main/browser` 与 browser 两个集成文件共 26 文件 264 例通过。未跑全量 `pnpm test` 与其他 E2E 文件。
  - 文档影响：`docs/subsystems/builtin-browser.md`（函数表加 `page.cdp`；新增“原始 CDP”一节：检查顺序与限额、`getCookies` 改写、三类拒绝名单与理由、完整性守卫、站点许可与名单拦不住什么——当前站点的一切含 HttpOnly cookie、密码框只约束高层输入函数、共用调试会话的 `*.disable` 不在名单内；嵌套调用一段补 `Page.navigate` 的地址限制；验证清单；description）；`docs/subsystems/permissions.md`（权限类 browser 一行注明拒绝名单不受模式与规则影响）；`packages/protocol/README.md`（`page.cdp` 与 `cdp-denied`）。
  - 与设计的差异：(a) 名单在设计条目之外补充：整体拒绝 `Debugger`（BR-48 的“调试器”，且暂停会让网页停住）、`Memory`、`Tracing`、`HeadlessExperimental`、`BluetoothEmulation`、`SmartCardEmulation`（浏览器级 / 设备级）、`FileSystem`（按存储键读其他站点）、`DigitalCredentials`（凭据）；方法 `Network.setCookieControls`、`deleteDeviceBoundSession`、`streamResourceContent`、`getResponseBodyForInterception`、`continueInterceptedRequest`，`Page.deleteCookie`、`getResourceContent`、`searchInResource`、`getNavigationHistory`、`addScriptToEvaluateOnLoad`、`waitForDebugger`、`close`，`Audits.getEncodedResponse`，`DOM.getFileInfo`，带 `scriptToEvaluateOnLoad` 的 `Page.reload`、带 `data.files` 的 `Input.dispatchDragEvent`。(b) 不带 `urls` 的 `Network.getCookies` 不是原样放行，而是改写为当前网址（E2E 证实原样放行会读到跨站 iframe 的 cookie）。(c) 完整性守卫读 playwright-core 随附的协议定义而不是 `devtools-protocol` 包（仓库没有这个依赖，不新增依赖）；其 Chromium 版本与 Electron 41 不同。(d) `checkCdp` 返回的 `navigation` 类型为 `unknown`，由执行端校验为字符串。(e) 结果超过 1 MB 用 `invalid-argument`，超时用 `internal`，没有新增错误码。
  - 未验证：Electron 41 自带 Chromium 的协议里存在、playwright-core 协议定义里没有的域（守卫覆盖不到，运行时按拒绝名单放行）；`Page.disable`、`Runtime.disable`、`Runtime.removeBinding` 等经共用调试会话对页面感知与对话框接管的影响；名单外命令的逐条安全审阅只覆盖到域与上述方法，未逐个核对 `Emulation`、`CSS`、`Overlay` 等域的全部方法；`browser_function` 的 `args` 2 KB 上限（设计限额表）未实施，`page.cdp` 的大参数会原样进入审批卡与 Hook；Windows；真实模型。

Closed: true
