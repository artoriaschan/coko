# 01: 单元层与 store 的 12 例稳定失败改绿

**Status:** ready-for-agent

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

- [ ] 这 11 个文件单独运行全部通过
- [ ] 每例在 Comments 记下判断与依据（过时或缺陷，对应的规格或提交）
- [ ] `model_request` 与 `assistant` 的顺序结论写在 Comments，供 02 引用

## Comments
