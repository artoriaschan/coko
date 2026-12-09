// 控制通道协议（@coko/protocol）与 browser 工具（@coko/agent）各自声明的内置浏览器约定保持一致：两个包互不依赖，由装配二者的 Sidecar 核对。
// 主进程按协议的 browserSite 复核 Sidecar 按工具的 browserSite 判定的站点，两者不一致会让每次请求都以 site-changed 重试到用尽。
import { BROWSER_FUNCTIONS, browserSite as toolSite } from '@coko/agent'
import { BrowserFunction, browserSite as protocolSite } from '@coko/protocol'
import { expect, it } from 'vitest'

it('浏览器函数的名单两边相同', () => {
  const protocolNames = BrowserFunction.anyOf.map((literal: { const: string }) => literal.const)
  expect([...protocolNames].sort()).toEqual([...BROWSER_FUNCTIONS].sort())
})

it('站点的计算两边相同', () => {
  const urls = [
    'https://A.Test./path?q=1',
    'http://127.0.0.1:8080/',
    'http://[::1]:3000/',
    'https://xn--bcher-kva.example/',
    'about:blank',
    'chrome-error://chromewebdata/',
    'file:///etc/hosts',
    'not a url',
  ]
  expect(urls.map(toolSite)).toEqual(urls.map(protocolSite))
  expect(toolSite('https://A.Test./x')).toBe('a.test')
})
