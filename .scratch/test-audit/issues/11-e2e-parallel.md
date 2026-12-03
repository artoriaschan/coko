# 11: E2E 项目内并行，去掉固定等待

**Status:** ready-for-agent

**Closed:** true

**Category:** enhancement

**What:** `desktop-e2e` 现在完全串行，每个用例各自启动一次应用。改完后项目内 2–4 路并行，审计推断全量约 4 分钟。`goal` 的 faux 脚本不再固定等满 11 秒。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 2 节与"提速"第 2、5 条。

**Blocked by:** 07、08（全量先要是绿的），10（共享资源先要隔离）

- 关掉配置里的完全串行，并行数取同一台机器连续三次全量都通过的最大值。配置里"限制同时运行的文件数"的注释改成与实际一致。
- 读 `out/` 打包产物的三个文件（`package-smoke`、`update`、`third-party-notices`）互相不重叠运行。
- `goal.e2e` 的 faux 脚本里 `sleep 5` 与 `sleep 6` 改为使用测试时钟，或者等待可观察的状态。
- 如果 09 已经完成，并行时的前台检查也必须通过。

- [x] 选定的并行数下连续三次全量 0 失败
- [ ] 记录改前改后同机、空闲起步的全量墙钟；超过 6 分钟的话，在 Comments 写明时间花在哪里
- [x] `goal.e2e` 的单例耗时不再包含 11 秒固定等待

## Comments

### impl-11（分支 `test-audit/11-e2e-parallel`）

**改动**

- `apps/desktop/vitest.e2e.config.ts`：去掉 `fileParallelism: false`，改为 `maxWorkers: 3`；注释改为实际含义（同时运行的文件数、各自隔离的资源、产物文件的互斥、取值依据）。另加 `expect: { poll: { timeout: 10_000 } }`，理由见下"并行暴露的失败"。
- `apps/desktop/vitest.release.config.ts`：`groupOrder` 1 → 2。Vitest 要求同一 groupOrder 的项目 maxWorkers 相同，`COKO_RELEASE_E2E=1` 时与 `desktop-e2e` 同组会直接报错。
- 产物文件互斥：harness 新增 `holdPackagedApp`（`mkdir` 目录锁，路径由 globalSetup 以 `inject('e2ePackagedLock')` 提供，在本次运行的临时目录里，teardown 一并删除），`package-smoke`、`update`、`third-party-notices` 在文件顶部 `beforeAll(holdPackagedApp, PACKAGED_LOCK_TIMEOUT)`。没有拆成单独的 Vitest 项目：那样要在 `test:unit` 的排除名单与按项目名运行 E2E 的地方多一个名字，globalSetup 还会跑两次。验证：三个文件一起以并行配置运行，临时在锁的获取与释放处打点，三段区间首尾相接、不重叠（third-party-notices 0.003 秒 → update 4.5 秒 → package-smoke 9.9 秒），打点已撤掉。
- `goal.e2e`：`sleep 5` / `sleep 6` 改成文件闸门 `until [ -f r1-release ]; do sleep 0.05; done`（同票 13 的做法）。Round 1 在队列卡出现、dock 顺序断言之后，等 `POST …/steer` 返回再写 `r1-release`；Round 2 点暂停后等 `POST …/goal` 返回（Sidecar 此时已提交 paused 并标记 Run 本批完成后停下，`apps/server/src/application/goals.ts` 中 commit 之后 await `runs.pause`）再写 `r2-release`。队列卡与暂停都是乐观 UI，只等界面会让命令在请求送达前结束、改变流程。单例耗时 18.9 秒 → 8.2 秒（单文件，起步 load 22 / 15）；三次并行全量中为 8.6 / 8.9 / 9.1 秒。
- `docs/tech-stack/testing.md`：更新 E2E 的并行数、产物互斥与 `desktop-release` 的排序。

**并行暴露的失败（逐例判断）**

全部是用例同步问题，没有改产品行为：

