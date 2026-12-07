---
kind: reference
description: "Coko 接入内置浏览器的现有接入点：进程与通信、工具注册、插件与 Skill 的边界、权限判定、按需加载、子进程与沙箱、审批、右栏布局，以及与浏览器相关的既有裁决。"
lifecycle: active
---

# Coko 现有的接入点

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。只读检查 Coko 仓库 `4e1b856a`。证据路径相对仓库根目录。

## 1. 进程与分层

agent 循环跑在 sidecar，不在 Electron main，也不在 renderer。

- apps 有 desktop（main、preload、renderer）和 server（sidecar）；packages 有 agent、session、protocol、ui、logging、i18n（`docs/tech-stack/architecture.md:15-73`）。
- renderer 到 sidecar 走 HTTP 加 WS，经 `coko-app://` 由 main 代理并附加认证；renderer 到 main 走 preload IPC；main 和 sidecar 之间走 Node IPC 控制通道，已有带 requestId 的请求 / 应答，例如 `credential.decrypt`、`notify`（`architecture.md:88-92`、`apps/desktop/src/main/sidecar-process.ts:157-160`、`packages/protocol/src/control.ts:32,114-133`、`apps/server/src/control/channel.ts`）。
- Electron 41.0.3，内置 Node.js 24.14.0（`docs/TECH_STACK.md:25,96`）。主窗口设了 `webviewTag: false`，`hardenWebContents` 不允许离开 `coko-app://`（`apps/desktop/src/main/window.ts:27-50`）。仓库没用过 WebContentsView、BrowserView 或 `<webview>`。
- main 的职责在架构文档里是“窗口、sidecar 生命周期、coko-app 协议代理、更新与原生能力”（`architecture.md:20`）。
- 只发 macOS：`apps/desktop/forge.config.ts:81-82`。

## 2. 工具怎么接

统一用 `CokoTool` 契约（扩展自 pi 的 AgentTool，参数 schema 用 TypeBox）。

- 接口字段：`effect`（read 或 side-effect）、`permissionSubject`、`timeoutMs`、`secrets`、`probeOutcome`；返回值的 content 可以带 image 块（`packages/agent/src/tools/types.ts:12-63`、`tools/builtin/read.ts:107`）。
- 内置 7 个工具：read、write、edit、bash、grep、find、ls（`tools/builtin/index.ts:21-38`）。
- 宿主覆盖与 `extraTools` 入口：`apps/server/src/adapters/ripgrep.ts:145-153`、`runtime/layers.ts:205-232`。
- skill 和 memory 工具由各领域的 contribution 每个 Run 贡献一次（`apps/server/src/application/context/skills.ts:93`、`context/memory.ts:228`、`context/index.ts:75-100`）。
- 按条件启用的样板是 lsp：只在有语言服务器时注册（`context/lsp.ts:8-18`）。
- 需要主进程配合的原生工具，最顺的落点：在 packages/agent 定义工具和端口接口，由 server 的 contribution 注册，端口实现走控制通道向 main 发请求。headless 运行时没有 ipc 控制通道（`layers.ts:316`）。

## 3. 插件、Skill、命令的边界

插件是纯声明式的，不能在进程内运行代码；第三方唯一能贡献工具的路径是 MCP。

- 插件只能声明 Skills、命令、子代理、Hook、MCP、LSP（`packages/agent/src/extensions/plugins/types.ts:32-39`、`docs/adr/0017-plugins-declarative-user-installed.md`，已接受、已实现）。
- Skill 有四个发现位置，来源显示为项目或用户，没有内置来源（`docs/subsystems/skills.md:26-35,92`）。每个已发现的 Skill 自动登记为命令 `/<skill-name> 参数`（`skills.md:65`）。
- 命令来源：内置（`/compact`、`/plan`、`/goal`、`/handoff`，展开为动作）、项目与用户模板、Skill、MCP 提示模板；同名时按 内置 > 项目 > 用户 > Skill > MCP（`docs/subsystems/commands.md:18-36`）。
- `@` 引用有 File Reference 和 Session Reference 两种（`GLOSSARY.md:260-265`）。

