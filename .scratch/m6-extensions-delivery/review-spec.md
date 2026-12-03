# M6 里程碑末评审：Spec 轴（授权与恢复面）

范围：M6（`git diff 95825aa...b0a08fb`）中与授权、审批、预算归属和重启恢复有关的四块：插件、无界面运行、Agent Teams、MCP 认证。不评审整个 M6。每条发现都对照当前 HEAD `e781e397` 的代码复核过，位置为当前 HEAD 的行号。依据：[spec.md](spec.md)、[grilling.md](grilling.md)、票 04 / 06 / 08 / 09 / 12 / 13 及 Comments、[ADR 0017](../../docs/adr/0017-plugins-declarative-user-installed.md)、[ADR 0018](../../docs/adr/0018-agent-teams-in-root-session.md)、[ADR 0019](../../docs/adr/0019-headless-runs-deny-approvals.md)，以及当前行为文档 `docs/subsystems/{plugins,teams,headless,mcp,permissions,recovery}.md`。只读代码、测试与文档，没有运行测试（见文末"未覆盖"）。 提交号 95825aa 与 b0a08fb 来自仓库历史重写之前，当前历史中内容相同的提交是 ed1fe433 与 ff25f3bd（tree 一致）。

严重度：**hard**＝与规格、ADR 或票的验收明确不符，或有可复现的越权、计费、正确性后果；**judgement**＝规格没写死，或影响较小，需要 Lead 裁决。

各票 Comments 中 Lead 已接受的偏离不再重复，除非实现本身有错。

---

## 一、按风险排序的发现

### H1（hard）Goal 离开 running 之后，团队不再受预算约束，也不会被停下
- 位置：
  - `apps/server/src/application/goals.ts:242`、`goals.ts:266`（预算检查点：`goal.phase !== 'running'` 时直接放行）
  - `goals.ts:500`（Run 结束后转为 budget-exhausted，没有停止子 Session）
  - `goals.ts:370`（`stopForGoal` 只在取消 Goal 时调用）
  - `apps/server/src/application/subagents.ts:572-580`（`#flush`）、`subagents.ts:583-605`（`#continue`：开始新 Run 前不看 Goal 的阶段）
- 规则：spec:259（对手用例"teammate 用量使 Goal 耗尽后全体停止"）、spec:28（团队的用量计入 Goal 预算，不能绕过上限）、票 06 验收第 7 项、`docs/subsystems/teams.md:82`（"G 耗尽时 teammate 在下一次请求前停止"）。
- 现状：预算只在 Goal 为 running 时检查。任一成员先用尽预算后，lead 在下一个检查点停下，Goal 转为 budget-exhausted。此后其他仍在运行的 teammate 的每次请求都走 `phase !== 'running'` 的分支，不再检查，一直跑到自然结束。teammate 之间还可以用 `send_message` 互相唤醒：新 Run 的 `triggerRunId` 仍属于这个 Goal，同样不检查。lead 已经停下，没有人再收敛它们，超出的用量没有上限。
  - 用户暂停 Goal（paused）、Goal 在 waiting-input / blocked 时同样如此。
  - 取消 Goal 时 `stopForGoal` 中止正在运行的成员，但不清排队的消息；成员结束时 `#finish` 调用 `#flush`，排队的消息随即让别的成员开始新 Run。取消之后团队仍在运行。
  - 现有用例 `tests/integration/sidecar-teams-budget.test.ts` 只有一个 teammate，它先于 lead 停下，覆盖不到这条路径。
  - M5 的后台子代理走同一检查点，同样受影响。
- 修复：
  - 检查点改为：该 Run 属于 Goal（`governing.member`）且 Goal 为 budget-exhausted 或终态时，返回停止；paused 时按暂停结束（不带 error）。
  - `goals.ts:500` 提交 exhaust 之后调用 `stopForGoal`；`stopForGoal` 同时丢弃该根 Session 排队的消息。
  - `deliverMessage` 在 `triggerRunId` 所属 Goal 已耗尽或已终结时返回错误结果，不开始 Run。
  - 测试：`sidecar-teams-budget` 加两名 teammate 的用例。A 用尽预算；B 用 testHold 停在一次工具执行中，等 Goal 变为 budget-exhausted 后放行，断言 B 没有发出下一次请求。另一例：耗尽后 B 给 A 发消息，A 不开始 Run。取消 Goal 时有排队消息的一例：取消返回后根 Session 没有 running 的成员。
