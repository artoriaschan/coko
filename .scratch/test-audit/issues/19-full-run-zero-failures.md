# 19: 全量运行剩余偶发失败，连续 3 次 0 失败

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 承接票 14 未达成的验收。票 14 修完原定的 6 例后，3 次全量（`pnpm run test`，结束时 load 27–50）每次仍有新的偶发失败。产品问题已拆到 16、17；本票逐例定位下表的失败，判断方式同票 01：用例同步有缺陷就修用例；测出产品缺陷就修实现或另开票，不放宽断言。

**依据:** 票 14 Comments 第 13、14 项，以及“观察”和“协调者记录”两段。

**Blocked by:** 16、17（这两例不修，全量仍会偶发失败；表内各例的定位可以先做）

| 用例 | 现象 | 已知线索 |
| --- | --- | --- |
| `tests/integration/sidecar-goal.test.ts` › wait_jobs：Goal 进入 waiting-external… | 第 485 行 `starts` 只有 2 条，少了第 2 轮由 `goal` 触发的 run_start | 用例在 Goal `complete` 后立即读事件流；怀疑负载下最后一轮的 run_start 与 Goal 状态更新到达顺序不同 |
| `apps/desktop/e2e/terminal-details.e2e.test.ts` › terminal command input… | 第 51 行等 `first output\n` 超过 10 秒（load 约 50） | 命令就绪已用文件闸门同步；可能是输出到达或渲染超过 E2E 默认的 10 秒等待 |
| `project-row.browser` › light：项目置顶失败保留原位 | 第 125 行“只剩一张详情卡”的等待超时一次（合入票 14 后定向运行，load 约 24），之后连跑 8 轮未复现 | 票 14 已修受控 HoverCard 的计时器交叠，可能还有其他时序没覆盖；没保留实际卡片数 |
| `timeline-navigation.browser` › picker stays waiting after a miss… | Playwright `click` 等满 20 秒超时一次（load 约 88，单文件运行） | 同文件另一例的问题是目标按钮每帧移动，本例未查 |

- [ ] 每例在 Comments 记下根因与修法（或转出的票号）
- [x] `pnpm run test` 全量连续 3 次 0 失败

## Comments

分支 `test-audit/19-full-run-zero-failures`（基于集成分支 f51ece32）。第一阶段：逐例定位表内 4 例，未跑全量。机器上同时有其他子代理在跑，各次运行的 load 照实记在下面；“加压”指另起 8–16 个 `yes` 进程。

1. **`sidecar-goal` › wait_jobs**（用例同步缺陷）
   - 根因：`update_goal(wait_jobs)` 是第一轮 Goal Round 中的工具调用，`waiting-external` 在这一轮还没结束时就提交了。用例看到它就放行 Job；负载下 Job 先于第一轮的最后一次模型调用结束，`job_end` 的通知进入仍在进行的第一轮，模型在同一轮里接着调用 `update_goal(complete)`，不会再开始第二轮。于是 `starts` 只有 2 条，phases 仍是 `running → waiting-external → running → complete`，与全量里的失败完全一致。这与 [Goal](../../../docs/subsystems/goal.md) 的规格相符（Job 全部结束后回到 running，Session 空闲时才立即发起下一轮），不是产品缺陷。
   - 复现：给第一轮最后一条 faux 回复（`waiting for the build`）加 `delayMs: 2000`，单跑本例稳定得到同样的 `expected [ …(1) ] to deeply equal [ …(2) ]`（load 12）。
   - 修法：放行 Job 前先等第一轮的 `run_end`（第 2 条 `run_end`），注释写明原因。带着 `delayMs: 2000` 时改后通过；去掉延迟后整个文件 13 例通过。
2. **`terminal-details.e2e` › terminal command input…**（用例同步缺陷，同型一处一并修）
   - 根因：用例的命令用 `fs.watch('.')` 监听闸门文件，装上监听后写 `ready`，用例看到 `ready` 才写 `emit`。macOS 上 `fs.watch` 目录用 FSEvents，`fs.watch` 返回时事件流还没开始，之后写 `ready` 不能保证监听已经生效；`emit` 在这个窗口里写入就收不到事件，命令一直不输出 `first output`，直到 `release` 才一起输出。不是输出慢：成功时 `first output` 在写 `emit` 后 83–108ms 出现，失败时 10 秒内一点输出都没有（插桩记录到卡片里没有 `[data-terminal-output]`，状态 running）。
   - 复现：加压 16、`repeats: 4` 单跑（起步 load 31，结束 209），5 次中 3 次失败，现象与全量相同。独立实验（`notes/19-fsw-exp.mjs`：子进程 `fs.watch` 后写 ready，父进程见到 ready 立即写 emit）在 load 50 下 20 次中 2 次收不到事件。
   - 修法：命令改为每 20ms 轮询闸门文件（`setInterval` + `existsSync`），不依赖监听生效的时机；断言不变。`diagnostic-progress.e2e` 的命令用同样的 `fs.watch` 等 `release`，有同样的窗口（`release` 在监听生效前写入则 Run 不结束），一并改为轮询。改后同样加压 16、`repeats: 4`（起步 load 33，结束 97）：terminal-details 5/5、diagnostic-progress 1/1 通过。
