import { act, render, renderHook, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ComposerDraftContext, useComposerDraft } from '../../../agent/panel/useComposerDraft'
import { useHealthFixButtons } from '../useHealthFixButtons'

// 模拟可选诊断面板。详情按需挂载，关闭和本地修复不发送指令。
function Panel({ expanded }: { expanded: boolean }) {
  const fixButtons = useHealthFixButtons()
  return (
    <div ref={fixButtons}>
      <button className="health-capsule-fix-btn">整图修复</button>
      {expanded && (
        <>
          <button data-testid="health-issue-ai" title="单项建议">
            单项修复
          </button>
          <button data-testid="health-issue-ai" disabled>
            受限修复
          </button>
          <button>本地错开</button>
        </>
      )}
      <button>关闭</button>
    </div>
  )
}

it('读取、展开、换文件与移除时只改变当前面板的 AI 按钮，不覆盖已有禁用状态和提示', async () => {
  const { result } = renderHook(useComposerDraft)
  const view = (expanded: boolean) => (
    <ComposerDraftContext.Provider value={result.current}>
      <Panel expanded={expanded} />
    </ComposerDraftContext.Provider>
  )
  const { rerender, unmount } = render(view(false))
  let finish!: (text: string) => void
  const content = new Promise<string>((resolve) => {
    finish = resolve
  })
  const file = Object.assign(new File(['demo'], 'review.ts'), { text: () => content })
  act(() => {
    void result.current.textAttachment.read(file)
  })
  rerender(view(false))
  const all = screen.getByText('整图修复')
  expect(all).toBeDisabled()
  rerender(view(true))
  const one = screen.getByText('单项修复')
  expect(one).toBeDisabled()
  expect(screen.getByText('关闭')).toBeEnabled()
  expect(screen.getByText('本地错开')).toBeEnabled()
  await act(async () => finish('review-content'))
  rerender(view(true))
  for (const button of [all, one]) {
    expect(button).toBeEnabled()
    expect(button).toHaveAttribute('title', '本次修复将附带 review.ts')
  }
  await act(async () =>
    result.current.textAttachment.read(
      Object.assign(new File(['demo'], 'next.py'), { text: async () => 'next-content' }),
    ),
  )
  rerender(view(true))
  expect(one).toHaveAttribute('title', '本次修复将附带 next.py')
  act(() => result.current.textAttachment.clear())
  rerender(view(true))
  expect(all).not.toHaveAttribute('title')
  expect(one).toHaveAttribute('title', '单项建议')
  expect(screen.getByText('受限修复')).toBeDisabled()
  unmount()
})
