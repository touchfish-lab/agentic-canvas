import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProviderRuntime } from '../../runtime/providers/runtime'
import { AgentPanel } from '../AgentPanel'
import type { AgentPanelDeps } from '../types'

// issue #157 复核后的约束: 面板层不引用 app 层(src/agent -> src/app),
// 输入框下方的快捷键提示由 app 层按平台格式化后作为 prop 传入, 面板里不留手写兜底。

const registryFacade = {
  list: () => [],
  execute: async () => {
    throw new Error('测试门面不应被调用')
  },
  dryRun: async () => {
    throw new Error('测试门面不应被调用')
  },
}

function panelDeps(): AgentPanelDeps {
  return {
    runtime: new ProviderRuntime(
      {
        id: 'openai-compatible',
        async *stream() {
          yield { kind: 'done' as const }
        },
      },
      'test-model',
      registryFacade,
    ),
    executeTool: vi.fn(async () => {
      throw new Error('不应执行工具')
    }),
    onHighlight: vi.fn(),
  }
}

afterEach(cleanup)

describe('AgentPanel 输入框快捷键提示', () => {
  it('未传入 composerShortcutHint 时不渲染快捷键提示, 也不留手写兜底', () => {
    const { container } = render(<AgentPanel deps={panelDeps()} />)
    expect(screen.queryByTestId('composer-shortcut-hint')).toBeNull()
    const hint = container.querySelector('.composer-hint')
    expect(hint?.textContent ?? '').not.toMatch(/发送|换行/)
  })

  it('传入 composerShortcutHint 时原样显示', () => {
    render(<AgentPanel deps={panelDeps()} composerShortcutHint="Enter 发送 · ⇧Enter 换行" />)
    expect(screen.getByTestId('composer-shortcut-hint')).toHaveTextContent(
      'Enter 发送 · ⇧Enter 换行',
    )
  })
})
