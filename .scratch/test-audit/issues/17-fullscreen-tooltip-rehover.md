# 17: 全屏切换后移开再悬停，“退出全屏”提示不出现

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 点击右栏“全屏”后，指针移开再回到同一按钮，`pointerover` 和 `pointermove` 都到了，但 600ms 后 tooltip 仍是 `closed`。先确认真实应用里是否也复现：复现就修实现；不复现就说明用例环境的差异。用例改为由测试显式设定指针状态（先移开再悬停）后应稳定通过。

**依据:** 票 14 Comments 第 11 项。`apps/desktop/src/renderer/app/right-panel-shortcuts.browser.test.tsx` › zh: fullscreen and tab-close tooltips contain only the action label 在全量中第 45 行超时（结束时 load 28.7），单跑 3/3 通过。

**Blocked by:** None (can start immediately)

- 已知：原用例能通过，是因为点击全屏时子树重排，Chromium 补发的 `pointerleave` 先于悬停到达。改成先 `userEvent.unhover` 再悬停后，单跑 3/3 失败。
- 怀疑（未证实）：点击关闭提示、内容退出期间，Radix Provider 的 `isPointerInTransitRef` 被置上后没有复位。

- [x] 在真实应用中确认是否复现，Comments 记录结论与根因
- [x] 用例先移开指针再悬停，整文件连跑 3 次通过

## Comments

分支 `test-audit/17-fullscreen-tooltip-rehover`。结论：产品缺陷，已修；原用例失败里另有一类是 Radix 的过渡区与单次指针移动的交叠，属用例环境差异，用例显式等待后稳定。

1. **根因（产品缺陷）：提示在退出动画期间被重新打开时，把自己关掉。** Radix Tooltip 1.3.0 打开时派发全局 `tooltip.open` 事件让其余提示关闭；本提示的内容在退出动画（`animate-out`，约 150ms）期间仍挂载，也监听这条事件，于是刚打开就被自己关掉。触发处的 `hasPointerMoveOpenedRef` 已置上，指针不离开按钮，再怎么移动也不会打开。票 14 怀疑的 `isPointerInTransitRef` 不是这一例的原因（见第 2 项）。插桩证据：Browser Mode 单跑中失败那次，回到按钮的 `pointermove` 之后同一帧内 `data-state` 先开后关、退出中的内容被移除，之后再在按钮上移动仍为 `closed`；通过的两次，回到按钮时退出内容已卸载。
2. **用例环境差异：第一次指针移动被过渡区吞掉。** 指针离开触发处或内容时，挂载中的内容（包括正在退出的）建立“移向内容”的过渡区，`isPointerInTransitRef` 置上，检查过渡区的 document `pointermove` 监听要到下一次渲染后才挂上。Playwright 的 `hover()` 只发一次移动，这一次落在其他触发处时被忽略，提示不开；真实鼠标随后的移动会打开它。本票改测试后出现的第 55 行“关闭浏览器”提示超时就是这一类：点“退出全屏”后其提示还在退出，指针经侧栏入口移到关闭按钮，唯一一次移动被忽略（插桩：`pointermove Close Browser` 之后 1 秒仍 `closed`）。
3. **真实应用确认。** 临时 E2E 探针（已删除）用 harness 启动打包应用、建会话、打开右栏，用 `page.mouse` 分步移动模拟真实指针：悬停“全屏”出提示 → 点击 → 移开（3 步）→ 回到按钮（3 步）→ 在按钮上抖动 8 次（每次 60ms）→ 再等 3.4 秒。经 CDP `Animation.setPlaybackRate(0.1)` 把退出动画放慢到约 1.5 秒，使返回稳定落在退出期间（相当于负载高或手快）；未放慢时在 load 56–75 下驱动往返超过 150ms，返回都晚于退出结束，7/7 正常，复现不了。
   - 修复前（起步 load 49.2，结束 114.3）：快速返回 5/5 停在 `closed`、无提示；退出后再返回 2/2 正常。
   - 修复后（起步 load 97.6，结束 44.7）：7/7 打开（快速返回 2 次 instant-open、3 次 delayed-open）。
