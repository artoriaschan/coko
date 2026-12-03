# 05: 推送前自动运行单元层测试

**Status:** ready-for-agent

**Closed:** true

**Category:** enhancement

**What:** 仓库没有 CI，红掉的测试没有任何东西能发现。改完后，`git push` 前自动运行单元层（node 环境的各项目，约 243 个文件，空闲时 2 分钟左右），有失败就阻止推送；测试约定里关于 CI 的说法与现状一致。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节与"流程"。

**Blocked by:** 01（单元层先要是绿的）

- 用现有的 husky 加一个 pre-push 钩子，范围是单元层的项目，不包括集成、Browser Mode、评测和 E2E。项目清单从 Vitest 配置里取，不要写死文件列表。
- [测试约定](../../../docs/tech-stack/testing.md) 里"全量覆盖率及平台矩阵交由 CI"一句，改成实际的门禁：推送前跑哪一层，其余层什么时候跑、由谁跑。改正式文档时按 [生命周期流程](../../../docs/DOCUMENT_LIFECYCLE.md) 同步引用。
- 需要临时跳过时，沿用 git 自带的 `--no-verify`，不另外加开关。

- [x] 单元层全绿时 `git push` 正常进行；故意写坏一个单元测试后推送被阻止，并显示失败用例
- [ ] 记录钩子在空闲机器上的耗时
- [x] 测试约定的表述已更新，`pnpm run check:docs` 通过

## Comments

### 实现（票 05）

- `.husky/pre-push` 只有一行 `pnpm run test:unit`；根 `package.json` 新增 `test:unit` = `vitest run --project=!integration --project=!evals --project=!desktop-e2e --project=!desktop-release --project=!desktop-renderer --project=!ui-browser`。
  - 依据：项目清单由根 `vitest.config.ts` 发现，脚本只排除非单元层的 6 个项目名，新增的单元项目自动纳入；没有文件列表。负号写成 `--project=!x` 不加引号，sh 与 Windows cmd 都按字面传给 Vitest。
  - 选中范围实测：`vitest list --filesOnly` 同一组参数得 243 个文件（agent 81、desktop 67、server 53、session 17、protocol 9、scripts 6、ui 5、logging 3、i18n 2），与审计的单元层 243 个文件一致。
  - 走根配置，票 06 在根配置加的 `maxWorkers` 自动生效。
  - 跳过沿用 `git push --no-verify`，未加开关。`core.hooksPath` 是相对路径 `.husky/_`，各 worktree 用各自检出的 `.husky/pre-push`；没有该文件的分支推送时 husky 直接放行。
- 文档：`docs/tech-stack/testing.md`「全量运行有明确理由」一条拆成「推送前的门禁只有单元层」「其余层由改动者按需运行」，删掉“交由 CI / 诊断 CI 失败”；锚点「测试执行与结果报告」未变，`AGENTS.md`、`ui.md`、`coko-verify` 的链接不受影响。`docs/TECH_STACK.md` 根脚本与 husky 钩子一句补上 `test:unit` 与 pre-push。`DEVELOPMENT_WORKFLOW.md`、`DOCUMENTATION_SYSTEM.md` 的“CI 尚未建立/尚未接入 CI”仍属实，未改。

### 验证（推到临时本地 bare 仓库 `scratchpad/05-bare.git`，未推远端；验证后删除）

- 红：把 `packages/i18n/src/domains.test.ts:17` 的期望改成 `toEqual([])` 后 `git push <bare> HEAD:refs/heads/red`，起步 load 20.6。钩子运行 243 个文件，报 `FAIL |i18n| src/domains.test.ts > 分域字典 > 每个领域的 zh 与 en 键集合相同` 及 diff，`husky - pre-push script failed (code 1)`，`error: failed to push some refs`，bare 仓库没有 `red` 分支。墙钟 50.3 秒。写坏的改动已撤销。
- 同一次红跑还挂了 `apps/desktop/src/main/dev-reload.test.ts` 第一例（超时 5 秒），见下节。
- 绿：修好 dev-reload 后 `git push <bare> HEAD:refs/heads/green`，起步 load 16.7：243 个文件 2726 例全部通过，Vitest Duration 37.8 秒，推送成功。
- 空闲耗时：**未测到**。整个工作期间有其他实现子代理并行，load 始终在 15–25（8 核），找不到空闲窗口；上面 37.8 秒与 50.3 秒都是负载下的数。审计在空闲起步时记的单元层文件耗时合计 121 秒（文件耗时之和，不是墙钟）。第二个验收项因此不勾，待空闲时复测：`uptime; time pnpm run test:unit`（即钩子执行的命令）。
- `pnpm run check:docs` 0 个问题；`pnpm run typecheck`、`pnpm run lint` 通过；`pnpm run format:check` 只报集成分支基线已有的 6 个文件（process-timeline.css 与 docs/ui/*.html），本票改动的文件格式正确。

### dev-reload 用例的竞态（协调者要求在本票修，单独提交）

- 现象：`watchSidecarReload` › 通知文件被原子替换时触发一次… 在 load 15–25 下单跑 5 次失败 4 次（`Test timed out in 5000ms`）；审计失败表里是“只在空闲起步那次失败”的一例，没有其他票认领。门禁要稳定必须先修它。
- 根因：`ready` 只表示初始内容已读完，macOS 的 `fs.watch`（FSEvents）稍后才开始投递事件；用例在 `ready` 后立即 rename 替换，事件丢失，回调永不触发。诊断时在 `ready` 后临时加 300 ms 静默，同负载 5/5 通过（未提交）。真实开发中构建远晚于监视启动，产品不受影响，属测试同步缺陷。
- 修法（只改测试，不改产品，不用固定 sleep 作就绪）：反复替换不同内容直到第一次回调到达，以此作为监视生效信号（50 ms 只是重试间隔）；静默 150 ms 取计数基线，再验证之后两次替换各触发一次（`baseline + 2`）。
- 验证：load 16.6–20.1 下单跑 5 次全部通过（各约 1.1 秒）；变异检查：把产品里的 `onReload()` 临时改成调用两次，用例失败 `expected 6 to be 4`，已撤销。

### 合入集成分支后复跑（负载下的随机超时）

- 合入 `claude/test-audit-implementation-59a30b`（b8b4a341，只带来 Browser Mode 与 E2E 文件改动，单元层文件未变）后 `pnpm run test:unit` 跑两次：load 17.5 起步时 `apps/server/src/adapters/pty.test.ts` › kill 向进程组发信号… 失败（60.6 秒）；load 24.4 起步时 `apps/server/src/adapters/seatbelt.test.ts:88` › workspace-write … 超时 5 秒（76.0 秒）。两例单跑均通过（pty 5/5），也不在审计失败表里，属负载下的超时，与本票钩子无关。
- 结论：钩子本身工作正常，但在当前多代理并行的负载下单元层并非每次都绿，pre-push 会偶发拦截。建议票 06 加 `maxWorkers` 后在同负载下复测这两例；详情与数据见共享笔记 `followup-05-unit-timeouts-under-load.md`。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。

未满足项：空闲机器上的钩子耗时。现有最好数据：`time pnpm run test:unit` 起步 load 10.9（5 分钟均值 151，刚经历 spindump）时 40 秒，243 个文件、2726 例全部通过。这台机器常驻负载约 6–20，没能测到空闲起步，需要人工在空闲时补测。
