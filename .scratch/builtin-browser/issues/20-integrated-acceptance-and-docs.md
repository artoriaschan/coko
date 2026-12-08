# 20: 联合验收与文档同步

**What to build:** 把各票的用户可见行为放在一起验收，并把当前行为文档同步到实现状态。确认不使用浏览器的用户一切照旧、Playwright MCP 预设仍可用、Headless Run 不受影响，记录真实模型、真实钥匙串与原生层中未验证的部分。

**规格场景:** [spec](../spec.md) 的 AC-01 至 AC-44 联合复核；用户故事 1 至 53；Further Notes 的已知限制与风险。

**设计依据:** 03 号票的设计提案中的验证映射与 ADR；01、02 号票的证据。

**文档影响:** 内置浏览器子系统文档定稿并加入文档导航；[术语表](../../../GLOSSARY.md)新增内置浏览器、网页、站点、站点许可，核对 On-demand Tool 与 Skill 的修订；[工作台](../../../docs/subsystems/workbench.md)、[权限判定与审批](../../../docs/subsystems/permissions.md)、[Skills](../../../docs/subsystems/skills.md)、[命令](../../../docs/subsystems/commands.md)、[MCP](../../../docs/subsystems/mcp.md)、[上下文管理](../../../docs/subsystems/context.md)、[无界面运行](../../../docs/subsystems/headless.md)、[启动恢复与结果确认](../../../docs/subsystems/recovery.md)、[技术栈](../../../docs/TECH_STACK.md)、[架构](../../../docs/tech-stack/architecture.md)、[能力分工](../../../docs/tech-stack/agent-runtime.md)与各包的说明；03 号票的 ADR 更新实施状态。

**Blocked by:** 02 验证：Chrome cookie 解密与钥匙串授权；03 设计提案与 ADR；04 右栏 tab 支持同一种页面的多个实例；05 按需加载支持 Host Tool 声明；06 在右栏浏览一个网页；07 多个网页 tab 与新窗口；08 网页归属 Session、保持挂载与跨重启恢复；09 网页的受限行为；10 设置「浏览器」分区与清除浏览数据；11 Agent 用脚本打开网页并读取基本信息；12 Agent 读页面状态并按 id 点击、输入；13 其余页面函数；14 站点许可：首次访问询问，允许后继续；15 站点规则与各权限模式；16 原始 CDP 与拒绝名单；17 `/browser`：内置 Skill 与按需加载；18 Agent 操作时的界面；19 从 Chrome 导入登录状态

**Status:** ready-for-agent

