---
kind: decision
description: "内置浏览器由宿主工具驱动：网页是右栏里的 <webview>，Agent 经一个按需加载的浏览器脚本工具在 pi-codemode 虚拟机中写脚本，浏览器函数回主进程经进程内调试会话执行，站点许可在每次函数执行前判定；否决插件或 MCP 形态、browser-use 的 Python 库、官方 TypeScript 包当依赖、WebContentsView、离散工具、浏览器子代理与远程调试端口。修改浏览器的集成形态、脚本执行环境、页面容器、执行端的进程位置或调试通道时回看。"
status: accepted
implementation: implemented
lifecycle: active
category: architecture
---

# 内置浏览器由宿主工具驱动

## 上下文

用户希望 Agent 能打开网页、读内容、点击和填写，既验证自己写的前端，也完成查资料、在已登录站点上操作这类通用任务。2026-12-07 之前有两样东西：右栏的浏览器页只是占位；「添加浏览器（Playwright MCP）」预设能操作一个独立的浏览器，但用户看不到它、不能接手，每次连接都没有登录态，工具权限固定为 external，只有 full-access 放行。M6 曾裁定“不自研浏览器控制，只做 Playwright MCP 预设”，但那是任务材料中的范围裁决，`docs/adr/` 下没有浏览器相关的决定。

约束：

- 插件只能声明 Skills、命令、子代理、Hook、MCP 与 LSP，不能带进程内代码（[ADR 0017](0017-plugins-declarative-user-installed.md)）；第三方贡献工具的唯一路径是 MCP。
- Agent 循环在 Sidecar（运行在 Electron 内置 Node，[ADR 0001](0001-sidecar-on-electron-node.md)），网页只能存在于 Electron 主进程与渲染层；两者之间已有带 requestId 的 Node IPC 控制通道。
- 权限判定是 Sidecar 中的纯函数，审批经 pi 的 `beforeToolCall` 钩子；工具执行期间原本没有再进入判定的入口。
- 只发布 macOS 桌面应用。

2026-12-07 用户调用设计讨论（`grill-me`）逐条确认了集成形态、脚本形态、页面容器、权限与登录态等决定；随后调用 `to-spec` 确认规格与测试接缝，再拆为实施票。第一张验证票（2026-12-07）实测了本页依赖的四项前提：页面感知用到的 CDP 命令在 `<webview>` 的进程内调试会话上都可用；后台网页能读取，截图要求网页保持非零尺寸并在视口内；pi-codemode 能从仓库包源安装并在 Sidecar（含打包产物）中运行；脚本执行中途的嵌套调用能经 pi 的 `runToolCall` 进入现有的判定、Hook 与审批流程。本页提炼这些已确认的结论。

## 决定

提议：

- **宿主工具，不是插件或 MCP。** Agent 侧是一个宿主工具 `browser`，由 Sidecar 的上下文贡献在“有主进程控制通道、是根 Session、不是无界面运行”时注册；它是按需工具，经工具搜索或内置 Skill `/browser` 加载。随应用分发的内置 Skill 承载使用说明。
- **模型写脚本，不是离散工具。** `browser` 的参数是一段 JavaScript，在 `@earendil-works/pi-codemode` 的 QuickJS 虚拟机中执行：没有 `require`、`fetch`、`process`、定时器与文件访问，每次调用全新作用域，唯一的能力是调用 `bu.*`、`page.*`、`tabs.*` 浏览器函数。写法与 browser-use 1.0 一致。
- **浏览器函数回主进程执行。** 一次函数调用对应控制通道上的一次请求与应答，不透传 CDP 会话。执行端在 Electron 主进程：认领渲染层创建的网页容器，经每个网页的进程内调试会话（`webContents.debugger`）执行；页面感知（状态文本、按 id 点击与输入、可操作性校验、动作回执）搬自 browser-use 官方 TypeScript 版的源码并保留 MIT 声明；不开远程调试端口，不实现浏览器级的 CDP 端点。
- **网页是右栏里的 `<webview>`。** 渲染层创建并保持挂载，固定使用内置浏览器的持久分区（所有 Session 共用登录态，与系统浏览器隔离）；主进程在附着时强制覆盖其配置并只接受浏览器页创建的容器。网页归属 Session，网页列表的权威数据在主进程。
- **站点许可在每次函数执行前判定。** 外层调用本身不询问；每个浏览器函数作为嵌套调用经运行时提供的入口走本 Run 的完整 hook 链（判定、Hook、Reviewer、审批），判定对象是目标网页当时的站点（完整主机名）；询问时脚本在那一步暂停，允许后从原处继续。不新增审批类型。原始 CDP 有一份固定拒绝名单，任何模式与规则都不能放行。

