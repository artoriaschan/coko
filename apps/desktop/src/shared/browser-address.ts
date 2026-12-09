// 内置浏览器的地址规则（docs/subsystems/builtin-browser.md#地址限制），main 与 renderer 共用的纯函数。
// renderer 用 parseAddress 处理地址栏输入；main 用 isBlockedUrl 拦截网页容器的一切导航与请求，Sidecar 端口只有 main 知道。

/** 内置浏览器的持久分区：数据在 userData/Partitions 下，所有 Session 共用，与系统浏览器隔离。 */
export const BROWSER_PARTITION = 'persist:coko-browser'

export type AddressInput = { readonly ok: true; readonly url: string } | { readonly ok: false; readonly reason: 'invalid' | 'blocked' }

const HOST_WITH_PORT = /^[^\s:/?#]+:\d+(?:[/?#]|$)/
const SCHEME = /^[a-z][a-z\d+.-]*:/i

/** 地址栏输入：没有协议时补 https://；补完仍不是合法 http(s) 网址为 invalid，其他协议为 blocked。 */
export function parseAddress(input: string): AddressInput {
  const text = input.trim()
  // Chromium 的 URL 解析把主机名里的空格转义为 %20 而不报错（Node 报错），两端都先按空白拒绝。
  if (text === '' || /\s/.test(text)) return { ok: false, reason: 'invalid' }
  const hasScheme = SCHEME.test(text) && !HOST_WITH_PORT.test(text)
  let url: URL
  try {
    url = new URL(hasScheme ? text : `https://${text}`)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'blocked' }
  if (url.hostname === '') return { ok: false, reason: 'invalid' }
  return { ok: true, url: url.href }
}

/**
 * 网页容器不能去的地址：非 http(s)，或端口是 Sidecar 监听的端口（不论主机名：域名可能解析到本机，如 127.0.0.1.nip.io 与 DNS 重绑定，
 * 主进程在请求发出前看不到解析结果）。其他端口可以访问，包括本机。
 */
export function isBlockedUrl(raw: string, sidecarPort: number | undefined): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return true
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true
  if (sidecarPort === undefined) return false
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  return port === sidecarPort
}
