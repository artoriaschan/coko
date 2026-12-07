# 04: 右栏 tab 支持同一种页面的多个实例

**What to build:** 前置重构。右栏布局现在用“页面种类”标识 tab，每种只能有一个。把标识改为“种类加实例”，使某一种页面可以声明为允许多个实例，为多网页 tab 做准备。本票不让任何页面变成多实例，用户看到的右栏行为与现在完全相同。

**规格场景:** 为 [spec](../spec.md) 的 BR-04 做准备；本票自身不覆盖验收场景。

**设计依据:** [工作台](../../../docs/subsystems/workbench.md)的右栏布局、持久化与读回校验；[界面约定](../../../docs/tech-stack/ui.md)。

**文档影响:** [工作台](../../../docs/subsystems/workbench.md)说明布局数据的新形状与旧数据的读取方式；“同一种页面只开一个 tab”的表述改为“页面种类默认单实例，可声明为多实例”。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Closed: true

- [x] 布局里每个 tab 有稳定的标识，由页面种类和实例标识组成；单实例页面的实例标识固定。
- [x] 打开、选中、关闭、排序、关闭其他、关闭右侧、全屏、注意力提示都按 tab 标识工作。
- [x] 页面种类可以声明是否允许多个实例；本票里所有现有种类都保持单实例，从外部入口重复打开同一种页面时行为不变。
- [x] 已保存的旧布局读取后与之前显示一致；损坏或含未知种类的布局按现有规则处理；写入新形状后重启能读回。
- [x] 现有右栏的 Browser Mode 与 Electron E2E 用例全部通过，只改动因数据形状变化而必须同步的断言，并说明原因。
- [x] 新增用例：用一个只在测试里声明为多实例的页面种类，验证能同时存在两个实例并各自选中、关闭与排序，重启后恢复。
- [x] 按[测试约定](../../../docs/tech-stack/testing.md#测试执行与结果报告)运行最小相关集与类型检查，实际执行的检查记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-07：实施完成，关闭。
  - 数据形状：tab 标识仍是字符串。单实例种类的实例固定，标识就是种类本身，与旧记录逐字相同；多实例种类的标识为 `种类:实例`，`openPage` 每次用 `crypto.randomUUID()` 新建实例。多实例声明是 `layout-persistence.ts` 的 `RIGHT_PANEL_MULTI_INSTANCE_KINDS`（本票为空），测试经 `setMultiInstanceRightPanelPages` 替换。读回校验把单实例种类带实例、多实例种类缺实例的标识当作未知页面过滤。旧布局无需迁移，存储键仍为 `coko.right-panel.v1.<sessionId>`。全屏属于整个布局，与 tab 标识无关，行为不变。
  - 改动：`layout-persistence.ts`（`pageKindOf`、按声明校验标识）；`layout-store.ts`（`RightPanelTabKey` 类型，选中、关闭、排序、关闭其他、关闭右侧与注意力提示按标识工作）；`right-panel.tsx`（按标识的种类映射页面定义，正文以标识为 React key，避免同种的两个实例共用组件状态）。
  - 现有用例：没有断言需要修改。旧形状是新形状的子集，原断言中的 `['start', 'browser']` 等仍是合法的 tab 标识。
  - 新增用例：`layout-persistence.test.ts` 的多实例读回校验（先红后绿）；`layout-persistence.browser.test.tsx` 只在该用例里把计划页声明为多实例，验证两个实例各自选中、键盘排序、关闭、关闭右侧，以及卸载并清空 store 后从 localStorage 读回（先红：导出缺失；后绿）。
  - 实际执行的检查：
    - `pnpm vitest run apps/desktop/src/renderer/features/right-panel/layout-persistence.test.ts`：12 用例通过。
    - `pnpm vitest run --project desktop-renderer`，选 `features/right-panel/`、`app/app.browser.test.tsx`、`app/right-panel-shortcuts.browser.test.tsx`、`features/conversation/dock/dock.browser.test.tsx`、`features/trajectory/trajectory-view.browser.test.tsx`、`features/settings/schedules-notifications.browser.test.tsx`：11 个文件 130 个用例通过。
    - `COKO_E2E_BACKGROUND=1 pnpm vitest run --project desktop-e2e apps/desktop/e2e/right-panel-persistence.e2e.test.ts apps/desktop/e2e/right-panel-menu.e2e.test.ts`：2 个文件 4 个用例通过；前台 0 次、Dock 0 次。
    - `pnpm typecheck`、`pnpm exec oxlint apps/desktop/src/renderer/features/right-panel`、`pnpm exec oxfmt --check`（改动文件）、`pnpm run check:docs`：通过。
  - 文档影响：[工作台](../../../docs/subsystems/workbench.md)右栏段改为“页面种类默认单实例，可声明为多实例”；读回校验段说明 tab 标识的形状与旧数据的读取方式；测试索引补充多实例用例。
  - 未验证：目前没有真正的多实例页面，07 号票把浏览器页声明为多实例时再做真实页面的端到端验证；多实例 tab 的 Electron 原生重启未单独跑 E2E，由 Browser Mode 的读回用例覆盖。
