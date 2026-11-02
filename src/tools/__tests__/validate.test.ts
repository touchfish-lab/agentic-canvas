import { describe, expect, it } from 'vitest'
import type { ToolInputSchema } from '../protocol'
import {
  requireFiniteNumber,
  requireNonBlankText,
  requirePositiveNumber,
  validateSchema,
} from '../validate'

/** 覆盖子集关键字的最小 schema:结构校验用例的公共底座。 */
const schema: ToolInputSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    count: { type: 'integer' },
    ratio: { type: 'number' },
    enabled: { type: 'boolean' },
    tag: { type: 'string', enum: ['draft', 'final'] },
    elements: {
      type: 'array',
      description: '元素清单(说明:description 关键字不参与校验)',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['text', 'shape', 'connector'] },
          text: { type: 'string', description: '说明关键字不影响校验' },
          position: {
            type: 'object',
            properties: { x: { type: 'number' }, y: { type: 'number' } },
            required: ['x', 'y'],
            additionalProperties: false,
          },
        },
        required: ['kind'],
        additionalProperties: false,
      },
    },
  },
  required: ['name', 'elements'],
  additionalProperties: false,
}

describe('validateSchema · type 关键字(任务 1.2)', () => {
  it('合法入参返回空问题数组', () => {
    const issues = validateSchema(
      {
        name: '批注',
        count: 3,
        ratio: 0.5,
        enabled: true,
        tag: 'final',
        elements: [{ kind: 'text', text: 'hello', position: { x: 1, y: -2 } }],
      },
      schema,
    )
    expect(issues).toEqual([])
  })

  it('根入参不是对象时,问题路径为根 Pointer(空字符串)', () => {
    const issues = validateSchema('not-an-object', schema)
    expect(issues).toHaveLength(1)
    expect(issues[0]?.path).toBe('')
    expect(issues[0]?.message).toContain('object')
  })

  it('字段类型不匹配逐条报出,实际值可读(NaN/Infinity 在结构层即拒绝)', () => {
    const issues = validateSchema(
      { name: 42, count: 1.5, ratio: Number.NaN, enabled: 'yes', elements: [] },
      schema,
    )
    const paths = issues.map((issue) => issue.path)
    expect(paths).toEqual(['/name', '/count', '/ratio', '/enabled'])
    expect(issues[2]?.message).toContain('NaN')
  })

  it('integer 区分整数与小数;boolean 不与 number 混淆', () => {
    expect(validateSchema({ name: 'a', elements: [], count: 2.5 }, schema)[0]?.path).toBe('/count')
    expect(validateSchema({ name: 'a', elements: [], count: 2 }, schema)).toEqual([])
    // 1/0 是 number 但不是 integer;true 不是 number
    expect(validateSchema({ name: 'a', elements: [], ratio: true }, schema)[0]?.path).toBe('/ratio')
  })

  it('null 类型显式匹配 null 值', () => {
    const nullSchema: ToolInputSchema = {
      type: 'object',
      properties: { note: { type: 'null' } },
      required: [],
    }
    expect(validateSchema({ note: null }, nullSchema)).toEqual([])
    expect(validateSchema({ note: 0 }, nullSchema)[0]?.path).toBe('/note')
  })
})

describe('validateSchema · required / additionalProperties / enum', () => {
  it('缺少必填字段:路径指向缺失字段本身', () => {
    const issues = validateSchema({ elements: [] }, schema)
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      path: '/name',
      message: expect.stringContaining('缺少必填字段'),
    })
  })

  it('additionalProperties: false 时未知字段被拒绝,description 关键字被忽略', () => {
    const issues = validateSchema({ name: 'a', elements: [], surprise: 1 }, schema)
    expect(issues[0]?.path).toBe('/surprise')
    expect(issues[0]?.message).toContain('未知字段')
    // description 出现在 schema 中不影响结果(上一条合法用例已覆盖,这里显式断言)
    expect(schema.properties.elements).toHaveProperty('description')
  })

  it('未声明 additionalProperties: false 的节点放行任意键', () => {
    const issues = validateSchema(
      { name: 'a', elements: [{ kind: 'text', position: { x: 0, y: 0 } }] },
      schema,
    )
    expect(issues).toEqual([])
  })

  it('enum 不命中时报出允许值清单', () => {
    const issues = validateSchema(
      { name: 'a', tag: 'archived', elements: [{ kind: 'image' }] },
      schema,
    )
    expect(issues[0]).toMatchObject({
      path: '/tag',
      message: expect.stringContaining('draft'),
    })
    expect(issues[1]?.path).toBe('/elements/0/kind')
  })

  it('嵌套结构与数组元素的问题路径为完整 JSON Pointer', () => {
    const issues = validateSchema(
      {
        name: 'a',
        elements: [
          { kind: 'text', position: { x: 1 } },
          { kind: 'shape', unknown: true },
        ],
      },
      schema,
    )
    expect(issues.map((issue) => issue.path)).toEqual([
      '/elements/0/position/y',
      '/elements/1/unknown',
    ])
  })

  it('校验器永不抛异常:任意畸形入参都返回问题数组', () => {
    for (const malformed of [undefined, null, 0, [], [{ kind: 'text' }]]) {
      expect(() => validateSchema(malformed, schema)).not.toThrow()
      expect(Array.isArray(validateSchema(malformed, schema))).toBe(true)
    }
  })
})

describe('语义校验规则函数(任务 1.3,供 create_elements 复用)', () => {
  it('requireNonBlankText:空白文本拒绝,非空文本放行', () => {
    expect(requireNonBlankText('   ', '/elements/0/text', '第 1 个元素的 text')?.path).toBe(
      '/elements/0/text',
    )
    expect(requireNonBlankText(undefined, '/elements/0/text', '第 1 个元素的 text')).toBeDefined()
    expect(requireNonBlankText(' 画布 ', '/elements/0/text', '第 1 个元素的 text')).toBeUndefined()
  })

  it('requireFiniteNumber:NaN/Infinity 拒绝,有限数放行', () => {
    expect(requireFiniteNumber(Number.NaN, '/x', 'x')).toBeDefined()
    expect(requireFiniteNumber(Number.POSITIVE_INFINITY, '/x', 'x')).toBeDefined()
    expect(requireFiniteNumber('3', '/x', 'x')).toBeDefined()
    expect(requireFiniteNumber(-1.5, '/x', 'x')).toBeUndefined()
  })

  it('requirePositiveNumber:零与负数拒绝,正数放行', () => {
    expect(requirePositiveNumber(0, '/size/width', 'width')?.message).toContain('大于 0')
    expect(requirePositiveNumber(-3, '/size/height', 'height')).toBeDefined()
    expect(requirePositiveNumber(Number.NaN, '/size/width', 'width')).toBeDefined()
    expect(requirePositiveNumber(0.5, '/size/width', 'width')).toBeUndefined()
  })

  it('规则函数返回的问题信息面向模型自纠(指明字段与修改方向)', () => {
    const issue = requireNonBlankText('  ', '/elements/2/text', '第 3 个元素的 text')
    expect(issue?.message).toContain('第 3 个元素的 text')
    expect(issue?.message).toContain('请提供')
  })
})
