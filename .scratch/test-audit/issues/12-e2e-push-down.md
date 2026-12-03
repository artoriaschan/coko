# 12: 与低层重复的 E2E 文件下沉或合并

**Status:** ready-for-agent

**Category:** enhancement

**What:** E2E 有 14 个文件的断言在低层已有覆盖，E2E 只多验证了一层界面接线。改完后这些文件只保留低层证明不了的部分，其余删掉或移到所属层，E2E 的用例数和耗时随之下降，覆盖不减。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 5 节。审计只核对过 `session-rename` 与 `markdown-table-resize` 两组，其余结论没有逐条核对。

**Blocked by:** 08（E2E 先全绿，删改才不会掩盖失败）

- 与集成层重复（集成层已用 Sidecar 重启证明了持久化）：`session-rename`、`session-pinning`、`session-archive`、`session-delete`、`project-delete`、`titles`、`storage-paths`、`model-picker`、`thinking-levels`。
- 只验证 renderer 行为（Browser Mode 已有同名用例或验证同一行为的用例）：`markdown-table-resize`、`markdown-startup`、`workbench`、`conversation-search`、`context`。
- 每个文件先逐条比对，确认低层确实覆盖了对应断言；没有覆盖的，先在低层补上，再删 E2E 里的那部分。E2E 至少保留一条走通界面接线的路径。
- 审计第 5 节"部分可下沉"的文件和"不可替代"的文件不在本票。

- [ ] 每个文件在 Comments 记下：保留了什么、删了什么、对应的低层用例
- [ ] 改后 E2E 全量与相关低层项目全部通过
- [ ] 记录改前改后 E2E 的用例数与墙钟

## Comments
