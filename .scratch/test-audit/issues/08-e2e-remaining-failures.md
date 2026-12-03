# 08: E2E 其余失败逐例修绿

**Status:** ready-for-agent

**Category:** bug

**What:** 07 之后剩下的 E2E 失败（审计时约 17 例，其中 7 例等满 30 秒）逐例修绿。改完后 `desktop-e2e` 全量 0 失败，这项本身约省 8 分钟。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1、2 节，以及 [E2E 用例表](../evidence/2026-12-03-e2e-tests.tsv)。

**Blocked by:** 07（有的超时可能出在页脚定位上，07 修完后再统计剩下哪些）

- 等满 30 秒的有 conversation-search、destination、plan、references-drafts、ripgrep-logging、subagent-notifications、trace。先查清等的元素或请求为什么没出现。
- 其余的有 approvals 第 1、2 例（几何与正文截断）、conversation-workbench-closeout 3 例、desktop-shell 3 例、fetch-models、settings（系统加密不可用那例出现 `path` 参数类型错误）、skills，失败信息见用例表。
- 逐例判断方式同 01。不为了让用例通过去改产品行为。

- [ ] `desktop-e2e` 全量 0 失败；仍然跳过的用例在 Comments 写明原因
- [ ] 每例在 Comments 记下判断与依据
- [ ] 记录同一台机器、空闲起步时的全量墙钟（审计时是 1101 秒）

## Comments
