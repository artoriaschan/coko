# 18: Agent 操作时的界面

**What to build:** 用户看得出 Agent 正在操作哪个网页，事后也看得懂它做了什么。Agent 的脚本运行期间，被操作网页的工具栏显示提示。Agent 在当前 Session 第一次使用浏览器时，右栏自动展开并选中那个网页；之后不再改变用户正在看的 tab。对话里 `browser` 调用的工具卡显示这次脚本涉及的站点、做了哪些操作和截图缩略图，可以展开看脚本全文与输出，点击可以跳到对应的网页。

**规格场景:** [spec](../spec.md) 的 BR-13、BR-14；用户故事 9、11、12、47；AC-30 的工具卡部分、AC-34；AC-40 的 Agent 操作提示部分；界面文案表的 Agent 操作提示一行。

**设计依据:** 03 号票的设计提案中主进程向渲染层通知 Agent 活动的方式；现有工具卡与过程分组的呈现；[界面约定](../../../docs/tech-stack/ui.md)与[设计系统规格](../../../docs/tech-stack/ui-design-system.md)。

**文档影响:** [工作台](../../../docs/subsystems/workbench.md)说明浏览器页的 Agent 操作提示、自动展开的条件与 `browser` 工具卡；内置浏览器子系统文档补充用户与 Agent 同时操作时的表现。

**Blocked by:** 12 Agent 读页面状态并按 id 点击、输入

**Status:** ready-for-agent

