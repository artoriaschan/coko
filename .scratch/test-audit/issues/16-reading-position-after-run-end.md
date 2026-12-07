# 16: Run 进行中向上阅读，Run 结束后阅读位置不保持

**Status:** ready-for-agent

**Category:** bug

**What:** 第一段回复和工具调用已完成、模型还在生成下一步时，用户向上滚 500px；Run 输出最终回答并结束后，出现两种错误之一：离底部约 549px 却没有“返回底部”按钮，或者第一条助手消息的位置移动了 164px。修好后应保持阅读位置，并显示“返回底部”。

**依据:** 票 14 Comments 第 10 项。全量中 `apps/desktop/e2e/reading-position.e2e.test.ts` › native App: a real reading gesture holds streamed output… 偶发失败。原用例只等内容高于 1000px 就滚动，多数时候手势落在 Run 结束之后，所以只是偶发。

**Blocked by:** None (can start immediately)

- 复现：应用 [复现补丁](../evidence/2026-12-04-reading-position-gate.diff)。它让第二次模型调用停在测试时钟上，在 Run 仍在进行时做手势，再推进时钟放行。票 14 单跑 3/3 失败（起步 load 8.6）。补丁第 67 行的 `console.log('STATE', …)` 是诊断输出，转为回归用例时去掉。
- 线索：问题在 `use-reading-scroll.ts` 处理 Run 结束（过程收起、最终回答到达）时的状态。

- [x] 复现补丁转为常驻回归用例，修复前失败、修复后通过
- [x] Run 结束后阅读位置保持（移动 ≤ 1px），离开底部时显示“返回底部”

## Comments

1. **插桩复现（应用复现补丁，单跑 1 次，起步 load 22.8，结束 26.5）**：再次失败，`expected 164 to be less than or equal to 1`。在 `use-reading-scroll.ts` 临时记录每次 intent / scroll / sync / publish 的 `scrollTop`、`scrollHeight`、`following`、`pendingGesture`，得到两个事实：
   - 滚轮的 wheel 监听（passive）执行时，Electron 合成器已经把 500px 位移应用到 `scrollTop`（intent 记录 `st` 4157.5 → 3657.5，之前没有任何 scroll 记录）。intent 里的 `publish()` 把 `writtenTop` 写成手势后的位置，随后到达的 scroll 事件判为“没有变化”提前返回，`pendingGesture = false` 永远不执行，手势一直悬置。
   - 手势时离底部 549.5px，而 Run 完成后的过程折叠在视口下方移走 714px（`scrollHeight` 4791 → 4077）。浏览器把 `scrollTop` 夹取到新底部，产生 trusted scroll 事件；悬置的 `pendingGesture` 让这次布局夹取走了“手势”分支，`following = 到底部距离 <= 32` 为真，跟随被恢复。164px 正是夹取量（714 − 549.5）。
2. **两种失败现象是同一件事**：原用例在 `run-process-control[aria-expanded="false"]` 出现时就量位置，此时 160ms 的折叠还没开始，所以“位置保持、离底部 549px”只是折叠前的瞬时值；随后折叠完成、夹取到底部，“返回底部”按钮随之消失，点击等满 30 秒。另 1 次量得晚，直接量到夹取后的 164px。
3. **哪些是缺陷、哪些不是**：[工作台契约](../../../docs/subsystems/workbench.md) 阅读策略一段写明“内容自身被折叠或剩余自然滚动范围不足时落在实际可用范围内，不添加底部空白占位”。所以手势只上移 500px、折叠移走 714px 时，落在物理底部是契约行为，“≤1px 且显示返回底部”在这个几何下做不到，也不应通过加占位做到。真正的缺陷有两处：
   - **悬置的手势把布局夹取当成读者回到底部**（根因）。之后任何新输出（下一个 Run、继续执行）都会把读者拉到底部，违反 READ-01“向上阅读后暂停跟随，回到底部或主动返回底部后恢复”和该文件自己的注释“Layout clamps are not reading gestures”。
   - **夹取后仍保留夹取前的锚点**：只修上一条时，下一次内容增长会把视图跳回夹取前的位置（浏览器用例测得 140px），即 READ-02 禁止的“完成后再跳一次”。
