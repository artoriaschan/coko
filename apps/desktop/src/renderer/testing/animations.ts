// 浏览器测试共用：等待页面上的有限动画结束。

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
