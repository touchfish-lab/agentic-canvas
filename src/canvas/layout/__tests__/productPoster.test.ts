import { describe, expect, it } from 'vitest'
import type { ProductPosterSpec } from '../types'
import { layoutProductPoster } from '../productPoster'
import { validateSceneLayout, validateSceneSpec } from '../validate'

const spec: ProductPosterSpec = {
  template: 'product-poster',
  title: '雷霆小钢炮 Pro',
  subtitle: '4U 进攻型羽毛球拍',
  intro: '头重杆硬，适合后场重杀和平抽快攻。',
  root: '羽毛球拍',
  price: '¥ 599 起',
  image: { url: 'https://example.com/product.webp', alt: '产品图' },
  branches: [
    { label: '头重拍框', detail: '甜区集中' },
    { label: '偏硬拍杆', detail: '力量传导直接' },
    { label: '4U 重量', detail: '挥速快' },
  ],
  specs: [
    { label: '重量', value: '4U（约 82-86g）' },
    { label: '平衡点', value: '头重（约 295-300mm）' },
    { label: '推荐磅数', value: '26-30 lbs' },
  ],
  suitableFor: '进阶进攻型球友',
  conclusion: '后场重杀 / 平抽快攻',
}

describe('product-poster 布局', () => {
  it('生成真实图片、价格、卖点和参数卡', () => {
    const layout = layoutProductPoster(spec)
    const image = layout.elements.find((element) => element.type === 'image')
    expect(image).toBeDefined()
    if (image?.type !== 'image') return
    expect(image.src).toBe('https://example.com/product.webp')
    expect(image.style.fit).toBe('cover')
    expect(
      layout.elements.some((element) => (element as { text?: string }).text === '¥ 599 起'),
    ).toBe(true)
    expect(
      layout.elements.some((element) => (element as { text?: string }).text === '参数速览'),
    ).toBe(true)
    expect(layout.elements.some((element) => element.type === 'connector')).toBe(false)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
  })

  it('长标题/长卖点/长参数也不会产生文本排版框重叠', () => {
    const dense: ProductPosterSpec = {
      ...spec,
      title: '天斧 88S PRO（Astrox 88S Pro）进攻型双打羽毛球拍',
      subtitle: 'YONEX 第三代双打概念拍 · 型号 3AX88S-P · 银/黑 · 4U 版本',
      branches: [
        {
          label: 'AERO+BOX 框型',
          detail: '方形拍头结合空气动力学框型，挥速快同时保留扎实击球手感',
        },
        { label: '2G-Namd FLEX FORCE 中杆', detail: '搭配超细中杆与 Energy Boost CAP PLUS 拍锥' },
        { label: '旋转发电机系统', detail: '优化拍头配重分布，连续进攻衔接更顺' },
        { label: '前场快攻定位', detail: '加长 5mm 的短中杆偏向前场快攻' },
      ],
      specs: [
        { label: '重量 / 手柄', value: '4U（约83g）G5/G6' },
        { label: '推荐磅数', value: '4U: 20–28 磅' },
        { label: '拍框材质', value: '高弹性碳素 + CFR + 钨' },
        { label: '中杆材质', value: '高弹性碳素 + 2G-Namd Flex Force + 超细PE纤维' },
      ],
    }
    const layout = layoutProductPoster(dense)
    const result = validateSceneLayout(layout)
    expect(result).toEqual({ ok: true })
  })

  it('没有图片时使用占位图形, 并拒绝非法图片 URL', () => {
    const withoutImage: ProductPosterSpec = { ...spec }
    delete (withoutImage as { image?: unknown }).image
    const layout = layoutProductPoster(withoutImage)
    expect(layout.elements.some((element) => element.type === 'image')).toBe(false)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })

    const parsed = validateSceneSpec({ ...spec, image: { url: 'javascript:alert(1)' } })
    expect(parsed.ok).toBe(false)
  })

  it('poster 分支/参数数量限制生效', () => {
    expect(
      validateSceneSpec({
        ...spec,
        branches: Array.from({ length: 5 }, (_, i) => ({ label: `卖点${i}` })),
      }).ok,
    ).toBe(false)
    expect(
      validateSceneSpec({
        ...spec,
        specs: Array.from({ length: 5 }, (_, i) => ({ label: `参数${i}`, value: `值${i}` })),
      }).ok,
    ).toBe(false)
  })
})
