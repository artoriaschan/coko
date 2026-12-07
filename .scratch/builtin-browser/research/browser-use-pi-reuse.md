---
kind: reference
description: "browser-use 官方 TypeScript 版（@browser_use/pi 0.2.0）的可复用性：公开导出、execute 入口、CDP 传输、用到的 CDP 方法、与 pi 的版本关系，以及当依赖用与搬源码各自要做的事。"
lifecycle: active
---

# browser-use TypeScript 版的可复用性

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。只读检查 `browser-use/browser-use-pi` 的克隆，`6a838a9`（2026-11-29），npm 包 `@browser_use/pi` 0.2.0，MIT。没有执行其中的代码。证据路径相对该仓库根目录。

## 一句话结论

页面感知和动作所在的 `AxHelpers` 没有导出，但主类 `BrowserUse` 有公开的 `execute(code)`，不经过模型就能执行一段脚本，所以这个包可以当依赖用。它的脚本进程直连 CDP 的 WebSocket，接 Electron 内嵌页面时需要宿主提供一个浏览器级的 CDP 端点。`ax.ts` 本身只用页面级 CDP，自包含，搬进宿主后可以直接接到 `webContents.debugger`。

## 1. 导出面

- `package.json:11-16` 只导出 `./dist/index.js`，子路径被 exports 拦住。
- `src/index.ts:51-62,761-771` 导出 `BrowserUse`、`Browser`、`CDP`、`Page`、`Tabs`、`AXNode`、`CellError`、`formatEvent`、`exportRecording`，以及 `DomainOptions`、`SensitiveData` 两个类型。`AxHelpers`、`fillSecret`、`installDomainPolicy` 没导出。
- `Page.snapshot()`（`src/page.ts:201`）返回原始节点数组，不是给模型看的紧凑文本。

## 2. 不带循环的公开入口

- `BrowserUse.execute(code, { timeoutMs, signal })`：注释为 “Direct browser code. Use the same page and variables as the agent.”，直接调用运行时执行（`src/index.ts:685-711`）。
- `Browser.pending()` 加 `connectBrowser(cdpUrl, { targetId })`：不由它拉起浏览器，连到宿主给的地址，可指定已有 target（`src/index.ts:721-729`）。
- `cdpHeaders` 选项：连接时带自定义请求头（`src/index.ts:124-130`）。
- 构造时必须给 `provider/model` 形式的模型名，且该模型要在 pi 模型集合里注册；只有 Browser Use 网关模型才要求 `BROWSER_USE_API_KEY`（`src/index.ts:147-191`）。不调用 `run()` 时模型不会被调用。

## 3. CDP 传输

- 连接流程：http(s) 端点先请求 `/json/version` 拿 `webSocketDebuggerUrl`，再 `new WebSocket`（`src/cdp.ts:168-180`）。
- 没有正式的 transport 接口。构造器是 `private constructor(socket: WebSocket | undefined, timeoutMs)`（`cdp.ts:67`），运行时可以传入任何长得像 WebSocket 的对象，测试里就是这么用的（`test/ax-state.test.mjs:9-33`）。
- 假 socket 要满足：收到 JSON `{id, method, params, sessionId}`（`cdp.ts:345`）；回 `message` 事件，内容是 `{id, result | error}` 或 `{method, params, sessionId}`（`cdp.ts:72-96`）；依赖全局 `WebSocket.OPEN`（`cdp.ts:317`）。
- `cdp.ts:2` 引入了 `browser.ts` 里的 `approveChromeConnection`（macOS 上会调 osascript，`browser.ts:408`），搬源码时要剥掉。

## 4. 用到的 CDP 方法

`ax.ts` 里的感知和动作全是页面级的。

- 页面级：`Accessibility.getFullAXTree` / `getPartialAXTree`；`Page.getFrameTree` / `handleJavaScriptDialog` / `javascriptDialogOpening`；`DOM.resolveNode` / `describeNode` / `scrollIntoViewIfNeeded` / `getNodeForLocation` / `focus`；`Runtime.evaluate` / `callFunctionOn` / `getProperties` / `releaseObject` / `releaseObjectGroup`；`Input.dispatchKeyEvent` / `insertText`；`Network.enable` 及其事件。`page.ts` 补充 `Page.enable` / `navigate` / `captureScreenshot`、`Runtime.enable`、`Input.dispatchMouseEvent`。
- 浏览器级：

  | 方法 | 位置 | 用途 |
  | --- | --- | --- |
  | `Target.attachToTarget` | `page.ts:124` | 附着到页面 |
  | `Target.createTarget` / `getTargets` / `closeTarget` | `page.ts:306-309,295` | 新建、列出、关闭标签页 |
  | `Target.activateTarget` | `worker.ts:566` | 切到前台 |
  | `Target.setAutoAttach` / `attachedToTarget` | `policy.ts:153,100` | 域名守卫拦截弹窗和 iframe |
  | `Browser.setDownloadBehavior` / `downloadWillBegin` | `worker.ts:52,76` | 下载 |
  | `Target.getTargetInfo` 及 iframe 父子映射 | `cdp.ts:288-305` | iframe 父子关系 |

