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
