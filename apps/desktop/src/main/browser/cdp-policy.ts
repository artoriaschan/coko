// 原始 CDP 的拒绝名单（BR-48，docs/subsystems/builtin-browser.md#原始-cdp）：page.cdp 的命令在发到调试会话之前经这里判定，任何
// Permission Mode 与 Permission Rule 都不能放行。先按域整体拒绝，再按方法，再按参数；其余放行。方法名按小写比较。
// REVIEWED_DOMAINS 只供完整性守卫：协议定义里的每个域都必须在 DENIED_DOMAINS 或它之中（cdp-policy.test.ts）。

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
  // 本机文件。
  'DOM.setFileInputFiles',
  'DOM.getFileInfo',
].map((method) => method.toLowerCase())

const deniedDomains = new Set(DENIED_DOMAINS.map((domain) => domain.toLowerCase()))
const deniedMethods = new Set(DENIED_METHODS)

const hasOwn = (value: unknown, key: string) => typeof value === 'object' && value !== null && Object.hasOwn(value, key)

/** 判定一条 page.cdp 命令：ok 时 navigation 为 Page.navigate 的目标网址（由调用方走地址限制）。 */
export function checkCdp(method: string, params: Record<string, unknown> | undefined): { ok: true; navigation?: unknown } | { ok: false } {
  const key = method.toLowerCase()
  if (deniedDomains.has(key.slice(0, key.indexOf('.'))) || deniedMethods.has(key)) return { ok: false }
  // 带 urls 的 getCookies 能读任意网址的 cookie；预注入到重载之后的脚本；拖放本机文件。
  if (key === 'network.getcookies' && hasOwn(params, 'urls')) return { ok: false }
  if (key === 'page.reload' && hasOwn(params, 'scriptToEvaluateOnLoad')) return { ok: false }
  if (key === 'input.dispatchdragevent' && hasOwn(params?.data, 'files')) return { ok: false }
  if (key === 'page.navigate') return { ok: true, navigation: params?.url }
  return { ok: true }
}
