# 14: 全量运行中剩余的 6 例偶发失败

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 01–13 完成后，`pnpm run test` 全量（集成分支 `440d68f3`，起步 load 13.3）仍有偶发失败：只在全量或负载下失败，单独运行大多通过。逐例定位并修复后，全量连续 3 次通过。

**依据:** 票 06 的 Comments，以及 [实测记录](../evidence/2026-12-03-test-runs.md)。

**Blocked by:** None (can start immediately)

| 用例 | 现象 | 已知线索 |
| --- | --- | --- |
| `timeline-navigation.browser` › finish locating while another group animates | `Inspect record 4` 的 `click()` 一直等不到 stable，20 秒超时；单独运行 3 次失败 1 次（load 10） | 用例每帧点另一组 header 并推送 live 文本，目标按钮位置每帧都在变；属用例同步缺陷，与负载无关 |
| `project-row.browser` › light：项目置顶失败保留原位 | `Project details` region 严格模式命中 2 个；单独运行 3/3 通过 | 疑似上一例的 hover card 在全量时序下没有关掉 |
| `sidecar-process.test` › inspectQuit | 默认 5 秒超时（实测 5.2 秒）；单独运行 3 次失败 1 次 | 会启动真实 Electron 子进程；放宽预算需按测试约定给出依据 |
| `reading-position.browser` | `reading 'pause'` TypeError；单独运行 3/3 通过 | 未定位 |
| `session-move.browser` | `5.14 ≥ 8`；单独运行 3/3 通过 | 未定位 |
| `packages/ui/src/index.test.ts` › 经包名的 exports 解析到源码入口 | `test:unit` 4 次超时 1 次（load 25） | 冷启动时 `import('@coko/ui')` 要转换整个包，耗时接近 5 秒 |

逐例判断方式同 01：用例同步有缺陷就修用例；测出产品缺陷就修实现，不放宽断言。

- [x] 每例在 Comments 记下根因与修法
- [ ] `pnpm run test` 全量连续 3 次 0 失败

## Comments

分支 `test-audit/14-intermittent`。逐例先复现再修；3 例是用例同步缺陷，1 例是产品缺陷（hover card），1 例用例掩盖了产品缺陷（子菜单边距），1 例是预算与内部 deadline 不一致，1 例是用例导入范围过大。

1. **`project-row.browser` › light：项目置顶失败保留原位**（产品缺陷 + 用例未设定指针）
   - 复现：在用例里记录 `pointerover`，渲染时停在上一用例留下位置（248,230）的指针落在 `pi` 项目行上，`pi` 的 300ms 打开计时器开始计时；随后点击本行把指针移开。负载下两张卡片同时打开，严格定位命中 2 个。
   - 根因：两行的 `HoverCard` 都是受控用法（`open={details}`）。Radix 的 `useControllableState` 的 setter 用当次渲染的 `open` prop 判断是否调用 `onOpenChange`；打开计时器回调已调用 `onOpenChange(true)`、React 还没提交 `open=true` 时处理到指针离开（负载下输入事件先于渲染任务），关闭计时器拿到的仍是 `open=false` 的旧 setter，150ms 后比较 `false === false` 不回调，卡片停在打开状态，直到再次悬停那一行。用户可遇到，只是窗口很窄。
   - 修法：`packages/ui/src/components/hover-card.tsx` 的 `HoverCard` 在受控时用 `flushSync` 包住 `onOpenChange`，打开状态在计时器回调内同步提交，离开时拿到的是新 setter（`session-row`、`project-row` 两个受控用法都经过这里；`queue-card` 是非受控，不变）。新增 `hover-card.browser.test.tsx`：在 `onOpenChange(true)` 返回后的微任务里派发 `pointerout`，确定交叠位置；改前 `expected [ true ] to deeply equal [ true, false ]`，改后通过。`project-row` 用例把已有的“只剩一张详情卡”等待提前到第一次严格定位之前，注释写明指针来源。
2. **`session-move.browser` › submenu search…remains inside a narrow window**（`5.14 ≥ 8`，产品缺陷被用例掩盖）
   - 复现：逐帧记录子菜单位置，390×440 窗口下子菜单从 left 17 滑入，动画结束停在 left 1。原用例在 `right ≤ 382` 第一次成立（动画第一帧）后立即读 left，读到的是滑入途中的值；负载下读得晚，读到 5.14。等动画结束再读（`settled()`）后稳定失败：`expected 1 to be greater than or equal to 8`。
   - 根因：子菜单共用的 `min-w-40`（160px）压过本菜单的 `max-w-(--radix-dropdown-menu-content-available-width)`：左右两侧可用宽度都不到 160px 时菜单越过 8px 的 collisionPadding。
   - 修法：`session-move-menu.tsx` 的子菜单加 `min-w-0`，宽度只受可用宽度约束；用例改为 `await settled()` 后读最终位置，三个断言不变。只改了这一个声明了可用宽度的子菜单，共用的 `DropdownMenuSubContent` 未动。
