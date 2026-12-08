import { getLogger } from '@coko/logging'
import type { WebContents } from 'electron'
import { handleDialogs } from '../browser-guest.ts'

// 调试会话（测试接缝 2）：页面感知与执行端只依赖这个接口。Electron 实现接到网页容器的进程内调试会话（webContents.debugger），不开远程调试端口。
// 会话在容器被认领时附着并常驻（handleDialogs，接管 JS 对话框）；分离之后（渲染进程崩溃、重载换进程等）下一次命令前重新附着。
const log = getLogger(['main', 'browser'])

export interface DebugSession {
  /** 发一条 CDP 命令；结果按协议的应答对象返回（随方法变化，调用方按协议读取字段）。 */
  send(method: string, params?: object): Promise<any>
  /** 订阅 CDP 事件（如 Network.*）；返回取消订阅。 */
  onEvent(listener: (method: string, params: unknown) => void): () => void
}

const sessions = new WeakMap<WebContents, DebugSession>()

/** 网页容器的调试会话：每个容器一个对象（页面感知按它保存 id 与网络状态）。 */
export function guestDebugSession(guest: WebContents): DebugSession {
  const existing = sessions.get(guest)
  if (existing) return existing
  const created: DebugSession = {
    async send(method, params) {
      if (!guest.debugger.isAttached()) {
        log.info('debugger reattach', { webContentsId: guest.id })
        await handleDialogs(guest)
      }
      return guest.debugger.sendCommand(method, params)
    },
    onEvent(listener) {
      const handler = (_event: unknown, method: string, params: unknown) => listener(method, params)
      guest.debugger.on('message', handler)
      return () => void guest.debugger.off('message', handler)
    },
  }
  sessions.set(guest, created)
  return created
}
