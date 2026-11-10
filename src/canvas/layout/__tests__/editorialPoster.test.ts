import { describe, expect, it } from 'vitest'
import type { EditorialPosterSpec } from '../types'
import { layoutEditorialPoster } from '../editorialPoster'
import { validateSceneLayout, validateSceneSpec } from '../validate'

const spec: EditorialPosterSpec = {
  template: 'editorial-poster',
  kicker: 'S16 全球总决赛 · 半决赛',
  title: '打破宿命',
  subtitle: 'BLG 3:1 T1 · 队史首次晋级世界赛决赛',
  badge: 'BLG 3 : 1 T1',
  intro: '13 年、13 场 BO5，LPL 对 T1 从未赢过。今晚，这个数字停在了 13。',
  image: {
    url: 'https://cdn.example.com/team-photo.jpg',
    alt: 'BLG 赛后合影',
  },
  highlights: ['终结 13 年魔咒', '一穿三淘汰 LCK 三支队伍', 'Knight 赛前放话，四局兑现'],
  stats: [
    { label: '赛果', value: 'BLG 3:1 T1' },
    { label: '赛事', value: 'S16 半决赛' },
    { label: '收获', value: '晋级决赛' },
    { label: '下个对手', value: 'Gen.G' },
  ],
  footer: '图源：赛事官方返图 · 仅作演示',
}

describe('editorial-poster 布局', () => {
  it('照片全幅铺满, 标题/数据/落款压在图上, 不出现占位卡', () => {
    const layout = layoutEditorialPoster(spec)
    expect(layout.width).toBe(1200)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const image = layout.elements.find((element) => element.type === 'image')
    expect(image).toMatchObject({
      position: { x: 40, y: 40 },
      size: { width: 1120, height: 720 },
      src: spec.image?.url,
    })
    const texts = layout.elements
      .filter((element) => element.type === 'text')
      .map((element) => (element as { text: string }).text)
    expect(texts).toContain('打破宿命')
    const title = layout.elements.find(
      (element) => element.type === 'text' && (element as { text: string }).text === '打破宿命',
    )
    expect(title).toMatchObject({ style: { fontSize: 72, fontWeight: 800 } })
    expect((title as { style?: { fontFamily?: string } } | undefined)?.style?.fontFamily).toContain(
      'PingFang',
    )
    expect(texts.some((text) => text.includes('等待') || text.includes('产品主图'))).toBe(false)
    expect(
      layout.elements.some(
        (element) =>
          element.type === 'shape' && (element as { text: string }).text === 'BLG 3 : 1 T1',
      ),
    ).toBe(true)
  })

  it('artDirection 驱动配色/字体/照片调色', () => {
    const styled: EditorialPosterSpec = {
      ...spec,
      artDirection: {
        accent: '#d4af37',
        background: '#080808',
        text: '#f8fafc',
        muted: '#a1a1aa',
        overlay: 'rgba(0, 0, 0, 0.5)',
        typography: 'serif',
        imageTreatment: 'noir',
      },
    }
    const layout = layoutEditorialPoster(styled)
    const image = layout.elements.find((element) => element.type === 'image')
    expect(image).toMatchObject({ style: { filter: 'grayscale' } })
    const title = layout.elements.find(
      (element) => element.type === 'text' && (element as { text: string }).text === '打破宿命',
    )
    expect((title as { style?: { fontFamily?: string } } | undefined)?.style?.fontFamily).toContain(
      'Songti',
    )
    expect(
      layout.elements.some(
        (element) =>
          element.type === 'shape' &&
          (element as { style?: { fill?: string } }).style?.fill === '#d4af37',
      ),
    ).toBe(true)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
  })

  it('split 左文右图构图: 图片在右栏, 文案左对齐且布局合法', () => {
    const layout = layoutEditorialPoster({
      ...spec,
      artDirection: { composition: 'split', typography: 'sports' },
    })
    expect(validateSceneSpec({ ...spec, artDirection: { composition: 'split' } }).ok).toBe(true)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const image = layout.elements.find((element) => element.type === 'image') as
      { position: { x: number }; size: { width: number } } | undefined
    expect(image?.position.x).toBe(600)
    expect(image?.size.width).toBe(560)
    const title = layout.elements.find(
      (element) => element.type === 'text' && (element as { text: string }).text === '打破宿命',
    ) as { style?: { textAlign?: string; fontSize?: number } } | undefined
    expect(title?.style?.textAlign).toBe('left')
    expect(title?.style?.fontSize).toBe(64)
  })

  it('bottom 底部标题构图: 标题下移, 数据在右上且布局合法', () => {
    const layout = layoutEditorialPoster({
      ...spec,
      artDirection: { composition: 'bottom', typography: 'cinematic' },
    })
    expect(validateSceneSpec({ ...spec, artDirection: { composition: 'bottom' } }).ok).toBe(true)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const title = layout.elements.find(
      (element) => element.type === 'text' && (element as { text: string }).text === '打破宿命',
    ) as { position: { y: number }; style?: { textAlign?: string } } | undefined
    expect(title?.position.y).toBe(470)
    expect(title?.style?.textAlign).toBe('left')
    const stat = layout.elements.find(
      (element) => element.type === 'text' && (element as { text: string }).text === 'BLG 3:1 T1',
    ) as { position: { x: number; y: number } } | undefined
    expect(stat?.position.x).toBe(820)
  })

  it('center/right 构图与标题质感可切换且布局合法', () => {
    for (const composition of ['center', 'right'] as const) {
      const layout = layoutEditorialPoster({
        ...spec,
        artDirection: { composition, titleFill: 'silver', typography: 'sports' },
      })
      expect(validateSceneLayout(layout)).toEqual({ ok: true })
      const title = layout.elements.find(
        (element) => element.type === 'text' && (element as { text: string }).text === '打破宿命',
      ) as { style?: { textAlign?: string; textFill?: string; fontSize?: number } } | undefined
      expect(title?.style?.textAlign).toBe(composition)
      expect(title?.style?.textFill).toBe('silver')
      if (composition === 'center') expect(title?.style?.fontSize).toBe(88)
    }
  })

  it('没有照片时使用深色氛围底, 不画等待占位', () => {
    const noImage = { ...spec }
    delete (noImage as { image?: unknown }).image
    const layout = layoutEditorialPoster(noImage)
    expect(layout.elements.some((element) => element.type === 'image')).toBe(false)
    expect(
      layout.elements.some(
        (element) => element.type === 'text' && (element as { text: string }).text.includes('等待'),
      ),
    ).toBe(false)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
  })

  it('schema 校验 editorial-poster 和图片 URL', () => {
    expect(validateSceneSpec(spec).ok).toBe(true)
    for (const typography of [
      'display',
      'serif',
      'condensed',
      'sports',
      'cinematic',
      'tech',
    ] as const) {
      expect(validateSceneSpec({ ...spec, artDirection: { typography } }).ok).toBe(true)
    }
    expect(validateSceneSpec({ ...spec, title: '' }).ok).toBe(false)
    expect(validateSceneSpec({ ...spec, image: { url: 'javascript:alert(1)' } }).ok).toBe(false)
  })
})
