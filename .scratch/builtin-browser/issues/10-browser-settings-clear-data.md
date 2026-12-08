# 10: 设置「浏览器」分区与清除浏览数据

**What to build:** 设置里新增「浏览器」分区。用户可以一键清除内置浏览器的全部数据（cookie、站点存储和缓存），执行前确认；清除后所有站点退出登录，已打开的网页重新加载。设置的 MCP 分区里，「添加浏览器（Playwright MCP）」预设旁加一句说明它和内置浏览器的区别。

**规格场景:** [spec](../spec.md) 的 BR-03、BR-22；AC-37；AC-40 的设置分区与预设说明部分；界面文案表的设置分区名、清除浏览数据、与 Playwright 预设的区别三行。

**设计依据:** 现有设置分区的注册方式与确认对话框的用法；[界面约定](../../../docs/tech-stack/ui.md)。

**文档影响:** 内置浏览器子系统文档说明浏览数据的范围与清除入口；[MCP](../../../docs/subsystems/mcp.md)的浏览器预设一节补充与内置浏览器的区别。

**Blocked by:** 06 在右栏浏览一个网页

**Status:** ready-for-agent

Closed: true

- [x] 设置导航里有「浏览器」分区，中英文名称与界面文案表一致。
- [x] 「清除浏览数据」带说明文字，点击后出现确认；取消则不做任何事。
- [x] 确认后内置浏览器的 cookie、站点存储和缓存被清除：之前设置的 cookie 不再随请求发送；所有 Session 里已加载的网页重新加载（AC-37）。
- [x] 清除不影响网页列表、右栏布局和应用的其他数据。
- [x] 清除失败时显示应用级提示，不留下部分清除的说明含糊状态。
- [x] MCP 分区的浏览器预设旁显示区别说明，中英文与界面文案表一致。
- [x] 测试：Browser Mode 覆盖分区的文案、确认流程、明暗主题、390px 宽度与键盘操作；Electron E2E 用本机静态页覆盖清除前后请求里的 cookie 与网页重新加载。
- [x] 实际执行的检查和文档影响记入 Comments。

## Comments

- 2026-12-07：用户确认 20 票的拆分及阻塞关系。本票发布到本地 Markdown tracker，尚未实施，验收项均未完成。
- 2026-12-08：实施完成，关闭。完成依据与实际执行的检查如下。
  - 实现：设置注册表新增 `browser` 分区（环境分类，定时任务之后；菜单名用 i18n `browser.settings`：浏览器 / Browser），组件 `apps/desktop/src/renderer/features/settings/browser-section.tsx`：一行「清除浏览数据」+ 说明（按钮的可访问描述），点击打开 alertdialog（标题“清除浏览数据？”、说明同上、取消 / 清除），确认后经新 bridge 方法 `clearBrowsingData()`（IPC `coko:clear-browsing-data`，主进程 `assertMainFrame`）交给 `apps/desktop/src/main/browser-guest.ts` 的 `clearBrowsingData`：对 `persist:coko-browser` 分区 `clearStorageData()`（默认范围含 cookie、localStorage、IndexedDB、Cache Storage、Service Worker 等）与 `clearCache()`，之后重新加载该分区的全部网页容器（成败都重新加载，让网页反映实际状态），返回是否全部成功并记 info / error 日志。结果用应用级 toast：成功“已清除浏览数据”，失败或 IPC 抛错“未能清除浏览数据，部分数据可能仍在，请重试。”（清除可重复执行，不留下说不清的状态）。不碰网页列表、右栏布局和应用其他数据。MCP 分区「添加浏览器」菜单里 Playwright 预设名称下方显示与内置浏览器的区别（`mcp.browser.notes.playwright`），以 `aria-labelledby` / `aria-describedby` 作为菜单项的名称与描述，名称不变。
  - 规格界面文案表只给了分区名、清除按钮说明与 Playwright 区别三行；确认框标题、确认 / 取消、成功与失败提示是本票补的文案（中英文见 `packages/i18n/src/dictionaries/domains/browser.ts`）。
  - 本机没有 Playwright 自带的 Chromium（`~/Library/Caches/ms-playwright` 不存在），按要求未下载；Browser Mode 改用已安装的 Google Chrome 运行：临时配置在 `vitest.browser.config.ts` 上只把 provider 换成 `playwright({ launchOptions: { channel: 'chrome' } })`，用后删除、未提交。以下 Browser Mode 结果都来自系统 Chrome，不是仓库固定的 headless shell。
  - Browser Mode（先红后绿）：`browser-section.browser.test.tsx` 5 例（文案与可访问描述、取消不清除、确认清除一次并提示、返回失败与抛错两种失败提示、中英文 390px 不溢出、明暗主题下说明可读、键盘 Enter 打开 / Escape 取消并回到按钮 / Enter 确认）；`sections.browser.test.tsx` 更新菜单分组、中英文菜单文案与键盘顺序（先红 4 例，注册后通过）；`mcp-section.browser.test.tsx` 新增中英文预设说明 2 例（可访问名称不变、描述为区别说明、390px 菜单不越界、说明不被菜单项固定高度裁掉——该断言在去掉 `h-auto min-h-12` 时失败）。settings 目录相关四个文件合计 36 例通过。另用临时 Browser Mode 截图核对了分区（浅色 800px、深色 390px）、确认框与 MCP 菜单项的排版，截图未保留。
  - Electron E2E（`pnpm exec vitest run --project desktop-e2e apps/desktop/e2e/builtin-browser.e2e.test.ts`，3 例通过）：新增 AC-37 用例——本机静态页 `/login` 设 cookie、`/account` 带 cookie、页面写 localStorage；设置 → 浏览器 → 清除，先取消（无新请求），再确认 → 成功提示、网页重新加载且重载请求不带 cookie、localStorage 为空；返回应用后浏览器页仍是同一网页、右栏 tab 不变。主进程处理器未接入时该用例按预期失败（失败提示，等不到成功提示）。
  - `pnpm exec vitest run packages/i18n apps/desktop/src/main apps/desktop/src/shared scripts`：180 例通过；`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:docs` 通过；改动文件 oxfmt 检查通过（仓库里 `process-timeline.css` 与 `docs/ui/*.html` 的既有格式问题与本票无关，未动）。E2E 未出现超时，未观察到并发干扰。
  - 未验证：真实指针 hover 与原生层（静默 CDP 下由 Playwright 驱动真实 Electron 完成点击与键盘）；清除失败的真实触发（Electron `clearStorageData` 失败难以在 E2E 中制造，只在 Browser Mode 用替身验证提示）；多个 Session 同时有已加载网页时的重新加载（当前每个 Session 一个网页且切走即卸载，实现按分区遍历全部 webview，07 / 08 号票落地后由其 E2E 覆盖多容器）。
  - 文档影响：`docs/subsystems/builtin-browser.md` 增加清除浏览数据的范围、入口、失败与重新加载行为，结构入口与验证清单补设置分区；`docs/subsystems/mcp.md` 浏览器预设一节补与内置浏览器的区别，界面与验证段补预设说明；`docs/README.md` 的内置浏览器摘要补清除入口。
  - 合入 `claude/builtin-browser`（含 09 号票的网页受限行为）后：`bridge.ts`（`onBrowserBlocked` 增加种类参数）、`main/index.ts` 的导入、E2E 文件头与 `builtin-browser.md` 验证清单冲突已解决；重跑 typecheck、lint、check:docs，`builtin-browser` E2E 4 例、i18n / main / shared 单元 152 例、设置与浏览器页 Browser Mode 47 例（系统 Chrome），均通过。
