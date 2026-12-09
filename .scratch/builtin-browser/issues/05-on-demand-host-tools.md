# 05: 按需加载支持 Host Tool 声明

**What to build:** 前置重构。按需加载现在只认 MCP 工具。扩为宿主贡献工具时也可以声明“按需”并给出分组名：这样的工具起初不提供给模型，在目录里列在自己的分组下，经工具搜索加载后直接调用。全局开关与其说明的文案去掉“MCP”，配置键名不变。本票不把任何现有工具改为按需，用一个只在测试里注册的宿主工具验证。

**规格场景:** [spec](../spec.md) 的 BR-54、BR-55；AC-01 至 AC-03 的机制部分（对象为测试用的宿主工具）。

**设计依据:** [Tool Search 规格](../../tool-search/spec.md)的 TS-01、02、11、19、22；[Coko 现有的接入点](../research/coko-integration-points.md)第 6 节。

**文档影响:** [术语表](../../../GLOSSARY.md)的 On-demand Tool 去掉“MCP Server 工具”的限定；[MCP](../../../docs/subsystems/mcp.md)与[上下文管理](../../../docs/subsystems/context.md)说明目录可以含宿主分组、开关的新文案；写入“今后新增的工具默认按需，已有工具不改”的约定。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Closed: true

- [x] 宿主贡献工具时可以声明按需与分组名；未声明的 Host Tool 与内置工具照旧直接提供。
- [x] 开关打开时，声明为按需的宿主工具不出现在第一次模型请求里；目录里它列在自己的分组下，与各 MCP Server 的分组并列，目录的预算与降级规则对它同样适用。
- [x] 工具搜索能按关键词和确切名称找到并加载它；加载后下一次请求带上它的定义并能直接调用，权限判定、审批与 Hook 照常。
- [x] 加载状态在重启、继续、重试、压缩后保留，回退、分叉与交接按现有边界处理。
- [x] 模型直接调用目录中尚未加载的宿主工具时，按现有的乐观加载处理。
- [x] 开关关闭时它直接提供，不发目录。Subagent、Teammate 的 Run 照旧不按需加载。
- [x] 使用协议原生增量写法的条件里，“目录里有按需工具”计入宿主的按需工具。
- [x] 设置里开关的标题为「按需加载工具」/ “Load tools on demand”，说明文字不再只提 MCP；配置键名与已保存的值不变。
- [x] 现有 Tool Search 的集成测试与 Browser Mode 用例通过；因文案变化更新的断言逐条说明。新增用例以真实 Sidecar 加一个测试用的宿主工具覆盖上述各项。
- [x] 模型可见文本有变化时同步更新所属的输出快照或会话回放，期望内容独立维护。
- [x] 按[测试约定](../../../docs/tech-stack/testing.md#测试执行与结果报告)运行最小相关集与类型检查，实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-07：实施完成，分支 `claude/builtin-browser-05`。
  - 接口：`ContributedTool.onDemandGroup?: string`（`apps/server/src/application/context/types.ts`）。宿主在上下文贡献的 `tools()` 中给出它即声明按需并给出目录分组名；未给出的 Host Tool 与内置工具照旧直接提供。MCP 贡献改为对未设始终加载的 Server 设 `onDemandGroup = Server 名`，原 `mcpAlwaysLoad` 字段删除；`onDemandCatalog` 只按 `onDemandGroup` 筛选，其余（目录、`tool_search`、`tool_load`、乐观加载、TS-22 条件 `runContext.catalog.length`、子代理排除）本就与来源无关，未改。
  - 模型可见文本：`OnDemandTool.server` 改名为 `group`；`tool_search` 结果的 `server` 改为 `group`，零命中的 `availableServers` 改为 `availableGroups`；工具说明去掉 “(MCP)”。目录渲染格式不变（组标题仍为“名称 (n tools)”）。
  - 测试用宿主工具：`COKO_TEST_ON_DEMAND_TOOL=1` 注册 `test_host_lookup`（分组 Test host tools，权限类 external），产品装配不注册；登记在 `apps/server/README.md`。
  - 因文案/字段变化更新的断言：`tests/fixtures/tool-search/exact-result.json`、`keyword-result.json` 的 `server` → `group`（输出快照，手工修改）；`sidecar-tool-search-keywords.test.ts` 的 `availableServers` → `availableGroups`；`tool-search.test.ts`、`catalog.test.ts`、`engine/tool-loading.test.ts`、`apps/server/src/application/context/state-updates.test.ts` 的目录项字面量 `server` → `group`（类型改名）；`mcp-section.browser.test.tsx` 的开关标题、说明与「始终加载」说明中的开关名改为新文案。
  - 新增用例：`tests/integration/sidecar-tool-search-host-tools.test.ts`（真实 Sidecar：首个请求不带、目录分组与 MCP 并列、关键词加载后经审批与 PreToolUse Hook 执行、确切名称加载并在重启与手动压缩后保留、乐观加载、开关关闭直接提供且无目录、子代理与 Teammate 直接取得）；`sidecar-incremental-tools.test.ts` 新增“目录只有宿主按需工具时使用原生增量写法”（anthropic-messages、openai-responses）；`tool-search.test.ts` 新增宿主分组的目录文本、结果 `group` 与工具说明断言（期望为独立写出的字面量）。回退、分叉、交接、重试、继续只按加载条目工作，与来源无关，由既有 MCP 用例覆盖，未为宿主工具重复。
  - 回归捕获：临时去掉测试工具的 `onDemandGroup`，新增的按需用例 5 个失败（关闭与子代理用例照常通过，符合预期），恢复后通过。
  - 实际执行的检查：`pnpm run typecheck` 通过；`pnpm exec oxlint apps/server/src packages/agent/src tests/integration packages/i18n/src` 0 问题；`oxfmt --check` 改动文件通过；`pnpm exec vitest run tests/integration/sidecar-tool-search* tests/integration/sidecar-incremental-tools.test.ts tests/integration/sidecar-completions-incremental-tools.test.ts tests/integration/sidecar-mcp-always-load.test.ts tests/integration/sidecar-config.test.ts packages/agent/src/tools/tool-search packages/agent/src/engine/tool-loading.test.ts apps/server/src/application/context apps/server/src/config.test.ts` 22 文件 134 用例通过（其后新增的单元用例另跑 `packages/agent/src/tools/tool-search packages/i18n` 4 文件 30 用例通过）；Browser Mode `pnpm exec vitest run --project desktop-renderer apps/desktop/src/renderer/features/settings/mcp-section.browser.test.tsx` 10 用例通过；`pnpm run check:docs` 0 问题。未运行全量 `pnpm run test` 与 E2E；E2E 中没有断言旧开关文案。
  - 文档影响：GLOSSARY 的 On-demand Tool 扩为含声明按需的 Host Tool；`docs/subsystems/mcp.md` 说明宿主声明方式、目录含宿主分组、结果字段 `group`/`availableGroups`、开关新名称，并写入“今后新增的工具默认按需，已有工具不改”的约定与新测试的验证条目；`docs/subsystems/context.md` 的按需目录段改为按分组；`docs/subsystems/configuration.md` 的开关名；`apps/server/README.md` 的测试环境变量。`.scratch/tool-search/spec.md` 的 TS-01 等是任务材料，按 BR-54 由本功能规格覆盖，未改。