## 4. 权限判定

判定是一个纯函数，按固定顺序走；工具自己不能声明权限类，由宿主注册时指定。

- 顺序：拒绝规则 → 规划中拒绝写入 → 询问规则 → 受保护路径 → 越出可写根 → 模式放行 → 允许规则 → 询问（`packages/agent/src/policy/decide.ts:322-364`）。
- 五种模式：read-only、default、accept-edits、auto-review、full-access。read-only 与 default 只放行 Workspace 内读取；accept-edits 与 auto-review 加可写根内的写；full-access 全放行（`decide.ts:259-277`）。
- 权限类 12 个（`decide.ts:19-31`）。`mcp__*` 归为 external，只有 full-access 放行；未归类的宿主工具归为 other，默认询问（`decide.ts:85-90`、`docs/subsystems/permissions.md:58-67`）。
- 允许规则按 `rule.content === call.subject` 匹配（`decide.ts:252`）。
- side-effect 调用执行前先提交 tool_exec 记录，崩溃后靠 `probeOutcome` 或问用户确认结果（`tools/scheduler.ts:117-135`）。
- 新增一类工具要接的点：`effect` 与 `permissionSubject`；注册时的 permissionClass（新增类要改 `decide.ts` 的类表、规则组名和 `modeAllows`）；contribution 的 `ruleTools`；外部 Hook 按工具名匹配；Reviewer；审批卡和工具卡；headless 下自动拒绝（`docs/adr/0019-headless-runs-deny-approvals.md`）。
- 仓库里没有针对工具结果的“不可信内容”标记机制。

## 5. 审批与提权

- 提权在 gate 的 `beforeToolCall` 里，发生在工具开始执行之前，是同一条命令被沙箱拒绝后的重试，不支持执行到一半再询问（`packages/agent/src/policy/gate.ts:339-372,515-527`、`engine/permission-wiring.ts:126-137`）。
- `ApprovalBroker.request(payload, signal)` 本身通用，没有超时，abort 时以 cancelled 结束（`policy/broker.ts:45,78-116`）。
- 工具执行时拿到的 `ToolExecutionContext` 里没有审批端口（`tools/types.ts:80-101`）；审批种类只有 tool、escalation、plan 三种（`permissions.md:227`）。
- auto-review 下提权请求直接问用户；headless 立即拒绝（`permissions.md:122`、`gate.ts:251-259`）。
- pi-agent-core 导出 `runToolCall`，可让脚本里的嵌套调用走 `beforeToolCall` / `afterToolCall`（pi 仓库 `packages/agent/src/agent-loop.ts:821`）。Coko 的 gate 能否在外层工具执行期间再进一次，没有核实。

## 6. 按需加载

现有机制只认 MCP 工具。

- `onDemandCatalog` 按 `item.mcpServer && !item.mcpAlwaysLoad` 筛选，子代理的 Run 不使用（`apps/server/src/application/context/index.ts:340-351`）；开关是 `config.mcp.toolSearch`。
- 术语表里 On-demand Tool 的定义是“MCP Server 工具”（`GLOSSARY.md:222-227`）。
- 工具搜索任务的规格写明只有 MCP 工具是按需工具，内置工具与 Host Tool 始终直接提供，并把内置工具按需加载列为范围之外。
- 乐观加载：模型直接调用目录中尚未加载的工具时这次调用失败并提示重试，下一次请求起可用。
- 机制本身不依赖 MCP：目录、`tool_search`、加载记录、重启和压缩后的恢复都是通用的。

## 7. 子进程、沙箱、超时与输出

