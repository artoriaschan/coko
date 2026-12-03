# 01: 单元层与 store 的 12 例稳定失败改绿

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 单独运行这 11 个文件只需 3 秒，其中 12 例稳定失败。改完后这 11 个文件全部通过，每例失败都写明原因：期望过时，还是真实缺陷。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。审计对象是 main `e781e397`。

**Blocked by:** None (can start immediately)

失败分为五组：
- 协议条目规格表没有登记 `plan_phase`、`state_update`、`tool_load`（`entries.test.ts`）。
- `model_request` 与 `assistant` 的条目顺序和期望相反（`host-stop` 2 例、`approvals`、`gate-hooks`、集成层的 `sdk-library`）。先查清哪一边符合协议规格与 ADR，再统一处理；02 票的 `sidecar-approvals` 沿用本票的结论。
- 能力配置默认值（`instructions/shared/shared.test.ts`）。
- chat store 多出 `run-usage` 项（`context-entries`、`m4-entries`、`rewind`、`run-control`）。
- 源码里有 5 处任务材料引用（`source-references.test.ts`）。按 [文档体系](../../../docs/DOCUMENTATION_SYSTEM.md) 的引用方向处理：把长期结论提炼到正式文档，或者删掉引用，不放宽检查。

每一例的处理方式：
- 实现已按后续规格变化、期望过时：更新期望，并写明对应的规格或提交。
- 测出了真实缺陷：修实现，不改断言。修复超出本票范围的，记下复现步骤，另行出票。

- [x] 这 11 个文件单独运行全部通过
- [x] 每例在 Comments 记下判断与依据（过时或缺陷，对应的规格或提交）
- [x] `model_request` 与 `assistant` 的顺序结论写在 Comments，供 02 引用

## Comments

### 2026-12-03 实施记录（分支 `test-audit/01-unit-stale-expectations`）

结论：12 例全部是期望过时，没有测出真实缺陷，产品代码未改。

**`model_request` 与 `assistant` 的顺序（供 02 引用）。** 实现正确：普通对话请求（`purpose: turn`）的 `model_request` 先于对应的 assistant 消息提交。提交 `59126785 fix(usage): preserve incomplete run reports` 把 `runtime.ts` 中 `message_end` 分支的 `recordRequest(run, 'turn')` 有意移到提交 assistant 之前，[追踪](../../../docs/subsystems/tracing.md#逐请求记录) 正文写明"普通对话的最终请求事实先于其助手消息副本持久化"，避免 assistant 已提交而计量未提交时崩溃漏计。该提交同步改了 `runtime.test.ts`、`compaction.test.ts`、`sidecar-request-usage.test.ts`，漏改了下列 5 例。没有 ADR 规定这一顺序。一轮的条目顺序为 `model_request` → `assistant` →（审批、`tool_exec`）→ `toolResult` → 下一轮 `model_request` → `assistant`；提交 `model_request` 失败时 Run 停止、不提交 assistant。

| 文件 | 例 | 判断 | 依据 | 处理 |
| --- | --- | --- | --- | --- |
| `packages/protocol/src/entries.test.ts` | 声明全部条目 kind | 过时 | 之后的功能新增条目：`tool_load`（`dddf4dd2`，ADR 0003 的工具加载事实）、`state_update`（`c652b578`，ADR 0024）、`plan_phase`（`75ca6e69`，ADR 0028） | 列表补这 3 个 kind；用例标题去掉"M2–M6 规格表"的限定 |
| `packages/agent/src/engine/host-stop.test.ts` | stopAfterBatch；beforeRequest 返回 stop（2 例） | 过时 | 上述顺序结论 | `model_request` 移到 `assistant` 之前 |
| `packages/agent/src/policy/approvals.test.ts` | bash 写文件的审批闭环 | 过时 | 同上 | 两轮都改为 `model_request` 在前 |
| `packages/agent/src/policy/gate-hooks.test.ts` | Hook deny 在 full-access 下拒绝 | 过时 | 同上 | 同上 |
| `tests/integration/sdk-library.test.ts` | 提交条目序列 | 过时 | 同上 | 同上 |
| `packages/agent/src/instructions/shared/shared.test.ts` | 能力配置默认值 | 过时 | `aaa2782b feat(mcp): enable tool search by default`；[MCP](../../../docs/subsystems/mcp.md) 写明 `mcp.toolSearch` 默认 true | 期望加 `toolSearch: true` |
| `apps/desktop/src/renderer/stores/chat-store-context-entries.test.ts` | command 与 compaction 条目 | 过时 | `11da7851 feat(chat): add terminal message footers` 让每个带 runId 的 `run_end` 都产生 `run-usage`（底栏位置，没有计量时显示"未取得用量"），见 [工作台](../../../docs/subsystems/workbench.md) 消息底栏；同提交已改 `timeline.test.ts`、`chat-store.test.ts`，漏了这几个文件 | 期望末尾加 `run-usage` |
| `apps/desktop/src/renderer/stores/chat-store-m4-entries.test.ts` | Run 结束后的 run-usage 项 | 过时 | 同上；原标题"没有 usage 时没有"正是被推翻的旧行为 | 两个 Run 各有 `run-usage`，补断言第二个属于 r2；标题改为"没有 usage 时同样有" |
| `apps/desktop/src/renderer/stores/chat-store-run-control.test.ts` | pause 后时间线 | 过时 | 同上 | 断言末两项为 `paused`、`run-usage` |
| `apps/desktop/src/renderer/stores/chat-store-rewind.test.ts` | 分叉 | 过时（审计归在 run-usage 组，实际原因不同） | `049bd03f feat(chat): branch from assistant replies`（ADR 0023）给 `api.fork` 加了第 4 个参数 `boundary`；用户消息分叉不带边界，store 显式传 `undefined` | 期望加第 4 个参数 `undefined` |
| `scripts/source-references.test.ts` | 源码中没有任务材料引用 | 过时（引用是冗余标签） | 5 处"票 NN"都紧跟已有的 ADR 0029（及 0019、0014）引用，结论已在正式 ADR 与 [权限](../../../docs/subsystems/permissions.md) 正文中，无需另行提炼 | 删掉票号，保留 ADR 引用；`sidecar-auto-review.test.ts:628` 的 describe 标题去掉"（票 05）"。检查未放宽 |

验证（load 起步 12.3，与其他子代理并行，非空闲）：
- 修改前：11 个文件 12 例失败、56 通过（与审计一致）。
- 修改后：`pnpm exec vitest run <上述 11 个文件>` 11 个文件、68 例全部通过，5.5 秒（起步 load 27.2）。
- 只改了注释或 describe 标题的 `mode-picker.browser.test.tsx`、`headless-auto-review.test.ts`、`sidecar-auto-review.test.ts`、`sidecar-subagents-auto-review.test.ts` 没有重跑。
- `pnpm run typecheck`、`pnpm run lint` 通过；改动的 14 个文件 `oxfmt --check` 通过。`pnpm run format:check` 全仓失败于 6 个本票未触及的文件（`process-timeline.css` 与 `docs/ui/*.html` 5 个），集成分支基线即如此，见共享笔记 `04-tool-step-outer-disclosure.md`。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。
