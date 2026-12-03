# 07: E2E 页脚串入正文与权限模式两类失败修绿

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** E2E 有两类成批的失败。一类是助手消息正文后面多出页脚文字：期望 `'first reply'`，实际 `'first replyUsage unavailable16:50'`。另一类是权限模式期望 `'full-access'`、实际 `'default'`。改完后这两类用例全部通过。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节，以及 [E2E 用例表](../evidence/2026-12-03-e2e-tests.tsv)。约定见 [测试约定](../../../docs/tech-stack/testing.md) 与 AGENTS.md 的"UI debugging"（静默启动）。

**Blocked by:** None (can start immediately)

- **页脚**：approvals、compaction、open-session、projects-migration、provider-delete、recovery 等文件，审计归为 8 例，其中有的是按被截断的失败信息归类的，逐例确认。在 harness 里统一处理读取消息正文的定位，把页脚排除在外，不要把页脚文字写进期望。
- **权限模式**：`run-control` 3 例、`dock` 2 例。先查清是用例设置模式的方式过时了，还是默认模式没有生效；如果是后者，就是产品缺陷，按 01 的方式记录。

- [x] 上述文件单独运行，这两类失败全部消失
- [x] Comments 写明权限模式失败的原因，以及最终归为页脚类的用例清单

## Comments

**2026-12-03 实施（分支 `test-audit/07-e2e-footer-and-mode`）**

权限模式（`run-control` 3 例、`dock` 2 例）：用例设置方式过时，不是产品缺陷。输入区 `ModePicker` 选 full-access 时不直接生效，先弹 `PermissionRiskDialog`，点"Turn on anyway / 仍要开启"后才提交，`data-permission-mode` 才变成 `full-access`。这两个文件的 `setup()` 少了确认这一步，按钮一直停在 `default`；`jobs`、`goal`、`conversation-status-header`、`diagnostic-progress` 里同样的设置已带确认，且是通过的。修法：两个 `setup()` 各补一行点确认。

页脚：harness（`apps/desktop/e2e/harness.ts`）新增 `assistantBodies(page)`、`lastReply(page)`，只读 `[data-slot="assistant-message-body"]`；另加 `userBubbles(page)`，只读 `[data-slot="user-bubble"]`。凡是读整条助手 article 文字的地方都改用这三个 helper，包括 `approvals`、`compaction`、`desktop-shell`、`dock`、`open-session`、`plan`、`projects-migration`、`provider-delete`、`recovery`、`run-control`、`settings`；`jobs`、`permissions`、`schedules`、`plan` 原本各有一份本地 `lastReply`（读的已经是正文），也收进 harness。期望值没有加任何页脚文字。

最终归为页脚类的用例（逐例核对，共 10 例）：

1. `approvals` 拒绝并说明原因后 Agent 继续（原失败信息被截断：`'Understood, I will use notes/ instead…'`；改读正文后通过，确认属于页脚类）
2. `approvals` 等待审批的会话不改变最后记录排序
3. `compaction` 自动压缩失败 Toast…（`.first()`，`'first replyUsage unavailable…'`）
4. `open-session` main 发送 IPC.openSession
5. `projects-migration` v9 Workspace 与会话升级后…
6. `provider-delete` 删除被会话引用的供应商…
7. `recovery` Run 中 SIGKILL 真实 Sidecar…
8. `settings` 未配置时引导到设置…（`'Hello from the fake model.Usage 6 tok…'`）
9. `run-control` Run 中输入并回车 → 进入 Queue 卡（用户气泡多出时间页脚 `'run the command18:35'`；原先被权限模式失败挡住，修好模式后才出现）
10. `run-control` 停止后未送达的追加指令回到输入区（同上）

审计里的 8 例就是 1–8；9、10 是修好模式后才暴露的同类问题。

不属于本票、仍然失败的用例（失败类别与审计一致，留给 08）：

- `approvals` 出现在输入区位置并接管它：`expected 30 to be less than or equal to 24`（几何）
- `settings` 未配置时…：页脚断言已经通过，现在挂在 :185，期望 `user-data` 下有 `coko.db`，但库已移到 `COKO_HOME/data`（见共享笔记 `followup-07-settings-db-path.md`）
- `settings` 系统加密不可用时：`TypeError ... without null bytes`
- `desktop-shell` 3 例、`plan` 1 例（:98 等满 30 秒）：不是页脚或模式问题，只是顺带把它们读回复的方式换成了 helper

实测（全部经 `lockf` 串行，后台模式）：

- 红灯：9 个文件，起步 load 16.05，结束 14.85：15 例失败，1 例通过，1 例跳过，用时 349 秒。
- 修复后：同样 9 个文件，加上换了 helper 的 `plan`、`desktop-shell`、`jobs`、`permissions`、`schedules`，起步 load 约 16–21，结束 16.02：9 例失败，32 例通过，1 例跳过，用时 233 秒。其中 `run-control` 那 2 例是用户气泡页脚，随后加了 `userBubbles` 修掉；其余 7 例见上面"不属于本票"。
- `run-control` 单独重跑：起步 load 18.69，3 例全部通过，用时 29 秒。
- 合入集成分支（b8b4a341，含票 10 的 harness 改动）后，重跑票里的 9 个文件：起步 load 14.85，结束 27.30。结果 3 例失败（都是上面"不属于本票"里的 `approvals` 几何和 `settings` 两例），13 例通过，1 例跳过，用时 129 秒。
- 都没能做到空闲起步，机器上同时有其他子代理在跑。
- `typecheck`、`lint`、`check:docs` 通过。`format:check` 报了 6 个文件（`process-timeline.css` 和 `docs/ui/*.html`），这些文件本分支都没改，集成分支上本来就有这些问题。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。

审查后，`rewind` 等 11 个文件里内联的正文定位都改用 harness 方法；`trace` 例外，因为轨迹页打开时对话不在可访问性树里，注释已写明原因。
