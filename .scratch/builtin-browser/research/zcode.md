---
kind: reference
description: "ZCode v4.0.0 的 browser-use 实现：宿主内置的 node_repl 脚本工具、只含 skill 的官方插件与自研执行端的三层叠加，webview 加进程内调试通道，没有用 browser-use 官方库，以及方案的几次改向与理由。"
lifecycle: active
---

# ZCode 的 browser-use 实现

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。只读检查本机克隆的 `zai-org/ZCode`，`a4b44451`（2026-11-23），v4.0.0。没有运行其中的代码。证据路径相对该仓库根目录。文档与代码不一致时以代码为准，不一致之处单独标出。

## 一句话结论

一个脚本工具 `mcp__node_repl__js`，配一个只含 skill 的官方插件，加一个用 `<webview>` 和 `webContents.debugger` 自己实现的执行端。没有用 browser-use 官方库，也没有写装成浏览器的 CDP 代理。

## 1. 集成形态

三层叠加：ZCode 自己写的 `node_repl` MCP server，跑在 stdio 子进程里，只暴露一个 `js` 工具；官方插件 `browser-use`，manifest 里只声明 skill；宿主侧的 BrowserControl / CDP 执行链。

- 插件只贡献 skill；宿主只在 `id===browser-use@zcode-plugins-official && enabled` 时打开 `runtimeFeatures.browserUse`（`docs/browser-use/browser-use-plugin-runtime-boundary.md:5,19-31`、`apps/zcode-cli/packages/browser-use-plugin/.zcode-plugin/plugin.json:7`）。
- `node_repl` 由 core 注册（`apps/zcode-cli/packages/bootstrap/src/app/built-in-node-repl.ts:16-53`），用 stdio 传输（`apps/zcode-cli/packages/node-repl-host/src/server.ts:401-407`）。
- 插件可以带 stdio MCP、hook、skill 和 UI 页面，但高权限的 runtime 能力只认官方插件 id（`UI_PLUGIN.md:16-30`）。

## 2. 是否用官方库

所有 package.json 和 pnpm-lock.yaml 里都没有 browser-use、@browser_use/pi、browser-harness、cdp-use、puppeteer、stagehand。只有 `playwright-core@1.59.1`，用在两处：桌面端只读取它的 injected script 做 ARIA 快照和 locator（`packages/desktop/src/main/browserView/playwrightInjectedScriptSource.ts:32-47`）；CLI headless 模式直接用 Playwright 启动 Chromium。规格写的是 clean-room 自研、行为同构（`docs/browser-use/2026-07-10-browser-use-spec.md:3,41,52`）。

不一致：`TECH_STACK.md:591` 写插件版本 0.5.1，代码是 0.5.2。

## 3. 给模型的工具形态

只有脚本工具，没有离散浏览器工具。

- 参数 `{code, title, timeout_ms?}`；返回时图片块排在前面，然后是一个文本块（`apps/zcode-cli/packages/node-repl-host/src/tool-contract.ts:40-48`、`result.ts:168-169,217-228`）。
- 脚本 API：入口 `agent.browsers.get/getDefault/getForUrl/open`；标签页 `browser.tabs.list/get/new/finalize`、`browser.user.openTabs/claimTab`；Tab 方法 `goto/back/forward/reload/screenshot/setViewportSize/getJsDialog`；`tab.playwright` 上的 `domSnapshot`、`getBy*`、`locator`、`frameLocator`、`evaluate`、`waitFor*`、`expectNavigation`；逃生口 `tab.cua`（坐标）、`tab.dom_cua`（节点）（`apps/zcode-cli/packages/browser-use-plugin/docs/overview.md:73-120`）。
- 页面内任意 JS：有，走 `playwright.evaluate`，底层是 CDP `Runtime.evaluate`，超时上限 3 秒（`packages/desktop/src/main/browserView/browserPlaywrightExecutor.ts:188-221,260-271`、`browserPlaywrightTimeout.ts:1-13`）。
- 原始 CDP：没有开放。测试矩阵里对应项 BCP-090 状态是待实现，要求三重门控（`docs/testing/browser-use-coverage-matrix.md:208`）。
- 页面状态默认用 Playwright 的 AI / ARIA 快照，返回前删掉 `[ref=]` 并压平无语义容器（`browserPlaywrightDomSnapshot.ts:87-118,257`）。
- 测试里的调用示例：`domSnapshot()` → `getByLabel('Name').fill('ZCode')` → `getByRole('button',{name:'Submit'}).click()`（`apps/zcode-cli/packages/browser-use-plugin/test/headless-browser.e2e.test.ts:105-111`）。

