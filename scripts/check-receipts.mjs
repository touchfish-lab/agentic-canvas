import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

// 运行解耦版真实事务回执与 Ask 只读物理权限的全部核验单测。
execFileSync(
  process.execPath,
  [
    resolve('node_modules/vitest/vitest.mjs'),
    'run',
    'src/agent/runtime/__tests__/verified-receipts.test.ts',
    'src/agent/runtime/__tests__/receipt-commit.test.ts',
    'src/agent/runtime/__tests__/receipt-lifecycle.test.ts',
    'src/agent/runtime/__tests__/receipt-prompts.test.ts',
    'src/agent/runtime/__tests__/receipt-samples.test.ts',
    'src/agent/runtime/__tests__/receipt-scene-order.test.ts',
    'src/agent/panel/__tests__/canvas-write-mode.test.tsx',
  ],
  { stdio: 'inherit' },
)
