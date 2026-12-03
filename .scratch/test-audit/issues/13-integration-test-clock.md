# 13: 集成层的真实时间等待改用测试时钟

**Status:** ready-for-agent

**Closed:** true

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

- [x] 上述文件单独运行通过，记录改前改后的文件耗时
- [x] 每处的负向断言仍然成立：临时去掉被测的限制时，用例会失败

## Comments

### impl-13（分支 `test-audit/13-integration-test-clock`）

**产品侧唯一的改动：** MCP 的退避重连原来直接用 `setTimeout`，没有时钟接缝。按"沿用现有测试时钟入口"，`McpConnection` 增加可选的 `clock`（与 `ClockPort` 同形的 `now` / `setTimer`，缺省仍为 unref 的 `setTimeout`），`McpManager` 透传，`layers.ts` 把已有的 `clock` 传进去（时钟的创建上移到 MCP 之前）。产品与未开 `COKO_TEST_CLOCK` 的测试行为不变；开了测试时钟的 Sidecar 中 MCP 崩溃后要 `advanceClock` 才重连。连接超时（30 秒）仍是真实计时。`docs/subsystems/mcp.md`、`schedules.md#测试时钟` 与 `config.ts` 的注释同步。

**逐处判断：**

| 用例 | 原做法 | 改为 | 依据 |
| --- | --- | --- | --- |
| `sidecar-goal-restart` | `waitFor(…, 30_000)` 必须超时 | 重启的 Sidecar 开测试时钟，拨快 30 秒；用户提交的 Run 结束后发 revision 不符的 Goal `pause`（409，排在推进判定所在的锁之后），断言重启后唯一的新 Run 是 `{ trigger: 'submit' }`、Goal 仍 paused（revision 2） | 产品里没有"30 秒"阈值：重启只在启动恢复时提交 paused，推进只在 Run 结束的锁内判定。30 秒窗口只能抓到"带延时的自动推进"，改后用拨快时钟覆盖经 `ClockPort` 的延时，用锁后的同步点覆盖 Run 结束时的推进 |
| `sidecar-mcp-auth` | 10 秒内每 250 毫秒断言 | 开测试时钟；"again" Run 结束后拨快 10 秒（越过 1+2+4 秒退避），立即断言两个 Server 都是 auth-required、initialize 次数不变 | 拨快时到期的计时器同步触发，`#open` 同步置 `connecting`；读回时要么仍是 connecting，要么这次尝试已结束且 fixture 已记到 initialize，不需要再等 |
| `sidecar-mcp` | 1、2、4 秒真实退避 + 500 毫秒负向窗口 | 开测试时钟；每次退避先拨到到期前 1 毫秒断言未重连，再拨 1 毫秒等到这次启动；用尽后拨快 60 秒，断言仍为 failed、启动次数 5 | 原 500 毫秒窗口抓不到"第 4 次退避 8 秒"这类变更，拨快 60 秒能抓到 |
| `sidecar-goal`（:379、:443、:537） | bash `sleep 2` / 后台 `sleep 3; echo built` | 文件闸门 `until [ -f … ]`，测试做完交叠操作（resume、确认 waiting-external、`/goal pause`）后放行 | 这几处 sleep 不是被测对象，只是撑住 Run / Job 让交叠操作落在"进行中"；原写法在负载高时是竞态（sleep 先结束则交叠位置错了），闸门使交叠位置确定 |
| `sidecar-session-references`（:361、:435） | bash `sleep 2` / `sleep 3` | 同上的文件闸门，追加指令送达 / b 的断言做完后放行 | :435 的"提交不等待被引用的 Run"在闸门下更强：b 若等待 a 会一直卡住直到超时，而闸门只在断言之后才放行 |
| `sidecar-plan`（:310） | 固定等 1.5 秒后断言仍为 3 个 run_start | 第 3 个 Run 结束后发 Goal `pause`（没有 Goal 时 404，同样排在推进判定的锁之后），再断言 run_start 为 3、Session 空闲 | 同 goal-restart：宿主发起 Run 的唯一入口是 Run 结束时锁内的推进判定 |
| `sidecar-goal-budget`（:197） | bash `sleep 2`，上限 1500 毫秒 | **未改** | time 预算按持久条目的 `createdAt`（真实墙钟）计算，`sleep 2` 是被测量本身，不是等待"没有发生"；改成测试时钟要给会话存储接时钟，超出本票 |