- sidecar 的 `process.execPath` 是 Electron 可执行文件，拉子进程要显式传 `ELECTRON_RUN_AS_NODE=1`（`apps/desktop/src/main/sidecar-process.ts:157-160`）。生产代码里没有 `child_process.fork`，也没有 worker_threads。
- 子进程登记的 kind 有 bash、job、pty、mcp、hook、git、lsp（`packages/session/src/types.ts:315`、`apps/server/src/application/processes.ts:54,92`、`docs/subsystems/execution.md:64-71`）。
- Seatbelt 生成 `(allow default) (deny file-write*)`，放行 `/dev/null` 和可写根，再拒绝受保护路径段；网络、读取、进程执行都不受限（`apps/server/src/adapters/seatbelt.ts:27-36`）。Electron 二进制在 sandbox-exec 下能否运行，仓库里没有验证。
- 超时：`CokoTool.timeoutMs` 默认 10 分钟；signal 触发后 5 秒内工具没收尾就放弃这次调用（`packages/agent/src/tools/timeout.ts:3-5,22-67`）。
- 截断与落盘：工具结果带上 `untruncatedText` 就会写入 `data/tool-results/<sid>/<callId>.txt` 并在末尾追加 `Full output: <path>`（`packages/agent/src/tools/output.ts:48-58`）。

## 8. 已有的浏览器相关东西

- 右栏有一个占位的浏览器 tab，工具栏控件全部禁用，不加载任何网页（`apps/desktop/src/renderer/features/right-panel/browser-tab.tsx:6-37`、`docs/subsystems/workbench.md:49`）。i18n 的 browser 域是它的文案（`packages/i18n/src/dictionaries/domains/browser.ts`）。工具栏几何已定（`docs/tech-stack/ui-design-system.md:219`）。
- MCP 预设 `npx -y @playwright/mcp@0.0.83 --isolated`，截图图像原样传给模型（`apps/server/src/application/context/mcp-admin.ts:34`、`docs/subsystems/mcp.md:103,135`）。
- 没有内置的 web_fetch、web_search 工具，也没有任何 CDP 代码。

## 9. 模型能力

支持 openai-completions、openai-responses、anthropic-messages 三种协议；每个模型在配置里显式声明 `input: text|image`（`packages/agent/src/models/registry.ts:21,74`）；用户附件发图片时检查模型是否支持图片输入（`apps/server/src/application/session-runs.ts:675`）。工具结果里的图片没有查到同样的能力检查。

## 10. 与浏览器相关的既有裁决

- `docs/tech-stack/agent-runtime.md:52,65-76`（目标设计）：Browser / Computer Use 的工具定义归 agent，具体由浏览器、桌面控制或 MCP 适配器实现。
- M6 任务材料：[grilling.md](../../m6-extensions-delivery/grilling.md) 的 E1 写明不自研浏览器控制，只做 Playwright MCP 预设；[spec.md](../../m6-extensions-delivery/spec.md) 把自研浏览器和浏览器登录状态持久化列为 Out of Scope。这两条是任务材料里的裁决，`docs/adr/` 下没有浏览器相关的 ADR。
- 相关 ADR：0017（插件只声明）、0005（权限模式与沙箱）、0029（auto-review）、0013（Hook 只收紧）、0008（项目文件只收紧）、0019（headless 拒绝审批）、0002（本地服务认证）、0001（sidecar 跑在 Electron Node）。

## 11. 右栏布局

- 三栏：左侧栏、主区、右栏，用 react-resizable-panels 实现，右栏可全屏；右栏是按 Session 区分的单格 tab 容器，同一种页面只开一个 tab，开始页的入口是浏览器（`docs/subsystems/workbench.md:13-17,49-57`）。
- 右栏展开和收起有 240ms 与 180ms 的宽度过渡，tab 支持拖动排序、右键菜单、溢出滚动。
- 约束：复用 shadcn 和共享组件；业务状态留在应用层；不得无意重挂载子树；390px 宽度下验收；明暗主题和键盘都要验证（`docs/tech-stack/ui.md:21,36-55`）。
- 没有查到右栏对网页保持挂载的现成机制。

## 验证范围

只读源码与文档。没有运行应用或测试。
