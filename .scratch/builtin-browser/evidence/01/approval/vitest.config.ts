// 一次性原型的独立配置：根 vitest 配置不发现 .scratch 下的文件。
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { name: 'proto-01', environment: 'node', include: ['**/*.proto.test.ts'], root: import.meta.dirname },
})
