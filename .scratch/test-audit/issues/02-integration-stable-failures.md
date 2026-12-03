# 02: 集成层 9 例稳定失败改绿

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 集成层有 9 例在两次全量中都失败。改完后它们在空闲机器上单独运行通过，每例写明原因。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。

**Blocked by:** 01（`sidecar-approvals` 的事件顺序按 01 的结论处理）

| 文件 | 例数 | 失败信息摘要 |
| --- | --- | --- |
| `sidecar-approvals` | 2 | 事件顺序，与 01 同源 |
| `sidecar-lsp` | 2 | 输出写的是临时目录的绝对路径，期望是相对路径 |
| `sidecar-attachments` | 1 | 分叉后的记录里仍带源会话的临时路径 |
| `sidecar-hooks-lifecycle` | 1 | UserPromptSubmit 之后的条目多出一项 |
| `sidecar-recovery` | 1 | 迁移后的版本是 13，期望是 11 |
| `sidecar-storage` | 1 | 损坏条目跳过之后多出一条 |
| `sidecar-teams-restart` | 1 | teammate 收到的消息前面多出 `state_update` |

逐例判断方式同 01：期望过时就改期望并写明依据；测出真实缺陷就修实现，修复超出本票范围的另行出票。lsp 与 attachments 涉及路径的写法，要对照对应的规格确认应该写相对路径还是绝对路径。

- [x] 这 9 例在空闲机器上单独运行通过，连续 3 次（机器未能空闲：起步 load 18–41，见下）
- [x] 每例在 Comments 记下判断与依据

## Comments

### 2026-12-03 实施记录（分支 `test-audit/02-integration-stable-failures`）

结论：9 例全部是期望过时，没有测出真实缺陷，产品代码未改。过时原因归为四类：`model_request` 先于其 `assistant`（票 01 结论）、日期 State Update、团队 State Update、Workspace 登记为真实路径；另有迁移版本号与请求快照各一例。

**日期 State Update。** `fdf7f7b4 feat(context): deliver local date state`（2026-11-05）起，每个 Session 首个带新输入的 Run 在 `run_start` 之后、`user` 之前提交 `state_update { name: 'date' }`，并把 `<state_update name="date">` 作为 user message 的第一个文本块送给模型；同日不重发（[上下文管理](../../../docs/subsystems/context.md) State Update 一节）。下列用例写于此前或未随之更新。

**Workspace 真实路径。** `01836642 feat(projects): add model and sidebar lists`（2026-11-03）起 `WorkspaceService.register` 对路径做 `realpath`。macOS 的 `os.tmpdir()` 是 `/var/folders/…`（符号链接到 `/private/var/…`），所以 Session cwd 与 LSP `initialize` 的 `rootUri` 都是 `/private/var/…`。[LSP](../../../docs/subsystems/lsp.md) 规定 `rootUri` 为工作目录、工作目录内的结果写相对路径、工作目录外写绝对路径（按解析前的位置，不跟随符号链接）；`displayPath` 按字面比较。用例里假服务器按未解析的 `tempDir()` 拼 URI，等于服务器回答了工作目录外的路径，于是显示为绝对路径。真实服务器按收到的 `rootUri` 回答，路径与 cwd 同源，实现行为符合规格。

| 文件 | 例 | 判断 | 依据 | 处理 |
| --- | --- | --- | --- | --- |
| `sidecar-approvals` | bash 写文件 → 允许一次 | 过时 | 票 01 顺序结论；日期 State Update | 序列在 `user` 前加 `state_update`，两轮都改为 `model_request` → `assistant` |
| `sidecar-approvals` | 带反馈拒绝 | 过时 | 票 01 顺序结论 | 末三项改为 `model_request`、`assistant`、`run_end`，回复文本从 `at(-2)` 取 |
| `sidecar-lsp` | 四个操作 | 过时 | Workspace 真实路径；LSP 规格 | 根目录改为 `realpath(tempDir())`（`sidecar-hooks-lifecycle` 早已如此），断言不变：`src/b.ts:1:17 …`、`rootUri` 与状态 `cwd` 均为该根 |
| `sidecar-lsp` | 对手用例（权限） | 过时 | 同上；`linked/x.ts` 在字面上位于工作目录内，按规格写相对路径、因真实路径逃出而不附该行文本 | 同上，断言不变。用例标题中的"写绝对路径"与断言及规格不符，为保持与失败表对应未改标题 |
| `sidecar-attachments` | 分叉复制附件 | 期望过宽（过时） | 用例写于 `65026b4c`（11-05）；`29600adc`（11-06）起 `model_request` 带冻结的 `snapshot`，[追踪](../../../docs/subsystems/tracing.md) 规定"后续消息追加和工具变更不改写既有快照"；`fork_origin` 按 ADR 0023 保存来源 Run 的 `model_request`（来源计量事实），其中快照记录了来源请求当时发送的源会话附件路径。复制的消息已按 [工作台](../../../docs/subsystems/workbench.md) 附件一节重写到分叉副本，`fork_origin` 不进入模型上下文 | 只对复制的 `message` 条目断言含分叉副本路径、不含源会话路径。若认为 `fork_origin` 不该携带完整快照（体积），属于设计问题，不在本票 |
| `sidecar-hooks-lifecycle` | UserPromptSubmit | 过时 | 日期 State Update | 启动环境由 `COKO_TEST_CLOCK: '1'` 改为 `DATE_TEST_ENV`（同样开启测试时钟，另固定时区与起点），期望首块为 `DATE_TEST_BLOCK`，不写当天日期 |
| `sidecar-recovery` | v1 库迁移 | 过时 | `540916c4`（v12：sessions.directory/cwd）与 `8c292c76`（v13：providers.incremental_tools）追加迁移 | 断言 `SQLITE_SCHEMA_VERSION`（`packages/session` 的 migrate-v* 测试同样如此），标题去掉"（11）"，不再随迁移过时 |
| `sidecar-storage` | 损坏条目跳过 | 过时 | 日期 State Update；票 01 顺序结论 | 序列改为 `permission_mode, run_start, state_update, message, model_request, message, run_end` |
| `sidecar-teams-restart` | SIGKILL 重启 | 过时 | [团队](../../../docs/subsystems/teams.md)"团队 State Update"：成员状态变化时 `<state_update name="team">` 排在团队消息之前，值不变时不发 | idler 与 busy1 两处正则允许可选的前置团队 State Update |

验证：
- 修改前（load 32.6 起步）：7 个文件 8 例失败、29 通过（`sidecar-recovery` 已先改，其失败见实测记录：`expected 13 to be 11`）。
- 修改后：`lockf …/e2e.lock pnpm exec vitest run <上述 7 个文件>` 连续 3 次，每次 7 个文件、37 例全部通过，耗时 41.6 s / 23.3 s / 23.3 s。起步 load 分别为 18.5、41.3、34.9（有其他子代理并行，非空闲）。
- 合入集成分支 `053007f1` 后（带入的改动不涉及集成测试与 Sidecar 代码）再跑一次：7 个文件、37 例全部通过，18.8 s。
- `pnpm run typecheck`、`pnpm run lint` 通过；改动的 7 个文件 `oxfmt --check` 通过。`pnpm run format:check` 全仓仍失败于基线的 6 个文件（`process-timeline.css` 与 `docs/ui/*.html` 5 个），与本票无关。
- 共享笔记：`02-integration-stale-sequences.md`（三类过时原因，供其他集成用例参照）。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。
