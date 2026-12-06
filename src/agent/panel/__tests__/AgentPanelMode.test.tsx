/** 面板模式切换器(M2 任务 5.2 / issue #39)。 */

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentPanel } from '../AgentPanel'
import { createMockRuntimeProvider } from '../../runtime'
import type { AgentPanelDeps } from '../types'
import type {
  RuntimeDeps,
  ScriptedRuntime,
  ToolRegistryFacade,
} from '../../../shared/agent-runtime'

const registryFacade: ToolRegistryFacade = {
  list: () => [],
  execute: async () => {
    throw new Error('测试门面不应被调用')
  },
  dryRun: async () => {
    throw new Error('测试门面不应被调用')
  },
}
const runtimeDeps: RuntimeDeps = { config: {}, registry: registryFacade }

function deps(): AgentPanelDeps {
  const runtime = createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
  runtime.load([])
  return {
    runtime,
    executeTool: vi.fn(async () => {
      throw new Error('不应执行工具')
    }),
    onHighlight: vi.fn(),
  }
}

const options = [
  { value: 'mock', label: 'Mock（离线演示）' },
  { value: 'real', label: 'OpenAI · gpt-4o-mini' },
]

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
})

describe('AgentPanel 模式切换', () => {
  it('渲染选项并反映当前模式', () => {
    render(
      <AgentPanel deps={deps()} modeOptions={options} activeMode="mock" onModeChange={vi.fn()} />,
    )

    const select = screen.getByRole('combobox', { name: 'Agent 模式' })
    expect((select as HTMLSelectElement).value).toBe('mock')
    expect(screen.getByRole('option', { name: 'OpenAI · gpt-4o-mini' })).toBeTruthy()
  })

  it('切换后回传新值', async () => {
    const onModeChange = vi.fn()
    render(
      <AgentPanel
        deps={deps()}
        modeOptions={options}
        activeMode="mock"
        onModeChange={onModeChange}
      />,
    )

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Agent 模式' }), 'real')

    expect(onModeChange).toHaveBeenCalledWith('real')
  })

  it('只有一种模式时不渲染选择器', () => {
    render(
      <AgentPanel
        deps={deps()}
        modeOptions={[options[0]!]}
        activeMode="mock"
        onModeChange={vi.fn()}
      />,
    )

    expect(screen.queryByRole('combobox', { name: 'Agent 模式' })).toBeNull()
  })
})
