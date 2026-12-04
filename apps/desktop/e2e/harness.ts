import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron, type ElectronApplication, type Locator, type Page } from 'playwright'
import { expect, inject } from 'vitest'
import { createFixtureDir, electronPath, placeholderSidecarEntry, processExists, readFixtureEvents } from '../tests/sidecar-fixture.ts'

const desktopRoot = fileURLToPath(new URL('..', import.meta.url))
/** 与 electron-forge start 一致：以包目录启动，package.json 的 main 指向 dist/electron/main.cjs。 */
export const mainEntry = desktopRoot
/**
 * Chromium 开关：不使用系统代理。E2E 只访问本机（Sidecar、faux、测试更新源），不应依赖宿主的系统代理状态：系统 PAC 无响应时
 * Chromium 把 renderer 到本机 Sidecar 的 WebSocket 一并排队，连接超时，全部用例失败。
 */
export const NO_SYSTEM_PROXY = '--no-proxy-server'
const launchArgs = [mainEntry, NO_SYSTEM_PROXY]
/** globalSetup 构建的真实 Sidecar（apps/server）产物。 */
export const realSidecarEntry = join(desktopRoot, 'dist', 'sidecar', 'index.mjs')

export interface LaunchOptions {
  /** real：随应用构建的真实 Sidecar（默认）；placeholder：可观测认证细节的占位 Sidecar（只用于壳层测试）。 */
  sidecar?: 'real' | 'placeholder'
  /** 复用已有的测试目录（重启场景）；由创建它的一方负责清理。 */
  dir?: string
}

export interface LaunchedApp {
  readonly app: ElectronApplication
  readonly window: Page
  readonly dir: string
  readonly eventsPath: string
  readonly env: Record<string, string>
  /** 占位 sidecar 写下的事件。 */
  events(): ReturnType<typeof readFixtureEvents>
  /** 已 spawn 的 sidecar 进程号。 */
  sidecarPids(): Promise<number[]>
  /** 关闭应用并确认 Electron 与 sidecar 进程都已退出；超时则强制结束。不删除复用的目录。 */
  dispose(): Promise<void>
}

/** 宿主可能带有的真实模型凭据；测试只用 faux provider，不向应用传递它们。 */
const CREDENTIAL_ENV =
  /^(?:COKO_CREDENTIAL_|DEEPSEEK_API_KEY$|OPENAI_API_KEY$|ANTHROPIC_API_KEY$|COKO_SIDECAR_ENTRY$|COKO_RIPGREP_PATH$|COKO_FAUX_SCRIPT$|COKO_HOME$|COKO_CHATS_ROOT$|ELECTRON_RUN_AS_NODE$)/

/** 测试目录下的临时用户级资源目录（经 COKO_HOME 传给 Sidecar；测试不读写真实的 ~/.coko）。 */
export const cokoHomeOf = (dir: string) => join(dir, 'coko-home')

/** 在测试目录的 COKO_HOME 下写文件（相对路径，父目录按需创建），返回绝对路径。 */
export async function writeCokoHome(dir: string, relative: string, content: string): Promise<string> {
  const path = join(cokoHomeOf(dir), relative)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  return path
}

/**
 * 后台模式（main 的 e2e-background.ts）：窗口不激活、不抢焦点、不显示 Dock 图标，仍在真实 Electron 中渲染。
 * 本地调试需要看到窗口时设置 COKO_E2E_VISIBLE=1（宿主环境原样传给应用）。
 */
export const BACKGROUND_ENV = { COKO_E2E_BACKGROUND: '1' } as const

/** desktop-e2e 的 globalSetup 准备的 Electron（macOS 上 Info.plist 带 LSUIElement）；其他项目复用本模块时为原件。 */
const e2eElectronPath = (): string => inject('e2eElectronPath') ?? electronPath

/** 测试环境：去掉 ELECTRON_RUN_AS_NODE 与凭据变量，使用独立 userData 与临时 COKO_HOME，默认后台模式。 */
function testEnv(extra: Record<string, string>, dir: string, eventsPath: string, sidecar: 'real' | 'placeholder'): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !CREDENTIAL_ENV.test(key)) env[key] = value
  return {
    ...env,
    ...BACKGROUND_ENV,
    COKO_USER_DATA_DIR: join(dir, 'user-data'),
    COKO_HOME: cokoHomeOf(dir),
    COKO_CHATS_ROOT: join(dir, 'chats'),
    ...(sidecar === 'placeholder' ? { COKO_SIDECAR_ENTRY: placeholderSidecarEntry, COKO_FIXTURE_EVENTS: eventsPath } : {}),
    ...extra,
  }
}

