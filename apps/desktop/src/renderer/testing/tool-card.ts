// 浏览器测试共用：展开时间线中的工具卡详情。
import { expect } from 'vitest'
import { page } from 'vitest/browser'

// 29600adc 起每个工具外包一层默认展开的 process-tool-step 披露，名称同样含工具名；详情开关是 tool-card 内的行标题。
/** 点开第一张工具卡（`[data-slot="tool-card"]`）中名称匹配 `name` 的详情开关。 */
export async function openToolCard(name: RegExp) {
  await expect.poll(() => document.querySelector('[data-slot="tool-card"]')).not.toBeNull()
  await page.elementLocator(document.querySelector('[data-slot="tool-card"]')!).getByRole('button', { name }).click()
}
