# 14: 全量运行中剩余的 6 例偶发失败

**Status:** ready-for-agent

**Category:** bug

**What:** 01–13 完成后，`pnpm run test` 全量（集成分支 `440d68f3`，起步 load 13.3）仍有偶发失败：只在全量或负载下失败，单独运行大多通过。逐例定位并修复后，全量连续 3 次通过。

**依据:** 票 06 的 Comments，以及 [实测记录](../evidence/2026-12-03-test-runs.md)。

**Blocked by:** None (can start immediately)

| 用例 | 现象 | 已知线索 |
| --- | --- | --- |
| `timeline-navigation.browser` › finish locating while another group animates | `Inspect record 4` 的 `click()` 一直等不到 stable，20 秒超时；单独运行 3 次失败 1 次（load 10） | 用例每帧点另一组 header 并推送 live 文本，目标按钮位置每帧都在变；属用例同步缺陷，与负载无关 |
| `project-row.browser` › light：项目置顶失败保留原位 | `Project details` region 严格模式命中 2 个；单独运行 3/3 通过 | 疑似上一例的 hover card 在全量时序下没有关掉 |
| `sidecar-process.test` › inspectQuit | 默认 5 秒超时（实测 5.2 秒）；单独运行 3 次失败 1 次 | 会启动真实 Electron 子进程；放宽预算需按测试约定给出依据 |
| `reading-position.browser` | `reading 'pause'` TypeError；单独运行 3/3 通过 | 未定位 |
| `session-move.browser` | `5.14 ≥ 8`；单独运行 3/3 通过 | 未定位 |
| `packages/ui/src/index.test.ts` › 经包名的 exports 解析到源码入口 | `test:unit` 4 次超时 1 次（load 25） | 冷启动时 `import('@coko/ui')` 要转换整个包，耗时接近 5 秒 |

逐例判断方式同 01：用例同步有缺陷就修用例；测出产品缺陷就修实现，不放宽断言。

- [ ] 每例在 Comments 记下根因与修法
- [ ] `pnpm run test` 全量连续 3 次 0 失败

## Comments
