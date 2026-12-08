# 15: 站点规则与各权限模式

**What to build:** 站点许可变得可以长期使用。用户在审批卡上选「本会话总是允许」或「总是允许」后，对应站点之后不再询问；可以把某个站点设为总是拒绝。各 Permission Mode 行为明确：full-access 全部放行，auto-review 由 Reviewer 代答，其余询问。站点按完整主机名精确匹配，子域名各算一个站点。网页被带到另一个站点后，Agent 在那里重新被询问。Agent 列出网页时，未被允许的站点只看得到主机名。

**规格场景:** [spec](../spec.md) 的 BR-34 的跨站回执、BR-41、BR-43、BR-45 的「本会话总是允许」与「总是允许」、BR-46、BR-47、BR-52；AC-07、AC-09、AC-10、AC-11、AC-22、AC-43。

**设计依据:** 03 号票的设计提案；[权限判定与审批](../../../docs/subsystems/permissions.md)的规则作用域、判定顺序与自动审查；[ADR 0008](../../../docs/adr/0008-project-files-only-tighten.md)。

**文档影响:** [权限判定与审批](../../../docs/subsystems/permissions.md)补充 `Browser(<主机名>)` 规则的写法、匹配方式、各模式的放行表、Reviewer 的输入；[分层配置](../../../docs/subsystems/configuration.md)说明项目设置里的 `Browser` 规则只能收紧；内置浏览器子系统文档说明跨站与列表遮蔽。

**Blocked by:** 14 站点许可：首次访问询问，允许后继续

**Status:** ready-for-agent

