---
kind: reference
description: "2026-12-03 对各层测试的数量、耗时、分层重复，以及 Electron E2E 耗时与前台占用原因的只读审计结论与建议。"
lifecycle: active
---

# 测试分层与 Electron E2E 审计

核查日期：2026-12-03。对象：`main` 的 `e781e397`，工作区源码无改动。状态：只读审计，建议均未实施、未经用户批准。实测命令与原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md)；约定依据是 [测试约定](../../../docs/tech-stack/testing.md)。

每条结论标注「已核实」（读过代码或实测）或「推断」。第 5、6 节来自子代理的只读比对，其中标「未逐条核对」的条目只读了头注释和用例名。

## 一句话结论

当前 `main` 的测试是红的（非 E2E 稳定失败 54 例，E2E 失败 30 例），仓库没有 CI 或 pre-push 能发现。E2E 全量 1101 秒，其中 552 秒花在失败用例等满超时上，其次才是串行和逐例启动应用。E2E 套件已经默认走后台模式，Dock 从未出现；「不能静默」来自一次偶发的系统激活和几类副作用。

## 现状盘点

用例数来自 `vitest list --no-staticParse`，E2E 以实际运行为准。耗时是「起步时机器空闲」那次运行里各文件耗时的合计，不是墙钟时间。

| 层 | 项目 | 文件 | 用例 | 文件耗时合计 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 单元（node） | agent、desktop、server、session、protocol、ui、scripts、i18n、logging | 243 | 2726 | 121 秒 | 12 例失败 |
| Sidecar 集成 | integration | 157 | 693 | 2355 秒（中位 1.8 秒，p90 7.8 秒） | 11 例失败 |
| Browser Mode | desktop-renderer 93、ui-browser 18 | 111 | 861 | 1555 秒 | 34 例失败 |
| 评测 | evals | 3 | 45 | 73 秒 | 7 例跳过（无真实模型凭据） |
| Electron E2E | desktop-e2e | 78 | 146 | 1066 秒，串行 | 30 例失败，1 例跳过 |
| 发布构建 E2E | desktop-release | 1 | 2（静态计数） | 未运行 | — |

- 墙钟时间：非 E2E 全量 443 秒（起步空闲）与 699 秒（起步已过载）；E2E 全量单独运行 1101 秒。
- 没测的：`pnpm run test` 整体（E2E 与其余项目并行）和发布构建 E2E。
- 按用例数的占比：单元 61%，Browser Mode 19%，集成 15%，E2E 3%，评测 1%。按文件耗时的占比：集成 46%，Browser Mode 30%，E2E 21%，单元 2%。
- 规模变化：M6 收尾时的记录是 381 个文件、2961 例，现在是 593 个文件、约 4473 例。

`apps/desktop` 的 `desktop` 项目收的是 `src/**/*.test.ts`，其中 48 个文件在 `src/renderer` 下（store、格式化等纯逻辑），它们在 node 环境运行，计入单元层。

## 1. main 是红的，没有任何自动检查（已核实）

- **非 E2E**：两次全量都失败的有 54 例；只在已过载那次失败的有 20 例；只在空闲起步那次失败的有 3 例。清单见 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。
- **期望陈旧的 12 例**：11 个文件单独复跑仍失败，只用 2.7 秒。
  - `packages/protocol/src/entries.test.ts`：规格表没登记 `plan_phase`、`state_update`、`tool_load`。
  - `packages/agent/src/engine/host-stop.test.ts`（2 例）、`policy/approvals.test.ts`、`policy/gate-hooks.test.ts`、`tests/integration/sdk-library.test.ts`：`model_request` 与 `assistant` 的顺序和期望相反。
  - `packages/agent/src/instructions/shared/shared.test.ts`：能力配置默认值。
  - `apps/desktop/src/renderer/stores/chat-store-{context-entries,m4-entries,rewind,run-control}.test.ts`：多出 `run-usage` 项。
  - `scripts/source-references.test.ts`：源码里有 5 处任务票引用（`mode-picker.browser.test.tsx:1`、`headless-auto-review.test.ts:1`、`sidecar-auto-review.test.ts:1,628`、`sidecar-subagents-auto-review.test.ts:1`）。
- **E2E**：30 例失败，清单见 [E2E 用例表](../evidence/2026-12-03-e2e-tests.tsv)。`run-control`、`compaction`、`dock` 三个文件单独复跑，6 例全部仍失败。主要类别：
  - 助手消息文本后面多出页脚文字，期望 `'first reply'`，实际 `'first replyUsage unavailable16:50'`（8 例，其中 `approvals` 的 1 例失败信息被截断，按同类计）。
  - 权限模式期望 `'full-access'`，实际 `'default'`（`run-control` 3 例、`dock` 2 例）。
  - 等某个元素或请求等满 30 秒（7 例）。