/**
 * 登记本次启动的应用进程与当前用例，供 global-setup 的前台与 Dock 检查指出违规的用例。
 * 只在 desktop-e2e 项目中有登记文件（desktop-release 复用本模块的其他导出时不登记）。
 */
export function recordLaunch(pid: number | undefined): void {
  const log = inject('e2eLaunchLog')
  if (pid === undefined || log === undefined) return
  const { testPath, currentTestName } = expect.getState()
  appendFileSync(log, JSON.stringify({ pid, file: testPath === undefined ? undefined : relative(desktopRoot, testPath), test: currentTestName }) + '\n')
}

/** 等锁的上限：另一个产物文件整个跑完（package-smoke 在过载时可到数分钟）。 */
export const PACKAGED_LOCK_TIMEOUT = 600_000

/**
 * 读 out/ 打包产物的用例文件（package-smoke、update、third-party-notices）彼此不重叠运行：它们共用同一个 Coko.app 包，
 * 按 bundle id 存放的系统级状态（如自动更新的缓存）也可能共享。用作文件的 beforeAll，返回的函数在文件结束时释放。
 * 锁是 globalSetup 临时目录下的一个目录（mkdir 原子），等待期间占着一个 worker。
 */
export async function holdPackagedApp(): Promise<() => Promise<void>> {
  const lock = inject('e2ePackagedLock')
  for (;;) {
    try {
      await mkdir(lock)
      return () => rm(lock, { recursive: true, force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    await delay(200)
  }
}

/** 真实 Sidecar 是 Electron 进程以 ELECTRON_RUN_AS_NODE 启动的子进程，按父进程与入口识别。 */
function childSidecarPids(parentPid: number): number[] {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
  return out
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null && Number(m[2]) === parentPid && m[3]!.includes(realSidecarEntry))
    .map((m) => Number(m[1]))
}

export async function launchApp(extra: Record<string, string> = {}, options: LaunchOptions = {}): Promise<LaunchedApp> {
  const sidecar = options.sidecar ?? 'real'
  const fixture =
    options.dir === undefined ? await createFixtureDir() : { dir: options.dir, eventsPath: join(options.dir, 'events.jsonl'), dispose: async () => {} }
  const env = testEnv(extra, fixture.dir, fixture.eventsPath, sidecar)
  const app = await _electron.launch({ executablePath: e2eElectronPath(), args: launchArgs, env })
  // 应用关闭后 process() 不再可用，启动时记录。
  const electronPid = app.process().pid
  recordLaunch(electronPid)
  const seen = new Set<number>()
  const sidecarPids = async () => {
    if (sidecar === 'placeholder') return (await readFixtureEvents(fixture.eventsPath)).filter((e) => e.event === 'spawned').map((e) => e.pid)
    if (electronPid !== undefined && processExists(electronPid)) for (const pid of childSidecarPids(electronPid)) seen.add(pid)
    return [...seen]
  }
  let disposed = false
  const launched: LaunchedApp = {
    app,
    window: await app.firstWindow(),
    dir: fixture.dir,
    eventsPath: fixture.eventsPath,
    env,
    events: () => readFixtureEvents(fixture.eventsPath),
    sidecarPids,
    dispose: async () => {
      if (disposed) return
      disposed = true
      await sidecarPids().catch(() => [])
      const closed = await Promise.race([
        app.close().then(
          () => true,
          () => true,
        ),
        new Promise<false>((resolve) => setTimeout(() => resolve(false), 20_000)),
      ])
      if (!closed && electronPid !== undefined && processExists(electronPid)) process.kill(electronPid, 'SIGKILL')
      for (const pid of await sidecarPids()) if (processExists(pid)) process.kill(pid, 'SIGKILL')
      await waitFor(async () => (await sidecarPids()).every((pid) => !processExists(pid)), 10_000, 'sidecar exit').catch(() => undefined)
      await fixture.dispose()
    },
  }
  return launched
}

/** main 的桌面日志（COKO_HOME 下的 data/logs/desktop.jsonl）。 */
export const desktopLogPath = (dir: string) => join(cokoHomeOf(dir), 'data', 'logs', 'desktop.jsonl')

/** 测试构建不弹出桌面通知，只记日志 notification shown；返回这些记录的属性（kind、sessionId、title），按写入顺序。 */
export async function notificationsShown(dir: string): Promise<{ kind?: string; sessionId?: string; title?: string }[]> {
  const text = await readFile(desktopLogPath(dir), 'utf8').catch(() => '')
  return text
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as { message?: string; properties?: Record<string, string> }]
      } catch {
        return []
      }
    })
    .filter((record) => record.message === 'notification shown')
    .map((record) => ({ ...record.properties }))
}

