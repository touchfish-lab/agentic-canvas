import { defineConfig } from 'vitest/config'

// M1 起拆分双 project(D5 单包形态,原 node 单环境配置见 git 历史):
// - node:逻辑/协议/store 等无 DOM 测试(*.test.ts,含 server 侧);
// - jsdom:组件级 DOM 测试(*.test.tsx,如对话面板,及后续渲染冒烟)。
// 以扩展名划分归属:同名目录下两类测试互不串环境。
export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text-summary', 'json-summary', 'json'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/__tests__/**', 'src/**/*.test.{ts,tsx}', 'src/test/**', 'src/**/index.ts'],
    },
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts', 'evals/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['src/**/*.test.tsx'],
          setupFiles: ['src/test/setup.ts'],
        },
      },
    ],
  },
})
