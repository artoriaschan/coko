import { defineConfig } from 'vitest/config'
import { withoutGitWrappers } from './scripts/test-path.ts'

// worker 启动前去掉 git 包装目录（见 scripts/test-path.ts），测试中的 git 不再为每个临时 HOME 留下后台进程。
process.env.PATH = withoutGitWrappers(process.env.PATH)

// 每个 workspace 用自己的 vitest.config.ts / vitest.*.config.ts 声明测试项目；根配置只负责发现。
export default defineConfig({
  test: {
    // node 环境的项目共用此上限（Browser Mode 项目各自声明同值）；默认的“核数 - 1”在全量运行时让 node worker 与两个 Browser Mode 项目的页面同时满开，
    // 集成用例还各自启动 Sidecar，8 核机器的 load 升到 40 以上，只在过载时超时的用例随之失败。
    maxWorkers: '50%',
    projects: [
      'apps/*/vitest{,.*}.config.ts',
      'packages/*/vitest{,.*}.config.ts',
      'tests/integration/vitest.config.ts',
      'tests/evals/vitest.config.ts',
      {
        test: {
          name: 'scripts',
          environment: 'node',
          include: ['scripts/**/*.test.ts'],
        },
      },
    ],
  },
})
