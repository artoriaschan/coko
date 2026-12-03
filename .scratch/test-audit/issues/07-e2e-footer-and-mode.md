# 07: E2E 页脚串入正文与权限模式两类失败修绿

**Status:** ready-for-agent

**Category:** bug

**What:** E2E 有两类成批的失败。一类是助手消息正文后面多出页脚文字：期望 `'first reply'`，实际 `'first replyUsage unavailable16:50'`。另一类是权限模式期望 `'full-access'`、实际 `'default'`。改完后这两类用例全部通过。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节，以及 [E2E 用例表](../evidence/2026-12-03-e2e-tests.tsv)。约定见 [测试约定](../../../docs/tech-stack/testing.md) 与 AGENTS.md 的"UI debugging"（静默启动）。

**Blocked by:** None (can start immediately)

- **页脚**：approvals、compaction、open-session、projects-migration、provider-delete、recovery 等文件，审计归为 8 例，其中有的是按被截断的失败信息归类的，逐例确认。在 harness 里统一处理读取消息正文的定位，把页脚排除在外，不要把页脚文字写进期望。
- **权限模式**：`run-control` 3 例、`dock` 2 例。先查清是用例设置模式的方式过时了，还是默认模式没有生效；如果是后者，就是产品缺陷，按 01 的方式记录。

- [ ] 上述文件单独运行，这两类失败全部消失
- [ ] Comments 写明权限模式失败的原因，以及最终归为页脚类的用例清单

## Comments
