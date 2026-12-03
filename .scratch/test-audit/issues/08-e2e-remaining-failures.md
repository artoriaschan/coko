# 08: E2E 其余失败逐例修绿

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 07 之后剩下的 E2E 失败（审计时约 17 例，其中 7 例等满 30 秒）逐例修绿。改完后 `desktop-e2e` 全量 0 失败，这项本身约省 8 分钟。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1、2 节，以及 [E2E 用例表](../evidence/2026-12-03-e2e-tests.tsv)。

**Blocked by:** 07（有的超时可能出在页脚定位上，07 修完后再统计剩下哪些）

- 等满 30 秒的有 conversation-search、destination、plan、references-drafts、ripgrep-logging、subagent-notifications、trace。先查清等的元素或请求为什么没出现。
- 其余的有 approvals 第 1、2 例（几何与正文截断）、conversation-workbench-closeout 3 例、desktop-shell 3 例、fetch-models、settings（系统加密不可用那例出现 `path` 参数类型错误）、skills，失败信息见用例表。
- 逐例判断方式同 01。不为了让用例通过去改产品行为。

- [x] `desktop-e2e` 全量 0 失败；仍然跳过的用例在 Comments 写明原因
- [x] 每例在 Comments 记下判断与依据
- [x] 记录同一台机器、空闲起步时的全量墙钟（审计时是 1101 秒）——未能空闲起步，起步 load 见 Comments

## Comments

### 2026-12-03 实施记录（分支 `test-audit/08-e2e-remaining-failures`）

结论：票 07 之后剩下的失败全部是期望过时或测试自身的同步问题，没有测出产品缺陷，产品代码未改。harness 新增 `expandRunProcess(page)`（展开 Run 结束后收起的两层过程内容）。

