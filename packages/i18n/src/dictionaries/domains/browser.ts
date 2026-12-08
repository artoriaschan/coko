// 右栏浏览器页：开始页入口、工具栏、地址栏提示与加载失败页（内置浏览器规格的界面文案表）。
import { defineDomain } from './define.ts'

export const browser = defineDomain(
  {
    tab: '浏览器',
    description: '浏览网页',
    back: '后退',
    forward: '前进',
    reload: '刷新',
    stop: '停止',
    address: '输入网址',
    external: '在系统浏览器中打开',
    loading: '正在加载',
    invalidAddress: '请输入以 http 或 https 开头的网址。',
    blockedAddress: '内置浏览器不能打开这个地址。',
    downloadBlocked: '内置浏览器不支持下载，可以在系统浏览器中打开这个网页。',
    dismissHint: '关闭提示',
    loadFailed: '无法加载这个网页',
    retry: '重试',
  },
  {
    tab: 'Browser',
    description: 'Browse web pages',
    back: 'Back',
    forward: 'Forward',
    reload: 'Reload',
    stop: 'Stop',
    address: 'Enter a URL',
    external: 'Open in system browser',
    loading: 'Loading',
    invalidAddress: 'Enter a URL that starts with http or https.',
    blockedAddress: "The built-in browser can't open this address.",
    downloadBlocked: "Downloads aren't supported here. Open this page in your system browser instead.",
    dismissHint: 'Dismiss',
    loadFailed: "This page couldn't be loaded",
    retry: 'Retry',
  },
)