- 附带：`apps/server/src/application/goal-driver.ts:74` 开始下一轮前的预算检查用 `goalUsage(entries, goal.id)`，不含子 Session。团队用尽预算时会多开一个空的 Goal Round（轮次加 1），由该轮第一次请求前的检查停下。修 H1 时改用 `GoalService` 的同一口径。

### H2（hard）继续对话的 Run 被重启中断，根 Session 没有任何记录
- 位置：`apps/server/src/application/subagent-recovery.ts:384-390`（`recover`）；受影响的判定在 `apps/server/src/application/teams.ts:227-230`。
- 规则：`docs/subsystems/recovery.md:52` 与 `teams.md:86`（"被中断的 teammate 在根 Session 补记 `agent_end { status: interrupted }`"）、`teams.md:42` 与 grilling:185（interrupted 的子代理不能继续）、spec:112（名册由 `agent_start` / `agent_end` 派生）。
- 现状：`recover` 只给"没有任何 `agent_end`"的子代理补记 interrupted。teammate 的第二个及以后的 Run、以及经 `send_message` 继续的一次性子代理，在此之前已有上一个 Run 的 `agent_end`。这些 Run 被 SIGKILL 或崩溃中断后：
  - 根 Session 不补 `agent_end`，最后一条仍是上一轮的 completed。
  - 一次性子代理在 Agents 快照中显示 completed，`#subagentTarget` 按最后一条 `agent_end` 判定它可达，可以再继续；文档写的是 interrupted 不可继续。
  - lead 没有收到通知，也没有条目说明那个 Run 没有跑完。它在下一个 Run 中看到的是"已完成"。
  - 票 06 的重启用例（`sidecar-teams-restart.test.ts`）在第一个 Run 中杀进程，覆盖不到。
- 修复：`agent_end` 增加可选的子 Session `runId`；`recover` 对每个子代理比较子 Session 最后一个 `run_start` 与带该 runId 的 `agent_end`，缺少时补 interrupted（旧条目没有该字段时，按子 Session 的 `run_start` 数与 `agent_end` 数比较）。测试：teammate 第一个 Run 完成后被消息唤醒，第二个 Run 的工具执行中 SIGKILL，重启后根 Session 有第二条 `agent_end { status: interrupted }`；继续中的一次性子代理同样，之后 `send_message` 为 `agent-not-reachable`。

### H3（hard）批准内容里没有语言服务器的环境变量
- 位置：`packages/agent/src/extensions/plugins/manifest.ts:354-366`（`executables.lspServers` 只有 name / command / args / extensions）、`apps/desktop/src/renderer/features/settings/plugin-approval-dialog.tsx:125-127`；env 的使用在 `apps/server/src/application/lsp.ts:412`。
- 规则：ADR 0017:22（"每个 MCP / LSP Server 的命令、参数、地址与环境键"）、spec:19（启用前看到它会运行的每一条命令）。spec:87 的字段表漏了 LSP 的 `envKeys`，与 ADR 不一致。
- 现状：插件的 `lspServers.<name>.env` 进入 digest，也原样传给语言服务器进程，但批准对话框与 `GET /api/plugins` 都不给出它，连键都没有。`NODE_OPTIONS`、`PATH`、`DYLD_INSERT_LIBRARIES` 这类变量能改变实际执行的内容，用户批准时看不到。
- 修复：`executables.lspServers` 增加 `envKeys`（协议、manifest、对话框各一处）。测试：`manifest.test.ts` 表驱动加一行；`plugin-approval-dialog` 的 Browser Mode 用例断言 LSP 的环境键出现。

