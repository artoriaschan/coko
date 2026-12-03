# 17: M6 评审修复（无界面运行）

**Blocked by:** 01–14（均已合入）

**Status:** ready-for-agent

输入：[Spec 评审](../review-spec.md)（J5、J6）与 [Standards 评审](../review-standards.md)（H1、J5、B3、B4、B6）。两份评审于 2026-12-03 对照 main `e781e397` 写成，都只读代码、没有运行测试。各票 Comments 中 Lead 已接受的偏离不要回退。

每项（纯文档除外）先写能捕获它的失败测试并确认先红，**每完成一项就提交**。涉及审批的项附对手用例。测试的选择与结果的写法按 [测试约定](../../../docs/tech-stack/testing.md)。

**Write scope:** `apps/server/src/headless/`、`apps/server/src/application/sessions.ts`（只限供无界面入口使用的新方法与新建 Session 的缺省模式）、`packages/agent/src/policy/{gate,broker}.ts`（只限 B3）、`packages/agent/src/goals/state.ts`（只限 B4 的注释）、`tests/integration/` 中 headless 相关文件、`docs/subsystems/headless.md`、ADR 0019。不改 `apps/server/src/application/{goals,subagents,teams,session-permissions,plugins}.ts` 与 `packages/agent/src/extensions/`（票 15、16 的范围）。

必须修复（按优先级）：

1. **审批日志的字段（Standards H1）。** 无界面运行的自动拒绝用 `approvalId` 记录 Approval Request 的 id，并带 `runId`。
2. **`--on-approval fail` 看不到已有成员的拒绝（Spec J5 前半）。** 启动时订阅根 Session 已有的未解散成员。用例：`--session` 继续一个已有 teammate 的会话，被消息唤醒的成员遇到审批，Run 停止且退出码不是 0。
3. **入口绕过 application 直接读存储（Standards J5）。** 入口经 `SessionService` 取"Session 将用的模型"与 Run 的最终文本和用量，不再读存储；错误统一经 `toAppError`，内部错误与存储错误记 error 日志；中止失败记 warn。
4. **退出路径手工排列关闭顺序（Standards B6）。** 主体放进 `try/finally`，每条退出路径都经有序关闭；退出码定义为具名常量，与 `exitCodeOf` 放在一起。

裁决的 judgement 项（按地图的常设指示采用评审的推荐，用户没有逐条确认；实施前用户可以改）：

- **不带 `--permission-mode` 时的模式（Spec J6）**：无界面运行新建 Session 时缺省为 default，不取库中的默认模式；`--session` 继续的会话沿用它原来的模式，并在 headless.md 写明。这一项改变当前行为，依据是 ADR 0019 的"需要免审批时由调用者显式给出"；增补 ADR 0019 的实施记录。
- **根 Run 结束时还有运行中的子 Session（Spec J5 后半）**：结果中列出被中止的成员，退出码不是 0；写进 headless.md。
- **坏味道**：B3（gate 中无人回答的拒绝合成标签后三处读回）改动限于一个文件，做。B4 只修正 `state.ts` 中贴错位置且内容过时的 JSDoc；跨五层统一字段名与重命名 `UNATTENDED_TRIGGERS` 会改到票 15 的文件，本票不做，在评审文件的"处理结果"写明。

完成时：两份评审文件末尾追加"处理结果"（编号 → 处理 → 测试），同步 headless.md 与 ADR 0019 的实施记录。完成前合并 main，运行 `typecheck`、`lint`、`format:check`、`check:docs`（逐项退出码 0）。

## Comments