- **没有 CI**：仓库没有 `.github/workflows`，`.husky/` 只有 `pre-commit`（lint-staged）和 `commit-msg`。测试约定却写着「全量覆盖率及平台矩阵交由 CI」。
- **影响**：任何「全量通过」的表述目前都不成立；失败用例还直接拖慢 E2E（第 2 节）并拉长应用挂在屏上的时间（第 3 节）。
- **建议**：先把这 84 例修绿或逐例标明原因；再加一道最便宜的门，单元层 243 个文件合计 121 秒，适合放 pre-push 或 CI；测试约定里关于 CI 的表述改成与现状一致。

## 2. E2E 的 1101 秒是怎么花的（已核实）

| 部分 | 实测 |
| --- | --- |
| `globalSetup` 的 `pnpm run package` | 约 10 秒；单独测 7.5–8.4 秒，纯构建 `node build/build.ts` 2.4 秒 |
| 115 个通过用例 | 514 秒（中位 4.0 秒，p75 5.5 秒，p90 7.2 秒，最长 17.7 秒） |
| 30 个失败用例 | 552 秒，其中 14 例等满 30 秒上限 |

- **失败用例占一半**。修掉后全量估计 11–12 分钟（推断）。
- **打包不是主因，但对负载敏感**。机器过载时同一条命令实测 123.1 秒，纯构建 7.0 秒。只有 `package-smoke`、`update`、`third-party-notices` 三个文件读 `out/` 里的打包产物，其余 75 个只需要 `dist/`。
- **串行**。`apps/desktop/vitest.e2e.config.ts` 设了 `fileParallelism: false`；注释写的是「限制同时运行的文件数」，实际是完全串行。
- **逐例启动应用**。78 个文件里没有 `beforeAll` 或 `beforeEach`，每个用例各自 `launchApp()`。全量共出现 170 个应用实例（165 个未打包 Electron，5 个 `Coko.app`），进程存活时间中位 2.9 秒。最简单的用例 1.5–2.5 秒（`storage-paths` 1.6 秒、`data-root` 1.5 秒、`background` 2.5 秒），基本就是一次启动、连接和退出的成本。
- **单例内多次启动**。17 个文件的 21 个用例在一例内启动 2–3 次，多出 24 次启动（子代理统计，未逐条核对）。
- **并行的前提**（推断，未验证）。每个用例已有独立的 userData、`COKO_HOME` 和临时目录，开 2–4 路并行估计能到 4 分钟左右。要先处理三处共享资源：
  - 读写系统剪贴板的 4 个文件：`message-footers`、`rewind`、`search-details`、`terminal-details`。
  - 把截图写到固定 `/tmp/...png` 的 5 个文件：`session-archive`、`titles`、`artifacts`、`images`、`conversation-workbench-closeout`。这也不符合测试约定「原子分配资源」一条。
  - 共用 `out/` 的产物用例。

## 3. E2E 的前台与静默（事实已核实，机制是推断）

