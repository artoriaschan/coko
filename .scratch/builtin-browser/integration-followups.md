# 集成期间记下的待审查项（交给代码审查后的修复轮）

- `scripts/desktop-dev-start.test.ts` 失败：mock 缺 `buildNative`（19 号票改 `forge.config.ts` 后）。
- 16：原始 CDP 名单是拒绝名单；Electron 独有、playwright-core 协议定义里没有的域运行时默认放行。考虑未知域默认拒绝。
- 16：`Page.disable`、`Runtime.disable` 等可能干扰页面感知与对话框接管，未在名单内、未验证。
- 11/16：设计限额表里 `browser_function` 参数 2 KB 上限未实现，`page.cdp` 大参数原样进审批卡与 Hook。
- 14/15：读取类函数完成后的站点再比较（设计数据流第 6 步）未实现。
- 12：主进程收到 cancel 后，正在执行的 `bu.*` 不会中途停止。
- 11：纯计算死循环要到 `timeout_ms` 才结束（沙箱无中断预算）。
- 13：`page.evaluate` 结果是函数时以 `arg` 再调用一次，函数表达式被求值两次。
- 13：`page.snapshot` 没有大小上限。
- 13：截图前临时恢复显示未实现（规格 BR-10 布局约束兜底），只靠 5 秒上限报错。
