// 前台与 Dock 检查（只在 macOS）：desktop-e2e 的 globalSetup 开始采样，teardown 汇总。运行期间每 500ms 读一次 `lsappinfo list`
// 与 `lsappinfo front`（不需要辅助功能权限），本仓库启动的应用成为前台应用，或类型为 Foreground（出现在 Dock 中）即为违规，
// teardown 抛错让这次运行失败，并按 harness 登记的启动记录指出违规进程属于哪个用例。
//
// "本仓库的应用"按 bundle 路径判定（node_modules/electron 与 apps/desktop/out 都在仓库根下），不按名字：并行运行的其他检出
// （另一个 worktree 的 E2E）也叫 Electron，它们不算违规。
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
const INTERVAL_MS = 500

/** harness 在启动应用时写下的一行：进程号与当时运行的用例。 */
export interface LaunchRecord {
  pid: number
  file?: string
  test?: string
}

interface Violation {
  kind: 'front' | 'dock'
  at: number
  pid: number
  name: string
  bundlePath: string
}

interface ListedApp {
  asn: string
  name: string
  pid: number
  bundlePath: string
  type: string
  /** 距登记（checkin）的时间；读不到时为 Infinity。 */
  ageMs: number
}

const UNIT_MS: Record<string, number> = { day: 86_400_000, hour: 3_600_000, minute: 60_000, second: 1000 }

/** `checkin time = 2026/12/03 18:00:44 ( 45 minutes, 57.7663 seconds ago )` → 毫秒。 */
function checkinAge(block: string): number {
  const ago = /checkin time = [^\n]*\(([^()]*) ago \)/.exec(block)?.[1]
  if (ago === undefined) return Infinity
  let ms = 0
  for (const [, value, unit] of ago.matchAll(/([\d.]+) (day|hour|minute|second)s?/g)) ms += Number(value) * UNIT_MS[unit!]!
  return ms
}

/** 解析 `lsappinfo list`：每个应用以 ` N) "name" ASN:...:` 开头，后续行含 bundle path、`pid = N type="..."` 与 checkin time。 */
function parseList(text: string): ListedApp[] {
  return text.split(/\n(?=\s*\d+\) ")/).flatMap((block) => {
    const head = /^\s*\d+\) "([^"]*)" (ASN:[^:\s]+):/.exec(block)
    const pid = /\bpid = (\d+)/.exec(block)?.[1]
    if (head === null || pid === undefined) return []
    return [
      {
        name: head[1]!,
        asn: head[2]!,
        pid: Number(pid),
        bundlePath: /bundle path="([^"]*)"/.exec(block)?.[1] ?? '',
        type: /\btype="([^"]*)"/.exec(block)?.[1] ?? '',
        ageMs: checkinAge(block),
      },
    ]
  })
}

const ours = (app: ListedApp) => app.bundlePath !== '' && (app.bundlePath + sep).startsWith(repoRoot + sep)

/**
 * 启动阶段：Electron 在执行 main 脚本、调用 setActivationPolicy('accessory') 之前按 Info.plist 默认以 Foreground 登记，
 * JS 无法提前（第二实例可能在这段时间内就退出）。登记后这段时间内的 Foreground 不计违规，只在汇总中报告。
 * 取 1 秒：每 50ms 读 lsappinfo 实测 4 次启动的 Foreground 持续 290–390ms（load 26–30），1 秒约为最大值的 2.5 倍，
 * 更长的 Foreground 不再视为启动阶段。
 * ponytail: 固定宽限期，机器极慢时启动阶段可能超出；根治是让测试用的 Electron.app 带 LSUIElement，之后去掉宽限期。
 */
const STARTUP_GRACE_MS = 1000

interface WatchState {
  violations: Violation[]
  /** 启动阶段以 Foreground 登记过的进程，只在汇总中报告。 */
  startupForeground: Set<number>
}

