# 09: 后台 E2E 不再被系统激活，前台与 Dock 检查接入每次运行

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** E2E 默认以后台模式运行，Dock 全程没被占用，但审计记录到一次前台被占：approvals 第三例的应用启动 33 秒后成为前台，持续 19.5 秒。改完后后台模式的窗口不会被系统选为活动应用；每次 E2E 运行都自己检查前台与 Dock，出现违规就失败，并指出是哪个用例的进程。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 3 节与"让 E2E 静默后台执行的最小改动"第 2、3 条。

**Blocked by:** None (can start immediately)

- 先设法复现。审计推断的机制没有验证：窗口以 `showInactive()` 加透明度 0 显示，仍是在屏窗口，系统重新选择活动应用时可能选中它。可以让一个后台用例挂起较长时间，同时切换或关闭前台应用。
- 改后台模式下窗口的创建方式。候选有两个，都没有验证：创建后始终不显示；或者保留现状、让窗口不可聚焦。选定的做法不能让截图、`capturePage` 和焦点类断言失效，在 Comments 记下对照结果。
- 把仓库现有的前台采样脚本接进 `desktop-e2e` 的 globalSetup 与 teardown：运行期间测试进程成为前台，或者在 Dock 中出现，这次运行就失败。

- [x] 复现结果写在 Comments（复现了，或者没复现时试过哪些办法）
- [x] 一次全量中检查报告 0 次前台占用、0 次 Dock 出现
- [x] 临时让一个用例显示并激活窗口，检查会让运行失败并指出该用例
- [x] 截图、`capturePage` 与焦点类用例仍然通过

## Comments

### 复现（没复现）

在当时的后台模式（`showInactive()` + 透明度 0）下，用临时用例启动应用、连上 Sidecar 后，每 100ms 读 `lsappinfo front`，同时制造"前台应用让出前台"的三种情形：`open -a Calculator` 成为前台后 ① `quit app "Calculator"`、② `NSRunningApplication.hide`（JXA，不需要权限）、③ `pkill -9 Calculator`。每种之后采样 3 秒，被测进程成为前台 0 次，前台都回到 Claude（系统按激活顺序把前台交回上一个应用，从没激活过的 accessory 应用不在其中）。起步 load 20–28。审计那次 19.5 秒的占用没有复现，触发方式仍然不明。

### 窗口创建方式：后台模式下从不显示

同一个临时用例对三种做法各跑一次（load 20–28）：

| 做法 | 三种让出前台后被选为前台 | `isVisible()` | `capturePage` | `page.screenshot()` | 1 秒 rAF | `visibilityState` | 焦点（`focus()` 后键入） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 现状（`showInactive` + 透明 + 忽略鼠标） | 0 次 | true | 2560×1640，非空 | 326969 字节 | 61 | visible | `:focus`、`:focus-visible` 成立，文字写入 |
| 创建后从不显示 | 0 次 | false | 同上 | 同上 | 61 | visible | 同上 |
| 保留现状 + `focusable: false` | 0 次 | true | 同上 | 同上 | 61 | visible | 同上 |

选"从不显示"：不在屏幕上的窗口不会被系统按窗口次序选为下一个活动应用，也不会被点到；`focusable: false` 只让窗口不能成为 key window，不阻止应用被激活，窗口仍在屏上。三者的截图、`capturePage` 与焦点结果一致。`window.ts` 后台分支去掉 `setOpacity` / `setIgnoreMouseEvents` / `showInactive`，`revealMainWindow` 在后台模式下不做事（第二实例也不再显示窗口）。`background.e2e.test.ts` 改为断言 `isVisible() === false` 并加上 `capturePage` 非空：改动前跑它，失败在 `visible: true`；改动后通过。

### 前台与 Dock 检查接入每次运行