4. **修法。** `packages/ui/src/components/tooltip.tsx` 的 `Tooltip` 一律以受控方式交给 Radix（未传 `open` 时用内部 state 承接 `defaultOpen`），注释写明原因。Radix 受控 setter 以当次渲染的 `open` 判断：自关发生在 `onOpenChange(true)` 回调内、React 还没提交时，是 false→false，不回调；其余提示的 `open` 为 true，仍照常关闭。现有 3 处受控用法（`session-status-bar`、`context-ring`、`panel-tabs`）本就走受控分支，不变。
5. **先红后绿。** 新增 `packages/ui/src/components/tooltip.browser.test.tsx`：悬停出提示后在页面内 `flushSync` 点击、同步暂停退出动画，移到另一按钮再回来，断言触发处进入 `*-open` 且 400ms 后仍保持。修复前失败（`data-state="closed"`），修复后通过，连跑 3 次通过；`ui-browser` 全项目 20 文件 93 例通过（起步 load 63.9）。
6. **用例改动。** `right-panel-shortcuts.browser.test.tsx` 加 `tooltipExited()`（等 `[data-slot="tooltip-content"]` 卸载），在两处点击关闭提示之后、移动指针之前调用；点击全屏后改为先 `unhover` 再 `hover`，由用例设定指针状态，不再依赖重排时 Chromium 补发的 `pointerleave`。断言未放宽。
   - 只加 `unhover`/`hover`、未修复未等待时整文件 2 次：第 1 次失败 3 例（en 第 47 行“退出全屏”超时；zh 第 55 行；另有第 88 行 `expect.poll` 超时，load 8.8→12.1）；第 2 次失败 2 例（en 第 47 行、zh 第 55 行）。
   - 修复后未等待：3 次中 1 次失败（en、zh 都在第 55 行，即第 2 项），load 52.6→74.7。
   - 修复 + 等待：整文件连跑 3 次 5/5 通过，起步 load 28.3、31.7、48.0，结束 78.0。
7. **其他。** 回归时 `app.browser.test.tsx` › keeps the right page mounted through fullscreen… 在 7 文件并行（load 63.9→46.3）中失败一次：`expected 512 to be 512.390625`（第 817 行）。`centerWidth` 在面板宽度四舍五入到 648 时就读取，面板过渡可能还差亚像素；单跑 2/2 通过，与 tooltip 无关，未改，留给票 19。`typecheck`、`lint` 通过；`format:check` 报 6 个本票未改的文件（`process-timeline.css` 与 `docs/ui/*.html`），集成分支原样如此。共享笔记：`17-tooltip-exit-races.md`。

8. **合入集成分支后。** 合入 `claude/test-audit-16-19`（含票 18 的 dropdown-menu 改动）后重跑：`tooltip.browser` 1/1、`right-panel-shortcuts.browser` 5/5 通过，`typecheck` 通过；起步 load 18.4。
9. **审查追问：一律受控后，打开计时器与渲染提交之间的关闭会落空（确认为回归，已修）。** Radix 受控 setter 以当次渲染的 `open` 判断是否回调：打开计时器调用 `onOpenChange(true)` 后、React 提交前，经 `handleClose` 的关闭（点击、失焦、滚动、其他提示打开）比较到旧的 `false`，不回调，提示停在打开状态。`tooltip.browser.test.tsx` 新增两例：替换 `window.setTimeout`，在 300ms 打开计时器回调返回后的微任务里分别派发“指针离开”（`pointerout` + 原生 `pointerleave`，随后在远处派发一次 `pointermove`）和“点击”，与各实现在何处回调 `onOpenChange` 无关。三种实现的结果：
   - 原实现（非受控）：退出期间重开 ×，离开 ×，点击 ✓。离开这一例原实现也失败：离开时内容还没挂载，没有建立过渡区，之后的移动不会关闭它（Radix 原有行为，只经 `onTriggerLeave` 清计时器）。
   - 第一版（一律受控）：退出期间重开 ✓，离开 ×，点击 ×（回归，`expected 'delayed-open' to be 'closed'`）。
   - 现版（一律受控 + `flushSync` 提交开关，同 hover-card）：3 例全过，连跑 3 次通过。
   - `flushSync` 不破坏自关 no-op：Radix 的 `onChange` 先派发 `tooltip.open`、后调用 `onOpenChange`，自关比较时 `open` 仍为 `false`。打开在计时器回调内同步提交，内容挂载并登记离开监听，之后的关闭都拿到 `open=true` 的 setter。
   - 回归：`ui-browser` 全项目 20 文件 95 例通过；`right-panel-shortcuts.browser` 连跑 3 次 5/5；`app.browser` 整文件 2 次 45/45；`context-ring`、`session-status-bar`、`composer` 通过，日志无 `flushSync` 警告。5 文件并行那次（load 约 210）`app.browser` › sidebar tabs reorder 与 `session-row` › long titles（截图等满 20 秒）失败，单跑分别通过，整文件 `app.browser` 又 2/2 通过，判断为负载所致。`typecheck` 通过；`lint` 第一次在 load 约 200 时退出码 1 且无输出，重跑通过。起步 load 225.5（极高）。

### 关闭（协调者，2026-12-07）

已合入集成分支 `claude/test-audit-16-19`，验收项见上。修法为 `Tooltip` 在 `onOpenChange` 中用 `flushSync` 同步提交，覆盖退出动画中重新悬停、提交前离开、提交前点击三种时序；票 19 的 3 次全量均通过。遗留：Radix Tooltip 有时在生命周期内回调 `onOpenChange`，每次全量因此输出约 40 条“flushSync was called from inside a lifecycle method”警告，相关用例都通过，未处理。Trigger 的 `onFocus` 同样会排打开计时器，未专门覆盖。
