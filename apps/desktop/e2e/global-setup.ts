import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TestProject } from 'vitest/node'
import { startForegroundWatch } from './foreground-watch.ts'

const desktopRoot = fileURLToPath(new URL('..', import.meta.url))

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
    /** 本次运行启动的应用登记文件（JSON Lines），见 harness.ts 的 recordLaunch。 */
    e2eLaunchLog: string
    /** 读 out/ 打包产物的用例文件之间的互斥锁（目录），见 harness.ts 的 holdPackagedApp。 */
    e2ePackagedLock: string
  }
}
