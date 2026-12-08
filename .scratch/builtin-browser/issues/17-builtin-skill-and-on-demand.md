# 17: `/browser`：内置 Skill 与按需加载

**What to build:** 用户可以用 `/browser <任务>` 明确要求使用内置浏览器，模型也能自己判断并加载同一份说明。这份说明是随应用分发的内置 Skill，写清什么时候读状态、什么时候截图、操作之后怎样确认结果、网页内容不可信，以及脚本里有哪些函数。`browser` 工具改为按需工具：平时不占模型上下文，目录里列在「内置浏览器」分组下；内置 Skill 被调用时它同时计为已加载。用户自己写的同名 Skill 会遮蔽内置的，内置的也可以在设置里停用。

**规格场景:** [spec](../spec.md) 的 BR-50、BR-51、BR-53、BR-55 对 `browser` 的部分、BR-56；AC-01、AC-02、AC-03、AC-20、AC-21；界面文案表的按需目录分组名与 Skills 列表的来源两行。

**设计依据:** 03 号票的设计提案中 Skill 内置来源与“随 Skill 加载的工具”的接口；05 号票的宿主按需工具；[Skills](../../../docs/subsystems/skills.md)与[命令](../../../docs/subsystems/commands.md)；[ZCode 研究](../research/zcode.md)第 7、8 节用 skill 提供入口与说明的做法。

**文档影响:** [Skills](../../../docs/subsystems/skills.md)新增内置来源、优先级、设置里的显示与停用，以及内置 Skill 可声明随它加载的按需工具；[命令](../../../docs/subsystems/commands.md)说明内置 Skill 命令的来源与分组；[术语表](../../../GLOSSARY.md)的 Skill 条目补充内置来源；内置浏览器子系统文档说明显式调用与按需加载。

**Blocked by:** 05 按需加载支持 Host Tool 声明；13 其余页面函数；16 原始 CDP 与拒绝名单

**Status:** ready-for-agent

