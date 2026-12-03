# 12: 与低层重复的 E2E 文件下沉或合并

**Status:** ready-for-agent

**Closed:** true

**Category:** enhancement

**What:** E2E 有 14 个文件的断言在低层已有覆盖，E2E 只多验证了一层界面接线。改完后这些文件只保留低层证明不了的部分，其余删掉或移到所属层，E2E 的用例数和耗时随之下降，覆盖不减。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 5 节。审计只核对过 `session-rename` 与 `markdown-table-resize` 两组，其余结论没有逐条核对。

**Blocked by:** 08（E2E 先全绿，删改才不会掩盖失败）

- 与集成层重复（集成层已用 Sidecar 重启证明了持久化）：`session-rename`、`session-pinning`、`session-archive`、`session-delete`、`project-delete`、`titles`、`storage-paths`、`model-picker`、`thinking-levels`。
- 只验证 renderer 行为（Browser Mode 已有同名用例或验证同一行为的用例）：`markdown-table-resize`、`markdown-startup`、`workbench`、`conversation-search`、`context`。
- 每个文件先逐条比对，确认低层确实覆盖了对应断言；没有覆盖的，先在低层补上，再删 E2E 里的那部分。E2E 至少保留一条走通界面接线的路径。
- 审计第 5 节"部分可下沉"的文件和"不可替代"的文件不在本票。

- [x] 每个文件在 Comments 记下：保留了什么、删了什么、对应的低层用例
- [x] 改后 E2E 全量与相关低层项目全部通过
- [x] 记录改前改后 E2E 的用例数与墙钟

## Comments

### 2026-12-03 实施记录（分支 `test-audit/12-e2e-push-down`）

结论：14 个文件全部删除；它们各自走过的界面入口合并进新文件 `apps/desktop/e2e/ui-wiring.e2e.test.ts`（一次启动、7 例，每例从真实界面触发一个操作，再经 HTTP 读回 Sidecar 状态）。重启后的持久化交给集成层，菜单焦点、几何、失败态等交给 Browser Mode。逐条比对后发现 5 处低层没有覆盖，先在低层补上（下表"补"列）。产品代码未改。

E2E 文件里各自的重启步骤没有搬进 `ui-wiring`：Electron 重启后由 main 拉起同一数据目录的 Sidecar，这条路径由 `data-root`、`sidebar-lists`、`chat` 等留下的 E2E 覆盖；重启后数据是否还在是 Sidecar 的事，集成层每个对应文件都用 Sidecar 重启读回过。