- [x] 跨票联合场景：新会话里用 `/browser` 让 Agent 打开本机页面、读状态、填表并提交；途中出现站点审批并允许；切到另一个 Session 后原 Session 的 Agent 继续操作（AC-33 的完整场景）；重启后网页列表与登录态还在；清除浏览数据后退出登录。
- [x] AC-01 至 AC-44 逐条复核并记录各自的证据位置；各票里标注为“对应部分”的场景在这里确认合起来完整覆盖。
- [x] 不使用浏览器的用户：没有打开过浏览器页的 Session 里，模型请求、上下文用量和界面与本功能之前一致，除按需目录里多出的一个分组。
- [x] Playwright MCP 预设照常可用，与内置浏览器同时启用时两者互不影响；Headless Run、Subagent、Teammate 的行为与本功能之前一致。
- [x] 中文与英文界面下，界面文案表的每一行与实际界面一致；明暗主题与 390px 宽度下不重叠、不裁切。按 UI 调试约定静默验证，说明哪些交互未在真实指针或原生层验证。
- [x] 真实模型：用一个真实模型完成一次读页面并填表的任务，结果单独报告；没有 Key、未运行或未通过的报告为未验证。
- [x] 对构建产物执行 smoke test：打包后的应用里脚本可以执行，内置 Skill 可以被发现，网页可以加载。
- [x] 当前文档中与本功能不符的说法已改为实现后的行为；核对各票的文档改动一致；正式文档不链接任务材料；判断是否有新的长期决定需要提炼为 ADR。
- [x] 规格的已知限制与风险写入子系统文档，含 full-access 加已登录站点的风险、密码框限制拦不住什么、应用窗口关闭后不可用。
- [x] `pnpm run check:docs` 通过，并从 AGENTS.md、docs/README 到正文依次读回，核验链接与语义。
- [x] 证据按[证据模板](../../../docs/templates/evidence.md)记录；记录本地验证结果与未覆盖风险，区分已提交、已推送与未发布状态。规格状态的变更由用户确认。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-09：实施完成，关闭。证据见 [20 号验收记录](../evidence/20-integrated-acceptance.md)（AC-01 至 AC-44 逐条的证据位置与结论）。
  - 新增与修正的测试：`apps/desktop/e2e/builtin-browser-acceptance.e2e.test.ts`（跨票联合场景：新会话 `/browser`、站点审批允许一次、读状态填表提交、切到另一个 Session 时脚本继续读到变化且网页未重新加载、重启后网页列表与登录 cookie、清除浏览数据后退出登录；首跑通过）；`builtin-browser-agent.e2e.test.ts` 的截图用例按 18 号后的行为修正前提（对未选中的网页截图；收起右栏并切到另一个 Session 后对原 Session 的网页截图），把网页层隐藏改为 `display: none` 的变异下失败、还原后通过；`package-smoke.e2e.test.ts` 新增产物中 `/browser` → 脚本执行 → 网页加载并读到状态；Browser Mode 新增 Agent 操作提示与站点审批卡在 390px（中文暗色、英文亮色）下的断言（补 14、18 号票留下的未验证项）。
  - 实际执行：E2E `builtin-browser*` 6 文件、`right-panel-persistence`、`right-panel-menu`、`mcp-browser`、`skills`、`commands`、`third-party-notices` 共 12 文件 24 例通过，`package-smoke` 7 例通过，前台 0 次、Dock 0 次；集成全量 164 文件 735 例通过（1 skipped）；Browser Mode 84 文件 661 例、`ui-browser` 审批 15 例通过；`test:unit` 250 文件中 `scripts/desktop-dev-start.test.ts`（既有，待审查项）失败，`scripts/source-references.test.ts` 因 18 号票源码注释引用“用户故事 47”失败，本票改写两处注释后通过；`typecheck`、`lint`、`check:docs`（526 文件 0 问题）通过。静默 UI 调试（`COKO_E2E_BACKGROUND=1`、临时 COKO_HOME 与 userData，agent-browser 经 CDP）截图核对了加载失败页、tab 标题、更多菜单与 390px 布局，结束后进程全部关闭。界面文案表 21 行逐条对照源码，20 行一致，“窗口已关闭”的中文没有显示位置（该句只给模型）。
  - 文档：`docs/subsystems/builtin-browser.md` 新增“已知限制与风险”、更正截图前提的措辞、验证清单补联合场景与产物 smoke；`headless.md`、`recovery.md`、`context.md`、`packages/agent/README.md`（`runNested` / `judge`）与 `docs/README.md` 摘要同步；ADR 0030 implementation 改为 implemented 并追加实施证据，ADR 索引同步。其余子系统文档、术语表与包说明核对无需修改。没有新的长期决定需要立 ADR。
  - 完成依据：AC-01 至 AC-44 全部有自动化证据并通过，未发现规格不符。票面“除按需目录里多出的一个分组”比规格窄：不使用浏览器的根 Session 还多出 `tool_search`、`skill` 工具与 `<available_skills>` 的内置条目、系统提示的 `browser` 段，分别是 BR-53、BR-50、BR-39 的要求，按规格判定为一致。
  - 未验证：真实模型（仓库与 worktree 内没有测试用 Key）；真实钥匙串与真实 Chrome 数据（沿用 02、19 号证据）；真实指针与原生层；真实 `@playwright/mcp`；`desktop-release`；Windows。待审查项中的代码缺陷未修，已写入子系统文档的已知限制。规格状态未改，由用户确认。
  - 提交于 worktree 分支，未推送。

Closed: true