- [x] Agent 的脚本运行期间，被操作网页的工具栏显示提示，脚本结束后消失；提示不遮挡工具栏的控件，不阻止用户操作网页。
- [x] 用户与 Agent 可以同时操作同一个网页；用户中断 Run 后提示消失，网页保持当前状态。
- [x] Agent 在主区正显示的 Session 里第一次使用浏览器且右栏收起时，右栏展开并选中该网页；用户切到另一个 tab 后 Agent 再开网页或操作其他网页时，选中项与展开状态不变（AC-34）。
- [x] 不在主区显示的 Session 里 Agent 使用浏览器时，界面不发生变化。
- [x] 工具卡显示涉及的站点、操作序列的摘要和截图缩略图；可以展开查看脚本全文与输出；点击站点或缩略图跳到对应的网页 tab，该网页已关闭时不可点击（AC-30 的对应部分）。
- [x] 工具卡在运行中、成功、失败、被拒绝、被中断几种状态下各有明确的呈现，与其他工具卡一致。
- [x] 提示与工具卡的文案进 i18n，中英文；明暗主题、390px 宽度与键盘操作按界面约定验收。
- [x] 测试：Browser Mode 覆盖提示与工具卡的各状态；Electron E2E 用本机静态页覆盖 AC-34 与工具卡的跳转。
- [x] 按 UI 调试约定静默验证，说明哪些交互未在真实指针或原生层验证；实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：协议新增 Sidecar → main 的 `browser.activity { sessionId, callId, active }`（`control-browser.ts`，`sidecar-process.ts` 转发）。`browser` 工具在脚本开始执行前发 `active: true`、在 `finally` 里发 `active: false`（成功、出错、超时、Run 中断都会走到），`BrowserPort` 加 `activity`（`browser-ipc.ts` 发控制消息）；`details.calls` 每项加判定时的 `site`，`tabs.open` 记新建网页的 `pageId`，其余字段（`ended`）不变。main：执行端加 `onTarget(call, pageId)`，请求通过校验、即将作用于网页时调用（`tabs.open` 在建好网页之后、加载之前；地址被拒、网页不存在时不调用）；`surface.ts` 据 `browser.activity` 与 `onTarget` 维护进行中调用涉及的网页，全量推给渲染层 `coko:browser-agent-active`，调用结束或控制通道断开时清除；`pages.ts` 加 `markAgentUsed`（`agentUsed` 写进 `pages.json`，可选字段，缺省为假，跨重启只算一次，永久删除随记录删除），第一次为真时记 `browser first agent use` 并推 `coko:browser-reveal(sessionId, pageId)`。渲染层：`connectBrowserPages` 接这两个推送，`displayedSessionId`（`main.tsx` 传 `chat.activeSessionId`）不是该 Session 时忽略 reveal；布局 store 加 `revealPage`（展开并选中已有 tab，不改顺序）；浏览器页工具栏在地址栏右侧显示状态“Agent 正在操作这个网页”（`role="status"`，不是按钮、不叠在网页上，地址栏保留 `min-w-28`，窄宽度下提示截断、全文在 title 与可访问名称）。工具卡：`browser-tool-details.tsx` 登记为 `browser` 的专属视图（标题“浏览器”，标题行摘要为站点 · 操作序列、相邻同名合并 `×n`，没有 details 时为脚本首行，失败也不改用输出首行；超时、中断另有标签；展开后站点、操作、截图缩略图、脚本全文、输出），`ToolView` 加 `itemSummary`、`meta`、`ownsImages`，browser 卡不再附通用图片画廊。i18n：`browser.agentActive` 与 `browser.toolCard.*` 中英文。
  - 缩略图依赖的字段结构（13 号票按此产出即可）：结果 `content` 里文本块之后的图片块 `{ type: 'image', data: base64, mimeType }`（PNG/JPEG/GIF/WebP，复用通用画廊的 base64 校验），按顺序对应 `details.calls` 中 `fn === 'page.screenshot' && ok` 的项；该项的 `pageId` 决定跳转目标、`site` 用于标签。图片数多于成功截图项时多出的缩略图不可点击。
  - 先红后绿：`tests/integration/sidecar-browser-tool.test.ts` 的 `details` 与 `browser.activity` 断言（缺 `site` 与消息时失败）、中断用例的 `activity` 断言；`pages.test.ts` 新用例（缺 `markAgentUsed` 失败）；`executor.test.ts` 新用例（缺 `onTarget` 失败）；`browser-tabs.browser.test.tsx` 两个新用例与新文件 `browser-tool-card.browser.test.tsx` 4 例（实现前均失败）。变异检查：渲染层去掉 reveal 的主区 Session 判断、或把提示的键换成固定 Session 时，`browser-tabs` 两个新用例失败，已还原。
  - `pnpm exec vitest run tests/integration/sidecar-browser-tool.test.ts tests/integration/sidecar-browser-sessions.test.ts`：2 文件 13 例通过。
  - `pnpm exec vitest run apps/desktop/src/main apps/desktop/src/shared apps/desktop/src/preload packages/protocol packages/agent/src/tools apps/server/src/control`：46 文件 400 例通过（最后改动后 `apps/desktop/src/main/browser`、`packages/agent/src/tools` 与集成用例再跑 15 文件 161 例通过）。
  - Browser Mode（仓库固定的 Playwright Chromium）：`features/right-panel`、`features/browser`、`app`、`conversation/browser-tool-card`、`tool-cards`、`tool-card-images`、`permission-states`、`process-groups` 共 18 文件 189 例通过。工具卡覆盖：成功（标题行、站点按钮与已关闭网页的文字、两张缩略图一可点一不可点、脚本与输出、点击与键盘 Enter 跳转并展开右栏）、运行中、失败、超时、中断、被拒绝；light/en 与 dark/zh 在 390px 下不溢出。另以临时截图目检了 1280 与 390 宽度下的工具卡（亮/暗）和工具栏提示（截图在会话暂存目录，未入库）。
  - Electron E2E（`COKO_E2E_BACKGROUND=1`，`npm_config_verify_deps_before_run=false`，globalSetup 每次 `pnpm run package`）：`builtin-browser-agent.e2e.test.ts` 新用例——右栏收起时第一次调用 `tabs.open` 一个 2 秒才返回的本机页，脚本还在等加载时右栏已展开并选中它、工具栏有提示，调用结束后提示消失；用户新开自己的网页并选中，Agent 再开网页后选中项与展开状态不变；Agent 操作用户正在看的网页（停在不返回的地址）时提示出现、用户照常在地址栏输入，`/abort` 后提示消失，网页列表与选中项不变；展开过程分组后第一张工具卡标题行为 `127.0.0.1 · tabs.open, page.info`，点击站点跳到那个网页的 tab，关闭该 tab 后站点变为不可点击的文字。与 `builtin-browser`、`builtin-browser-sessions`、`right-panel-persistence` 同跑 4 文件 12 例通过，前台 0 次、Dock 0 次。
  - `pnpm exec tsc -b`、`oxlint`（`pnpm run lint`）、`pnpm run check:docs` 通过；改动文件经 oxfmt。
  - 文档影响：`docs/subsystems/builtin-browser.md` 新增「Agent 操作时的界面」（操作提示、首次使用的展开、工具卡），更新描述、导语、结构入口、`pages.json` 形状、IPC 一览、`details` 字段与验证清单；`docs/subsystems/workbench.md` 右栏一段说明提示、自动展开的条件与 `browser` 工具卡；`docs/tech-stack/architecture.md` 与 `packages/protocol/README.md` 补 `browser.activity`；`docs/README.md` 摘要。
  - 与设计的差异：(a) 没有实现 `browser.ui-state`：渲染层收到 `coko:browser-reveal` 时自己判断是否为主区显示的 Session（与设计第 9 节“渲染层的行为”一致，主进程不需要展开状态的镜像）。(b) “收到过请求的网页”按执行端校验通过、即将作用于网页的请求计（地址被拒、网页不存在的请求不点亮提示，也不算首次使用）。(c) 工具卡沿用过程行的形态：折叠时标题行只有站点与操作序列，缩略图在展开后显示；browser 截图点击是跳到网页，不再打开通用的大图预览。(d) `pages.json` 的 `agentUsed` 为可选字段。(e) `details` 只加了 `site` 与 `tabs.open` 的 `pageId`；`images`、`dropped`、`navigatedTo` 留给 13 号票。(f) 渲染层在调用进行中重新加载时，提示要到下一次变化才恢复（没有拉取接口）。(g) 过程分组的分类里 `browser` 仍计为通用“工具”。
  - 未验证：真实指针与原生层（E2E 经 CDP 静默驱动，未开可见窗口，未用 `agent-browser connect` 另做交互调试）；可见窗口下右栏展开过渡的观感；13 号票的真实截图进入工具卡（只用构造的图片块测）；工具栏提示的中文、暗色主题与 390px 只做了目检截图未写断言；Windows。
  - 合入集成分支（票 13–16 已在其上）：`browser.ts` 的嵌套调用按站点复核重试后记录最后一次判定的站点，与 13 号票的截图、对话框收集合并；`details` 现为 `{ calls: [{ fn, pageId?, site, ok }], images, dropped, ended }`，集成用例的期望随之加上 `images`、`dropped`。E2E 新用例改为在第一次调用里 `page.screenshot()`（faux 模型声明支持图片），用主进程截的真实图片验证缩略图跳到网页、网页关闭后缩略图不可点击。合并后重跑：`tsc -b`、`oxlint`、`check:docs` 通过；`tests/integration/sidecar-browser-{tool,approvals,site-rules,sessions}`、`apps/desktop/src/main`、`packages/agent/src/tools`、`packages/protocol` 49 文件 432 例通过；Browser Mode `conversation/{browser-tool-card,approval-panel,tool-cards,tool-card-images}`、`right-panel`、`browser`、`app` 17 文件 166 例通过；E2E `builtin-browser-agent`、`builtin-browser`、`builtin-browser-sessions`、`builtin-browser-cdp`、`right-panel-persistence` 5 文件 15 例同跑通过，前台 0 次、Dock 0 次。
  - 顺带修复的既有测试竞态：`builtin-browser-sessions` AC-35 在服务端收到 `/a` 的请求后立即读容器网址，导航尚未提交时读到 `about:blank`（合并后单跑 3 次失败 2 次）；改为轮询，之后单跑 3 次、同跑 1 次全过。
  - 13 号票 E2E 的描述“右栏未打开时对未选中的网页截图”在本票之后不再成立：该用例的 Session 显示在主区，首次使用会展开右栏；截图断言照常通过，未改它的用例与文档措辞，留给 20 号票统一核对。

Closed: true
