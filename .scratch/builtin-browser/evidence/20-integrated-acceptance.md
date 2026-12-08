---
kind: evidence
description: "20 号票：内置浏览器的联合验收——AC-01 至 AC-44 的证据位置、跨票联合场景 E2E、不使用浏览器时的请求差异、Playwright 预设与无界面运行、界面文案与窄宽度、构建产物 smoke、真实模型（未验证）与已知限制。"
lifecycle: active
---

# 验收：内置浏览器联合验收与文档同步

## 验证对象

- 规格与场景：[内置浏览器规格](../spec.md) 的 AC-01 至 AC-44、用户故事 1 至 53、Further Notes 的已知限制与风险。
- 实施票与相关决定：[20](../issues/20-integrated-acceptance-and-docs.md)；01–19 号票的 Comments；[设计](../design.md)；[ADR 0030](../../../docs/adr/0030-builtin-browser-host-tool.md)；集成期间的[待审查项](../integration-followups.md)。
- 基线与目标：base 为集成分支 `claude/builtin-browser` 的 `65ff2b67`；本票在 worktree 分支 `worktree-agent-a5bc34df75fd738a4` 上提交，未推送。
- 环境：macOS 26.4（arm64）；Electron 41.0.3；Node 24；仓库固定的 Playwright Chromium（`chromium_headless_shell-1248`，本机已有，未下载任何浏览器）。E2E 全部以 `COKO_E2E_BACKGROUND=1` 静默运行，每轮前台 0 次、Dock 0 次。E2E 的 globalSetup 每次以 `COKO_TEST_BUILD=1` 执行 `pnpm run package`，未打包用例读 `dist/`，产物 smoke 读 `out/Coko-darwin-arm64/Coko.app`。

## 执行记录

| 命令或步骤 | 覆盖场景 | 实际范围与数量 | 结果 | 日志或产物 |
| --- | --- | --- | --- | --- |
| `vitest run --project desktop-e2e e2e/builtin-browser-acceptance.e2e.test.ts`（新增） | 跨票联合场景：新会话 `/browser`、站点审批允许一次、读状态填表提交、切到另一个 Session 时脚本继续读到变化且网页未重新加载、重启后网页列表与登录 cookie、清除浏览数据后退出登录 | 1 文件 1 例 | 通过（首跑即通过：验收的是已实现行为） | 终端输出 |
| `vitest run --project desktop-e2e e2e/builtin-browser-agent.e2e.test.ts -t 能截图`（修正） | 13 号截图用例在 18 号后的前提：对未选中的网页截图；收起右栏、切到另一个 Session 后对原 Session 的网页截图 | 1 例 | 通过；变异检查：把网页层隐藏方式改为 `display: none` 时该例失败，已还原 | 终端输出 |
| `vitest run --project desktop-e2e e2e/package-smoke.e2e.test.ts`（新增一例） | 构建产物：`/browser` 展开随包内置 Skill 并加载 `browser`，脚本在随包 QuickJS 沙箱执行，网页加载并读到状态；原有的 faux 对话、`<available_skills>` 含随包 `builtin-skills/browser/SKILL.md`、无界面运行 | 1 文件 7 例 | 通过 | 终端输出 |
| `vitest run --project desktop-e2e`：`builtin-browser*`（6 文件）、`right-panel-persistence`、`right-panel-menu`、`mcp-browser`、`skills`、`commands`、`third-party-notices` | AC-30 至 AC-39、AC-44 的 E2E 部分；Playwright 预设（假 npx 替身）与内置浏览器同时存在；Skills 与命令菜单里的内置 `/browser` | 12 文件 24 例 | 通过；前台 0、Dock 0 | 终端输出 |
| `vitest run --project integration` 全量 | 接缝 1 的全部浏览器用例与其余集成用例（无界面运行、子代理、Teammate、工具搜索、上下文、恢复等） | 164 文件 735 例（1 skipped） | 通过 | 终端输出 |
| `pnpm run test:unit` | 主进程执行端、页面感知、CDP 名单、网页列表、Chrome cookie、权限判定、协议等单元 | 250 文件 2807 例 | 2 文件各 1 例失败：`scripts/desktop-dev-start.test.ts`（既有，mock 缺 `buildNative`，见待审查项）；`scripts/source-references.test.ts`（源码注释引用“用户故事 47”，18 号票引入，本票改注释后单独重跑 2 例通过） | 终端输出 |
| `vitest run --project desktop-renderer`：`features/right-panel`、`features/browser`、`features/settings`、`features/conversation`、`app` | AC-40 与界面文案；新增 Agent 操作提示 390px（中文暗色 / 英文亮色）与站点审批卡 390px 用例 | 84 文件 661 例 | 通过 | 终端输出 |
| `vitest run --project ui-browser packages/ui/src/approval` | 审批卡组件 | 15 例 | 通过 | 终端输出 |
| `pnpm run typecheck`、`pnpm run lint`、改动文件 `oxfmt` | — | — | 通过 | — |
| `pnpm run check:docs` | 文档链接与元数据 | 526 个 Markdown 文件 | 0 个问题 | — |
| 界面文案表对源码 | 规格“界面文案”21 行中英文 | 用脚本逐条在 i18n 字典与执行端源码中查找原文 | 20 行一致；“窗口已关闭”的中文没有出现（该句只作为浏览器函数的错误给模型，英文） | 会话暂存目录，未入库 |
| 静默 UI 调试：`COKO_E2E_BACKGROUND=1 electron-forge start -- --remote-debugging-port=9257`（临时 `COKO_HOME`、userData、`COKO_CHATS_ROOT`），agent-browser 经 CDP 驱动 | 真实应用里的浏览器页：补 `https://` 后加载失败页与「重试」、tab 标题为主机名；http 页面加载；更多菜单「Import sign-ins from a browser…」；390px 下工具栏与菜单不越界 | 英文界面 2 张截图 | 符合；暗色经 `prefers-color-scheme` 模拟未生效（应用主题由设置控制），暗色由 Browser Mode 断言覆盖 | 截图在会话暂存目录，未入库；结束后会话、应用与静态服务都已关闭 |