| 删除的 E2E | 原断言 | 对应的低层用例 | 补 | 界面接线保留在 |
| --- | --- | --- | --- | --- |
| `session-rename` | 右键菜单 → 重命名、输入框全选、Enter 保存、API 读回；重启后列表与详情卡标题 | `sidecar-session-rename.test.ts:5`（修剪、非法、重启读回）；`session-menu.browser:39`（全选、Enter 保存）、`:111`（右键定位）；`session-row.browser:141`（详情卡与项目归属） | — | `ui-wiring`「右键菜单重命名」 |
| `session-pinning` | 悬停置顶 → Pinned 区；重启后仍置顶、详情保留归属；取消置顶回原项目 | `sidecar-session-pinning.test.ts:5`（重启读回、归属不变）；`session-row.browser:12`（置顶/取消移动行）、`:141`（置顶后详情保留归属） | — | `ui-wiring`「置顶/取消置顶」 |
| `session-archive` | 右键归档、只读提示、设置中打开只读、恢复回项目、再归档后重启、源文件不变 | `sidecar-archive-session.test.ts:9`、`:88`（整树归档、恢复归属、重启、文件保留）；`archived.browser:40`（只读打开、恢复回原项目） | — | `ui-wiring`「归档与恢复」 |
| `session-delete` 例 1 | 删除带子代理的父会话、Cancel 默认焦点、重启后父子 404、源文件不变 | `sidecar-delete-session.test.ts:9`（整树原子删除、重启、文件保留）；`session-menu.browser:266`、`:285`（确认焦点、删除后回草稿） | — | `ui-wiring`「删除对话」 |
| `session-delete` 例 2 | 独立对话删除确认显示保留目录与复制按钮、文件保留、404 | `sidecar-delete-session.test.ts:40`（保留独立目录）；`session-delete-dialog.browser:11` | — | 同上 |
| `project-delete` | 项目菜单删除、Cancel 焦点、会话移到"对话"、详情显示"对话"；重启后续聊、`projectId` 为 null、两次 run_end、源文件不变 | `sidecar-delete-project.test.ts:10`（重启保留记录与 worktree）；`project-delete.browser:12`（焦点、当前内容保留、归类） | 集成层 `sidecar-delete-project.test.ts` 第 3 例末尾：删除后重启 Sidecar、项目列表为空、再发消息、run_end 3 次、`projectId` 为 null。原先只有删除后定时任务触发，没有重启后用户续聊 | `ui-wiring`「删除项目」 |
| `titles` | 首发后行显示首句，独立标题请求完成后行与详情卡换成生成标题、API 读回 | `sidecar-titles.test.ts:7`（流上收到 `session_title`）；`session-menu.browser:359`（注入同一条 `session_title` 服务端消息，行与已打开详情卡更新） | — | 服务端消息由 `@coko/protocol` 类型约束；首发入口在 `chat`、`create-project` 等 E2E |
| `storage-paths` | 设置显示 `COKO_HOME` 与覆盖的 `COKO_CHATS_ROOT`、没有输入框；不存在的目录经原生 bridge 打开失败有提示 | `sidecar-storage-paths.test.ts:5`；`storage-card.browser:8`、`:31`；`main/open-directory.test.ts:7`（丢失目录返回 false） | — | `ui-wiring`「存储卡片」（preload → main → shell 的 IPC 只有这里走） |
| `model-picker` | 经 bridge 存两个供应商、选供应商 B、滑杆 End、API 读回模型与 high | `sidecar-thinking-level.test.ts:90`（选择写入、重启读回）；`model-picker.browser` 全部、`app.browser:490` | — | `ui-wiring`「模型选择与推理档位」（供应商仍经 preload `saveProvider` 写入，high 被接受说明档位经 IPC 原样到达） |
| `thinking-levels` | 供应商表单配置档位、`/api/models` 列出；关闭推理后只剩 off，重开表单档位仍在 | `sidecar-thinking-level.test.ts:90`（推理关闭的模型只列 off）；`thinking-levels.browser:85`、`:213`（关闭后草稿保留档位）；表单提交经 bridge 的接线在 `fetch-models.e2e` | 集成层同一例：推理关闭的模型 `GET /api/providers` 仍带已填档位。原先只断言 `/api/models`，没断言保存的目录 | `fetch-models.e2e`（表单 → bridge → Sidecar） |
| `markdown-table-resize` | 离屏表格在窗口缩放后行高与滚动容器不留空白 | `markdown-table-resize.browser:18`（明暗两例，离屏后缩放 390–1600，同一组行高与容器断言） | — | —（用到的原生能力只有 `setSize`，效果是改视口，Browser Mode 的 `page.viewport` 等价） |
| `markdown-startup` | 重载历史与切换会话时每条正文首次提交即带格式且标题字号大于段落 | `markdown-loading.browser:25` | Browser 用例原先只对首条正文比字号，改为每条正文首次提交时都记录"已格式化 + 已有样式"，切换会话那条也比 | — |
| `workbench` | 两个会话与插件、定时任务之间前进后退；设置 Escape 返回保留草稿与列表；四角裁剪 | `app.browser:689`（历史、设置不占历史、草稿、四角）、`:638`（导航项） | 同一 Browser 用例补：设置返回前后侧栏 `[data-session-id]` 顺序不变 | — |
| `conversation-search` | Shift+F10 / ContextMenu 打开菜单、End 到删除、确认 Cancel 焦点、Escape 回输入框且保留查询、Enter 打开已置顶的项目会话且不新建 | `conversation-search.browser:56`（前后空白与大小写）、`:91`（打开同一会话、不改归属、不新建）、`:292`（键盘菜单、删除确认焦点、查询保留） | — | — |
| `context` | 草稿无环；越过预警线变色；卡片五类、无指令与诊断、含模型名；Esc 回环；最窄窗口不重叠 | `sidecar-context.test.ts:94`（窗口、阈值、预警线数值）；`context-ring.browser:62`（预警色）、`:96`（五类、Esc）、`:188`（不重叠）；`new-chat.browser:39`（草稿无环） | 卡片里的当前模型名（`CurrentModelLabel`，读会话列表与设置）在 Browser 用例里没挂这两个 store，加到 `conversation-workbench-closeout.e2e` 已有的环卡断言上（`toContain('Faux')`） | `conversation-workbench-closeout.e2e:79`（真实用量 → 环 → 卡片） |