## 4. 脚本执行环境

MCP 子进程按工作区共享。每次 `js` 调用新建一个一次性 `worker_thread`，在里面建 vm context，执行完就销毁（`server.ts:309-345`）。

- stateless 的含义：global、timer、模块缓存都不跨调用保留；页面和标签页的连续性由宿主负责（`docs/mcp-stateless-node-repl.md:15-16,26`）。
- 无沙箱：`require` 基于 cwd，可以加载任意模块；`process` 外层包了一层保护，只防止脚本写坏 stdio 协议或终止宿主进程。
- 同一会话的调用串行，不同会话可以并发（`server.ts:221-235,257-285`）。默认 60 秒，上限 120 秒，可中断。
- 给模型最多 64 KiB（保留尾部），超出部分存为会话附件（`apps/zcode-cli/packages/core/src/mcp/index.ts:209-216`）。图片没有张数上限。

不一致：插件 README 写 “imports limited to node:* / file://”（`apps/zcode-cli/packages/browser-use-plugin/README.md:7`），与代码不符。

## 5. 页面容器与进程划分

- 网页放在渲染层的 `<webview>` 里，partition 为 `persist:zcode-embedded-browser`（`packages/ui/src/browser-use/BrowserViewportSurface.tsx:166`）。
- 执行目标两个：桌面内置浏览器，和 CLI 加 `--browser-use=headless` 时 Playwright 启动的 Chromium。extension 后端只有 schema。
- 通信链：`js` 调用的 worker → 本进程 broker 代理（unix socket，NDJSON 加 token）→ agent 进程里的 BrowserControlPort → 协议反向请求 `interaction/browserExecute` → host（utilityProcess）→ Electron main。消息粒度是一条 `BrowserCommand`（`apps/zcode-cli/packages/node-repl-host/src/browser-bridge.ts:94-108`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/browser-control-broker.ts:63-70`）。
- 窗口隐藏时仍能截图；窗口最小化的场景没有验收（`docs/testing/browser-use-coverage-matrix.md:100,141-142`）。

不一致：`docs/product-capability-map.md:193` 仍写 WebContentsView。

## 6. CDP 用法

- 在 webview guest 上调 `webContents.debugger.attach("1.3")`，没有远程调试端口，没有 CDP 代理，不模拟浏览器级 `Target.*`（`packages/desktop/src/main/browserView/browserGuestManager.ts:798,3702,3766`）。
- `Target.attachToTarget` 只在 guest 自身会话内用来接跨进程 iframe（`browserPlaywrightLocatorExecutor.ts:1089`）。
- 鼠标走 `Input.dispatchMouseEvent`；键盘在主 frame 走 `sendInputEvent`，在跨进程 iframe 走 CDP（`browserCommandInput.ts:133,304-333`）。

## 7. 用户怎么显式调用

没有专用斜杠命令，也没有 @ 浏览器。四个入口：设置页的内置浏览器控制开关（就是插件启停）；用 `/control-browser` 或 `$` 选择 skill；网页元素选取器把元素作为 chip 加进输入框（`docs/ui/web-element-context.md:5-11`）；浏览器面板开着时系统自动注入 `<in-app-browser-context>` 并标注不是用户指令（`apps/zcode-cli/packages/core/src/runtime/helpers/conversation.ts:163-172`）。

## 8. 按需加载

工具搜索默认关闭，所以 `js` 默认常驻（`packages/shared/src/app-runtime-preferences.ts:9`）。打开工具搜索后 MCP 工具默认延迟加载，`node_repl` 没有设 `alwaysLoad`。API 文档由模型在 `js` 里调 `browser.documentation()` 一次性读入。

## 9. 权限与站点策略

- 审批按工具，不按站点、不按动作。`js` 按 high / system 级别审批：build 模式每次询问（可选始终允许），guarded / yolo 模式直接放行（`apps/zcode-cli/packages/core/src/mcp/index.ts:185-196`）。
- 发消息、支付、上传等动作级确认在矩阵里都是待实现（`docs/testing/browser-use-coverage-matrix.md:194-208`）。
- 只能导航到 `http` / `https` / 精确的 `about:blank`。
- 网页权限请求默认拒绝加弹窗，弹窗超时 20 秒（`docs/browser-use/2026-10-08-embedded-browser-permission-governance-spec.md:53,55`）。
- 主窗口禁止所有外部顶层导航；webview 统一强制 sandbox 和 contextIsolation（`docs/security/main-window-navigation-boundary.md:18-31`、`packages/desktop/src/main/desktopWindowChrome.ts:776-800`）。

## 10. 登录态与数据

桌面端所有会话和项目共用一个持久 partition。支持一次性导入系统 Chrome 的 Cookie 和 LocalStorage，之后不再同步（`packages/desktop/src/main/browserDataManager.ts:33,101-170`）。CLI headless 每个会话一个临时 BrowserContext。

## 11. 多标签页、归属与并发

- 标签页按（窗口, workspaceKey, sessionId）隔离，进程存活期间保留，重启后不恢复（`docs/browser-use/2026-07-14-browser-tab-conversation-isolation-spec.md:26-41`）。
- 每个窗口最多 32 个，按 LRU 关闭。
- 子代理共用父对话的标签页。
- 用户与 agent 同时操作没有锁或接管机制，只有操作中标识。

不一致：skill 描述仍写着 “Main agent only.”（`apps/zcode-cli/packages/browser-use-plugin/skills/control-browser/SKILL.md:3`），但子代理实际可用。

## 12. 网页特殊行为与注入防护

`setWindowOpenHandler` 把弹窗转成内部标签页；有 `getJsDialog` / `handleDialog`；支持下载事件；上传明确不支持，返回 `capability_unsupported`。只在 skill 和文档的文字里声明页面内容不可信，工具结果本身没有不可信标记。

## 13. 演进线索

| 改动 | 文档里的理由 | 证据 |
| --- | --- | --- |
| 最初计划（06-05）是按会话注入的 HTTP MCP 加一个离散工具，从未实现 | — | `docs/plans/browser-use/2026-06-05-browser-use-mcp-integration-plan.md:3,9` |
| 容器从 WebContentsView 改回 `<webview>` | 原生视图总盖在 DOM 之上，菜单被挡住，还有定位类缺陷 | `docs/browser-use/2026-07-08-webview-cdp-on-guest-pivot-spec.md:7-15` |
| 执行形态从进程内持久 REPL 改为 stdio MCP，再改为每次调用一次性 worker | — | `docs/browser-use/2026-07-13-node-repl-mcp-runtime-spec.md:3-9` |
| 否决独立的 browser_use MCP（create / js / close 加 handle） | 改变了工具身份、提示词、权限卡和生命周期语义 | `docs/browser-use/2026-07-28-stateless-browser-use-mcp-spec.md:7-14` |
| 删掉 `js_reset` 和 `js_add_node_module_dir` | 调用量为 0；`js_reset` 永远返回成功，会诱发模型死循环 | `docs/mcp-stateless-node-repl.md:103-121` |

测试矩阵共 224 条场景（`docs/testing/browser-use-coverage-matrix.md:17-320`）。

## 对 Coko 有什么意义

- 印证了：`<webview>` 容器；每次调用全新作用域；函数回主进程在进程内调试通道上执行；用 skill 提供显式入口。
- 与 Coko 不同：ZCode 没有开放原始 CDP；审批按整次脚本调用，不按站点；脚本写法是 Playwright 风格；子代理可用；浏览器环境自动注入。
- Playwright 风格的脚本写法作为后续可选方案记录，Coko 当前采用 browser-use 官方 TS 版的写法。

## 验证范围

只读源码与文档。没有运行 ZCode，没有核对各规格的实施状态。
