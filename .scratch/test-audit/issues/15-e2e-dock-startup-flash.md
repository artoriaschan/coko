# 15: 后台 E2E 启动瞬间不再以普通应用登记

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 后台模式（`COKO_E2E_BACKGROUND=1`）下，每个 Electron 主进程启动时先以 `type="Foreground"` 登记，约 0.3–0.4 秒后才变成 `UIElement`。实测 4 次启动有 1 次出现在 Dock 的可见进程列表中。改完后从第一个样本起就是 `UIElement`，并去掉 `apps/desktop/e2e/foreground-watch.ts` 的启动宽限（`STARTUP_GRACE_MS`）。

**依据:** 票 09 的 Comments。`app.setActivationPolicy('accessory')` 在 main 模块加载时才执行，此前 Electron 已经按 Info.plist 的默认值登记成了普通应用，所以 JS 无法更早切换。

**Blocked by:** None (can start immediately)

- 候选修法（未验证）：给测试用的 Electron.app（`node_modules/electron/dist`）和测试构建（`COKO_TEST_BUILD=1` 的 `out/Coko.app`）的 Info.plist 加上 `LSUIElement`；可见模式（`COKO_E2E_VISIBLE=1`）下改为由 main 调用 `setActivationPolicy('regular')`。需要确认对 dev 启动和打包产物没有影响。
- 复现：每 50ms 读一次 `lsappinfo list` 与 `lsappinfo visibleProcessList`，同时运行任意一个 desktop-e2e 文件。

- [x] 采样中没有任何 Foreground 样本
- [x] 去掉启动宽限后，E2E 全量的前台与 Dock 检查 0 违规

## Comments

### 做法与理由

- **不原地改 `node_modules` 里的 Electron.app。** pnpm 安装的文件可能是全局 store 的硬链接（本 worktree 的 `Info.plist` 实测 `links=1`，但不依赖这一点），原地改会波及本机其他检出、其他用 Electron 41.0.3 的项目和 `pnpm dev:desktop`。改为 desktop-e2e 的 globalSetup 在打包后用 `cp -cR`（APFS clonefile，实测 0.3 秒、写时复制不占额外空间，克隆文件是新 inode）把它克隆到 `apps/desktop/out/e2e-electron/Electron.app`（已被 `out/` 的 gitignore 覆盖、在仓库内，前台检查按 bundle 路径算作本仓库的应用），只改克隆的 `Info.plist`（`plutil -replace LSUIElement -bool YES`），经 `project.provide('e2eElectronPath')` 交给 harness，`launchApp` 与 `launchSecondInstance` 用它启动。每次运行重建，Electron 升级不会留旧副本。非 macOS 直接用原件。Electron 的签名是 linker-signed adhoc、`Info.plist=not bound`，改 plist 不影响启动（原件 `codesign -v` 本来也不通过，与改动无关）。
- **测试构建产物**：`forge.config.ts` 在 `COKO_TEST_BUILD=1` 时 `extendInfo: { LSUIElement: true }`；发布构建（`e2e-release` 的 globalSetup 删掉了 `COKO_TEST_BUILD`、`pnpm run make`）不带。`extendInfo` 只作用于 macOS 的 Info.plist，Windows 打包不受影响。
- **可见模式**：`e2e-background.ts` 新增纯函数 `activationPolicy({ background, testBuild })`：后台 → `accessory`；测试构建的可见模式 → `regular`；开发启动与发布构建可见时 → 不调用。main 在 darwin 上按它设置（平台分支仍只在 `index.ts` 这一行）。未打包的 harness 路径读的 `dist/` 由 globalSetup 以 `COKO_TEST_BUILD=1` 构建，所以也走 `regular`。后台仍显式设 `accessory`：AGENTS.md 的 UI 调试启动（`COKO_E2E_BACKGROUND=1 electron-forge start`）用原版 Electron.app，靠它变成 accessory（这条路径的启动闪现仍在，不在本票范围）。
- `foreground-watch.ts` 去掉 `STARTUP_GRACE_MS`、checkin 时间解析和"启动阶段不计"的汇总：任何 `Foreground` 样本都是违规。文档：`docs/tech-stack/testing.md` 后台模式段、`docs/subsystems/delivery.md` 的测试构建与发布构建对照表。

