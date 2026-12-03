# 01: Electron E2E 全量修绿、静默后台执行并缩短耗时

**Status:** ready-for-agent

**Category:** bug

**What:** `desktop-e2e` 全量现在有 30 例失败，墙钟 1101 秒，运行中占用过一次前台并改写系统剪贴板。做完之后：全量通过；运行期间用户的前台应用、Dock 与剪贴板都不受影响，并且由运行自己判定；耗时明显缩短。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md) 的第 1、2、3 节与"让 E2E 静默后台执行的最小改动"，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 与 [E2E 用例表](../evidence/2026-12-03-e2e-tests.tsv)。审计对象是 main `e781e397`（2026-12-03）。审计中标"推断"的结论没有验证，本票按"先核实"处理。约定见 [测试约定](../../../docs/tech-stack/testing.md) 与 AGENTS.md 的"UI debugging"。

**Blocked by:** None

每项先确认失败能复现（或先写出会失败的检查），**每完成一项就提交**。运行会显示窗口的命令（`COKO_E2E_VISIBLE=1`、发布构建 E2E）之前先告诉用户。

**Write scope:** `apps/desktop/e2e/`、`apps/desktop/vitest.e2e.config.ts`、`apps/desktop/src/main/` 中后台模式的窗口与原生接口替换、`docs/tech-stack/testing.md` 与 AGENTS.md 中随本票变化的表述。不为了让用例通过去改产品行为。

## 要做的事

1. **修绿 30 例失败的用例。** 逐例判断是哪一种，在本票 Comments 记下结论：
   - 实现已按后续规格改变、用例的期望过时：更新期望，写明对应的行为变更。
   - 用例查出了真实缺陷：保留期望，记录复现步骤并报告，不在本票内放宽断言。

   审计归出的三类，合计约 20 例：
   - 助手消息文本后面多出页脚文字（期望 `'first reply'`，实际 `'first replyUsage unavailable16:50'`），审计归为 8 例，其中一部分是按被截断的失败信息归类的，逐例确认。取消息正文的定位方式要排除页脚，不是把页脚文字写进期望。
   - 权限模式期望 `'full-access'`、实际 `'default'`：`run-control` 3 例、`dock` 2 例。先查清是用例设置模式的方式过时，还是默认模式没有生效。
   - 等某个元素或请求等满 30 秒，7 例。

   其余约 10 例在用例表中各有失败信息，逐例处理。
2. **后台模式的窗口不参与系统激活。** 审计记录到一次：`approvals` 第三例的应用启动 33 秒后成为前台，持续 19.5 秒。机制是推断（窗口以 `showInactive()` 加透明度 0 显示，仍是在屏窗口，系统重选活动应用时可能选中它），先设法复现。候选改法两个，都没有验证：创建后始终不显示；或保留现状并让窗口不可聚焦。选定的改法不能让截图、`capturePage` 与焦点类断言失效。
3. **前台与 Dock 的检查并入运行。** `apps/desktop/e2e/foreground-watch.ts` 现在是手动脚本。把采样接进 `desktop-e2e` 的 `globalSetup` 与 teardown：运行期间前台应用被测试进程占用，或测试进程在 Dock 中出现，这次运行就失败，并指出是哪个用例的进程。
4. **不读写系统剪贴板。** `message-footers`、`rewind`、`search-details`、`terminal-details` 四个文件读写真实剪贴板，结束后只恢复文本。后台模式下替换剪贴板，做法与现在对 `dialog`、`shell` 的替换一致。
5. **固定路径改为原子分配。** `session-archive`、`titles`、`artifacts`、`images`、`conversation-workbench-closeout` 五个文件把截图写到固定的 `/tmp/...png`，改为各自的临时目录。
6. **`update.e2e.test.ts` 的 `launchPackaged` 带 `--no-proxy-server`**，与 `harness.ts` 和 `package-smoke` 一致。
7. **项目内并行。** 第 4、5 项完成后，`desktop-e2e` 改为 2–4 路并行；读 `out/` 打包产物的三个文件（`package-smoke`、`update`、`third-party-notices`）保持互不重叠。并行数取同机连续三次全量都通过的最大值。配置里"限制同时运行的文件数"的注释改成与实际一致。
8. **固定等待。** `goal.e2e.test.ts` 的 faux 脚本每次等满 `sleep 5` 与 `sleep 6`，改用测试时钟或等待可观察状态。

## 验收

- `desktop-e2e` 全量 0 例失败；仍跳过的用例在 Comments 写明原因。
- 第 3 项的检查在一次全量中报告 0 次前台占用、0 次 Dock 出现；临时让一个用例显示并激活窗口时，这项检查让运行失败。
- 全量前后系统剪贴板的内容相同，放一张图片在剪贴板里验证一次。
- 记录同一台机器、起步空闲时修复前后的全量墙钟。审计估计修绿后约 11–12 分钟、并行后约 4 分钟，都是推断；并行后超过 6 分钟的话，在 Comments 写明时间花在哪里。
- 连续三次全量结果一致。

## 不在本票

- 把与低层重复或只验证 renderer 行为的 E2E 文件下沉或合并（审计第 5 节）。
- 非 E2E 的 54 例稳定失败、根配置的 `maxWorkers`、CI 或 pre-push（审计第 1、4 节）。
- 集成层靠真实时间等待的用例（审计第 6 节）。
- 发布构建 E2E：按设计显示窗口，本票不改。

## Comments
