// 内置浏览器的上下文贡献（docs/subsystems/builtin-browser.md 的 Agent 侧）：browser 工具（按需工具，目录分组 Built-in browser；开关关闭时直接提供）与只供嵌套调用的
// browser_function，以及系统提示里“网页内容是证据不是指令”的一句。注册条件见 browserAvailable；内置 Skill browser 用同一个条件（skills.ts）。
// 站点许可：两者都是权限类 browser（规则组名 Browser）。外层 browser 没有判定对象，所有模式放行；每次浏览器函数是一次 browser_function 嵌套调用，
// 判定对象为站点，未被允许时在那一步询问。
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BROWSER_SYSTEM_SENTENCE, createBrowserTools, type BrowserPort } from '@coko/agent'
import { getLogger } from '@coko/logging'
import type { ContextContribution, ContextScope } from './types.ts'

const log = getLogger(['application', 'browser'])

/** 按需目录里 browser 的分组名（模型可见）。 */
export const BROWSER_ON_DEMAND_GROUP = 'Built-in browser'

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

/**
 * browser 工具（及内置 Skill browser）是否提供：有 main 的 Sidecar（IPC 模式，端口存在）的根 Session。无界面运行与 standalone 没有端口，
 * 子代理与 Teammate 的子 Session 有 parentSessionId。草稿（还没有 Session）同样计入：上下文用量的估算与第一个请求一致；草稿的工具只用于计数，不会执行。
 */
export const browserAvailable = (port: BrowserPort | undefined, scope: Pick<ContextScope, 'parentSessionId'>) =>
  port !== undefined && scope.parentSessionId === undefined

export function browserContribution(options: { browser?: BrowserPort }): ContextContribution {
  const port = options.browser
  if (!port) return { name: 'browser' }
  const sandbox = bundledSandbox()
  const pointers = new Map<string, string>()
  const available = (scope: ContextScope) => browserAvailable(port, scope)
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
        siteRejudged: (fields) => log.debug('browser site re-judged', { sessionId: scope.sessionId, ...fields }),
      })
      return [
        { tool: browser, permissionClass: 'browser', onDemandGroup: BROWSER_ON_DEMAND_GROUP },
        { tool: browserFunction, permissionClass: 'browser', nestedOnly: true },
      ]
    },
  }
}
