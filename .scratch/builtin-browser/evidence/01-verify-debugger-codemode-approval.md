---
kind: evidence
description: "01 号验证票的实测：<webview> 进程内调试会话上的 CDP 命令、附着期间的用户操作与开发者工具、后台网页的读取与截图、pi-codemode 在 Sidecar（含打包产物）中运行、脚本中途的嵌套审批。"
lifecycle: active
---

# 01 调试通道、后台网页、pi-codemode 与执行中途审批验证

## 验证对象

- [规格](../spec.md)“实施顺序与验证票”第 1、2、4、5 项及 Further Notes 的回退方向；[实施票](../issues/01-verify-debugger-codemode-approval.md)。
- 基线 `308138a1792328c332b3c9e65faf1c74ff78b4ca`（集成分支 `claude/builtin-browser`）。产品代码、`package.json` 与 lockfile 均未改动；原型全部在 [01/](01/) 下。
- macOS 26.4 arm64；Electron 41.0.3（Chromium 146.0.7680.80，内置 Node 24.14.0）；宿主 Node 24.15.0、pnpm 12.15.0、Vitest 5.0.3；`@earendil-works/pi-codemode` 1.4.0、`quickjs-wasi` 3.6.2、`pi-agent-core` 1.4.0。
- 后台模式：原型窗口 `show: false` 从不显示，macOS 激活策略 accessory，Dock 隐藏，未抢前台；开发者工具装进同样不显示的窗口。没有测试“窗口曾显示后被最小化或遮挡”的情形。

## 执行记录

| 命令或步骤 | 覆盖场景 | 实际范围与数量 | 结果 | 日志或产物 |
| --- | --- | --- | --- | --- |
| `PROTO_MODE=main COKO_E2E_BACKGROUND=1 node_modules/.bin/electron .scratch/builtin-browser/evidence/01/electron/main.cjs <out>` | 第 1 项：CDP 清单、文本输入、Target 可达性、附着期间用户操作；第 2 项：6 个网页在隐藏前后与恢复后的读取与截图 | 33 条命令或命令组；6 种网页摆法 × 9 项检查 × 3 轮 | 通过（截图在隐藏摆法下失败，见下文） | [main.json](01/electron/results/main.json) |
| 同上，`PROTO_MODE=devtools-attach-first` 与 `devtools-open-first` | 开发者工具与调试会话的两种先后顺序 | 2 个进程 | 通过 | [attach-first](01/electron/results/devtools-attach-first.json)、[open-first](01/electron/results/devtools-open-first.json) |
| 同上，`PROTO_MODE=remedies` | 截图失败时的补救：invalidate 后重试、`capturePage(stayHidden)`、焦点模拟、设备尺寸覆盖、移出视口 | 5 个网页 × 5 种做法 | 全部失败 | [remedies.json](01/electron/results/remedies.json) |
| 同上，`PROTO_MODE=layouts` | 保持布局的隐藏摆法：被不透明元素盖住、opacity 0、容器只留 1px、截图前临时恢复显示 | 6 种摆法 | 除 display:none 外全部通过 | [layouts.json](01/electron/results/layouts.json) |
| `pnpm --filter @coko/agent add @earendil-works/pi-codemode@1.4.0`（含仓库内网包源的 NO_PROXY） | 第 4 项：从仓库包源安装 | 1 个包 + 1 个依赖 | 通过，随后撤回 | lockfile 解析到 1.4.0，integrity `sha512-23CNAXpS…ME4Cg==`；quickjs-wasi 3.6.2 |
| `ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron .scratch/builtin-browser/evidence/01/codemode/proto.mjs` | 未打包：脚本调用宿主函数，返回文本与图片；死循环超时 | 1 段脚本 4 次宿主调用 | 通过 | [result-unbundled.json](01/codemode/result-unbundled.json) |
| `node .scratch/builtin-browser/evidence/01/codemode/build.ts <out>`，再在 `<out>` 内以 `ELECTRON_RUN_AS_NODE=1` 运行 | 用 Sidecar 的 tsdown 配置打包后，不传与传入 wasm / worker 路径 | 2 次 | 不传：`sandbox` 错误 `Cannot find module 'quickjs-wasi/quickjs.wasm'`；传入：通过 | [bundle-listing.txt](01/codemode/bundle-listing.txt) |
| `pnpm package:desktop`，把上一步产物复制进 `Coko.app/Contents/Resources/sidecar-proto`，以 `ELECTRON_RUN_AS_NODE=1 Coko.app/Contents/MacOS/Coko proto.mjs` 运行，之后删除 | 打包产物的 Electron 二进制（含 fuses）下运行 | 1 次 | 通过 | [result-packaged.json](01/codemode/result-packaged.json) |
| `pnpm exec vitest run --config .scratch/builtin-browser/evidence/01/approval/vitest.config.ts --reporter=verbose --silent=false` | 第 5 项：真实 `createAgentRuntime`、真实权限判定与审批、真实 pi-codemode，faux 模型 | 6 个用例 | 6 通过 | [run-output.txt](01/approval/run-output.txt) |

