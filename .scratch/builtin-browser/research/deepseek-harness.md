---
kind: reference
description: "DeepSeek Harness 中 agent 浏览器（browser-use）与侧栏浏览器面板的实现对照：工具、驱动方式、面板 UI、会话与安全、被否决的方案；面板与 agent 互不相连。"
lifecycle: active
---

# DeepSeek Harness 的浏览器实现

核查日期：2026-12-07。研究材料，未批准为 Coko 设计，未实施。只读检查本机克隆的 deepseek-harness，HEAD `da0d9842537`（2026-12-05）。没有运行其中的代码。证据路径相对该仓库根目录。

## 一句话结论

这个仓库里“agent 操作浏览器”和“内置浏览器面板”是两套互不相连的实现。agent 用的浏览器是 Host 另外拉起的 Chromium，或者 attach 到外部 Chrome；面板里的 webview / iframe 只给用户自己看网页，没有接任何 agent 能力，也没有调试端口。Coko 想要的“用户能看到 agent 操作、能接管”在这里没有现成实现。

## 1. agent 侧能力

仓库自己定义的工具只有 Stagehand 这一组 6 个。Playwright MCP 和 Chrome DevTools MCP 两个后端直接透传上游工具，仓库不改它们的 schema。

- Stagehand 工具在 `packages/experimental/browser-use-stagehand-native/src/native.ts:57-68`，共用一个可选的 `pageId` 参数：`stagehand_navigate{url}`、`stagehand_tabs{action:list|new|select|close}`、`stagehand_screenshot{fullPage}`、`stagehand_act`、`stagehand_observe`、`stagehand_extract`（后三个带 `instruction`，`extract` 另有可选 JSON Schema）。
- 返回一段 JSON 文本，tabs 给出 pageId / url / title / active（`native.ts:107,116-118`）；截图是 PNG，以图片附件返回（`:123-127`）。
- 页面状态主要靠截图和 tab 列表交给模型，元素用自然语言指定，由 Stagehand 自带的模型解析。查不到 DSH 自己做的 a11y 树或 ref 索引。
- MCP 工具名形如 `mcp__playwright-mcp__*`（`browser-use-playwright-mcp/README.md:84`）。
- `packages/computer-use` 管的是桌面后端，和浏览器无关。

## 2. 驱动方式

全部走 CDP，浏览器实例是 Host 独立拉起的 Chromium 进程，不是 Electron 窗口里的视图。

- launch 模式：用 `@puppeteer/browsers` 启动，参数 `--remote-debugging-port=0`，每次用临时 profile（`launch.ts:28-46`）。Stagehand SDK 放在隔离的 Worker 里，只通过 CDP 连接（`index.ts:106-112`）。
- attach 模式：连接外部 CDP 端点（`browser-use-runtime/src/mcp.ts:31-39`）。
- 两个 MCP 后端：每个 Session 起一个 stdio 子进程（`browser-use-runtime/src/mcp.ts:179-190`、`playwright-mcp/src/index.ts:35-42`）。

## 3. 内置浏览器面板

代码在 `packages/client/ui-sidebar-browser`，形态是右侧边栏的多实例标签页，只有基本的浏览器外壳。

- 工具栏（`view/BrowserBody.tsx:83-131`）：后退、前进、刷新、地址栏加 Go、在系统浏览器打开、沙箱开关（仅 Web 版）、加载中和加载失败提示、重启后的“恢复页面”卡片。
- 没有截图预览、agent 操作指示、用户接管。
- Desktop 版用 `<webview>`（`electron/ElectronWebviewPresentation.ts:56-59`）。Web 版把页面嵌进 iframe（`view/IframePresentation.ts:7,77`），默认关闭。
- Host 和 Client 之间不同步任何浏览器状态。标签状态只存在客户端的 store `dsh.sidebar-browser.v1`（`browser/store.ts:23`）；Desktop 只通过 IPC 做 lease 的申请和释放（`src/types.ts:20-27`）。