外部边界替换：模型为 faux；网页由测试启动的本机 HTTP 服务提供；Playwright MCP 预设以假 `npx` 启动仓库内的 stdio 测试 Server；cookie 导入经测试钩子读测试来源与口令文件。未读取用户的 `COKO_HOME`、真实 Chrome 数据或钥匙串。

### AC 逐条

| AC | 证据位置 | 结论 |
| --- | --- | --- |
| AC-01 | `tests/integration/sidecar-browser-on-demand.test.ts` | 通过 |
| AC-02 | 同上（含重启后仍为已加载） | 通过 |
| AC-03 | 同上 | 通过 |
| AC-04 | `tests/integration/sidecar-browser-tool.test.ts`（根 Session 有；子代理 Run、standalone、无界面运行的请求与目录都没有）；`package-smoke` 的无界面运行 | 通过 |
| AC-05 | `tests/integration/sidecar-browser-approvals.test.ts` | 通过 |
| AC-06 | 同上 | 通过 |
| AC-07 | `tests/integration/sidecar-browser-site-rules.test.ts` | 通过；真实 Electron 中“本会话总是允许 / 总是允许”的点击路径未单独测（卡片选项与其他工具共用） |
| AC-08 | `sidecar-browser-approvals.test.ts` | 通过 |
| AC-09 | `sidecar-browser-site-rules.test.ts`；回执只报网址由 `apps/desktop/src/main/browser/perception/ax.test.ts` 与 `builtin-browser-agent.e2e.test.ts` 覆盖 | 通过 |
| AC-10 | `sidecar-browser-site-rules.test.ts` | 通过；真实模型作为 Reviewer 未验证 |
| AC-11 | 同上 | 通过 |
| AC-12 | `sidecar-browser-tool.test.ts` | 通过 |
| AC-13 | 同上 | 通过 |
| AC-14 | `sidecar-browser-tool.test.ts`（死循环、挂起请求）；`sidecar-browser-approvals.test.ts`（审批等待不计时） | 通过 |
| AC-15 | `sidecar-browser-tool.test.ts`（含 `browser.call.cancel`）；`builtin-browser-agent.e2e.test.ts` 的中断 | 通过 |
| AC-16 | `sidecar-browser-tool.test.ts`（4 张图与说明、截断与全文路径）；`builtin-browser-agent.e2e.test.ts`（真实截图） | 通过 |
| AC-17 | `sidecar-browser-tool.test.ts` | 通过 |
| AC-18 | 同上；输出快照 `tests/fixtures/browser-tool/` | 通过 |
| AC-19 | `sidecar-browser-tool.test.ts` | 通过 |
| AC-20 | `tests/integration/sidecar-browser-skill.test.ts`；`builtin-browser-acceptance.e2e.test.ts` 与 `package-smoke.e2e.test.ts`（真实应用与产物中的 `/browser`） | 通过 |
| AC-21 | `sidecar-browser-skill.test.ts`；`skills-section.browser.test.tsx` | 通过 |
| AC-22 | `sidecar-browser-site-rules.test.ts` | 通过 |
| AC-23 | `sidecar-browser-tool.test.ts` | 通过 |
| AC-24 | `apps/desktop/src/main/browser/perception/ax.test.ts` | 通过 |
| AC-25 | 同上 | 通过 |
| AC-26 | 同上 | 通过 |
| AC-27 | `ax.test.ts`（`bu.type`）；`apps/desktop/src/main/browser/executor.test.ts`（`page.typeText`）；E2E 两处密码框 | 通过 |
| AC-28 | `executor.test.ts`、`cdp-policy.test.ts`；`builtin-browser-cdp.e2e.test.ts`；`sidecar-browser-approvals.test.ts`（导航按目标站点判定） | 通过 |
| AC-29 | `executor.test.ts`；`apps/desktop/src/shared/browser-address.test.ts`；`builtin-browser.e2e.test.ts` | 通过 |
| AC-30 | `builtin-browser-agent.e2e.test.ts`（表单、工具卡站点与截图缩略图）；`browser-tool-card.browser.test.tsx`；`builtin-browser-acceptance.e2e.test.ts` | 通过 |
| AC-31 | `builtin-browser-agent.e2e.test.ts`；`builtin-browser-acceptance.e2e.test.ts` | 通过 |
| AC-32 | `builtin-browser.e2e.test.ts` | 通过 |
| AC-33 | `builtin-browser-sessions.e2e.test.ts`（切走后网页不重新加载）；`builtin-browser-acceptance.e2e.test.ts`（切走期间 Agent 的脚本继续读到页面变化）——两者合起来完整覆盖 | 通过 |
| AC-34 | `builtin-browser-agent.e2e.test.ts`；`browser-tabs.browser.test.tsx` | 通过 |
| AC-35 | `builtin-browser-sessions.e2e.test.ts`；`builtin-browser-acceptance.e2e.test.ts` | 通过 |
| AC-36 | `builtin-browser.e2e.test.ts`（新窗口、下载、权限、对话框、`file:` 与 Sidecar 端口）；`builtin-browser-agent.e2e.test.ts`（confirm 写进脚本回执）——合起来完整覆盖 | 通过；可见窗口下原生对话框是否闪现未验证 |
| AC-37 | `builtin-browser.e2e.test.ts`；`builtin-browser-acceptance.e2e.test.ts` | 通过 |
| AC-38 | `builtin-browser-import.e2e.test.ts`（以 `localhost` / `127.0.0.1` 代替 a.test / b.test）；`chrome-cookies.test.ts`、`cookie-import.test.ts` | 通过（测试钩子）；真实钥匙串与真实 Chrome 数据沿用 [02 号证据](02-chrome-cookie-import.md)，本票未重测 |
| AC-39 | `builtin-browser-agent.e2e.test.ts`（evaluate、console）；`builtin-browser-cdp.e2e.test.ts`（page.cdp）——合起来完整覆盖 | 通过 |
| AC-40 | Browser Mode：`browser-tab`（含本票新增的操作提示 390px）、`browser-tabs`、`approval-panel`（含本票新增的站点审批卡 390px）、`import-sign-ins-dialog`、`browser-section`、`mcp-section`；静默 UI 截图 | 通过；真实指针 hover 与原生层未验证 |
| AC-41 | `sidecar-browser-tool.test.ts`；`executor.test.ts` | 通过 |
| AC-42 | `sidecar-browser-tool.test.ts` | 通过 |
| AC-43 | `sidecar-browser-site-rules.test.ts` | 通过 |
| AC-44 | `builtin-browser-agent.e2e.test.ts` | 通过 |

