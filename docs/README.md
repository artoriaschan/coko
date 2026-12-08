---
kind: index
description: "Coko 技术规范、开发流程、文档维护体系和写作模板的导航。"
lifecycle: active
---

# Coko 文档

以下页面分别维护项目技术选择、开发方法和文档归属。长期有效的约定与决定由正式文档独立表达；任务讨论和进度通过 tracker 管理。

新会话按任务选择下面的正文，核对生命周期、适用范围及批准/实施状态；弃用材料先追到后继，归档材料只用于历史追溯。详细读取与同步规则见 [文档生命周期](DOCUMENT_LIFECYCLE.md)。

## 当前规范与方法

- [技术栈](TECH_STACK.md)：已选技术、精确版本、兼容性约束与首发运行环境。
- [专项技术规范](tech-stack/README.md)：项目级架构、Agent、桌面交付、界面、日志和测试约定；作为需求设计的输入，区别于当前实现说明。
- [开发与文档流程](DEVELOPMENT_WORKFLOW.md)：新版 Matt skills 的入口、阶段产物、架构设计和交付条件。
- [文档体系](DOCUMENTATION_SYSTEM.md)：文档层级、类型、路径、决策提炼、状态与归档规则。
- [文档生命周期](DOCUMENT_LIFECYCLE.md)：更新、弃用、归档、引用和入口同步，以及新会话的读取规则。
- [文档模板](templates/README.md)：生成设计、ADR、当前参考、指南和证据时使用的格式。
- [长期决定](adr/README.md)：已记录的 ADR 及其批准与实施状态。
- [术语表](../GLOSSARY.md)：领域术语的唯一定义。

- [Skills 项目配置](agents/issue-tracker.md)：本地 tracker；[分拣标签](agents/triage-labels.md)；[领域文档](agents/domain.md)。

## 当前行为

- [桌面工作台](subsystems/workbench.md)：三栏外壳与拖动宽度记忆、侧栏导航、内容区历史、设置返回与开发者开关、对话搜索、消息与思考、可调阅读宽度与左侧轮次指示器、专用工具详情与文件语法、详细过程与工具分组、三级折叠与阅读位置、历史与只读检查、主输入框、会话状态栏与 Token 用量、新对话归属与首次发送、模型生成标题、单份草稿、模型与推理档位、文件与图片附件、Artifacts 交付文件树，以及跨功能 Electron 验证。
- [内置浏览器](subsystems/builtin-browser.md)：右栏浏览器页的工具栏、地址栏规则、加载与失败状态、tab 标题，网页归属 Session、切走后保持加载与重启后恢复，持久分区与登录态、从 Chrome 导入登录状态、设置里的清除浏览数据，地址限制及主进程对网页容器的收紧，Agent 的 browser 脚本工具（注册条件、按需加载与内置 Skill `/browser`、脚本环境、函数与 page 指针、页面状态文本与按 id 点击输入的回执、页面内 JS、坐标与按键、截图、console 与对话框回执、调试会话、嵌套调用、时限、结果格式、站点许可（Browser 规则与各模式、跨站跳转、tabs.list 的遮蔽）与站点复核），Agent 操作时的工具栏提示、首次使用时展开右栏与 browser 工具卡，以及已知限制与风险（窗口关闭后不可用、full-access 加已登录站点、密码框限制的范围）。
- [项目与会话列表](subsystems/projects.md)：项目模型、Workspace 迁移、多文件夹及空白项目创建与主要目录、删除项目保留对话、根会话归属、列表交互与恢复、会话详情、长标题、置顶、菜单、重命名、移入移出项目、归档恢复、永久删除与空目录清理。

