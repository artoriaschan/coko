# 14: 全量运行中剩余的 6 例偶发失败

**Status:** ready-for-agent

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

- [ ] 每例在 Comments 记下根因与修法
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