- **默认就是后台模式**。`apps/desktop/e2e/harness.ts` 的 `testEnv` 给每次启动注入 `COKO_E2E_BACKGROUND=1`；`package-smoke.e2e.test.ts` 与 `update.e2e.test.ts` 的 `launchPackaged` 同样注入。只有宿主设了 `COKO_E2E_VISIBLE=1` 才显示窗口。
- **Dock 没被占用**。全量期间每 100 毫秒读一次 `lsappinfo list`，共 10677 次，170 个应用实例的类型始终是 `UIElement`。
- **前台被占过一次**。仓库自带的 `apps/desktop/e2e/foreground-watch.ts` 每 500 毫秒采样，2196 个样本里有 39 个违规，全部来自同一个进程：`approvals.e2e.test.ts` 第三例（「等待审批的会话不改变最后记录排序，侧栏不显示状态徽标」）的 Electron。它启动 33 秒后成为前台，持续 19.5 秒直到退出，前后的前台应用都是 Claude。
- **启动瞬间不抢前台**。另跑 8 个文件（13 次启动），每 100 毫秒采样 394 次，前台始终没变。
- **机制（推断，未复现）**。后台模式用 `showInactive()` 加透明度 0（`apps/desktop/src/main/window.ts` 的 `revealMainWindow`），窗口仍是在屏的普通窗口；accessory 应用可以被激活，系统重新选择活动应用时可能选中它。主进程在后台模式下没有 `focus()` 或 `show()` 调用：`window.ts:64-65` 只在非后台分支，`index.ts:413` 只在点击桌面通知时，而测试构建不弹通知。那次发生在失败用例的 30 秒等待期间，应用挂得越久，暴露的时间越长。
- **没有回归保护**。`foreground-watch` 是手动脚本，不在任何测试项目里；`background.e2e.test.ts` 只断言启动那一刻 `isFocused()` 为 false。
- **不依赖前台的用例**。原生菜单用例 `right-panel-menu` 直接调 `Menu.getApplicationMenu().getMenuItemById('coko-close').click()`；目录选择、消息框和 `shell.openPath` 在用例里被替换；焦点类断言靠 Playwright 的焦点仿真。没有用例需要真实指针或前台窗口。
- **会打扰用户的副作用**。上面 4 个剪贴板文件读写系统剪贴板，结束后用 `readText` / `writeText` 恢复，只恢复文本；运行期间用户粘贴会得到测试数据，剪贴板里的图片或文件会丢。
- **发布构建 E2E 必然出窗口**。发布构建忽略后台开关，用例以 `open -g -n` 启动。这是按设计（见测试约定「运行与编排」），本次没运行。
- **系统代理**。`harness.ts` 与 `package-smoke` 启动时带 `--no-proxy-server`；`update.e2e.test.ts:61` 的 `launchPackaged` 没带，系统 PAC 无响应时这个文件会受影响（推断）。本次 PAC 可达（HTTP 200，0.35 秒）。

## 4. 全量运行自己把机器压到过载（已核实）

- 根 `vitest.config.ts` 和各项目配置都没有限制 worker 数。非 E2E 全量从 load 5.6 起步，结束时 load 约 40（8 核）。
- 集成层每个用例各自冷启动一次从 TypeScript 源码运行的 Sidecar：`tests/integration/sidecar-harness.ts:31` 的入口是 `apps/server/src/index.ts`，由 Electron 二进制以 `ELECTRON_RUN_AS_NODE=1` 运行。全层 419 个 `startSidecar` / `spawnSidecar` 调用点，没有一个 `beforeAll`。
- Browser Mode 有 4 个设置表单文件，22 例两次运行都等满 20 秒才失败：`fetch-models`（9 例，单文件 187 秒）、`model-catalog`（5 例）、`thinking-levels`（4 例）、`delete-provider`（4 例）。
- 本机常驻的企业安全软件（EndpointSecurity、DLP、Defender）各占 10–25% CPU，对进程启动密集的集成与 E2E 影响最大（推断：只观察到 CPU 占用，没有做关闭对照）。
- 历次 lead 记录里「只在高负载下超时」的用例，这是结构性原因；过载那次比空闲起步那次多失败 20 例。
- **建议**：给根配置设 `maxWorkers`，约为核数的一半；全量时让 E2E 与其余项目先后跑，不要并行。

## 5. E2E 占比偏大，有一批与低层重复或放错层

子代理读代码比对；`session-rename` 与 `markdown-table-resize` 两组我核对过，其余未逐条核对。

- **与集成层重复**。这 9 个文件断言的持久化，同名的 `tests/integration/sidecar-*.test.ts` 已经用 Sidecar 重启证明过，E2E 只多了一层界面接线：`session-rename`、`session-pinning`、`session-archive`、`session-delete`、`project-delete`、`titles`、`storage-paths`、`model-picker`、`thinking-levels`。例：`session-rename.e2e.test.ts:7` 与 `sidecar-session-rename.test.ts:5`（后者第 24–27 行重启读回）。
- **只验证 renderer 行为**。这 5 个文件既不用 faux 的业务语义也不依赖原生能力，Browser Mode 已有同名或同行为的用例：`markdown-table-resize`、`markdown-startup`、`workbench`、`conversation-search`、`context`。例：`markdown-table-resize.e2e.test.ts:7` 用到的原生能力只有 `setSize`，`features/conversation/markdown-table-resize.browser.test.tsx:18` 断言同一行为。
- **部分可下沉**：`sidebar-lists`、`reading-position`、`right-panel-persistence`（main 日志那条留下）、`conversation-workbench-closeout` 的 `:120` 与 `:188`、`message-footers` 的 `:84` 与 `:145`、`sandbox` 的卡片断言。
- **不可替代**：`desktop-shell`、`recovery`、`package-smoke`、`update`、`background`、`data-root`、`fetch-models`（Key 经 preload 到控制消息且不落盘）、`attachments`、`images`、`open-session`、`projects-migration`、`ripgrep-logging`、`third-party-notices`、`right-panel-menu`。
- **Browser Mode 里的纯逻辑**。没有整文件不渲染 DOM 的 browser 测试；按 `it` 块启发式扫描，约 3% 是纯函数断言（例：`features/settings/sections.browser.test.tsx:20,30,35`）。量小，不值得专门迁移。
- **缺口**。preload 的 `getFilePath`（拖放或粘贴文件的路径，`apps/desktop/src/preload/index.ts:22`）只有注入假实现的 browser 测试；`installUpdate`（`preload/index.ts:62`）只有单元测试。
- **单元层**占用例数的 61%、文件耗时的 2%，这一层没有发现问题；`packages/*` 与 `apps/server/src` 的单测内容没有审计。

