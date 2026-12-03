import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { watchSidecarReload, type ReloadWatcher } from './dev-reload.ts'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setup(initial?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'coko-dev-reload-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'sidecar-build')
  if (initial !== undefined) await writeFile(file, initial)
  let count = 0
  let notify: (() => void) | undefined
  const watcher: ReloadWatcher = watchSidecarReload(
    file,
    () => {
      count++
      notify?.()
    },
    { debounceMs: 20 },
  )
  cleanups.push(() => watcher.close())
  // 与 build.ts 相同：先写临时文件再 rename 替换。
  const replace = async (content: string) => {
    const temporary = file + '.tmp'
    await writeFile(temporary, content)
    await rename(temporary, file)
  }
  const next = () => new Promise<void>((resolve) => (notify = resolve))
  return { dir, file, replace, next, count: () => count, watcher }
}

/** 等待一段明确的静默期，确认没有额外的回调（只用于断言"不发生"）。 */
const quiet = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('watchSidecarReload', () => {
  it('通知文件被原子替换时触发一次；之后的每次替换各触发一次', async () => {
    const env = await setup('1')
    await env.watcher.ready
    // ready 只表示初始内容已读完；macOS 的 fs.watch（FSEvents）稍后才开始投递，之前的替换会丢失。
    // 反复替换直到第一次回调到达，以它作为监视生效的信号；50 ms 只是重试间隔。
    let version = 1
    let live = false
    const first = env.next().then(() => (live = true))
    while (!live) {
      await env.replace(String(++version))
      await Promise.race([first, quiet(50)])
    }
    // 就绪前的最后几次替换可能各自再触发一次，静默后取基线。
    await quiet(150)
    const baseline = env.count()
    const second = env.next()
    await env.replace(String(++version))
    await second
    const third = env.next()
    await env.replace(String(++version))
    await third
    await quiet(150)
    expect(env.count()).toBe(baseline + 2)
  })

  it('内容未变或同目录的其他文件变化时不触发', async () => {
    const env = await setup('1')
    await env.watcher.ready
    await env.replace('1')
    await writeFile(join(env.dir, 'other'), 'x')
    await quiet(200)
    expect(env.count()).toBe(0)
  })

  it('close 之后不再触发', async () => {
    const env = await setup('1')
    await env.watcher.ready
    env.watcher.close()
    await env.replace('2')
    await quiet(200)
    expect(env.count()).toBe(0)
  })
})
