# 11: E2E 项目内并行，去掉固定等待

**Status:** ready-for-agent

**Category:** enhancement

**What:** `desktop-e2e` 现在完全串行，每个用例各自启动一次应用。改完后项目内 2–4 路并行，审计推断全量约 4 分钟。`goal` 的 faux 脚本不再固定等满 11 秒。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 2 节与"提速"第 2、5 条。

**Blocked by:** 07、08（全量先要是绿的），10（共享资源先要隔离）

- 关掉配置里的完全串行，并行数取同一台机器连续三次全量都通过的最大值。配置里"限制同时运行的文件数"的注释改成与实际一致。
- 读 `out/` 打包产物的三个文件（`package-smoke`、`update`、`third-party-notices`）互相不重叠运行。
- `goal.e2e` 的 faux 脚本里 `sleep 5` 与 `sleep 6` 改为使用测试时钟，或者等待可观察的状态。
- 如果 09 已经完成，并行时的前台检查也必须通过。

- [ ] 选定的并行数下连续三次全量 0 失败
- [ ] 记录改前改后同机、空闲起步的全量墙钟；超过 6 分钟的话，在 Comments 写明时间花在哪里
- [ ] `goal.e2e` 的单例耗时不再包含 11 秒固定等待

## Comments
