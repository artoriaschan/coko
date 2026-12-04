# 15: 后台 E2E 启动瞬间不再以普通应用登记

**Status:** ready-for-agent

**Category:** bug

**What:** 后台模式（`COKO_E2E_BACKGROUND=1`）下，每个 Electron 主进程启动时先以 `type="Foreground"` 登记，约 0.3–0.4 秒后才变成 `UIElement`。实测 4 次启动有 1 次出现在 Dock 的可见进程列表中。改完后从第一个样本起就是 `UIElement`，并去掉 `apps/desktop/e2e/foreground-watch.ts` 的启动宽限（`STARTUP_GRACE_MS`）。

**依据:** 票 09 的 Comments。`app.setActivationPolicy('accessory')` 在 main 模块加载时才执行，此前 Electron 已经按 Info.plist 的默认值登记成了普通应用，所以 JS 无法更早切换。

**Blocked by:** None (can start immediately)

- 候选修法（未验证）：给测试用的 Electron.app（`node_modules/electron/dist`）和测试构建（`COKO_TEST_BUILD=1` 的 `out/Coko.app`）的 Info.plist 加上 `LSUIElement`；可见模式（`COKO_E2E_VISIBLE=1`）下改为由 main 调用 `setActivationPolicy('regular')`。需要确认对 dev 启动和打包产物没有影响。
- 复现：每 50ms 读一次 `lsappinfo list` 与 `lsappinfo visibleProcessList`，同时运行任意一个 desktop-e2e 文件。

- [ ] 采样中没有任何 Foreground 样本
- [ ] 去掉启动宽限后，E2E 全量的前台与 Dock 检查 0 违规

## Comments
