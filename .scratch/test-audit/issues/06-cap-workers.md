# 06: 全量运行不再把机器压到过载

**Status:** ready-for-agent

**Closed:** true

**Category:** enhancement

**What:** 根配置和各项目配置都没有限制 worker 数，非 E2E 全量从 load 5.6 起步，结束时 load 约 40（8 核），比空闲起步那次多失败 20 例。改完后全量运行的 load 峰值明显下降，只在过载时才失败的用例消失或减少。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 4 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv) 中两列结果不一致的行。

**Blocked by:** None (can start immediately)

- 在根配置设 `maxWorkers`，初值取核数的一半，按实测调整。
- `pnpm run test` 时 E2E 和其余项目先后运行，不并行。
- 改前改后各做一次非 E2E 全量，都从空闲起步，记录墙钟、load 峰值和失败集合。

- [x] Comments 里有改前改后的墙钟、load 峰值与失败集合
- [x] 失败表里只在过载那次失败的 20 例，在改后的运行中消失或减少；仍失败的写明原因
- [x] `pnpm run test` 中 E2E 不和其余项目同时运行

## Comments

### 实现（票 06）

改动（只动测试配置与测试约定）：

- 根 `vitest.config.ts`：`maxWorkers: '50%'`（8 核 = 4）。node 环境的项目在 Vitest 5.0.3 里以根配置的 `maxWorkers` 为上限（`resolveMaxWorkers`）。
- `apps/desktop/vitest.browser.config.ts`、`packages/ui/vitest.browser.config.ts` 各加 `maxWorkers: '50%'`：Browser Mode 的同时页面数只读项目自己的 `maxWorkers`（`createBrowserPool` 的 `getThreadsCount`），不继承根配置，未设置时为 `min(12, 核数 - 1)` = 7。两个 Browser Mode 项目与 node worker 在同一组并行，改前最多 7 + 7 + 7 路同时跑。
- `desktop-e2e`、`desktop-release` 加 `sequence: { groupOrder: 1 }`。Vitest 文档的约定是"未设置 groupOrder 时所有项目并行"；5.0.3 的实现（`groupSpecs`）碰巧把 `maxWorkers === 1` 且 groupOrder 为 0 的项目放进最后的串行组，属未承诺的行为，这里写成显式。
- `docs/tech-stack/testing.md`「运行与编排」补一段并发上限与 E2E 顺序；两个 Browser Mode 配置里"与集成、E2E 并行"的注释改为"与集成测试并行"。
- 没有新增自动化测试：要断言的是全量运行时的负载与顺序，只能靠测量；对配置字面值写断言是同义反复。

测量命令（仓库根，两次都在 `lockf e2e.lock` 内，E2E 不同时运行）：`pnpm exec vitest run --project '!desktop-e2e' --project '!desktop-release' --reporter=json`，另每 5 秒读 `sysctl vm.loadavg`。基线是集成分支 7378d9e7（已合票 01/03/04/05/07/10/13），不是审计时的 main e781e397，所以失败集合与审计表对照时，审计表"两次都失败"的 54 例里多数已被那些票修掉。

| | 改前（7378d9e7） | 改后（7378d9e7 + 本票） |
| --- | --- | --- |
| 起步 | 18:54:50，load 7.97 / 11.81 / 15.70 | 19:26:04，load 20.71 / 17.69 / 19.61 |
| 起步时是否空闲 | 否：另有 2 个 vitest 进程（其他子代理的非 E2E 测试） | 否：其他子代理的测试在跑；我自己的一轮 `test:unit` 与本次开头重叠约 10 秒 |
| 墙钟 | 840 秒 | 532 秒 |
| load1 峰值 / p90 / 中位 | 85.7 / 62.6 / 46.1 | 52.5 / 43.2 / 24.5 |
| 结果（4325 例） | 46 失败、4271 通过、8 跳过 | 12 失败、4305 通过、8 跳过 |
| 各层文件耗时合计 | 集成 4211 秒、desktop-renderer 2911 秒、ui-browser 222 秒、单元 201 秒、评测 149 秒 | 集成 1475 秒、desktop-renderer 813 秒、ui-browser 46 秒、单元 128 秒、评测 58 秒 |

