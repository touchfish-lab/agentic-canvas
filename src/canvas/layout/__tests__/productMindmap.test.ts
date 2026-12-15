import { describe, expect, it } from 'vitest'
import type { ProductMindmapSpec } from '../types'
import { layoutProductMindmap } from '../productMindmap'
import { validateSceneLayout, validateSceneSpec } from '../validate'

const spec: ProductMindmapSpec = {
  template: 'product-mindmap',
  title: '小钢炮 Pro 羽毛球拍',
  subtitle: '进攻型 · 头重杆硬 · 偏高磅',
  intro: '小钢炮 Pro 是一支偏进攻的 4U 球拍，适合后场重杀和平抽快攻。',
  root: '羽毛球拍',
  branches: [
    { label: '拍框', detail: '头重，甜区集中' },
    { label: '拍杆', detail: '偏硬，力量传导直接' },
    { label: '手柄', detail: 'G5 握把' },
    { label: '重量', detail: '4U，挥速快' },
  ],
  specs: [
    { label: '重量', value: '4U（约 82-86g）' },
    { label: '平衡点', value: '头重（约 295-300mm）' },
    { label: '杆硬度', value: '偏硬' },
    { label: '推荐磅数', value: '26-30 lbs' },
  ],
  suitableFor: '进阶进攻型球友',
  conclusion: '后场重杀 / 平抽快攻',
}

describe('product-mindmap 布局', () => {
  it('生成标题、根节点、分支、参数卡和连线', () => {
    const layout = layoutProductMindmap(spec)
    expect(layout.width).toBe(1200)
    expect(layout.height).toBe(800)
    expect(
      layout.elements.some((element) => (element as { text?: string }).text === spec.title),
    ).toBe(true)
    expect(
      layout.elements.some((element) => (element as { text?: string }).text === spec.root),
    ).toBe(true)
    expect(layout.elements.filter((element) => element.type === 'connector')).toHaveLength(4)
    expect(
      layout.elements.some((element) => (element as { text?: string }).text === '参数速览'),
    ).toBe(true)
    expect(
      layout.elements.some((element) => (element as { text?: string }).text === '26-30 lbs'),
    ).toBe(true)
    expect(layout.elements.every((element) => element.id.startsWith('scene-'))).toBe(true)
  })

  it('布局结果通过边界、ID、引用与重叠校验', () => {
    const layout = layoutProductMindmap(spec)
    const result = validateSceneLayout(layout)
    expect(result).toEqual({ ok: true })
    expect(new Set(layout.elements.map((element) => element.id)).size).toBe(layout.elements.length)
  })

  it('8 个分支 + 8 个参数仍保持在画布安全区内', () => {
    const many: ProductMindmapSpec = {
      ...spec,
      branches: Array.from({ length: 8 }, (_, index) => ({
        label: `分支${index + 1}`,
        detail: `说明${index + 1}`,
      })),
      specs: Array.from({ length: 8 }, (_, index) => ({
        label: `参数${index + 1}`,
        value: `值${index + 1}`,
      })),
    }
    const result = validateSceneLayout(layoutProductMindmap(many))
    expect(result).toEqual({ ok: true })
  })

  it('SceneSpec 拒绝空标题、过少分支、重复分支和未知模板', () => {
    expect(validateSceneSpec({ ...spec, title: ' ' }).ok).toBe(false)
    expect(validateSceneSpec({ ...spec, branches: [spec.branches[0]!] }).ok).toBe(false)
    expect(
      validateSceneSpec({
        ...spec,
        branches: [spec.branches[0]!, spec.branches[0]!],
      }).ok,
    ).toBe(false)
    expect(validateSceneSpec({ ...spec, template: 'poster' }).ok).toBe(false)
    expect(validateSceneSpec({ ...spec, specs: [] }).ok).toBe(false)
  })

  it('布局校验拒绝重复 ID、越界、悬挂/自连 connector、部分重叠', () => {
    const base = layoutProductMindmap(spec)
    const duplicate = {
      ...base,
      elements: [...base.elements, { ...base.elements[0]! }],
    }
    expect(validateSceneLayout(duplicate).ok).toBe(false)

    const outside = {
      ...base,
      elements: [
        ...base.elements,
        {
          id: 'outside',
          type: 'text' as const,
          position: { x: -10, y: 0 },
          size: { width: 20, height: 20 },
          text: '越界',
          style: {},
        },
      ],
    }
    expect(validateSceneLayout(outside).ok).toBe(false)

    const connector = base.elements.find((element) => element.type === 'connector')
    expect(connector).toBeDefined()
    if (connector?.type === 'connector') {
      const dangling = {
        ...base,
        elements: base.elements.map((element) =>
          element.id === connector.id ? { ...element, toId: 'missing' } : element,
        ),
      }
      expect(validateSceneLayout(dangling).ok).toBe(false)
      const self = {
        ...base,
        elements: base.elements.map((element) =>
          element.id === connector.id ? { ...element, toId: connector.fromId } : element,
        ),
      }
      expect(validateSceneLayout(self).ok).toBe(false)
    }

    const shapes = base.elements.filter((element) => element.type === 'shape')
    const first = shapes[0]
    const second = shapes[1]
    if (first !== undefined && second !== undefined) {
      const overlapped = {
        ...base,
        elements: base.elements.map((element) =>
          element.id === second.id
            ? { ...element, position: { x: first.position.x, y: first.position.y } }
            : element,
        ),
      }
      expect(validateSceneLayout(overlapped).ok).toBe(false)
    }
  })

  it('参数卡内容引用不合法的 schema 会被拒绝', () => {
    expect(validateSceneSpec({ ...spec, specs: [{ label: '', value: 'x' }] }).ok).toBe(false)
    expect(validateSceneSpec({ ...spec, branches: [{ label: 'x' }] }).ok).toBe(false)
  })

  it('拒绝整屏“待确认”占位参数', () => {
    expect(
      validateSceneSpec({
        ...spec,
        specs: [
          { label: '价格', value: '待确认' },
          { label: '重量', value: '待确认' },
        ],
      }).ok,
    ).toBe(false)
  })

  it('无底板标题与副标题不硬编码深墨色以适配深色主题，结论胶囊留足多行高度 (#281)', () => {
    const layout = layoutProductMindmap(spec)
    const titleEl = layout.elements.find((el) => (el as { text?: string }).text === spec.title)
    const subtitleEl = layout.elements.find(
      (el) => (el as { text?: string }).text === spec.subtitle,
    )
    const conclusionEl = layout.elements.find(
      (el) => (el as { text?: string }).text === spec.conclusion,
    )
    expect(titleEl?.style.color).toBeUndefined()
    expect(subtitleEl?.style.color).toBeUndefined()
    expect(conclusionEl?.size.height).toBeGreaterThanOrEqual(60)
  })
})
