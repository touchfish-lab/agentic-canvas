import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useComposerDraft } from '../useComposerDraft'
import { findCanvasSkill } from '../../skills/catalog'

function codeFile(text: string) {
  return Object.assign(new File([text], 'reference.ts'), { text: async () => text })
}

it('旧轮次开始时不清除等待期间新输入的文字、图片、技能、引用和同名文件', async () => {
  const { result } = renderHook(useComposerDraft)
  const first = { mediaType: 'image/png' as const, data: 'AAAA', name: 'first.png' }
  const second = { ...first, data: 'BBBB', name: 'second.png' }
  await act(async () => {
    result.current.setInput('第一条')
    result.current.setImages([first])
    result.current.setMentionedElementIds(['node-1'])
    result.current.setActiveSkill(findCanvasSkill('audit-and-fix')!)
    await result.current.textAttachment.read(codeFile('old-file'))
  })
  const sent = result.current.prepareSubmission('第一条')
  expect(sent?.text).toContain('old-file')
  expect(result.current.images).toEqual([first])
  expect(result.current.textAttachment.file?.text).toBe('old-file')
  await act(async () => {
    result.current.setInput('正在写的第二条')
    result.current.setImages([second])
    result.current.setMentionedElementIds(['node-2'])
    result.current.setActiveSkill(findCanvasSkill('tidy-layout')!)
    await result.current.textAttachment.read(codeFile('new-file'))
  })
  act(() => sent?.consume())
  expect(result.current.input).toBe('正在写的第二条')
  expect(result.current.images).toEqual([second])
  expect(result.current.mentionedElementIds).toEqual(['node-2'])
  expect(result.current.activeSkill?.id).toBe('tidy-layout')
  expect(result.current.textAttachment.file?.text).toBe('new-file')
  const next = result.current.prepareSubmission('正在写的第二条')
  expect(next?.text).not.toContain('old-file')
  act(() => next?.consume())
  expect(result.current.input).toBe('')
  expect(result.current.images).toHaveLength(0)
  expect(result.current.mentionedElementIds).toHaveLength(0)
  expect(result.current.activeSkill).toBeNull()
  expect(result.current.textAttachment.file).toBeNull()
})

it.each([
  ['字符数恰好到上限', 'a'.repeat(64_000)],
  ['多字节文件恰好 128 KiB', '📎'.repeat(32_768)],
])('允许完整读入%s的文本', async (_, text) => {
  const { result } = renderHook(useComposerDraft)
  await act(async () => {
    await result.current.textAttachment.read(codeFile(text))
  })
  expect(result.current.textAttachment.error).toBe('')
  expect(result.current.textAttachment.file?.text === text).toBe(true)
})

it.each([
  ['超出字符上限', 'x'.repeat(64_001), '64000'],
  ['超出字节上限', '📎'.repeat(32_768) + 'x', '128'],
  ['空白', '  \n\t', '纯文本'],
  ['含 NUL', 'ab\0cd', '纯文本'],
])('%s的文件不截断也不误用旧附件', async (_, text, error) => {
  const { result } = renderHook(useComposerDraft)
  await act(async () => {
    await result.current.textAttachment.read(codeFile('先前附件'))
    await result.current.textAttachment.read(codeFile(text))
  })
  expect(result.current.textAttachment.error).toContain(error)
  expect(result.current.textAttachment.file).toBeNull()
  expect(result.current.prepareSubmission('提问')?.text).toBe('提问')
})