### 其余验收项

- **不使用浏览器的用户。** 有主进程的根 Session（含没有打开过网页的）与本功能之前相比，模型请求多出：按需目录的 `Built-in browser` 分组及随之注册的 `tool_search`（此前没有其他按需工具时）、`<available_skills>` 里的内置 `browser` 及 `skill` 工具（此前没有其他 Skill 时）、系统提示的 `browser` 段（一句网页内容不可信的声明）。这三处分别是 BR-53、BR-50、BR-39 的要求；17 号票把受影响的 30 个集成文件的精确期望逐一更新，除这三处外没有变化（本票全量集成 164 文件通过）。票面“除按需目录里多出的一个分组”的说法比规格窄，按规格判定为一致。界面：没有打开过浏览器页的 Session 里右栏、开始页与对话界面不变，只有设置多一个「浏览器」分区、Skills 列表多一行内置 `browser`。
- **Playwright MCP 预设。** `mcp-browser.e2e.test.ts` 在有内置浏览器（有主进程的根 Session 注册 `browser`）的同一应用中添加预设、连接并调用其工具，与内置浏览器互不影响；预设说明见 `mcp-section.browser.test.tsx`。真实 `@playwright/mcp` 未运行（不下载浏览器）。
- **Headless Run、Subagent、Teammate。** `sidecar-browser-tool.test.ts` 的 AC-04 断言三者请求里没有 `browser`；全量集成里 headless、subagents、teams 各文件通过；产物中无界面运行通过。
- **真实模型。** 仓库与 worktree 内没有供测试用的 Key（无 `.env`），未运行，**未验证**。
- **构建产物 smoke。** 见执行记录：产物中脚本执行、内置 Skill 被发现并展开、网页加载，均通过。