4. **修法**（`apps/desktop/src/renderer/features/conversation/use-reading-scroll.ts`，两处，均为中文注释）：
   - intent 中若 `scrollTop` 已偏离 `writtenTop`（位移已由合成器应用），按实际位置当场结算 `following` 并且不再置 `pendingGesture`；位移尚未应用时行为不变。
   - 非跟随分支按锚点写回 `scrollTop` 后，若被夹取（实际值与目标差 > 0.5px），清空锚点，由同一次 `publish` 在落点重新取锚。
5. **回归用例**：
   - Browser Mode（确定、低层）：`reading-position.browser.test.tsx` 新增 2 例。`compositorWheel` 先改 `scrollTop` 再派发 wheel，复现 Electron 的合成器顺序。① “…is not turned back into following by the completion fold”：上移 500px → 最终回答与 `run_end` → 按契约落在实际底部 → 下一个 Run 输出到达后第一条助手消息不动、出现“返回底部”并可返回。修复前失败（`expected 460 to be ≤ 1`，被拉到底部）；只修 intent 时失败（`expected 140`，跳回旧锚点）；只修锚点时失败（460）；两处都修后通过。② “…holds the answer through completion when the fold fits the remaining range”：上移 1500px，折叠后位置移动 ≤1px、离底 >100px、“返回底部”可用；修复前后都通过，作为验收项 2 的守护。
   - Electron E2E（真实应用）：`reading-position.e2e.test.ts` 保留复现补丁的时钟闸门（第二次模型调用停在测试时钟上，手势落在 Run 进行中再放行），去掉 `console.log('STATE', …)`；手势改为 1500px，让折叠后剩余范围足以保持阅读位置；先等 `process-seat[hidden]`（折叠完成）再量位置；断言不变（≤1px、点击“返回底部”回到底部）。等第二次请求的 poll 给 30 秒：修复前第 1 次单跑在 load 65 时第一次调用超过默认 10 秒（`expected 1 to be 2`）。
6. **运行记录**（均为单文件单跑，起步 load 都远非空闲，其他子代理同时在跑）：
   - 修复前 E2E（1500px 几何）3 次：第 1 次 load 30.6/65.2 起步，因上面的 10 秒 poll 失败；第 2、3 次通过（结束 load 75.2、73.5）。即这个几何本身不依赖修复，修复前失败的证据在 Browser Mode 与原 500px 复现。
   - 修复后 E2E 3 次全部通过：起步 load 114.3、111.5、29.0（1 分钟值），耗时 153.8 / 43.4 / 44.0 秒（含每次打包）。
   - Browser Mode：`reading-position.browser.test.tsx` 21 例修复后连续 3 次全过（load 13–127）。相邻的 `integrated-detail` 与 `timeline-navigation` 两个文件修复后第 1 次（load 48）各有 1 例超时/断言失败；切回原 hook 在 load 80 下同样出现 `integrated-detail` 超时（bash 变体 20.8 秒），之后修复版连续 3 次 21/21 通过（load 49–68），判定为负载所致，不是本改动引入。
   - `pnpm run typecheck`、`pnpm run lint` 通过；`pnpm run format:check` 报 6 个文件（`process-timeline.css` 与 `docs/ui/*.html`），都不在本票改动内，集成分支上已存在。
7. **未覆盖**：票 14 全量第 3 次在同一 E2E 第 75 行（组内滚轮时外层 `scrollTop` 应不变，`3941.5` ≠ `3443.5`）的失败本票没有复现，不确定是否同源，留给票 19。没有静默验证真实触控板的惯性滚动（多帧 wheel），修法对每个 wheel 都按当时实际位置结算，原理上覆盖。
8. **合入集成分支后（含票 18 的 15913908）重跑**：`reading-position.browser.test.tsx` 21/21 通过（起步 load 17.6）；`reading-position.e2e.test.ts` 单跑通过，29.4 秒（起步 load 16.3）。
