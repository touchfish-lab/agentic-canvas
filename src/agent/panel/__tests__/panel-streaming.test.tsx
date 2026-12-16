import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentPanel } from '../AgentPanel'
import { createFrameBuffer, useAgentHarness } from '../useAgentHarness'
import { MarkdownText } from '../MarkdownText'
import { detectInlineTrigger, stripInlineTrigger } from '../contextTrigger'
import { createMockRuntimeProvider } from '../../runtime'
import type { AgentPanelDeps, ChatEntry } from '../types'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('每帧合并连续文本与思考，保留累计工具快照，在结束事件前立即提交', () => {
  const raf = vi.fn(() => 1)
  vi.stubGlobal('requestAnimationFrame', raf)
  const apply = vi.fn()
  const buffer = createFrameBuffer(apply)
  const turnId = 't'
  for (const text of ['a', 'b']) buffer.push({ kind: 'thinking-delta', turnId, text })
  const args = {
    kind: 'tool-call-args-delta',
    turnId,
    toolName: 'create_elements',
    callId: 'c',
    episode: 'e',
    delta: '',
  } as const
  buffer.push({ ...args, partialJson: '{' })
  buffer.push({ ...args, partialJson: '{}' })
  expect(apply).not.toHaveBeenCalled()
  expect(raf).toHaveBeenCalledTimes(1)
  const callback = vi.mocked(requestAnimationFrame).mock.calls[0]![0]
  callback(0)
  expect(apply.mock.calls).toEqual([
    [{ kind: 'thinking-delta', turnId, text: 'ab' }],
    [{ ...args, partialJson: '{}' }],
  ])
  for (const text of ['甲', '乙']) buffer.push({ kind: 'text-delta', turnId, text })
  buffer.push({ kind: 'text-done', turnId })
  expect(apply.mock.calls.slice(2)).toEqual([
    [{ kind: 'text-delta', turnId, text: '甲乙' }],
    [{ kind: 'text-done', turnId }],
  ])
  buffer.push({ kind: 'text-delta', turnId, text: '丢弃' })
  buffer.cancel()
  buffer.flush()
  expect(apply).toHaveBeenCalledTimes(4)
})

const parse = vi.hoisted(() => vi.fn(({ children }: { children: string }) => <p>{children}</p>))
vi.mock('react-markdown', () => ({ default: parse }))

it('历史 Markdown 文本不变时跳过解析', () => {
  const view = render(<MarkdownText content="历史" />)
  const calls = parse.mock.calls.length
  expect(calls).toBeGreaterThan(0)
  view.rerender(<MarkdownText content="历史" />)
  expect(parse).toHaveBeenCalledTimes(calls)
  view.rerender(<MarkdownText content="新内容" />)
  expect(screen.getByText('新内容')).toBeInTheDocument()
})

it.each([
  ['请', '@元素'],
  ['请 ', '/flow'],
] as const)('句中插入 %s%s 保留光标后的原文', (prefix, token) => {
  const input = prefix + token + '继续'
  const trigger = detectInlineTrigger(input, true, prefix.length + token.length)
  expect(trigger?.startIndex).toBe(prefix.length)
  expect(stripInlineTrigger(input, trigger)).toBe(prefix + '继续')
})

const deps: AgentPanelDeps = {
  runtime: createMockRuntimeProvider().createRuntime({
    config: {},
    registry: { list: () => [], execute: vi.fn(), dryRun: vi.fn() },
  }),
  executeTool: vi.fn(),
  onHighlight: vi.fn(),
}
const user = { kind: 'user', turnId: 't', text: '开始', id: 'user' } as const
const retry = vi.fn(async () => {})
function Panel({
  entries,
  variant = 'feed',
}: {
  entries: ChatEntry[]
  variant?: 'feed' | 'sidebar' | 'dock'
}) {
  const harness = useAgentHarness(deps, 'test-271')
  return (
    <AgentPanel
      variant={variant}
      deps={deps}
      controller={{ ...harness, entries, retry, canRetry: true }}
      canvasElements={[
        { id: 'a', label: '甲', type: 'text' },
        { id: 'b', label: '乙', type: 'text' },
      ]}
    />
  )
}

it.each(['feed', 'sidebar', 'dock'] as const)(
  '%s 上翻后纠偏保持位置，回底动画首帧不取消，重试恢复跟随',
  (variant) => {
    const entries: ChatEntry[] = [
      user,
      { kind: 'error', id: 'error', turnId: 't', message: '失败', retryable: true },
    ]
    const view = render(<Panel entries={entries} variant={variant} />)
    const list = view.container.querySelector<HTMLElement>(
      '.feed-thread,.sidebar-thread,.agent-thread-scroll',
    )!
    const scrollTo = vi.fn()
    Object.defineProperties(list, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 300 },
      scrollTo: { value: scrollTo },
    })
    function scroll(top: number) {
      list.scrollTop = top
      fireEvent.scroll(list)
    }
    scroll(700)
    scroll(250)
    view.rerender(
      <Panel entries={[...entries, { ...user, id: 'steer', text: '纠偏' }]} variant={variant} />,
    )
    expect(list.scrollTop).toBe(250)
    fireEvent.click(screen.getByTestId('scroll-to-bottom-btn'))
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' })
    scroll(260)
    expect(screen.queryByTestId('scroll-to-bottom-btn')).toBeNull()
    scroll(700)
    scroll(200)
    fireEvent.click(screen.getByTestId('error-retry'))
    expect(screen.queryByTestId('scroll-to-bottom-btn')).toBeNull()
    expect(list.scrollTop).toBe(1000)
  },
)

it('软换行增高，清空复位，首项预览与方向键滚动同步', () => {
  const spy = vi.spyOn(Element.prototype, 'scrollIntoView')
  render(<Panel entries={[user]} />)
  const input = screen.getByLabelText('指令输入')
  Object.defineProperty(input, 'scrollHeight', { value: 90, configurable: true })
  Object.defineProperty(input, 'clientHeight', { value: 28, configurable: true })
  fireEvent.change(input, { target: { value: '长文本' } })
  expect(input.style.height).toBe('90px')
  fireEvent.change(input, { target: { value: '' } })
  expect(input.style.height).toBe('auto')
  // 空输入时即便 placeholder 折行导致 scrollHeight > clientHeight，也不出现微型滚动条
  expect(input.style.overflowY).toBe('hidden')
  fireEvent.change(input, { target: { value: '@' } })
  expect(deps.onHighlight).toHaveBeenCalledWith(['a'])
  spy.mockClear()
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  expect(spy).toHaveBeenCalledWith({ block: 'nearest' })
  expect(deps.onHighlight).toHaveBeenCalledWith(['b'])
  fireEvent.keyDown(input, { key: 'Escape' })
  const plus = screen.getByTestId('composer-add-context-btn')
  fireEvent.click(plus)
  fireEvent.keyDown(plus, { key: 'ArrowDown' })
  expect(document.activeElement).toHaveAttribute('role', 'menuitem')
})