不承诺：Windows 与 Linux；无界面运行、子代理与 teammate 使用内置浏览器；驱动用户的系统浏览器；通用的（不限于浏览器的）脚本工具。

## 理由与备选方案

- **插件或 MCP 形态。** 插件不能带进程内代码，只剩 MCP；MCP Server 是独立进程，驱动不了应用内嵌的网页，权限类固定为 external，无法按站点许可。参考产品（程小帮、ZCode）里称为“插件”的一层只装 Skill 与入口，执行在宿主内置代码里，与本决定的“宿主工具加内置 Skill”同构。
- **browser-use 的 Python 库加内置 Python 运行时。** 用户起初选择了它。它需要主进程实现一个模拟浏览器级 CDP 端点的代理，脚本是任意 Python、变量跨调用保留，还要管理 Python 运行时、脚本进程与浏览器三类进程。改为搬 TypeScript 版源码后这些都不需要。
- **把官方 TypeScript 包当依赖。** 它的主类有公开的 `execute(code)`，可以不经模型执行脚本；但它的脚本进程直连 CDP 的 WebSocket，同样需要主进程写浏览器级 CDP 代理，脚本进程不是沙箱（有 `process`、`require`、`fetch`）且变量持久，还会装进第二份不同版本的 pi。页面感知所在的模块自包含、只用页面级 CDP，搬源码可以直接接到进程内调试会话。
- **WebContentsView。** 曾作为推荐，理由是 `<webview>` 满足不了后台操作；这一判断过头了，参考产品都用 `<webview>` 做到了后台操作，ZCode 还是从 WebContentsView 改回来的（原生视图盖在界面之上）。验证票实测后台读取可行、截图要求非零尺寸。
- **离散工具（十几个浏览器工具）。** 用户决定与 browser-use 1.0 一致改为脚本：一次调用可以完成多步操作与条件判断，工具定义只有一个、可以按需加载。
- **浏览器子代理。** 主循环会失去对任务的控制，审批与上下文也要跨 Session 传递；DeepSeek Harness 同样否决了把浏览器任务委托出去。
- **远程调试端口。** 会把应用主窗口一起暴露给本机任何进程；进程内调试会话足够。
- **网页列表存进 Sidecar 的 SQLite（ADR 0003 的默认）。** 网页列表（每个 Session 的网页、网址、标题，以及 Agent 是否已在该 Session 使用过浏览器）属于 Session 相关状态，按 [ADR 0003](0003-settings-and-sessions-in-sqlite.md) 本应进 Sidecar 独占的库。改为由 main 写 `COKO_HOME/data/browser/pages.json`：网址与标题的变化来自 main 里的网页容器，网页容器的认领与销毁也在 main；Sidecar 重启、未就绪或在无界面运行中时，右栏的网页仍要能列出、恢复与浏览，存在 Sidecar 会让这些都依赖控制通道。代价是两份存储之间的一致性：Session 永久删除经控制通道通知 main，通知丢失时由 Sidecar 每次就绪后的 `browser.sessions-exist` 对账补上；Session 的回退与分叉不涉及网页列表。ADR 0003 的其余约束（设置、Session 与运行记录入库）不变。
- **嵌套调用走调度器与统一超时（统一接入链的默认）。** 浏览器函数作为嵌套调用经同一条判定、Hook、Reviewer 与审批链，但不经调度器、不提交 `tool_exec`、不落盘输出：外层 `browser` 是 side-effect 调用，已独占执行槽，嵌套调用再排队会与外层互相等待；外层调用照常提交执行记录，Outcome Confirmation 以外层为单位。外层用 `timeoutMs: 0` 自管时限：统一超时会把等待审批的时间算进脚本时限。两项都记为 [Agent 运行时约定](../tech-stack/agent-runtime.md#工具扩展与覆盖) 中统一接入链的豁免。

## 后果与验证

获得：Agent 操作的就是用户看得见的网页，用户可以随时接手；登录态持久并在 Session 之间共用；脚本碰不到本机文件、网络与进程；站点许可让“允许一个站点”不等于“允许去任何地方”；工具定义平时不占模型上下文。

承担：

- 主进程从“窗口、Sidecar 生命周期、协议代理与原生能力”扩为也承担浏览器执行端与网页列表；控制通道多一组消息。
- 应用窗口关闭后浏览器不可用；后台网页必须保持非零尺寸并在视口内才能截图。
- 页面感知源码随上游演进需要人工同步；pi-codemode 的 wasm 与 worker 入口作为 Sidecar 的额外资源分发。
- 运行时的工具执行上下文多一个“以本 Run 的 hook 链执行嵌套调用”的入口，Hook 与 Reviewer 的调用次数随脚本中的函数调用增加。
- full-access 加已登录的站点时，恶意网页内容可能驱动 Agent 以用户身份操作；页面内 JS 与原始 CDP 能绕过“高层输入函数不往密码框输入”的限制。

需要重新审视的条件：Electron 提供了浏览器级接口而不暴露主窗口；pi-codemode 不再维护或不能在 Sidecar 运行；需要支持 Windows 或无界面运行；用户要求跨站 iframe 或子代理使用浏览器。

验证方式：真实 Sidecar 的集成测试由 harness 扮演主进程应答浏览器请求，覆盖注册条件、脚本隔离与限额、站点判定与执行中途审批、按需加载；主进程执行端以假调试会话做单元测试，覆盖页面感知、可操作性、地址限制与 CDP 拒绝名单；Electron E2E 用本机静态页覆盖真实网页上的操作、后台 Session、跨重启与受限行为。

**实施证据（2026-12-09）。** 决定中的五项均已落地，行为见 [内置浏览器](../subsystems/builtin-browser.md)：`browser` 是按需加载的宿主工具，只在有主进程的根 Session 注册，内置 Skill `/browser` 随应用分发（`tests/integration/sidecar-browser-on-demand.test.ts`、`sidecar-browser-skill.test.ts`、`sidecar-browser-tool.test.ts` 的注册条件）；脚本在 pi-codemode 的 QuickJS 虚拟机中执行，打包产物里同样可用（`sidecar-browser-tool.test.ts`、`apps/desktop/e2e/package-smoke.e2e.test.ts`）；浏览器函数经控制通道回主进程，以进程内调试会话执行，页面感知搬自 browser-use 官方 TypeScript 版并保留许可（`apps/desktop/src/main/browser/executor.test.ts`、`perception/ax.test.ts`、`apps/desktop/e2e/builtin-browser-agent.e2e.test.ts`）；网页是右栏的 `<webview>`，持久分区、归属 Session、主进程权威列表（`builtin-browser.e2e.test.ts`、`builtin-browser-sessions.e2e.test.ts`）；站点许可在每次函数执行前经嵌套调用判定，原始 CDP 拒绝名单不受模式与规则影响（`sidecar-browser-approvals.test.ts`、`sidecar-browser-site-rules.test.ts`、`builtin-browser-cdp.e2e.test.ts`）。跨功能的联合场景见 `apps/desktop/e2e/builtin-browser-acceptance.e2e.test.ts`。未自动验证：真实模型的使用效果、真实钥匙串授权框与真实 Chrome 数据（后两项有手动验证）。实现中留下的限制记在子系统文档的已知限制与风险，不改变本页的决定。implementation 改为 implemented。

**审查后的收紧（2026-12-09）。** 集成分支的代码审查之后：站点按完整主机名的定义同样用于 iframe——主机名与顶层网页不同的 iframe（包括同一 eTLD+1 下的其他主机名）只在状态文本里写一行，原始 CDP 够不到它的框架与节点，为此 main 启用 Chromium 的按来源进程隔离；原始 CDP 改为只放行已审阅的域；读取类函数完成时再复核站点，`page.waitFor` 每次求值前复核；没有站点的网页不能加载子框架。行为与测试见子系统文档。

## 来源与后继

确认依据为 2026-12-07 的设计讨论与规格确认（本页已提炼）以及第一、第二张验证票的实测结论。当前行为见 [内置浏览器](../subsystems/builtin-browser.md)；相关约束见 [ADR 0017](0017-plugins-declarative-user-installed.md)、[ADR 0005](0005-permission-mode-and-sandbox.md)、[ADR 0013](0013-external-hooks-tighten-only.md)、[ADR 0019](0019-headless-runs-deny-approvals.md)。用户于 2026-12-08 批准本页。
