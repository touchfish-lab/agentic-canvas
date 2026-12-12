import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { globalIgnores } from 'eslint/config'

// lint 以零错误为通过标准(project-scaffold 规格):CI 中 eslint 非零即失败
export default tseslint.config([
  globalIgnores([
    'dist',
    '.next',
    'next-env.d.ts',
    'build',
    'coverage',
    'playwright-report',
    'test-results',
    'evals/reports',
    'node_modules',
  ]),
  {
    files: ['**/*.{js,ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    plugins: {
      react,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      // 构建与测试配置文件(Next/Vitest/ESLint config)运行在 node 环境,源码运行在浏览器
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'warn',
    },
  },
  { files: ['app/**/*.tsx'], rules: reactRefresh.configs.next.rules },
])
