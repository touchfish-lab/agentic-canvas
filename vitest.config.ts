import { defineConfig } from 'vitest/config'

// M0 阶段测试全部为 node 环境(工具协议类型/结构测试)。
// 按 D5 单包形态:server 侧测试同样以 node 环境运行;
// 前端 DOM 测试(渲染、交互)在 M1 引入时再拆分 jsdom project。
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