1. `subagents` 第 3 段：父 Run 还在运行时展开过程并点后台子代理卡；Run 正常结束时整轮过程默认收起（`docs/subsystems/workbench.md` 的过程折叠规则），卡片随之不可见，点击等满 30 秒。改为先等 `[data-action="send"]`（Run 结束）再展开，原来放在点击之后的同一等待移到前面。
2. `right-panel-menu`：首个 Run 的回复用了默认等待的 `expect.poll`。
3. 其余各次的失败也都是默认等待的 `expect.poll` 超时：`branches`（Radix 菜单关闭后焦点异步回到触发处）、`terminal-details`（写入 emit 后等输出）、`conversation-workbench-closeout` CW-66/88（每轮发送后等 send 按钮）。Vitest 的 `expect.poll` 默认只等 **1 秒**（`timeout = 1e3`），合入票 12 前的 E2E 里有 378 处没有给 timeout，串行时侥幸够用。根因在默认值，所以在项目配置里统一放宽到 10 秒，不逐处补；等的都是会到达的可观察状态，到达即返回，没有放宽任何断言。`.not.toBe(x)` 的 7 处语义也是"等到变化"，同样适用。
4. 未修、记录在案：
   - `reading-position`（4 路、78 个文件的一次运行）：`expected 109.5 to be less than or equal to 1`。滚轮手势后读阅读位置，Run 完成时位置偏了 109.5 px。只出现过一次，之后 6 次全量都通过。推断（未复现）：`mouse.wheel` 后 Chromium 的滚动动画还没结束，用例只等到"离底部 > 100 px"就读位置。若再出现，改为等 `scrollTop` 连续两帧不变再读。
   - `teams`（4 路、65 个文件，运行期间 load 29–31）：成员认领任务后等审批卡 30 秒超时。只出现过一次，是降到 3 路的直接原因。不能排除只在过载时出现之外的原因，未定位。

**并行数取值**

| 文件集 | 并行数 | 改动状态 | 结果 | 墙钟 | 起步 / 结束 load（1 分钟） |
| --- | --- | --- | --- | --- | --- |
| 78 个（票 12 合入前） | 4 | 初版 | 2 失败（subagents、right-panel-menu） | 283 秒 | 5.8 / 28.2 |
| 78 个 | 4 | 修 1、2 | 3 失败（branches、reading-position、terminal-details） | 259 秒 | 12.1 / 22.0 |
| 78 个 | 3 | 同上 | 1 失败（closeout CW-66/88） | 321 秒 | 9.6 / 21.9 |
| 65 个（合入票 12 后） | 4 | 加 poll 默认值 | 通过 | 274 秒 | 14.6 / 31.0 |
| 65 个 | 4 | 同上 | 1 失败（teams） | 264 秒 | 28.7 / 28.7 |
| 65 个 | 3 | 同上 | **通过** | 247 秒 | 22.7 / 11.8 |
| 65 个 | 3 | 同上 | **通过** | 227 秒 | 11.0 / 15.3 |
| 65 个 | 3 | 同上 | **通过** | 232 秒 | 14.3 / 15.7 |

- 选定 3：最后三次连续全量（合入票 12 之后的 65 个文件、137 通过 1 跳过）0 失败，代码为提交 `d33eb2c1`（之后只改了本票文档与笔记）。4 路在 65 个文件上两次中一次失败，不满足连续三次。连续三次的验收**只在 65 个文件的文件集上完成**；78 个文件的文件集上没有任何一次在最终配置下跑过。
- 每次全量的前台与 Dock 检查都是前台 0、Dock 0（436–583 次采样）。
- 墙钟取自锁内 `date +%s` 差，含 globalSetup 打包。

**改前改后墙钟**

- 改前：引用票 08 的串行全量 627 秒（78 个文件，起步 load 10.7，非空闲）。
- 改后：3 路 227–247 秒（65 个文件，起步 load 11.0–22.7，非空闲）。两边文件集不同（票 12 删了 14 个、加了 1 个），不能直接相减；同为 78 个文件、4 路的三次是 259–321 秒，但都有失败。
- **未能空闲起步**：期间其他实现子代理一直在跑测试，load 在 6–31 之间。空闲起步的改前改后数字需协调者在机器空闲时另测，所以第二个验收项没有勾。改后低于 6 分钟。

**留给后续**

- 共享笔记 `11-e2e-parallel.md`：并行配置、产物锁的用法、并行下的两类同步问题。
- `reading-position` 与 `teams` 各一次的失败见上；若在空闲机器上复测仍出现，再单独开票。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。

未满足项：同机空闲起步的改前改后墙钟。改前是票 08 串行跑 78 个文件，627 秒；改后是 3 路并行跑 65 个文件，227–247 秒（起步 load 11–22.7）。两次文件集不同，数字不能直接比，需要人工在空闲时补测。另外，审查要求在 `docs/tech-stack/testing.md` 补记 `expect.poll` 默认 10 秒的依据，已补上。