### 测量（50ms 采样 `lsappinfo list` + `visibleProcessList`；探针与运行脚本、日志在共享 scratchpad 的 `test-audit/15-probe.mjs`、`15-run-e2e.sh`、`15-*.log`/`.meta`/`-probe.txt`）

| 运行 | 起步 load | 结果 |
| --- | --- | --- |
| 红：去掉宽限、未改启动方式；background、message-footers-protocol、sidebar-lists、package-smoke | 10.41 | 用例 13/13 通过，运行退出码 1：前台检查 65 次采样中 Dock 2 次（sidebar-lists 与 package-smoke 各 1 个进程）。探针：17 个进程中 5 个首样本是 `Foreground`（4 个同时在 `visibleProcessList`），含 `node_modules/electron` 与 `out/Coko.app` 两类 |
| 绿：同上再加 desktop-shell | 16.96 | 26/26 通过，退出码 0；前台检查 122 次采样，前台 0、Dock 0。探针 293 次采样：30 个进程（26 个 `out/e2e-electron`、4 个 `Coko.app`）首样本全部 `UIElement`，Foreground 样本 0，visible 样本 0 |
| desktop-e2e 全量（锁内，`pnpm exec vitest run --project desktop-e2e`） | 17.76（结束 76.82） | 549 秒；65 个文件：64 通过、1 失败；138 例：136 通过、1 失败、1 跳过。前台检查 743 次采样，**前台 0、Dock 0**。探针 1183 次采样：**151 个进程首样本全部 `UIElement`**（146 个 `out/e2e-electron`、5 个 `Coko.app`），Foreground 样本 0、visible 样本 0 |

- 全量唯一失败：`branches.e2e` › CW-77，第 68 行 `expect.poll` 等 Escape 后焦点回到分支菜单项超时（10 秒）。当时 load 升到 60–76。之后锁内单独跑 3 次：3/3 通过（起步 load 64.15、66.24、102.34，各 63–90 秒），前台检查 0 违规，探针首样本均为 `UIElement`。焦点由 Playwright 的焦点仿真决定，与激活策略无关；本票没有改动该用例或焦点逻辑，判断为负载下的偶发失败。
- 可见模式与开发启动：可见模式要显示窗口、抢前台，没有在 E2E 里跑。用最小 main（不建窗口、不激活）验证机制：LSUIElement 克隆不设策略或设 `accessory` 4 次启动首样本都是 `UIElement`、`app.dock.isVisible()` 为 false；设 `regular` 后为 `Foreground` 且在 `visibleProcessList` 中、`dock.isVisible()` 为 true。原版 `node_modules/electron/dist/Electron.app` 改动后 inode 不变、`Info.plist` 无 `LSUIElement`，以同一最小 main 启动仍是 `Foreground`（开发启动行为不变）。发布构建没有重新 make 验证，依据是 `extendInfo` 只在 `COKO_TEST_BUILD=1` 时设置、`activationPolicy` 对非测试构建可见模式返回 undefined（单元测试覆盖）。
- 检查：`pnpm run typecheck`、`pnpm run lint`（经 `rtk proxy`）通过；`check:docs` 484 个文件 0 问题；`format:check` 只剩集成分支原有的 6 个文件；`e2e-background.test.ts` 7 例通过（新增 3 例先红后绿）。

### 关闭（协调者，2026-12-04）

已合入集成分支 `claude/test-audit-14-15`（`11bbc8b0`），验收项见上。之后票 14 的 3 次全量里前台与 Dock 检查分别 1736、1508、1534 次采样，均 0 违规。未验证：`COKO_E2E_VISIBLE=1` 下的 E2E（会抢前台，只用最小应用验证了机制）和正式 `make` 产物。AGENTS.md 的静默调试启动（`electron-forge start` 用原版 Electron.app）仍有启动瞬间的闪现，不在本票范围。
