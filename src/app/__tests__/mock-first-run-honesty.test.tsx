/**
 * 默认 Mock 模式的首次体验（issue #149）界面层测试：
 * 1) 起始页在 Mock 模式下有一行离线演示说明：当前是离线演示、不连接大模型、支持范围与如何切换；
 *    已配置真实模型时指向模式菜单，未配置时指向「配置模型」；切到真实模型后说明消失；
 * 2) 选中工具条的「就地微调」入口在 Mock 模式下提示只有固定效果，真实模型下保持原提示；
 * 3) 工作区内：未命中规则的指令得到如实说明且画布不变，对话里不出现元素 ID。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ShapeElement } from '../../shared/element'
import { MOCK_INLINE_AI_HINT, describeMockLimitation, type MockLimitationEntry } from '../modeLabel'
import { SelectionToolbar, type SelectionToolbarProps } from '../ui/SelectionToolbar'
import { App } from '../App'

const SHAPE: ShapeElement = {
  id: 'el-id-node',
  type: 'shape',
  shapeKind: 'rectangle',
  position: { x: 140, y: 160 },
  size: { width: 180, height: 64 },
  text: '订单处理',
  style: {},
}

async function enterBlankWorkspace() {
  const rendered = render(<App autoSyncProviderSettings={false} />)
  fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  fireEvent.click(screen.getByTestId('right-tab-inspector'))
  await screen.findByTestId('right-workbench')
  return rendered
}

/**
 * 对话流里用户能读到的文字：用户消息与 Agent 回复。
 * 执行记录卡片的「入参」折叠区存的是工具原始 JSON（含元素 ID），默认折叠、界面不可见，
 * 且本来就不是 issue #149 要求的回复文案，所以单独取可见文本比对。
 */
function visibleConversationCopy(root: HTMLElement): string {
  return Array.from(root.querySelectorAll('.user-bubble, .agent-text'))
    .map((node) => node.textContent ?? '')
    .join('\n')
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('离线演示说明文案', () => {
  const entries: readonly (readonly [MockLimitationEntry, string])[] = [
    ['switch', '在输入框右下角的模式菜单里切换到真实模型'],
    ['setup', '点击输入框右下角的「配置模型」连接大模型'],
    ['none', '先配置并切换到真实模型'],
  ]

  it.each(entries)('入口为 %s 时说明当前是离线演示、支持范围与下一步', (entry, nextStep) => {
    const text = describeMockLimitation(entry)
    expect(text).toContain('当前是离线演示')
    expect(text).toContain('不连接大模型')
    expect(text).toContain('示例流程、时间线、对比表、思维导图，以及整理 / 体检 / 解释类指令')
    expect(text).toContain(nextStep)
    expect(text.endsWith('。')).toBe(true)
  })
})

describe('选中工具条聚焦统一画布指令栏（#192 合并就地气泡）', () => {
  function renderToolbar(overrides: Partial<SelectionToolbarProps> = {}) {
    const onFocusCommandBar = vi.fn()
    render(
      <SelectionToolbar
        selectedElements={[SHAPE]}
        onUpdateElements={vi.fn()}
        onDuplicateSelected={vi.fn()}
        onDeleteSelected={vi.fn()}
        onViewHistory={vi.fn()}
        onFocusCommandBar={onFocusCommandBar}
        {...overrides}
      />,
    )
    return { onFocusCommandBar }
  }

  it('不再渲染独立就地 AI 气泡，点击 AI 按钮聚焦统一指令栏', () => {
    const { onFocusCommandBar } = renderToolbar()

    expect(screen.queryByTestId('selection-inline-ai-toggle')).toBeNull()
    expect(screen.queryByTestId('selection-inline-ai-panel')).toBeNull()

    fireEvent.click(screen.getByTestId('selection-ask-ai'))
    expect(onFocusCommandBar).toHaveBeenCalledTimes(1)
  })
})

describe('离线演示下的工作区', () => {
  it('画布已有元素后未命中规则的指令：回复如实说明，画布不新增元素，对话里不出现元素 ID', async () => {
    const { container } = await enterBlankWorkspace()
    const workbench = screen.getByTestId('right-workbench')

    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)
    })
    const countBefore = container.querySelectorAll('[data-element-id]').length

    const commandBar = screen.getByTestId('command-bar-docked')
    const input = within(commandBar).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '帮我把画布换成深色背景' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))
    fireEvent.click(screen.getByTestId('right-tab-agent'))
    await waitFor(() => expect(workbench.textContent).toContain('离线演示不支持这条指令'))
    expect(workbench.textContent).toContain('画布没有改动')
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(countBefore)
    expect(visibleConversationCopy(workbench)).not.toContain('el-id-')
  })

  it('选中节点后：统一指令栏展示快捷微调胶囊，点击后让节点产生可见变化', async () => {
    const { container } = await enterBlankWorkspace()

    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-element-id][data-type="shape"]').length,
      ).toBeGreaterThan(0)
    })
    fireEvent.click(container.querySelector<SVGGElement>('[data-element-id][data-type="shape"]')!)

    const toolbar = await screen.findByTestId('selection-toolbar')
    expect(within(toolbar).queryByTestId('selection-inline-ai-toggle')).toBeNull()

    const quickActions = await screen.findByTestId('command-bar-quick-actions')
    const unifyBtn = within(quickActions).getByTestId('quick-action-unify-style')
    expect(unifyBtn).toHaveAttribute('title', MOCK_INLINE_AI_HINT.title)

    const selectedId = container
      .querySelector<SVGGElement>('[data-element-id][data-focused="true"]')!
      .getAttribute('data-element-id')!
    const shapeBefore = container.querySelector<SVGGElement>(
      `[data-element-id="${selectedId}"] rect`,
    )
    const fillBefore = shapeBefore?.getAttribute('fill') ?? shapeBefore?.style.fill ?? null

    fireEvent.click(unifyBtn)
    fireEvent.click(screen.getByTestId('right-tab-agent'))

    const workbench = screen.getByTestId('right-workbench')
    await waitFor(() => expect(workbench.textContent).toContain('已统一 1 个元素的排版风格'), {
      timeout: 6000,
    })
    expect(workbench.textContent).toContain('离线演示只套用了固定规则')
    const shapeAfter = container.querySelector<SVGGElement>(
      `[data-element-id="${selectedId}"] rect`,
    )
    const fillAfter = shapeAfter?.getAttribute('fill') ?? shapeAfter?.style.fill ?? null
    expect(fillAfter).not.toBe(fillBefore)
    expect(visibleConversationCopy(workbench)).not.toContain('el-id-')
  })
})
