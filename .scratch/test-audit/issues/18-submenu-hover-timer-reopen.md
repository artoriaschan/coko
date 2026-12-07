# 18: 其他子菜单键盘关闭后可能被悬停计时器重新打开

**Status:** ready-for-agent

**Category:** bug

**What:** Radix 的 `MenuSubTrigger` 在指针移入时排一个 100ms 的悬停打开计时器，点击打开不会清除它。在这 100ms 内用键盘关闭子菜单，计时器到期后会把它重新打开。票 14 只在 `project-git-menu.tsx`（分支子菜单）处理了这个问题。逐个检查其余子菜单（至少 `session-move-menu.tsx` 的“移动到项目”），有同样窗口的就修；如果需要修的不止一处，考虑放到共用的 `DropdownMenuSub` 层统一处理。

**依据:** 票 14 Comments 第 7 项（CW-77 的根因）。

**Blocked by:** None (can start immediately)

- 复现手段：在 Browser Mode 里替换 `window.setTimeout`，扣住 100ms 的回调；回调返回非 0 句柄，因为 Radix 用句柄判断计时器是否已排。点击打开、Escape 关闭后，再执行扣住的回调。参照 `branches.browser.test.tsx` 中“子菜单点击打开后很快用 Escape 关闭…”用例。renderer 的 CPU 节流复现不了。

- [ ] 列出所有子菜单及各自是否受影响，记在 Comments
- [ ] 受影响的每处都有先红后绿的用例

## Comments