两次起步都不空闲，而且负载里有其他子代理的份额，峰值不全是本次运行造成的；改后起步 load 反而更高，峰值与中位仍下降约 40–50%，墙钟缩短 37%（各文件不再互相拖慢，文件耗时合计降到约三分之一）。

失败集合：

- 改前 46 例 = 审计"两次都失败"中的 13 例 + 审计"只在过载时失败"20 例中的 7 例（integrated-detail bash、mode-picker Shift+Tab、project-form CW-11/12/67/68、timeline-navigation、memory-section 搜索框、session-row 键盘焦点、app-frame 右栏）+ 审计表外 26 例：集成 7 例（6 例 `Timed out waiting for ready` 即 Sidecar 20 秒内没起来，1 例 90 秒超时）、Browser Mode 14 例（20 秒超时或 STACK_TRACE_ERROR，分布在 branches、integrated-detail、model-picker、new-chat、model-price、live-progress、raw-data、conversation-search、session-move、project-form CW-71）、`sidecar-process.test.ts` 4 例（5 秒超时）、`project-row` light 1 例。基线的峰值（85.7）比审计过载那次（49）更高，表外的超时与此一致。
- 改后 12 例 = 审计"两次都失败"中的 9 例（集成层陈旧期望：approvals ×2、attachments、hooks-lifecycle、lsp ×2、recovery、storage、teams-restart，属票 02）+ 下面 3 例。

审计"只在过载时失败"的 20 例：改后只剩 1 例仍失败，其余 19 例通过。

- `timeline-navigation.browser.test.tsx` › actual App can finish locating while another group animates…：单独运行 3 次 1 次失败（load 10），`Inspect record 4` 的 click 一直等 "visible, enabled and stable" 到 20 秒。用例每个 animation frame 都点击另一组的 header 并推送 live 文本，目标按钮可能每帧移动，Playwright 的 stable 判定不成立。与负载无关的用例同步缺陷，不在本票修。

改后仍失败、不在审计表里的 2 例（都不是本票引入，改前同样失败）：

- `project-row.browser.test.tsx` › light：项目置顶失败保留原位…：改前改后全量都失败（`getByRole('region', { name: 'Project details' })` 命中 2 个 hover card），单独跑整个文件 3/3 通过；原因未定位。
- `sidecar-process.test.ts` › inspectQuit…：起真实 Electron 子进程，默认 5 秒超时；改前 4 例超时，改后 1 例（5226 ms），单独跑 3/3 通过。

E2E 顺序：`lockf e2e.lock pnpm exec vitest run --project desktop-e2e --project protocol --project scripts --project desktop-renderer apps/desktop/e2e/background.e2e.test.ts packages/protocol/ scripts/ apps/desktop/src/renderer/features/sidebar/session-row.browser.test.tsx --reporter=json`：17 个文件 131 例通过；其余 16 个文件最晚在第 47.6 秒结束，`background.e2e.test.ts` 在第 47.9 秒开始。没有跑包含全部 E2E 的 `pnpm run test`。`pnpm run test:unit` 不选 E2E，不受影响（下面 4 轮都是 243 个文件）。

followup-05 的 pty、seatbelt 两例：改后 `pnpm run test:unit` 连跑 4 轮（起步 load 6.1、30.4、21.6、25.3，耗时 101、60、61、64 秒），两例都通过；前 3 轮全部通过，第 4 轮 `packages/ui/src/index.test.ts`（`await import('@coko/ui')`）超时 5 秒，这一轮末尾与改后全量的启动重叠。两次非 E2E 全量中 pty、seatbelt 也都通过。

其他检查：`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:docs` 通过；改动的 6 个文件 `oxfmt --check` 通过（整仓 `format:check` 在基线上就有不合格文件，见共享笔记 04）。

剩下几例的细节与修法方向写在共享笔记 `followup-06-remaining-full-run-failures.md`。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。

审查后的那次全量用 JSON reporter 实证了 E2E 在其余项目结束后才开始。`timeline-navigation`、`project-row`、`sidecar-process` 转入票 14。