3. **`project-row.browser` › light：项目置顶失败保留原位（第 125 行）**（复现一次，根因未查清，转笔记）
   - 复现：load 约 35–65 下单跑该文件 12 次，1 次在第 125 行失败。失败截图（共享笔记目录 `19-pr-fail-1502.png`）上本行卡片后面叠着一张底边约 y=313 的卡片，位置与高度对应 `pi` 行的详情卡：渲染时停在 `pi` 行上的指针（上一例留下的 248,230）打开的卡片，在指针离开 `pi` 行 1 秒以上后仍然打开，与票 14 当初“命中 2 张”的症状相同，票 14 的 `flushSync` 没有覆盖这条路径。
   - 定位进展：插桩记录 Radix 计时器的排定、到期与清除和指针事件，另跑 40 次（load 9–229，部分加压）未再现；正常时序里点击晚于 300ms 时 `pi` 卡片会先打开，随后都被 pointerdown 或 150ms 关闭计时器关掉。单独实验证实一条会让卡片停住的路径：Radix HoverCard 的 Trigger 在两次 `pointerenter` 之间没有离开时，第一个 300ms 打开计时器泄漏，离开后它仍会打开卡片且再无关闭计时器。但 40 次插桩运行里 `pi` 都只收到一次 enter，没有证实本例走的是这条路径。
   - 处理：没有改产品。等待条件改为按卡片标题比较（仍要求只剩本行一张，不放宽），下次失败直接报出还开着哪几张。复现材料、实验与待办见共享笔记 `followup-19-project-row-neighbor-card-stuck.md`。
4. **`timeline-navigation.browser` › picker stays waiting after a miss…**（未复现）
   - 尝试：本例加 `repeats: 9` 单独运行 2 次（加压 12，load 27–80）、整文件运行 3 次（加压 12，load 37–80）、与 branches / project-row / session-move / session-row / hover-card 等一起运行 3 次（加压 8，load 47–117），另有与票 14 改过的 6 个文件一起的 4 次：本例累计 80 次以上全部通过，同文件其他用例也都通过。票 14 那次失败没有保留失败行号和 Playwright 的调用日志，无法确定是哪一次点击在等。
   - 排查过的可能：本例点击的按钮（Pick from timeline、Display format 菜单项、Fullscreen / Exit fullscreen、Collapse / Open sidebar、Close Session diagnostics）都不在持续动画中，诊断面板没有无限动画（`diagnostic-table.tsx` 只有一次性的背景高亮）；同文件“动画中定位”那例的逐帧 pump 在本例之后运行，不会影响本例。
   - 处理：未改。若在全量中再出现，失败输出会给出行号和 Playwright 的调用日志（"waiting for … stable" 或 "… intercepts pointer events"），据此再定位。

**观察（不在本票表内，记下供协调者判断）**

- `integrated-detail.browser` › `actual App joint: read / bash height changes…` 第 173 行 Playwright 点击组标题等满超时：与票 14 改过的 6 个 desktop-renderer 文件一起连跑 4 次（起步 load 30–63），第 3 次 2 例、第 4 次 1 例失败。调用日志显示滚动到组标题后又被拉回（"element is outside of the viewport"，最后报上方历史段落拦截指针）。涉及阅读位置保持（票 16 的范围），未处理，见共享笔记 `followup-19-integrated-detail-header-click.md`。
- `project-row.browser` › dark 第 123 行“悬停时长项目名自动横向滚动”等 5 秒超时一次（带计时器插桩、加压、load 约 50）：截图中行处于悬停样式，卡片已打开，标题停在起点。只见过这一次，插桩替换了 `window.setTimeout`，不排除是插桩影响，未定位。截图 `19-pr-fail-title-dark.png`。

**第 3 例续：修 HoverCard 的打开计时器泄漏（协调者 2026-12-07 要求）**