- `foreground-watch.ts` 从手动 CLI 改成模块：`global-setup` 在打包之后开始每 500ms 读 `lsappinfo list` 与 `lsappinfo front`，teardown 汇总。本仓库 bundle 路径下的应用成为前台，或类型为 `Foreground`（在 Dock 中）记为违规；teardown 抛错，Vitest 记 "error during close" 并以退出码 1 结束。上一次采样没结束就跳过本次，不堆积进程；全部采样都读不到前台应用时报检查失效，不静默通过。汇总行始终打印。
- 指出用例：`global-setup` 用 `project.provide('e2eLaunchLog')` 给出登记文件，harness 的 `recordLaunch` 在 `launchApp`、`launchSecondInstance` 以及 `package-smoke`、`update` 的产物启动处写下 `{pid, file, test}`，teardown 按 pid 对上用例；没登记的进程报 bundle 路径。
- **新发现：启动瞬间以 Foreground 登记。** 每 50ms 读 `lsappinfo list` 与 `visibleProcessList`，4 次启动全部先以 `Foreground` 登记 290–390ms 才变为 `UIElement`，其中 1 次同时出现在 `visibleProcessList`（Dock 可见列表）中。原因是 Electron 在执行 main 脚本、调用 `setActivationPolicy('accessory')` 之前已按 Info.plist 默认登记为普通应用，JS 无法提前。第二实例会在这段时间内退出，从不变成 accessory。这与审计"Dock 全程没被占用"的结论矛盾，原因未查。检查对登记后 2 秒内（按 `lsappinfo` 的 checkin time）的 Foreground 不计违规，只在汇总里报进程数。修复超出本票（需要测试用 Electron.app 与测试构建带 `LSUIElement`），见共享笔记 `followup-09-dock-startup-foreground.md`。
- 违规样例：临时用例在连上 Sidecar 后 `setActivationPolicy('regular')`、`show()`、`app.focus({ steal: true })` 并保持 3 秒，与 `desktop-shell` 的第二实例用例一起跑（起步 load 10.6）。用例本身通过，运行退出码 1，报告：

  ```
  前台与 Dock 检查：18 次采样（有效 18 次），前台 7 次、Dock 6 次；启动阶段以 Foreground 登记的进程 1 个（不计）
  - pid 77153 成为前台应用：7 个样本，持续约 3.0 秒；e2e/zz-violate09.e2e.test.ts > 临时违规 > 显示并激活窗口 3 秒
  - pid 77153 出现在 Dock 中：6 个样本，持续约 2.5 秒；e2e/zz-violate09.e2e.test.ts > 临时违规 > 显示并激活窗口 3 秒
  ```

  加启动豁免前的一次运行里，第二实例的启动登记曾被报成 "出现在 Dock 中…desktop-shell…第二个实例立即退出"，这是改成按 checkin time 豁免的原因。样例已删除。

### 截图、`capturePage` 与焦点类用例

`capturePage` 由 `background.e2e.test.ts` 覆盖。改动后跑 `background`、`attachments`、`handoff`（截图）、`right-panel-menu`、`branches`、`chat`、`goal`、`commands`、`teams`（焦点）与 `desktop-shell`（起步 load 约 30）：28 例通过，`desktop-shell` 3 例失败，都在审计的失败清单里（例如 preload 暴露的 API 多出 `getFilePath`），与窗口无关。

### 全量

合入集成分支（deb2508e）后跑一次 `pnpm exec vitest run --project desktop-e2e`（`lockf` 串行，后台模式）。起步 load 23.71，结束 load 27.40，没能空闲起步。用时 896 秒：129 例通过，16 例失败，1 例跳过。16 例失败都在审计的 E2E 失败清单里（`desktop-shell` 3 例、`settings` 2 例、`conversation-workbench-closeout` 2 例，另有 `approvals` 几何、`plan`、`references-drafts`、`trace`、`fetch-models`、`skills`、`ripgrep-logging`、`subagent-notifications`、`destination`），属于别的票；其中没有截图或焦点相关的新失败。检查报告：

```
前台与 Dock 检查：1733 次采样（有效 1733 次），前台 0 次、Dock 0 次；启动阶段以 Foreground 登记的进程 28 个（不计）
```

没有 "error during close"，退出码 1 只来自那 16 例。

`typecheck`、`lint`、`check:docs` 通过。`format:check` 只报集成分支原有的 6 个文件（`process-timeline.css` 与 `docs/ui/*.html`）。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。

审查后启动宽限从 2 秒收紧到 1 秒（实测 290–390ms），两次全量都没有误报。启动瞬间以 Foreground 登记的根治（`LSUIElement`）转入票 15。
