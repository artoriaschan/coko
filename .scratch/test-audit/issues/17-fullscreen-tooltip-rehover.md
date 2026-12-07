# 17: 全屏切换后移开再悬停，“退出全屏”提示不出现

**Status:** ready-for-agent

**Category:** bug

**What:** 点击右栏“全屏”后，指针移开再回到同一按钮，`pointerover` 和 `pointermove` 都到了，但 600ms 后 tooltip 仍是 `closed`。先确认真实应用里是否也复现：复现就修实现；不复现就说明用例环境的差异。用例改为由测试显式设定指针状态（先移开再悬停）后应稳定通过。

**依据:** 票 14 Comments 第 11 项。`apps/desktop/src/renderer/app/right-panel-shortcuts.browser.test.tsx` › zh: fullscreen and tab-close tooltips contain only the action label 在全量中第 45 行超时（结束时 load 28.7），单跑 3/3 通过。

**Blocked by:** None (can start immediately)

- 已知：原用例能通过，是因为点击全屏时子树重排，Chromium 补发的 `pointerleave` 先于悬停到达。改成先 `userEvent.unhover` 再悬停后，单跑 3/3 失败。
- 怀疑（未证实）：点击关闭提示、内容退出期间，Radix Provider 的 `isPointerInTransitRef` 被置上后没有复位。

- [ ] 在真实应用中确认是否复现，Comments 记录结论与根因
- [ ] 用例先移开指针再悬停，整文件连跑 3 次通过

## Comments