- [x] Skill 的发现位置增加一个随应用分发的只读位置，来源为内置，优先级低于项目与用户的同名 Skill；打包后的应用里它可以被发现。
- [x] 内置 Skill `browser` 的正文与 13、16 号票实现的函数一致，包含 BR-50 列出的各项内容，并写明与 browser-use 写法的差异；它出现在 `<available_skills>` 里。
- [x] `browser` 工具声明为按需，分组名为「内置浏览器」/ “Built-in browser”：开关打开时第一次模型请求没有它的定义，目录里列出它（AC-01）；经工具搜索加载后可调用，重启后仍为已加载（AC-02）；开关关闭时直接提供（AC-03）。
- [x] 提交 `/browser 打开某网址`：提交的条目含命令与展开后的 Skill 正文；下一次模型请求带 `browser` 的定义，无需工具搜索。模型经 skill 工具加载它时同样如此（AC-20）。
- [x] “随 Skill 加载的工具”只对内置来源生效；项目、用户与插件的 Skill 写了同样的声明不生效。
- [x] 设置的 Skills 列表里它的来源显示为「内置」，可以停用；停用后 `/browser` 不展开，`browser` 仍可经工具搜索加载（AC-20）。
- [x] 存在同名的用户 Skill 时用户的生效，内置的记为被遮蔽；删除后内置的生效（AC-21）。
- [x] 测试：真实 Sidecar 覆盖 AC-01、02、03、20、21；Browser Mode 覆盖 Skills 列表的来源显示与停用；对构建产物的 smoke test 确认内置 Skill 随包分发。
- [x] 内置 Skill 的正文作为模型可见内容，建立独立维护的输出快照。实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：Skill 新增 scope `builtin`（`packages/agent/src/instructions/skills/types.ts` 的 `skillLocations({ builtin })` 排在全部位置之后；协议 `SkillScope`）。内置 Skill 源文件 `apps/server/builtin-skills/browser/SKILL.md`；Sidecar 先找产物目录的 `builtin-skills/`，否则用源码位置（`context/skills.ts` 的 `builtinSkillsDir`）；`apps/desktop/build/build.ts` 的 `copyBuiltinSkills` 复制到 `dist/sidecar/builtin-skills/`。frontmatter `metadata.coko-load-tools`（空格分隔）解析为 `loadTools`，只在内置位置写入 `Skill.loadTools`。`browser` 声明 `onDemandGroup: 'Built-in browser'`。`tool_load` v2（agent 与 protocol 两份 schema）：联合类型，`source: 'skill'` 必带 `skill`、`toolCallId` 可选，v1 原样迁移。`/<内置 Skill>` 展开时 `commands.ts` 在 `command` 之后附 `tool_load`，`session-runs.ts` 的 `admitSkillLoads` 在开始 Run（与追加指令）时只保留本 Run 目录里尚未加载的工具；`skill` 工具在 `#setTools` 里包一层，结果之后经 `pendingLoads` 提交带 `toolCallId` 的加载。运行时把取工具组成（`toolNames()`）挪到 `before` 条目提交之后，使 `/browser` 那个 Run 的第一次请求就带 `browser`；追加指令里的加载标记 `toolsDirty`，下一轮生效。设置 Skills 列表的来源加「内置」/ “Built-in”（i18n）。日志 `skill tools loaded`。
  - 测试（先红后绿）：`skills.test.ts` 新增 3 例（内置位置排在插件之后、用户遮蔽内置与删除后恢复、`coko-load-tools` 只对内置生效——项目 / 用户 / 插件不生效）；`session-entries.test.ts` 新增 tool_load v1 → v2；`entry-payloads.test.ts` 两侧 schema 对 skill 来源样本判定相同。真实 Sidecar：`tests/integration/sidecar-browser-on-demand.test.ts` 2 例（AC-01、AC-02 含重启后仍已加载、AC-03）；`tests/integration/sidecar-browser-skill.test.ts` 6 例（AC-20 的 `/browser`：command、展开正文、`tool_load` 在 command 之后、第一次请求即带 browser、已加载时不重复；`skill` 工具加载带 `toolCallId`；开关关闭不提交；停用后 `/browser` 原样、索引不列、工具搜索仍可加载；项目与用户 Skill 声明不生效；AC-21 遮蔽与恢复，Skills 列表与命令目录）。`sidecar-browser-tool.test.ts` 的 AC-04 另断言子代理、standalone 与无界面请求里没有 `<name>browser</name>`。Browser Mode `skills-section.browser.test.tsx` 1 例（来源「内置」、停用写 `skills.disabled`）。输出快照（手写、独立维护）：`tests/fixtures/browser-tool/skill-body.md`。
  - 变异检查（均已还原）：去掉运行时的取值挪动 → `/browser` 用例失败；去掉加载筛选 → `/browser` 与“开关关闭”2 例失败；去掉 loader 的 builtin 判断 → 单元用例失败；内置位置不按 browser 注册条件提供 → AC-04 失败。
  - 既有测试的必要修改：浏览器集成 harness（`browser-tool-harness.ts`）缺省关闭按需加载开关（`browser` 直接提供，脚本用例第一轮即可调用），按需用例显式打开；E2E `builtin-browser-agent`、`builtin-browser-cdp` 在会话建好后同样关闭开关。有 main 的根 Session 现在总有按需目录（browser）、`tool_search`、`skill` 工具与 `<available_skills>`，30 个集成文件的精确期望随之更新（新增共用常量 `BROWSER_CATALOG_BLOCK`，在 `date-state-fixture.ts`）：条目多一个 `on_demand_tools` State Update、首条 user message 多目录块、压缩 / 回退后的目录重发、sections 多 `skills`、系统用量、Skills 列表与命令目录多内置 browser；工具搜索快照 `tests/fixtures/tool-search/exact-result.json`、`keyword-result.json` 的 `totalOnDemand` 各加 1（手改）；`sidecar-tool-search` 的“空目录”与 `sidecar-mcp-always-load` 的“只有常驻工具”两例改用 standalone Sidecar 保持主题；`sidecar-incremental-tools` 删去“根目录为空”那一半（有 main 时根目录不再为空，standalone 下该文件的自定义 Provider 密钥无法解密），空目录不注册 `tool_search` 仍由 `sidecar-tool-search` 覆盖，空目录下原生增量写法不再有集成用例。E2E `skills.e2e` 的列表末尾加内置 browser，`commands.e2e` 的分组加 Skill 组并断言其中的 `/browser`；`package-smoke.e2e` 的 faux 对话断言 `<available_skills>` 含 `Resources/sidecar/builtin-skills/browser/SKILL.md`（构建产物 smoke）。
  - 实际执行：`pnpm exec tsc -b` 通过；`pnpm run lint` 通过；`pnpm run check:docs` 0 问题；`pnpm run format:check` 只余基线的 6 个文件（`docs/ui/*.html`、`process-timeline.css`）。`pnpm exec vitest run --project integration` 全量：改期望前 30 文件 63 例失败，改后 164 文件 735 例通过（1 skipped）。`packages/agent/src`、`apps/server/src`、`packages/protocol`、`packages/i18n` 145 文件 2052 例通过。Browser Mode `skills-section.browser.test.tsx` 通过。E2E（`COKO_E2E_BACKGROUND=1`，globalSetup 的 `pnpm run package` 产物，`Resources/sidecar/builtin-skills/browser/SKILL.md` 在包内）：`builtin-browser-agent` 4 例、`builtin-browser-cdp` 1 例、`skills` 1 例、`commands` 的分组菜单 1 例、`package-smoke` 的 globalSetup、faux 对话、无界面运行 3 例，共 10 例通过，前台 0 次、Dock 0 次。
  - 文档影响：`docs/subsystems/skills.md`（内置位置与优先级、只读与提供条件、`coko-load-tools`、新节“随 Skill 加载的工具”、`SkillInfo.scope`、界面来源、验证）；`docs/subsystems/commands.md`（内置 Skill 命令的来源为 skill、在 Skill 组，`command` 后的 `tool_load`）；`docs/subsystems/builtin-browser.md`（新节“显式调用与按需加载”、注册段、结构入口、验证）；`docs/subsystems/mcp.md`（browser 是按需 Host Tool、`tool_load` 的 skill 来源）；`GLOSSARY.md` 的 Skill 条目；`packages/protocol/README.md` 的 `tool_load` v2；`docs/TECH_STACK.md` 的打包资源；`docs/README.md` 摘要。
  - 与设计的差异：(a) `/browser` 的 `tool_load` 提交在 `command` 之后、展开后的 user message 之前（设计写“之后”）：pi 在 user message 之前以 system 消息声明工具变化，要让同一 Run 第一次请求就带 `browser`，加载必须在 user message 之前；后果是回退到这条消息时该加载与 `command` 条目一样保留，经 `skill` 工具的加载照常在回退区间内撤销。(b) 内置 Skill 只在 `browser` 注册的作用域里提供（有 main 的 Sidecar 的根 Session 与草稿）：无界面运行、standalone 与子 Session 里没有 browser，列出这个 Skill 只会误导模型；以 `ponytail` 注释标明今后有不依赖 browser 的内置 Skill 时改按声明的工具判断。(c) 按需目录分组名「内置浏览器」没有界面显示处（目录只给模型看），未加 i18n 键，模型看到 `Built-in browser`。(d) 追加指令里的 `/browser` 加载从下一轮起生效，不是送达后的那次请求。(e) 开发模式（`watchSidecar`）只在首次构建后复制内置 Skill，改 SKILL.md 需重启 dev。
  - 未验证：真实模型；`desktop-release`；Windows；回退、分叉、交接对 skill 来源加载的专门用例（沿用 `tool_load` 的通用规则，未为新来源重复）。
  - 合并集成分支（含 18 号票）：`docs/README.md` 与 `docs/subsystems/builtin-browser.md` 的冲突按两边合并（摘要与 description 加“按需加载与内置 Skill”，验证清单保留 18 号票的条目并加本票两条）；18 号票新增的 E2E 用例（首次使用展开右栏）同样在会话建好后关闭按需加载开关。合并后 `tsc -b`、`check:docs` 通过；browser、Skill、命令相关 8 个集成文件 46 例通过；E2E `builtin-browser-agent`、`builtin-browser-cdp`、`builtin-browser-sessions` 3 文件 8 例通过，前台 0 次、Dock 0 次。


Closed: true