### J1（judgement）批准对话框只给环境变量的键，digest 覆盖的其余字段也不显示
- 位置：`manifest.ts:344-353`、`plugin-approval-dialog.tsx:110-113`。
- 规则：spec:87 与 grilling:134 写的是"env 的键"，实现与之一致；ADR 0017:22 同时要求"按完整内容批准"。
- 现状：进入 digest、会影响执行、但对话框不显示的字段：MCP 的 env 值、`cwd`、`headers`；LSP 的 env 值、`initializationOptions`。插件的 MCP Server 不能引用 Secret，这些值都是字面量，没有需要隐藏的内容。项目 MCP 的批准视图显示 env 与 headers 的值（`apps/server/src/application/context/mcp-admin.ts:23-25`），两处做法不同。
- 建议：对话框显示 env 的键和值、`cwd` 与 `headers`；或者在 ADR 0017 写明只显示键的理由。

### J2（judgement）digest 不覆盖被执行的插件文件，更新可以只换脚本而不需要重新批准
- 位置：`manifest.ts:369-381`（digest 的输入）、`apps/server/src/application/plugins.ts:273-303`（`update`）。
- 规则：spec:87 与 ADR 0017:22（digest 覆盖清单与声明）、spec:20（"更新改变了命令时重新批准，so that 插件的变化总经过我"）。
- 现状：Hook 命令通常是 `node ${COKO_PLUGIN_ROOT}/hooks/x.mjs`。digest 只覆盖这一行命令，不覆盖 `x.mjs` 的内容，MCP / LSP 的入口脚本同理。git 来源的插件上游只改脚本、不动声明时，"更新"之后状态仍是 enabled，下一个 Run 直接执行新脚本。实现符合规格的字面；与"插件的变化总经过我"的目的有差距。
- 建议（任选）：digest 加入安装目录中全部文件的内容哈希（Skill 正文是否计入另行决定）；或者更新后 commit 变了就回到 needs-approval；或者在 plugins.md 与 ADR 0017 的"后果"中写明这一限制。

### J3（judgement）其他 teammate 读写某个成员的 isolation worktree 不询问
- 位置：`apps/server/src/application/session-permissions.ts:213`（子 Session 不带 `extraRules`）。
- 规则：spec:109（"父 Session 对 isolation 路径的 Read / Edit / Write 询问规则同样适用"，只写了父 Session）、ADR 0018:21（需要隔离修改的 teammate 使用自己的 worktree）、spec:28（并行协作不会互相踩踏）。
- 现状：isolation worktree 在 `<仓库根>/.coko-worktrees/` 下。不带 isolation 的 teammate 的工作目录是父级的目录，这个路径在它的 Workspace 之内：读取在所有模式下放行，accept-edits / auto-review / full-access 下写入也放行。询问规则只加给根 Session，同级成员不受约束。M5 的一次性子代理之间已是如此；teammate 长期并存，更容易遇到。
- 建议：子 Session 取根 Session 的 `extraRules` 中不属于自己 worktree 的那些路径。测试：两个 teammate，A 带 isolation，B 写 A 的 worktree 时出现审批。

### J4（judgement）任务板：只改 owner 不检查前置任务，pending 可以直接完成
- 位置：`packages/agent/src/agents/teams/board.ts:236-251`（只改 owner 的分支）、`board.ts:229-235`（状态变更只要求 owner 或 lead）。
- 规则：grilling:147（认领要求 `blockedBy` 全部 completed）、spec:26（前置任务）。规格没有写"完成之前必须先认领"。
- 现状：teammate 对一个前置未完成的 pending 任务调用 `task_update { owner: <自己> }`（不带 status），走"takeFree"分支，不检查 `blockedBy`；任务变成"pending 且有 owner"，别人认领时为 `owned`。随后它调用 `task_update { status: 'completed' }`：自己是 owner，直接完成。被阻塞的任务没有经过 in_progress 就完成了，"前置未完成不能认领"被绕开。另一处：成员解散后名字可以重用，新成员按名字继承旧成员名下的任务。
- 建议：只改 owner 时同样要求前置已解除（或 pending 任务不允许带 owner）；`completed` 要求当前为 in_progress。`teams.test.ts` 表驱动加两行。

