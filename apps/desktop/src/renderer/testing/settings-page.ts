// 浏览器测试共用：整页设置的定位。设置是名为“设置 / Settings”的 region landmark（不再是对话框）。
import { page } from 'vitest/browser'

/** 整页设置区域；未打开时不在文档中。 */
export const settingsRegion = () => page.getByRole('region', { name: /^(Settings|设置)$/ })

/**
 * 等页面上的有限动画（弹窗缩放、菜单淡入）结束。无限循环的动画（如侧栏运行中会话的 spin）的 finished 永不兑现，必须排除，
 * 否则调用方一直等到用例超时。
 */
export const settled = () =>
  Promise.all(
    document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined)),
  )
