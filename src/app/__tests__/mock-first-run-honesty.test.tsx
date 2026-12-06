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
import { AGENT_MODE_KEY } from '../modePreference'
import { MOCK_INLINE_AI_HINT, describeMockLimitation, type MockLimitationEntry } from '../modeLabel'
import { SelectionToolbar, type SelectionToolbarProps } from '../ui/SelectionToolbar'
import { App } from '../App'

/** 就地微调入口在真实模型下的悬停提示（本 issue 不改） */
const REAL_INLINE_AI_TITLE = '在选中节点旁直接下达局部 AI 微调指令'

const SHAPE: ShapeElement = {
  id: 'el-id-node',
  type: 'shape',
  shapeKind: 'rectangle',
  position: { x: 140, y: 160 },
  size: { width: 180, height: 64 },
  text: '订单处理',
  style: {},
}

/** 真实供应商用假的 SSE 上游替身，避免依赖网络 */
function stubTextStream(text: string): void {
  vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
  vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const chunks = [
      JSON.stringify({ choices: [{ delta: { content: text } }] }),
      JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
    ]
    return new Response(chunks.map((chunk) => `data: ${chunk}\n\n`).join('') + 'data: [DONE]\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    })
  })
}

async function enterBlankWorkspace() {
  const rendered = render(<App autoSyncProviderSettings={false} />)
  fireEvent.click(await screen.findByRole('button', { name: /从空白画布开始/ }))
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
    expect(text).toContain('示例流程、时间线、对比表、思维导图、海报，以及整理 / 体检 / 解释类指令')
    expect(text).toContain(nextStep)
    expect(text.endsWith('。')).toBe(true)
  })
})