- 缺陷：Radix HoverCard 的打开处理（`handleOpen`）只覆盖 `openTimerRef`，不清除上一个打开计时器。Trigger 或 Content 进入后没有离开又收到一次 `pointerenter`，第一个计时器泄漏；离开只清除第二个，泄漏的计时器到期后 `onOpenChange(true)`，此后没有关闭计时器，卡片一直打开。症状与第 125 行失败截图中 `pi` 卡片停住相同，但没有证明第 125 行走的是这条路径（见下）。
- 先红后绿：`packages/ui/src/components/hover-card.browser.test.tsx` 新增“进入后未离开又收到一次 pointerenter：离开后卡片不再打开”：对受控 HoverCard 的 Trigger 派发两次 relatedTarget 为 BODY 的 `pointerover`（React 每次都合成 `pointerenter`）再离开，用此后排定的 300ms 计时器作屏障（晚于泄漏的计时器到期）。改前 `expected [ true ] to deeply equal []`，改后通过；票 14 的受控 `flushSync` 用例仍通过。
- 修法：`packages/ui/src/components/hover-card.tsx` 的 `HoverCardTrigger` 与 `HoverCardContent` 记录指针是否已在元素内，重复的 `pointerenter` 调 `preventDefault()`，Radix 的 `composeEventHandlers` 随之跳过 `handleOpen`；调用方传入的 `onPointerEnter` / `onPointerLeave` 照常先调用。`HoverCard` 的受控 `flushSync` 未动。sidebar、dock 与 hover-card 的 browser 测试 13 个文件 123 例通过（load 6）。
- `pi` 行怎样收到两次 enter：没有复现。实验（临时文件，已删除）中指针静止时把指针下的子元素重新挂载或换成另一种元素，Chromium 补发的 `pointerover` 的 relatedTarget 是仍在文档中的父元素，React 视为内部移动，不再合成 enter；40 次插桩运行里 `pi` 都只排过一个 300ms 计时器。React 只在 relatedTarget 不属于 React 根（BODY、根外节点）或其 fiber 已被摘除时合成 enter，而指针离开 Trigger 时的 `pointerout` 目标在根内，React 会合成 leave，所以真实的“两次 enter 之间没有 leave”需要 `pointerout` 丢失（例如派发给已脱离文档的节点），本票没能构造出来，因此没有补 project-row 层的用例。
- 另一个同型入口没有改：Trigger 的 `onFocus` 也调用 `handleOpen`，悬停的打开计时器未到期时获得焦点同样会泄漏一个计时器。project-row 与 session-row 在焦点进入时把 `allowOpen` 置否，泄漏的计时器回调 `onOpenChange(true)` 会被忽略；`queue-card` 是非受控用法，未查。

### 第二阶段：全量

命令：`lockf e2e.lock pnpm run test --reporter=default --reporter=json`（脚本 `19-full.sh`，后台运行，`ELECTRON_RUN_AS_NODE` 已 unset），起止 load 为 1/5/15 分钟。

| 次 | 提交 | 起步 load | 结束 load | 墙钟 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 预跑 | a50cde7a（集成分支） | 8.03 / 10.79 / 30.83 | 17.99 / 19.88 / 26.68 | 760 秒 | 581 个文件、4477 例：4465 通过、3 失败、9 跳过；前台与 Dock 1421 次采样 0 违规。失败见下面 a、b，修后从第 1 次重新计数 |
| 预跑 2 | 41ffcdb5（a、b 修复） | 16.95 / 19.57 / 25.18 | 23.43 / 29.23 / 34.46 | 805 秒 | 4477 例：4466 通过、2 失败、9 跳过；前台与 Dock 1411 次采样 0 违规。失败见下面 c、d，修后从第 1 次重新计数 |
| 1 | b84531f0（c、d 修复） | 66.71 / 99.08 / 63.91 | 20.42 / 34.35 / 46.66 | 777 秒 | 581 个文件全部通过，4477 例：4468 通过、0 失败、9 跳过；前台与 Dock 1382 次采样 0 违规 |
| 2 | b84531f0 | 20.42 / 34.35 / 46.66 | 14.01 / 18.28 / 31.39 | 651 秒 | 4468 通过、0 失败、9 跳过；前台与 Dock 1228 次采样 0 违规 |
| 3 | b84531f0 | 14.01 / 18.28 / 31.39 | 11.26 / 12.86 / 21.81 | 596 秒 | 4468 通过、0 失败、9 跳过；前台与 Dock 1165 次采样 0 违规 |

a. **`app.browser` › project pin, rename and edit… 与 `project-row.browser` › CW-13/14/21/22**（第一阶段 ab6e82db 引入的产品回归，已修）：两例都在悬停行后等详情卡里的按钮（Edit project、Pin project）超时；`app` 那例单跑稳定失败，换回改前的 `hover-card.tsx` 后通过。插桩看到置顶后项目行在 DOM 中移到“已置顶”分组，Trigger 收到两次 `pointerenter`、中间没有 leave（指向已脱离节点的 pointerout 不经过 React 根，React 合成不出 leave）。这正是两次 enter 的真实来源；但 ab6e82db 把第二次 enter 直接跳过，第一次 enter 的打开请求又被行自己的逻辑拒绝（菜单、对话框刚关），卡片就再也打不开。
   - 改为：`HoverCard` 的受控用法只在 Trigger 处于 `:hover` 或 `:focus-within` 时接受 `onOpenChange(true)`（Trigger 的元素经 context 传给 Root），不再拦截 pointerenter；泄漏的打开计时器在指针离开后到期时被忽略，指针仍在行上时照常打开。`flushSync` 不变；非受控用法（`queue-card`）不变。第一阶段的回归用例（两次 enter 后离开不打开）改前红、改后绿；`app.browser`、sidebar、dock 与 hover-card 共 14 个文件 168 例通过。