- 缺了浏览器级 CDP 会失效的：多标签页的新建、列出和切换，弹窗拦截，下载事件。同进程 iframe 的 AX 树不受影响（`ax.ts:361`）；跨进程 iframe 被跳过（`ax.ts:344`）。

## 5. 给模型的工具形态

给模型的是写代码的 REPL，不是离散工具（`src/agent.ts:495-509`）：`javascript({code})`、`finish`、`finish_from_js`，可选的 pi-coding-agent 研究工具，以及用户传入的工具。`bu.state()`、`bu.click(id)`、`bu.type(id, text, {enter})` 是 ultrafast 模式下注入 REPL 的全局函数（`worker.ts:178`）。

返回格式：状态头 `[state] <title> | <url>`；每个控件一行 `[id] role "name" = "value" states`，新出现的 id 前加 `*`；以 `[/state]` 结尾（`ax.ts:461,483,517`）。动作回执 `[ok] click [id] role "name" -> navigated to <url> / page changed / no change`（`ax.ts:648`）。

## 6. 与 pi 的关系

- 依赖钉在 `pi-agent-core`、`pi-ai`、`pi-coding-agent` 的 `0.87.1`（`package.json:39-41`）。Coko 是 `pi-agent-core` / `pi-ai` / `pi-mcp` 的 `1.4.0`，没有 `pi-coding-agent`。
- 它不是 pi 扩展，自己 `new Agent` 起循环（`agent.ts:460`）。
- 当依赖用会装进两份 pi。只调 `execute(code)` 时不跨边界传 pi 的类型。

## 7. 运行时要求

- `engines` 要求 `node >=22.19`、`bun >=1.3.14`（`package.json:7-10`）。
- REPL 跑在 `child_process.fork` 出来的 worker 里，`env: {}` 加 IPC（`runtime.ts:136-142`）。可执行文件取 `process.execPath`，或由 `BROWSER_USE_NODE` 指定（`runtime.ts:11-30`）。在以 `ELECTRON_RUN_AS_NODE` 运行的 sidecar 里这样拉起是否可行，没有核实。
- 脚本进程里有 `process`、`require`、`fetch`，文档明说不是安全沙箱。详见 [脚本执行环境比对](script-runtimes.md)。

## 8. 自包含程度

- 行数：`ax.ts` 758、`page.ts` 318、`cdp.ts` 417、`worker.ts` 580、`runtime.ts` 388、`policy.ts` 237。
- `ax.ts:1-4` 只依赖 `node:timers/promises`、`devtools-protocol`（仅类型），以及 `./page.js`、`./cdp.js`（都是 `import type`）。实际用到 `Page` 的 `cdp`、`evaluate`、`info`、`clickAt`、`sessionId`，用到 `CDP` 的 `send`、`observeEvent`。
- 三块逻辑的位置：AX 树到紧凑文本 `ax.ts:345-549`；点击和输入带回执 `:551-757`（依赖 `settle` / `probe` / `trackNetwork`，`:113-304`）；可操作性校验 `:58-84`、`:586-627`。
- 许可证：MIT，`Copyright (c) 2026 Browser Use contributors`（`LICENSE:1-3`），`src` 文件没有文件头版权声明。

## 9. 安全机制的位置

| 机制 | 位置 | 是否需要浏览器级 CDP |
| --- | --- | --- |
| 域名守卫 | `policy.ts:59-163` | 弹窗和 iframe 拦截需要；单页的 Fetch 拦截是页面级 |
| secret 输入 | `policy.ts:166-237` | 不需要 |
| 输出脱敏 | `history.ts:22` | 与 CDP 无关 |
| JS 对话框 | `cdp.ts:17-31,216-260`、`ax.ts:121-133` | 不需要 |
| 下载 | `worker.ts:37-83` | 需要 |

## 两条用法各要做的事

**当依赖用**

- 提供浏览器级的 CDP 端点（宿主要写代理），或接受它自己拉起浏览器。
- 接受脚本进程不是沙箱、变量跨调用保留。
- 两份 pi 并存；在 Electron 下确认脚本进程能拉起。

**搬源码**

- 复制 `ax.ts`，删掉 REPL 专用部分（`printed`、`AX_PROMPT`、`UPLOAD` 文案）。
- 写 `Page` 和 `CDP` 的适配层，接到 `webContents.debugger.sendCommand` 和它的 `message` 事件。
- 导航、按键、滚动可从 `page.ts:218-271` 移植；下载改用 Electron 的 session `will-download`。
- 保留 MIT 许可声明；可选移植 `test/ax-state.test.mjs` 的假 socket 测试。

Coko 采用搬源码，取舍过程见 [问答记录](../grilling.md)。

## 验证范围

只读源码。`ax.ts` 用到的 CDP 方法在 `webContents.debugger` 上是否都可用，没有实测。
