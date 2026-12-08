// 内置浏览器的地址规则（BR-06、BR-15），main 与 renderer 共用的纯函数。
// renderer 用 parseAddress 处理地址栏输入；main 用 isBlockedUrl 拦截网页容器的一切导航与请求，Sidecar 端口只有 main 知道。

/** 内置浏览器的持久分区：数据在 userData/Partitions 下，所有 Session 共用，与系统浏览器隔离（BR-20）。 */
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

/** 网页容器不能去的地址：非 http(s)，或指向 Sidecar 监听端口的本机地址（本机其他端口可以访问）。 */
export function isBlockedUrl(raw: string, sidecarPort: number | undefined): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return true
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true
  if (sidecarPort === undefined || !isLoopback(url.hostname)) return false
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  return port === sidecarPort
}

// URL 解析已把十进制、十六进制 IPv4 与 IPv6 的各种写法规范化，这里只需匹配规范形式。
function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '0.0.0.0' || /^127\.\d+\.\d+\.\d+$/.test(host)) return true
  return host === '[::1]' || host === '[::]' || /^\[::ffff:(?:7f[\da-f]{2}:[\da-f]{1,4}|0:0)\]$/.test(host)
}
