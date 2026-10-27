import { defineConfig } from 'vitest/config'

// 按 D5 单包形态:server 与纯逻辑测试以 node 环境运行;
// 前端 DOM 测试(渲染、交互,*.test.tsx)以 jsdom 环境运行(M1 任务 6.4 引入)。
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['src/**/*.test.tsx'],
        },
      },
    ],
  },
})
