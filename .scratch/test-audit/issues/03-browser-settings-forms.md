# 03: Browser Mode 设置表单 24 例改绿

**Status:** ready-for-agent

**Closed:** true

**Category:** bug

**What:** 设置页的供应商与模型表单有 22 例每次都等满 20 秒才失败；`sections`、`plugins-section` 各有 1 例稳定失败。改完后这 24 例全部通过，不再有用例等满超时，Browser Mode 的文件耗时约减少 7 分钟。

**依据:** [测试分层与 Electron E2E 审计](../research/test-layering-and-e2e.md)，原始数字见 [实测记录](../evidence/2026-12-03-test-runs.md) 第 1、4 节，以及 [非 E2E 失败表](../evidence/2026-12-03-non-e2e-failures.tsv)。

**Blocked by:** None (can start immediately)

- `fetch-models` 9 例（单个文件 187 秒）、`model-catalog` 5 例、`thinking-levels` 4 例、`delete-provider` 4 例：每例都在 20 秒处超时，大概率同源。先找出共同等待的那一步，可能是表单入口、按钮文案或打开方式变了。
- `sections`：M5 注册表断言的右栏 tab 列表与实际不符。
- `plugins-section`：安装流程，失败信息见失败表。

逐例判断方式同 01。界面行为确实变了的，期望以现行规格与 [界面约定](../../../docs/tech-stack/ui.md) 为准。

- [x] 这 6 个文件单独运行全部通过，没有用例耗时接近 20 秒
- [x] Comments 写明 22 例超时的共同原因

## Comments

**22 例超时的共同原因（期望过时，测试缺陷，非产品缺陷）。** 4 个文件各自定义了 `settled = () => Promise.all(document.getAnimations().map((a) => a.finished…))`，在 `openModels` 打开模型服务分区后调用。用例渲染整个 `App`，会话 fixture 取 `fixtureSessions.slice(0, 3)`，其中 `s-2` 是运行中的会话；f5874b00（2026-11-04，`feat(sidebar): show running Session indicators`）起侧栏为运行中会话渲染 `animate-spin` 的 loader（`features/sidebar/sidebar-activity.tsx`），这是 `iterations: Infinity` 的 CSS 动画，`finished` 永不兑现，于是每例在打开表单这一步等满 20 秒。临时在 `settled` 里打印 `document.getAnimations()` 确认：只有 5 个 200ms 的 `visibility` 过渡和这一个 `spin`（迭代次数无限，`aria-label="运行中"`）。同目录的 `models-section.browser.test.tsx` 早在 8c292c76 已改成排除无限动画，这 4 个文件没跟上。修法：把排除无限动画的 `settled` 移到共用的 `testing/settings-page.ts`，5 个文件（含 `models-section`）都从那里导入，不改产品行为。

**`sections`：期望过时。** 右栏 tab 注册表在 29600adc（`feat(desktop): align chat and trajectory views`）移除了 `trace`（轨迹移到主内容区，见 `docs/subsystems/tracing.md`「右栏不再注册轨迹入口」与 `docs/subsystems/workbench.md` 第 51 行），0e7a3f18（`feat(sidebar): list only the browser on Start…`）新增 `browser`。期望从 `[…, 'team', 'trace']` 改为 `[…, 'team', 'browser']`。

**`plugins-section` 安装例：期望过时（测试桩不全）。** 用例 `vi.stubGlobal('coko', { pickDirectory })` 只桩了一个方法；22f1f77d（`feat(sidebar): route shortcuts and menu close`）起渲染 `App` 时 `app/right-panel-commands.ts` 调用 `window.coko?.onMenuClose(...)`，桥接类型（`shared/bridge.ts`）与 preload 里它都是必有方法，所以挂载即 `TypeError`。按 `messages`、`new-chat` 两个测试的既有写法补 `onMenuClose: () => () => {}`。

**测量**（2026-12-03，本分支；机器上另有实现子代理并行，起步 load 26.8，未能空闲起步）：

| 文件 | 用例 | 结果 | 单文件 Duration | 最慢一例 |
| --- | --- | --- | --- | --- |
| `fetch-models` | 9 | 全部通过 | 14.07 s（审计时 187 s） | 1.87 s |
| `model-catalog` | 5 | 全部通过 | 13.15 s | 1.92 s |
| `thinking-levels` | 4 | 全部通过 | 12.82 s | 2.19 s |
| `delete-provider` | 5 | 全部通过 | 10.72 s | 1.81 s |
| `sections` | 10 | 全部通过 | 9.08 s | 1.48 s |
| `plugins-section` | 6 | 全部通过 | 7.12 s | 0.95 s |

7 个文件（加 `models-section`）一起跑：54 例通过，46.4 s，起步 load 19.4；一起跑时最慢一例 10.3 s（`thinking-levels` 连续添加七次），是多文件并行加高负载下的结果，单独运行同一例 2.19 s。22 例此前合计等待约 22 × 20 s ≈ 7.3 分钟，现在合计不到 40 s。

检查：`pnpm run typecheck`、`pnpm run lint` 通过；`pnpm run format:check` 失败，但只剩与本票无关、改动前就存在的 6 个文件（`features/conversation/process-timeline.css`、`docs/ui/*.html` 5 个），本票改动的文件格式无问题。

共享笔记：`notes/03-browser-app-render-pitfalls.md`（渲染整个 App 的 Browser Mode 用例里无限动画与 `window.coko` 桩不全这两个坑）。

### 关闭（协调者，2026-12-03）

已合入集成分支，验收项见上。集成分支 `claude/test-audit-implementation-59a30b`（合并审查修复后 `440d68f3`）上的最后一次全量 `pnpm run test`：起步 load 13.3，墙钟 718 秒，4451 通过、3 失败、9 跳过；E2E 65 个文件 137 通过、1 跳过、0 失败；前台 0、Dock 0；E2E 在其余项目结束 0.27 秒后才开始。剩下 3 例 renderer 偶发失败转入票 14。