测试替身：模型用 pi-ai 的 faux；网页由原型进程内的本机 HTTP 服务提供（`localhost` 与 `127.0.0.1` 两个站点构成跨站 iframe）；第 4 项的宿主函数返回固定文本与 1×1 PNG，没有接到真实网页。审批原型用 `vi.mock` 包一层 pi 的 `Agent` 取得运行时组合好的 `beforeToolCall`，这是原型捷径，原因见第 5 项。

## 结论

### 1. CDP 命令在 `<webview>` 的进程内调试会话上（成立，带两个前提）

[TS 版复用](../research/browser-use-pi-reuse.md)第 4 节列出的页面级命令在 `webContents.debugger` 上全部返回成功：`Accessibility.getFullAXTree`（含 `frameId`）/ `getPartialAXTree`；`Page.enable` / `getFrameTree` / `navigate` / `captureScreenshot` / `handleJavaScriptDialog` 与 `javascriptDialogOpening` 事件；`DOM.resolveNode` / `describeNode` / `scrollIntoViewIfNeeded` / `getNodeForLocation` / `focus`（另测 `getBoxModel`、`getDocument`）；`Runtime.enable` / `evaluate`（含 `awaitPromise`）/ `callFunctionOn` / `getProperties` / `releaseObject` / `releaseObjectGroup`；`Input.dispatchMouseEvent` / `dispatchKeyEvent` / `insertText`；`Network.enable` 与 `requestWillBeSent`、`loadingFinished` 事件。跨站跳转后会话保持附着，没有 detach。

前提与等价做法：

- **文本输入要先用 CDP 鼠标点击输入框。** 窗口不在前台时，JS 的 `focus()`、`DOM.focus`、`Emulation.setFocusEmulationEnabled` 都不能让 `Input.insertText` 或带 `text` 的 `dispatchKeyEvent` 生效（命令成功但值为空）；先发 `Input.dispatchMouseEvent` 点击输入框后 `insertText` 生效（值为 `clicked`）。`bu.type` 需按“点击 → 插入 → 读回值校验”实现（12 号票）。
- **页面级会话能经 `Target` 域够到应用自己的页面。** `Target.getTargets` 列出应用主窗口页面与其他网页；`Target.attachToTarget(flatten)` 附着到主窗口页面后能在其中执行 `Runtime.evaluate`。`Target.attachToBrowserTarget` 返回 Not allowed，`Target.createTarget` 返回 Not supported，`Browser.setDownloadBehavior` 成功。原始 CDP 的拒绝名单必须覆盖这些入口（16 号票），只放行本网页自身的会话。

附带结果：`Target.setAutoAttach({ autoAttach: true, flatten: true })` 在页面级会话上收到跨进程 iframe 的 `attachedToTarget`，带子会话 id 的 `Accessibility.getFullAXTree` 与 `Runtime.evaluate` 读得到 iframe 内的按钮。规格把“跨进程 iframe 读不到”列为 v1 已知限制，这条路在页面级会话内可行，可在设计阶段评估。

### 附着期间的用户操作、按需附着与开发者工具（成立）