3. **`reading-position.browser` › reversing a manual fold**（`reading 'pause'` TypeError，用例同步缺陷）
   - 根因：折叠/展开动画只有 160ms（`--conversation-flow-duration`）。用例经 Playwright 点击后才去取动画；点击要等驱动往返才返回，负载下返回时展开动画已经结束并被取消，`getAnimations()` 为空，而 `poll(() => getAnimations()[0] !== closing)` 对 `undefined` 也成立。复现：第二次点击后加 200ms 等待，稳定得到同样的 TypeError。
   - 修法：两次点击改为页面内 `flushSync(() => button.click())`：同步分发并提交，动画由布局 effect 在同一任务里创建，紧接着暂停，不再依赖往返时长；`opening` 断言为不同于 `closing` 的动画。改后在 load 34–98 下整文件连跑 3 次通过。
4. **`timeline-navigation.browser` › finish locating while another group animates**（stable 等待 20 秒超时，用例同步缺陷）
   - 复现：逐帧记录 `Inspect record 4` 的位置：pump 每帧给记录列表追加一行，约第 7 帧起列表跟随末尾，按钮每帧上移 30px，随后滚出可视区。Playwright 的 stable 要求连续两帧不动，点击若晚于这几帧就永远等不到；空闲时点击往返短，落在列表填满之前才通过。
   - 修法：等 pump 跑过一帧后在页面内直接 `click()`。被测的是定位与 pump 的交叠，原有的 `updates > 1` 与另一组 `data-flow-motion` 断言保留。整文件连跑 3 次：前 2 次通过；第 3 次（load 约 88）本例通过，同文件另一例 `picker stays waiting after a miss…` 的 Playwright `click` 等满 20 秒超时，记在下面观察。
5. **`sidecar-process.test` › inspectQuit 等**（默认 5 秒超时，预算与内部 deadline 不一致）
   - 等待对象：真实 Electron（RUN_AS_NODE）子进程启动到 ready，以及 stop 的固定升级等待（shutdown 1s → SIGTERM 1s → SIGKILL 2s）。用例自己给 `readyMs` 的内部上限是 15 秒，外层 5 秒反而更短，违反 testing.md“测试内部 deadline 必须明显短于外层等待上限”：超时时报的是 Vitest 用例超时，不是 `sidecar-timeout`。实测：load 63–81 下文件第一例冷启动 4.8 秒，SIGKILL 用例 2.3–3.0 秒、SIGTERM 1.3–1.9 秒；票 06 与审查修复的全量里分别是 inspectQuit 5226ms、SIGTERM 5592ms 超时。
   - 修法：`describe` 级 `timeout: 40_000`，取最长用例的内部上限之和（两次启动 2×15s + inspect 0.5s）再留余量，让内部 deadline 先报；到达即返回，断言不变，注释写明依据。
6. **`packages/ui/src/index.test.ts` › 经包名的 exports 解析到源码入口**（冷启动接近 5 秒）
   - 根因：用例名说的是解析，却 `await import('@coko/ui')` 转换并求值整个 ui 包（load 17 下 0.8 秒，load 25 冷启动贴近 5 秒）；而且原断言只检查“是个对象”，解析到别处也通过。
   - 修法：改为 `expect(import.meta.resolve('@coko/ui')).toBe(new URL('./index.ts', import.meta.url).href)`，直接断言解析到源码入口，不导入；包的求值由大量导入 `@coko/ui` 的渲染层测试覆盖。改后 1.3 秒（含转换）。