- [x] 「本会话总是允许」写入该 Session 的 `Browser(<主机名>)` 允许规则，同一 Session 之后不询问，其他 Session 仍询问；「总是允许」写入全局规则，其他 Session 也不询问（AC-07）。建议规则的生成与现有审批卡一致。
- [x] 主机名按完整主机名精确匹配，不含端口，不做通配：存在 `Browser(a.test)` 允许规则时，`a.test:8080` 不询问，`www.a.test` 与 `a.test.evil.test` 各询问一次（AC-43）。
- [x] 拒绝规则在任何模式下优先：存在 `Browser(a.test)` 拒绝规则时 full-access 下访问 a.test 那一步抛错，没有 Approval Request。询问规则强制询问。项目设置里的 `Browser` 允许规则不生效并有诊断（AC-11）。
- [x] full-access 不询问；auto-review 的 Reviewer 收到站点、触发的函数与脚本全文并代答；default、accept-edits、read-only 询问用户；Plan Mode 不特殊处理（AC-10）。
- [x] 不拦截页面自身的跳转。网页跳到未被允许的站点 B 后，下一次以它为目标的函数出现站点为 B 的 Approval Request；跳转那一步的回执只有 B 的网址，没有 B 的页面内容（AC-09）。
- [x] `tabs.list()` 不触发询问：已被允许的站点给出标题与网址并标出右栏选中的网页，未被允许的只有主机名（AC-22）。
- [x] 规则在设置的权限界面里可以查看和删除，显示方式与其他规则一致。
- [x] 测试：真实 Sidecar 覆盖 AC-07、09、10、11、22、43；判定逻辑的纯函数单测覆盖五种模式与规则组合；设置界面的规则显示用 Browser Mode 覆盖。
- [x] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：14 号票已把权限类 `browser`、规则组名 `Browser`、建议规则、主机名精确匹配、`judge` 与 `tabs.list` 的遮蔽接入判定，规则的 session / global 保存、项目设置只收紧、设置界面的规则列表都是现有通用机制，本票为它们补验收用例。唯一的行为改动在 `packages/agent/src/policy/gate.ts`：嵌套调用由 PermissionRequest Hook 或 Reviewer 代答的允许与用户“允许一次”相同，把建议规则记进外层调用作用域的单次允许集合（新 helper `allowOnceInParent`，三处共用）。
  - Hook / Reviewer 代答的复用：选择复用。依据：设计第 5 节写明“嵌套调用的单次允许在父调用结束前对同一判定对象有效”，对所有嵌套调用通用；ADR 0029 与现有条目把 Reviewer、Hook 的放行定义为单次允许（`approval_decision { scope: 'once', by: reviewer | hook }`），与用户的“允许一次”同一语义，因此对嵌套调用取同一作用域，与现有工具“单次允许 = 一次判定单位”的做法一致。Reviewer 的输入本身是整段脚本，按函数逐次送审只会重复同一结论并多花模型请求。PreToolUse Hook 每次照常运行；下一次外层调用重新送审。
  - 真实 Sidecar `tests/integration/sidecar-browser-site-rules.test.ts`（新，7 例通过）：AC-07（本会话总是允许写 Session 规则，同 Session 不再问、另一 Session 仍问；总是允许写全局，第三个 Session 不问）、AC-43（全局 `Browser(a.test)`：`a.test:8080` 不问，`www.a.test`、`a.test.evil.test` 各问一次）、AC-11（full-access + 拒绝规则：捕获到 `Permission denied by rule Browser(a.test).`、无审批请求、主进程未收到；项目 `.coko/settings.json` 的 `permissions.allow: ['Browser(c.test)']` 在 `/api/config` 上有 `project-cannot-grant`，default 下仍询问 c.test）、AC-10（full-access 不问；read-only 询问且请求不带 `review`；auto-review 下 Reviewer 的 `pending_call` 为 `browser_function { function, site, args, script: 脚本全文 }`，同一外层调用的 `tabs.open` / `bu.state` / `page.info` 只送审一次，下一次调用再审，两条决定都是 `by: reviewer`）、PermissionRequest Hook 代答复用（一次调用两个函数，只有一条请求、一次 `hook_run`）、AC-09（点击把网页带到 b.test：点击不询问，回执只有 `navigated to https://b.test/landing`，下一次 `bu.state` 出现 b.test 的请求，批准前主进程未收到；拒绝后结果里没有 B 的标题）、AC-22（`tabs.list` 无请求、无浏览器请求，已允许的带标题网址与 `selected`，未允许的只有 id、site、selected）。红绿：AC-10 用例在改 gate 前失败（同一调用对 a.test 送审 3 次，超时）。变异检查：去掉 Hook 分支的 `allowOnceInParent` 时 Hook 复用例失败；把 `tabs.list` 的预判改为恒允许时 AC-22 失败；均已还原。`browser-main.ts` 加 `navigateOnNextClick`，`browser-tool-harness.ts` 可传 faux 脚本额外字段（`requestDetailsLog`）与启动前的准备（写项目设置），并返回 `workspaceId`。
  - 纯函数：`decide.test.ts` 新增 1 例（五种模式 × 规则组合：允许规则、不带内容的允许规则、其他站点的允许规则、拒绝优先于允许、询问优先于不带内容的允许；规划中不特殊处理），文件 105 例通过。
  - Browser Mode：`apps/desktop/src/renderer/features/settings/permissions-section.browser.test.tsx`（新）：全局规则里 `Browser(a.test)`、`Browser(b.test)` 与 `Bash(npm test)` 按行为分组显示，删除 `Browser(a.test)` 后后端只剩其余两条；会话规则 `Browser(c.test)` 显示并经 `removeSessionRule` 删除。设置界面无需改动。
  - 其他检查：`pnpm exec tsc -b`、`pnpm run lint`、`pnpm run check:docs`（525 文件 0 问题）通过，改动文件经 oxfmt。集成定向：site-rules、approvals、browser-tool、auto-review、hooks、permissions、project-permissions、subagents-auto-review 共 8 文件 95 例通过。单元：`packages/agent/src/policy` 与 `packages/agent/src/tools` 共 23 文件 423 例通过。Browser Mode：permissions-section 与 approval-panel 2 文件 13 例通过。模型可见文本（工具说明、Reviewer 提示）未变，无快照更新。
  - 文档影响：`docs/subsystems/permissions.md`（权限类表的 browser 行补各模式与允许规则的覆盖范围；规则一节新增 **Browser** 写法与匹配；嵌套调用一节改为 Hook / Reviewer 代答的允许同样进入父调用作用域；Reviewer 输入补 `browser_function` 的参数；验证清单）；`docs/subsystems/configuration.md`（项目设置里的 `Browser` 规则只能收紧）；`docs/subsystems/builtin-browser.md`（站点许可一节新增规则、各模式、代答复用、跨站跳转、列表遮蔽；首段与 description；验证清单）；`docs/README.md` 两条摘要。
  - 与设计的差异：(a) 设计没有单列 Hook / Reviewer 代答的作用域，本票按第 5 节的通用语义纳入单次允许集合（14 号票留下的差异 (d) 至此消除）。(b) 设计数据流第 6 步“读取类函数完成时再比较站点”仍未做（14 号票差异 (b)）；跨站跳转的“回执只报网址”由主进程 `ax.ts` 的回执保证（12 号票，`ax.test.ts` 与 `receipts.txt` 覆盖），本票的 Sidecar 用例中回执由替身给出，验证的是 Sidecar 不追加 B 的内容且下一次函数按 B 询问。
  - 未验证：真实 Electron 下“本会话总是允许 / 总是允许”的点击路径（审批卡选项与其他工具共用，Browser Mode 与 14 号票 E2E 覆盖卡片本身）；真实模型作为 Reviewer 的结论；accept-edits 与 default 只在纯函数层覆盖（真实 Sidecar 覆盖 default 与 read-only）；Windows。

Closed: true
