# 04: Browser Mode 文件与终端详情 9 例改绿

**Status:** ready-for-agent

**Category:** bug

**What:** `file-tool-details` 有 5 例、`terminal-details` 有 4 例在两次全量中都以 `STACK_TRACE_ERROR` 失败，每例不到 1 秒就结束。改完后这 9 例全部通过。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。

**Blocked by:** None (can start immediately)

`STACK_TRACE_ERROR` 只是占位信息，先单独运行拿到真实报错。9 例都是 "actual App" 的用例，失败得这么快，可能在挂载或注入阶段就出错了。逐例判断方式同 01。

- [ ] 两个文件单独运行全部通过
- [ ] Comments 记下真实报错与原因

## Comments
