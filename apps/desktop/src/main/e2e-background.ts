import type { BuildKind } from './sidecar-env.ts'

/**
 * E2E 后台模式：桌面 E2E harness 与产物 smoke 默认设置 COKO_E2E_BACKGROUND=1，应用在真实 Electron 中渲染与交互，但不激活、
 * 不显示 Dock 图标、窗口从不显示（见 window.ts 的 createMainWindow）。本地调试时设置 COKO_E2E_VISIBLE=1 恢复正常显示。
 */
export const E2E_BACKGROUND_ENV = 'COKO_E2E_BACKGROUND'
export const E2E_VISIBLE_ENV = 'COKO_E2E_VISIBLE'

/** 只在未打包或测试构建中生效；打包的发布构建与其他测试钩子一样忽略该开关。 */
export function e2eBackgroundEnabled(env: NodeJS.ProcessEnv, kind: BuildKind): boolean {
  if (kind.packaged && !kind.testBuild) return false
  return env[E2E_BACKGROUND_ENV] === '1' && env[E2E_VISIBLE_ENV] !== '1'
}

/**
 * macOS 激活策略。E2E 用的 Electron.app（desktop-e2e 的 globalSetup 克隆）与测试构建产物（forge.config.ts）的 Info.plist 带
 * LSUIElement，进程从登记起就是 accessory，不会在 main 执行到这里之前以普通应用短暂出现在 Dock；所以测试构建的可见模式要切回
 * regular，窗口照常显示、出现在 Dock。后台模式仍显式设 accessory：开发启动（原版 Electron.app）的后台调试靠它。
 * 开发启动与发布构建的可见模式返回 undefined，不调用，沿用 Info.plist 的默认。
 */
export function activationPolicy(mode: { background: boolean; testBuild: boolean }): 'accessory' | 'regular' | undefined {
  if (mode.background) return 'accessory'
  return mode.testBuild ? 'regular' : undefined
}
