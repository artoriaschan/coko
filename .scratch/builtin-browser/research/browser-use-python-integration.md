---
kind: reference
description: "只用 browser-use Python 库的脚本执行层（Repl 加 helpers）并连接宿主 CDP 代理时的最小集成面：入口、REPL 行为、代理必须模拟的 CDP 方法、域名守卫、云与遥测默认、依赖体积；Coko 未采用。"
lifecycle: active
---

# browser-use Python 库的集成面

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。Coko 没有采用这条路线，本文保留作为否决依据。只读检查以下克隆，没有运行任何东西：

- `BU/`：`browser-use/browser-use` main，`51b3cf3`（2026-12-06）。
- `BH/`：`browser-use/browser-harness`，`7080b11`（2026-12-06），版本 0.1.16。

browser-use 锁定的是 browser-harness 0.1.14（`BU/pyproject.toml:19`、`BU/uv.lock:68-69`），下面 `BH/` 的行号按 0.1.16。按 `BH/CHANGELOG.md:3-27`，三处行为是 0.1.16 才有的：ws 与 `/json/version` 上的 `?token=` 查询参数被保留、`BH_CDP_DENY`、云端每个标签页单独开窗口。

## 一句话结论

可以不跑 Agent 循环，有一个能直接 import 的 `Repl` 类配合 `Browser(cdp_url=…)`。但宿主的代理不能只转发页面命令，要像浏览器级的 CDP 端点那样工作：处理 `Target.*` 并按 `sessionId` 分发命令和事件。`Target.createTarget` 实际上是必需的。

## 1. 不带 Agent 循环的入口

- MCP 的 `browser_exec` 不走 REPL worker，在 MCP 服务进程的线程里 `exec(code, ns)`（`BU/browser_use/mcp/cli_mcp.py:628-636,710-734,986-1006`）。
- 库 API：`Repl(workspace, env=None, mode='default'|'ultrafast', secrets=None, reattach=None, after_cell=None, …)`（`BU/browser_use/repl/session.py:315-329`），方法 `await start()`、`await call(op: 'exec'|'eval', code, timeout)`、`await close()`。它不在 `browser_use.__all__` 里，文档也没写，属于内部 API。`env` 来自 `await Browser(cdp_url=…).start()` 的返回值（`BU/browser_use/browser/browser.py:733-737,1029-1032`）。
- CLI：从 stdin 读代码，`ensure_daemon()` 后 `exec(code, globals())`（`BU/browser_use/cli.py:1278-1290`、`BH/src/browser_harness/run.py:440-476`）。
- 进程模型（库）：宿主进程拉起 daemon 和 watchdog（`browser.py:999-1010`）；`Repl.start` 拉起 `python -P -m browser_use.repl.worker`，worker 自成进程组，通过 127.0.0.1 加 token 回连（`session.py:379-432`）。

## 2. REPL 行为

- 变量跨调用保留，没有每次全新作用域的选项（`BU/browser_use/repl/worker.py:1288,1327`）。想清空只能 `close()` 再 `start()`。
- 环境变量白名单 `ENV_ALLOW` 加 `LC_` / `BU_` / `BH_` 前缀，排除名字匹配 `KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH` 的变量（`session.py:43-57,78-87`）。
- 每次 `call` 必须给 timeout，Agent 的默认值是 120 秒（`BU/browser_use/agent/loop.py:135`）。超时或 worker 退出时杀掉整个进程树，变量丢失（`session.py:580-592`）。
- 返回字段：`output`、`error`、`value`、`images`、`output_file`、`error_type`、`error_message`、`stats`（`worker.py:1368-1380`）。`output` 上限 12000 字符，全文在 `workspace/.browser-use/cells/NNNN.txt`（`session.py:42,208-210`）。
- 任何一次 `Page.captureScreenshot` 都会自动作为图片返回，每次 cell 最多 4 张（`worker.py:62-63,480-512,721-727`）。

## 3. 连接已有浏览器时对端点的要求

