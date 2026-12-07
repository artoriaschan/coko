# 16: Run 进行中向上阅读，Run 结束后阅读位置不保持

**Status:** ready-for-agent

**Category:** bug

**What:** 第一段回复和工具调用已完成、模型还在生成下一步时，用户向上滚 500px；Run 输出最终回答并结束后，出现两种错误之一：离底部约 549px 却没有“返回底部”按钮，或者第一条助手消息的位置移动了 164px。修好后应保持阅读位置，并显示“返回底部”。

**依据:** 票 14 Comments 第 10 项。全量中 `apps/desktop/e2e/reading-position.e2e.test.ts` › native App: a real reading gesture holds streamed output… 偶发失败。原用例只等内容高于 1000px 就滚动，多数时候手势落在 Run 结束之后，所以只是偶发。

**Blocked by:** None (can start immediately)

- 复现：应用 [复现补丁](../evidence/2026-12-04-reading-position-gate.diff)。它让第二次模型调用停在测试时钟上，在 Run 仍在进行时做手势，再推进时钟放行。票 14 单跑 3/3 失败（起步 load 8.6）。补丁第 67 行的 `console.log('STATE', …)` 是诊断输出，转为回归用例时去掉。
- 线索：问题在 `use-reading-scroll.ts` 处理 Run 结束（过程收起、最终回答到达）时的状态。

- [ ] 复现补丁转为常驻回归用例，修复前失败、修复后通过
- [ ] Run 结束后阅读位置保持（移动 ≤ 1px），离开底部时显示“返回底部”

## Comments
