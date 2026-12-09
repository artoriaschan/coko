// 原始 CDP 的命令名单（docs/subsystems/builtin-browser.md#原始-cdp）：page.cdp 的命令在发到调试会话之前经这里判定，任何
// Permission Mode 与 Permission Rule 都不能放行。域须在已审阅放行的 REVIEWED_DOMAINS 里（其余域，含协议定义里没有的 Electron 独有域，一律拒绝），
// 再按方法、再按参数拒绝；其余放行。方法名按小写比较。DENIED_DOMAINS 记录已审阅、整体拒绝的域及理由，供完整性守卫核对
// 协议定义里的每个域都已分类（cdp-policy.test.ts）。

/** 整体拒绝的域。 */
export const DENIED_DOMAINS = [
  // 调试器与浏览器级控制：Target 能附着到应用主窗口与跨站 iframe；其余是浏览器级、跨来源或会让网页停住的控制。
  'Target',
  'Browser',
  'SystemInfo',
  'Tethering',
  'Extensions',
  'PWA',
  'Cast',
  'DeviceAccess',
  'Security',
  'ServiceWorker',
  'BackgroundService',
  'Debugger',
  'Memory',
  'Tracing',
  'HeadlessExperimental',
  'BluetoothEmulation',
  'SmartCardEmulation',
  // 跨站 cookie 与存储：按来源或存储键读写任意站点的数据。
  'Storage',
  'DOMStorage',
  'IndexedDB',
  'CacheStorage',
  'FileSystem',
  // 绕过站点判定或碰到本机文件：拦截与改写请求、读写本机文件句柄、凭据。
  'Fetch',
  'IO',
  'WebAuthn',
  'Autofill',
  'FedCm',
  'DigitalCredentials',
] as const

/** 已审阅、放行的域（其中个别方法仍按 DENIED_METHODS 与参数拒绝）。 */
export const REVIEWED_DOMAINS = [
  'Accessibility',
  'Ads',
  'Animation',
  'Audits',
  'CSS',
  'Console',
  'CrashReportContext',
  'DOM',
  'DOMDebugger',
  'DOMSnapshot',
  'DeviceOrientation',
  'Emulation',
  'EventBreakpoints',
  'FindInPage',
  'HeapProfiler',
  'Input',
  'Inspector',
  'LayerTree',
  'Log',
  'Media',
  'Network',
  'Overlay',
  'Page',
  'Performance',
  'PerformanceTimeline',
  'Preload',
  'Profiler',
  'Runtime',
  'Schema',
  'WebAudio',
  'WebMCP',
] as const

/** 放行的域里单独拒绝的方法。 */
const DENIED_METHODS = [
  // 跨站 cookie：读写任意网址的 cookie 或浏览器级的 cookie 设置。
  'Network.getAllCookies',
  'Network.setCookie',
  'Network.setCookies',
  'Network.deleteCookies',
  'Network.clearBrowserCookies',
  'Network.clearBrowserCache',
  'Network.setCookieControls',
  'Network.deleteDeviceBoundSession',
  'Page.deleteCookie',
  // 响应体：页面发往其他站点的带凭据请求，其响应对 CDP 可见。
  'Network.getResponseBody',
  'Network.searchInResponseBody',
  'Network.streamResourceContent',
  'Network.loadNetworkResource',
  'Network.replayXHR',
  'Network.takeResponseBodyForInterceptionAsStream',
  'Network.getResponseBodyForInterception',
  'Network.setRequestInterception',
  'Network.continueInterceptedRequest',
  'Audits.getEncodedResponse',
  'Page.getResourceContent',
  'Page.searchInResource',
  // 生成 MHTML 与 PDF 时序列化页面里的所有框架，包括跨站 iframe（含无站点的空白页上注入的 iframe）。
  'Page.captureSnapshot',
  'Page.printToPDF',
  // 历史记录里有其他站点的网址与标题；历史跳转的目标不可预判。
  'Page.getNavigationHistory',
  'Page.navigateToHistoryEntry',
  // 预注入脚本会在网页跳到未被允许的站点后运行。
  'Page.addScriptToEvaluateOnNewDocument',
  'Page.addScriptToEvaluateOnLoad',
  // 下载、让网页等调试器、关闭网页容器。
  'Page.setDownloadBehavior',
  'Page.waitForDebugger',
  'Page.close',
  // 主进程与脚本共用调试会话：关掉 Page / Runtime 域、撤掉 prompt 的绑定与替身脚本会让 JS 对话框的接管与页面感知失效；
  // 再登记绑定会把对话框的报告通道重新暴露给页面。
  'Page.disable',
  'Runtime.disable',
  'Runtime.addBinding',
  'Runtime.removeBinding',
  'Page.removeScriptToEvaluateOnNewDocument',
  // 本机文件。
  'DOM.setFileInputFiles',
  'DOM.getFileInfo',
].map((method) => method.toLowerCase())

const reviewedDomains = new Set<string>(REVIEWED_DOMAINS.map((domain) => domain.toLowerCase()))
const deniedMethods = new Set(DENIED_METHODS)

const hasOwn = (value: unknown, key: string) => typeof value === 'object' && value !== null && Object.hasOwn(value, key)

/** 判定一条 page.cdp 命令：ok 时 navigation 为 Page.navigate 的目标网址（由调用方走地址限制）。 */
export function checkCdp(method: string, params: Record<string, unknown> | undefined): { ok: true; navigation?: unknown } | { ok: false } {
  const key = method.toLowerCase()
  if (!reviewedDomains.has(key.slice(0, key.indexOf('.'))) || deniedMethods.has(key)) return { ok: false }
  // 带 urls 的 getCookies 能读任意网址的 cookie；预注入到重载之后的脚本；拖放本机文件。
  if (key === 'network.getcookies' && hasOwn(params, 'urls')) return { ok: false }
  if (key === 'page.reload' && hasOwn(params, 'scriptToEvaluateOnLoad')) return { ok: false }
  if (key === 'input.dispatchdragevent' && hasOwn(params?.data, 'files')) return { ok: false }
  if (key === 'page.navigate') return { ok: true, navigation: params?.url }
  return { ok: true }
}
