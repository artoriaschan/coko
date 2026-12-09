// browser 工具：脚本执行（pi-codemode）、浏览器函数到嵌套调用的映射与结果组装。与主进程的通信由宿主经 BrowserPort 提供。
export {
  BROWSER_DEFAULT_TIMEOUT_MS,
  BROWSER_FUNCTION_TOOL,
  BROWSER_FUNCTIONS,
  BROWSER_MAX_TIMEOUT_MS,
  browserSite,
  BrowserSiteChangedError,
  createBrowserTools,
  NO_IMAGE_INPUT_TEXT,
  NO_PAGE_TEXT,
  type BrowserCallAnswer,
  type BrowserFunctionName,
  type BrowserPageInfo,
  type BrowserPort,
  type BrowserToolsOptions,
} from './browser.ts'
export { BROWSER_OUTPUT_DECLARATION, BROWSER_SYSTEM_SENTENCE, type BrowserEnding } from './output.ts'
