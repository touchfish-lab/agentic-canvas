import { describe, expect, it } from 'vitest'
import { inferEditorialArtDirection, mergeInferredArtDirection } from '../inferStyle'

describe('editorial style inference', () => {
  it('赛事文案 → sports + bottom', () => {
    const art = inferEditorialArtDirection({
      title: '狮城开战',
      kicker: 'PGL MAJOR SINGAPORE 2026 · CS2',
      subtitle: '32 支战队 · 决赛 BO5',
    })
    expect(art.typography).toBe('sports')
    expect(art.composition).toBe('bottom')
    expect(art.titleFill).toBe('solid')
  })

  it('电影/宿命文案 → cinematic + gold', () => {
    const art = inferEditorialArtDirection({ title: '打破宿命', kicker: 'S16 半决赛' })
    expect(art.typography).toBe('cinematic')
    expect(art.composition).toBe('center')
    expect(art.titleFill).toBe('gold')
  })

  it('科技文案 → tech + split', () => {
    const art = inferEditorialArtDirection({ title: '新芯片发布', subtitle: '性能与参数' })
    expect(art.typography).toBe('tech')
    expect(art.composition).toBe('split')
  })

  it('显式 artDirection 覆盖推断字段', () => {
    const art = mergeInferredArtDirection({
      title: 'PGL Major 决赛',
      artDirection: { typography: 'serif', accent: '#ff0000' },
    })
    expect(art.composition).toBe('bottom')
    expect(art.typography).toBe('serif')
    expect(art.accent).toBe('#ff0000')
  })
})
