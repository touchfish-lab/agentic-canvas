import { afterEach, expect, it, vi } from 'vitest'

// 让布局引擎按需报告问题，验证预览与 execute/dryRun 同口径地不展示会被拒绝的几何。
const layoutControl = vi.hoisted(() => ({
  issue: null as { path: string; message: string } | null,
}))
vi.mock('../builtin/create-elements-layout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../builtin/create-elements-layout')>()
  return {
    ...actual,
    applyCreateElementsLayout: (...args: Parameters<typeof actual.applyCreateElementsLayout>) =>
      layoutControl.issue ?? actual.applyCreateElementsLayout(...args),
  }
})

import { previewLayeredElements } from '../builtin/create-elements'

afterEach(() => {
  layoutControl.issue = null
})

const items = [
  { kind: 'shape', tempId: 'tmp-a', text: '提交订单', flowRole: 'start' },
  { kind: 'connector', tempId: 'tmp-e', fromTempId: 'tmp-a', toTempId: 'tmp-b' },
  { kind: 'shape', tempId: 'tmp-b', text: '签收完成', flowRole: 'end' },
]

it('布局成功时返回带坐标的草稿', () => {
  const drafts = previewLayeredElements(items, 'layered-lr') as { position?: unknown }[]
  expect(drafts).not.toBe(items)
  expect(drafts.filter((draft) => draft.position !== undefined).length).toBeGreaterThan(0)
})

it('布局报告问题时回退原始条目，不展示提交会拒绝的几何', () => {
  layoutControl.issue = { path: '/elements', message: '布局失败' }
  expect(previewLayeredElements(items, 'layered-tb')).toBe(items)
})

it('非分层布局与未闭合连线不做预排版', () => {
  expect(previewLayeredElements(items, 'grid')).toBe(items)
  expect(previewLayeredElements(items, undefined)).toBe(items)
  const dangling = [
    items[0],
    { kind: 'connector', tempId: 'tmp-x', fromTempId: 'tmp-a', toTempId: 'tmp-later' },
  ]
  const drafts = previewLayeredElements(dangling, 'layered-lr') as { tempId: string }[]
  expect(drafts.map((draft) => draft.tempId)).toEqual(['tmp-a'])
})
