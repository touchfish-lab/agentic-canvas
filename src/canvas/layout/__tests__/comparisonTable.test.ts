import { describe, expect, it } from 'vitest'
import type { ComparisonTableSpec } from '../types'
import { layoutComparisonTable } from '../comparisonTable'
import { validateSceneLayout, validateSceneSpec } from '../validate'

const spec: ComparisonTableSpec = {
  template: 'comparison-table',
  title: '入门 → 旗舰 · 羽毛球拍横向对比',
  subtitle: '参考价 / 中杆硬度 / 挥速 / 上手难度 / 适用人群',
  columns: [
    '球拍名称',
    '级别 / 参考价',
    '核心属性',
    '中杆硬度',
    '挥速表现',
    '上手难度',
    '适用人群',
  ],
  rows: [
    [
      '小钢炮（普通版）',
      '中端入门\n约 ¥290',
      '后场借力偏进攻',
      '偏软',
      '适中',
      '★',
      '纯新手、力量小的女生',
    ],
    [
      '雷霆小钢炮 PRO',
      '中端进阶\n约 ¥360',
      '均衡偏进攻糖水',
      '适中',
      '较快',
      '★★',
      '预算有限的初学者',
    ],
    ['风刃 500', '中端速度\n约 ¥380', '速度型后场进攻', '偏硬', '快', '★★★', '双打后场快攻'],
    ['白金小隼', '中端全能\n约 ¥390', '速度连贯点杀', '偏硬', '快', '★★★★', '进阶球友、双打中前场'],
    ['战戟 5000', '中端控制\n约 ¥520', '攻守兼备控球', '适中', '适中', '★★', '拉吊四方球'],
    ['龙牙 MUSE', '中端轻量\n约 ¥590', '轻量化暴力进攻', '适中', '快', '★★', '业余进攻球友'],
    [
      '天斧 88S PRO',
      '高端旗舰\n约 ¥1100+',
      '双打前场极速',
      '特硬',
      '极快',
      '★★★★',
      '高端双打前场控球',
    ],
    ['天斧 88D PRO', '高端旗舰\n约 ¥1100+', '双打后场重炮', '特硬', '适中', '★★★★', '双打后场重杀'],
    ['战戟 8000', '高端旗舰\n约 ¥1100+', '顶级全面控制', '偏硬', '较快', '★★★★', '高水平进阶'],
    [
      '天斧 99 PRO',
      '高端旗舰\n约 ¥1200+',
      '纯暴力重锤单打',
      '特硬',
      '较慢',
      '★★★★★',
      '单打极致重杀',
    ],
    [
      '天斧 100ZZ',
      '高端旗舰\n约 ¥1300+',
      '精准全面进攻',
      '超特硬',
      '极快',
      '★★★★★',
      '业余高手/专业选手',
    ],
  ],
  note: '数据来自联网搜索，价格随渠道波动，购买前请核对。',
}

describe('comparison-table 布局', () => {
  it('表头、11 行数据、备注铺满画布', () => {
    const layout = layoutComparisonTable(spec)
    expect(layout.width).toBe(1200)
    expect(layout.elements.filter((element) => element.type === 'shape')).toHaveLength(
      1 + spec.columns.length + spec.rows.length,
    )
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const texts = layout.elements
      .filter((element) => element.type === 'text')
      .map((element) => (element as { text: string }).text)
    expect(texts).toContain(spec.title)
    expect(texts).toContain('天斧 100ZZ')
    expect(texts).toContain(spec.note)
  })

  it('SceneSpec 校验列数、行宽与重复模板', () => {
    expect(validateSceneSpec(spec).ok).toBe(true)
    expect(validateSceneSpec({ ...spec, columns: ['A'] }).ok).toBe(false)
    expect(validateSceneSpec({ ...spec, rows: [['a']] }).ok).toBe(false)
    expect(validateSceneSpec({ ...spec, rows: [] }).ok).toBe(false)
  })
})
