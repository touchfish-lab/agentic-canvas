import { it, expect } from 'vitest'
import { normalizeLabel, wrapText, fitCard } from '../layout/measure'
import { domainLayout, domainLinks, readableInk } from '../layout/domain'
import { lodDisplayText, resolveLod } from '../renderer/lod'
import type { MutableLayoutDraft } from '../../tools/builtin/create-elements-layout'
it('还原转义换行，保留路径和代码，25% 仍可阅读多行', () => {
  expect(normalizeLabel('a\\nb')).toBe('a\nb')
  expect(normalizeLabel('C:\\new')).toBe('C:\\new')
  expect(lodDisplayText('一\\n二\\n三', resolveLod(0.25))).toBe('一\n二\n三')
  expect(resolveLod(0.21)).toBe('far')
  expect(wrapText('降低首次付费门槛', 98, 14).at(-1)).toBe('门槛')
  expect(wrapText('词 [seq_len, d_k]', 104, 14)).toContain('[seq_len, d_k]')
  const { width, height } = fitCard({ width: 120, height: 60 }, '系统校验订单与金额', true)
  expect(width / height).toBeGreaterThanOrEqual(1.35)
  expect(width / height).toBeLessThanOrEqual(2.1)
})
function draft(i: number, kind: 'shape' | 'text' = 'shape'): MutableLayoutDraft {
  return {
    kind,
    tempId: 'n' + i,
    position: { x: 0, y: 0 },
    size: { width: 160, height: 72 },
    hasExplicitPosition: false,
    hasExplicitSize: false,
    style: {},
  }
}
it('完整赛程逐轮收敛，决赛位于树的中线', () => {
  const d = Array.from({ length: 15 }, (_, i) => draft(i))
  expect(domainLinks('bracket', d)).toBeNull()
  domainLayout('bracket', d)
  expect(d).toHaveLength(29)
  expect(d[14]!.position.y).toBe((d[0]!.position.y + d[7]!.position.y) / 2)
  expect(d[28]!.toTempId).toBe('n14')
  expect(domainLinks('bracket', d.slice(0, 6))).toBeTruthy()
})
it('泳道列头对齐，低对比颜色校正', () => {
  const d = Array.from({ length: 23 }, (_, i) => draft(i, i < 5 ? 'text' : 'shape'))
  domainLayout('swimlane', d)
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 3; j++) expect(d[6 + i + j * 6]!.position.x).toBe(d[i]!.position.x)
  expect(readableInk('#111', '#222')).toBe('#ffffff')
  expect(readableInk('#eee', '#fff')).toBe('#000000')
})

it('按实际合成色校正文字，保留达标样式和不可推断的背景', () => {
  expect(readableInk('#ffffffff', 'rgba(0, 0, 0, 0.2)')).toBe('#000000')
  expect(readableInk('rgba(0,0,0,1)', '#fff3')).toBe('#ffffff')
  expect(readableInk('#000f', 'rgb(100% 100% 100% / 20%)')).toBe('#ffffff')
  expect(readableInk('#fff', '#00000033')).toBe('#000000')
  expect(readableInk('#fff', 'rgba(0,0,0,.8)')).toBe('rgba(0,0,0,.8)')
  expect(readableInk('#fff8', '#eee')).toBe('#eee')
  expect(readableInk('var(--surface)', '#eee')).toBe('#eee')
  expect(readableInk('#fff', '#0000')).toBe('#0000')
})

it('估算窄卡片时保留短公式和标识符，长串按可用宽度折行', () => {
  const size = { width: 108, height: 54 }
  const matrix = '维度 [seq_len, d_k]'
  const formula = 'softmax(QKᵀ/√d_k)·V'
  expect(fitCard({ width: 160, height: 48 }, '终审', false, 40).height).toBeGreaterThanOrEqual(74)
  expect(fitCard({ width: 160, height: 20 }, '', false).height).toBe(20)
  expect(wrapText(formula, 118, 14)).toEqual([formula])
  for (const diamond of [false, true]) {
    for (const text of [formula, matrix, 'getRequestCoordinator']) {
      const card = fitCard(size, text, diamond, 14)
      expect(card.width).toBeGreaterThan(size.width)
      expect(fitCard(card, text, diamond, 14)).toEqual(card)
      if (diamond) expect(card.width / card.height).toBeLessThanOrEqual(2.1)
    }
    const long = fitCard(size, 'abcdefghijklmnop'.repeat(12), diamond, 14)
    expect(long.width).toBeLessThan(640)
    expect(long.height).toBeGreaterThan(90)
  }
})