b. **`scripts/source-references.test.ts`**（用例注释缺陷，已修）：票 16 合入的 `reading-position.browser.test.tsx:587` 注释写了“票 16 Comments 第 10 项”，违反源码不引用任务材料的检查。删去括号内的引用，注释其余不变。
c. **`session-row.browser` › keyboard focus does not open details…**（41ffcdb5 引入，已修）：第 263 行 Escape 后焦点应回到行，实际在 body。单跑该文件 5 次 1 次失败；换回改前的 `hover-card.tsx` 后 8/8 通过。41ffcdb5 的 `HoverCardTrigger` 每次渲染换一个新的回调 ref，Radix 的 Trigger 把它与 Popper 锚点等引用合成，每次渲染都先置空再设回。改为 `useCallback` 稳定的回调 ref 后单跑 16 次通过（其中 6 次加压 10，load 60–219）；`app.browser`、sidebar、dock、hover-card 共 14 个文件 168 例通过。置空如何让焦点落到 body 没有逐步核实。
d. **`run-control.e2e` › Run 中输入并回车 → 进入 Queue 卡…**（用例同步缺陷，已修）：第 59 行在看到 `started` 标记后立即 `isVisible()` 读暂停按钮，读到 false。标记只说明 Sidecar 里的命令已开始执行，界面的运行状态可能稍后到达；而且命令只 `sleep 3`，负载下这 3 秒可能在读之前就过完、Run 已结束。没有单独复现。改为：命令写标记后等闸门文件 `release`（`until [ -f release ]`），第一例在追加指令被接受（输入区清空）后放行，第二例（暂停）在 `POST …/pause` 成功返回后放行；暂停按钮的可见性改为 `expect.poll`。第三例（停止）原本用 `sleep 30` 撑住 Run，不变。改后整文件 3 例通过（load 5.5）。

验收项 2 满足：b84531f0（含集成分支 a50cde7a）上连续 3 次全量 0 失败，第 1 次起步 load 66.7（其他子代理并行），结束 load 11–20；日志与 JSON 报告为共享目录的 `19-full-f1/f2/f3.{log,json,meta}`。没有达到空闲起步，以上 load 均为实测。3 次中都没有出现第一阶段表内 4 例与 project-row 第 125 行的失败。

验收项 1 仍未勾：第 3 例（project-row 第 125 行）只复现过一次，修了一条会让卡片停住的路径（a 所述），但没证明就是那次失败的原因；第 4 例（picker）始终没有复现。两例的记录见上面第 3、4 项与共享笔记 `followup-19-project-row-neighbor-card-stuck.md`。

观察：3 次全量的 stderr 各有 40 条 React 警告“flushSync was called from inside a lifecycle method”，来自 app、frame-widths、right-panel-shortcuts、business-timeline、session-menu、layout-persistence、live-progress、timeline-navigation、developer 等 browser 文件。`hover-card.tsx` 之外只有票 17 的 `tooltip.tsx` 调用 flushSync（Radix Tooltip 会在生命周期内回调 `onOpenChange`），这些用例都通过，未处理。

### 关闭（协调者，2026-12-07）

用户决定关闭。已合入集成分支 `claude/test-audit-16-19`（`d14af0dc`）。验收项 2 达成：`b84531f0` 上连续 3 次全量 0 失败（起步 load 66.7、20.4、14.0，非空闲起步）。验收项 1 只部分达成，两例按观察记录关闭，不另开票：

- `project-row.browser` 第 125 行：只复现过一次。已修一条会让卡片停住的路径（受控 HoverCard 只在 Trigger 悬停或聚焦时接受打开），没证明是那次失败的原因；等待条件已改为按卡片标题比较，再失败会报出还开着的卡片。记录见共享笔记 `followup-19-project-row-neighbor-card-stuck.md`。
- `timeline-navigation.browser` picker：累计 80 次以上运行与 3 次全量都未复现。再出现时按失败行号与 Playwright 调用日志定位。

其他遗留：每次全量约 40 条 React “flushSync was called from inside a lifecycle method” 警告（用例都通过）；Trigger 的 `onFocus` 打开计时器路径没有专门用例覆盖。
