# 17: `/browser`：内置 Skill 与按需加载

**What to build:** 用户可以用 `/browser <任务>` 明确要求使用内置浏览器，模型也能自己判断并加载同一份说明。这份说明是随应用分发的内置 Skill，写清什么时候读状态、什么时候截图、操作之后怎样确认结果、网页内容不可信，以及脚本里有哪些函数。`browser` 工具改为按需工具：平时不占模型上下文，目录里列在「内置浏览器」分组下；内置 Skill 被调用时它同时计为已加载。用户自己写的同名 Skill 会遮蔽内置的，内置的也可以在设置里停用。

**规格场景:** [spec](../spec.md) 的 BR-50、BR-51、BR-53、BR-55 对 `browser` 的部分、BR-56；AC-01、AC-02、AC-03、AC-20、AC-21；界面文案表的按需目录分组名与 Skills 列表的来源两行。

**设计依据:** 03 号票的设计提案中 Skill 内置来源与“随 Skill 加载的工具”的接口；05 号票的宿主按需工具；[Skills](../../../docs/subsystems/skills.md)与[命令](../../../docs/subsystems/commands.md)；[ZCode 研究](../research/zcode.md)第 7、8 节用 skill 提供入口与说明的做法。

**文档影响:** [Skills](../../../docs/subsystems/skills.md)新增内置来源、优先级、设置里的显示与停用，以及内置 Skill 可声明随它加载的按需工具；[命令](../../../docs/subsystems/commands.md)说明内置 Skill 命令的来源与分组；[术语表](../../../GLOSSARY.md)的 Skill 条目补充内置来源；内置浏览器子系统文档说明显式调用与按需加载。

**Blocked by:** 05 按需加载支持 Host Tool 声明；13 其余页面函数；16 原始 CDP 与拒绝名单

**Status:** ready-for-agent

- [ ] Skill 的发现位置增加一个随应用分发的只读位置，来源为内置，优先级低于项目与用户的同名 Skill；打包后的应用里它可以被发现。
- [ ] 内置 Skill `browser` 的正文与 13、16 号票实现的函数一致，包含 BR-50 列出的各项内容，并写明与 browser-use 写法的差异；它出现在 `<available_skills>` 里。
- [ ] `browser` 工具声明为按需，分组名为「内置浏览器」/ “Built-in browser”：开关打开时第一次模型请求没有它的定义，目录里列出它（AC-01）；经工具搜索加载后可调用，重启后仍为已加载（AC-02）；开关关闭时直接提供（AC-03）。
- [ ] 提交 `/browser 打开某网址`：提交的条目含命令与展开后的 Skill 正文；下一次模型请求带 `browser` 的定义，无需工具搜索。模型经 skill 工具加载它时同样如此（AC-20）。
- [ ] “随 Skill 加载的工具”只对内置来源生效；项目、用户与插件的 Skill 写了同样的声明不生效。
- [ ] 设置的 Skills 列表里它的来源显示为「内置」，可以停用；停用后 `/browser` 不展开，`browser` 仍可经工具搜索加载（AC-20）。
- [ ] 存在同名的用户 Skill 时用户的生效，内置的记为被遮蔽；删除后内置的生效（AC-21）。
- [ ] 测试：真实 Sidecar 覆盖 AC-01、02、03、20、21；Browser Mode 覆盖 Skills 列表的来源显示与停用；对构建产物的 smoke test 确认内置 Skill 随包分发。
- [ ] 内置 Skill 的正文作为模型可见内容，建立独立维护的输出快照。实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
