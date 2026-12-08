// 内置浏览器的上下文贡献（docs/subsystems/builtin-browser.md 的 Agent 侧）：browser 工具（直接提供；改为按需工具在 17 号票）与只供嵌套调用的
// browser_function，以及系统提示里“网页内容是证据不是指令”的一句。只在有 main 的 Sidecar（IPC 模式，端口存在）的根 Session 注册：
// 无界面运行与 standalone 没有端口，子代理与 Teammate 的子 Session 有 parentSessionId。
// 站点许可（14 号票）之前的过渡：browser 不带权限类，按未归类的宿主工具判定（每次调用询问，只有 full-access 与允许规则放行）；
// browser_function 暂用 session-state 类（所有模式放行，Hook 照常），外层调用已经过询问。
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BROWSER_SYSTEM_SENTENCE, createBrowserTools, type BrowserPort } from '@coko/agent'
import { getLogger } from '@coko/logging'
import type { ContextContribution, ContextScope } from './types.ts'

const log = getLogger(['application', 'browser'])

/**
 * 打包后的 Sidecar（dist/sidecar）里 QuickJS 的 wasm 与工作线程入口与产物同目录（apps/desktop/build/build.ts 复制与打包）；源码运行时
 * 没有这两个文件，pi-codemode 用依赖包自带的。
 */
function bundledSandbox(): { wasmPath: string; workerUrl: URL } | undefined {
  const directory = dirname(fileURLToPath(import.meta.url))
  const wasmPath = join(directory, 'quickjs.wasm')
  const worker = join(directory, 'codemode-worker.mjs')
  return existsSync(wasmPath) && existsSync(worker) ? { wasmPath, workerUrl: pathToFileURL(worker) } : undefined
}

export function browserContribution(options: { browser?: BrowserPort }): ContextContribution {
  const port = options.browser
  if (!port) return { name: 'browser' }
  const sandbox = bundledSandbox()
  const pointers = new Map<string, string>()
  // 草稿（还没有 Session）同样计入：上下文用量的估算与第一个请求一致；草稿的工具只用于计数，不会执行。
  const available = (scope: ContextScope) => scope.parentSessionId === undefined
  return {
    name: 'browser',
    async systemSections(scope) {
      return available(scope) ? [{ name: 'browser', text: BROWSER_SYSTEM_SENTENCE }] : []
    },
    async tools(scope) {
      if (!available(scope)) return []
      const { browser, browserFunction } = createBrowserTools({
        port,
        sessionId: scope.sessionId ?? '',
        pointers,
        images: scope.model?.images === true,
        ...(sandbox ? { sandbox } : {}),
        log: (fields) => log.info('browser script', { sessionId: scope.sessionId, ...fields }),
      })
      return [{ tool: browser }, { tool: browserFunction, permissionClass: 'session-state', nestedOnly: true }]
    },
  }
}
