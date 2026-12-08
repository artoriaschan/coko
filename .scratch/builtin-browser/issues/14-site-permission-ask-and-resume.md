# 14: 站点许可：首次访问询问，允许后继续

**What to build:** Agent 第一次要在某个站点上读或操作时先问用户。调用 `browser` 工具本身不再询问；脚本运行到一个以未被允许的站点为目标的浏览器函数时在那一步暂停，界面出现审批卡，写明站点、触发的函数和脚本全文。用户允许后脚本从原处继续，本次调用里对该站点不再询问；带反馈拒绝时那一步报错，脚本可以捕获。等待用户的时间不计入超时。本票替换 11 号票的过渡行为；规则的持久化与各权限模式的差异由 15 号票完成。

**规格场景:** [spec](../spec.md) 的 BR-37 的审批暂停计时、BR-41 的权限类、BR-42、BR-44、BR-45 的「允许一次」与带反馈的拒绝；AC-05、AC-06、AC-08、AC-14 的第三种情况、AC-31；AC-40 的审批卡部分；界面文案表的审批卡两行。

**设计依据:** 03 号票的设计提案中站点判定的数据流与执行中途审批的做法；01 号票关于复用现有审批流程的证据；[权限判定与审批](../../../docs/subsystems/permissions.md)。

**文档影响:** [权限判定与审批](../../../docs/subsystems/permissions.md)新增权限类 `browser`、判定对象为站点、执行中途的审批及其在判定顺序中的位置；内置浏览器子系统文档说明站点许可；协议包的说明补充审批请求的新内容。

**Blocked by:** 11 Agent 用脚本打开网页并读取基本信息

**Status:** ready-for-agent