### J5（judgement）headless：`--on-approval fail` 看不到已有成员的拒绝；根 Run 结束即退出
- 位置：`apps/server/src/headless/run.ts:132-139`（只在收到 `agent_start` 条目时订阅子 Session）、`run.ts:296-314`（根 Run 结束后输出结果并退出）。
- 规则：spec:129（"子代理的审批同样"）、`docs/subsystems/headless.md:76`。规格没有写后台子代理未结束时的行为。
- 现状：
  - 用 `--session` 继续一个已有 teammate 的会话时，`send_message` 唤醒的成员没有新的 `agent_start`，headless 不订阅它。它的审批照样以 `by: headless` 拒绝，但 `--on-approval fail` 不停止 Run，`approvalDenied` 不置位，进程以 0 退出。
  - 根 Run 一结束进程就退出。还在运行的后台子代理与 teammate 被中止，下次启动时恢复为 interrupted；结果仍是 completed、退出码 0。
- 建议：启动时订阅根 Session 已有的未解散成员；根 Run 结束时还有 running 的子 Session 的，等它们结束或在结果中注明并给非 0 退出码。至少写进 headless.md 的已知限制。

### J6（judgement）headless 不带 `--permission-mode` 时沿用库中的默认模式
- 位置：`apps/server/src/application/sessions.ts:592`（新建 Session 取默认模式）、`run.ts:259`（只在给出参数时设置）。
- 规则：ADR 0019:27（"需要免审批时由调用者显式给出更宽的模式或允许规则"）。
- 现状：用户在界面把默认模式设为 full-access 或 auto-review 后，对同一数据目录运行 headless 而不带 `--permission-mode`，新 Session 就是该模式：full-access 下没有任何调用需要审批，auto-review 下由 Reviewer 放行。`--session` 继续的会话同样沿用它原来的模式。调用者没有显式给出更宽的模式。
- 建议：headless 新建 Session 时缺省为 default；或在 headless.md 写明缺省取库中的默认模式。

### J7（judgement）运行中的成员被 Goal Round 的消息指挥后，用量仍不计入 Goal
- 位置：`subagents.ts:547-548`（目标 running 时作为追加指令送达，不改变该 Run 的归属）。
- 规则：spec:111（按 `run_start.subagent.triggerRunId` 归属，以 Run 为单位）、grilling:182（"派发与消息都记录触发它的根 runId"）。
- 现状：没有 Goal 时创建的 teammate，如果它的 Run 一直没有结束，之后 Goal Round 中发给它的消息只是追加指令，这个 Run 的 `triggerRunId` 仍是创建它的 Run，用量不计入 Goal；它再唤醒别的成员时沿用同一个触发 Run，也不计入。实现符合规格的字面。
- 建议：接受并写进 teams.md 的预算一节；或者追加指令到达时，把该 Run 之后的用量按新的触发 Run 归属（需要新的条目标记）。

### J8（judgement）广播中途失败时，前面的目标已经收到
- 位置：`teams.ts:211-215`。
- 现状：`send_message { to: '*' }` 逐个送达。某个目标抛出 `agent-not-reachable`（例如它在等待结果确认，`teams.md:37`）时，工具返回错误，但排在它前面的成员已经收到并可能已开始 Run，后面的没有收到。模型重发会让前面的成员收到两次。
- 建议：先判定全部目标的可达性再送达；或者跳过不可达的目标，在结果中列出。

---

## 二、已不成立

- teammate 的 `<team>` section 只在 Run 开始时读一次任务板与成员（票 09 的 Lead 记录中导致 `secrets-gate-teams` 间歇失败的时序）：当前 section 只含静态说明，成员与任务板经 State Update 送达（`packages/agent/src/agents/teams/section.ts`）。
- 插件安装记录保存绝对路径，整体移动 `COKO_HOME` 后路径与批准失效：当前新记录保存相对路径并用可移动的 digest（`plugins.ts:92-100`、`plugins.ts:234`）。

## 三、未能确认