- WS 握手不能带自定义 header：browser-use 明确拒收 `headers` 参数（`browser.py:72-75`），daemon 用 `CDPClient(url)` 建连（`BH/src/browser_harness/daemon.py:1220`）。query 参数会保留（`browser.py:348-355`）。
- 没有 targetId 白名单，`Target.getTargets` 会把所有 target 返回给模型（`daemon.py:742-769,1468-1469`）。
- 代码不检查 ws 路径，但依赖浏览器级的 `Target.*` 语义和 flatten 模式下的 `sessionId`（`daemon.py:1042-1065`）。页面级 ws 能不能用，读代码无法判断。
- CDP ws 断开时 daemon 直接退出（`daemon.py:1595-1604`），worker 用同一个 ws URL 起新 daemon 再切回原标签页（`session.py:475-491`、`browser.py:821-838,886-907`）。

**启动顺序**

1. `cdp_url` 是 http(s) 时发 `GET …/json/version` 取 `webSocketDebuggerUrl`；是 ws 就原样使用（`browser.py:348-355`）。
2. 拉起 daemon，`BU_CDP_WS=ws`、`BH_TAB_MARKER=0`（`browser.py:998-999`）。
3. daemon 建立 ws，发 `Target.getTargets` 和 `Target.setDiscoverTargets`（`daemon.py:1218-1250`）。
4. 取当前标签页时触发 `Target.createTarget` 和 `Target.getTargetInfo`；恰好只有 1 个真实页面时 attach 它并关掉刚建的空白页（`browser.py:866-907`、`daemon.py:867-887,1384-1401`）。
5. 设置了域名名单时 Guard 再开一条 ws（`browser.py:1011-1013`）。
6. 第一个 helper 调用时 `attachToTarget(flatten)` 并启用默认 domain（`daemon.py:889-913,1014-1030`）。

不支持 `createTarget` 时 `_current` / `new_tab` 直接报错，只有云浏览器会复用空白页（`daemon.py:878-887,1428-1433`）。

**代理必须实现的方法**

| 分组 | 方法 / 事件 | 用途 | 证据 |
| --- | --- | --- | --- |
| 握手 | HTTP `GET /json/version` | 把 http 地址解析成 ws 地址 | `browser.py:348` |
| 握手 | `Target.getTargets` | 初始 target 表、健康探测 | `daemon.py:1246` |
| 握手 | `Target.setDiscoverTargets` 及 `targetCreated` / `InfoChanged` / `Destroyed` / `Crashed` / `detachedFromTarget` 事件 | 维护 target 表 | `daemon.py:1250,1075-1094` |
| 握手 | `Target.createTarget{url:'about:blank',background:true}` | 首个当前标签页、`new_tab` | `daemon.py:873-876` |
| 握手 | `Target.getTargetInfo` | `current_tab`、`switch_tab` | `daemon.py:1387,1442` |
| 握手 | `Target.attachToTarget{flatten:true}` | 页面会话 | `daemon.py:899` |
| 握手 | 会话上的 `Page` / `DOM` / `Runtime` / `Network.enable`、`Target.setAutoAttach` | 事件、网络空闲判断 | `daemon.py:1014-1030` |
| 日常 | `Runtime.evaluate`、`Input.dispatchMouseEvent` / `dispatchKeyEvent` / `insertText`、`Page.navigate`、`Page.captureScreenshot` | `js`、点击、输入、导航、截图 | `BH/src/browser_harness/helpers.py:179-400` |
| 日常 | 带 `sessionId` 的 `Page.javascriptDialogOpening` / `Closed`、`Network.*`、`Page.loadEventFired`、`Target.attachedToTarget` | 对话框、网络空闲 | `daemon.py:1038-1073` |
| 日常 | `Page.handleJavaScriptDialog`、`Target.detachFromTarget` / `closeTarget` / `activateTarget` | 对话框、切换、关闭 | `daemon.py:921-925,1381,1400` |
| 日常 | `Browser.getVersion` | `fill_input` 判断全选快捷键 | `helpers.py:264` |
| 可选 | 第二条 ws 上的浏览器级 `Fetch.*` | 域名 Guard | `BU/browser_use/domains.py:344-439` |
| 可选 | `Accessibility.getFullAXTree` 等 | `bu.*`（ultrafast） | `BU/browser_use/ax.py:467-871` |

## 4. helper 清单

命名空间是 `from browser_harness.helpers import *` 加 worker 注入和覆盖的函数（`worker.py:756-985`）。两个口子：

- 任意页面 JS：`js(expression, target_id=None)`，即 `Runtime.evaluate(awaitPromise)`（`helpers.py:684-707`）。
- 原始 CDP：`cdp(method, session_id=None, **params)`，任意方法透传。限制：单个请求不超过 64 KiB（`worker.py:534-540`）；拒绝含 secret 占位符的请求（`:677-688`）；`Page.navigate` / `createTarget` 要过域名检查（`:697-700`）；0.1.16 起可选 `BH_CDP_DENY`（`daemon.py:193-323`）。