/** 一次采样：返回本次是否读到了前台应用（用于发现采样本身失效），违规记入 state。 */
async function sampleOnce(state: WatchState): Promise<boolean> {
  const at = Date.now()
  const [list, front] = await Promise.all([
    run('lsappinfo', ['list'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }),
    run('lsappinfo', ['front'], { encoding: 'utf8' }),
  ])
  // `lsappinfo front` 输出形如 "ASN:0x0-0x1234:"，list 的 ASN 不带结尾冒号。
  const frontAsn = front.stdout.trim().replace(/:$/, '')
  const apps = parseList(list.stdout)
  for (const app of apps.filter(ours)) {
    const base = { at, pid: app.pid, name: app.name, bundlePath: app.bundlePath }
    if (app.asn === frontAsn) state.violations.push({ kind: 'front', ...base })
    // Foreground 是普通应用（在 Dock 中）；后台模式应为 UIElement（accessory），Helper 进程是 BackgroundOnly。
    if (app.type !== 'Foreground') continue
    if (app.ageMs < STARTUP_GRACE_MS) state.startupForeground.add(app.pid)
    else state.violations.push({ kind: 'dock', ...base })
  }
  return apps.some((app) => app.asn === frontAsn)
}

/** 按进程与违规类型合并，附上登记的用例；没有登记的进程（如第二实例）只给出 bundle 路径。 */
function describeViolations(violations: Violation[], launches: LaunchRecord[]): string {
  const groups = new Map<string, Violation[]>()
  for (const violation of violations) {
    const key = `${violation.pid}:${violation.kind}`
    groups.set(key, [...(groups.get(key) ?? []), violation])
  }
  return [...groups.values()]
    .map((group) => {
      const first = group[0]!
      const launch = launches.find((record) => record.pid === first.pid)
      const owner = launch === undefined ? `未登记的进程（${first.bundlePath}）` : `${launch.file ?? '?'} > ${launch.test ?? '(用例外)'}`
      const what = first.kind === 'front' ? '成为前台应用' : '出现在 Dock 中'
      const span = ((group.at(-1)!.at - first.at) / 1000).toFixed(1)
      return `- pid ${first.pid} ${what}：${group.length} 个样本，持续约 ${span} 秒；${owner}`
    })
    .join('\n')
}

async function readLaunches(path: string): Promise<LaunchRecord[]> {
  const text = await readFile(path, 'utf8').catch(() => '')
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LaunchRecord)
}

/** 开始采样；返回的 stop 停止采样并打印汇总，出现违规或从未读到前台应用时抛错。非 macOS 不采样。 */
export function startForegroundWatch(launchLog: string): () => Promise<void> {
  if (process.platform !== 'darwin') return async () => {}
  const state: WatchState = { violations: [], startupForeground: new Set() }
  let samples = 0
  let valid = 0
  let failure: unknown
  let sampling: Promise<void> | undefined
  const timer = setInterval(() => {
    // 上一次采样还没结束（机器过载）就跳过本次，不堆积 lsappinfo 进程。
    if (sampling !== undefined) return
    samples++
    sampling = sampleOnce(state)
      .then((ok) => void (ok && valid++))
      .catch((error: unknown) => void (failure = error))
      .finally(() => (sampling = undefined))
  }, INTERVAL_MS)
  return async () => {
    clearInterval(timer)
    await sampling
    if (samples > 0 && valid === 0) throw new Error(`前台与 Dock 检查失效：${samples} 次采样都没有读到前台应用`, { cause: failure })
    const fronts = state.violations.filter((violation) => violation.kind === 'front').length
    const docks = state.violations.length - fronts
    const summary = `前台与 Dock 检查：${samples} 次采样（有效 ${valid} 次），前台 ${fronts} 次、Dock ${docks} 次；启动阶段以 Foreground 登记的进程 ${state.startupForeground.size} 个（不计）`
    console.log(summary)
    if (state.violations.length === 0) return
    throw new Error(`E2E 运行期间本仓库的应用占用了前台或 Dock。${summary}\n${describeViolations(state.violations, await readLaunches(launchLog))}`)
  }
}
