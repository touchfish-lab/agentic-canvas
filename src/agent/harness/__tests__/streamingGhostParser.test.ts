import { describe, expect, it } from 'vitest'
import {
  MAX_GHOST_TEXT_LENGTH,
  MAX_STREAMING_GHOSTS,
  createIncrementalStreamingGhostParser,
  parseStreamingToolGhosts,
} from '../streamingGhostParser'
import { splitCreateElementsIntoChunks } from '../../runtime/mock'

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

  it('连线出现在节点之前时，两遍扫描仍能生成连线虚影', () => {
    const partial = JSON.stringify({
      elements: [
        {
          kind: 'connector',
          tempId: 'tmp-conn-before',
          fromTempId: 'tmp-1',
          toTempId: 'tmp-2',
        },
        FIVE_ELEMENTS[0],
        FIVE_ELEMENTS[1],
      ],
    })
    const ghosts = parseStreamingToolGhosts('create_elements', partial, 'call-conn-first')
    expect(ghosts).toHaveLength(3)
    expect(ghosts.filter((item) => item.kind === 'node')).toHaveLength(2)
    expect(ghosts.filter((item) => item.kind === 'connector')).toEqual([
      expect.objectContaining({
        kind: 'connector',
        fromPoint: { x: 160, y: 156 },
        toPoint: { x: 350, y: 156 },
      }),
    ])
  })

  it('对非字符串输入、超大数组输出与超长文本提供安全守卫与截断上限', () => {
    expect(
      parseStreamingToolGhosts('create_elements', null as unknown as string, 'null-guard'),
    ).toEqual([])
    expect(
      parseStreamingToolGhosts(undefined as unknown as string, '{"elements":[]}', 'undef-guard'),
    ).toEqual([])

    const hugeBranches = Array.from({ length: 1000 }, (_, i) => ({
      label: `分支-${i}-${'超长文案'.repeat(60)}`,
    }))
    const hugeScene = JSON.stringify({
      template: 'product-mindmap',
      title: `标题-${'字'.repeat(300)}`,
      root: '根节点',
      branches: hugeBranches,
    })
    const sceneGhosts = parseStreamingToolGhosts('create_scene', hugeScene, 'huge-scene')
    expect(sceneGhosts.length).toBeLessThanOrEqual(MAX_STREAMING_GHOSTS)
    for (const ghost of sceneGhosts) {
      if (ghost.kind === 'node' && ghost.text !== undefined) {
        expect(ghost.text.length).toBeLessThanOrEqual(MAX_GHOST_TEXT_LENGTH)
      }
    }
  })

  it('增量游标解析器在高频 4 字节分片下结果与全量解析一致且耗时可控', () => {
    const elements = Array.from({ length: 60 }, (_, i) => ({
      kind: 'shape',
      shapeKind: 'rectangle',
      tempId: `n-${i}`,
      position: { x: (i % 6) * 200, y: Math.floor(i / 6) * 110 },
      size: { width: 160, height: 72 },
      text: `节点 ${i}`,
    }))
    const full = JSON.stringify({ elements })
    const parser = createIncrementalStreamingGhostParser()

    const start = performance.now()
    let lastGhosts = parser.update('call-inc', 'create_elements', '').ghosts
    let changeCount = 0
    for (let offset = 4; offset <= full.length + 4; offset += 4) {
      const slice = full.slice(0, Math.min(offset, full.length))
      const result = parser.update('call-inc', 'create_elements', slice)
      if (result.changed) changeCount += 1
      lastGhosts = result.ghosts
    }
    const elapsedMs = performance.now() - start

    expect(lastGhosts).toEqual(parseStreamingToolGhosts('create_elements', full, 'call-inc'))
    expect(lastGhosts).toHaveLength(60)
    // 仅在真正闭合新元素时标记 changed，大幅避免中间分片无效重绘
    expect(changeCount).toBe(60)
    expect(elapsedMs).toBeLessThan(1000)
  })

  it('连续 2 万个尾逗号不递归爆栈，纯函数与增量解析器均返回 0 虚影', () => {
    const malformed = '{"elements":[' + ','.repeat(20000)

    expect(() => parseStreamingToolGhosts('create_elements', malformed, 'c-commas')).not.toThrow()
    expect(parseStreamingToolGhosts('create_elements', malformed, 'c-commas')).toEqual([])

    const parser = createIncrementalStreamingGhostParser()
    expect(() => parser.update('c-inc-commas', 'create_elements', malformed)).not.toThrow()
    expect(parser.update('c-inc-commas', 'create_elements', malformed)).toEqual({
      ghosts: [],
      changed: false,
    })
    // 畸形逗号之后继续追加合法元素，游标仍能解析出虚影
    const recovered = malformed + JSON.stringify(FIVE_ELEMENTS[0]) + ']}'
    expect(parseStreamingToolGhosts('create_elements', recovered, 'c-commas')).toHaveLength(1)
    expect(parser.update('c-inc-commas', 'create_elements', recovered).ghosts).toHaveLength(1)
  })

  it('固定序列的畸形字符串 fuzz 下两个入口都不抛异常', () => {
    // 固定线性同余序列（不用 Math.random），覆盖随机括号/引号/逗号/转义与超长畸形串
    const alphabet = ['{', '}', '[', ']', '"', ',', ':', '\\', 't', 'n', '1', ' ', 'elements']
    let seed = 20261211
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed
    }
    const parser = createIncrementalStreamingGhostParser()
    for (let round = 0; round < 200; round += 1) {
      let malformed = '{"elements":['
      const length = next() % 120
      for (let i = 0; i < length; i += 1) {
        malformed += alphabet[next() % alphabet.length]
      }
      expect(() => parseStreamingToolGhosts('create_elements', malformed, 'c-fuzz')).not.toThrow()
      expect(() => parseStreamingToolGhosts('create_scene', malformed, 'c-fuzz')).not.toThrow()
      expect(() => parser.update('c-fuzz-inc', 'create_elements', malformed)).not.toThrow()
      expect(() => parser.update('c-fuzz-inc', 'create_scene', malformed)).not.toThrow()
    }
  })

  it('splitCreateElementsIntoChunks 保留 call.input 上的附加字段，分片拼接等于完整 JSON', () => {
    const call = {
      callId: 'call-extra-fields',
      toolName: 'create_elements',
      input: {
        mode: 'append',
        elements: [FIVE_ELEMENTS[0], FIVE_ELEMENTS[1]],
        style: 'clean',
      },
    }
    const chunks = splitCreateElementsIntoChunks(call)
    expect(chunks).toHaveLength(2)
    expect(chunks.join('')).toBe(JSON.stringify(call.input))
    expect(JSON.parse(chunks.join(''))).toEqual(call.input)
  })
})
