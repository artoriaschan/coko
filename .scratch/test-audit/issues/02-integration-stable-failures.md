# 02: 集成层 9 例稳定失败改绿

**Status:** ready-for-agent

**Category:** bug

**What:** 集成层有 9 例在两次全量中都失败。改完后它们在空闲机器上单独运行通过，每例写明原因。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。

**Blocked by:** 01（`sidecar-approvals` 的事件顺序按 01 的结论处理）

| 文件 | 例数 | 失败信息摘要 |
| --- | --- | --- |
| `sidecar-approvals` | 2 | 事件顺序，与 01 同源 |
| `sidecar-lsp` | 2 | 输出写的是临时目录的绝对路径，期望是相对路径 |
| `sidecar-attachments` | 1 | 分叉后的记录里仍带源会话的临时路径 |
| `sidecar-hooks-lifecycle` | 1 | UserPromptSubmit 之后的条目多出一项 |
| `sidecar-recovery` | 1 | 迁移后的版本是 13，期望是 11 |
| `sidecar-storage` | 1 | 损坏条目跳过之后多出一条 |
| `sidecar-teams-restart` | 1 | teammate 收到的消息前面多出 `state_update` |

逐例判断方式同 01：期望过时就改期望并写明依据；测出真实缺陷就修实现，修复超出本票范围的另行出票。lsp 与 attachments 涉及路径的写法，要对照对应的规格确认应该写相对路径还是绝对路径。

- [ ] 这 9 例在空闲机器上单独运行通过，连续 3 次
- [ ] 每例在 Comments 记下判断与依据

## Comments
