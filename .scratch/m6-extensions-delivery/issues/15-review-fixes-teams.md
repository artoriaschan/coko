# 15: M6 评审修复（Agent Teams：预算、解散、恢复与任务板）

**Blocked by:** 01–14（均已合入）

**Status:** ready-for-agent

输入：[Spec 评审](../review-spec.md)（H1、H2、J3、J4、J7、J8）与 [Standards 评审](../review-standards.md)（H2 的 teams 用例、J1、J6、B1、B2、B5、B7）。两份评审于 2026-12-03 对照 main `e781e397` 写成，都只读代码、没有运行测试：标为竞态或时序的项（Spec H1、H2，Standards J1）先用测试复现，复现不了的在本票 Comments 写明实际观察，不按推断修改。各票 Comments 中 Lead 已接受的偏离不要回退。

每项（纯文档除外）先写能捕获它的失败测试并确认先红，**每完成一项就提交**。涉及预算或授权的项附对手用例。测试的选择与结果的写法按 [测试约定](../../../docs/tech-stack/testing.md)。

**Write scope:** `apps/server/src/application/`（`goals.ts`、`goal-driver.ts`、`subagents.ts`、`subagent-recovery.ts`、`teams.ts`、`teams.test.ts`、`session-permissions.ts`、`context/teams.ts`）、`apps/server/src/runtime/layers.ts`（只限 B1）、`packages/agent/src/agents/teams/`、`packages/agent/src/goals/budget.ts`、`packages/agent/src/session-entries/`（`agent_end` 的新字段）、`tests/integration/` 中 teams 与 goal 相关文件、`docs/subsystems/{teams,goal,recovery}.md`。不改 `apps/server/src/headless/`、`packages/agent/src/policy/`、`packages/agent/src/extensions/`（票 16、17 的范围）。

必须修复（按优先级）：

1. **Goal 离开 running 后团队仍在花费（Spec H1）。** 属于 Goal 的 Run 在 Goal 为 budget-exhausted 或终态时，在下一次请求前停止；paused 时按暂停结束。Run 结束使 Goal 耗尽之后停止该 Goal 的子 Session。取消与耗尽都丢弃该根 Session 排队的团队消息；`triggerRunId` 所属 Goal 已耗尽或已终结时，送达返回错误结果，不开始 Run。下一轮开始前的预算检查改用含子 Session 的同一口径。用例：两名 teammate，一名用尽预算后另一名不再发出请求；耗尽后互发消息不开始 Run；取消时有排队消息，取消返回后没有 running 的成员。
2. **解散与消息送达没有互斥（Standards J1）。** 解散一开始，该成员即为 `agent-not-reachable`；解散与送达在按根 Session 的同一把互斥内串行。用例：用 deferred 停在 worktree 回收处，此时发消息。
3. **继续对话的 Run 被重启中断，根 Session 没有记录（Spec H2）。** 启动恢复按子 Session 的最后一个 Run 是否有对应的 `agent_end` 判定，缺少时补记 interrupted；旧条目没有新字段时按 `run_start` 与 `agent_end` 的数量比较。用例：teammate 的第二个 Run 中 SIGKILL；继续中的一次性子代理同样，之后 `send_message` 为 `agent-not-reachable`。
4. **lead 身份由缺省决定（Standards J6）。** `TeamService.port()` 自己判定：根 Session 才是 lead，teammate 用其名字，其余抛错。
5. **任务板可以绕过前置任务（Spec J4）。** 只改 owner 时同样要求前置已解除；completed 要求当前为 in_progress。`teams.test.ts` 表驱动加相应两行。
6. **广播中途失败时部分已送达（Spec J8）。** 先判定全部目标，再送达；不可达的目标跳过并在结果中列出。
7. **并发认领的测试（Standards H2 的 teams 用例）。** 用读取次数的断言建立交叠位置，去掉固定 sleep，头注释改为实际的交叠。

裁决的 judgement 项（按地图的常设指示采用评审的推荐，用户没有逐条确认；实施前用户可以改）：

- **同级成员读写别人的 isolation worktree（Spec J3）**：子 Session 取根 Session 的询问规则中不属于自己 worktree 的那些路径。用例：A 带 isolation，B 写 A 的 worktree 时出现审批。
- **任务 owner 的标识（Standards B7，Spec J4 后半）**：owner 记 `agentId`，显示时映射为名字；解散后同名的新成员不继承旧成员名下的任务。`runId` 没有时用 `undefined`，不用空串。
- **运行中的成员被 Goal Round 的消息指挥后的用量归属（Spec J7）**：接受当前行为，写进 teams.md 的预算一节。
- **坏味道**：B1（条目提交的内联副本）与 B5（预算的裸数组形态）改动小，做。B2（团队逻辑从 `SubagentService` 拆出）在做第 2 项时判断：拆出能让互斥落在一个模块内就做，否则在评审文件的"处理结果"写明不做的理由。

先核实、再决定是否修改：

- 工具执行中被重启中断的 teammate 在回答结果确认之前是 `agent-not-reachable`。确认界面有没有回答子 Session 确认的入口；没有的话该成员只能解散，把实际情况写进本票 Comments 与 teams.md 的已知限制，是否补入口由 Lead 裁决。

完成时：两份评审文件末尾追加"处理结果"（编号 → 处理 → 测试），同步 teams.md、goal.md、recovery.md 与 ADR 0018 的实施记录。完成前合并 main，运行 `typecheck`、`lint`、`format:check`、`check:docs`（逐项退出码 0）。

## Comments