- 附着期间经 `webContents.sendInputEvent`（与真实输入相同的输入路径）点击与键入正常，与调试会话的 `Input.insertText` 交错时两路输入都落到输入框（`abcXYd`）。
- 分离后用户操作照常；附着加一次 `Runtime.evaluate` 耗时 0.1–0.5 ms，按需附着、空闲分离可行。主动 `detach()` 时 `detach` 事件的原因是 `target closed`。重新附着后旧的 `objectId` 失效（`Could not find object with given id`），实现不能跨分离缓存远程对象。
- 同一 `webContents` 第二次 `debugger.attach` 抛 `Debugger is already attached to the target`：同一网页只能有一个调试会话所有者。
- 开发者工具与调试会话不互斥：先附着再打开、先打开再附着两种顺序下，调试会话都保持附着且命令正常，关闭开发者工具后仍正常。

### 2. 后台网页的读取与截图（部分成立）

隐藏窗口里的 6 种摆法，读取可访问性树、执行页面 JS、`Runtime.evaluate` 触发的 DOM 点击全部正常；`document.visibilityState` 始终为 `visible`。截图（CDP `Page.captureScreenshot` 与 Electron `capturePage`）的结果取决于网页容器的布局：

| 摆法 | 截图 |
| --- | --- |
| 正常布局（窗口隐藏） | 通过，1200×800，内容正确 |
| 被不透明的同级元素完全盖住 | 通过 |
| `opacity: 0` | 通过 |
| 所在容器宽 1px、`overflow: hidden`，网页本身 600×400 | 通过 |
| 截图前把 `display` 恢复、100 ms 后截图、再隐藏 | 通过，总耗时 132 ms |
| 加载后 `display: none`（tab 未选中的常见做法） | 不返回，4 s 超时 |
| 创建时就 `display: none`（尺寸 0×0） | 不返回；CDP 鼠标点击也打不中 |
| `visibility: hidden` | 不返回 |
| 所在容器宽 0（右栏收起） | 不返回 |
| 移出视口（`position: fixed; left: -10000px`） | 不返回 |

失败时 `Page.captureScreenshot` 不报错、一直不返回，调用方必须自设超时。规格回退方向里的“请求重绘后重试”无效：`webContents.invalidate()` 后重试、`capturePage(undefined, { stayHidden: true, stayAwake: true })`、`Emulation.setFocusEmulationEnabled`、`Emulation.setDeviceMetricsOverride` 均不返回。恢复显示后截图立即恢复正常。

其他现象：隐藏摆法下 `requestAnimationFrame` 不触发（`backgroundThrottling=no` 的网页仍触发）；正常布局但窗口隐藏时两次运行结果不一致（一次不触发、一次触发），不能依赖。

### 4. pi-codemode 在 Sidecar 中运行（成立）

- 仓库包源能安装 `@earendil-works/pi-codemode@1.4.0`（包源上另有 1.5.0 至 1.8.0）。`pnpm install` 与安装此包时预先给内网包源域名设了 `NO_PROXY`（本机默认经外网代理），没有遇到失败；没有测试不设时的表现。
- 以 Electron 41 内置 Node（`ELECTRON_RUN_AS_NODE=1`）运行：脚本经 `globals` 调用 `page.title`、`page.screenshot`、`bu.click`，`result.output` 依次为文本、图片（`image/png`）、文本，宿主函数抛错时脚本里的 `catch` 收到同样的消息；脚本里 `process`、`require`、`fetch`、`setTimeout`、`WebAssembly` 都是 `undefined`；死循环以 `timeout` 结束。未打包、按 Sidecar 配置打包、打包产物二进制三种运行结果相同。
- 打包要求：用 `sidecarConfig`（`apps/desktop/build/build.ts`）加一个入口 `codemode-worker`，内容为 `import "@earendil-works/pi-codemode/worker";`，产物为 `codemode-worker.mjs` 与一个和主入口共用的 chunk；`quickjs.wasm`（637,405 字节）复制到同一目录。创建沙箱时传 `wasm: loadQuickJSWasm(<目录>/quickjs.wasm)` 与 `workerUrl: <目录>/codemode-worker.mjs`。`dist/sidecar` 整体经 `extraResource` 进入 `Resources/sidecar`，在 asar 之外，不需要解包；wasm 的复制可与现有 `copyNodePty` 放在同一处。不传这两项时打包产物以 `sandbox` 错误失败。
- 依赖没有保留：`packages/agent/package.json` 与 `pnpm-lock.yaml` 的改动已撤回，由实现票按上面的命令加入。重跑原型前需先执行同一安装命令。

### 5. 脚本中途的站点审批（成立，需要运行时提供嵌套调用入口）

