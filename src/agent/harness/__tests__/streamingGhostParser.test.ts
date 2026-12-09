import { describe, expect, it } from 'vitest'
import { parseStreamingToolGhosts } from '../streamingGhostParser'

const FIVE_ELEMENTS = [
  {
    kind: 'shape',
    shapeKind: 'rectangle',
    tempId: 'tmp-1',
    position: { x: 80, y: 120 },
    size: { width: 160, height: 72 },
    text: '需求澄清',
  },
  {
    kind: 'shape',
    shapeKind: 'circle',
    tempId: 'tmp-2',
    position: { x: 280, y: 120 },
    size: { width: 140, height: 72 },
    text: '架构设计',
  },
  {
    kind: 'shape',
    shapeKind: 'diamond',
    tempId: 'tmp-3',
    position: { x: 460, y: 120 },
    size: { width: 140, height: 84 },
    text: '方案评审',
  },
  {
    kind: 'text',
    tempId: 'tmp-4',
    position: { x: 640, y: 120 },
    size: { width: 180, height: 48 },
    text: '编码实现',
  },
  {
    kind: 'shape',
    shapeKind: 'hexagon',
    tempId: 'tmp-5',
    position: { x: 860, y: 120 },
    size: { width: 160, height: 72 },
    text: '验收发布',
  },
] as const

describe('parseStreamingToolGhosts 容错增量 JSON 解析器', () => {
  it('create_elements 分 5 段累计时依次提取 1、2、3、4、5 个虚影节点', () => {
    const counts: number[] = []
    let partial = '{"elements":['
    for (let i = 0; i < FIVE_ELEMENTS.length; i += 1) {
      partial += (i === 0 ? '' : ',') + JSON.stringify(FIVE_ELEMENTS[i])
      if (i === FIVE_ELEMENTS.length - 1) partial += ']}'
      const ghosts = parseStreamingToolGhosts('create_elements', partial, 'call-5')
      counts.push(ghosts.length)
    }

    expect(counts).toEqual([1, 2, 3, 4, 5])
    const finalGhosts = parseStreamingToolGhosts('create_elements', partial, 'call-5')
    expect(finalGhosts[0]).toMatchObject({
      kind: 'node',
      elementType: 'shape',
      shapeKind: 'rectangle',
      text: '需求澄清',
      position: { x: 80, y: 120 },
    })
    expect(finalGhosts[1]).toMatchObject({ kind: 'node', shapeKind: 'circle', text: '架构设计' })
    expect(finalGhosts[3]).toMatchObject({ kind: 'node', elementType: 'text', text: '编码实现' })
  })

  it('截断字符串、尾部未闭合转义符、未闭合数组与未闭合嵌套对象均不抛错且保留前置完整元素', () => {
    const validFirst = JSON.stringify(FIVE_ELEMENTS[0])

    // 1. 截断字符串
    const truncatedString = `{"elements":[${validFirst},{"kind":"shape","tempId":"tmp-2","position":{"x":280,"y":120},"size":{"width":140,"height":72},"text":"尚未闭合的文案`
    expect(parseStreamingToolGhosts('create_elements', truncatedString, 'c1')).toHaveLength(1)

    // 2. 尾部停在反斜杠转义符
    const danglingEscape = `{"elements":[${validFirst},{"kind":"text","tempId":"tmp-2","position":{"x":280,"y":120},"size":{"width":140,"height":48},"text":"hello\\`
    expect(parseStreamingToolGhosts('create_elements', danglingEscape, 'c2')).toHaveLength(1)

    // 3. 未闭合嵌套对象与未闭合数组
    const unclosedNested = `{"elements":[${validFirst},{"kind":"shape","tempId":"tmp-2","position":{"x":28`
    expect(parseStreamingToolGhosts('create_elements', unclosedNested, 'c3')).toHaveLength(1)

    // 4. 连 elements 数组起点都未到达
    expect(parseStreamingToolGhosts('create_elements', '{"ele', 'c4')).toEqual([])
    expect(parseStreamingToolGhosts('create_elements', '', 'c5')).toEqual([])
  })

  it('正确处理转义双引号、转义反斜杠与字符串内嵌套的花括号和方括号', () => {
    const trickyElement = {
      kind: 'shape',
      shapeKind: 'rectangle',
      tempId: 'tmp-tricky',
      position: { x: 100, y: 100 },
      size: { width: 240, height: 80 },
      text: '含 "引号"、反斜杠 \\\\ 以及 {花括号} 和 [方括号]}],',
    }
    const partial = `{"elements":[${JSON.stringify(trickyElement)},{"kind":"text","text":"截断中{`
    const ghosts = parseStreamingToolGhosts('create_elements', partial, 'call-escape')
    expect(ghosts).toHaveLength(1)
    expect(ghosts[0]).toMatchObject({
      kind: 'node',
      text: trickyElement.text,
    })
  })

  it('create_elements 同批连线在两端节点均完整后生成连线虚影', () => {
    const partial = JSON.stringify({
      elements: [
        FIVE_ELEMENTS[0],
        FIVE_ELEMENTS[1],
        {
          kind: 'connector',
          tempId: 'tmp-conn-1',
          fromTempId: 'tmp-1',
          toTempId: 'tmp-2',
        },
        {
          kind: 'connector',
          tempId: 'tmp-conn-dangling',
          fromTempId: 'tmp-1',
          toTempId: 'tmp-missing',
        },
      ],
    })
    const ghosts = parseStreamingToolGhosts('create_elements', partial, 'call-conn')
    expect(ghosts).toHaveLength(3)
    expect(ghosts[2]).toMatchObject({
      kind: 'connector',
      fromPoint: { x: 160, y: 156 },
      toPoint: { x: 350, y: 156 },
    })
  })

  it('create_scene 流式解析 title / root / branches / events 产出无重叠占位节点', () => {
    const partial1 = '{"template":"product-mindmap","title":"智能画布架构","root":"核心子系统'
    const g1 = parseStreamingToolGhosts('create_scene', partial1, 'scene-1')
    expect(g1).toHaveLength(1)
    expect(g1[0]).toMatchObject({ kind: 'node', text: '智能画布架构' })

    const partial2 =
      '{"template":"product-mindmap","title":"智能画布架构","root":"核心子系统","branches":[{"label":"画布引擎"},{"label":"Agent Runtime"},{"label":"尚未闭合'
    const g2 = parseStreamingToolGhosts('create_scene', partial2, 'scene-1')
    // title + root + 2 个已闭合 branch = 4
    expect(g2).toHaveLength(4)
    expect(g2.map((item) => (item.kind === 'node' ? item.text : ''))).toEqual([
      '智能画布架构',
      '核心子系统',
      '画布引擎',
      'Agent Runtime',
    ])
  })

  it('非创建类工具（update_elements / delete_elements 等）始终返回空列表', () => {
    const payload = JSON.stringify({ elements: [FIVE_ELEMENTS[0]] })
    expect(parseStreamingToolGhosts('update_elements', payload, 'u1')).toEqual([])
    expect(parseStreamingToolGhosts('delete_elements', '{"ids":["el-1"]}', 'd1')).toEqual([])
    expect(parseStreamingToolGhosts('arrange_elements', '{}', 'a1')).toEqual([])
    expect(parseStreamingToolGhosts('inspect_canvas', '{}', 'i1')).toEqual([])
  })
})
