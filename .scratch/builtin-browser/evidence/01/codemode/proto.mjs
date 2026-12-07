// 一次性原型（01 号验证票）：pi-codemode 在 Sidecar 同款运行方式（Electron 内置 Node，ELECTRON_RUN_AS_NODE=1）下执行调用宿主函数的脚本。
// 不进入产品。未打包：直接从 node_modules 加载。打包：经 tsdown 打成单个 ESM（与 Sidecar 同配置），wasm 与 worker 入口由环境变量给出。
import { CodemodeSandbox, loadQuickJSWasm } from '@earendil-works/pi-codemode'

// 1x1 红色 PNG。
const RED_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='

const wasmPath = process.env.PROTO_WASM
const workerPath = process.env.PROTO_WORKER
const calls = []
const sandbox = new CodemodeSandbox({
  timeoutMs: 10_000,
  ...(wasmPath ? { wasm: loadQuickJSWasm(wasmPath) } : {}),
  ...(workerPath ? { workerUrl: new URL(`file://${workerPath}`) } : {}),
  globals: [
    {
      name: 'page.title',
      execute: async () => {
        calls.push('page.title')
        return 'Proto page'
      },
    },
    {
      name: 'page.screenshot',
      execute: async () => {
        calls.push('page.screenshot')
        return { type: 'image', data: RED_PNG, mimeType: 'image/png' }
      },
    },
    {
      name: 'bu.click',
      execute: async (args) => {
        calls.push(`bu.click ${JSON.stringify(args)}`)
        if (args?.id === 404) throw new Error('element 404 not found')
        return '[ok] click [3] button "Press me" -> page changed'
      },
    },
  ],
})

const code = `
  const title = await page.title()
  text("title: " + title)
  image(await page.screenshot())
  text(await bu.click({ id: 3 }))
  let caught
  try { await bu.click({ id: 404 }) } catch (e) { caught = e.message }
  text("caught: " + caught)
  console.log(typeof process, typeof require, typeof fetch, typeof setTimeout, typeof WebAssembly)
  return { title, caught }
`
const started = performance.now()
const result = await sandbox.execute(code)
const elapsed = Math.round(performance.now() - started)
const timedOut = await sandbox.execute('while (true) {}')
await sandbox.close()
console.log(
  JSON.stringify(
    {
      runtime: { node: process.versions.node, electron: process.versions.electron ?? null, runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null },
      wasm: wasmPath ?? 'default (node_modules)',
      worker: workerPath ?? 'default (package)',
      ok: result.ok,
      value: result.ok ? result.value : undefined,
      error: result.ok ? undefined : result.error,
      output: result.output.map((item) => (item.type === 'image' ? { type: 'image', mimeType: item.mimeType, bytes: item.data.length } : item)),
      hostCalls: calls,
      elapsedMs: elapsed,
      busyLoop: { ok: timedOut.ok, kind: timedOut.ok ? undefined : timedOut.error.kind, message: timedOut.ok ? undefined : timedOut.error.message },
    },
    null,
    2,
  ),
)
