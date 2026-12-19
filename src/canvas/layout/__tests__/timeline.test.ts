import { describe, expect, it } from 'vitest'
import type { TimelineSpec } from '../types'
import { layoutTimeline } from '../timeline'
import { validateSceneLayout, validateSceneSpec } from '../validate'
import { timelinePhases } from './timelineFixture'

const spec: TimelineSpec = {
  template: 'timeline',
  title: '林李大战',
  subtitle: '林丹 × 李宗伟 · 羽毛球史上最伟大的对决',
  badge: '28 : 12',
  timelineLabel: '对决时间轴',
  intro: '2004—2018，横跨 14 年、3 个奥运周期、40 场交锋，两人把羽毛球男单推到了前所未有的高度。',
  events: [
    { year: '2004', detail: '汤姆斯杯亚洲区预选赛，两人首度交手，14 年的对决自此开始。' },
    { year: '2008', title: '北京奥运会决赛', detail: '林丹主场夺冠，四年后在伦敦完成卫冕。' },
    { year: '2012', title: '伦敦决赛', detail: '林丹 2-1 逆转，成为奥运男单卫冕第一人。' },
    {
      year: '2016',
      title: '里约半决赛',
      detail: '李宗伟 2-1 首次在大赛战胜林丹，赛后两人交换球衣。',
    },
    { year: '2018', detail: '全英第 40 次交手，林丹 21-16、21-17 收官。' },
  ],
  highlights: [
    '林丹 · 2008 北京、2012 伦敦两届奥运男单冠军',
    '李宗伟 · 长期世界排名第一，四度世锦赛决赛',
    '2012 伦敦决赛 · 先失一局后连扳两局',
    '2018 全英绝唱 · 第 40 次交手',
  ],
  specs: [
    { label: '总交手', value: '40 次' },
    { label: '战绩', value: '林丹 28 胜 / 李宗伟 12 胜' },
    { label: '时间跨度', value: '2004—2018，共 14 年' },
    { label: '首度交手', value: '2004 汤姆斯杯亚洲区预选赛' },
  ],
  suitableFor: '羽毛球历史 · 经典赛事回顾',
  conclusion: '2012 伦敦决赛成为奥运羽毛球男单最经典的画面之一。',
  note: '资料来自公开赛事记录，具体数据以官方为准。',
}