- [x] 权限判定新增权限类 `browser` 与规则组名 `Browser`；判定对象为站点，即完整主机名。
- [x] 调用 `browser` 工具本身不产生 Approval Request；每次浏览器函数执行之前按目标网页当时所在的站点判定，`page.goto` 与 `tabs.open` 按目标网址的站点判定。
- [x] default 模式、没有规则时，脚本访问站点 A：在主进程收到任何针对 A 的浏览器请求之前，出现站点为 A 的 Approval Request，内容含触发的函数与脚本全文（AC-05）。
- [x] 选「允许一次」后脚本从原处继续，同一次调用里对 A 的后续函数不再询问；下一次 `browser` 调用访问 A 时再次询问（AC-06）。
- [x] 带反馈拒绝时那一步在脚本里抛错，主进程没有收到该请求；未捕获时工具结果为错误并含反馈；脚本捕获后可以继续执行不涉及 A 的函数（AC-08）。
- [x] 等待审批的时间不计入 `timeout_ms`；等待期间用户中断 Run 时脚本终止，审批请求以取消结束（AC-14 的第三种情况）。
- [x] 判定与执行之间网页的站点发生变化时不执行，重新判定。
- [x] 审批卡显示站点、说明文字、触发的函数，脚本全文可以展开；标题与说明的中英文与界面文案表一致；外部 Hook 与审批的先后关系与其他工具一致。
- [x] 11 号票的过渡行为及其用例被替换。
- [x] 测试：真实 Sidecar 覆盖 AC-05、06、08 与 AC-14 的第三种情况；Browser Mode 覆盖审批卡的文案与可访问性；Electron E2E 覆盖 AC-31。判定逻辑有纯函数单测。
- [x] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：权限判定新增权限类 `browser`（`decide.ts`：分组 `browser`、规则组名 `Browser`；没有判定对象的调用所有模式放行，有站点的只有 full-access 放行；允许规则按 `content === 站点` 精确匹配；建议规则 `Browser(<站点>)`）。Sidecar 贡献把 `browser` 与 `browser_function` 都登记为 `browser` 类，替换 11 号票的过渡（`browser` 未归类、`browser_function` 用 `session-state`）及其用例。`approval_request` 升到 v3，可选 `nested { parentToolCallId, label }`（agent 与 protocol 两份 schema，v2 原样迁移）。运行时 `runNested` 增加 `label` 选项并在判定与执行期间登记 `<外层>.<n>` → `{ parentToolCallId, label }`，经 wiring 交给 gate；gate 给嵌套请求（含 Hook / Reviewer 代答与无人值守的记录）带上 `nested`，用户“允许一次”时把建议规则记进以外层 toolCallId 为键的集合，判定时作为该外层调用作用域内的允许规则（`judge` 同样按外层调用算上它），Run 结束 `reset` 清空。`browser.ts`：每次函数以 `label: fn` 调 `runNested`，`browser_function` 参数多 `expectedSite`（判定时网页的当前站点）；协议 `browser.call` 加 `expectedSite?`、错误码加 `site-changed`、错误带 `site?`；main 执行端在取得网页容器后比较 `webContents` 网址的站点，不同则不执行、回 `site-changed`；Sidecar 把它转为 `BrowserSiteChangedError`，`browser_function` 以 `details.siteChanged` 交回，外层按新站点重新判定后重发，至多 3 次（debug 日志 `browser site re-judged`）。界面：审批卡对嵌套的 `browser_function` 请求显示标题与说明（界面文案表两行，中英文）、触发的函数与可展开的脚本全文（`<details>`，外层调用的 `code`）；`ApprovalCard` 的 Enter 不再在 `<summary>` 上触发允许；时间线与输入区按 `nested.parentToolCallId` 把请求挂到外层工具卡（外层卡显示等待审批）。恢复：Sidecar 退出时仍在等待的嵌套请求随外层调用以 expired 结束。
  - 真实 Sidecar `tests/integration/sidecar-browser-approvals.test.ts`（新，4 例通过）：AC-05（`toolCallId` `b1.1`、`subject`、建议规则、`nested`，主进程收到请求之前出现，外层 `code` 即脚本全文）、AC-06（同一次调用不再问、下一次调用再问）、AC-08（捕获后继续 `about:blank`、未捕获为错误含反馈、主进程没收到 a.test 的请求、Run completed）、AC-14 第三种（`timeout_ms: 1000`、审批等 2 秒后允许仍完成；等待中中断：决定 cancelled、Run aborted、结果为中断说明）、站点复核（`moveSilently` 让网页在判定后变为 b.test：第一次请求 `site-changed` 未执行，出现 b.test 的请求，允许后以 `expectedSite: b.test` 执行）。变异检查：去掉“允许一次”记入集合时 AC-05/06 例失败；把重新判定次数改为 0 时站点复核例失败；均已还原。共用装配抽到 `tests/integration/browser-tool-harness.ts`，`browser-main.ts` 加站点复核与 `moveSilently`。`sidecar-browser-tool.test.ts` 删除过渡期用例后 10 例通过。
  - 纯函数与单元：`decide.test.ts` 新增 2 例（五种模式、无站点、主机名精确匹配 `a.test` / `www.a.test` / `a.test.evil.test`、拒绝与询问规则、不带内容的拒绝规则连外层一起拒绝）；`session-entries.test.ts`（v2 → v3）；`executor.test.ts` 新增站点复核 1 例；`recovery/plan.test.ts` 新增嵌套请求 expired 1 例；`timeline.test.ts` 新增嵌套请求挂到外层卡 1 例。
  - Browser Mode `approval-panel.browser.test.tsx` 新增 2 例：中英文标题与说明、卡片可访问名称为标题、触发的函数、“总是允许”保存 `Browser(a.test)`；脚本全文默认收起、键盘 Enter 展开且不触发允许、详情区 Enter 允许一次（去掉 `summary` 守卫时该例失败，已还原）。`features/conversation` 48 文件 386 例、`packages/ui/src/approval` 2 文件 15 例通过。
  - Electron E2E `apps/desktop/e2e/builtin-browser-agent.e2e.test.ts` 新增 AC-31（`pnpm build:desktop` 后，`COKO_E2E_BACKGROUND=1`）：默认模式下重复 AC-30 的表单脚本（`tabs.open` → `bu.state` → `bu.type` → `bu.click`），出现可访问名称为 BR-44 标题的审批卡，含说明与 `tabs.open`，审批前服务端没有收到请求；点“允许一次”后脚本完成，读状态、输入与点击不再询问，服务端收到表单，只有一条审批请求。合入集成分支（含 12 号票）后与该文件其余两例同跑 3/3 通过，前台 0 次、Dock 0 次。
  - 合并集成分支（12 号票已合入）：`bu.state` / `bu.click` / `bu.type` 经同一个 `onPage` → `nested(fn, page, args)`，同样按网页当前站点判定并带 `expectedSite`；main 的 `bu.*` 在取得网页容器后同样复核站点。冲突在 `control-browser.ts`（错误码并存 `site-changed` 与 `password-field`）、`executor.ts`、`browser.ts`、E2E、`placeholder-sidecar.ts`（两票做了相同修复，取 12 号票带注释的版本）与文档。合并后 `tsc -b`、lint、`check:docs` 通过，browser 两个集成文件 15 例、`apps/desktop/src/main/browser` 与 agent policy / tools、protocol 共 35 文件 538 例通过。
  - 其他：`pnpm exec tsc -b`、`pnpm run lint`、`pnpm run check:docs` 通过，改动文件经 oxfmt。`pnpm run test:unit`：除既有的 `scripts/desktop-dev-start.test.ts` 外全过（248 文件中 247）。集成定向：approvals、permissions、auto-review、hooks、recovery、subagents-permissions、project-permissions、browser 三个文件与 plan 共 13 个文件通过；`sidecar-permissions.test.ts` 的旧数据用例把 `approval_request` 读回版本期望从 2 改为 3（本票升版的直接结果）。`apps/desktop/tests/fixtures/placeholder-sidecar.ts` 故意发送的非法 `ready` 消息在协议类型变化后不再通过类型检查，加 `as Record<string, unknown>`（原意即发送不合 schema 的消息）。
  - 文档影响：`docs/subsystems/permissions.md`（权限类表新增 browser、规则组名、嵌套调用的 `nested` 与父调用作用域的单次允许、Hook matcher 匹配嵌套调用、恢复时 expired、`approval_request` v3、站点审批卡、验证清单）；`docs/subsystems/builtin-browser.md`（新增“站点许可”一节：判定对象、审批卡、允许一次与拒绝、暂停计时、站点复核；结构入口、`browser.call` 字段、验证清单；删除过渡期说明）；`docs/subsystems/hooks.md`（matcher 与嵌套调用）；`packages/protocol/README.md`（`expectedSite`、`site-changed`、错误的 `site`、`approval_request` v3）；`docs/tech-stack/architecture.md`（`browser.call` 的站点复核）；`GLOSSARY.md` 新增 Site Permission；`docs/README.md` 两条摘要。
  - 给后续票的接口：权限类 `browser` 与规则组名 `Browser` 已进入判定、规则名归一与建议规则（15 号票补规则保存路径的验证、各模式差异与 Reviewer 输入、`tabs.list` 遮蔽的用例）；`ToolExecutionContext.runNested(call, { signal, onJudging, label })`；审批请求 `nested`；`browser.call.expectedSite` 与 `site-changed`（12、13 号票新增的函数经 `nested(fn, page, args, target?)` 自动带上站点复核；读取类函数完成时的再次比较与“跳转只报网址”留给 12/15 号票）；16 号票的 `page.cdp('Page.navigate')` 以目标网址为判定对象时同样走 `target` 参数。
  - 与设计的差异：(a) 父调用作用域的单次允许以外层 toolCallId 为键，不同外层调用天然不共享，只在 Run 结束时清空，没有“外层调用结束时通知删除”。(b) 站点复核只在执行之前；读取类函数完成时再比较一次（设计数据流第 6 步）未做，当前的 `page.info` 在同一同步步骤里读取。(c) `browser_function` 的 `site-changed` 以非错误结果加 `details.siteChanged` 交回外层（PostToolUse 看到的是一次未执行的成功结果）。(d) 嵌套请求经 Hook / Reviewer 代答的不进入单次允许集合，同一脚本对同一站点会再次送审（15 号票定 auto-review 的行为时再决定）。
  - 未验证：外部 Hook（PreToolUse / PermissionRequest）对嵌套调用的实际表现（由 `runNested` 复用同一 hook 链保证，没有专门用例）；auto-review 下 Reviewer 对 `browser_function` 的输入与结论（15 号票）；明暗主题与 390px 宽度下的站点审批卡；真实模型；Windows。

Closed: true