## 6. 靠真实时间等待的用例

子代理读代码；前三条我核对过。秒数由代码推算，没有单独计时。

| 位置 | 机制 | 每次固定消耗 |
| --- | --- | --- |
| `tests/integration/sidecar-goal-restart.test.ts:88` | `waitFor(…, 30_000)` 必须超时，证明 30 秒内没有新 Run | 30 秒 |
| `apps/desktop/e2e/goal.e2e.test.ts:48,51` | faux 脚本里 `sleep 5` 与 `sleep 6` 都等满 | 至少 11 秒 |
| `tests/integration/sidecar-mcp-auth.test.ts:110-113` | `while (Date.now() - since < 10_000)` 每 250 毫秒断言一次 | 约 10 秒 |
| `tests/integration/sidecar-mcp.test.ts:267-273` | 1、2、4 秒真实退避加 500 毫秒负向窗口 | 约 7.5 秒 |
| `tests/integration/sidecar-goal.test.ts:379,443,537`、`sidecar-session-references.test.ts:361,435`、`sidecar-goal-budget.test.ts:197` 等 | `sleep 2` 或 `sleep 3` 等满 | 各 2–3 秒 |
| `tests/integration/sidecar-plan.test.ts:310` | 固定 `setTimeout 1_500` 后断言仍为 3 | 1.5 秒 |

标题类用例已经在用 `COKO_TEST_CLOCK`（`sidecar-titles.test.ts:57,85`），不消耗真实时间，这几处可以照做。这与测试约定「等待可观察状态」一条、M6 评审的 H2、M6 复盘第 4 条是同一类问题。

## 建议

### 让 E2E 静默后台执行的最小改动

1. 修掉 30 个失败的 E2E 用例。应用挂在屏上的时间减半；那次占前台也发生在失败用例里。
2. 后台模式不让窗口参与系统激活，改 `window.ts` 的后台分支。两个候选都没验证，改完用 `foreground-watch` 跑全量确认 0 违规：
   - 改用 `show: false` 从不显示。M3 的后台窗口票里的对照实验记录它同样有 60 帧，`capturePage` 可用。
   - 保留现状，加 `focusable: false`。
3. 把 `foreground-watch` 的采样接进 `desktop-e2e` 的 `globalSetup` 与 teardown，有违规就让运行失败。
4. 后台模式下替换 `clipboard`，做法同现在对 `dialog`、`shell` 的替换，只涉及 4 个文件。

### 提速，按收益排

1. 修失败用例：E2E 省约 8 分钟，Browser Mode 省约 7 分钟的文件耗时（22 例 × 20 秒）。
2. E2E 项目内 2–4 路并行，先处理第 2 节列的三处共享资源。
3. 下沉或合并第 5 节的 14 个文件。
4. 给根配置设 `maxWorkers`，E2E 与其余项目先后跑。
5. 第 6 节的固定等待改用测试时钟，省约 60 秒的文件耗时。
6. 把打包从只需要 `dist/` 的 75 个文件的前置里拆出去：空闲时只省约 5 秒，过载时省近 2 分钟。

### 流程

- 加 CI 或 pre-push，至少跑单元层。
- 测试约定里「交由 CI」的表述与现状对齐。

## 没有查的

- `pnpm run test` 整体的墙钟时间，以及 E2E 与其余项目并行时的相互影响。
- 发布构建 E2E（`COKO_RELEASE_E2E=1`）。
- 54 例稳定失败里除单独复跑的 12 例以外的逐例原因；30 例 E2E 失败里除 6 例以外没有单独复跑。
- 第 3 节的激活机制没有复现；两个窗口方案都没有试。
- Windows 与 Linux。
