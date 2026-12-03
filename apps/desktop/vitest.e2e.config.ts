import { defineProject } from 'vitest/config'

// Playwright 驱动真实 Electron；globalSetup 先构建 main / preload / renderer 产物，测试只读取本次构建。
export default defineProject({
  test: {
    name: 'desktop-e2e',
    environment: 'node',
    include: ['e2e/**/*.e2e.test.ts'],
    globalSetup: ['e2e/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // expect.poll 默认 1 秒：真实 Electron 中 Run 往返、异步焦点与布局在并行或高负载下常超过 1 秒，等的是可观察状态，到达即返回。
    expect: { poll: { timeout: 10_000 } },
    // 同时运行的文件数：每个用例启动自己的 Electron 与 Sidecar，userData、COKO_HOME、临时目录与剪贴板替身各自隔离；
    // 读 out/ 产物的三个文件经 harness 的 holdPackagedApp 互斥。取值为 8 核机器上连续三次全量都通过的最大值，不随核数缩放。
    maxWorkers: 3,
    // pnpm run test 中排在其余项目全部结束之后运行（Vitest 只保证不同 groupOrder 先后执行，未设置时视为可并行）。
    sequence: { groupOrder: 1 },
  },
})
