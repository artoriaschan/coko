// Independent, fixed host-clock expectations shared by protocol tests with exact message assertions.
export const DATE_TEST_ENV = {
  TZ: 'Asia/Shanghai',
  COKO_TEST_CLOCK: '1',
  COKO_TEST_CLOCK_START: String(Date.parse('2026-11-05T12:00:00Z')),
}
export const DATE_TEST_BLOCK = '<state_update name="date">\n{\n  "date": "2026-11-05",\n  "weekday": "Thursday"\n}\n</state_update>'

/**
 * 有 main 的 Sidecar（IPC 模式）的根 Session 在按需加载开关打开（缺省）时，第一条 user message 里的按需目录：只有内置浏览器的 browser（BR-53）。
 * 独立写出的期望，供断言整条消息的用例使用。
 */
export const BROWSER_CATALOG_BLOCK =
  '<state_update name="on_demand_tools">\nOn-demand tool catalog. Use tool_search to load a tool before calling it directly.\n\nBuilt-in browser (1 tools):\n- browser: Run JavaScript that controls the built-in browser shown in t…\n</state_update>'