/** 等待条件成立；只限制上限，不以固定 sleep 代表完成。 */
export async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 15_000, label = 'condition'): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** 以相同环境再启动一个 Electron 进程（单实例锁测试），返回其退出码。 */
export function launchSecondInstance(env: Record<string, string>): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(e2eElectronPath(), launchArgs, { env, stdio: 'ignore' })
    recordLaunch(child.pid)
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('Second instance did not exit'))
    }, 20_000)
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

/** 等待 renderer 报告 Sidecar 已连接。 */
export async function waitConnected(window: Page): Promise<void> {
  await waitFor(
    async () => (await window.locator('[role="status"][data-connection]').getAttribute('data-connection')) === 'connected',
    30_000,
    'sidecar connected',
  )
}

/**
 * 助手消息正文。助手 article 里正文之后还有页脚（用量、时间、操作按钮），整条 article 的 textContent 会把页脚文字
 * 拼在正文后面（如 'first replyUsage unavailable16:50'）；读取回复文字一律经由这里，只取正文。`scope` 可以是页面或其中的区域（如回退折叠区）。
 */
export const assistantBodies = (scope: Page | Locator) => scope.getByRole('article', { name: 'Coko' }).locator('[data-slot="assistant-message-body"]')

/** 最后一条助手消息的正文文字（不含页脚）。 */
export const lastReply = (page: Page) => assistantBodies(page).last().textContent()

/**
 * Run 结束后过程内容收起两层（process-timeline.tsx）：Run 级的 run-process-control 与其中的过程组头。依次展开，让其中的
 * 工具卡可见、可点；工具行自身默认收起，展开它由调用方决定。
 */
export async function expandRunProcess(page: Page): Promise<void> {
  for (const control of await page.locator('[data-slot="run-process-control"][aria-expanded="false"]').all()) await control.click()
  for (const header of await page.locator('[data-slot="process-group-header"][aria-expanded="false"]').all()) await header.click()
}

/** 用户消息气泡（不含页脚的时间与操作按钮）；同理，不读整条用户 article 的文字。 */
export const userBubbles = (scope: Page | Locator) => scope.locator('[data-slot="user-message"] [data-slot="user-bubble"]')

/** 替换目录选择对话框：依次返回给定路径。 */
export async function stubDirectoryPicker(app: ElectronApplication, paths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, picks) => {
    const queue = [...picks]
    dialog.showOpenDialog = (async () => {
      const next = queue.shift()
      return next === undefined ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [next] }
    }) as typeof dialog.showOpenDialog
  }, paths)
}

/**
 * 替换 renderer 当前文档的 navigator.clipboard.writeText：复制写入页面内的替身，不碰系统剪贴板，E2E 运行期间用户剪贴板里的
 * 文本、图片或文件都不受影响。做法同 dialog、shell 的替换，只是复制发生在 renderer，替换点也在 renderer；readText 保持原样，
 * 权限拒绝路径照常可测。页面重新加载后替身失效。返回读取最近一次写入内容的函数（未写入时为 null）。
 */
export async function stubClipboard(page: Page): Promise<() => Promise<string | null>> {
  await page.evaluate(() => {
    Reflect.set(window, '__cokoClipboard', null)
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: async (text: string) => void Reflect.set(window, '__cokoClipboard', text),
    })
  })
  return () => page.evaluate(() => Reflect.get(window, '__cokoClipboard') as string | null)
}

export { processExists }

/** Arrange a project through the current UI; creating it selects a draft and writes no Session. */
export async function createProjectDraft(launched: LaunchedApp, path: string): Promise<void> {
  await stubDirectoryPicker(launched.app, [path])
  await completeProjectDraft(launched.window)
}

/** Complete the project form with a picker already arranged by a multi-pick fixture. */
export async function completeProjectDraft(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: /^(Add project|创建项目)$/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: /^(Create project|创建项目)$/ })
  await dialog.getByRole('textbox', { name: /^(Project name|项目名称)$/ }).fill('Example project')
  await dialog.getByRole('button', { name: /Add folder|添加文件夹/ }).click()
  await dialog.getByRole('button', { name: /^(Create project|创建项目)$/ }).click()
  await dialog.waitFor({ state: 'detached' })
  await page.getByRole('heading', { level: 1, name: /^(New chat|新对话)$/ }).waitFor()
}
