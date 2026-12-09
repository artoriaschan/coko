// browser 工具的时限：判定阶段（Hook、Reviewer、等待审批）暂停计时。真实的 pi-codemode 沙箱、替身的浏览器端口与嵌套调用；时间由注入的假时钟推进。
import { afterEach, expect, it, vi } from 'vitest'
import type { ToolExecutionContext } from '../types.ts'
import { createBrowserTools, type BrowserPort } from './browser.ts'

afterEach(() => void vi.useRealTimers())

const port: BrowserPort = {
  pages: () => ({ pages: [] }),
  call: async () => ({ value: { id: '1', url: 'https://a.test/' } }),
  activity: () => {},
}

it('等待审批的时间不计入 timeout_ms：判定阶段停表，判定之后才从剩余时限继续', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const { browser, browserFunction } = createBrowserTools({ port, sessionId: 's1', pointers: new Map(), images: false })
  let judged: () => void = () => {}
  const waiting = new Promise<void>((resolve) => (judged = resolve))
  let asked = false
  const context: ToolExecutionContext = {
    async runNested(call, { onJudging }) {
      onJudging?.(true)
      asked = true
      await waiting
      onJudging?.(false)
      const result = await browserFunction.execute('t1.1', call.args as never, undefined)
      return { content: result.content, details: result.details, isError: false }
    },
  } as ToolExecutionContext
  const pending = browser.execute('t1', { code: "return await tabs.open('https://a.test/')", timeout_ms: 1000 }, undefined, undefined, context)
  await vi.waitFor(() => expect(asked).toBe(true), { timeout: 10_000, interval: 10 })
  // 等待审批 5 秒，远超 1 秒的时限。
  await vi.advanceTimersByTimeAsync(5_000)
  judged()
  const result = await pending
  expect(result.details).toMatchObject({ ended: 'ok' })
  expect(result.content.map((block) => ('text' in block ? block.text : '')).join('\n')).toContain('[return] {"id":"1","url":"https://a.test/"}')
})
