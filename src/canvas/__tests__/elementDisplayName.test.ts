import { describe, expect, it } from 'vitest'
import { createEmptyCanvasDocument, type CanvasElement } from '../../shared/element'
import {
  describeElements,
  elementPositionLabel,
  elementTitle,
  elementTypeName,
  formatElementNameList,
} from '../elementDisplayName'

function makeShape(
  id: string,
  x: number,
  y: number,
  text = '',
  shapeKind: 'rectangle' | 'circle' = 'rectangle',
) {
  return {
    id,
    type: 'shape' as const,
    shapeKind,
    position: { x, y },
    size: { width: 120, height: 60 },
    text,
    style: {},
  } satisfies CanvasElement
}

function makeText(id: string, x: number, y: number, text: string) {
  return {
    id,
    type: 'text' as const,
    position: { x, y },
    size: { width: 160, height: 40 },
    text,
    style: {},
  } satisfies CanvasElement
}

function makeDocument(elements: readonly CanvasElement[]) {
  return {
    ...createEmptyCanvasDocument(),
    elements: Object.fromEntries(elements.map((element) => [element.id, element])),
  }
}

describe('元素的用户可读名称（界面不再出现元素 ID）', () => {
  it('类型名与底部工具条叫法一致', () => {
    expect(elementTypeName(makeText('t', 0, 0, '标题'))).toBe('文本')
    expect(elementTypeName(makeShape('s', 0, 0))).toBe('矩形')
    expect(elementTypeName(makeShape('c', 0, 0, '', 'circle'))).toBe('椭圆')
    expect(
      elementTypeName({
        id: 'l',
        type: 'connector',
        position: { x: 0, y: 0 },
        size: { width: 0, height: 0 },
        fromId: 'a',
        toId: 'b',
        style: {},
      }),
    ).toBe('连线')
  })

  it('名称折叠空白并按长度截断，没有名称时返回空串', () => {
    expect(elementTitle(makeText('t', 0, 0, '  电商下单   流程 '))).toBe('电商下单 流程')
    expect(elementTitle(makeText('t', 0, 0, '一'.repeat(30)), 20)).toBe(`${'一'.repeat(20)}…`)
    expect(elementTitle(makeShape('s', 0, 0, '   '))).toBe('')
  })

  it('按元素中心给出九宫格方位', () => {
    const document = makeDocument([
      makeShape('a', 0, 0),
      makeShape('b', 960, 0),
      makeShape('c', 0, 640),
      makeShape('d', 960, 640),
      makeText('e', 500, 320, '中心'),
    ])
    expect(elementPositionLabel(document.elements.a!, document)).toBe('左上角')
    expect(elementPositionLabel(document.elements.b!, document)).toBe('右上角')
    expect(elementPositionLabel(document.elements.c!, document)).toBe('左下角')
    expect(elementPositionLabel(document.elements.d!, document)).toBe('右下角')
    expect(elementPositionLabel(document.elements.e!, document)).toBe('中间')
  })

  it('有名称的元素用「类型「名称」」，无名称的用「方位的类型」', () => {
    const document = makeDocument([makeShape('a', 0, 0, '用户指令'), makeShape('b', 960, 640)])
    expect(describeElements(document, ['a', 'b'])).toEqual(['矩形「用户指令」', '右下角的矩形'])
  })

  it('批内同名元素追加方位区分', () => {
    const document = makeDocument([makeText('a', 0, 300, '待办'), makeText('b', 960, 300, '待办')])
    expect(describeElements(document, ['a', 'b'])).toEqual([
      '文本「待办」（左侧）',
      '文本「待办」（右侧）',
    ])
  })

  it('三个无标题矩形落在不同方位时可分辨，落在同一方位时追加序号', () => {
    const spread = makeDocument([
      makeShape('a', 0, 0),
      makeShape('b', 480, 300),
      makeShape('c', 960, 640),
    ])
    expect(describeElements(spread, ['a', 'b', 'c'])).toEqual([
      '左上角的矩形',
      '中间的矩形',
      '右下角的矩形',
    ])

    const stacked = makeDocument([
      makeShape('a', 0, 0),
      makeShape('b', 40, 20),
      makeShape('c', 960, 640),
    ])
    expect(describeElements(stacked, ['a', 'b', 'c'])).toEqual([
      '左上角的矩形（第 1 个）',
      '左上角的矩形（第 2 个）',
      '右下角的矩形',
    ])
  })

  it('名称与输入 id 逐个对应，不存在的 id 记为已删除', () => {
    const document = makeDocument([makeShape('a', 0, 0, '开始')])
    expect(describeElements(document, ['missing', 'a'])).toEqual(['已删除的元素', '矩形「开始」'])
    expect(describeElements(document, [])).toEqual([])
  })

  it('批量取名共用一次算出的画布范围，结果与逐个取方位一致', () => {
    // 6 行 × 12 列共 72 个元素铺满画布，绝大多数无名；review 指出逐个元素重算画布范围是平方级开销
    const elements: CanvasElement[] = []
    for (let row = 0; row < 6; row += 1) {
      for (let column = 0; column < 12; column += 1) {
        elements.push(
          row === 2 && column === 5
            ? makeText(`t-${row}-${column}`, column * 150, row * 150, `节点 ${row}-${column}`)
            : makeShape(`s-${row}-${column}`, column * 150, row * 150),
        )
      }
    }
    const document = makeDocument(elements)
    const names = describeElements(
      document,
      elements.map((element) => element.id),
    )
    expect(names).toHaveLength(elements.length)
    elements.forEach((element, index) => {
      const name = names[index]!
      if (element.type === 'text') {
        expect(name).toBe('文本「节点 2-5」')
        return
      }
      // 无名元素以「方位的矩形」开头，同一方位的多个再追加序号
      expect(name.startsWith(`${elementPositionLabel(element, document)}的矩形`)).toBe(true)
      expect(name).toMatch(/^(?:[^（]+)（第 \d+ 个）$/)
    })
  })

  it('名称列表超过上限时折叠为「等 N 个元素」', () => {
    expect(formatElementNameList([])).toBe('')
    expect(formatElementNameList(['甲', '乙'])).toBe('甲、乙')
    expect(formatElementNameList(['a', 'b', 'c', 'd'], 3)).toBe('a、b、c 等 4 个元素')
  })
})
