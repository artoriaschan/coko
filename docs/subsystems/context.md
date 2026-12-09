---
kind: reference
description: "当前的上下文管理契约：系统消息的组成与环境信息、日期 State Update、@ File Reference 的语法、展开与上限、Read 拒绝规则、@session:<id> Session Reference 的语法、展开、上限（与 File Reference 共用额度）与范围、引用块在回退、分叉、压缩、自动审查输入与标题中的处理、文件候选接口、@ 菜单（文件组与会话组）、草稿中的引用节点与引用 chip、输入区草稿的持久化，上下文用量（估算、阈值、接口与上下文环）、时间裁剪、压缩（自动、溢出、/compact、熔断、摘要结构、回退与分叉、界面），以及内置遍历与 ripgrep 共同的忽略来源。修改系统消息、环境信息、引用展开、文件候选、composer、用量、裁剪与压缩或 walk / grep / find 的忽略规则前查阅。"
lifecycle: active
---

# 上下文管理

本文说明 Coko 当前如何把用户显式引用的文件与同一 Project 的其他会话放进模型上下文、输入区草稿如何保存、上下文用量如何估算与显示、较旧的工具输出何时被裁剪，以及文件遍历遵守哪些忽略来源。目前覆盖环境信息、[File Reference](../../GLOSSARY.md)、[Session Reference](#session-reference)、草稿持久化、上下文用量、时间裁剪、压缩与忽略规则。命令展开排在 File Reference 之前，见 [命令](commands.md)；规则的判定见 [权限判定与审批](permissions.md)。

## State Update

当前日期通过对话历史中的状态快照送达；Todo List、Goal 进度、teammate 的团队状态与执行中的计划也从 system section 移到这些 State Update 中。每个带新输入的 Run（submit、goal、schedule、subagent）开始时，运行时读取上下文贡献的 `stateValues`，在替换登记 Secret 与 Credential 明文后，与有效上下文中同名最近一次已送达的值比较。变化才发送；从未存在的空值不发送；已送达的值变为空时发送一次清空。状态或条目读取失败记 warn，本次不发送，Run 继续。

同次送达按 `date` → `goal` → `todo_list` → `team` → `on_demand_tools` → `plan` 排序。`plan` 只对根 Session 给值：计划阶段为执行中时为 `{ planId, revision, title }`，渲染为有未完成的已批准计划、完成后调用 `complete_plan` 的提醒，否则为 null（送达过时清空一次）；批准所在的 Run 不额外送达，见 [Plan Mode](plan-mode.md#注入)。`date` 的值为 `{ date: "YYYY-MM-DD", weekday: "Thursday" }`，按 Sidecar 的 ClockPort 与环境 section 相同的 IANA 时区计算本地日期和英文星期。根 Session、子代理与 teammate 的首个 Run 都会收到；同日不重发，跨当地午夜后的下一 Run 才更新。Run 内跨午夜不在中途送达，自动或溢出压缩后的重新判定除外。

块排在该 Run 的第一条 user message 最前，先于宿主通知与输入。每块按顺序前置 `state_update` v2 `{ name, value }` 条目（v2 增加 name `plan`，v1 原样迁移），值为 null 表示清空。配对只认同一 Run 中条目之后第一条 user message 开头、名称相符的对应块，command 等非消息条目不会打断配对。条目已保存而消息未保存，或压缩切点移除了前置条目时，不算已送达；回退同样让无效配对失效，下次重新发送当前状态。

continue 在 Run 开始时同样比较当前状态。有变化时先提交 `state_update` 条目，再以只含这些块的 user message 发起请求；这既适用于暂停前以工具结果结尾，也适用于以 user message 结尾的上下文。没有变化时不新增消息或状态条目，沿用原有 continue 路径。纯状态消息不授予用户权限，也不唤醒 waiting-input 的 Goal；真正的用户输入仍按原有规则处理。

时间线不显示 state_update 条目，配对块不进入用户气泡，只有块的消息没有气泡。用户输入和工具输出中的同名标签保持原样，不会产生来源记录。Checkpoint 列表与回退、分叉返回的输入文本同样去掉有来源配对的块；只含 State Update 的消息不是 Checkpoint，用户伪造的同名文本保留。宿主输入集合 `HOST_INPUT_KINDS` 包含 State Update，使只含块的消息不授予 Goal 用户输入权限；状态消息不作为未送达的追加指令退回输入区。retry、手动 compact 和 handoff 开始时不读新状态，重试保留原请求上下文。

同一 Run 内自动或溢出压缩成功后，按压缩后的有效上下文重新比较当前状态。在下一次模型请求之前依次提交需要补发的 `state_update` 条目和只含块的 user message，并将消息追加到运行时上下文；不经 Steering 队列。补发消息提交失败时按 `commit_failed` 停止，不发送未保存的状态；之后请求失败的 retry 仍重放已经保存的补发消息。手动 compact 不补发，之后的 Run 再按当前状态判断。

分叉按助手包含边界或用户之前边界复制消息时，同时复制有效上下文中与这些消息配对的 `state_update`，保持原顺序；目标消息被排除、未配对或已被压缩移出的更新不复制。新 Session 的领域 Goal、Todo List 不继承，首个 Run 会对照复制的快照送达一次清空；未变化的日期不重复发送。快照只证明模型收到过的值，不成为新 Session 的领域事实。

原始会话诊断按已加载条目的类型动态筛选，自动包括新 kind。导出和 headless stream-json 照常输出原始条目。旧应用的 payload 注册表不认识新 kind 时会跳过该条目并报告 invalid entry，保留 seq 空缺，库本身不被隔离；其后 user message 仍保留，旧时间线可能显示包装块，因此降级不提供隐藏快照的保证。

MCP 工具与声明为按需的 Host Tool 默认按需加载；关闭「按需加载工具」时直接提供全部定义。按需加载开启且根 Session 的按需目录非空时，`on_demand_tools` 的值记录排序后的已公告工具名。首次正文按分组（MCP Server 或宿主声明的分组）展示名字与首句说明；之后只列 `Added` 与 `Removed`，名单不变不发。公告名单仅从有效上下文中已配对的条目派生，不另存可变副本。对话回退或压缩之后重发完整目录，即使切点之前仍保留旧公告；纯文件回退不产生对话边界，不触发重发。目录与搜索使用同一 Run 开始时的工具快照：Run 进行中连接或重连的工具到下一 Run 才进入目录，子代理与 Teammate 没有该项。

目录不含 schema，预算为 5000 token 与当前模型窗口 2.5% 的较小值；中日韩字符按 1 token、其余按 chars/4 估算。说明从首句最多 60 字开始，超预算时统一缩短到最少 24 字，再依次将最长的组改为只列名称、只列分组与工具数；原说明不足 24 字时保留原文。读取或渲染失败只记 warn，本次不发送更新，Run 继续。加载事实另存 `tool_load`，不依赖 State Update 或搜索结果文字，工具用量只计本次实际提供的定义。当前行为见 [MCP 的工具搜索](mcp.md#工具搜索与按需加载)。


## 结构入口

| 位置 | 职责 |
| --- | --- |
| `apps/server/src/application/context/environment.ts`、`date.ts`、`types.ts` | 稳定环境 section、按 Sidecar 时钟计算日期的 State Update；作用域中的模型与 Project 附加文件夹 |
| `packages/protocol/src/reference-tokens.ts` | `parseFileReferences`、`formatFileReferenceToken`：`@path` / `@"path"` 的语法；`parseSessionReferences`、`withSessionReferenceTitles`：`@session:<id>` 的语法与显示为 `@标题` 的替换。Sidecar 与 renderer 共用这一份 |
| `packages/protocol/src/files.ts` | 两种引用块开标签的生成与识别：`formatFileReferenceOpen` / `fileReferencePath`、`formatSessionReferenceOpen` / `sessionReference`。展开、回退、压缩摘要请求、自动审查输入与时间线都用这一份识别 |
| `packages/agent/src/context/references/expand.ts` | `expandFileReferences`：读取、截断、上限与说明文本（`FILE_REFERENCE_NOTES`、`SESSION_REFERENCE_NOTES`），生成 `<file_reference>` 块；同一循环经 `resolveSession` 生成 `<session_reference>` 块；`redact` 选项在转义与截断之前替换登记明文 |
| `packages/agent/src/context/references/session.ts` | `sessionTranscript`（被引用会话的条目 → 文字记录与截断）、`sessionReferenceBlock` |
| `packages/agent/src/entries/host-input.ts` | `HOST_BLOCK_TAGS`：宿主块标签的唯一清单，基础提示据此列出宿主块，Session Reference 的记录据此去掉被引用会话里的宿主块 |
| `packages/agent/src/context/references/search.ts` | `searchWorkspaceFiles`：@ 菜单的候选（复用 `tools/builtin/walk.ts`） |
| `packages/protocol/src/files.ts` | 块的开标签（`formatFileReferenceOpen`、识别函数 `fileReferencePath`）、`WorkspaceFilesResponse`、`filePaths` |
| `apps/server/src/application/context/references.ts` | 引用贡献的 `expandInput`（读取 `ContextScope.permissionRules`）；Session Reference 的范围判定与条目读取（`ContextScope.projectId`） |
| `apps/server/src/http/routes/files.ts` | `GET /api/workspaces/:id/files` |
| `packages/ui/src/composer/file-reference-node.ts` | composer 的 File Reference 节点 |
| `packages/ui/src/composer/session-reference-node.ts` | composer 的 Session Reference 节点 |
| `apps/desktop/src/renderer/features/conversation/file-menu.tsx` | @ 菜单：文件组与会话组 |
| `apps/desktop/src/renderer/stores/draft-store.ts`、`features/conversation/composer.tsx` | 草稿的存储与载入 |
| `apps/desktop/src/renderer/features/conversation/timeline.ts`、`timeline-view.tsx` | 用户消息的引用 chip |
| `packages/agent/src/context/usage/` | `contextBudget`（有效窗口、阈值、预警线）、`estimateContextTokens` / `estimateMessageChars`、`trimOldToolResults` |
| `packages/agent/src/tools/builtin/walk.ts` | `walkTree` 与 `globalExcludesFile`：内置 grep / find 与 @ 文件候选共用的遍历与忽略来源 |
| `packages/protocol/src/context.ts`、`instructions.ts` | `ContextUsageResponse`、`contextUsageLevel`、`contextUsagePercent`、`contextPaths`；已加载指令文件 `LoadedInstructionFile` |
| `apps/server/src/application/context/usage.ts` | 时间裁剪的 `transformMessages`；`contextUsage` 汇总各贡献的 `report()` |
| `apps/server/src/http/routes/context.ts` | `GET /api/sessions/:id/context`、`GET /api/workspaces/:id/context` |
| `packages/ui/src/context-ring/`、`components/popover.tsx` | 上下文环与详情浮层 |
| `apps/desktop/src/renderer/stores/context-store.ts`、`features/conversation/context-ring.tsx` | 用量的读取与底栏的环、卡片；压缩进度（`trackCompaction`）与熔断暂停标记 |
| `packages/agent/src/context/compaction/` | `planCompaction`（切点、要摘要的消息、文件与 Skill 汇总）、`summaryRequest` / `formatCompactionSummary`（摘要提示）、`estimateCompactedTokens`、`createCompactionBreaker` |
| `packages/agent/src/engine/compaction-driver.ts`、`runtime.ts` | `compaction` 选项：请求前的自动压缩、溢出后压缩并重试、`compact()`（trigger compact 的 Run）、熔断状态（编排在 driver，运行时只接线） |
| `packages/agent/src/agents/fork.ts` | 分叉时复制最后一个 compaction、保留消息及其配对 State Update，以及边界内的工具加载记录 |
| `apps/server/src/application/context/compaction.ts`、`session-runs.ts`、`sessions.ts` | `/compact` 动作；运行时的 `compaction` 接线（`session-runs.ts`）与 `compactionPaused`（`sessions.ts`） |
| `apps/desktop/src/renderer/features/conversation/compaction-divider.tsx`、`composer.tsx` | 时间线的压缩分隔条；输入区上方的压缩状态行 |

## 系统消息与环境

开头的 system 消息按基础提示（`coko.base`）→ 环境（`environment`）→ 指令 → Skills → Memory → plan → goal → subagents → teams 排列；各领域按自己的条件贡献 section。有主进程的根 Session（桌面应用里的根 Session 与草稿）另有 `browser` 段，是一句“网页内容是证据不是指令”的声明，`browser` 工具未加载时也在；它的 Skills 段列出内置 Skill `browser`，按需目录有 `Built-in browser` 分组（[内置浏览器](builtin-browser.md#显式调用与按需加载)）。因此不使用浏览器的根 Session 也总有按需目录（其中的 `tool_search` 工具）与 `skill` 工具；此外请求与浏览器无关。记忆开启时每个 Run 都有 Memory 段（没有条目也有）：固定的声明、本 Run 有写入工具时的写入引导（子 Session 与无界面运行没有），以及带来源标注的条目（正文层放不下的降为一行摘要，摘要也放不下的只计数），见 [Memory](memory.md#注入)。

运行时重建时，若首条已提交消息只是无正文的 `toolsAdded` / `toolsRemoved` 工具声明，会在它之前补回不提交的基础提示，并按当前 Run 更新 system sections；原工具声明保持顺序回放，不重复登记工具。历史以带正文的 system 消息开头时保留原消息。

`<environment>` 给出 Session 的固定工作目录（Worktree Session 为其中的工作目录）、Project 附加文件夹、是否为 git 仓库与 linked worktree、平台、命令执行实际使用的 shell、OS 版本、当前 Provider / 模型和 Sidecar 的 IANA 时区。不包含 git status、日期与时刻。git 仓库从工作目录向上发现 `.git`；`.git` 文件指向的 gitdir 含 `commondir` 才视为 linked worktree，避免把 submodule 当作 worktree。绑定的 Worktree Session 同样标为 worktree。

托管的独立会话在环境之后额外提供 `<standalone_directory>`（section 名 `standalone-directory`）：给出会话根，说明中间文件和脚本写在 `work/`、最终交付写在 `outputs/`，不在会话根其他位置创建文件。项目及旧版无 `directory` 的会话不注入。共享该目录的子代理、分叉和当前目录交接保留相同约定。

环境每个 Run 开始按当前作用域生成，未改变环境与模型时逐字稳定；更换模型后下一次 Run 使用新模型标识。子 Session 继承根 Session 所属 Project 的附加文件夹。还没有 Session 的草稿上下文接口使用 Workspace 与其 Project、缺省模型；会话的用量接口使用当前模型与实际工作目录。环境 section 与其他 system section 一起计入上下文用量的 `system` 分项。

每次请求的完整系统提示词、消息和有效工具目录另外记录为脱敏请求快照，见[逐请求记录](tracing.md#逐请求记录)。它属于 `model_request` 执行记录，不是模型消息，不会作为新上下文回灌；Fork 与 Handoff 不复制该记录。

轨迹列表把基础 system 正文与 `coko.base` 单独显示为初始系统提示词；其他 system sections 和实际送达的 State Update 包装块作为上下文分别展示在用户输入之后。它只是查看方式，实际请求仍按上述 system sections 与消息组合发送；圆点请求详情保留完整原始快照。没有记录的历史提示词不会从当前配置重建，见[轨迹界面](tracing.md#界面)。

## File Reference

### 语法

- `@path` 或 `@"path with space"`。`@` 必须在开头或空白之后，所以 `user@example.com`、`(@a.ts)`、`看看@a.ts` 都不是引用。
- 未加引号的路径在空白或中文全角标点（，。；：！？、）】」』》）处结束，结尾的 `. , ; : ! ? ' " ) ] } >` 不属于路径。加引号的路径原样保留。
- 路径相对 Workspace；也接受绝对路径与 `~/`。以 `/` 结尾或指向目录时按目录处理。
- 不存在的路径不产生块，`@someone` 这类提及原样留在文本中。同一个文件（按真实路径）只附一次。
- 未加引号、以 `session:` 开头的 token 保留给 [Session Reference](#session-reference)，不作为路径解析；加引号的 `@"session:x"` 仍是路径。从 @ 菜单选中的路径以 `session:` 开头时，节点序列化为加引号的形式。

### 展开

提交的文本、Run 进行中的追加指令、首次发送的文本与无界面运行的提示词经同一个上下文装配展开，顺序是命令、File Reference（[Session Reference](#session-reference) 在同一步骤），所以模板展开后的文本中的引用同样生效。每个引用在同一条 user message 中追加一个文本块，块以 `<file_reference path="…">` 开头、`</file_reference>` 结尾；展开结果中原文在引用块之前；没有引用时，输入展开只产生原文。Run 开始送达的 State Update 仍按上文规则前置，所以实际 user message 可以先有状态块，再有原文与引用块。引用块不是独立的条目 kind。块中已登记 Secret 与 Credential 的明文在生成时替换为标记（见 [按值脱敏](mcp.md#secret-的来源)），用户自己写的原文不变。替换先于转义与截断：开标签中的路径在按 XML 属性转义之前替换，文件内容在按行数与字节截断之前替换，所以带 `&`、`<` 的明文与被截断边界切开的明文（含跨行的）都不会留下可辨认的部分。

| 情形 | 块的内容 |
| --- | --- |
| Workspace 内的文件 | 文件内容，按 read 截断：2000 行或 50KB，截断时注明显示的行与 `offset` |
| Workspace 内的目录 | ls 式列表：按名字排序、目录带 `/`，最多 200 项（注明未显示的数量）；被拒绝的项不列出并注明数量 |
| Read 拒绝规则覆盖 | `[Not attached: denied by permission rules.]` |
| Workspace 外（含经符号链接指向外部） | `[Not attached: the path is outside the Workspace.]` |
| 二进制（开头 8000 字节中有 NUL） | `[Not attached: binary file.]` |
| 第 11 个及之后的引用（与 Session Reference 合计） | `[Not attached: at most 10 file references per message.]` |
| 合计内容已达 200KB（与 Session Reference 合计） | `[Not attached: file references in this message exceed 200KB in total.]`；接近上限的那个文件按剩余额度截断 |

开标签的 path：Workspace 内为相对路径（`/` 分隔，目录以 `/` 结尾），其外为输入的原文；按 XML 属性转义 `& " < >`。

### 权限

用户显式引用视为对该文件的读取授权：询问规则与模式不适用，Read 拒绝规则仍生效。生效的规则与运行时判定相同（Session、全局、Workspace 与 project 作用域），在展开时取用，由 SessionService 经 `ContextScope.permissionRules` 给出。不带内容的 Read 拒绝规则拒绝全部引用；带内容的按路径模式，对解析后的路径与真实路径都判定。

### 日志

Sidecar 记 `file references attached`：引用数、各状态的数量与截断数，不记路径与内容。

## Session Reference

用户消息中以 `@session:<id>` 指向同一 Project 内另一个 Session，提交时附上那次会话的文字记录（[术语](../../GLOSSARY.md)）。不发额外的模型请求，请求体不加字段。引用可以手写、粘贴，或从 `@` 菜单的会话组选择（见 [界面](#界面)）；Sidecar 的展开与范围判定、`@` 菜单的会话候选、草稿中的会话 chip 与时间线的会话 chip 已实现。

### 语法

- `@session:<id>`，`<id>` 为 Session 的 id。词首与结尾规则与 File Reference 相同：`@` 必须在开头或空白之后，id 在空白或中文全角标点处结束，结尾的 `. , ; : ! ? ' " ) ] } >` 不属于 id。没有 id 的 `@session:` 不是引用。
- 同一个会话在一条消息里只附一次。
- id 不存在或会话已删除时不产生块，文本原样保留，提交照常被接受。

### 展开

与 File Reference 在同一个展开步骤、同样的入口（提交的文本、Run 进行中的追加指令、首次发送、无界面运行的提示词），位于命令展开之后；首次发送按新建 Session 所属的 Project 判定范围。文件引用与会话引用按在文本中出现的顺序处理，每个引用在同一条 user message 中追加一个文本块，原文在引用块之前。块以 `<session_reference id="…" title="…">` 开头、`</session_reference>` 结尾；`title` 是展开那一刻被引用会话的标题，`id` 与 `title` 按 XML 属性转义 `& " < >`。块不是独立的条目 kind，不新增条目版本。块中已登记 Secret 与 Credential 的明文在生成时替换为标记，与 File Reference 的块相同：标题在转义之前替换，记录逐条在截断之前替换；用户自己输入的原文不变。基础提示的宿主块清单列出 `<session_reference>`（与 `<file_reference>` 并列）。

记录取被引用会话有效上下文（回退与压缩都已应用）中已提交的条目，各条以空行分隔：

- 有有效的 Compaction 时，以 `[Summary of the earlier conversation]: ` 加摘要打头，摘要之前的消息不出现。
- 用户消息以 `[User]: ` 标出，只取用户提交的文本。宿主块与图片不进入记录：State Update、File Reference 与 Session Reference 的块、附件块，以及后台任务的完成通知（含内联的任务输出）、后台子代理的结束通知、团队消息与 Hook 追加的上下文；只剩宿主块的消息不出现。定时任务的提示词（`<scheduled_task>`）与 Goal Round 的继续提示（`<goal_round>`）是文本输入，按原样进入。宿主块按文本块开头的标签识别（清单为 `HOST_BLOCK_TAGS`，另加附件块），不核对前置条目：被引用会话里用户自己输入的、以这些标签开头的文本同样不进入记录。
- 由命令展开而来的用户消息取原始调用 `/name 参数`：紧邻其前、属于同一 Run 的 `command` 条目给出名字与参数，与回退恢复原始调用的判定相同。
- 助手消息以 `[Assistant]: ` 标出，只取文字回复；思考、工具调用与工具结果不进入记录，没有文字的助手消息不出现。
- 记录中的 `@session:<id>` 与 `@path` 是文本，不再展开。
- 被引用会话正在运行时只取已提交的条目，不等待。
- 没有任何可附内容时块中为 `[No messages in this session.]`。

说话方标记与 [摘要请求](#摘要请求) 的对话序列化一致。

### 上限

单个会话引用的记录不超过 50KB（UTF-8 字节，与单个文件相同）。超出时保留摘要与最近的消息，从摘要之后最早的消息开始省略，并在省略处写 `[N earlier messages omitted to fit the session reference limit]`。摘要自身放不下时截断摘要（保留开头），后跟 `[Summary truncated to fit the session reference limit]`；最近的一条消息自身放不下时保留它的结尾，说话方标记之后先写一行 `[Earlier part of this message omitted to fit the session reference limit]`，再接保留的部分。

会话引用与 File Reference 在同一个循环中按出现顺序计入每条消息 10 个的数量与合计 200KB 的额度；超出数量时块中为 `[Not attached: at most 10 references per message.]`，合计额度用尽时为 `[Not attached: references in this message exceed 200KB in total.]`，接近合计上限的那个会话引用按剩余额度截断。剩余额度放不下完整记录、又不足 200 字节（截断说明行的预留）时同样附合计额度的说明，不附只有省略说明的块，附上的内容合计不超过 200KB。只附说明的块（含范围之外的）计入数量，不计入字节额度。File Reference 的说明文本不变（见上文表格）。

### 范围

范围在展开时由 Sidecar 判定，不依赖界面的过滤。当前会话的 Project 取自 `ContextScope.projectId`（根 Session 所属的 Project）。无界面运行（`coko -p`）创建的会话不属于任何 Project，按独立对话处理：它可以引用的是所有不属于任何 Project 的根 Session（不限于同一个 Workspace），引用不到项目内的会话。

| 情形 | 块的内容 |
| --- | --- |
| 与当前会话同一 Project 的根 Session（含 Worktree Session 与已归档的）；当前会话不属于任何 Project 时，其他同样不属于任何 Project 的根 Session | 文字记录 |
| 属于另一个 Project，或一方是独立对话而另一方不是 | `[Not attached: the session does not belong to the current project.]` |
| 当前会话自己、子代理的会话 | `[Not attached: this session cannot be referenced.]` |
| id 不存在或会话已删除 | 不产生块 |

只附说明的块同样带标题，块中没有对方的任何内容。

### 回退、分叉、压缩与标题

File Reference 与 Session Reference 的块在以下位置同样对待：

- **Checkpoint 列表与回退、分叉返回的输入文本** 不含引用块，只有用户当时输入的文本；由命令展开的消息仍返回原始调用 `/name 参数`（见 [命令](commands.md)）。第一个文本块是用户输入的文本，其后以 `<file_reference path="` 或 `<session_reference id="` 开头的文本块不返回。回到输入区的 `@path` 与 `@session:<id>` 再次提交时重新展开，附上的是再次提交那一刻的内容。
- **分叉** 复制的用户消息保留已附上的块，不重新读取被引用的会话。交接不复制消息，见 [交接](handoff.md)。
- **压缩摘要请求** 把会话引用块缩为一行 `[session reference attached: <title>]`（见 [摘要请求](#摘要请求)）；已保存的消息不变。
- **自动审查的输入** 把会话引用块缩为同样的一行：被引用会话的记录（其中的助手正文、压缩摘要等）不是用户在当前会话中输入的，不进入 `user_authorization`，Reviewer 只知道附了哪个会话。File Reference 块在审查输入中原样保留。见 [自动审查](permissions.md)。
- **首条消息的标题** 把 `@session:<id>` 显示为 `@<被引用会话的标题>`，见 [首条消息的标题](workbench.md#首条消息的标题)。

### 日志

`file references attached` 另带 `sessions`：会话引用的数量、各状态（`attached`、`out-of-project`、`not-referable`、`skipped`）的数量与截断数，不记会话 id、标题与内容。

## 文件候选接口

`GET /api/workspaces/:id/files?query=&limit=` → `{ files: { path, kind: 'file' | 'directory' }[] }`。

- 遍历与内置 find / grep 相同，遵守下文 [忽略规则](#忽略规则)；只看前 20 000 项。
- 匹配不区分大小写，档位依次为路径前缀、文件名前缀、包含、子序列；同档按深度、再按路径排序。空查询按深度列出。以 `/` 结尾的查询列出该目录之下的项，不含目录本身。
- `limit` 为 1–50，缺省 50；不合法时 400，Workspace 不存在时 404。结果不按 Read 拒绝规则过滤（引用时才判定）。

## 界面

- **@ 菜单**：在词首（开头或空白之后）输入 `@` 时打开，查询为 `@` 之后、光标之前的非空白文本。一个列表两组，文件组在前、会话组在后，同一段查询同时过滤两组；没有匹配的组不显示，两组都没有匹配时菜单不出现。键盘、Esc、输入法与定位规则与 / 命令菜单相同（见 [命令](commands.md#界面)）。
  - **文件组**：每次查询变化向 Sidecar 请求候选，新结果到达前先显示上一次结果中按子序列匹配的项。Enter 或指针选择插入 File Reference 节点并跟一个空格；目录上按 Tab 把 token 替换为 `@目录/` 并继续列出其中的项。没有 Workspace（未选 Project 的新对话草稿）时没有文件组。
  - **会话组**：候选取自界面已持有的会话列表，不请求 Sidecar。范围与当前会话相同：项目内的会话只列同一 Project 的会话（含 Worktree Session），独立对话只列其他独立对话，新对话草稿按草稿所选的 Project；当前会话与已归档的会话不出现，会话列表本身不含子 Session。按最近更新时间从新到旧：空查询显示 5 个；有查询时按标题匹配（不区分大小写，前缀在前、包含在后），最多 20 个；没有标题的会话以“未命名”显示并参与匹配。条目显示标题与最近活动时间（与侧栏相同的相对时间），标题放不下时截断、时间保持完整。Enter、Tab 或指针选择插入 Session Reference 节点并跟一个空格。会话候选是同步的、文件候选是异步的：有查询时，会话组在这次查询的文件请求结束（成功、失败或无匹配）之后才显示，文件组先以上一次的结果显示出条目时同时显示，所以菜单不会在文件结果未知时只以会话组打开；空查询与没有 Workspace 时会话组立即显示。文件请求失败或没有匹配时菜单只有会话组，此时 Enter 选中匹配标题的会话。
- **File Reference 节点**：token 模式的文本节点，以小号链接色 chip 显示，作为整体选中与删除，不能在其中输入。文本即序列化形式 `@path`（含空白、全角标点或会被当作结尾标点的字符时为 `@"path"`），因此提交的文本就是 Sidecar 解析的语法。
- **Session Reference 节点**：行内的原子节点（Lexical DecoratorNode，不可编辑），以与 File Reference 相同的 chip 显示 `@会话标题`，作为整体选中与删除，不能在其中输入，不可点击，方向键直接越过。标题是选中那一刻的快照，载入草稿后不随会话改名刷新。节点的文本内容为 `@session:<id>`：提交的文本、读出的纯文本与复制出的文本都是这个形式，粘贴回输入区得到的是这段文本而不是 chip。一条消息里可以同时有文件节点与多个会话节点。
- **引用 chip**：时间线中，用户消息的 `<file_reference>` 与 `<session_reference>` 块不进入气泡文本，按出现顺序显示为气泡下方同一列表中的文件、目录或会话 chip（会话用对话图标）；文件内容与会话记录只发给模型，未附上的会话说明块同样显示 chip。
- **会话 chip 与 `@标题`**：会话 chip 显示块中的标题，即提交那一刻的标题，被引用的会话后来改名或删除都不变；标题为空时显示“未命名”。chip 是按钮，可用键盘聚焦与激活，点击打开该会话；会话不在界面的会话列表中（已删除；归档的会话也不在该列表中）时不可点击。气泡文本、命令消息的参数与展开全文中的 `@session:<id>` 在该消息带有对应的会话引用块时显示为 `@标题`（与 Sidecar 用同一份 token 解析），没有对应块时原样显示；复制消息得到的仍是原文。[轮次指示器](workbench.md#对话消息与思考) 的提示词预览做同样的替换。

## 草稿

- composer 的内容以 Lexical EditorState JSON 存 renderer 的 `localStorage`：会话为 `coko.draft.<sessionId>`，新对话只有一份草稿，键为 `coko.draft.new-chat`（旧的 `coko.draft.workspace.*` 初始化时清除）。用户编辑后 300 ms 防抖写入；切换会话与窗口关闭（`pagehide` / `beforeunload`）前立即写入；内容为空时删除该键。
- 切换会话或草稿时载入目标的草稿，撤销历史随之清空。读出的值不是 JSON、不是 EditorState 形状或含未知节点（例如 File Reference 节点没有 path、Session Reference 节点缺少 id 或标题）时删除该键、记 renderer warn `draft discarded`，输入区为空。
- 提交被接受后编辑区清空，草稿随之删除。提交等待期间切换作用域时载入目标草稿；成功后只清除提交时所属草稿，不把已提交的第一条消息复制到已有会话草稿。
- composer 是纯文本编辑器，File Reference 与 Session Reference 是其中仅有的两种引用节点，各自以序列化文本参与读出与提交，因此不需要 Markdown 导入导出。Session Reference 节点在 EditorState JSON 中保存 `id` 与 `title`。

## 上下文用量

### 预算

| 值 | 计算 |
| --- | --- |
| 有效窗口 | contextWindow − min(maxTokens, 20 000) |
| 自动压缩阈值 | contextWindow × 80%（向下取整） |
| 预警线 | 阈值 − 20 000 |

窗口过小时各值取 0。例如 128k → 阈值 102 400、预警 82 400；400k → 320 000、300 000；1M → 800 000、780 000。有效窗口只用于展示可输入空间，不参与阈值计算。[压缩](#压缩)复用这里的阈值。

### 估算

- tokens = 最后一次有效的 assistant usage（input + cacheRead + cacheWrite + output，跳过出错、中止与为 0 的回复）加其后消息的 chars/4（向上取整）；最后一条就是该回复时 `estimated` 为 false。
- `breakdown` 固定为五类：`system` 包含基础系统提示、装配的全部章节（环境、指令、Skills、Memory（含固定的声明与写入引导，没有条目时也不为 0）、计划、Goal 与其他贡献），以及有效上下文中有条目配对的 State Update 块；`prompt` 为去掉这些块后的用户消息、图片与压缩摘要，用户伪造的同名文本仍计入 prompt；`assistant` 为助手正文及工具调用的名字与参数；`thinking` 为助手思考块；`tools` 为实际提供给模型的工具定义和工具结果。工具定义与模型请求共用同一份去重、过滤后的清单，受限子会话只计允许使用的工具；普通完整列表传输将历史增减折入当前清单，不另重复累加；原生传输按 pi 的 `resolveTranscriptTools` 规则计入仍在请求中的历史定义：Messages/Responses 保留原位的旧定义与替换定义，Completions 把最后一次非追加变化之前的定义折入顶层列表。定义统一按 Coko 的 `{ name, description, parameters }` JSON 字符估算，不把协议包装、占位符或 schema 默认值转换后的字节数当作精确 token 数。按配对归类只改变分项，不改变模型可见消息或压缩触发的估算口径。
- 各类先以 chars/4 向上取整；文本与思考按长度，工具调用按名字加参数 JSON，图片按 4800 字符。没有有效 usage，或时间裁剪改变了下一次请求、usage 已不代表它，或最后一次 usage 早于有效压缩时，tokens 为这五类之和、`estimated` 为 true。有有效 usage 时保留上文的 tokens 计算，按五类估算的比例分配，用最大余数法补齐取整余数（同余数按上述键顺序），所以五类整数合计始终等于 tokens。窗口、阈值、预警与压缩触发的计算不变。
- 每条 assistant 消息提交后 Sidecar 发 progress `context_usage { tokens, contextWindow }`，位于该 assistant 条目之后。

### 接口

`GET /api/sessions/:id/context` 与还没有 Session 的草稿 `GET /api/workspaces/:id/context`（没有消息，按缺省模型）→ `ContextUsageResponse`：`{ contextWindow, threshold, warning, tokens, estimated, breakdown, instructions: { path, scope, chars, truncated }[], diagnostics, autoCompact: { enabled, paused } }`。不存在时 404；没有可用模型时窗口、阈值与预警为 0。`instructions` 是本作用域加载的用户级与项目级指令文件（截断的标出），`diagnostics` 汇总指令、Skills 与 MCP（配置与结果诊断）的诊断；`autoCompact.enabled` 为有效配置 `context.autoCompact`，`paused` 为该 Session 的自动压缩是否已熔断（见 [熔断](#触发与熔断)；草稿恒为 false）。进行中的 Run 使用准入时冻结的作用域、模型与 MCP 贡献，加上此 Run 已持久化的加载；开关或连接状态改变不会提前改变正在运行的工具分项。空闲会话与草稿按下一 Run 的当前设置重新取值（会连接应当连接的 MCP Server），Provider 开关也按当前值选择估算的传输方式。不改条目。

### 上下文环

- 输入区底栏、模型选择左侧为 24 × 24px 入口，其中只显示 12px 环（内外半径比 0.7）；百分比出现在 Tooltip 和详情，占 contextWindow、向下取整。常态为 link 色，tokens 达到预警线为 warning-text，达到阈值为 destructive；没有有效窗口或首次读取失败时只画轨道，不显示虚假的 0%。入口只在已发送过请求的会话中出现：新对话草稿（尚未创建 Session）与没有作用域时不渲染，发送第一条消息、会话创建后才出现。hover / open 使用共享 accent 表面，入口几何不变。
- 作用域（会话或已选择的 Workspace 上下文）变化、会话中每条 assistant 条目提交、Run 结束、每次压缩结束（成功或失败）与打开卡片时重新读取；较早请求晚到时丢弃。同作用域刷新失败时保留上次有效数据。
- `autoCompact.paused` 为 true 时环之前保留暂停标记（`data-slot="auto-compact-paused"`，warning 色），名称与 Tooltip 提示可以输入 `/compact` 手动压缩。
- 点击、Enter 或空格打开详情的共享 Popover（`role="dialog"`，名称“上下文用量”）；hover 只显示 Tooltip。再次点击上下文环、外部点击或 Escape 关闭，指针移出环与浮层时不关闭；关闭后焦点返回入口。详情首选在入口上方右对齐、间距 8px，320 × 320px、内边距 12px（底部 14px）、R16，使用共享菜单表面与 portal；压缩点分隔线与上方分类、下方压缩点各留 8px；空间不足时翻转或平移，并限制可用宽高、允许内部滚动。
- 内容为当前模型与窗口、占用比例与 Token 数、以模型窗口为分母的五类容量条、各类 Token 与占已用 Token 比例、分类说明和压缩点。标题与“已用”为 13/20，模型与窗口、用量、分类、压缩点为 12/18，分类说明为 11/14；容量条 6px 高，分类圆点 8px，分类数值列宽 132px 右对齐。所有 Token 数使用 K/M 简短展示（1K 以上用 K、1M 以上用 M，均取整，不足 1K 原样）；用量行右侧注明“占比按已用”，分类比例保留两位小数。数值使用等宽字体；正文遵守共享明暗主题。不展示旧的六项、指令文件、诊断或“含估算”标记；这些协议元数据仍由接口提供。

## 时间裁剪

- 开关为有效配置 `context.trimOldToolResults`（默认开启，项目可关闭）。经上下文装配的 `transformMessages` 只改发给模型的请求，条目与对话记录不变；Sidecar 记 debug `old tool results trimmed { cleared }`。
- 裁剪点：assistant 之后第一条间隔超过 60 分钟的非 assistant 消息（用户隔了很久才发消息，或工具结果隔了很久才到），以及请求时 now 距最后一条 assistant 超过 60 分钟时的末尾。每个裁剪点之前的 toolResult 除最近 5 个外，超过 2KB（UTF-8）的内容替换为 `[Old tool result content cleared]`。
- 裁剪点只由消息时间戳决定，同一 Run 的后续请求与之后的 Run 得到相同的前缀，提示缓存只在已冷时失效一次。时钟可注入（`usageContribution({ now })`）。
- 与规格的差异：规格只写了"距最后一条 assistant 超过 60 分钟"一个触发点。只用这一个点时，用户隔了很久发消息的那一轮裁剪了较早结果，下一轮（缓存热、不再满足条件）又恢复原文，请求前缀反复变化；所以历史中每个超过 60 分钟的间隔也是裁剪点。代价是某个旧间隔之前的较早大段结果始终被替换，即使当前缓存是热的。

## 压缩

较早的对话被结构化摘要替代；条目不删除，时间线仍显示之前的消息。开关为有效配置 `context.autoCompact`（默认开启，项目可关闭），只影响自动与溢出压缩，`/compact` 总可用。

### 触发与熔断

| 触发 | 时机 | 失败时 |
| --- | --- | --- |
| `auto` | 每次模型请求之前（pi `prepareRequest`），估算 tokens 达到[阈值](#预算)。内存中的估算可能用了压缩之前的 usage，越过阈值时再按条目复核（`estimateCompactedTokens`）；可信 usage 只含其对应请求当时的定义，需按当前实际传输定义与该 usage 锚点定义的规范估算差量修正，新增定义不遗漏，未变化定义不重复累加；没有可信 usage 时，以消息、系统提示与实际传输的全部工具定义估算。普通列表折叠历史声明，原生模式计入仍保留的历史定义 | 发 `compaction_failed`，Run 用原上下文继续 |
| `overflow` | 请求以上下文溢出失败（pi-ai `isContextOverflow`）：压缩一次再重试一次；每个 Run 至多一次 | 以原模型错误结束 |
| `manual` | `/compact [指示]`：一个 `run_start { trigger: compact }` 的 Run，只提交 `compaction` 与 `run_end`；指示追加为摘要的额外要求。没有可摘要的较早内容时 400 `bad-request`（`details.reason: nothing-to-compact`），不开始 Run；检查与开始之间的竞态中 Run 同样以 `model_error`（`Nothing to compact…`）结束。摘要请求之前经与对话请求相同的请求前检查（[Goal 预算](goal.md#预算)）：返回 stop 时不发请求、不提交 `compaction`，Run 以 paused 加该 error 结束 | Run 以 `error`（`model_error`）结束，不可重试 |

- 熔断：一个 Session 连续 3 次自动或溢出压缩失败后不再自动压缩（运行时内存；Sidecar 重启或任何一次成功的压缩后复位，手动失败不计入暂停）。`compaction_failed.consecutiveFailures` 为任何触发方式的连续失败数。用量接口的 `autoCompact.paused` 来自 `SessionService.compactionPaused`。
- 停止：压缩中 `POST …/abort` 停止摘要请求，不提交 `compaction` 条目，也不发 `compaction_failed`；Run 以 aborted 结束。
- progress：`compaction_start { trigger }`、`compaction_end { trigger, tokensBefore, tokensAfter }`、`compaction_failed { trigger, message, consecutiveFailures }`。Sidecar 另记 info `manual compaction started`（只记是否带指示）。

### 切点

从最后一个有效 compaction 保留的部分起（没有时从头），对 user、assistant 与 toolResult 消息从尾部累加 chars/4 到 20 000 tokens；越过的位置之后最近的 user 或 assistant 消息开始处为切点（firstKeptSeq），不拆开 toolCall 与 toolResult；最后的工具结果本身就超过预算时保留它的调用。出错或中止的回复与 system 消息（工具声明的变化）不作为切点、不进入摘要。切点落在第一条消息或尾部不足 20 000 时没有可摘要的内容，不压缩。

### 摘要请求

- Session 当前模型、没有工具、`maxTokens` 20 000（不超过模型上限）、不写提示缓存，经与对话请求相同的重试。系统提示要求只输出摘要、不接着对话、不调用工具；唯一一条 user 消息是 `<conversation>` 中序列化的文本：`[User]`、`[Assistant]`、`[Assistant tool calls]: name(k=v)`、`[Tool result]`（每个截断到 2000 字符），思考省略。`<file_reference>` 与 `<instruction_file>` 块缩为一行 `[file reference attached: <path>]` / `[instruction file attached: <path>]`，`<session_reference>` 块缩为一行 `[session reference attached: <title>]`（被引用会话的记录不进入摘要请求），有条目配对的 State Update 块缩为 `[state update: <name>]`，图片写为 `[image omitted]`。用户自己写的 State Update 同名文本逐字保留；缩写只用于摘要请求，不修改已保存的消息。
- 输入上限：整个请求文本不超过 (窗口 − 摘要输出上限) × 4 个字符。超出时从最早处省略，先省略工具结果，再省略消息，开头注明 `[N earlier messages omitted to fit the summary request]`；只剩一条仍超出时截掉它的中间。摘要请求因此不会自身溢出而反复触发熔断。
- 结构固定为 `## Goal`、`## Constraints & Preferences`、`## User Messages`（逐条，安全相关约束原文保留，不把 assistant 的话当成用户的）、`## Files and Code`、`## Errors and Fixes`、`## Key Decisions`、`## Progress`（Done / In Progress / Blocked）、`## Pending Tasks`、`## Current Work`、`## Next Step`（须与最近的明确请求一致）。已有摘要时用增量更新提示，上次摘要在 `<previous-summary>` 中。
- 回复出错、被截断（`length`）、含工具调用或为空都算失败。成功时摘要正文之后追加 `<read-files>`、`<modified-files>`（从被摘要的 read / write / edit 调用与上次的列表汇总，改过的不再列为只读）与 `<invoked-skills>`（skill 调用与 Skill 来源的命令），只列路径与名字，不重读内容。
- 摘要文本与其他模型输出一样，入库与推送前替换已登记的明文（[按值脱敏](mcp.md#secret-的来源)）；`compaction_failed.message` 与手动压缩失败的 `run_end.error.message` 和其他模型错误文本一样经脱敏后推送与入库。

### 条目与模型上下文

- 压缩重建时，切点前的工具声明经 pi 的 transcript 接口折入未持久化的开头工具基线；切点后的工具增减继续在原位置回放。自动压缩发生在 pi 已生成本轮声明之后，同一次请求也保有完整的当前工具定义，见 [MCP 增量传输](mcp.md#provider-的工具增量传输)。
- `compaction { summary, firstKeptSeq, tokensBefore, tokensAfter, trigger, readFiles, modifiedFiles, invokedSkills?, usage? }`（v2；`usage` 为摘要请求的 usage，计入 [Goal 预算](goal.md#预算)，v1 条目原样读回、没有 usage）在压缩时提交（自动压缩位于本轮 user message 或工具结果之后、下一条 assistant 之前）。之后的模型上下文为开头的系统消息、合成摘要消息（user，`The conversation history before this point was compacted…<summary>…</summary>`）与 firstKeptSeq 及之后的有效消息（`modelContext`）；运行时按条目重建对话记录，去掉出错的回复。`tokensBefore` 为压缩前的估算，`tokensAfter` 为重建后的 chars/4 估算。
- 嵌套指令的"已加载"从上下文中的 toolResult 块派生，压缩移除这些块后下次触及该目录时重新加载。
- 回退到压缩之前的消息时，compaction 落在被回退区间内而不生效，原历史恢复。分叉先按显式边界（旧用户消息之前／成功助手回复包含）截取，再复制当时最后一个 compaction 保留的消息、配对 State Update 与权限条目；边界之后生成的摘要不向更早分支泄漏。助手分支保留源当前权限状态，防止绕过后来的收紧。工具加载记录 `tool_load` 则只复制目标边界之前的有效记录，包含已被摘要替代的原消息对应的加载；不套用助手分支复制源当前全部权限的规则。对话回退撤销区间内的加载，纯文件回退保持加载集合；交接不继承加载记录。compaction 条目紧接 `fork_origin`、排在复制的条目之前，`firstKeptSeq` 指向第一条复制消息或它之前的 State Update，以保留来源配对（新 Session 从 seq 1 编号）。新 Session 的模型上下文与原 Session 在目标处相同；被摘要替代的消息不复制。之后在分叉中回退到任一复制的消息时 compaction 不在被回退的区间内，摘要仍是模型上下文的开头（分叉中没有原历史可以恢复）。估算时复制的消息（没有 runId）的 usage 不当作压缩之后的 usage。

### 界面

- 时间线：`compaction` 条目显示为分隔条（`data-slot="compaction-divider"`，`data-trigger`）"已压缩上下文 · 约节省 N tokens"（N = tokensBefore − tokensAfter），展开显示摘要（Markdown）；之前的消息照常显示。trigger compact 的 Run 进行中不显示"生成中"，失败不提供重试。
- 输入区：当前会话收到 `compaction_start` 后，输入框上方显示状态行"正在压缩上下文…"与"停止压缩"（即停止当前 Run）；`compaction_end`、`compaction_failed`、`run_end` 或重连时清除。
- 失败时每次一个 Toast，第 3 次自动失败的 Toast 改为提示自动压缩已暂停并给出 `/compact`；暂停标记见[上下文环](#上下文环)。

### 压缩后的 Todo List

Todo List 不依赖对话消息，当前表始终从最新的 `todo_list` 条目读取。自动或溢出压缩移出上次配对的 State Update 后，同一 Run 在下一次请求前立即重新送达当前表；手动压缩后则在下一个 Run 判断并送达。见 [Todo List](todo.md#注入)。

### 压缩后的 `<goal>`

`<goal>` system section 每个 Run 开始时从该 Session 最新的 `goal` 条目生成，只含 id、目标、约束、成功条件、预算上限与工具说明；revision、阶段、原因和用量通过 goal State Update 送达。它们都从领域条目派生，不依赖 create_goal 与 update_goal 的调用是否仍在对话中。Goal 结束后清空动态值并移除定义；子 Session 不接收根 Goal 的值。见 [Goal](goal.md#注入)。

### 压缩后的 `<approved_plan>`

计划阶段为执行中、且被执行计划（该 planId 最新一条 approved 的 `plan` 条目）早于最后一个有效 compaction 的 `firstKeptSeq`（计划已被摘要替代）时，之后每个 Run 注入 system section `<approved_plan>`（正文至多 16 000 字符，超出截断并注明总长度），位于 plan 贡献的位置（环境 → 指令 → Skills → Memory → plan → goal）。计划仍在保留的消息中、不在执行中（含历史上已批准、没有执行阶段的计划）时不注入。见 [Plan Mode](plan-mode.md#注入)。

## 定时任务的 `<scheduled_task>` 输入

定时任务到期时，Run 的 user message 为 `<scheduled_task schedule-id="…" title="…" occurrence="ISO">prompt</scheduled_task>`：prompt 原文，不经命令与 File Reference 展开，属性值转义；各领域的待送达内容照常合并在它之前。这是一条普通的 user message 条目（`run_start.trigger` 为 schedule），压缩时与其他消息一样被摘要。用户自己写的同名标签只是文本，不使 Run 成为定时任务触发。见 [定时任务](schedules.md#定时器与投递)。

## Hook 追加的上下文

外部 Hook（[外部 Hook](hooks.md)）向模型追加的文本都按值替换登记的明文，并有上限：

- **UserPromptSubmit** 的 `additionalContext`：同一条 user message 中用户原文之后的单独文本块 `<hook-context>…</hook-context>`（≤ 10 000 字符）。是普通 user message 条目的一部分，压缩时与其他消息一样被摘要；时间线的用户气泡不显示它，回退时也不放回输入区。
- **Stop** 的继续：一条新的 user message `Stop hook feedback:\n<原因>`（≤ 10 000 字符），与其他消息一样进入模型上下文与压缩。
- **PostToolUse(Failure)**：追加到工具结果末尾的 `<hook-feedback>` 块（≤ 10 000 字符）。
- **PreCompact**：stdout 追加为摘要请求的额外要求（≤ 4 000 字符，手动时排在用户的指示之后），不进入对话；手动压缩被阻止时 400 `hook-blocked`、不开始 Run，自动压缩被阻止时跳过本次、用原上下文请求。溢出恢复不运行 PreCompact。

## 子代理的 `<subagent>` 与首条消息

子 Session 的 system sections 照常有环境、指令、Skills 与 Memory，最后另有 `<subagent type="…">`：定义的角色正文与"只交回最终报告"的要求；没有 `<goal>`。子 Run 的首条 user message 先放需要送达的 State Update，再放 `agent` 调用的 prompt（派发时已按值替换登记的 Secret），SubagentStart Hook 的 additionalContext 作为 prompt 之后单独的 `<hook-context>` 块；子 Session 看不到父级的消息。结果以 `<agent-result>` 回到父级，后台子代理的结束以 `<agent-notification>` 送达（追加指令或下一个 Run 的开头）。见 [子代理](subagents.md#子-session)。

## 团队的 `<team>` 与 `<team-message>`

teammate 的子 Session 在 `<subagent>` 之后另有静态 `<team name="…">`：自己的名字、lead 与任务板的使用规则。其他未解散成员的状态与当前任务板以 `team` State Update 送达，结构化值为 `{ members, tasks }`，正文至多 30 行（标题来自已脱敏的 `team_task` 条目）；变化才在下一 Run 开头发送，不改写 system section。成员之间的消息以 user message `<team-message from="…" message-id="…">正文</team-message>` 送达，前一条为 `team_message` 条目；运行中为追加指令，空闲的 teammate 以它为输入开始新 Run，lead 空闲时挂起到下一个 Run 的开头。State Update 排在这些消息之前。团队消息是宿主注入的输入：不授予 Goal 的用户权限，Run 结束时退回的不算用户的追加指令，时间线按条目位置去掉包装。见 [Agent Teams](teams.md#消息)。

## 忽略规则

内置 grep、find 与 @ 文件候选共用 `walkTree`，桌面端的 ripgrep grep 用 `--no-require-git` 读取同样的来源，两者结果一致（同一组契约用例）：

| 来源 | 作用范围 |
| --- | --- |
| 各目录的 `.gitignore`、`.ignore`、`.rgignore` | 遍历中的目录与搜索目录的祖先（直到含 `.git` 的仓库根）；也在非 git 目录生效 |
| 仓库的 `.git/info/exclude` | 搜索目录所在仓库，以及遍历中遇到的嵌套仓库；`.git` 为文件（worktree、submodule）时读 `gitdir` 指向目录的 `commondir` |
| 全局 excludes | `core.excludesFile`：先读 `~/.gitconfig`，没有再读 `$XDG_CONFIG_HOME/git/config`（未设时 `~/.config/git/config`），不跟随 include，`~` 展开；没有该设置时读 `$XDG_CONFIG_HOME/git/ignore`（`~/.config/git/ignore`）。模式相对搜索目录匹配 |

优先级从低到高：全局 excludes、`info/exclude`、ignore 文件（`!` 模式可反转更低来源的忽略）。始终包含隐藏文件、排除 `.git`、不跟随符号链接。

## 验证

- `packages/agent/src/entries/state-updates.test.ts` 与 `apps/server/src/application/context/state-updates.test.ts`：来源配对、部分提交与压缩切点、去重与一次清空、脱敏后比较、读取失败降级；`apps/desktop/src/renderer/features/conversation/timeline.test.ts` 验证配对块隐藏与伪造原文保留。
- `tests/integration/sidecar-state-update-continue.test.ts`：工具结果或 user message 后继续、有/无状态变化、纯状态消息不提升 Goal 授权且不唤醒 waiting-input；`tests/integration/sidecar-date-state-updates.test.ts`：本地午夜、同日去重、Run 内等待、子代理与 teammate 日期。
- 基础提示未经真实模型比较即替换的依据，以及缓存的未验证范围见 [ADR 0024](../adr/0024-session-state-as-state-updates.md#实施状态与证据)，faux 通过不代表真实模型或缓存验收完成。

- `tests/integration/sidecar-tool-search-boundaries.test.ts`：压缩与未压缩源会话的用户、助手及再次分叉只继承边界内加载；文件回退保留加载，对话回退撤销后续加载，交接从未加载开始；核对下一次模型请求。
- `packages/agent/src/agents/fork.test.ts`、`tests/integration/sidecar-state-update-fork.test.ts`：配对快照随两种分叉边界复制、排除目标消息的孤立更新、压缩后的来源保留、新 Session 首 Run 清空 Goal/Todo 且不重复日期；`tests/integration/sidecar-trace.test.ts` 与 `headless.test.ts` 验证 ndjson 回放及 stream-json 包含 `state_update`。

- `tests/integration/sidecar-environment.test.ts`：真实 Sidecar 的普通仓库、Worktree 与非 git 目录、附加文件夹、环境顺序与跨 Run 稳定性、更换模型、草稿缺省模型及环境的 system 用量。

- `packages/protocol/src/reference-tokens.test.ts`、`packages/agent/src/context/references/expand.test.ts`、`search.test.ts`：语法（引号、标点、邮箱等不误判，`session:` 开头的路径加引号）；截断、目录上限、10 个 / 200KB、拒绝规则、Workspace 外与二进制的说明；`redact` 先于转义与截断；候选的忽略规则、排序与上限。
- `tests/integration/secrets-gate-references.test.ts`、`secrets-gate-session-references.test.ts`：引用块中的登记 Secret 在 user message 条目、faux requestLog、推送、库与日志中都是标记；会话标题与文件路径中带 `&` 的登记明文在两种块的开标签里是标记，没有转义后的形态。
- `tests/integration/sidecar-references.test.ts`：真实 Sidecar 上的 user message 块与 faux requestLog、project 作用域的 Read 拒绝规则、命令与引用的顺序、`GET /api/workspaces/:id/files`。
- `packages/agent/src/context/references/session.test.ts`：记录的取舍（宿主通知不进入，定时任务提示词与 Goal Round 继续提示保留）与截断（摘要优先、省略条数、单条消息保留结尾）；`packages/agent/src/policy/review.test.ts`：审查输入把会话引用块缩为一行；`packages/agent/src/engine/system-message-rebuild.test.ts`：基础提示的宿主块清单。
- `tests/integration/sidecar-session-references.test.ts`：Session Reference 的记录取舍、范围与单个上限；文件与会话混合超过 10 个、合计超过 200KB；首次发送（范围与标题）、追加指令、被引用会话运行中、Worktree Session 作为引用方（首次发送带 `newWorktree`）与被引用方；回退与分叉返回的文本、分叉保留已附上的块；带会话引用的消息进入压缩时的摘要请求。无界面运行的提示词见 `tests/integration/headless.test.ts`。
- `packages/ui/src/composer/file-reference-node.browser.test.tsx`：节点的插入与整体删除、序列化、EditorState JSON 往返与拒绝、目录 Tab、onDraftChange。
- `packages/ui/src/composer/session-reference-node.browser.test.tsx`：Session Reference 节点的 chip 文本、读出与复制的 `@session:<id>`、整体删除、与文件节点并存、EditorState JSON 往返与缺少 id 或标题时的拒绝。
- `apps/desktop/src/renderer/features/conversation/file-menu.browser.test.tsx`、`session-reference.browser.test.tsx`：@ 菜单两组的顺序、空查询的 5 个、标题过滤与 20 个上限、范围过滤（另一个 Project、独立对话、归档、当前会话）、只有一组有匹配时的显示、有查询时会话组等这次查询的文件结果（未返回、失败、无匹配）、中英文文案；应用内会话与新对话草稿的候选、提交的文本、带 chip 的草稿在切换会话与重新挂载后恢复及损坏时丢弃。
- `apps/desktop/src/renderer/stores/draft-store.test.ts`、`features/conversation/timeline.test.ts`：草稿的键、防抖与损坏处理；引用 chip 的派生。
- `apps/desktop/src/renderer/features/conversation/messages.browser.test.tsx`：时间线的会话引用（气泡中的 `@标题`、会话 chip 的键盘与指针打开、不在列表中的会话与归档后的会话不可点击、没有对应块时原样显示、与文件 chip 混排的顺序、中英文名称）；`conversation-detail.browser.test.tsx`：轮次指示器的提示词预览把带对应块的 `@session:<id>` 显示为 `@标题`，没有对应块时原样显示。
- `apps/desktop/e2e/references-drafts.e2e.test.ts`：Electron 中的 @ 菜单与 chip、草稿在切换会话与重启后保留、提交后清除、损坏的草稿；会话引用的一条：新对话草稿的 @ 菜单两组的顺序与标题过滤、选中后的草稿 chip、faux requestLog 中的 `@session:<id>` 原文与 `<session_reference>` 块、气泡的 `@标题`、侧栏占位标题不含 id、点击会话 chip 回到被引用的会话。
- `packages/agent/src/context/usage/usage.test.ts`：128k、400k、1M 窗口的阈值与预警、估算（有 / 无 usage、跳过出错与中止的回复）、时间裁剪（59 分钟不裁、61 分钟裁、保留最近 5 个、2KB 以下保留、输入不变、后续请求前缀稳定）。`apps/server/src/application/context/usage.test.ts`：注入时钟与 `context.trimOldToolResults` 开关。
- `tests/integration/sidecar-tool-accounting.test.ts`：本地模型 HTTP 服务记录根会话与受限子会话的实际工具定义，用量接口与请求一致，普通列表的历史声明不重复计数；[设置集成](../../tests/integration/sidecar-tool-search-settings.test.ts) 另核对等待审批时切换开关不会改变本 Run 的工具分项。`packages/agent/src/engine/compaction.test.ts` 验证普通完整列表中已移除工具的旧定义不触发压缩、正 usage 后新增定义触发阈值且未变化定义不重复计数；[原生工具测试](../../tests/integration/sidecar-incremental-tools.test.ts) 通过真实 HTTP 同时验证普通/原生写法在正 usage 后加载大 schema 会触发压缩，以及移除后仍在原生历史中的 schema 继续计入用量与自动压缩，压缩折叠后不再重复计入。
- `tests/integration/sidecar-context.test.ts`：草稿与会话的用量接口（分项、指令文件与截断、Skills 诊断、404）、Run 后 tokens 等于 faux usage（加其后 toolResult 的 chars/4）、`context_usage` 在 assistant 条目之后。`tests/integration/secrets-gate-context.test.ts`：用量响应在秘密总闸的扫描范围内。
- `packages/agent/src/context/compaction/compaction.test.ts`：切点表驱动（不拆调用对、只有最近内容时不压缩、出错回复与被回退的压缩）、增量更新与指示、文件与 Skill 汇总、压缩后不信任旧 usage、熔断计数与复位；附加文件块缩为路径、摘要输入超过上限时从最早处省略。`packages/agent/src/engine/compaction.test.ts`：被摘要内容超过窗口时摘要请求的输入受限、压缩成功。`packages/agent/src/checkpoints/rewind.test.ts`：分叉中 compaction 的位置与 `firstKeptSeq`、分叉后回退到第一条保留的消息、复制消息的 usage 不用于估算。`packages/agent/src/engine/compaction.test.ts`：运行时的自动、关闭、溢出、熔断与手动复位、手动压缩中停止。`packages/agent/src/checkpoints/rewind.test.ts`：经过压缩的分叉。
- `tests/integration/sidecar-compaction.test.ts`：真实 Sidecar（faux 60k 窗口）的自动压缩条目与 requestLog（摘要请求无工具、节标题、下一次请求）、回退到压缩之前、压缩后分叉的请求一致、`/compact` 的服务端动作路径与指示、没有可摘要内容时 400、压缩中停止、熔断与用量接口 `paused`、溢出后压缩并重试；同 Run 自动和溢出压缩后的状态补发、手动压缩后的下 Run 送达、摘要中的宿主块缩写与伪造文本保留、补发后失败的 retry 原样重放。`tests/integration/secrets-gate-compaction.test.ts`：摘要请求的错误回显 Credential 时 `compaction_failed`、`run_end`、日志与库中没有明文。
- `apps/desktop/src/renderer/features/conversation/timeline.test.ts`、`composer.browser.test.tsx`、`stores/context-store.test.ts`：分隔条与节省数、compact Run 的错误不可重试；状态行与停止；进度跟踪。`apps/desktop/e2e/compaction.e2e.test.ts`：Electron 中的失败 Toast、熔断暂停标记、`/compact` 状态行、分隔条与摘要展开、之前的消息仍在。
- `packages/agent/src/testing/grep-contract.ts`（内置 grep 与 `apps/server/src/adapters/ripgrep.test.ts` 都运行）：临时 HOME 下的 `.git/info/exclude`、`core.excludesFile`、XDG 缺省文件与没有这些文件时；`tools/builtin/walk.test.ts`：find 与文件候选、嵌套仓库与 worktree。
- `apps/desktop/src/renderer/features/conversation/context-ring.browser.test.tsx`、`stores/context-store.test.ts`：环的档位与颜色、HoverCard 内容、Esc 与焦点、390px 宽输入区不重叠；读取与过期请求。`apps/desktop/e2e/conversation-workbench-closeout.e2e.test.ts`：Electron 中真实用量的卡片分项、当前模型名与 Esc 回到环。

## 延伸阅读

- [命令](commands.md)：输入展开的前一步与 typeahead 的通用规则。
- [权限判定与审批](permissions.md)：Read 拒绝规则与作用域。
- [界面约定](../tech-stack/ui.md)：composer 与草稿的技术约定。
- [指令文件](instructions.md)：用量接口中指令文件与截断的来源。
- [定时任务](schedules.md)：`<scheduled_task>` 输入的来源与授权。
- [外部 Hook](hooks.md)：追加上下文、继续与压缩前 Hook 的来源与规则。
- [Agent Teams](teams.md)：`<team>` section 与团队消息的送达规则。
