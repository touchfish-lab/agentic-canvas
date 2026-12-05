/**
 * 画布改动应用方式开关（issue #158）：
 * 1) previewMode 为 false / true 两种渲染下，「自动应用」「改动前先预览」两个选项的文案、
 *    aria-pressed、激活样式类与悬停提示与实际模式一致，且任意时刻只有一项激活；
 * 2) 点击选项回传对应的 dryRunPreview 取值，点击已生效的选项不回传；
 * 3) 右侧协作舱（sidebar）与全屏专注对话视图（feed）两种形态渲染结果一致；
 * 4) 开关只切换 dryRunPreview 偏好：切到预览后改动前出现预览确认卡，切回自动应用后直接写入。
 */

import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderRuntime } from '../../runtime/providers/runtime'
import type { ProviderAdapter } from '../../runtime/providers/types'
import { AgentPanel } from '../AgentPanel'
import type { AgentPanelDeps } from '../types'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'

const GROUP_NAME = 'Agent 改动画布的应用方式'
const AUTO_APPLY_TITLE_ACTIVE = '当前为「自动应用」：Agent 的改动直接写入画布'
const AUTO_APPLY_TITLE_INACTIVE = '点击后切换为「自动应用」：Agent 的改动直接写入画布'
const PREVIEW_TITLE_ACTIVE = '当前为「改动前先预览」：Agent 修改画布前会先展示半透明预览并等待确认'
const PREVIEW_TITLE_INACTIVE =
  '点击后切换为「改动前先预览」：Agent 修改画布前会先展示半透明预览并等待确认'

const registryFacade = {
  list: () => [],
  execute: async () => {
    throw new Error('测试门面不应被调用')
  },
  dryRun: async () => {
    throw new Error('测试门面不应被调用')
  },
}

