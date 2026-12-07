# 20: 联合验收与文档同步

**What to build:** 把各票的用户可见行为放在一起验收，并把当前行为文档同步到实现状态。确认不使用浏览器的用户一切照旧、Playwright MCP 预设仍可用、Headless Run 不受影响，记录真实模型、真实钥匙串与原生层中未验证的部分。

**规格场景:** [spec](../spec.md) 的 AC-01 至 AC-44 联合复核；用户故事 1 至 53；Further Notes 的已知限制与风险。

**设计依据:** 03 号票的设计提案中的验证映射与 ADR；01、02 号票的证据。

**文档影响:** 内置浏览器子系统文档定稿并加入文档导航；[术语表](../../../GLOSSARY.md)新增内置浏览器、网页、站点、站点许可，核对 On-demand Tool 与 Skill 的修订；[工作台](../../../docs/subsystems/workbench.md)、[权限判定与审批](../../../docs/subsystems/permissions.md)、[Skills](../../../docs/subsystems/skills.md)、[命令](../../../docs/subsystems/commands.md)、[MCP](../../../docs/subsystems/mcp.md)、[上下文管理](../../../docs/subsystems/context.md)、[无界面运行](../../../docs/subsystems/headless.md)、[启动恢复与结果确认](../../../docs/subsystems/recovery.md)、[技术栈](../../../docs/TECH_STACK.md)、[架构](../../../docs/tech-stack/architecture.md)、[能力分工](../../../docs/tech-stack/agent-runtime.md)与各包的说明；03 号票的 ADR 更新实施状态。

**Blocked by:** 02 验证：Chrome cookie 解密与钥匙串授权；03 设计提案与 ADR；04 右栏 tab 支持同一种页面的多个实例；05 按需加载支持 Host Tool 声明；06 在右栏浏览一个网页；07 多个网页 tab 与新窗口；08 网页归属 Session、保持挂载与跨重启恢复；09 网页的受限行为；10 设置「浏览器」分区与清除浏览数据；11 Agent 用脚本打开网页并读取基本信息；12 Agent 读页面状态并按 id 点击、输入；13 其余页面函数；14 站点许可：首次访问询问，允许后继续；15 站点规则与各权限模式；16 原始 CDP 与拒绝名单；17 `/browser`：内置 Skill 与按需加载；18 Agent 操作时的界面；19 从 Chrome 导入登录状态

**Status:** ready-for-agent

- [ ] 跨票联合场景：新会话里用 `/browser` 让 Agent 打开本机页面、读状态、填表并提交；途中出现站点审批并允许；切到另一个 Session 后原 Session 的 Agent 继续操作（AC-33 的完整场景）；重启后网页列表与登录态还在；清除浏览数据后退出登录。
- [ ] AC-01 至 AC-44 逐条复核并记录各自的证据位置；各票里标注为“对应部分”的场景在这里确认合起来完整覆盖。
- [ ] 不使用浏览器的用户：没有打开过浏览器页的 Session 里，模型请求、上下文用量和界面与本功能之前一致，除按需目录里多出的一个分组。
- [ ] Playwright MCP 预设照常可用，与内置浏览器同时启用时两者互不影响；Headless Run、Subagent、Teammate 的行为与本功能之前一致。
- [ ] 中文与英文界面下，界面文案表的每一行与实际界面一致；明暗主题与 390px 宽度下不重叠、不裁切。按 UI 调试约定静默验证，说明哪些交互未在真实指针或原生层验证。
- [ ] 真实模型：用一个真实模型完成一次读页面并填表的任务，结果单独报告；没有 Key、未运行或未通过的报告为未验证。
- [ ] 对构建产物执行 smoke test：打包后的应用里脚本可以执行，内置 Skill 可以被发现，网页可以加载。
- [ ] 当前文档中与本功能不符的说法已改为实现后的行为；核对各票的文档改动一致；正式文档不链接任务材料；判断是否有新的长期决定需要提炼为 ADR。
- [ ] 规格的已知限制与风险写入子系统文档，含 full-access 加已登录站点的风险、密码框限制拦不住什么、应用窗口关闭后不可用。
- [ ] `pnpm run check:docs` 通过，并从 AGENTS.md、docs/README 到正文依次读回，核验链接与语义。
- [ ] 证据按[证据模板](../../../docs/templates/evidence.md)记录；记录本地验证结果与未覆盖风险，区分已提交、已推送与未发布状态。规格状态的变更由用户确认。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
