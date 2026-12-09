import { describe, expect, it } from 'vitest'
import { isBlockedUrl, parseAddress } from './browser-address.ts'

describe('parseAddress', () => {
  it('补 https:// 给没有协议的输入，含带端口的主机', () => {
    expect(parseAddress('example.com/docs?q=1')).toEqual({ ok: true, url: 'https://example.com/docs?q=1' })
    expect(parseAddress('  localhost:5173  ')).toEqual({ ok: true, url: 'https://localhost:5173/' })
    expect(parseAddress('127.0.0.1:8080/a')).toEqual({ ok: true, url: 'https://127.0.0.1:8080/a' })
  })

  it('保留 http 与 https', () => {
    expect(parseAddress('http://127.0.0.1:3000/')).toEqual({ ok: true, url: 'http://127.0.0.1:3000/' })
    expect(parseAddress('HTTPS://Example.com')).toEqual({ ok: true, url: 'https://example.com/' })
  })

  it('补完仍不是合法网址时为 invalid', () => {
    expect(parseAddress('')).toEqual({ ok: false, reason: 'invalid' })
    expect(parseAddress('   ')).toEqual({ ok: false, reason: 'invalid' })
    expect(parseAddress('not a url')).toEqual({ ok: false, reason: 'invalid' })
    expect(parseAddress('http://')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('其他协议为 blocked', () => {
    const inputs = ['file:///etc/hosts', 'coko-app://app/', 'javascript:alert(1)', 'about:blank', 'data:text/html,x', 'mailto:a@b.c', 'ftp://example.com']
    expect(Object.fromEntries(inputs.map((input) => [input, parseAddress(input)]))).toEqual(
      Object.fromEntries(inputs.map((input) => [input, { ok: false, reason: 'blocked' }])),
    )
  })
})

describe('isBlockedUrl', () => {
  const sidecar = 51234

  it('拒绝非 http(s) 协议与无法解析的地址', () => {
    const urls = ['file:///etc/hosts', 'coko-app://app/', 'javascript:alert(1)', 'about:blank', 'chrome://gpu', 'not a url']
    expect(urls.filter((url) => !isBlockedUrl(url, sidecar))).toEqual([])
  })

  it('拒绝 Sidecar 端口的各种本机写法', () => {
    const hosts = [
      '127.0.0.1',
      'localhost',
      'LOCALHOST.',
      'app.localhost',
      '[::1]',
      '[::]',
      '0.0.0.0',
      '127.1.2.3',
      '2130706433',
      '0x7f000001',
      '[::ffff:127.0.0.1]',
      '[0:0:0:0:0:0:0:1]',
    ]
    const urls = hosts.flatMap((host) => [`http://${host}:${sidecar}/api`, `https://${host}:${sidecar}/`])
    expect(urls.filter((url) => !isBlockedUrl(url, sidecar))).toEqual([])
  })

  it('本机其他端口与普通网址可以访问', () => {
    expect(isBlockedUrl('http://127.0.0.1:3000/', sidecar)).toBe(false)
    expect(isBlockedUrl('http://localhost/', sidecar)).toBe(false)
    expect(isBlockedUrl('https://example.com/', sidecar)).toBe(false)
  })

  it('Sidecar 端口不论主机名一律拒绝：域名可能解析到本机（如 127.0.0.1.nip.io、DNS 重绑定）', () => {
    expect(isBlockedUrl(`http://127.0.0.1.nip.io:${sidecar}/`, sidecar)).toBe(true)
    expect(isBlockedUrl(`https://example.com:${sidecar}/`, sidecar)).toBe(true)
  })

  it('没有 Sidecar 端口时只按协议判断', () => {
    expect(isBlockedUrl('http://127.0.0.1:51234/', undefined)).toBe(false)
    expect(isBlockedUrl('file:///x', undefined)).toBe(true)
  })
})