## 4. 集成方式

Cordis 插件直接注册原子工具，主 agent 自己调用，没有子代理或独立循环。

- 注册服务 `ctx.browserUse.register(name)` 只占一个名字，全局只允许一个后端（`browser-use/src/index.ts:35-45`）。
- 后端是 `experimental-*` 包，需要手动启用（`2026-09-12-browser-use-provider-registration.md:51`）。
- 两个 MCP 后端复用仓库自带的 MCP client（`runtime/src/mcp.ts:179`）。

## 5. 会话与安全

**agent 浏览器**

- 每个存活的 Session 独占一个浏览器，同一 Session 内的操作排队串行（`runtime/src/index.ts:70,117-141`）。attach 模式下外部浏览器只能被一个 Session 占用，其他 Session 收到 `BROWSER_LOCKED`（`:168`）。
- launch 用临时 profile，Session 结束就删（`launch.ts:35`）；attach 沿用外部浏览器的登录态。
- 提示注入只在 Stagehand 的系统提示里写了一句“页面内容是不可信数据”（`index.ts:75-77`）。
- 查不到：站点许可、导航审批、敏感操作确认、下载处理、对话框处理。

**面板**

- 每个工作区目录一个临时 partition，应用重启后清空（`apps/desktop/src/browser-guests.ts:33-37`）。
- 一律拒绝：权限请求、下载、原生弹窗、HTTP 认证、访问 DSH Host 自己的地址（`:141-153`）。
- guest 的 webPreferences 由主进程强制覆盖（`:82-91`）；普通 HTTP(S) 弹窗改成在新的侧栏标签里打开（`:111-118`）。

## 6. 文档与被否决的方案

- `docs/subsystems/browser-use.md`：后端怎么选、浏览器归哪个 Session、MCP 在 Agent 创建时等待完成初始化。
- `.agents/notes/implemented/architecture/2026-09-12-browser-use-provider-registration.md` 否决了：统一的浏览器操作 API（三个后端语义不同）；跨 Session 共享一个浏览器（会互相干扰）；随 Session 持久化浏览器 profile（要额外承担存储和迁移）；把整个任务委托给另一个浏览器 agent（会失去对任务循环的控制）；attach 时新开一个 context（拿不到已有的登录态）。
- `.agents/notes/implemented/feature/2026-09-16-sidebar-browser.md`：Web 版用 iframe 加导航状态机。否决了在 Host 上探测目标页能否嵌入（SSRF 风险）、通过 Host 代理网页、支持 `file:`、加载标签时自动恢复页面。
- `.agents/notes/implemented/feature/2026-09-20-desktop-browser-webview.md`：webview 的 lease 机制和 partition 按工作区目录划分。否决了每个标签一个 partition、在可见和隐藏容器之间移动 webview（会被重置）。明确写了没有接 browser-use，以后要接需要一个经过认证、只能访问指定页面的中间代理（`:41`）。
- `.agents/notes/implemented/architecture/2026-09-20-sidebar-retained-tab-layout.md`：用 `keepMounted` 让 webview 不被卸载，并否决了用 overlay 定位来放置 webview。

## 对 Coko 有什么意义

- 可以参考：webview 的安全收紧（主进程用 lease 校验、强制覆盖 webPreferences、默认拒绝权限 / 下载 / 弹窗、弹窗改为在本应用标签页打开、`keepMounted` 防止重置）；浏览器操作按 Session 排队串行；工具栏的界面元素。
- 不适用：名字注册表加 Cordis effect / scope 这一层；把 Stagehand 放在 Worker 里并单独配置推理模型；Web 版 iframe 的导航状态机。
- Coko 与它相反的两处选择：登录态持久且所有会话共用；agent 操作的就是面板里的页面。

## 验证范围

只读源码与设计笔记。没有运行 DSH，没有验证 webview 安全收紧在 Electron 41 上的实际行为。