7. **（协调者转来，票 15 全量中出现）`branches.e2e` › CW-77 第 68 行 Escape 后等焦点回到“分支”项超时**（产品缺陷）
   - 复现：在用例里记录焦点与按键、在页面里记录 `onOpenChange` 调用栈后单跑，2/3 次失败：Escape 关闭子菜单、焦点回到触发项后约 20ms 子菜单又打开，焦点移进搜索框。再打开来自 Radix 子菜单触发项的计时器回调，时间正好是点击后 100ms。CPU 节流（renderer 4–12 倍）下未复现，说明不是渲染慢，而是按键早于计时器到期。
   - 根因：Radix 的 `MenuSubTrigger` 在指针移入（`pointermove`，子菜单未开时）排 100ms 悬停打开计时器，点击打开时不清除；用例点击后到第二次 Escape 之间的键盘操作有时不到 100ms（负载下输入事件先于到期的计时器执行），计时器到期时子菜单已关，于是 `onOpenChange(true)` 重新打开它。真实用户在悬停后 100ms 内点击并按 Escape 也会遇到。
   - 修法：`project-git-menu.tsx` 记一个“悬停打开可用”标记：子菜单关闭（Escape、选择分支、Radix 的关闭回调）时置否，触发项上的指针移入、按键、点击时置是；置否期间忽略 `onOpenChange(true)`。指针离开触发项时 Radix 自己会清除计时器，再次移入是新的悬停，照常打开；键盘打开先经触发项的按键，也照常。新增 `branches.browser.test.tsx` 用例：指针移入期间扣住 100ms 计时器（替换 `window.setTimeout`，`finally` 恢复），点击打开、Escape 关闭后再执行它；改前 `expected <div data-side="left" …> to be null`，改后通过。修复后带同样插桩的 E2E 单跑 2/2 通过。

**观察**：`timeline-navigation.browser` › `picker stays waiting after a miss…` 在 load 约 88 时 Playwright `click` 等满 20 秒超时一次（本票没有改这一例），没有单独复跑；如在下面的全量中再出现再处理。

### 全量运行

命令：`lockf e2e.lock pnpm run test --reporter=default --reporter=json`（脚本 `14-full.sh`，后台运行，`ELECTRON_RUN_AS_NODE` 已 unset）。

| 次 | 提交 | 起步 load（1/5/15） | 结束 load | 墙钟 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 1 | a7412c72（已 merge 含票 15 的集成分支） | 10.65 / 12.29 / 25.87 | 26.74 / 33.51 / 33.82 | 1081 秒 | 580 个文件、4468 例：4455 通过、4 失败、9 跳过。本票 6 例与 CW-77 都通过；前台与 Dock 检查 1736 次采样 0 违规。失败的 4 例都是新出现的，见第 8–10 项 |
| 2 | 180cc3a8（加第 8、9 项修复） | 9.44 / 13.86 / 22.48 | 28.68 / 28.64 / 27.89 | 859 秒 | 580 个文件、4468 例：4458 通过、1 失败、9 跳过。本票 6 例、CW-77、第 8–10 项都通过（reading-position.e2e 这次通过）；前台与 Dock 1508 次采样 0 违规。失败 1 例为新出现的，见第 11 项 |
| 3 | 180cc3a8（第 2 次之后只改了本文件） | 5.68 / 9.81 / 17.80 | 49.72 / 46.62 / 34.58 | 911 秒 | 580 个文件、4468 例：4455 通过、4 失败、9 跳过。本票 6 例、CW-77、第 8、9、11 项都通过；前台与 Dock 1534 次采样 0 违规。失败：第 10 项（reading-position.e2e，这次是第 75 行内外层滚动断言 `3941.5` ≠ `3443.5`）与新出现的 3 例，见第 12–14 项 |

验收项 2（连续 3 次 0 失败）**未达到**：3 次全量里本票 6 例与 CW-77 都没有再失败，但每次都冒出此前没见过的负载下偶发失败（结束 load 27–50，其他子代理同时在跑），其中第 10、11 项指向产品问题、超出本票。

全量第 1 次新出现的失败：