function panelDeps(overrides: Partial<AgentPanelDeps> = {}): AgentPanelDeps {
  return {
    runtime: new ProviderRuntime(
      {
        id: 'openai-compatible',
        // 本文件除「预览确认流程」用例外不发送指令，流式桩保持静默即可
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
    ...overrides,
  }
}

/** 读取两颗选项按钮，返回断言用的稳定句柄 */
function getOptions(container: HTMLElement) {
  const group = within(container).getByRole('group', { name: GROUP_NAME })
  const autoApply = within(group).getByRole('button', { name: '自动应用' })
  const preview = within(group).getByRole('button', { name: '改动前先预览' })
  return { group, autoApply, preview }
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(cleanup)

describe('AgentPanel 应用方式开关', () => {
  it('previewMode=false（自动应用生效）：仅「自动应用」激活，aria-pressed 与样式一致', () => {
    const onPreviewModeChange = vi.fn()
    const { container } = render(
      <AgentPanel
        canvasId="apply-mode-auto"
        previewMode={false}
        onPreviewModeChange={onPreviewModeChange}
        deps={panelDeps()}
      />,
    )
    const { group, autoApply, preview } = getOptions(container)

    // 文案直接读出当前生效的模式，旧文案「确认后应用」不再出现
    expect(autoApply).toHaveTextContent('自动应用')
    expect(preview).toHaveTextContent('改动前先预览')
    expect(screen.queryByText('确认后应用')).toBeNull()

    // 自动应用是当前生效的模式：激活样式与 aria-pressed="true" 一致
    expect(autoApply).toHaveAttribute('aria-pressed', 'true')
    expect(autoApply).toHaveClass('composer-mode-option', 'active')
    expect(autoApply).toHaveAttribute('data-testid', 'auto-apply-mode-toggle')
    expect(preview).toHaveAttribute('aria-pressed', 'false')
    expect(preview).toHaveClass('composer-mode-option')
    expect(preview).not.toHaveClass('active')

    // 既有定位器仍挂在预览选项上；任意时刻只有一项激活
    expect(within(group).getAllByRole('button')).toHaveLength(2)
    expect(group.querySelectorAll('.active')).toHaveLength(1)
    expect(screen.getByTestId('preview-mode-toggle')).toBe(preview)

    // 悬停提示：已生效的说明当前模式，未生效的说明点击后切换到哪种模式
    expect(autoApply).toHaveAttribute('title', AUTO_APPLY_TITLE_ACTIVE)
    expect(preview).toHaveAttribute('title', PREVIEW_TITLE_INACTIVE)
  })

  it('previewMode=true（改动前先预览生效）：仅「改动前先预览」激活，aria-pressed 与样式一致', () => {
    const { container } = render(
      <AgentPanel
        canvasId="apply-mode-preview"
        previewMode={true}
        onPreviewModeChange={vi.fn()}
        deps={panelDeps()}
      />,
    )
    const { group, autoApply, preview } = getOptions(container)

    expect(preview).toHaveAttribute('aria-pressed', 'true')
    expect(preview).toHaveClass('composer-mode-option', 'active')
    expect(autoApply).toHaveAttribute('aria-pressed', 'false')
    expect(autoApply).toHaveClass('composer-mode-option')
    expect(autoApply).not.toHaveClass('active')
    expect(group.querySelectorAll('.active')).toHaveLength(1)

    expect(preview).toHaveAttribute('title', PREVIEW_TITLE_ACTIVE)
    expect(autoApply).toHaveAttribute('title', AUTO_APPLY_TITLE_INACTIVE)
  })

  it('未传 previewMode 时按默认的自动应用渲染', () => {
    const { container } = render(
      <AgentPanel canvasId="apply-mode-default" onPreviewModeChange={vi.fn()} deps={panelDeps()} />,
    )
    const { autoApply, preview } = getOptions(container)
    expect(autoApply).toHaveAttribute('aria-pressed', 'true')
    expect(preview).toHaveAttribute('aria-pressed', 'false')
  })

  it('点击「改动前先预览」回传 true，点击「自动应用」回传 false；点击已生效的选项不回传', () => {
    const onPreviewModeChange = vi.fn()
    const { container } = render(
      <AgentPanel
        canvasId="apply-mode-click"
        previewMode={false}
        onPreviewModeChange={onPreviewModeChange}
        deps={panelDeps()}
      />,
    )
    const { autoApply, preview } = getOptions(container)

    // 自动应用已生效：再点它不应产生任何回传
    fireEvent.click(autoApply)
    expect(onPreviewModeChange).not.toHaveBeenCalled()

    fireEvent.click(preview)
    expect(onPreviewModeChange).toHaveBeenCalledTimes(1)
    expect(onPreviewModeChange).toHaveBeenLastCalledWith(true)

    // 组件受控于 props：父级尚未切换时，再点预览仍只回传 true
    fireEvent.click(preview)
    expect(onPreviewModeChange).toHaveBeenCalledTimes(2)
    expect(onPreviewModeChange).toHaveBeenLastCalledWith(true)
  })

  it('previewMode=true 时点击「自动应用」回传 false，点击已生效的预览选项不回传', () => {
    const onPreviewModeChange = vi.fn()
    const { container } = render(
      <AgentPanel
        canvasId="apply-mode-click-back"
        previewMode={true}
        onPreviewModeChange={onPreviewModeChange}
        deps={panelDeps()}
      />,
    )
    const { autoApply, preview } = getOptions(container)

    fireEvent.click(preview)
    expect(onPreviewModeChange).not.toHaveBeenCalled()

    fireEvent.click(autoApply)
    expect(onPreviewModeChange).toHaveBeenCalledTimes(1)
    expect(onPreviewModeChange).toHaveBeenLastCalledWith(false)
  })

  it('未提供 onPreviewModeChange 时不渲染应用方式开关', () => {
    render(<AgentPanel canvasId="apply-mode-readonly" previewMode={false} deps={panelDeps()} />)
    expect(screen.queryByRole('group', { name: GROUP_NAME })).toBeNull()
    expect(screen.queryByTestId('preview-mode-toggle')).toBeNull()
  })

  it.each(['sidebar', 'feed'] as const)(
    '%s 形态与 dock 形态的文案、aria-pressed、激活样式类一致',
    (variant) => {
      const snapshot = (container: HTMLElement) =>
        ['auto-apply-mode-toggle', 'preview-mode-toggle'].map((testId) => {
          const option = within(container).getByTestId(testId)
          return {
            text: option.textContent,
            pressed: option.getAttribute('aria-pressed'),
            active: option.classList.contains('active'),
            title: option.getAttribute('title'),
          }
        })

      for (const previewMode of [false, true]) {
        cleanup()
        const dock = render(
          <AgentPanel
            canvasId={`apply-mode-dock-${previewMode}`}
            variant="dock"
            previewMode={previewMode}
            onPreviewModeChange={vi.fn()}
            deps={panelDeps()}
          />,
        )
        const expected = snapshot(dock.container)
        cleanup()
        const other = render(
          <AgentPanel
            canvasId={`apply-mode-${variant}-${previewMode}`}
            variant={variant}
            previewMode={previewMode}
            onPreviewModeChange={vi.fn()}
            deps={panelDeps()}
          />,
        )
        expect(snapshot(other.container)).toEqual(expected)
      }
    },
  )

  it('开关只切换 dryRunPreview 偏好：切到预览后改动前出现预览确认卡，切回自动应用后直接写入', async () => {
    const createCall: ToolCall = {
      callId: 'call-create-1',
      toolName: 'create_elements',
      input: { elements: [{ tempId: 'tmp-1', kind: 'text', text: '应用方式开关' }] },
    }
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        if (request.messages.at(-1)?.role === 'tool') {
          yield { kind: 'text-delta' as const, text: '已处理完毕' }
        } else {
          yield { kind: 'tool-call' as const, call: createCall }
        }
        yield { kind: 'done' as const }
      },
    }
    const executeTool = vi.fn(async (call: ToolCall): Promise<ToolExecutionResult> => ({
      ok: true,
      toolName: call.toolName,
      callId: call.callId,
      affectedIds: ['el-1'],
      summary: '已创建 1 个元素',
    }))
    const dryRunTool = vi.fn(async (call: ToolCall) => ({
      kind: 'plan' as const,
      plan: {
        toolName: call.toolName,
        callId: call.callId,
        creates: [{ id: 'tmp-1', type: 'text' }],
        updates: [],
        deletes: [],
      },
    }))
    const deps = panelDeps({
      runtime: new ProviderRuntime(adapter, 'test-model', registryFacade),
      executeTool,
      dryRunTool,
    })

    // 模拟 App 的接线：开关回传的值写回 previewMode，供面板内 harness 读取
    function Workspace() {
      const [previewMode, setPreviewMode] = useState(false)
      return (
        <AgentPanel
          canvasId="apply-mode-flow"
          previewMode={previewMode}
          onPreviewModeChange={setPreviewMode}
          deps={deps}
        />
      )
    }
    const { container } = render(<Workspace />)
    const input = screen.getByRole('textbox', { name: '指令输入' })

    // 第 1 轮（自动应用）：工具直接执行，不出现确认卡
    fireEvent.change(input, { target: { value: '新增一个节点' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(executeTool).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByTestId('dryrun-approval-card')).toBeNull()
    expect(dryRunTool).not.toHaveBeenCalled()

    // 切到「改动前先预览」：开关状态随父级回写翻转
    fireEvent.click(within(container).getByTestId('preview-mode-toggle'))
    const { autoApply, preview } = getOptions(container)
    expect(preview).toHaveAttribute('aria-pressed', 'true')
    expect(autoApply).toHaveAttribute('aria-pressed', 'false')

    // 第 2 轮（预览）：先出预览确认卡，确认前不写入
    fireEvent.change(input, { target: { value: '再新增一个节点' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByTestId('dryrun-approval-card')).toBeTruthy()
    expect(dryRunTool).toHaveBeenCalledTimes(1)
    expect(executeTool).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('dryrun-approve-btn'))
    await waitFor(() => {
      expect(executeTool).toHaveBeenCalledTimes(2)
    })

    // 切回「自动应用」：开关状态再次翻转
    fireEvent.click(within(container).getByTestId('auto-apply-mode-toggle'))
    expect(getOptions(container).autoApply).toHaveAttribute('aria-pressed', 'true')
  })
})
