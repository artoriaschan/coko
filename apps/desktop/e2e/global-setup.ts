import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { TestProject } from 'vitest/node'
import { electronPath } from '../tests/sidecar-fixture.ts'
import { startForegroundWatch } from './foreground-watch.ts'

const desktopRoot = fileURLToPath(new URL('..', import.meta.url))
const run = promisify(execFile)

/**
 * E2E 启动用的 Electron 可执行文件。macOS 上是 node_modules 中 Electron.app 的 APFS 克隆（out/e2e-electron/，每次运行重建），
 * Info.plist 加 LSUIElement：进程从登记起就是 accessory，不会在 main 调 setActivationPolicy 之前以普通应用短暂出现在 Dock。
 * 不原地修改 node_modules 里的原件：pnpm 安装的文件可能是全局 store 的硬链接，会波及本机其他检出与开发启动。
 * 克隆位于仓库内，前台与 Dock 检查按 bundle 路径把它算作本仓库的应用。可见模式由测试构建的 main 切回 regular。其他平台用原件。
 */
async function e2eElectron(): Promise<string> {
  if (process.platform !== 'darwin') return electronPath
  const source = resolve(electronPath, '../../..')
  const target = join(desktopRoot, 'out', 'e2e-electron', 'Electron.app')
  await rm(dirname(target), { recursive: true, force: true })
  await mkdir(dirname(target), { recursive: true })
  // -c：clonefile，写时复制，约 0.3 秒、不占额外空间；克隆的文件是新 inode，与原件（及 store）不共享。
  await run('cp', ['-cR', source, target])
  await run('plutil', ['-replace', 'LSUIElement', '-bool', 'YES', join(target, 'Contents', 'Info.plist')])
  return join(target, relative(source, electronPath))
}

/**
 * 运行 `pnpm run package`（electron-forge package）：prePackage hook 构建 dist/ripgrep、dist/sidecar、dist/electron、
 * dist/renderer，供未打包路径的用例使用；out/ 中的应用供产物 smoke 使用。一次构建，两类用例读取同一份产物。
 * COKO_TEST_BUILD=1 打出测试构建：产物 smoke 需要的 COKO_FAUX_SCRIPT 在打包产物中才生效（发布构建会剥离它）。
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const env: NodeJS.ProcessEnv = { ...process.env, COKO_TEST_BUILD: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  await new Promise<void>((resolve, reject) => {
    const child = spawn('pnpm', ['run', 'package'], { cwd: desktopRoot, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output = (output + chunk).slice(-16_384)))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (output = (output + chunk).slice(-16_384)))
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`pnpm run package exited with ${String(code)}\n${output}`))))
  })
  project.provide('e2eElectronPath', await e2eElectron())
  // 构建之后才开始前台与 Dock 采样：用例经 harness 把启动的进程号和用例名写进 launchLog，teardown 据此指出违规的用例。
  const dir = await mkdtemp(join(tmpdir(), 'coko-e2e-launches-'))
  const launchLog = join(dir, 'launches.jsonl')
  project.provide('e2eLaunchLog', launchLog)
  // 本次运行的临时目录里，teardown 一并删除：用例异常退出留下的锁不会带到下一次运行。
  project.provide('e2ePackagedLock', join(dir, 'packaged-app.lock'))
  const stopWatch = startForegroundWatch(launchLog)
  return async () => {
    try {
      await stopWatch()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

declare module 'vitest' {
  export interface ProvidedContext {
    /** E2E 启动用的 Electron 可执行文件，见 e2eElectron。 */
    e2eElectronPath: string
    /** 本次运行启动的应用登记文件（JSON Lines），见 harness.ts 的 recordLaunch。 */
    e2eLaunchLog: string
    /** 读 out/ 打包产物的用例文件之间的互斥锁（目录），见 harness.ts 的 holdPackagedApp。 */
    e2ePackagedLock: string
  }
}