外层工具在 pi-codemode 里执行脚本，`page.run` 以 `runToolCall` 调用一个判定对象为站点的嵌套函数，并传入运行时组合好的 `beforeToolCall` / `afterToolCall`：

- 判定为询问时提交 `approval_request`（`toolCallId` 为 `b1.1`、`toolName` 为嵌套函数名、`subject` 为站点），脚本停在那一步，嵌套函数没有执行；允许后继续。
- 带反馈的拒绝：那一步在脚本里抛 `The user rejected this tool call and said: …`，脚本可捕获，Run 继续并以 completed 结束。
- 无反馈的拒绝：那一步抛拒绝文本，同一脚本后续的嵌套调用得到 `Skipped: the user rejected an earlier tool call in this batch.`，Run 在本批结束后以 aborted 结束，与模型直接调用工具时一致。
- 暂停 Run：等待中的嵌套审批被取消，那一步抛 `Not run: the user paused the run before this call was approved.`，Run 以 paused 结束。
- 执行槽：外层调用为 side-effect 时独占执行槽，审批等待期间同批的 read 调用排队，外层结束后才执行。嵌套调用不经调度器（否则与外层独占的槽互相等待）。
- 超时：统一超时（`withTimeout`）把审批等待计入外层时限，400 ms 到时外层被中断，等待中的审批以 `cancelled` 结束。外层设 `timeoutMs: 0`、工具自管时限并在 `beforeToolCall` 期间暂停计时时，等待 900 ms 后允许仍能完成，记入的执行时间为 25 ms。

实现时要补的（规格方向不变，不需要新增审批类型）：

- 工具执行时拿不到运行时的 hook 链：`ToolExecutionContext` 里没有它，原型只能 mock `Agent` 取实例。运行时需在执行上下文里提供“以本 Run 的 hook 链执行一次嵌套调用”的入口，内部调用 `runToolCall`。这比“给执行上下文增加审批入口”更宽：PreToolUse / PermissionRequest Hook、Reviewer、暂停与无人值守拒绝都随 hook 链一起生效。
- 权限判定按名字从注册表取 `permissionSubject` 与权限类；嵌套函数要在注册表里但不提供给模型（原型用 `initialToolNames` 排除），或由判定以其他方式取得。
- 未归类工具的建议规则是整个工具（`{ tool: 'browser_fn' }`，不带站点）；按站点的建议依赖规格已定的 `browser` 权限类。
- 审批请求的 `toolCallId` 是外层 id 加序号，不对应模型消息里的任何工具调用；审批卡与工具卡的对应关系需要设计。
- 嵌套调用只经过 hook 链，不经过调度器的执行前准备、`tool_exec` 记录、Secrets 与输出落盘；崩溃恢复以外层调用为单位。
- 未验证：PreToolUse / PermissionRequest Hook 与 auto-review 的 Reviewer 对嵌套调用的实际表现（它们都在同一 hook 链里，判定次数会随脚本里的函数调用增加）。

## 文档影响

| 行为或正文变化 | 所属文档 | 受影响引用、摘要与入口 | 已完成动作 | 检查结果与缺口 |
| --- | --- | --- | --- | --- |
| 新增本证据 | `.scratch/builtin-browser/evidence/` | [实施票](../issues/01-verify-debugger-codemode-approval.md) Comments 引用本文件 | 新增 | 规格与受影响的票未修订，等用户裁决 |

没有正式文档改动。规格修订建议见实施票 Comments；按 [生命周期流程](../../../docs/DOCUMENT_LIFECYCLE.md)，修订规格时同批更新受影响的票。

## 结论与限制

- 已验证：第 1、4、5 项成立（带上文的前提与实现要求）；第 2 项部分成立：读取与 JS 执行成立，截图只在网页保持非零尺寸、在视口内的布局时成立。
- 未验证：窗口显示后最小化、被其他窗口遮挡或位于其他桌面空间时的表现；真实网站；Hook 与 Reviewer 对嵌套调用的表现；pi-codemode 接入真实 Sidecar 入口（只验证了同配置打包的原型）；Windows（规格只发 macOS）。
- 结论随 Electron / Chromium 版本、`webview` 的隐藏方式、pi-codemode 与 pi-agent-core 的版本变化而可能失效。
- 只在本地运行；没有 CI、合并或发布状态。
