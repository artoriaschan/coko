# 13: 集成层的真实时间等待改用测试时钟

**Status:** ready-for-agent

**Category:** enhancement

**What:** 集成层有一批用例靠等满真实时间来证明"某件事没有发生"，或者跑真实的退避。改完后它们改用测试时钟或可观察的状态，文件耗时合计约省 60 秒，断言的语义不变。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 6 节；做法参照标题类用例已经在用的 `COKO_TEST_CLOCK`。

**Blocked by:** None (can start immediately)

| 用例 | 现在的做法 | 每次固定耗时 |
| --- | --- | --- |
| `sidecar-goal-restart` | 必须等 30 秒超时，证明没有新 Run | 30 秒 |
| `sidecar-mcp-auth` | 每 250 毫秒断言一次，持续 10 秒 | 约 10 秒 |
| `sidecar-mcp` | 1、2、4 秒真实退避，加 500 毫秒负向窗口 | 约 7.5 秒 |
| `sidecar-goal`、`sidecar-session-references`、`sidecar-goal-budget` 等 | faux 脚本 `sleep 2` 或 `sleep 3` | 每处 2–3 秒 |
| `sidecar-plan` | 固定等待 1.5 秒后断言 | 1.5 秒 |

- 需要 Sidecar 支持注入时钟的地方，沿用现有的测试时钟入口，不另建机制。
- 负向断言（"没有发生"）改为推进时钟越过阈值后断言，不缩短真实等待。

- [ ] 上述文件单独运行通过，记录改前改后的文件耗时
- [ ] 每处的负向断言仍然成立：临时去掉被测的限制时，用例会失败

## Comments