**负向断言的变异检验**（临时改产品代码，跑对应用例，确认失败后还原）：

- `sidecar-mcp`：`MCP_RECONNECT_DELAYS_MS` 加第 4 次 8 秒 → 失败于用尽后拨快 60 秒的断言（`expected 'connecting' to be 'failed'`）。
- `sidecar-mcp-auth`：`#authFailed` 末尾加 `#scheduleRetry()`（auth-required 也退避重连）→ 连跑 3 次都失败于拨快后的断言（两次 `['strict','connecting']`、一次 initialize `[2,1]`）。
- `sidecar-goal-restart`：①Run 结束时 paused 的 Goal 也推进（`runEnded` 与 `GoalDriver.advance` 放行 paused）→ 失败于 `runStarts().slice(2)` 多了一个 goal Run；②启动恢复后经 `ClockPort` 定 5 秒后开始 Goal Round → 拨快 30 秒时触发，用户提交 409，用例失败；③启动恢复后 `setTimeout(0)` 开始 Goal Round → 失败于 Goal 快照断言。另记：用 `setTimeout(200)` 这种不经 `ClockPort` 的真实延时变异时，改后的用例约 100 毫秒走完、抓不到；产品里没有这类延时，后续若为 Goal 推进加延时应走 `ClockPort`。
- `sidecar-plan`：第 3 个 Run 结束时 GoalService 在没有 Goal 时开始一个 Run → 失败于 `toHaveLength(3)`（实际 4）。
- gate 类（sidecar-goal、session-references）不是负向断言，原有的 409 同步点与 `runEnds(a)` 为空的断言未改。

**耗时**（`pnpm exec vitest run --project integration --reporter=verbose <文件>`，同一文件改前/改后背靠背各跑一次；改前版本取自 `e7dfe97b` 的测试文件、放在临时文件名下与改后的产品代码一起跑。机器 8 核，期间有其他子代理并行，起步 load 见表，没有空闲起步，数字只作量级参考）：

| 文件 | 起步 load（1 分钟） | 改前文件 Duration | 改后文件 Duration | 被改用例 改前 → 改后 |
| --- | --- | --- | --- | --- |
| `sidecar-goal-restart` | 12.7 / 13.6 | 34.65 s | 4.88 s | 33 800 → 4 134 ms |
| `sidecar-mcp-auth` | 10.6 / 10.9 | 12.55 s | 2.79 s | 11 539 → 1 938 ms |
| `sidecar-mcp` | 10.4 / 10.3 | 15.32 s | 8.38 s | 10 228 → 2 091 ms（退避用例） |
| `sidecar-goal` | 8.7 / 10.0 | 25.44 s | 16.79 s | 2 975 + 4 251 + 3 145 → 816 + 772 + 1 080 ms |
| `sidecar-session-references` | 8.7 / 9.6 | 15.83 s | 10.37 s | 2 748 + 3 714 → 706 + 718 ms |
| `sidecar-plan` | 11.5 / 7.6 | 19.13 s | 24.35 s | 2 332 → 1 087 ms |
| `sidecar-goal-budget` | — | 17.28 s（单独一次） | 未改 | — |

被改的 9 个用例合计 74.7 s → 13.3 s，省约 61 s；六个文件 Duration 合计 122.9 s → 67.6 s。`sidecar-plan` 整个文件改后反而更慢，是同文件其余 20 个用例随负载波动（被改用例本身 2.3 s → 1.1 s），不是本改动造成的。起步 load 全程 7.6–13.6，没有空闲起步。

**验证**：上表 6 个文件改后单独运行全部通过（改前版本也通过）；`packages/agent/src/extensions/mcp/connection.test.ts` 10 例通过；`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:docs` 通过；`pnpm run format:check` 只报集成分支上已有的 6 个文件（css 与 docs/ui 的 html），本票改动的文件已格式化。

合并集成分支（053007f1）后，6 个文件一起重跑 51 例通过，connection 单测 10 例通过，typecheck 与 lint 通过。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。

审查后，文件闸门命令提取为 `tests/integration/sidecar-harness.ts` 的 `fileGateCommand`；`systemTimer` 改名为 `systemClock`。
