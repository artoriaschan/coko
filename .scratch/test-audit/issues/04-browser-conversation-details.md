# 04: Browser Mode 文件与终端详情 9 例改绿

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** `file-tool-details` 有 5 例、`terminal-details` 有 4 例在两次全量中都以 `STACK_TRACE_ERROR` 失败，每例不到 1 秒就结束。改完后这 9 例全部通过。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。

**Blocked by:** None (can start immediately)

`STACK_TRACE_ERROR` 只是占位信息，先单独运行拿到真实报错。9 例都是 "actual App" 的用例，失败得这么快，可能在挂载或注入阶段就出错了。逐例判断方式同 01。

- [x] 两个文件单独运行全部通过
- [x] Comments 记下真实报错与原因

## Comments

### 2026-12-03 实施记录（分支 `test-audit/04-browser-conversation-details`）

**真实报错。** 单独运行两个文件（起步 load 13.0），9 例报的是同一个错误：`locator.click: strict mode violation: getByRole('button', { name: /Read/ })`（terminal-details 中是 `/Bash/`）`resolved to 2 elements`。第一个元素是 `.conversation-tool-step-header`（`aria-expanded="true"`，名称如 "Read files src/原文.ts"），第二个是 tool-card 内的 `.tool-row-header`（名称为 "Read src/原文.ts"）。用例在第一次点击时就失败，所以不到 1 秒结束；全量报告中把这个错误显示成了 `STACK_TRACE_ERROR`。

**判断：期望过时，不是产品缺陷。** 29600adc（`feat(desktop): align chat and trajectory views`）在 `process-timeline.tsx` 中给每个工具调用加了一层默认展开的 `[data-slot="process-tool-step"]` 披露，它的名称同样含工具名。该提交已把同类用例（`structured-tool-details`、`tool-card-images`、`tool-rows`）改为在 `[data-slot="tool-card"]` 内定位行标题，并在 `process-groups.browser.test.tsx` 中断言了这层新结构，但漏改了这两个文件。外层步骤头默认展开，不影响内层详情开合；行为符合该提交的设计。

逐例结论（9 例原因相同，都是在第一次点击工具行标题时触发严格模式冲突）：

| 文件 | 用例 | 判断 |
| --- | --- | --- |
| file-tool-details | read keeps actual offset, raw copy and recovery locator… | 过时（29600adc） |
| file-tool-details | light / dark file details keep long paths… at 390px（2 例） | 过时（29600adc） |
| file-tool-details | a settled live read keeps its disclosure… | 过时（29600adc） |
| file-tool-details | selecting the initial read text survives lazy syntax coloring… | 过时（29600adc） |
| terminal-details | terminal preserves the real command, ANSI output and recorded exit… | 过时（29600adc） |
| terminal-details | command is copyable before output… | 过时（29600adc） |
| terminal-details | blocked commands show real arguments and rejection… | 过时（29600adc） |
| terminal-details | selecting an earlier output line survives appended output and settlement | 过时（29600adc） |

**改动。** 两个文件各加一个 `openToolCard(name)`，与 sibling 用例写法一致：先等 `[data-slot="tool-card"]` 出现（流式用例中卡片由后续事件产生），再在卡片内点击行标题。断言未改动，产品代码未改动。

**验证。** `vitest run --project desktop-renderer` 只跑这两个文件，连续两次都是 18/18 通过（8.1 秒、11.7 秒；起步 load 约 14.8，机器上还有其他子代理在跑，不是空闲状态）。`pnpm run typecheck`、`pnpm run lint` 通过。`pnpm run format:check` 失败，但不合格的 6 个文件（`process-timeline.css` 与 `docs/ui/*.html` 5 个）在集成分支基线上就已不合格，本票没有改动它们。

**给其他票的笔记。** 共享笔记目录 `04-tool-step-outer-disclosure.md`。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。
