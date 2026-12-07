# 18: 其他子菜单键盘关闭后可能被悬停计时器重新打开

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** Radix 的 `MenuSubTrigger` 在指针移入时排一个 100ms 的悬停打开计时器，点击打开不会清除它。在这 100ms 内用键盘关闭子菜单，计时器到期后会把它重新打开。票 14 只在 `project-git-menu.tsx`（分支子菜单）处理了这个问题。逐个检查其余子菜单（至少 `session-move-menu.tsx` 的“移动到项目”），有同样窗口的就修；如果需要修的不止一处，考虑放到共用的 `DropdownMenuSub` 层统一处理。

**依据:** 票 14 Comments 第 7 项（CW-77 的根因）。

**Blocked by:** None (can start immediately)

- 复现手段：在 Browser Mode 里替换 `window.setTimeout`，扣住 100ms 的回调；回调返回非 0 句柄，因为 Radix 用句柄判断计时器是否已排。点击打开、Escape 关闭后，再执行扣住的回调。参照 `branches.browser.test.tsx` 中“子菜单点击打开后很快用 Escape 关闭…”用例。renderer 的 CPU 节流复现不了。

- [x] 列出所有子菜单及各自是否受影响，记在 Comments
- [x] 受影响的每处都有先红后绿的用例

## Comments

### 子菜单清单（`rg 'MenuSub|SubTrigger'` 覆盖 apps/ 与 packages/，只有 `DropdownMenuSub`，没有 ContextMenu/Menubar 子菜单）

Radix `MenuSubTrigger`（@radix-ui/react-menu 2.1.25）在 `pointermove` 时若子菜单未开且没有待执行计时器就排 100ms 打开计时器，只在 `pointerleave` 和卸载时清除；点击打开不清除。子菜单关闭的键盘途径有两条：`SubContent` 的 `onEscapeKeyDown`，和 `SubContent` 的 `onKeyDown` 收到 `SUB_CLOSE_KEYS`（LTR 下 ArrowLeft）时调 `onOpenChange(false)`。

| 位置 | 受控 | 点击打开 | 键盘关闭途径 | 修前是否受影响 |
|---|---|---|---|---|
| `apps/desktop/src/renderer/features/conversation/project-git-menu.tsx` 分支子菜单 | 受控（`subOpen`） | 是 | Escape（`onEscapeKeyDown` → `closeSub`）；ArrowLeft（项上，走 `onOpenChange(false)` → `closeSub`） | 否：票 14 的 `hoverOpenArmed` 在任何关闭后都收回放行，两条途径都覆盖 |
| `apps/desktop/src/renderer/features/sidebar/session-move-menu.tsx` 移动到项目 | 受控（`open`） | 是 | Escape（`onEscapeKeyDown` 置 `dismissedUnderPointer`）；ArrowLeft（项上，走 `onOpenChange(false)`，**不置**标志） | **是，ArrowLeft 途径**：搜索框里 ArrowDown 到项目、ArrowLeft 关闭后，扣住的计时器到期把子菜单重新打开。Escape 途径已由 `dismissedUnderPointer`（fb3c0514）挡住 |

搜索框内的 ArrowLeft/Right 被 `Input` 的 `onKeyDown` `stopPropagation`，不会关闭子菜单；所以 ArrowLeft 途径需要先把焦点移到项上。

### 做法

两处各有一份同义的守卫（`hoverOpenArmed` / `dismissedUnderPointer`），而且后者漏了一条关闭途径，于是收进 `packages/ui/src/components/dropdown-menu.tsx`：

- `DropdownMenuSub` 自己持有打开状态（受控时用 `open`，非受控时用内部 state，保证非受控用法也能拦住打开），`useLayoutEffect` 在 `open` 由真变假时收回放行，覆盖 Escape、方向键、业务受控关闭（如分支选中后的 `setSubOpen(false)`）与父菜单关闭；放行未恢复时忽略 `onOpenChange(true)`。键盘关闭是离散更新，提交和 layout effect 在事件结束的微任务里完成，先于计时器任务。
- `DropdownMenuSubTrigger` 在 `pointerenter`、`click`、`keydown` 时恢复放行（在调用方处理器与 Radix 处理器之前），因此正常悬停（移入后才有 pointermove 排计时器）、点击、Enter/Space/ArrowRight 打开不受影响。
- `project-git-menu.tsx` 删掉 `hoverOpenArmed`/`closeSub` 和触发项上的三处放行处理器，`closeSub()` 改回 `setSubOpen(false)`；`session-move-menu.tsx` 删掉 `dismissedUnderPointer` 及触发项上的三处处理器。行为差异：移动到项目子菜单关闭后，指针原先需离开触发项才恢复放行，现在与分支子菜单一致，以指针移入为准（关闭时指针在子菜单里、之后移到触发项上即可悬停打开，原先要再离开一次）。

### 用例（先红后绿）

`apps/desktop/src/renderer/features/sidebar/session-move.browser.test.tsx` 新增 `it.each` 两例“a submenu opened by click and soon closed with %s stays closed when the hover-open timer fires”（Escape / ArrowLeft from a project），手法同 `branches.browser.test.tsx`：替换 `window.setTimeout` 扣住 100ms 回调并返回非 0 句柄，点击打开、键盘关闭后再执行。

- 修前：Escape 例通过（已有守卫），ArrowLeft 例失败（`expected <div data-side="right" …> to be null`，子菜单被重新打开）。
- 修后：`session-move.browser.test.tsx` 16 例全过。
- 回归能被捕获：临时注释共用实现里的 `if (next && !armed.current) return`，`branches` 的“子菜单点击打开后很快用 Escape 关闭…”与新增两例共 3 例全部失败；恢复后通过。`branches.browser.test.tsx` 原用例保留作为分支子菜单的回归。

### 验证（起步 load 11.56，跑相关文件时其他子代理并行，load 一度到 148）

- `pnpm exec vitest run --project=desktop-renderer` 选 `session-menu`、`conversation-search`、`session-move`、`model-picker`、`branches` 五个文件：71 例全过。
- `packages/ui/src/guards/style-guard.test.ts`：40 例全过。
- E2E（lockf 串行、后台模式，起步 load 86.76）：`pnpm exec vitest run --project=desktop-e2e apps/desktop/e2e/session-move.e2e.test.ts apps/desktop/e2e/branches.e2e.test.ts`，2 文件 2 例通过，28.9s。
- `pnpm run typecheck`、`pnpm run lint` 通过；`pnpm run format:check` 报 6 个文件（`process-timeline.css` 与 `docs/ui/*.html`），均非本票改动、集成分支上已存在。

### 关闭（协调者，2026-12-07）

已合入集成分支 `claude/test-audit-16-19`，验收项见上。修法收在 `packages/ui` 的 `DropdownMenuSub`：子菜单关闭后，在指针重新进入、点击或键盘操作 SubTrigger 之前，不接受打开请求；`project-git-menu` 与 `session-move-menu` 删去各自的补丁。票 19 的 3 次全量均通过。