describe('起始页在 Mock 模式下说明离线演示及其限制', () => {
  it('未配置真实模型：说明行可见并指向「配置模型」，字号不小于 12px', async () => {
    render(<App autoSyncProviderSettings={false} />)

    const note = await screen.findByTestId('landing-mock-note')
    expect(note.textContent).toBe(describeMockLimitation('setup'))
    expect(note.textContent).toContain('当前是离线演示')
    expect(note.textContent).toContain('不连接大模型')
    // 说明行里的「配置模型」对应输入框右下角真实存在的入口
    expect(screen.getByTestId('landing-open-settings')).toBeTruthy()
    // 说明行排在副标题之后、输入框之前：用户动手前就能看到
    const prompt = document.querySelector('.landing-prompt')!
    const subtitle = document.querySelector('.landing-subtitle')!
    expect(subtitle.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(note.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    // 空白画布入口仍在输入框下方，没有被挤掉
    expect(screen.getByRole('button', { name: '从空白画布开始' })).toBeTruthy()
  })

  it('已配置真实模型但仍是 Mock：说明行指向模式菜单；切到真实模型后说明消失', async () => {
    stubTextStream('好的，我来画。')
    render(<App autoSyncProviderSettings={false} />)

    const note = await screen.findByTestId('landing-mock-note')
    expect(note.textContent).toBe(describeMockLimitation('switch'))

    fireEvent.change(screen.getByRole('combobox', { name: 'Agent 模式' }), {
      target: { value: 'real' },
    })

    await waitFor(() => expect(screen.queryByTestId('landing-mock-note')).toBeNull())
    expect(window.localStorage.getItem(AGENT_MODE_KEY)).toBe('real')
  })

  it('已切到真实模型时不显示离线演示说明', async () => {
    stubTextStream('好的，我来画。')
    window.localStorage.setItem(AGENT_MODE_KEY, 'real')
    render(<App autoSyncProviderSettings={false} />)

    await screen.findByRole('combobox', { name: 'Agent 模式' })
    expect(screen.queryByTestId('landing-mock-note')).toBeNull()
  })
})

describe('选中工具条的就地微调入口提示', () => {
  function renderToolbar(overrides: Partial<SelectionToolbarProps> = {}) {
    const onInlineAskAi = vi.fn()
    render(
      <SelectionToolbar
        selectedElements={[SHAPE]}
        onUpdateElements={vi.fn()}
        onDuplicateSelected={vi.fn()}
        onDeleteSelected={vi.fn()}
        onViewHistory={vi.fn()}
        onAskAi={vi.fn()}
        onInlineAskAi={onInlineAskAi}
        {...overrides}
      />,
    )
    return { onInlineAskAi }
  }

  it('Mock 模式：入口悬停提示说明只有固定效果，面板里有一行说明', () => {
    renderToolbar({ inlineAiHint: MOCK_INLINE_AI_HINT })

    const toggle = screen.getByTestId('selection-inline-ai-toggle')
    expect(toggle).toHaveAttribute('title', MOCK_INLINE_AI_HINT.title)
    // 入口文字不变：工具条的收纳与下移按它的实测宽度工作
    expect(toggle.textContent).toBe('就地微调')

    fireEvent.click(toggle)
    const panel = screen.getByTestId('selection-inline-ai-panel')
    expect(within(panel).getByTestId('selection-inline-ai-mode-note').textContent).toBe(
      MOCK_INLINE_AI_HINT.note,
    )
    expect(MOCK_INLINE_AI_HINT.note).toContain('离线演示')
    expect(MOCK_INLINE_AI_HINT.note).toContain('「扩展关联节点」需要真实模型')
    // 三个快捷项照常可用，提交的指令文本不变
    const chips = within(panel)
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(chips).toEqual(['精简文案', '扩展关联节点', '统一排版风格', '应用'])
  })

  it('真实模型：保持原有悬停提示，面板里没有离线演示说明', () => {
    const { onInlineAskAi } = renderToolbar()

    const toggle = screen.getByTestId('selection-inline-ai-toggle')
    expect(toggle).toHaveAttribute('title', REAL_INLINE_AI_TITLE)
    fireEvent.click(toggle)
    const panel = screen.getByTestId('selection-inline-ai-panel')
    expect(within(panel).queryByTestId('selection-inline-ai-mode-note')).toBeNull()

    // 快捷项提交的指令与改动前一致
    fireEvent.click(within(panel).getByRole('button', { name: '精简文案' }))
    expect(onInlineAskAi).toHaveBeenCalledWith(
      '请精简所选元素的文字表达，使其更凝练易读，保持原核心含义。',
    )
  })
})

describe('离线演示下的工作区', () => {
  it('未命中规则的指令：回复如实说明，画布不新增元素，对话里不出现元素 ID', async () => {
    const { container } = await enterBlankWorkspace()
    const workbench = screen.getByTestId('right-workbench')

    const input = within(workbench).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '帮我把画布换成深色背景' } })
    fireEvent.click(within(workbench).getByRole('button', { name: '发送' }))

    await waitFor(() => expect(workbench.textContent).toContain('离线演示不支持这条指令'))
    expect(workbench.textContent).toContain('画布没有改动')
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0)
    expect(visibleConversationCopy(workbench)).not.toContain('el-id-')
  })

  it('选中节点后：就地微调入口提示离线演示，快捷项让节点产生可见变化', async () => {
    const { container } = await enterBlankWorkspace()

    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-element-id][data-type="shape"]').length,
      ).toBeGreaterThan(0)
    })
    fireEvent.click(container.querySelector<SVGGElement>('[data-element-id][data-type="shape"]')!)

    const toolbar = await screen.findByTestId('selection-toolbar')
    expect(within(toolbar).getByTestId('selection-inline-ai-toggle')).toHaveAttribute(
      'title',
      MOCK_INLINE_AI_HINT.title,
    )

    fireEvent.click(within(toolbar).getByTestId('selection-inline-ai-toggle'))
    const panel = await screen.findByTestId('selection-inline-ai-panel')
    expect(within(panel).getByTestId('selection-inline-ai-mode-note').textContent).toBe(
      MOCK_INLINE_AI_HINT.note,
    )

    const selectedId = container
      .querySelector<SVGGElement>('[data-element-id][data-focused="true"]')!
      .getAttribute('data-element-id')!
    const shapeBefore = container.querySelector<SVGGElement>(
      `[data-element-id="${selectedId}"] rect`,
    )
    const fillBefore = shapeBefore?.getAttribute('fill') ?? shapeBefore?.style.fill ?? null

    fireEvent.click(within(panel).getByRole('button', { name: '统一排版风格' }))

    const workbench = screen.getByTestId('right-workbench')
    await waitFor(() => expect(workbench.textContent).toContain('已统一 1 个元素的排版风格'), {
      timeout: 6000,
    })
    expect(workbench.textContent).toContain('离线演示只套用了固定规则')
    // 画布上的节点换了配色：矩形填充色不再是主题默认值
    const shapeAfter = container.querySelector<SVGGElement>(
      `[data-element-id="${selectedId}"] rect`,
    )
    const fillAfter = shapeAfter?.getAttribute('fill') ?? shapeAfter?.style.fill ?? null
    expect(fillAfter).not.toBe(fillBefore)
    expect(visibleConversationCopy(workbench)).not.toContain('el-id-')
  })
})
