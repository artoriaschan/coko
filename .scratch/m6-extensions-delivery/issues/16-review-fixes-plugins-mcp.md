# 16: M6 评审修复（插件批准与 MCP 认证）

**Blocked by:** 01–14（均已合入）

**Status:** ready-for-agent

输入：[Spec 评审](../review-spec.md)（H3、J1、J2 与"未能确认"的两项）与 [Standards 评审](../review-standards.md)（H2 的两个 MCP 用例、J2、J3、J4、J7、J8）。两份评审于 2026-12-03 对照 main `e781e397` 写成，都只读代码、没有运行测试：标为竞态的项（Standards J4）先用测试复现，复现不了的在本票 Comments 写明实际观察，不按推断修改。各票 Comments 中 Lead 已接受的偏离不要回退。

每项（纯文档除外）先写能捕获它的失败测试并确认先红，**每完成一项就提交**。涉及批准范围或允许规则的项附对手用例。测试的选择与结果的写法按 [测试约定](../../../docs/tech-stack/testing.md)。

**Write scope:** `packages/agent/src/extensions/plugins/`、`packages/agent/src/extensions/mcp/`、`packages/protocol/src/plugins.ts`、`apps/server/src/application/plugins.ts`、`apps/server/src/application/lsp.ts`（只限插件变更的监听器）、`apps/server/src/application/context/mcp.ts`、`apps/desktop/src/renderer/features/settings/plugin-approval-dialog.tsx` 及其测试、`packages/i18n/src/dictionaries/domains/plugins.ts`、`tests/integration/` 中 plugins 与 mcp 相关文件、`tests/fixtures/mcp/`、`docs/subsystems/{plugins,mcp}.md`、ADR 0017。不改 `apps/server/src/headless/`、`packages/agent/src/policy/`、`apps/server/src/application/{goals,subagents,teams}.ts`（票 15、17 的范围）。改界面前读 [界面约定](../../../docs/tech-stack/ui.md)。

必须修复（按优先级）：

1. **批准内容缺语言服务器的环境变量（Spec H3）。** 可执行声明中的 LSP Server 带环境键，协议、清单解析与批准对话框各一处。用例：`manifest.test.ts` 表驱动加一行；对话框的 Browser Mode 用例断言环境键出现。
2. **插件 MCP Server 的登记名会撞名（Standards J2）。** 登记名到（插件，Server）的映射可逆，或跨插件同名时两者都不加载并给出诊断；另一个插件不能借名字继承已保存的允许规则。对手用例：插件 `a` 的 `b-c` 与插件 `a-b` 的 `c`。
3. **取快照后卸载或禁用，Server 仍被启动一次（Standards J4）。** 建立连接前按当前的插件快照再核对一次，或让插件变更与"取快照并连接"串行。
4. **插件端口的监听器契约（Standards J3）。** 端口写明监听器可以返回 Promise 且提供方等待它，去掉两处强转；LSP 的监听器返回它的收敛过程，卸载等语言服务器进程退出后再删目录。
5. **路径边界判断的四份副本（Standards J8）。** 改用 `pathContains`；需要"严格在内"的地方显式排除根本身。
6. **插件更新不是原子的（Standards J7）。** 两次改名之间进程退出时，已批准的旧版本能在下次启动时找回。用例覆盖更新中断。
7. **"不重连"的测试靠真实时间窗口（Standards H2 的两个 MCP 用例）。** 单测用模拟时钟推进到超过退避总和；集成用例不再固定占用 10 秒。

裁决的 judgement 项（按地图的常设指示采用评审的推荐，用户没有逐条确认；实施前用户可以改）：

- **批准对话框显示的字段（Spec J1）**：显示 env 的键和值、`cwd` 与 `headers`，与项目 MCP 的批准视图一致。插件的 MCP Server 不能引用 Secret，这些值都是字面量。
- **digest 不覆盖被执行的插件文件（Spec J2）**：digest 加入安装目录中全部文件的内容，更新只换脚本时回到 needs-approval；Skill 正文同样计入。这一项改变 ADR 0017 已记录的批准范围，**动手前先由用户确认**，确认后增补 ADR 0017 并同步 plugins.md；用户不同意时改为把这一限制写进 plugins.md 与 ADR 0017 的后果。

先核实、再决定是否修改：

- **HTTP MCP 的 401 只出现在 GET 流上时是否先进入退避重连。** 补一个对 GET 回 401、对 POST 正常的夹具，观察状态是否直接为 auth-required；先进入 failed 并安排重连的话按规格修正。
- **模型能否经本机 HTTP 自行批准插件。** `POST /api/plugins/:name/approve` 靠 Sidecar 的认证与 Host / Origin 围栏保护。核实 full-access 下模型的 bash 命令能否拿到认证凭据（凭据的存放位置、是否出现在子进程环境或可读文件中）；能拿到的话在本票 Comments 写明路径并报告 Lead，不在本票内自行设计修复。

已核实、不需要修改：Hook 进程的环境经 `HOST_ENV_EXCLUSIONS` 过滤（`apps/server/src/adapters/hook-runner.ts`），其中 `/^COKO_/` 覆盖 `COKO_SECRET_*` 与 `COKO_CREDENTIAL_*`（Spec 评审"未能确认"的第 4 项）。

完成时：两份评审文件末尾追加"处理结果"（编号 → 处理 → 测试），同步 plugins.md、mcp.md 与 ADR 0017 的实施记录。完成前合并 main，运行 `typecheck`、`lint`、`format:check`、`check:docs`（逐项退出码 0）。

## Comments
