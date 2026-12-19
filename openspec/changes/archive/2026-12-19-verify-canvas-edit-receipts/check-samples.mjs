import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

// 从仓库根目录运行，复用 CI 中相同的 record / finish 和分步 Runtime 断言。
execFileSync(
  process.execPath,
  [
    resolve('node_modules/vitest/vitest.mjs'),
    'run',
    'src/agent/runtime/__tests__/receipt-samples.test.ts',
    'src/agent/runtime/__tests__/receipt-commit.test.ts',
    'src/agent/runtime/__tests__/receipt-lifecycle.test.ts',
    'src/agent/runtime/__tests__/receipt-prompts.test.ts',
    'src/agent/runtime/__tests__/verified-receipts.test.ts',
  ],
  { stdio: 'inherit' },
)