| 文件 / 用例 | 失败点 | 判断 | 依据 | 处理 |
| --- | --- | --- | --- | --- |
| `settings` 未配置引导…库文件不含明文 | 找不到 `coko.db` | 过时 | 49151ca9（ADR 0025）把库与日志移到 `COKO_HOME/data`，漏改此文件（同 `followup-07-settings-db-path.md`） | 明文扫描改为 `user-data` 与 `coko-home` 两处 |
| `settings` 系统加密不可用 | `path` 参数含 null bytes 的 TypeError | 过时，同上 | 同一原因：`files.find(coko.db)` 为 undefined，`new DatabaseSync(undefined)` 抛错 | 同上 |
| `fetch-models` | 找不到 `coko.db` | 过时，同上 | 同上；与 `mcp.e2e` 已有写法一致 | 扫 `coko-home/data` 与 `user-data` |
| `approvals` 第 1 例 | 卡片距窗口底 30 > 24 | 过时 | a8eeb6b9 在输入区下方加了会话状态栏，审批卡仍占输入区位置 | 改为卡片紧贴状态栏之上（0–8px）、状态栏贴窗口底（≤ 24px） |
| `approvals` 第 2、3 例 | 正文带页脚 | 票 07 已修 | — | — |
| `desktop-shell` 读不到启动令牌 | bridge 键 22 个 ≠ 13 个 | 过时 | e220d01d、7a2cd53f、341754ae、22f1f77d、4658b7b7、ffb573ce 逐个加了受控入口（附件、图片、打开文件/目录、菜单关闭），均不回传 Key | 期望列表补齐 |
| `desktop-shell` Sidecar 启动失败 | 打开的日志目录是 `/var/...` 而期望 `/private/var/...` | 过时 | main 以 `resolve(COKO_HOME)` 定位日志（ADR 0025），不 realpath；旧期望来自 Electron 已 realpath 的 userData | 期望改为 `join(dir, 'coko-home/data/logs')` |
| `desktop-shell` ready 后退出重启 | Workspace 路径 `/private/var` ≠ `/var` | 过时 | Sidecar 存 Workspace 的 realpath（`destination.e2e` 等已按 realpath 断言） | 期望改为 `realpath(workspace)` |
| `conversation-workbench-closeout` image-only | `'2K · 20.33%'` 不含 `'2,080'` | 过时 | 5c098df2 把上下文卡数值改为紧凑 token 数加占比（`context-ring.browser.test` 已按此断言），而本用例写于其前（5756a0f0） | 期望为 `${round(prompt/1000)}K · ${占比}%` |
| `conversation-workbench-closeout` CW-23/42/43 | 菜单关闭后焦点不在父项/行上 | 测试时序（偶发） | 实测 Escape 后焦点确实回到 "Move to project"，但在 `detached` 之后异步到达；本次 run1、run3 失败，run2 通过 | 两处焦点检查改为 `expect.poll` |
| `conversation-workbench-closeout` CW-43/44 | 侧栏宽 279.9921875 ≠ 280 | 测量精度 | 侧栏 Panel 由 react-resizable-panels 按百分比布局，`setSize(1440, 1200)` 后有亚像素误差；视觉上即 280 | 侧栏宽取整后比较，其余几何不变 |
| `destination` CW-16/34 | `waitForRequest(/api/workspaces/:id/context)` 等满 30 秒 | 过时的同步点 | 实测点击"在项目中新建会话"后只发 `/api/commands`，不发该请求；后面等归属按钮显示该项目已覆盖本步 | 删除该等待 |
| `plan` 第 1 例 | 等 `[data-file-reference="notes.txt"]` 30 秒 | 过时 | 4658b7b7 起附件按钮添加附件副本，不再插入 @ 引用（`docs/subsystems/workbench.md#文件附件`） | 草稿里的引用改由 @ 菜单插入，其余断言不变 |
| `references-drafts` 第 1 例 | 同上 | 过时 | 同上 | 用例改为现行为：选择与粘贴的磁盘文件成为附件草稿、不产生 @ 引用；发送后协议中有两个 `<coko_attachment>` 块，指向 `COKO_HOME/data/attachments/<sessionId>/` 下内容一致的副本，模型请求含副本路径。粘贴经 webUtils 取路径的覆盖保留；@ 引用由同文件第 2 例覆盖 |
| `ripgrep-logging` grep 例 | 点工具行等满 30 秒（不可见） | 过时 | 29600adc 起 Run 结束后过程内容收起（Run 级与过程组两层，`process-timeline.tsx`） | 等 Run 结束后 `expandRunProcess`，再展开工具行 |
| `subagent-notifications` | 子代理卡状态 poll 超时 | 过时 | 子代理卡 `[data-slot="agent-card"]` 是工具行的展开内容，行收起时不在 DOM（实测 agent-card 列表为空、工具卡 `done`）；父 Run 已结束，过程内容也收起 | `expandRunProcess` 后展开 agent 工具行再读状态 |
| `trace` | 等 `button[name="bash"]` 30 秒；Schema 中无 `"bash"`、`parameters:` | 过时 | 29600adc 起调用按钮名为工具名加参数 JSON（`trajectory-view.browser.test` 用 `/^bash \{/`）；Schema 面板改为 `ToolSchema`（名称标题、描述、"Parameters" 参数树） | 按钮按 `/^bash \{/` 找；Schema 断言名称标题、描述与参数标题 |
| `skills` | 用户文件摘要多出 5 个文件 | 过时 | ADR 0025 起 `COKO_HOME/data` 下有库与日志，运行中必然变化 | 只比对 `COKO_HOME/skills`、`commands` 与其余用户目录 |
| `conversation-search` | 审计时等满 30 秒 | 未改，复跑通过 | 本票 run1 与全量都通过；推断是票 07/10 之后的副作用，未单独定位 | — |

**仍跳过的用例：** `settings` 的「真实 DeepSeek 凭据」，`it.skipIf(!process.env.DEEPSEEK_API_KEY)`，本机未提供密钥（按测试约定，真实模型测试缺凭据时显式跳过）。

**全量（合入集成分支 710f6243 之后，含票 09 的前台/Dock 检查）：** `lockf e2e.lock pnpm exec vitest run --project desktop-e2e`，78 个文件全部通过，145 通过、1 跳过、0 失败；前台与 Dock 检查 1227 次采样，前台 0、Dock 0。墙钟 627 秒（含 globalSetup 打包；Vitest Duration 626.5 秒），审计时 1101 秒。**未能空闲起步：** 起步 load 10.71 / 11.86 / 16.87（8 核，另有其他子代理在跑非 E2E 测试），结束时 5.50。空闲起步的数字需协调者在机器空闲时另测。

**逐文件验证：** 改动的文件先分批单独跑（run1：13 文件；run2–run5：失败文件逐批复跑），全部通过后再做上面的全量。`pnpm run typecheck`、`oxlint apps/desktop/e2e`、`oxfmt --check apps/desktop/e2e` 通过。

共享笔记：`notes/08-e2e-stale-expectations.md`（过程内容两层收起与 `expandRunProcess`、附件与 @ 引用的区别、COKO_HOME/data 路径、realpath、菜单焦点异步、E2E 中 console 输出不显示）。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。