8. **`packages/agent/src/checkpoints/tracker.test.ts` › 同一锚点下对同一文件两次 edit 只备份一次…**（用例假设了并行执行的顺序）：第二批的 `e2`（改 notes.txt）与 `w1`（写 src/new.txt）在同一条助手消息里，不同文件的写类工具并行执行（`tools/builtin/file-mutation-queue.ts` 只串行同一路径），两者的 `file_change` 先后不定；失败时 new.txt 的记录排在 notes.txt 第二次修改之前。改为断言共 3 条、按文件过滤后各自的顺序（同一文件的记录仍要求按修改顺序）。单跑 5 次通过。
9. **`packages/ui/src/app-frame/app-frame.browser.test.tsx` › 展开与收起平滑分配两栏宽度… / 拖拽会中断尚未结束的展开动画…**（`expected 0 to be greater than 0`，同第 3 例的类型）：开合是 240/180ms 的 CSS 过渡，经 Playwright 点击往返后再 `poll(getAnimations().length > 0)`，负载下过渡已经结束。复现：点击后加 400ms 等待，稳定得到同样的错误。修法：取中点的两例在渲染后把 `--local-right-panel-enter/exit-duration` 临时设为 1000s（frame 元素的内联样式），取到动画后照旧按时长的一半停住，进度与原时长相同；第一例在最后一次重新展开（要等它自然结束）之前恢复原时长。加 400ms 等待后改后通过、去掉保持则失败；整文件连跑 3 次通过。
10. **`apps/desktop/e2e/reading-position.e2e.test.ts` › native App: a real reading gesture holds streamed output…**（点击“返回底部”等满 30 秒）：测出产品缺陷，超出本票，未修。用例只等内容高于 1000px 就滚轮，插桩单跑 3 次中 2 次手势落在 Run 结束之后（此时通过）；让第二次模型调用停在测试时钟上、在 Run 仍进行时做手势后放行，单跑 3 次全部失败：2 次离底部 549px 却没有“返回底部”（与全量的失败相同），1 次阅读位置移动 164px。复现补丁与分析见共享笔记 `followup-14-reading-position-held-after-run-end.md`、`followup-14-reading-position-gate.diff`。用例保持原样。
11. **`apps/desktop/src/renderer/app/right-panel-shortcuts.browser.test.tsx` › zh: fullscreen and tab-close tooltips…**（第 45 行等“退出全屏”提示超时）：未修。插桩看到用例通过依赖点击全屏时 Chromium 补发的 `pointerleave`（按钮所在子树被重排、指针没动）先于悬停到达；按 testing.md 改为先 `unhover` 再悬停后反而 3/3 失败：指针移开再回到按钮，事件都到达，提示仍不打开。疑似全屏切换后再悬停不出提示的产品问题，原因未查清，单跑原用例 3/3 通过。证据与待办见共享笔记 `followup-14-fullscreen-tooltip-rehover.md`。
12. **`apps/desktop/src/renderer/features/conversation/integrated-detail.browser.test.tsx` › actual App joint: read height changes follow the group…**（`expected 0 to be greater than 0`）：与第 3 例同型，经 Playwright 点击收起后再 `poll(getAnimations().length > 0)`，160ms 的收起动画已结束。同样改为 `flushSync(() => groupHeader.click())` 后同步取动画；整文件连跑 3 次通过（未另做延迟复现）。
13. **`tests/integration/sidecar-goal.test.ts` › wait_jobs：Goal 进入 waiting-external…**（第 485 行 `starts` 只有 2 条，少了第 2 轮 `goal` 触发的 run_start）：未定位，未修。用例在 Goal `complete` 后立即读事件流，疑似最后一轮的 run_start 与 Goal 状态更新到达顺序在负载下不同；需要单独复现。
14. **`apps/desktop/e2e/terminal-details.e2e.test.ts` › terminal command input…**（第 51 行等 `first output\n` 超过 10 秒）：未定位，未修。用例已用文件闸门同步命令就绪；失败时 load 约 50，可能是输出到达或渲染超过 E2E 的 10 秒默认等待，需要单独复现后按 testing.md 给出依据再决定。

### 协调者记录（2026-12-04）

已合入集成分支 `claude/test-audit-14-15`。合入后定向运行改动涉及的 12 个文件（起步 load 7.7，1/5/15 分钟为 7.73 / 23.97 / 27.53）：111 通过、1 失败，失败的是 `project-row.browser` 第 125 行新提前的"只剩一张详情卡"等待超时（没有保留实际计数）。之后 8 个浏览器文件连跑 2 次 87/87 通过，`project-row` 与 tracker、sidecar-process 一起连跑 6 次 21/21 通过，未再复现。第 1 例的修复可能还没覆盖全部时序，留待观察。

验收项 2 未达到，本票不关闭。第 10、11、13、14 项和 `project-row` 这次复现需要另行处理。

### 关闭（协调者，2026-12-04）

按用户决定拆票后关闭。原定 6 例和 CW-77 已修好并合入，3 次全量里都没再失败；验收项 2 未达成，转入新票：

- 第 10 项（Run 结束后阅读位置不保持）→ [票 16](16-reading-position-after-run-end.md)，复现补丁存为 [evidence](../evidence/2026-12-04-reading-position-gate.diff)
- 第 11 项（全屏切换后提示不出现）→ [票 17](17-fullscreen-tooltip-rehover.md)
- 第 7 项涉及的其他子菜单 → [票 18](18-submenu-hover-timer-reopen.md)
- 第 13、14 项，“观察”中的 picker 用例，`project-row` 合入后的那次复现，以及“全量连续 3 次 0 失败”的验收 → [票 19](19-full-run-zero-failures.md)

