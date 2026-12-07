# 19: 全量运行剩余偶发失败，连续 3 次 0 失败

**Status:** ready-for-agent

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
- [ ] `pnpm run test` 全量连续 3 次 0 失败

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