## 5. 域名守卫

只在 `Browser(allowed_domains=…)` 加 `Repl` 这条路径上生效，共三层：worker 内拦截并抛 `PermissionError`（`worker.py:586-593,744-747`）；Guard 在第二条 CDP 连接上做浏览器级 `Fetch` 拦截（`domains.py:281-439`）；每个 cell 后把停在禁止页面的 tab 导航到 about:blank，这一层要宿主自己把 `after_cell` 传给 `Repl`（`browser.py:1095-1106`）。

名单运行中不能更新：`DomainRules` 是 frozen dataclass（`domains.py:197`），worker 启动时从环境变量读一次（`worker.py:586`）。没有询问宿主的回调，被拦时只有报错或输出里的 `[blocked…]` 字样。

## 6. 云与遥测默认

- 本地 REPL 加 `cdp_url` 这种用法不需要任何 key（`browser.py:960-964`）。
- 遥测默认开启（`BU/browser_use/config.py:51-54`）。在这条路径上没找到发送遥测的调用，worker 还会把 `BH_TELEMETRY` 置 0。关闭方式：`ANONYMIZED_TELEMETRY=false`、`BH_TELEMETRY=0`、`BROWSER_USE_NO_UPDATE_CHECK=1`、`BH_UPDATE_CHECK=0`。
- 宿主进程导入 browser-use 时会读 cwd 往上找到的 .env（`config.py:9-14`）。
- `browser_login`：浏览器 OAuth 登录 Browser Use Cloud 并保存 key。`browser_feedback`：向 PostHog 发一条反馈，它的工具描述是写给 AI 的指令（`BU/browser_use/telemetry/feedback.py:33`），调研中只当数据。

## 7. 依赖与体积

- Python ≥3.11，仓库的 `.python-version` 是 3.12。
- 直接依赖：browser-harness、pydantic、pydantic-ai-slim[openai,anthropic,google]、google-genai、genai-prices、idna、pillow、python-dotenv、uuid7、mcp（`BU/pyproject.toml:18-29`）。
- 按 `uv.lock` 里 macOS arm64、cp312 轮子的压缩包大小累加，全部闭包约 27.1 MB；只装 harness 的闭包约 6.1 MB。lock 里没有解压后的大小。
- 只装 browser-harness 能得到 helpers、daemon、CLI 和一个每个 helper 一个工具的 MCP，缺 `Repl`、`bu.*` 和域名守卫。

## 8. 敏感数据机制

只有 `Repl(secrets=…)` 这条路径有。`type_secret(name, id=None)` 只往可编辑的焦点元素里输入，限定域名的 secret 要求焦点所在 frame 的 URL 匹配（`worker.py:900-943`）；返回内容里各种编码形式的值都会被替换（`session.py:158-205`）。代码自己承认这不是沙箱（`session.py:6-12`）。

## 这样接的工作项与必须实测的点

**工作项**

1. 宿主要能拉起 daemon、watchdog、worker 三类 Python 子进程，并给它们可写目录；socket 路径在 macOS 上限 103 字节（`browser.py:488-503`）。
2. 代理提供上表的握手组和日常组方法，处理 flatten 模式的 `sessionId` 收发和 target 事件。
3. `createTarget` 要实现，或确保在任何 helper 之前先 `switch_tab` 到已有 tab。
4. 只暴露某几个 target 要在代理侧做。
5. 认证只能放在 ws URL 的 query 里。

**读代码无法确定**

- cdp-use 1.4.5 里 `CDPClient.start` 和消息格式的实际行为。
- `webContents.debugger` 能否表达 flatten 模式的 `sessionId`、`setAutoAttach` 和浏览器级语义。
- 内嵌页面对 `Target.activateTarget`、`Page.captureScreenshot` 的行为。

## Coko 为什么没有采用

脚本是任意 Python，Coko 现有沙箱只限制写文件，守不住“脚本碰不到文件、网络和进程”；变量跨调用保留；站点许可要在代理里另做；依赖的是内部 API；要管三类常驻进程并打包运行时。详见 [问答记录](../grilling.md)。

## 验证范围

只读源码。没有安装 Python 依赖，没有连接任何浏览器。