## 文档影响

| 行为或正文变化 | 所属文档 | 受影响引用、摘要与入口 | 已完成动作 | 检查结果与缺口 |
| --- | --- | --- | --- | --- |
| 已知限制与风险（窗口关闭、full-access 加已登录站点、密码框限制拦不住什么、跨进程 iframe、判定只在执行前、拒绝名单、中止粒度、截图前提等）；截图在 18 号后的前提更正；验证清单补联合场景与产物 smoke | `docs/subsystems/builtin-browser.md` | description；`docs/README.md` 摘要 | 修改 | 读回一致 |
| 无界面运行不注册 `browser` 与内置 Skill | `docs/subsystems/headless.md` | — | 修改（原“唯一的差别”改为两处） | — |
| `browser` 调用的恢复与嵌套审批 expired | `docs/subsystems/recovery.md` | — | 修改 | — |
| 根 Session 的 `browser` 段、内置 Skill 与按需分组 | `docs/subsystems/context.md` | — | 修改 | — |
| 工具执行上下文的 `runNested` / `judge` | `packages/agent/README.md` | — | 修改 | — |
| ADR 0030 实施状态 | `docs/adr/0030-builtin-browser-host-tool.md`、`docs/adr/README.md` | 索引行 | partial → implemented，追加实施证据 | 不链接任务材料 |
| 工作台、权限、Skills、命令、MCP、技术栈、架构、能力分工、协议 README、术语表 | 各自正文 | — | 核对，无需修改（04–19 号票已同步） | 未发现与实现不符的说法 |
| 源码注释引用任务材料（“用户故事 47”） | `browser-tool-details.tsx`、`browser-tool-card.browser.test.tsx` | `scripts/source-references.test.ts` | 改写注释 | 守卫通过 |

新的长期决定：没有需要新立 ADR 的。19 号票待用户确认的“钥匙串读取用仓库内 C 模块”在确认前不提炼。入口读回：AGENTS.md → `docs/README.md` 的内置浏览器条目 → `docs/subsystems/builtin-browser.md` 的“已知限制与风险”与“验证”；ADR 索引 → ADR 0030；`pnpm run check:docs` 0 问题。

## 结论与限制

- AC-01 至 AC-44：全部有自动化证据并通过；各票标注“对应部分”的 AC-33、AC-36、AC-39 合起来完整覆盖。未发现规格不符。
- 与规格字面的小差异（不阻塞）：文案表“窗口已关闭”的中文没有显示位置（该句只给模型，英文）；按需目录分组名给模型看的是 `Built-in browser`；BR-10 的“截图前临时恢复显示”未实现，布局约束在已测的三种隐藏形态下满足截图，窗口最小化、被遮挡或在其他桌面空间时未测。
- 待审查项中的代码缺陷（读取类函数完成后不再比较站点、未知 CDP 域放行、`*.disable`、参数 2 KB 上限、cancel 不中止进行中的 `bu.*`、死循环要到 `timeout_ms`、`page.evaluate` 函数结果求值两次、`page.snapshot` 无上限、截图前临时恢复显示、渲染层重新加载后提示不恢复、`desktop-dev-start` 测试失败）未修，均不构成规格不符，已写入子系统文档的已知限制或在此列出。
- 未验证：真实模型；真实钥匙串授权框与真实 Chrome 数据（沿用 02、19 号证据）；真实指针与原生层（红绿灯、原生对话框闪现、可见窗口下的过渡观感）；真实 `@playwright/mcp`；`desktop-release` E2E；Windows 与 Intel Mac。
- 状态：本地验证通过；提交在 worktree 分支，未推送，未合入 main，未发布。规格状态未改，由用户确认。
