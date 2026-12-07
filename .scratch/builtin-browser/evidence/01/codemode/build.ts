// 一次性原型（01 号验证票）：用 Sidecar 的 tsdown 配置（apps/desktop/build/build.ts 的 sidecarConfig）打包原型脚本与 codemode 的 worker 入口，
// 再把 QuickJS 的 wasm 复制到产物旁边，模拟 Resources/sidecar 下的额外资源。不进入产品。
// 运行：node .scratch/builtin-browser/evidence/01/codemode/build.ts <输出目录>
import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as tsdown } from 'tsdown'
import { desktopRoot, sidecarConfig } from '../../../../../apps/desktop/build/build.ts'

const outDir = process.argv[2]
const here = fileURLToPath(new URL('.', import.meta.url))
const workerEntry = join(here, 'codemode-worker.entry.mjs')
await mkdir(outDir, { recursive: true })
await tsdown({
  ...sidecarConfig,
  entry: { proto: join(here, 'proto.mjs'), 'codemode-worker': workerEntry },
  outDir,
  clean: true,
})
const wasm = createRequire(join(desktopRoot, '..', '..', 'packages', 'agent', 'package.json')).resolve('quickjs-wasi/quickjs.wasm')
await copyFile(wasm, join(outDir, 'quickjs.wasm'))
console.log('built', outDir)