集成层补的两处断言先临时改错期望值（run_end 改 4 次、档位改成 low）确认按预期失败，再改回；Browser Mode 补的两处是把 E2E 原有断言照搬过来，没有做反向验证。

#### 验证与测量

| 命令 | 范围 | 结果 |
| --- | --- | --- |
| `lockf e2e.lock pnpm exec vitest run --project desktop-e2e`（改后全量，后台模式） | 65 个文件，138 例 | 137 通过、1 跳过（`settings` 真实凭据用例，无凭据）、0 失败；墙钟 568 秒（Vitest Duration 566.7 秒）。起步 load 22.0（1/5/15 分钟：22.00 20.20 16.22），结束 6.82，不是空闲起步 |
| 改前（引用票 08 的全量） | 78 个文件，146 例 | 145 通过、1 跳过；627 秒；起步 load 10.7 |
| `lockf … vitest run --project desktop-e2e apps/desktop/e2e/ui-wiring.e2e.test.ts` | 1 个文件，7 例 | 通过；Duration 16.9 秒（含一次启动） |
| `lockf … vitest run --project desktop-e2e … ui-wiring … conversation-workbench-closeout` | 2 个文件，13 例 | closeout 6 例通过（含新加的模型名断言）；ui-wiring 第一次因置顶按钮每行都有、严格模式命中 6 个而失败，改为在行的父容器内定位后通过 |
| `lockf … vitest run --project integration` 9 个文件（rename、pinning、archive、delete-session、delete-project、titles、storage-paths、thinking-level、context） | 31 例 | 通过 |
| `vitest run --project desktop-renderer` 14 个文件（表中引用的 Browser 用例，含改过的 `markdown-loading`、`app`） | 147 例（76 + 71） | 通过 |
| `pnpm run typecheck`、`pnpm run lint`、`pnpm run check:docs` | 全仓 | 通过；`check:docs` 482 个文件 0 问题 |
| `pnpm run format:check` | 全仓 | 只剩集成分支基线就有的 6 个文件（process-timeline.css 与 docs/ui/*.html 5 个），本票文件已格式化 |

用例数 146 → 138（删 15 例、加 7 例），文件数 78 → 65，应用启动次数少 19 次（删掉的 15 例共启动 20 次，`ui-wiring` 启动 1 次；closeout 不变）。墙钟 627 → 568 秒，但改后起步 load 22.0 高于改前的 10.7，两次不可直接比较；按审计那次的单例耗时（`2026-12-03-e2e-tests.tsv`），删掉的 15 例中 14 例通过的合计 54.8 秒，`conversation-search` 当时失败、耗时不可用，新文件 16.9 秒，同负载下预计省 40 秒左右，未在同负载下实测。

文档：`docs/subsystems/{projects,workbench,configuration,context}.md`、ADR 0020 与 0022 中指向被删文件的验证链接改指 `ui-wiring` 或对应的低层用例；`.scratch/conversation-workbench/evidence/23-closeout.md`（历史执行记录）的两个链接改为纯文本并注明已删，`.scratch/right-sidebar-session-diagnostics/spec.md` 去掉指向 `project-delete.e2e` 的写法参考。其余 `.scratch` 历史记录里以纯文本提到这些文件名的地方未改。

没有测出产品缺陷，未写 followup 笔记。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。

审查发现 `ui-wiring.e2e.test.ts` 注释里有一处 `.scratch` 引用，已改为直接列出 Browser 用例。markdown、workbench、conversation-search 这几个文件被整体删除，没有各自保留 E2E 接线，由 `ui-wiring` 的共享接线路径代表；它们是否需要单独的接线路径，留给维护者判断。
