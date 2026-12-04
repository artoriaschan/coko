import { describe, expect, it } from 'vitest'

describe('@coko/ui 包入口', () => {
  it('经包名的 exports 解析到源码入口', () => {
    // 只解析不导入：导入会转换整个包的源码，冷启动下接近默认 5 秒预算；求值由使用 @coko/ui 的各层测试覆盖。
    expect(import.meta.resolve('@coko/ui')).toBe(new URL('./index.ts', import.meta.url).href)
  })
})
