import { BrowserWindow, shell, type BrowserWindowConstructorOptions } from 'electron'
import { APP_ORIGIN } from './app-protocol.ts'
import { guardWebviewAttach } from './browser-guest.ts'

export interface MainWindowMode {
  /** E2E 后台模式（e2e-background.ts）：不激活、不聚焦，窗口从不显示。 */
  background: boolean
}

/** 主窗口参数：macOS 隐藏标题栏与红绿灯位置，侧栏表面由 renderer 绘制。 */
export function mainWindowOptions(preload: string, mode: MainWindowMode = { background: false }): BrowserWindowConstructorOptions {
  return {
    width: 1280,
    height: 820,
    minWidth: 520,
    minHeight: 600,
    show: false,
    title: 'Coko',
    ...(process.platform === 'darwin'
      ? {
          // 使用 hidden 而非 hiddenInset：不保留覆盖在内容之上的原生标题栏条带，
          // 左上角自绘的控制按钮才能收到鼠标事件；拖拽区由 data-window-drag 显式提供。
          titleBarStyle: 'hidden' as const,
          trafficLightPosition: { x: 16, y: 18 },
          backgroundColor: '#00000000',
        }
      : {}),
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // 右栏浏览器页的网页容器；附着时由 guardWebviewAttach 校验并覆盖配置。
      webviewTag: true,
      // 后台模式的窗口从不显示，关闭节流使 rAF 与计时器按前台节奏运行。
      ...(mode.background ? { backgroundThrottling: false } : {}),
    },
    ...(mode.background ? { skipTaskbar: true } : {}),
  }
}

/** 只允许停留在 coko-app://app；外部 http(s) 链接交给系统浏览器，其余拒绝；<webview> 只放行浏览器页的容器。 */
export function hardenWebContents(contents: Electron.WebContents): void {
  guardWebviewAttach(contents)
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN + '/')) event.preventDefault()
  })
}

/**
 * 显示主窗口（第二实例启动时）。后台模式下窗口从不显示：不在屏幕上的窗口不会在前台应用退出或隐藏时被系统选为下一个活动应用。
 * 不显示的窗口照常渲染（backgroundThrottling 已关），Playwright 经 CDP 截图与注入输入，capturePage 同样可用。
 */
export function revealMainWindow(window: BrowserWindow, mode: MainWindowMode): void {
  if (mode.background) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

export function createMainWindow(preload: string, mode: MainWindowMode = { background: false }): BrowserWindow {
  const window = new BrowserWindow(mainWindowOptions(preload, mode))
  if (!mode.background) window.once('ready-to-show', () => window.show())
  void window.loadURL(`${APP_ORIGIN}/`)
  return window
}