describe('timeline 布局', () => {
  it('生成时间轴卡片 + 右侧亮点/参数, 通过边界/重叠校验', () => {
    const layout = layoutTimeline(spec)
    expect(layout.width).toBe(1200)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const texts = layout.elements
      .filter((element) => element.type === 'text')
      .map((element) => (element as { text: string }).text)
    expect(texts).toContain('对决时间轴')
    expect(texts).toContain('林李大战')
    expect(texts).toContain('2018')
    expect(texts).toContain('总交手')
  })

  it('可选背景图铺满并加浅色遮罩, 时间线仍可读', () => {
    const withImage: TimelineSpec = {
      ...spec,
      image: { url: 'https://cdn.example.com/team.jpg', alt: '队伍合影' },
    }
    const layout = layoutTimeline(withImage)
    expect(validateSceneSpec(withImage).ok).toBe(true)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const image = layout.elements.find((element) => element.type === 'image')
    expect(image).toMatchObject({
      src: 'https://cdn.example.com/team.jpg',
      style: { fit: 'cover' },
    })
    expect(
      layout.elements.some(
        (element) =>
          element.type === 'shape' &&
          (element as { style?: { fill?: string } }).style?.fill === 'rgba(248, 250, 252, 0.84)',
      ),
    ).toBe(true)
  })

  it('带背景图时，所有允许的事件数量下遮罩都完整覆盖时间轴卡片', () => {
    for (let length = 2; length <= 24; length++) {
      const timeline: TimelineSpec = {
        template: 'timeline',
        title: '历史',
        image: { url: 'https://example.com/cover.jpg' },
        events: Array.from({ length }, (_, i) => ({ year: String(2000 + i), detail: '进展' })),
      }
      const layout = layoutTimeline(timeline)
      const [image, mask, ...contents] = layout.elements
      const bottom = Math.max(...contents.map((e) => e.position.y + e.size.height))
      expect(image?.type).toBe('image')
      expect(mask?.type).toBe('shape')
      for (const layer of [image!, mask!]) {
        expect(layer.position.y + layer.size.height, String(length)).toBeGreaterThanOrEqual(bottom)
      }
      expect(validateSceneLayout(layout)).toEqual({ ok: true })
    }
  })

  it('6 个长事件仍保持在左侧卡片内', () => {
    const dense: TimelineSpec = {
      ...spec,
      events: Array.from({ length: 6 }, (_, index) => ({
        year: `${2004 + index * 2}`,
        title: `第 ${index + 1} 次经典对决`,
        detail: '这是一段较长的赛事说明，用来验证事件高度、时间轴和卡片边界。'.repeat(2),
      })),
    }
    const layout = layoutTimeline(dense)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
  })

  it('长主副标题与事件正文按自然高度留出层级和阅读空间', () => {
    const long: TimelineSpec = {
      ...spec,
      title: '人工智能发展关键里程碑与关键技术演进路径'.repeat(5),
      subtitle: '从早期符号推理到深度学习、生成式模型和智能体的完整发展过程。'.repeat(4),
      events: Array.from({ length: 6 }, (_, index) => ({
        year: `${1956 + index * 10}`,
        title: `阶段 ${index + 1}：技术突破与应用扩展`,
        detail: '技术进展推动了研究方法、基础设施与实际应用的同步演进。'.repeat(4),
      })),
    }
    const layout = layoutTimeline(long)
    const title = layout.elements.find(
      (element) => element.type === 'text' && element.text === long.title,
    )!
    const subtitle = layout.elements.find(
      (element) => element.type === 'text' && element.text === long.subtitle,
    )!
    const eventCard = layout.elements.find(
      (element) => element.type === 'shape' && element.text === '' && element.size.width === 500,
    )!
    const details = layout.elements.filter(
      (element) => element.type === 'text' && element.text.includes('技术进展推动'),
    )
    expect(details).toHaveLength(long.events.length)
    const lastDetail = details.at(-1)!
    expect(subtitle.position.y).toBeGreaterThanOrEqual(title.position.y + title.size.height + 8)
    expect(lastDetail.position.y + lastDetail.size.height).toBeLessThanOrEqual(
      eventCard.position.y + eventCard.size.height - 16,
    )
    expect(layout.height).toBeGreaterThan(800)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
  })

  it.each([
    {
      source: 'V3新增11 原始阶段',
      events: timelinePhases.flatMap(({ phase, events }) =>
        events.map((event) => ({ ...event, phase })),
      ),
      years: [
        [1956, 1958, 1966, 1986, 1997],
        [2006, 2012, 2016],
        [2017, 2020, 2022, 2025],
      ],
    },
    {
      source: '#372 等长阶段',
      years: [
        [1956, 1958, 1966, 1972],
        [1986, 1997, 2006, 2012],
        [2017, 2020, 2022, 2025],
      ],
    },
    {
      source: '#368 第二轮分段',
      years: [
        [1956, 1958, 1980],
        [1986, 1997, 2012, 2016],
        [2017, 2020, 2022, 2024, 2025],
      ],
    },
  ])('$source 按事件所属阶段分栏并匹配标题色', ({ years, events: original }) => {
    const events =
      original ??
      years.flatMap((group, i) =>
        group.map((year) => ({
          year: String(year),
          detail: '进展',
          phase: timelinePhases[i].phase,
        })),
      )
    const layout = layoutTimeline({ template: 'timeline', title: '人工智能发展史', events })
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const headers = layout.elements.filter((el) => el.type === 'shape').filter((el) => el.text)
    expect(headers.map((el) => el.text)).toEqual(timelinePhases.map(({ phase }) => phase))
    expect(new Set(headers.map((el) => el.style.fill)).size).toBe(3)
    const labels = layout.elements.filter((el) => el.type === 'text')
    for (const [i, header] of headers.entries()) {
      const column = labels
        .filter((el) => el.style.color === header.style.fill)
        .sort((a, b) => a.position.y - b.position.y)
      expect(column.map((el) => Number(el.text))).toEqual(years[i])
      for (const el of column) {
        expect(el.position.x).toBeGreaterThan(header.position.x)
        expect(el.position.x + el.size.width).toBeLessThan(header.position.x + header.size.width)
      }
    }
  })

  it.each([1, 2, 7, 24, 25])('校验 %i 个独立阶段的事件数与色带', (length) => {
    const events = Array.from({ length }, (_, i) => ({
      year: String(2000 + i),
      phase: '阶段' + i,
      detail: '进展',
    }))
    const timeline = { template: 'timeline' as const, title: '历史', events }
    const valid = length >= 2 && length <= 24
    expect(validateSceneSpec(timeline).ok).toBe(valid)
    if (!valid) return
    const layout = layoutTimeline(timeline)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    expect(
      layout.elements.filter(
        (el) => el.type === 'shape' && el.text?.startsWith('阶段') && el.style.fill,
      ),
    ).toHaveLength(length)
  })

  it('timeline 校验事件数与占位参数', () => {
    expect(validateSceneSpec(spec).ok).toBe(true)
    expect(validateSceneSpec({ ...spec, events: [] }).ok).toBe(false)
    expect(
      validateSceneSpec({ ...spec, events: Array.from({ length: 25 }, () => spec.events[0]!) }).ok,
    ).toBe(false)
    expect(validateSceneSpec({ ...spec, specs: [{ label: '价格', value: '待确认' }] }).ok).toBe(
      false,
    )
  })
})