- [权限判定与审批](subsystems/permissions.md)：五档模式与工具调用的判定顺序、嵌套调用（含父调用作用域的单次允许）、权限类 browser 的站点许可与 Browser(<主机名>) 规则、自动审查的 Reviewer、审批请求的状态与条目、回答路由和审批卡。
- [启动恢复与结果确认](subsystems/recovery.md)：崩溃后被中断 Run 的判定、结果探测、待确认与继续。
- [分层配置](subsystems/configuration.md)：主数据根与只读存储路径、默认/全局/项目设置的合并（项目只收紧）、诊断与配置接口。
- [指令文件](subsystems/instructions.md)：AGENTS.md / CLAUDE.md 的发现顺序、@import、预算、注入格式与嵌套按需加载。
- [命令](subsystems/commands.md)：提示模板的发现与展开、同名优先级与诊断、命令目录接口、/ 命令菜单与命令 chip。
- [Skills](subsystems/skills.md)：Skill 的发现位置（含随应用分发的内置位置）与校验、随内置 Skill 加载的工具、<available_skills> 索引与预算、skill 工具与读取根、/<skill-name> 展开、开关与 Skills & Commands 分区。
- [会话数据诊断](subsystems/session-diagnostics.md)：开发者开关下的已加载条目、Run 与主时间线分组、实时增量、类型筛选、虚拟表格、跟随与锚定、JSON/运行时对象详情、引用与主时间线定位和瞄准。
- [上下文管理](subsystems/context.md)：系统消息的组成与环境信息、日期与会话状态的 State Update、@ File Reference 的语法、展开与上限、Session Reference 的语法、展开、上限（与 File Reference 共用额度）与范围、引用块在回退、分叉、压缩、自动审查输入与标题中的处理、文件候选接口、@ 菜单与引用 chip、输入区草稿的持久化、上下文用量的五类统计、Run 工具快照与原生声明估算及上下文环、时间裁剪、压缩、State Update 的分叉来源与 system 用量、忽略规则。
- [命令执行与子进程登记](subsystems/execution.md)：bash 的进程组执行与生命周期回调、截断工具结果落盘、子进程登记表、启动时的孤儿清理与有序关闭、已知限制。
- [外部 Hook](subsystems/hooks.md)：Hook 配置与诊断、项目 Hook 的逐条批准、matcher 与 if、执行与进程登记、PreToolUse 与判定的组合、PermissionRequest、PostToolUse 的追加上下文、UserPromptSubmit / Stop / PreCompact / Notification、continue: false 的停止、hook_run、/api/hooks 与设置分区。
- [后台任务](subsystems/jobs.md)：bash run_in_background、Job 输出（环形缓冲、日志、进度）、job_output / job_list / job_kill、完成通知、HTTP 接口、停止与重启 lost、PTY Job 与 job_input、后台任务视图。
- [定时任务](subsystems/schedules.md)：规则与 cron（时区、夏令时）、定时器与补跑、准入与跳过原因、至多一次投递与挂起、<scheduled_task> 输入与授权、四个工具、/api/schedules、桌面通知与通知设置、界面（Schedules tab、设置分区）、测试时钟。
- [子代理](subsystems/subagents.md)：定义文件与诊断、agent / agent_wait / agent_cancel、子 Session 与完整工具交集、按需加载的子会话旁路、有效权限与审批、预算汇入 Goal、并行上限与取消、后台通知、isolation worktree、重启中断与 /api/sessions/:id/agents；界面（agent 工具卡、Agents tab、审批冒泡、设置分区）。
- [Agent Teams](subsystems/teams.md)：具名 teammate 的创建与解散、send_message 的送达与排队、子代理继续对话、任务板的 compare-and-set 与认领、TaskCreated / TaskCompleted / TeammateIdle、worktree、预算归属、重启与 /api/sessions/:id/team。
- [Todo List](subsystems/todo.md)：todo_write 的校验与权限类、todo_list 条目、有未完成项时按变化送达的 State Update、dock 的待办卡与队列卡。
- [Goal](subsystems/goal.md)：goal 条目与九阶段转换、create_goal / update_goal 的授权与完成证据、Goal Round 的推进与去重、wait_jobs、稳定的 <goal> 定义与动态 State Update、<goal_round> 输入、/goal 与 /api/sessions/:id/goal、取消与重启后暂停、预算与模型价格、Goal 卡与用量界面。
- [Plan Mode](subsystems/plan-mode.md)：计划阶段（不是 Permission Mode）与 Session 计划接口、/plan 进入与退出、规划中的约束、exit_plan_mode 的提交与审阅、批准后的执行中与 State Update 提醒、complete_plan 完成报告、执行中的放弃与重新规划、<plan_mode> 与执行中的 <approved_plan> 注入、回退分叉与交接中的计划阶段、旧数据中 plan 模式的迁移、审阅卡与右栏 Plan tab。
- [Memory](subsystems/memory.md)：用户级与跟随项目归属的项目级记忆、不经审批的记忆工具与只读的子 Session 和无界面运行、每个 Run 注入的 <memory> section（声明、写入引导、来源标注）与正文层、摘要层、检索层的分层（每一级内用户手写的在前）、按 id 读取、关键词检索、近似匹配与 FTS 降级、新建时返回的相近条目、开关、/api/memories（含注入汇总）与按项目分组、带注入汇总的设置分区。
- [MCP Server 连接、工具、资源与提示模板](subsystems/mcp.md)：全局与项目 MCP Server 配置、批准摘要、运行时数据目录、连接状态与重连、工具搜索与按需加载、工具命名与权限、Provider 工具增量传输、资源工具、`/mcp__<server>__<prompt>` 命令、登记的 Secret。
- [交接](subsystems/handoff.md)：/handoff 与失败重试、trigger handoff 的摘要 Run、目标 Session（当前目录或 worktree）与权限状态、计划阶段的复制、Goal 用量、草稿与时间线行、与从此分叉的差异。
- [代码智能](subsystems/lsp.md)：语言服务器的配置来源与合并、lsp 工具的四个操作与结果格式、权限与脱敏、进程生命周期与失败、/api/lsp 与 lsp_update、设置 → 代码智能分区与工具卡。
- [插件](subsystems/plugins.md)：清单与诊断、目录与 git 来源的安装与复制、相对主根路径与移动兼容、digest 与批准、启用 / 禁用 / 更新 / 卸载、贡献的命名空间与加载时机、/api/plugins、与项目资源的区别、设置中的插件分区与批准对话框。
- [Worktree](subsystems/worktrees.md)：.coko-worktrees/<name> 与分支 coko/<name> 的创建、基础分支与首次发送回滚、会话绑定与固定的工作目录、宿主执行的 git、项目本地分支与创建检出、全局分支前缀、移除的 busy / dirty 检查与只读会话、HTTP 接口与会话只读提示。
- [追踪、审计、导出与评测](subsystems/tracing.md)：model_request 逐请求记录与上下文脱敏快照、每个 Run 的追踪（工具耗时、审批等待、Hook 归属）、审计序列、/api/sessions/:id/{trace,audit,export}、ndjson 导出与标题栏 JSONL 下载、loadExport 回放、对话标题栏轨迹视图与工具调用定位、tests/evals 的用例格式、报告与真实模式。
- [无界面运行](subsystems/headless.md)：headless 入口的参数、装配与输出（text / json / stream-json）、退出码与信号、审批自动拒绝（by headless）、--provider-config 与密钥变量、日志与已知限制。
- [安装包、自动更新与发布构建](subsystems/delivery.md)：开发运行的 watch 与重启、应用菜单与关闭路由、ZIP / DMG makers 与 make、构建期更新源与 UpdateCoordinator、设置 → 关于、发布构建与测试构建的差异、两类 E2E 入口。
- [@coko/agent](../packages/agent/README.md)：运行时入口、工具契约、工具调度与执行记录。

当前行为文档随实际实现逐步建立。尚不存在的架构、子系统或接口页面不作为可用资料列入导航。
