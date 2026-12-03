# 09: 后台 E2E 不再被系统激活，前台与 Dock 检查接入每次运行

**Status:** ready-for-agent

**Category:** bug

**What:** E2E 默认以后台模式运行，Dock 全程没被占用，但审计记录到一次前台被占：approvals 第三例的应用启动 33 秒后成为前台，持续 19.5 秒。改完后后台模式的窗口不会被系统选为活动应用；每次 E2E 运行都自己检查前台与 Dock，出现违规就失败，并指出是哪个用例的进程。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 3 节与"让 E2E 静默后台执行的最小改动"第 2、3 条。

**Blocked by:** None (can start immediately)

- 先设法复现。审计推断的机制没有验证：窗口以 `showInactive()` 加透明度 0 显示，仍是在屏窗口，系统重新选择活动应用时可能选中它。可以让一个后台用例挂起较长时间，同时切换或关闭前台应用。
- 改后台模式下窗口的创建方式。候选有两个，都没有验证：创建后始终不显示；或者保留现状、让窗口不可聚焦。选定的做法不能让截图、`capturePage` 和焦点类断言失效，在 Comments 记下对照结果。
- 把仓库现有的前台采样脚本接进 `desktop-e2e` 的 globalSetup 与 teardown：运行期间测试进程成为前台，或者在 Dock 中出现，这次运行就失败。

- [ ] 复现结果写在 Comments（复现了，或者没复现时试过哪些办法）
- [ ] 一次全量中检查报告 0 次前台占用、0 次 Dock 出现
- [ ] 临时让一个用例显示并激活窗口，检查会让运行失败并指出该用例
- [ ] 截图、`capturePage` 与焦点类用例仍然通过

## Comments
