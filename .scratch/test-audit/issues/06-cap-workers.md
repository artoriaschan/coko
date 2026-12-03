# 06: 全量运行不再把机器压到过载

**Status:** ready-for-agent

**Category:** enhancement

**What:** 根配置和各项目配置都没有限制 worker 数，非 E2E 全量从 load 5.6 起步，结束时 load 约 40（8 核），比空闲起步那次多失败 20 例。改完后全量运行的 load 峰值明显下降，只在过载时才失败的用例消失或减少。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 4 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv) 中两列结果不一致的行。

**Blocked by:** None (can start immediately)

- 在根配置设 `maxWorkers`，初值取核数的一半，按实测调整。
- `pnpm run test` 时 E2E 和其余项目先后运行，不并行。
- 改前改后各做一次非 E2E 全量，都从空闲起步，记录墙钟、load 峰值和失败集合。

- [ ] Comments 里有改前改后的墙钟、load 峰值与失败集合
- [ ] 失败表里只在过载那次失败的 20 例，在改后的运行中消失或减少；仍失败的写明原因
- [ ] `pnpm run test` 中 E2E 不和其余项目同时运行

## Comments