- **HTTP MCP 的 401 只出现在 GET 流上时是否先进入退避重连。** `packages/agent/src/extensions/mcp/connection.ts:253-256` 用 `setTimeout(0)` 延后进入 auth-required；如果 pi-mcp 在 `onUnauthorized` 抛出后同步关闭传输，`#unexpectedClose`（`connection.ts:321-325`）会先把状态置为 failed 并安排 1 秒后重连，与 spec:136"不进入退避重连"不符。需要读 pi-mcp 的 `StreamableHttpTransport` 关闭顺序，或补一个 GET 回 401 的夹具（票 09 也记为未验证）。
- **子 Session 的结果确认能否在界面中回答。** 工具执行中被重启中断的 teammate 在回答确认之前一直是 `agent-not-reachable`（`subagents.ts:553-557`）。Team tab 的成员时间线是只读的；如果界面没有回答子 Session 确认的入口，这个成员只能解散。没有读 renderer 的确认面板。
- **模型能否经本机 HTTP 自行批准插件。** `POST /api/plugins/:name/approve` 没有额外的确认步骤，靠 Sidecar 的认证与 Host / Origin 围栏保护。full-access 下 bash 不在沙箱中；没有读 `http/app.ts` 与令牌的存放位置，不能判断模型的命令能否拿到凭据。
- **headless 的 `COKO_SECRET_*` 与 `COKO_CREDENTIAL_*` 是否从 Hook 进程的环境中剔除。** MCP stdio 与 LSP 经 `HOST_ENV_EXCLUSIONS` 过滤；Hook 运行器的环境没有读。

## 四、未覆盖

读过、没有发现问题的部分：
- 插件：清单路径与符号链接检查、复制上限与 `.git` 排除、`parseGitSource` 与 `gitClone` 的参数、卸载与更新的路径归属检查（`#owned`）、状态派生与每次现读的 digest（安装目录被改动后回到 needs-approval）、批准请求的 digest 与对话框内容出自同一次读取、`plugins.enabled` 在各读取方的判断、插件 MCP 引用 Secret 不加载、插件 Hook 的 allow 只在第 7 步生效、Skill 的 `allowed-tools` 与子代理定义的 `permission-mode` 不能放宽权限、命令模板不执行命令、`COKO_TEST_PLUGINS` 在打包产物中不生效。
- 无界面运行：三种请求（工具、提权、计划审阅）与执行前复核都经同一个 `ask`，无人值守时不进入等待表，没有可被回答的待审批请求；运行时只有一个创建点，子 Session 同样带 `unattended`；项目 Hook 的 allow 不参与；退出码表；`--provider-config` 的密钥字段检查。
- Agent Teams：名字、人数与并行上限的占位没有竞态；任务变更在 `KeyedMutex` 内读取、规划、提交；teammate 不能指派他人、不能完成别人的任务；团队消息按前置条目的 kind 判定为宿主输入，Goal Round 中不授予用户权限；重启后经 `#revive` 恢复定义的模式上限与工具表；isolation worktree 的询问规则在启动恢复时重新登记；`goalChildRuns` 的归属口径。
- MCP 认证：auth-required 不进入退避、Run 开始时不重试、配置或 Secret 改变后重连；诊断与日志只含固定文本与 Server 名。

没有读或没有验证的：
- 没有运行任何测试；全部结论来自读代码。H1、H2 的时序没有用测试复现。
- pi-mcp、pi-agent-core 的内部实现（401 何时触发 `onUnauthorized`、`stopAfterBatch` 的批次边界）。
- Hook 运行器、`packages/session` 的迁移 v9、`adapters/git.ts` 的进程登记。
- 界面：除批准对话框显示的字段外，renderer 的组件、文案与视觉都不在范围内。
- M6 的其余部分：代码智能（LSP）、观测与导出、evals、Memory 检索、安装包与自动更新。
- M6 之后引入的自动审查（ADR 0029）只看了它与无人值守的交点（Reviewer 放行是该 ADR 明确允许的）。
- 真实模型、真实的需要认证的 MCP 服务、非 darwin 平台。
